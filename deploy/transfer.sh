#!/usr/bin/env bash

set -Eeuo pipefail
umask 077

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
archive_tool="${project_root}/deploy/transfer_archive.py"
env_file="${ENV_FILE:-${project_root}/.env.production}"
production=(docker compose --env-file "${env_file}" -f "${project_root}/deploy/docker-compose.vm.yml")
stage=''
locked=false

fail() {
  echo "Перенос: $*" >&2
  exit 1
}

cleanup() {
  if [[ -n ${stage} ]]; then
    rm -rf -- "${stage}"
  fi
  release_lock
}

release_lock() {
  if [[ ${locked} == true ]]; then
    rmdir backups/.deployment.lock
  fi
}

lock_project() {
  mkdir -p backups
  mkdir backups/.deployment.lock 2>/dev/null || fail "операция развёртывания уже запущена"
  locked=true
}

export_data() {
  local archive="$1"
  shift
  local leave_stopped=false
  local compose=(docker compose -f "${project_root}/docker-compose.yml")
  local running app_container pg_container minio_container app_image stopped=()

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --production) compose=("${production[@]}") ;;
      --leave-stopped) leave_stopped=true ;;
      *) fail "неизвестный параметр $1" ;;
    esac
    shift
  done

  [[ ! -e ${archive} && ! -L ${archive} ]] || fail "архив уже существует"
  case "${archive}" in
    "${project_root}/storage/"*) fail "укажите путь к архиву за пределами storage/" ;;
  esac
  [[ -d storage/minio ]] || fail "каталог storage/minio отсутствует в исходном проекте"
  lock_project
  stage="$(mktemp -d "${archive}.partial.XXXXXXXX")"
  running="$("${compose[@]}" ps --status running --services)"
  [[ $'\n'${running}$'\n' == *$'\npostgres\n'* ]] || fail "запустите исходный PostgreSQL"
  app_container="$("${compose[@]}" ps -aq app)"
  pg_container="$("${compose[@]}" ps -q postgres)"
  minio_container="$("${compose[@]}" ps -aq minio)"
  [[ -n ${app_container} && -n ${pg_container} && -n ${minio_container} ]] ||
    fail "в исходном Compose должны существовать контейнеры app, postgres и minio"
  docker inspect --type container "${app_container}" "${pg_container}" "${minio_container}" \
    | python3 "${archive_tool}" capture "${stage}/runtime.json"
  app_image="$(docker inspect --format '{{.Image}}' "${app_container}")"

  for service in caddy app minio; do
    if [[ $'\n'${running}$'\n' == *$'\n'"${service}"$'\n'* ]]; then
      stopped+=("${service}")
    fi
  done
  trap 'finish_export "$?"' EXIT
  if [[ ${#stopped[@]} -gt 0 ]]; then
    "${compose[@]}" stop -t 60 "${stopped[@]}"
  fi

  "${compose[@]}" exec -T postgres sh -ec '
    exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom
  ' >"${stage}/database.dump"
  docker run --rm --pull never --network none --volumes-from "${app_container}:ro" \
    --user 0 --entrypoint tar "${app_image}" \
    -C /app/nocobase --hard-dereference --exclude=storage/db --exclude=storage/.pm2 \
    --exclude=storage/cache --exclude=storage/tmp --exclude=storage/tar --exclude=storage/logs \
    --exclude=storage/e2e --exclude=storage/build-tools --exclude=storage/.app-dev \
    --exclude=storage/.upgrading --exclude=storage/app-upgrading -cf - storage \
    | gzip -1 >"${stage}/storage.tar.gz"
  python3 "${archive_tool}" manifest "${stage}"
  COPYFILE_DISABLE=1 tar -cf "${stage}/backup.tar" -C "${stage}" database.dump storage.tar.gz runtime.json manifest.json
  ln "${stage}/backup.tar" "${archive}"
  echo "Архив сохранён: ${archive}"
  finish_export 0
}

finish_export() {
  local status="$1"
  trap - EXIT
  if [[ ${#stopped[@]} -gt 0 && ( ${status} -ne 0 || ${leave_stopped} == false ) ]]; then
    if ! "${compose[@]}" start "${stopped[@]}"; then
      echo 'Проверьте запуск исходных сервисов через docker compose ps.' >&2
      status=1
    fi
  fi
  cleanup
  exit "${status}"
}

import_data() {
  local archive="$1"
  local url="${2:-}"
  local generated_env=''
  local restore_compose=("${production[@]}")
  local postgres_image smb_enabled
  local installed_env=false

  [[ -f ${archive} ]] || fail "архив не найден"
  [[ ! -e storage && ! -L storage ]] || fail "восстановление возможно только в новый каталог без storage/"
  [[ ! -L ${env_file} && ( ! -e ${env_file} || -f ${env_file} ) ]] || fail "ENV_FILE должен указывать на обычный файл"

  lock_project
  stage="$(mktemp -d "${project_root}/backups/.restore.XXXXXXXX")"
  python3 "${archive_tool}" unpack "${archive}" "${stage}"
  if [[ ! -f ${env_file} ]]; then
    [[ -n ${url} ]] || fail "укажите адрес CRM третьим аргументом"
    generated_env="${stage}/production.env"
    python3 "${archive_tool}" prepare "${stage}/runtime.json" "${generated_env}" "${url}" "${PROCESS_DOCUMENTS_SMB_ENABLED:-}"
    restore_compose=(docker compose --env-file "${generated_env}" -f "${project_root}/deploy/docker-compose.vm.yml")
  elif [[ -n ${url} ]]; then
    fail "файл окружения уже существует. Проверьте APP_PUBLIC_URL в нём и запустите импорт без URL"
  fi
  smb_enabled="$(python3 "${archive_tool}" smb-mode "${stage}/runtime.json" "${generated_env:-${env_file}}")"
  if [[ ${smb_enabled} == true ]]; then
    bash "${project_root}/deploy/prepare-smb.sh" --verify
    restore_compose+=(-f "${project_root}/deploy/docker-compose.smb.yml")
  fi
  "${restore_compose[@]}" config --format json | python3 "${archive_tool}" verify "${stage}/runtime.json"
  [[ -z "$("${restore_compose[@]}" ps -aq)" ]] || fail "у целевого Compose уже есть контейнеры"
  postgres_image="$("${restore_compose[@]}" config --images postgres)"
  docker image inspect "${postgres_image}" >/dev/null 2>&1 || "${restore_compose[@]}" pull postgres

  trap 'finish_import "$?"' EXIT
  [[ ! -e storage && ! -L storage ]] || fail "каталог storage появился во время подготовки"
  mv "${stage}/storage" storage
  "${restore_compose[@]}" up -d --pull never --wait --wait-timeout 180 postgres
  "${restore_compose[@]}" exec -T postgres sh -ec '
    export PGPASSWORD="$POSTGRES_PASSWORD"
    exec pg_restore -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
      --no-owner --no-acl --single-transaction --exit-on-error
  ' <"${stage}/database.dump"
  if [[ ${smb_enabled} == false ]]; then
    "${restore_compose[@]}" exec -T postgres sh -ec '
      exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"
    ' <<'SQL'
DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'process_documents' AND column_name = 'storage_key') THEN
    IF EXISTS (SELECT 1 FROM public.process_documents WHERE storage_key LIKE 'smb:%') THEN
      RAISE EXCEPTION 'База содержит сетевые документы. Проверьте копию и повторите импорт с включённым SMB.';
    END IF;
  END IF;
END
$check$;
SQL
  fi
  if [[ -n ${generated_env} ]]; then
    ln "${generated_env}" "${env_file}"
    installed_env=true
  fi
  echo 'Данные восстановлены. Запустите sudo bash deploy/deploy.sh.'
  finish_import 0
}

finish_import() {
  local status="$1"
  trap - EXIT
  if [[ ${status} -ne 0 ]]; then
    if [[ ! -e ${stage}/storage ]]; then
      if "${restore_compose[@]}" rm --stop --force postgres; then
        mv storage "${stage}/storage"
        if [[ ${installed_env} == true ]]; then
          rm -- "${env_file}"
        fi
        echo "Неудачный импорт сохранён в ${stage}. Можно повторить с исходным архивом." >&2
        release_lock
      else
        echo "Остановите целевой PostgreSQL перед повтором. Данные и файлы импорта сохранены в storage/ и ${stage}." >&2
        release_lock
      fi
    else
      cleanup
    fi
  else
    cleanup
  fi
  exit "${status}"
}

[[ $# -ge 2 ]] || fail "использование: $0 export АРХИВ [--production] [--leave-stopped] | import АРХИВ [URL]"
command="$1"
archive="$(python3 -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).absolute().resolve())' "$2")"
shift 2
cd "${project_root}"
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
case "${command}" in
  export) export_data "${archive}" "$@" ;;
  import) [[ $# -le 1 ]] || fail "импорт принимает один адрес CRM"; import_data "${archive}" "$@" ;;
  *) fail "неизвестная команда ${command}" ;;
esac

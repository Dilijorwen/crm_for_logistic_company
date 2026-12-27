#!/usr/bin/env bash

set -Eeuo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${project_root}/deploy/docker-compose.vm.yml"
env_file="${ENV_FILE:-${project_root}/.env.production}"
check_only=false

plugins=(
  '@nocobase/plugin-file-manager'
  '@log-company/plugin-file-storage'
  '@log-company/plugin-communication-ui'
  '@log-company/plugin-chats'
  '@log-company/plugin-collection-search'
  '@log-company/plugin-organization-structure'
  '@log-company/plugin-permit-documents'
  '@log-company/plugin-process-governance'
  '@log-company/plugin-telegram'
  '@log-company/plugin-process-discussion'
  '@log-company/plugin-process-documents'
  '@log-company/plugin-table-personalization'
  '@log-company/plugin-communications'
  '@log-company/plugin-cargo'
)

fail() {
  echo "Error: $*" >&2
  exit 1
}

case "${1:-}" in
  '') ;;
  --check) check_only=true ;;
  *) fail "unknown argument '$1'; supported argument: --check" ;;
esac

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "required command '$1' is not installed"
}

read_env_value() {
  local key="$1"
  local line

  line="$(grep -E "^[[:space:]]*${key}=" "${env_file}" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%$'\r'}"

  if [[ "${line}" == \"*\" && "${line}" == *\" ]]; then
    line="${line:1:${#line}-2}"
  elif [[ "${line}" == \'*\' && "${line}" == *\' ]]; then
    line="${line:1:${#line}-2}"
  fi

  printf '%s' "${line}"
}

validate_environment() {
  local required_variables=(
    APP_PUBLIC_URL
    APP_KEY
    DB_DATABASE
    DB_USER
    DB_PASSWORD
    MINIO_ROOT_USER
    MINIO_ROOT_PASSWORD
    INIT_ROOT_EMAIL
    INIT_ROOT_USERNAME
    INIT_ROOT_PASSWORD
  )
  local key
  local value

  [[ -f "${env_file}" ]] || fail "${env_file} does not exist; copy .env.production.example and fill it first"

  for key in "${required_variables[@]}"; do
    value="$(read_env_value "${key}")"
    [[ -n "${value}" ]] || fail "${key} must be set in ${env_file}"
    if grep -Eqi 'replace-with|change-me|example\.com' <<<"${value}"; then
      fail "${key} still contains an example value in ${env_file}"
    fi
  done

  local fsa_user fsa_password
  fsa_user="$(read_env_value FSA_USERNAME)"
  fsa_password="$(read_env_value FSA_PASSWORD)"
  if [[ ( -n ${fsa_user} && -z ${fsa_password} ) || ( -z ${fsa_user} && -n ${fsa_password} ) ]]; then
    fail 'Укажите одновременно FSA_USERNAME и FSA_PASSWORD.'
  fi
  if [[ "${fsa_user} ${fsa_password}" == *replace-with* ]]; then
    fail 'Заполните данные ФСА или оставьте обе переменные пустыми.'
  fi

  value="$(read_env_value APP_PUBLIC_URL)"
  [[ "${value}" =~ ^https?://[^/]+/?$ ]] || fail 'APP_PUBLIC_URL must be a full origin such as https://app.company.ru'
  if [[ "${value}" == http://* ]]; then
    echo 'Warning: APP_PUBLIC_URL uses HTTP. Use it only for a temporary IP-based test.' >&2
  fi

  value="$(read_env_value APP_KEY)"
  [[ ${#value} -ge 32 ]] || fail 'APP_KEY must contain at least 32 characters'

  value="$(read_env_value DB_PASSWORD)"
  [[ ${#value} -ge 16 ]] || fail 'DB_PASSWORD must contain at least 16 characters'

  value="$(read_env_value MINIO_ROOT_PASSWORD)"
  [[ ${#value} -ge 16 ]] || fail 'MINIO_ROOT_PASSWORD must contain at least 16 characters'

  value="$(read_env_value INIT_ROOT_PASSWORD)"
  [[ ${#value} -ge 10 ]] || fail 'INIT_ROOT_PASSWORD must contain at least 10 characters'
  [[ "${value}" =~ [A-Z] ]] || fail 'INIT_ROOT_PASSWORD must contain an uppercase Latin letter'
  [[ "${value}" =~ [a-z] ]] || fail 'INIT_ROOT_PASSWORD must contain a lowercase Latin letter'
  [[ "${value}" =~ [0-9] ]] || fail 'INIT_ROOT_PASSWORD must contain a digit'
  [[ "${value}" =~ [^a-zA-Z0-9] ]] || fail 'INIT_ROOT_PASSWORD must contain a special character'
}

wait_for_app() {
  local container_id
  local health
  local deadline=$((SECONDS + 360))

  while (( SECONDS < deadline )); do
    container_id="$("${compose[@]}" ps -q app)"
    if [[ -n "${container_id}" ]]; then
      health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${container_id}")"
      # PM2 can restart NocoBase between Docker health checks.
      if [[ "${health}" == 'healthy' ]] && "${compose[@]}" exec -T app wget \
          --quiet --tries=1 --timeout=5 --output-document=/dev/null http://127.0.0.1/api/app:getInfo; then
        return
      fi
      if [[ "${health}" == 'unhealthy' || "${health}" == 'exited' || "${health}" == 'dead' ]]; then
        "${compose[@]}" logs --tail=120 app >&2
        fail "NocoBase container entered '${health}' state"
      fi
    fi
    sleep 2
  done

  "${compose[@]}" logs --tail=120 app >&2
  fail 'NocoBase did not become healthy within 360 seconds'
}

wait_for_webdav() {
  local method=OPTIONS deadline=$((SECONDS + 60)) remaining response status last_error='OPTIONS не выполнен'
  local probe=(curl -q --silent --noproxy '*' --cacert /etc/log-company/webdav/localhost.crt
    --resolve localhost:8443:127.0.0.1 -o /dev/null -D - -w '%{http_code}')

  echo 'Ожидание готовности WebDAV (до 60 секунд)...'
  while (( (remaining = deadline - SECONDS) > 0 )); do
    if response=$("${probe[@]}" --max-time "$((remaining < 10 ? remaining : 10))" -X "$method" https://localhost:8443/); then
      status=${response##*$'\n'}
      case "$method:$status" in
        OPTIONS:2??)
          grep -Eiq '^dav:[[:space:]]*1[[:space:]]*(,|$)' <<< "$response" ||
            fail 'В ответе OPTIONS нет заголовка DAV: 1. Проверьте конфигурацию Caddy и плагин документов.'
          method=PROPFIND
          probe+=(-H 'Depth: 0')
          last_error='PROPFIND не выполнен'
          continue
          ;;
        PROPFIND:401) return 0 ;;
        *:408|*:429|*:500|*:502|*:503|*:504) last_error="$method — HTTP $status" ;;
        PROPFIND:*) fail "WebDAV вернул HTTP $status на PROPFIND без ключа. Ожидается HTTP 401." ;;
        *) fail "WebDAV вернул HTTP $status на OPTIONS. Проверьте Caddy и плагин документов." ;;
      esac
    else
      status=$?
      # Docker can accept TCP before Caddy completes its first TLS handshake (curl 35).
      case "$status" in
        7|28|35|52|55|56) last_error="$method — curl $status" ;;
        *) fail "Ошибка WebDAV при запросе $method (curl $status). Проверьте Caddy и сертификат." ;;
      esac
    fi
    if (( SECONDS < deadline )); then sleep 1; fi
  done
  fail "WebDAV не готов за 60 секунд. Последняя проверка $last_error. Проверьте журналы Caddy и приложения."
}

build_runtime_image() {
  local package name output
  for package in packages/core/* packages/presets/* packages/plugins/@nocobase/*; do
    [[ -f ${package}/package.json ]] || continue
    name="$(node -p 'require(process.argv[1]).name' "./${package}/package.json")"
    [[ ${name} =~ ^@nocobase/[a-z0-9-]+$ ]] || continue
    for output in lib es esm dist; do
      [[ -d ${package}/${output} ]] || continue
      mkdir -p "${build_context}/packages/${name#@nocobase/}"
      cp -R "${package}/${output}" "${build_context}/packages/${name#@nocobase/}/"
    done
  done
  mkdir -p "${build_context}/packages/cli"
  cp -R packages/core/cli/src "${build_context}/packages/cli/"
  # В базовом образе FlowEngine входит в клиентский бандл и может отсутствовать отдельным пакетом.
  cp packages/core/flow-engine/package.json "${build_context}/packages/flow-engine/"
  [[ -s ${build_context}/packages/app/dist/client/index.html ]] || fail 'Клиент NocoBase не собран.'
  [[ -s ${build_context}/packages/flow-engine/lib/index.js ]] || fail 'FlowEngine не собран.'
  docker image inspect nocobase/nocobase:2.0.60-full >/dev/null 2>&1 || docker pull nocobase/nocobase:2.0.60-full
  docker build -f deploy/Dockerfile.vm -t log-company/nocobase:2.0.60 "${build_context}"
}

deploy_plugins() {
  local plugin version archive_on_host archive_in_app state pending
  local new_plugins=() new_archives=() updated_archives=()

  for plugin in "$@"; do
    version="$(plugin_version "${plugin}" packages)"
    archive_on_host="${project_root}/storage/tar/${plugin}-${version}.tgz"
    archive_in_app="/app/nocobase/storage/tar/${plugin}-${version}.tgz"
    [[ -f ${archive_on_host} ]] || fail "архив плагина не создан: ${archive_on_host}"
    state="$(plugin_state "${plugin}")"
    case "${state}" in
      active:*) updated_archives+=("${archive_in_app}") ;;
      ''|inactive)
        # pm add can leave a package on disk without a corresponding enabled plugin.
        new_plugins+=("${plugin}")
        new_archives+=("${archive_in_app}")
        ;;
      *) fail "Некорректное состояние плагина ${plugin} в БД. Проверьте его установку." ;;
    esac
  done

  if [[ ${#new_archives[@]} -gt 0 ]]; then
    "${compose[@]}" exec -T app yarn nocobase pm add "${new_archives[@]}"
    "${compose[@]}" exec -T app yarn nocobase pm enable "${new_plugins[@]}"
    wait_for_app
  fi
  if [[ ${#updated_archives[@]} -gt 0 ]]; then
    "${compose[@]}" exec -T app yarn nocobase pm update "${updated_archives[@]}"
    wait_for_app
  fi
  pending="$(pending_plugin_upgrades "$@")"
  if [[ -n "${pending}" ]]; then
    echo "Применяем миграции установленных плагинов: ${pending}"
    "${compose[@]}" exec -T app yarn nocobase upgrade --skip-code-update
    wait_for_app
    verify_plugins "$@"
  fi
}

plugin_version() {
  node -e '
    const [file, name] = process.argv.slice(1);
    const manifest = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
    if (manifest.name !== name || !manifest.version) throw new Error("Проверьте манифест " + name);
    console.log(manifest.version);
  ' "${project_root}/$2/plugins/$1/package.json" "$1"
}

plugin_state() {
  "${compose[@]}" exec -T postgres sh -ec '
    exec psql -XAtq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v plugin="$1"
  ' sh "$1" <<'SQL'
SELECT CASE WHEN enabled AND installed THEN 'active:' || COALESCE(version, '')
            WHEN enabled THEN 'incomplete'
            ELSE 'inactive' END
FROM "applicationPlugins" WHERE "packageName" = :'plugin';
SQL
}

pending_plugin_upgrades() {
  local plugin expected actual state
  for plugin in "$@"; do
    expected="$(plugin_version "${plugin}" packages)" || return 1
    actual="$(plugin_version "${plugin}" storage)" || return 1
    [[ "${actual}" == "${expected}" ]] || fail "${plugin} на диске имеет версию ${actual}, ожидается ${expected}."
    state="$(plugin_state "${plugin}")" || return 1
    [[ "${state}" == active:* ]] || fail "Плагин ${plugin} не зарегистрирован, не установлен или не включён в БД."
    if [[ "${state}" != "active:${expected}" ]]; then
      printf '%s (%s → %s)\n' "${plugin}" "${state#active:}" "${expected}"
    fi
  done
}

verify_plugins() {
  local pending
  pending="$(pending_plugin_upgrades "$@")"
  [[ -z "${pending}" ]] || fail "После обновления версии в БД не совпадают с установленными: ${pending}"
}

verify_builtin_plugins() {
  local plugin state
  for plugin in "$@"; do
    state="$(plugin_state "${plugin}")"
    [[ "${state}" == active:* ]] || fail "Системный плагин ${plugin} не установлен или не включён в БД."
  done
}

require_command docker
require_command node
require_command corepack
require_command python3
require_command git

node_major="$(node -p "process.versions.node.split('.')[0]")"
[[ "${node_major}" -ge 22 ]] || fail "Node.js 22 or newer is required; found $(node --version)"

validate_environment

compose=(docker compose --env-file "${env_file}" -f "${compose_file}")
smb_enabled="$(read_env_value PROCESS_DOCUMENTS_SMB_ENABLED)"
case "${smb_enabled}" in
  true) compose+=(-f "${project_root}/deploy/docker-compose.smb.yml") ;;
  false|'') ;;
  *) fail 'В PROCESS_DOCUMENTS_SMB_ENABLED укажите true или false.' ;;
esac
"${compose[@]}" config --format json | python3 "${project_root}/deploy/transfer_archive.py" check-minio

if [[ "${check_only}" == true ]]; then
  echo 'Deployment configuration is valid.'
  exit 0
fi

cd "${project_root}"
mkdir -p backups
mkdir backups/.deployment.lock 2>/dev/null || fail "операция развёртывания уже запущена"
build_context=''
cleanup() {
  if [[ -n ${build_context} ]]; then
    rm -rf -- "${build_context}"
  fi
  rmdir backups/.deployment.lock
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [[ ${smb_enabled} == true ]]; then
  require_command curl
  bash "${project_root}/deploy/prepare-smb.sh"
  bash "${project_root}/deploy/prepare-webdav.sh"
fi
build_context="$(mktemp -d "${project_root}/backups/.build.XXXXXXXX")"

plugin_prefixes="${PLUGIN_PACKAGE_PREFIX:-@nocobase/plugin-,@nocobase/preset-,@nocobase/plugin-pro-}"
case ",${plugin_prefixes}," in
  *',@log-company/plugin-,'*) ;;
  *) plugin_prefixes="${plugin_prefixes},@log-company/plugin-" ;;
esac
export PLUGIN_PACKAGE_PREFIX="${plugin_prefixes}" APP_ENV=production COREPACK_ENABLE_DOWNLOAD_PROMPT=0

echo 'Installing locked workspace dependencies...'
corepack yarn install --frozen-lockfile --non-interactive

echo 'Сборка образа NocoBase из исходного кода...'
corepack yarn build --no-dts packages/core packages/presets packages/plugins/@nocobase
build_runtime_image

echo 'Building Log Company plugins...'
for plugin in "${plugins[@]}"; do
  corepack yarn build --no-dts "${plugin}"
done
corepack yarn tar "${plugins[@]}"

echo 'Refreshing service images when available...'
if ! "${compose[@]}" pull postgres minio caddy; then
  echo 'Warning: some service images could not be pulled; continuing with locally cached images.' >&2
fi

"${compose[@]}" run --rm --no-deps --pull never --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile
echo 'Starting database, object storage, and NocoBase...'
"${compose[@]}" up -d --pull never postgres minio app
wait_for_app

builtin_plugins=('@nocobase/plugin-departments')
if [[ ${smb_enabled} == true ]]; then
  builtin_plugins+=('@nocobase/plugin-api-keys')
fi
"${compose[@]}" exec -T app yarn nocobase pm enable "${builtin_plugins[@]}"
wait_for_app
verify_builtin_plugins "${builtin_plugins[@]}"
# При смешанной установке deploy_plugins включает новые плагины до обновления старых.
# Сначала подготовить зависимости чатов, затем сами чаты до включения оргструктуры.
deploy_plugins "${plugins[@]:0:3}"
deploy_plugins "${plugins[3]}"
# Обновить процессы и фильтр Telegram до включения обсуждений и документов.
deploy_plugins "${plugins[@]:4:5}"
deploy_plugins "${plugins[@]:9:3}"
# Пересылка и карго требуют обновлённых документов и применённых миграций.
"${compose[@]}" restart app
wait_for_app
deploy_plugins "${plugins[12]}"
deploy_plugins "${plugins[13]}"
echo 'Restarting NocoBase to refresh plugin asset hashes...'
"${compose[@]}" restart app
wait_for_app
verify_plugins "${plugins[@]}"
verify_builtin_plugins "${builtin_plugins[@]}"

echo 'Starting the public HTTPS reverse proxy...'
"${compose[@]}" up -d --no-deps --force-recreate --pull never caddy
if [[ ${smb_enabled} == true ]]; then
  wait_for_webdav
  echo 'WebDAV готов на https://localhost:8443/. Для доступа нужен ключ API пользователя CRM.'
fi
"${compose[@]}" ps

echo "Deployment completed: $(read_env_value APP_PUBLIC_URL)"

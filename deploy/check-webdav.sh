#!/usr/bin/env bash

set +ax
set -euo pipefail
umask 077

fail() {
  echo "$1" >&2
  exit 1
}

mode=${1:-check}
case "$mode" in
  check|--set-key|--forget-key) ;;
  *) fail 'Использование: bash deploy/check-webdav.sh [--set-key | --forget-key]' ;;
esac
[[ $# -le 1 ]] || fail 'Вводите ключ только в приглашении скрипта.'

directory="${HOME:?}/.config/log-company"
file="$directory/files.env"
mkdir -p "$directory"
[[ ! -L "$directory" && -O "$directory" && -n $(find "$directory" -prune -perm 0700 -print) ]] ||
  fail "Каталог $directory должен принадлежать вам и иметь права 700."
[[ ! -L "$file" ]] || fail "Вместо ссылки нужен обычный файл $file."
unset api_key setting
if [[ -e "$file" ]]; then
  [[ -f "$file" && -O "$file" && -n $(find "$file" -prune -perm 0600 -print) ]] ||
    fail "Файл $file должен принадлежать вам и иметь права 600."
  # Never execute the settings or replace a file containing other variables.
  setting=$(<"$file")
  [[ "$setting" == CRM_FILES_API_KEY=* && "$setting" != *$'\n'* ]] || fail "Проверьте формат $file."
  api_key=${setting#CRM_FILES_API_KEY=}
fi

if [[ "$mode" == --forget-key ]]; then
  rm -f -- "$file"
  echo 'Локальная копия удалена. Отозвать ключ можно в CRM.'
  exit 0
fi

if [[ "$mode" == --set-key || ! -f "$file" ]]; then
  mode=--set-key
  IFS= read -rs -p 'Ключ API CRM: ' api_key || fail 'Ключ не введён.'
  echo >&2
fi
[[ "$api_key" =~ ^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$ ]] ||
  fail 'Неверный формат ключа API. Для замены запустите bash deploy/check-webdav.sh --set-key.'

# Keep the key out of curl's arguments and disable user curl configuration.
response=$(
  printf 'user = "crm:%s"\n' "$api_key" |
    curl -q --config - --silent --show-error --noproxy '*' --max-time 15 \
      --cacert /etc/log-company/webdav/localhost.crt --resolve localhost:8443:127.0.0.1 \
      --request PROPFIND --header 'Depth: 1' --write-out '\n%{http_code}' https://localhost:8443/
) || fail 'Не удалось подключиться к WebDAV. Проверьте Caddy и сертификат.'
status=${response##*$'\n'}
case "$status" in
  207)
    # The root is itself a collection. Require a second, accessible folder, regardless of its name.
    printf '%s' "${response%$'\n'*}" | python3 -c '
import sys
import xml.etree.ElementTree as ET

try:
    root = ET.parse(sys.stdin).getroot()
except ET.ParseError:
    sys.exit(1)
for item in root.findall("{DAV:}response"):
    path = item.findtext("{DAV:}href", "").strip("/")
    if not path or "/" in path:
        continue
    for prop in item.findall("{DAV:}propstat"):
        collection = prop.find("{DAV:}prop/{DAV:}resourcetype/{DAV:}collection")
        if collection is not None and " 200 " in prop.findtext("{DAV:}status", ""):
            sys.exit(0)
sys.exit(1)
' || fail 'HTTP 207. Не найдены доступные папки в корне WebDAV. Проверьте права на документы.'
    ;;
  401|403) fail "HTTP $status. Проверьте роль и срок ключа. Для замены запустите bash deploy/check-webdav.sh --set-key." ;;
  *) fail "WebDAV вернул HTTP $status вместо HTTP 207." ;;
esac

if [[ "$mode" == --set-key ]]; then
  temporary=$(mktemp "$directory/.files.XXXXXXXX")
  trap 'rm -f -- "$temporary"' EXIT
  printf 'CRM_FILES_API_KEY=%s\n' "$api_key" > "$temporary"
  mv -f -- "$temporary" "$file"
  echo "Ключ сохранён в $file."
fi
echo 'HTTP 207. В корне WebDAV доступны папки.'

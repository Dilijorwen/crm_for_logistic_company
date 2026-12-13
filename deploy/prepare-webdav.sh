#!/usr/bin/env bash
set -Eeuo pipefail

directory=/etc/log-company/webdav
certificate="${directory}/localhost.crt"
key="${directory}/localhost.key"

install -d -m 0755 "${directory}"
if [[ ! -e ${certificate} && ! -e ${key} ]]; then
  temporary="$(mktemp -d "${directory}/.new.XXXXXXXX")"
  trap 'rm -f -- "${temporary}/key" "${temporary}/certificate"; rmdir -- "${temporary}"' EXIT
  openssl req -new -x509 -newkey rsa:3072 -nodes -days 365 -sha256 \
    -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost' \
    -addext 'basicConstraints=critical,CA:FALSE' -addext 'extendedKeyUsage=serverAuth' \
    -keyout "${temporary}/key" -out "${temporary}/certificate"
  install -m 0600 "${temporary}/key" "${key}"
  install -m 0644 "${temporary}/certificate" "${certificate}"
fi
[[ -f ${key} && -f ${certificate} ]] || { echo 'Проверьте ключ и сертификат WebDAV.' >&2; exit 1; }
openssl x509 -in "${certificate}" -checkend 0 -noout -fingerprint -sha256

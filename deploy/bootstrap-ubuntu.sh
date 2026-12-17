#!/usr/bin/env bash

set -Eeuo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo 'Запустите через sudo: sudo bash deploy/bootstrap-ubuntu.sh' >&2
  exit 1
fi

. /etc/os-release
if [[ ${ID} != ubuntu || ${VERSION_ID} != 24.04 ]]; then
  echo 'Этот скрипт рассчитан на Ubuntu Server 24.04 LTS.' >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg git build-essential pkg-config python3 openssl gzip cifs-utils

if ! command -v docker >/dev/null; then
  apt-get install -y --no-install-recommends docker.io docker-compose-v2 docker-buildx
elif ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1; then
  if [[ "$(dpkg-query -W -f='${db:Status-Status}' docker-ce 2>/dev/null)" == installed ]]; then
    apt-get install -y --no-install-recommends docker-compose-plugin docker-buildx-plugin
  else
    apt-get install -y --no-install-recommends docker-compose-v2 docker-buildx
  fi
fi
systemctl enable --now docker

if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  key_dir="$(mktemp -d)"
  trap 'rm -rf -- "${key_dir}"' EXIT
  curl --fail --silent --show-error --location \
    https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key --output "${key_dir}/nodesource.asc"
  gpg --batch --dearmor --output "${key_dir}/nodesource.gpg" "${key_dir}/nodesource.asc"
  install -d -m 0755 /etc/apt/keyrings
  install -m 0644 "${key_dir}/nodesource.gpg" /etc/apt/keyrings/log-company-nodesource.gpg
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/log-company-nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main\n' \
    "$(dpkg --print-architecture)" >/etc/apt/sources.list.d/log-company-node22.list
  apt-get update
  apt-get install -y --no-install-recommends nodejs
fi

if ! command -v corepack >/dev/null; then
  npm install --global corepack@0.34.0
fi
corepack enable

docker info --format 'Docker Engine {{.ServerVersion}}'
docker compose version
docker buildx version
node --version
corepack --version

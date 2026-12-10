#!/usr/bin/env bash

set -Eeuo pipefail

mount_path=/mnt/crm-files

fail() {
  echo "Ошибка SMB: $*" >&2
  exit 1
}

[[ ${EUID} -eq 0 ]] || fail 'Запустите скрипт через sudo.'
command -v mount.cifs >/dev/null || fail 'Установите cifs-utils через deploy/bootstrap-ubuntu.sh.'
[[ ! -L ${mount_path} ]] || fail "${mount_path} должен быть обычным каталогом."
mkdir -p -- "${mount_path}"

expected="$(findmnt --fstab -rn -M "${mount_path}" -t cifs -o SOURCE)" ||
  fail "Добавьте CIFS-ресурс в /etc/fstab для ${mount_path}."
[[ -n ${expected} && ${expected} != *$'\n'* ]] || fail "Укажите один CIFS-ресурс в /etc/fstab для ${mount_path}."

# Чтение каталога запускает systemd automount, если он настроен.
stat -- "${mount_path}/." >/dev/null
if ! findmnt -rn -M "${mount_path}" -t cifs >/dev/null; then
  mount -- "${mount_path}"
fi

actual="$(findmnt -rn -M "${mount_path}" -t cifs -o SOURCE)" ||
  fail "${mount_path} не является CIFS-ресурсом."
[[ ${actual} == "${expected}" ]] || fail 'Подключён другой ресурс. Остановите приложение и переподключите SMB.'
cd -- "${mount_path}"
[[ "$(findmnt -rn -M "${mount_path}" -t cifs -o SOURCE)" == "${actual}" ]] ||
  fail 'Сетевой ресурс отключился.'

marker=.crm-smb-share
identity_file=/etc/log-company/smb.id
[[ ! -L ${marker} && ( ! -e ${marker} || -f ${marker} ) ]] || fail 'Некорректный служебный файл на SMB.'

if [[ -f ${identity_file} ]]; then
  identity="$(cat -- "${identity_file}")"
  [[ ${identity} =~ ^[0-9a-f]{32}$ && -f ${marker} && "$(cat -- "${marker}")" == "${identity}" ]] ||
    fail 'Сетевой ресурс отличается от настроенного. Перенесите все данные и служебный файл со старой шары.'
else
  if [[ ! -s ${marker} ]]; then
    identity="$(openssl rand -hex 16)"
    printf '%s\n' "${identity}" >"${marker}"
  else
    identity="$(cat -- "${marker}")"
  fi
  [[ ${identity} =~ ^[0-9a-f]{32}$ ]] || fail 'Некорректный идентификатор сетевого ресурса.'
  install -d -m 0755 /etc/log-company
  (umask 022; set -o noclobber; printf '%s\n' "${identity}" >"${identity_file}")
fi

for directory in 'Компании' 'Рейсы' 'Поставки' 'Карго'; do
  [[ ! -L ${directory} ]] || fail "${directory} должен быть обычным каталогом."
  mkdir -p -- "${directory}"
done
echo "Подключён CIFS-ресурс ${actual}."

# Обновление действующей CRM с диском Z:

Инструкция для уже работающей VM с Ubuntu, production Compose, SMB и WebDAV через локальный туннель Windows.
Для первой установки или переноса используйте [основную инструкцию](README.md).
Запланируйте перерыв на резервное копирование, сборку и перезапуски.
Закройте редактируемые файлы на Z: и приостановите запись в CRM и напрямую на SMB до окончания проверки.

## 1. Передать код

На машине разработчика из ветки `release-prep` выполните команды ниже. Сохраните выведенный идентификатор релиза.

```bash
git rev-parse release-prep
git push origin release-prep
```

Далее работайте в Bash на VM, из каталога `/opt/log-company`. Запускайте блоки по порядку.
При любой ошибке остановитесь. Не заменяйте существующие `.env.production`, ключи MinIO, сертификат WebDAV и настройки CIFS.

```bash
cd /opt/log-company
(
  set -euo pipefail
  test "$PWD" = /opt/log-company
  test "$(git branch --show-current)" = release-prep
  git diff --exit-code --quiet
  git diff --cached --exit-code --quiet
  printf 'Предыдущая версия — %s\n' "$(git rev-parse HEAD)"
  git pull --ff-only origin release-prep
  printf 'Версия для установки — %s\n' "$(git rev-parse HEAD)"
  sudo bash deploy/deploy.sh --check
  sudo python3 - <<'PYENV'
from pathlib import Path
lines = Path('.env.production').read_text().splitlines()
values = [line.lstrip().split('=', 1)[1] for line in lines if line.lstrip().startswith('PROCESS_DOCUMENTS_SMB_ENABLED=')]
if not values or values[-1] not in ('true', '"true"', "'true'"):
    raise SystemExit('Проверьте PROCESS_DOCUMENTS_SMB_ENABLED в .env.production')
PYENV
  sudo bash deploy/prepare-smb.sh --verify
  sudo openssl x509 -in /etc/log-company/webdav/localhost.crt -noout -checkend 0
  df -h /opt/log-company /mnt/crm-files
  bash deploy/check-webdav.sh
)
```

Запишите предыдущую ревизию для восстановления. Сверьте новую ревизию с выведенной на машине разработчика.
В самом файле `.env.production` должна быть строка `PROCESS_DOCUMENTS_SMB_ENABLED=true`. Именно по ней
`deploy.sh` подключает второй файл Compose. Проверьте, что `--verify` подтвердил исходный ресурс,
а WebDAV вернул HTTP 207 с доступной папкой в корне. Сохраните копию старого файла из тестовой компании
для сравнения после обновления.

## 2. Сохранить данные и установить обновление

Убедитесь, что на диске достаточно места для временных файлов экспорта, архива и сборки.
Следующий блок остановит приложение, Caddy и MinIO. PostgreSQL останется запущенным.
Архив содержит секреты, храните его и копию настроек с ограниченным доступом вне рабочего сервера.

```bash
(
  set -euo pipefail
  sudo mkdir -p backups
  backup=$(sudo mktemp -d "$PWD/backups/before-update.XXXXXXXX")
  printf 'Каталог копии — %s\n' "$backup"
  sudo bash deploy/transfer.sh export "$backup/crm.tar" --production --leave-stopped
  sudo tar -tf "$backup/crm.tar"
  sudo tar -czf "$backup/settings.tar.gz" .env.production -C / etc/log-company etc/fstab
  sudo chmod 600 "$backup/settings.tar.gz"
)
```

В `crm.tar` должны быть `database.dump`, `storage.tar.gz`, `runtime.json` и `manifest.json`.
**Файлы SMB в этот архив не входят.** Пока запись остановлена, сделайте снимок сетевой папки
на файловом сервере, включая скрытый файл `.crm-smb-share`. Сохраните его вместе с соответствующим
`/etc/log-company/smb.id` из копии настроек. Сохраните отдельно файл учётных данных CIFS, если он
находится вне `/etc/log-company`. Проверьте доступность копий перед продолжением.

Для старой сборки документов проверьте, нет ли внутри неё второй копии файлового плагина.
Блок ниже отложит только такую сборку `dist` при её наличии и запустит штатную установку.

```bash
(
  set -euo pipefail
  dist=packages/plugins/@log-company/plugin-process-documents/dist
  if sudo test -e "$dist/node_modules/@log-company/plugin-file-storage"; then
    saved=$(sudo mktemp -d "$PWD/backups/old-build.XXXXXXXX")
    sudo mv -- "$dist" "$saved/"
  fi
  sudo bash deploy/deploy.sh
)
```

Скрипт собирает клиент, сервер и все плагины, обновляет их через Plugin Manager, запускает обновление
NocoBase и перезапускает приложение. Хранилище и общий интерфейс переписки устанавливаются до чатов,
чаты до оргструктуры и Telegram. Обновление процессов и фильтра уведомлений Telegram завершается
до включения обсуждений и документов. Пересылка между чатами и процессами включается после
обновления чатов, обсуждений и документов. Карго устанавливается последним.
Дождитесь `Deployment completed`. Обычного перезапуска Docker для доставки новых исходников недостаточно.

## 3. Проверить установку и файлы

В том же каталоге на VM определите команду для production Compose и проверьте состояние сервисов.

```bash
crm_compose() {
  sudo docker compose --env-file .env.production -f deploy/docker-compose.vm.yml -f deploy/docker-compose.smb.yml "$@"
}
(
  set -euo pipefail
  crm_compose ps
  sudo bash deploy/prepare-smb.sh --verify
  crm_compose exec -T app sh -ec '
    test "$PROCESS_DOCUMENTS_SMB_ENABLED" = true
    test -s /run/log-company-smb.id
    test -s /mnt/crm-files/.crm-smb-share
    test "$(cat /run/log-company-smb.id)" = "$(cat /mnt/crm-files/.crm-smb-share)"
    test -d /mnt/crm-files/Компании
  '
  bash deploy/check-webdav.sh
)
```

Ожидаются четыре запущенных сервиса, здоровые `app`, `postgres`, `minio` и HTTP 207 с доступной папкой в корне.
Проверяйте WebDAV без `sudo`. Ключ хранится у пользователя VM в `~/.config/log-company/files.env`.
Для замены истёкшего ключа выполните `bash deploy/check-webdav.sh --set-key` и введите его в скрытом приглашении.

Номера версий части плагинов не менялись. Сверьте содержимое установленных модулей с архивами текущей сборки.
Ожидаются 13 строк с `OK`. При расхождении проверьте журнал сборки и установку архивов через Plugin Manager.
Не редактируйте `storage/plugins/` вручную.

```bash
sudo python3 - <<'PY'
import json
import tarfile
from pathlib import Path

plugins = sorted(Path('packages/plugins/@log-company').glob('plugin-*/package.json'))
if len(plugins) != 13:
    raise SystemExit('Проверьте состав релиза')
for manifest in plugins:
    package = json.loads(manifest.read_text())
    name, version = package['name'], package['version']
    installed = Path('storage/plugins') / name
    archive = Path('storage/tar') / f'{name}-{version}.tgz'
    if name == '@log-company/plugin-process-documents' and (installed / 'dist/node_modules/@log-company/plugin-file-storage').exists():
        raise SystemExit(f'Лишняя вложенная копия хранилища в {name}')
    with tarfile.open(archive, 'r:gz') as bundle:
        files = [item for item in bundle if item.isfile() and item.name.startswith('dist/')]
        if not files:
            raise SystemExit(f'Нет сборки в {archive}')
        for item in files:
            if '..' in Path(item.name).parts:
                raise SystemExit(f'Недопустимый путь в {archive}')
            target = installed / item.name
            if not target.is_file() or target.read_bytes() != bundle.extractfile(item).read():
                raise SystemExit(f'Несовпадение сборки и установленного файла {target}')
    print(name, version, 'OK')
PY
```

Проверьте миграции меню, упоминаний и пересылки. Для этой установки без префикса таблиц
запрос должен вывести `4`.

```bash
crm_compose exec -T postgres sh -ec 'psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT count(DISTINCT name) FROM migrations WHERE name IN (
  '20261220010000-fix-chats-menu-title/@log-company/plugin-chats',
  '20261225010000-discussion-mentions/@log-company/plugin-process-discussion',
  '20261225020000-discussion-sources/@log-company/plugin-chats',
  '20261225030000-message-links/@log-company/plugin-chats'
);
SQL
```

При результате `4` переходите к проверке Windows. **Только если запрос вернул меньше четырёх**, убедитесь,
что плагины чатов и обсуждений включены, и выполните следующий блок. Он проверит наличие файлов
миграций перед запуском штатного обновления.

```bash
(
  set -euo pipefail
  sudo test -s storage/plugins/@log-company/plugin-chats/dist/server/migrations/20261220010000-fix-chats-menu-title.js
  sudo test -s storage/plugins/@log-company/plugin-process-discussion/dist/server/migrations/20261225010000-discussion-mentions.js
  sudo test -s storage/plugins/@log-company/plugin-chats/dist/server/migrations/20261225020000-discussion-sources.js
  sudo test -s storage/plugins/@log-company/plugin-chats/dist/server/migrations/20261225030000-message-links.js
  crm_compose exec -T app yarn nocobase upgrade --skip-code-update
  crm_compose restart app
)
```

Дождитесь `healthy` у `app` в `crm_compose ps` и повторите запрос и проверку WebDAV.
Если зарегистрированы не все четыре миграции, прекратите установку и изучите журнал приложения.

На Windows откройте обычный PowerShell в той же сессии, где запущен Проводник.

```powershell
Get-Service -Name WebClient
Test-NetConnection 127.0.0.1 -Port 8443
net.exe use Z:
Get-ChildItem -LiteralPath 'Z:\' -ErrorAction Stop
```

Плагин документов 2.0.148 требует плагин процессов 2.0.175 и миграцию `20261221020000-process-dates`.
Обновите список клавишей F5. Проверьте доступные папки `Z:\Компании\` и `Z:\ВЭД\`.
В ярлыках версий 2.0.146 и 2.0.147 добавьте `Компании\` перед названием компании.
Для ТС и ДТ выберите в ВЭД год, месяц и процесс. Физический каталог `/mnt/crm-files/Компании` остаётся на месте.

Служба должна работать, `TcpTestSucceeded` должен быть `True`. Оставьте существующее подключение
`\\localhost@SSL@8443\DavWWWRoot`, если оно работает. Если на Windows порт 8443 недоступен при успешном
HTTP 207 на VM, восстановите настроенный локальный SSH-туннель до `127.0.0.1:8443` на VM.
Для прямого доступа к VM по локальной сети команду запускают в отдельном окне и оставляют его открытым.

```powershell
$vm = Read-Host 'Введите имя пользователя и адрес VM в формате пользователь@IP'
ssh.exe -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L 127.0.0.1:8443:127.0.0.1:8443 $vm
```

Проверьте порт ещё раз. Если сопоставления нет, используйте [подключение Z: в Проводнике](README.md#диск-z-в-проводнике-через-webdav).
Для этой схемы не требуется открывать порты 8080 и 8443 на внешнем интерфейсе маршрутизатора.

## 4. Принять обновление

Обновите вкладки CRM с очисткой кеша старой страницы. Войдите под рабочей ролью.
Используйте тестовые записи и уникальные имена файлов.

- Откройте ранее сохранённый файл в CRM и на Z:, сравните содержимое с копией до обновления.
  В доступной для записи папке «По запросу» загрузите TXT через CRM, откройте на Z:.
  Второй TXT скопируйте через Z:, обновите папку CRM и скачайте файл. Проверьте содержимое обоих.
  Удалите только созданные тестовые файлы через CRM и проверьте исчезновение на Z:.
- Сохраните тестовую поставку с вложением из черновика и повторно скачайте его. Откройте вложение
  в чате для отдельной проверки MinIO. У роли без права записи загрузка должна оставаться недоступной.
- Проверьте название «Чаты» и счётчик непрочитанных сообщений. Миграция исправляет только старое
  шаблонное название. Название, заданное администратором, сохраняется.
- Откройте ТС и ДТ, измените одно поле, сохраните и проверьте остальные значения. Проверьте привязку
  ДТ без дубля и сохранение заказа карго в обновлённом клиенте.
- Для проверки импорта ГОСТов выберите тестовый документ ФСА с пустым списком ТР.
  «Проверить сейчас» заменяет ручной выбор у этого документа данными реестра. Ежедневная проверка
  статуса сохраняет выбор. Массовое обновление существующих документов для установки релиза не требуется.

## Если обновление прервалось

- Если архив создан с `--leave-stopped` и установка ещё не началась, проверьте SMB через
  `sudo bash deploy/prepare-smb.sh --verify` и запустите прежние контейнеры через `crm_compose start minio app caddy`. Определение функции приведено в разделе 3.
- Если сбой произошёл на финальной проверке WebDAV, проверьте `crm_compose ps` и
  `crm_compose logs --tail=100 app caddy`. После старта Caddy повторите запросы ниже.
  Ожидаются `DAV: 1`, затем HTTP 401 без ключа и HTTP 207 с ключом. При другом результате
  проверьте настройки Caddy, сертификат, режим SMB и ключ до возобновления работы.

```bash
curl --noproxy '*' --cacert /etc/log-company/webdav/localhost.crt --resolve localhost:8443:127.0.0.1 \
  --max-time 10 -fsSi -X OPTIONS https://localhost:8443/
curl --noproxy '*' --cacert /etc/log-company/webdav/localhost.crt --resolve localhost:8443:127.0.0.1 \
  --max-time 10 -sS -o /dev/null -w '%{http_code}\n' -X PROPFIND -H 'Depth: 0' https://localhost:8443/
bash deploy/check-webdav.sh
```

Если миграции уже применены, простой возврат Git не восстановит данные и установленные плагины.
Остановите запись, сохраните текущее состояние для разбора. Для полного отката разверните предыдущую ревизию
на отдельной чистой VM с копией SMB того же момента и исходными настройками. Следуйте
[восстановлению из архива](README.md#2-перенести-рабочие-данные), укажите сохранённый `crm.tar`.
Не импортируйте поверх рабочего `storage/`. Проверьте файлы и вход до переключения пользователей.

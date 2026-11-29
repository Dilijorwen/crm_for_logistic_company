# Рефакторинг зависимостей Log Company

## Область и сохранение поведения

Проверены собственные плагины CRM по графу проекта и связанным исходникам. Upstream NocoBase рассматривается только как интеграционная граница. Публичные API, UI, сообщения, правила доступа и схема данных сохраняются. Дополнительная чистка комментариев и удаление тестов исключены пользователем.

До изменений сохранены `git status` и diff в `/tmp/log-company-untangle-baseline-*`. Незавершённые пользовательские изменения `plugin-process-governance` для нескольких китайских клиентов поставки не относятся к этому рефакторингу. Их не откатываем и не включаем в развёртывание.

## Решения над подтверждёнными проблемами

### 1. Единое определение поставки для встраиваемых блоков

- `plugin-process-documents/src/client/widgets/process-documents/model/useProcessTarget.ts` и `plugin-process-discussion/src/client/widgets/process-discussion/ui/ProcessDiscussionBlock.tsx` содержат практически одинаковое разрешение контекста: form records, collection filter key, popup model, nested route, explicit props.
- Изменение приоритета одного источника приходится вручную повторять в другом блоке.
- Общий hook будет принадлежать `plugin-process-governance`, от которого уже зависят оба блока. Существующие exports, props, статусы и порядок источников сохраняются.
- Повторный `export * from './shared/lib'` в клиентской точке входа governance и повторный named export `getInnermostRouteFilterByTk` удаляются без изменения набора экспортов.

### 2. Пункт меню хранит своё действие

- `EmployeeListItem.tsx` и `DepartmentCard.tsx` отдельно объявляют пункты меню и таблицу обработчиков с теми же строковыми ключами.
- Обработчик задаётся рядом с пунктом. Порядок, разделители, labels, danger и доступность пунктов сохраняются.

### 3. Общее связывание действий сотрудника с правами

- `DepartmentCard.tsx` повторяет ACL и привязку callbacks для руководителя и участника; аналогичный код находится в `DetailsModals.tsx` и `EmployeeSidebar.tsx`.
- Общая функция связывает только переданные действия с прежними проверками прав. Вызывающий компонент продолжает определять допустимые для своего контекста действия.
- Руководитель не получает make-manager. В sidebar назначение доступно неназначенному сотруднику, перемещение — назначенному; выбор отдела не меняется.

### 4. Единый путь владельца документов в хранилище

- `UploadProcessDocuments.ts` задаёт `shipments/<id>` / `shipments/drafts/<token>`; `DeleteProcessDocumentsForProcess.ts` независимо восстанавливает `shipments/<id>/` для поиска оставшихся объектов.
- Один чистый helper связывает создание ключей и очистку. Точные значения, trailing slash для prefix, порядок транзакций и компенсация остаются прежними.

## Сохраняемые специальные случаи

- Контексты legacy form, FlowModel popup и вложенного маршрута нужны для уже существующих вариантов размещения блоков. Их приоритет фиксируется тестами; fallback optional methods не удаляется без замены совместимости.
- Отдельные состояния `new`, `missing`, `loading` определяют разные UI-сценарии и не объединяются.
- Chat selectors и organization selectors используют разные API/правила поиска; общий диалог создал бы ненужную связь.
- Доступность действий зависит от роли сотрудника в конкретном окне, а не только от глобальных ACL.
- Загрузка компенсирует откат удалением новых объектов; удаление поставки очищает хранилище после commit. Это различающиеся жизненные циклы, не кандидаты на объединение.
- Public barrels и совместимые exports сохраняются там, где на них опирается загрузчик NocoBase или внешние consumers.

## План проверки

1. Добавить тесты текущего поведения перед переносом логики, затем выполнить целевые тесты каждого изменения.
2. Проверить client/server/domain types и архитектурные границы FSD/Onion.
3. Выполнить ESLint с `--fix`, форматирование затронутых файлов, `git diff --check` и сборку затронутых плагинов.
4. Повторить независимый аудит субагентами; исправить обоснованные остаточные связи в области задачи.
5. Выполнить `graphify update .`, проверить итоговый diff и сохранность исходных пользовательских изменений.

Фактическое завершение и результаты повторной проверки записаны ниже; первоначальный план сохранён как история решений.

## Завершение и повторная проверка — 2026-11-29

При завершении работа сверена с текущим `HEAD 989e69e1`. Изменения первоначального плана уже вошли в историю: `67541d8c` — composition поиска, `25afc4b0` — действия сотрудников, `1915702c` — контекст обсуждения; общий контекст governance включён в `c7bc2e58`, а путь владельца документов — в `220b6310` и впоследствии расширен в `6d1a94f9`. Проверялся текущий результат с последующими изменениями, без повторного применения старых патчей.

Первоначальные временные snapshots к этому этапу отсутствовали. Перед новыми правками сохранён актуальный список и SHA-256 29 существующих изменённых файлов в `/tmp/untangle-integration-current-baseline.json`; эти файлы не редактировались. Существующие локальные SQLite-файлы также не удалялись. Runtime, `.env`, данные и установленные копии плагинов не изменялись; установка, развёртывание и новые коммиты в этом этапе не выполнялись.

### 5. Общие примитивы контекста и адаптер BlockModel

- Вместо нескольких независимых копий определения коллекции, ключа записи и типа формы используются `recordContext.ts` и `useShipmentTarget.ts` в `plugin-process-governance/src/client/shared/lib/process-context/`.
- `useProcessTarget.ts` документов остаётся совместимым re-export. Документы и обсуждение используют один hook, а дерево рейсов — общие примитивы с собственной последовательностью разрешения контекста рейса. Семантика разных сущностей не объединялась.
- `getProcessBlockModelContext()` хранит общий приоритет popup `view.inputArgs` перед обычным контекстом модели; обе модели блоков используют этот адаптер.
- Независимое сравнение подтвердило механический перенос логики определения поставки и сохранение стилей обсуждения. Старые props, статусы и exports сохранены.

### 6. Composition root создаёт сценарий поиска

- `CollectionSearchController` создавал infrastructure gateway и application use case самостоятельно: HTTP-адаптер знал одновременно правила разбора запроса и сборку зависимостей.
- `CollectionSearchModule` передаёт request-scoped фабрику `SearchCurrentCollection`. Она по-прежнему получает текущие `Context` и data source; ACL, разрешённые поля, поисковые параметры и HTTP-ответы не менялись.
- Сценарий, gateway и repository продолжают иметь отдельные обязанности; новый глобальный сервис или изменяемый singleton не введён.

### 7. Финальный аудит: общее рабочее окно и публичные API features

Перед завершением `test:architecture` обнаружил три нарушения, добавленные более поздним `c7bc2e58`: два импорта внутренних моделей из `app/plugin.ts` и зависимость соседних features `synchronize-shipment-form → scoped-native-block`. Было 23 успешных теста из 24; правила проверки не ослаблялись.

- `LogisticsWorkspaceRunDocumentsModel`, `LogisticsWorkspaceShipmentSubformModel` и `LogisticsWorkspaceShipmentFoldGridModel` экспортируются через соответствующие feature `index.ts`; composition приложения использует эти публичные точки.
- `ScopedNativeBlock` перенесён в `shared/ui/`. Это общий адаптер рабочего окна для документов рейса, сохранённой поставки и черновика, с прежними `runId` / `shipmentId` / `shipmentDraft`. Он не объявляется универсальным компонентом для произвольных бизнес-сущностей.
- Тело компонента сохранено точно, кроме относительного импорта `WorkspaceViewHost`. Старый файл `features/scoped-native-block/ui/ScopedNativeBlock.tsx` и feature public API остаются совместимыми re-export. Вызовы, props, очистка эффекта, context input arguments и обработка ошибки сохранены.
- Затронуты пять существующих файлов и два новых файла shared UI. Изменений бизнес-правил логистики, формы, ACL, схемы или макета нет.
- После исправления architecture: 24/24; `WorkspaceSourceActions.test.tsx`: 16/16; повторная проверка клиентских типов: 0 ошибок. Независимый аудит другого субагента не обнаружил новых обязательных исправлений или циклов.

## Карта результата

Пути ниже отсчитываются от `packages/plugins/@log-company/`; связанные тесты остаются рядом с исходниками.

| Файлы                                                                                                                                                     | Назначение результата                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `plugin-process-governance/src/client/shared/lib/process-context/recordContext.ts`, `useShipmentTarget.ts`                                                | Единые правила определения коллекции, составного ключа и целевой поставки.                             |
| `plugin-process-governance/src/client/shared/lib/process-context/blockModelContext.ts`                                                                    | Одинаковая адаптация popup-контекста моделей блоков.                                                   |
| `plugin-process-governance/src/client/shared/lib/index.ts`, `src/client/index.ts`                                                                         | Публичные exports общих средств без повторного export.                                                 |
| `plugin-process-governance/src/client/widgets/run-tree/ui/RunTreeBlock.tsx`                                                                               | Общие примитивы ключей при сохранении контекста рейса.                                                 |
| `plugin-process-documents/src/client/widgets/process-documents/model/useProcessTarget.ts`, `ProcessDocumentsBlockModel.tsx`                               | Совместимый hook документов и общий адаптер модели.                                                    |
| `plugin-process-discussion/src/client/widgets/process-discussion/model/ProcessDiscussionBlockModel.tsx`, `ui/ProcessDiscussionBlock.tsx`                  | Те же правила целевой поставки для обсуждения.                                                         |
| `plugin-organization-structure/src/client/pages/organization/model/employeeActions.ts`                                                                    | Привязка разрешённых действий сотрудника с учётом контекста отдела.                                    |
| `plugin-organization-structure/src/client/pages/organization/ui/DepartmentCard.tsx`, `EmployeeListItem.tsx`, `DetailsModals.tsx`, `EmployeeSidebar.tsx`   | Действия рядом с пунктами меню и единая ACL-привязка, без расширения прав.                             |
| `plugin-process-documents/src/server/application/documentStorageOwnerPath.ts`, `UploadProcessDocuments.ts`, `DeleteProcessDocumentsForProcess.ts`         | Один путь владельца объекта для загрузки и очистки; транзакции и компенсация остаются на своих местах. |
| `plugin-collection-search/src/server/composition/CollectionSearchModule.ts`, `interfaces/http/CollectionSearchController.ts`                              | Сборка request-scoped поиска в composition root.                                                       |
| `plugin-process-governance/src/client/shared/ui/ScopedNativeBlock.tsx`, `index.ts`                                                                        | Общий адаптер изолированного рабочего окна и его публичная точка.                                      |
| `plugin-process-governance/src/client/features/scoped-native-block/ui/ScopedNativeBlock.tsx`, `index.ts`                                                  | Совместимость прежнего пути компонента и публичный export модели документов рейса.                     |
| `plugin-process-governance/src/client/features/synchronize-shipment-form/index.ts`, `model/WorkspaceShipmentSubformModel.tsx`, `src/client/app/plugin.ts` | Публичные exports моделей и зависимость формы от нижележащего общего UI.                               |

## Фактически выполненные проверки

- `corepack yarn test:architecture`: 3 файла, 24 теста прошли после исправления трёх описанных нарушений. Последний лог: `/tmp/untangle-integration-architecture-fixed.log`.
- `corepack yarn typecheck:log-company:client`, `:server`, `:domain`: прошли, ошибок типов нет. После последней правки импортов клиентская проверка повторена и также прошла.
- Клиентские suites первоначального рефакторинга: 13 файлов / 64 теста в контексте governance, дереве рейсов, моделях документов и обсуждении; организация: 15 файлов / 61 тест. Отдельный suite после финального переноса адаптера: `WorkspaceSourceActions.test.tsx`, 16 тестов. Всего в этих непересекающихся suites — 141 успешный клиентский тест.
- Документы server: 24 файла / 105 тестов прошли. Включён `MinioS3Client.test.ts`: первый запуск не мог открыть localhost listener из ограниченного процесса; повтор с разрешением локального listener прошёл. Поиск server: 8 файлов / 30 тестов прошли, PostgreSQL opt-in integration — 1 файл / 1 тест пропущен, потому что отдельная PostgreSQL тестовая конфигурация не задавалась.
- Server suites запускались последовательно. Изолированное окружение: `APP_ENV_PATH=/tmp/log-company-untangle-test.env DB_DIALECT=sqlite DB_STORAGE=/tmp/log-company-backend-check/base.sqlite DB_TEST_PREFIX=untangle_test_`. `:memory:` с prefix не использовался: NocoBase преобразует такое сочетание в файлы рабочего каталога.
- Шаблон повторения suite: `corepack yarn test:client <один-файл-или-каталог> --run --maxWorkers=1 --minWorkers=1 --reporter=dot`; для server — те же параметры с `test:server` и указанным окружением. NocoBase CLI принимает один target за запуск; несколько отдельных путей проверялись отдельными процессами.
- Чувствительность ACL-тестов проверена временной инверсией `canAssignManager`: тест проверки целевого отдела упал; исходный файл восстановлен точно, после восстановления 7 unit-тестов прошли. Тесты не удалялись, комментарии отдельно не чистились.
- `corepack yarn eslint --fix` выполнен только для файлов рефакторинга: 13 frontend context-файлов, 17 backend/organization-файлов и 7 файлов финальной архитектурной правки. Замечаний нет; чужие изменённые файлы форматированием не затрагивались.

### Сборки, форматирование и граф

Каждая сборка запускалась отдельным последовательным процессом из корня:

```sh
PLUGIN_PACKAGE_PREFIX=@nocobase/plugin-,@nocobase/preset-,@nocobase/plugin-pro-,@log-company/plugin- \
  corepack yarn build @log-company/plugin-<name>
```

| `<name>`                 | Результат                          | Лог                                                          |
| ------------------------ | ---------------------------------- | ------------------------------------------------------------ |
| `process-governance`     | exit 0, client/server/declarations | `/tmp/untangle-integration-build-process-governance.log`     |
| `process-documents`      | exit 0, client/server/declarations | `/tmp/untangle-integration-build-process-documents.log`      |
| `process-discussion`     | exit 0, client/server/declarations | `/tmp/untangle-integration-build-process-discussion.log`     |
| `organization-structure` | exit 0, client/server/declarations | `/tmp/untangle-integration-build-organization-structure.log` |
| `collection-search`      | exit 0, client/server/declarations | `/tmp/untangle-integration-build-collection-search.log`      |

Установленный `prettier` API имеет версию 3.1.1, а корневой `.bin/prettier` указывает на старую CLI, не понимающую уже существующие inline `type` imports. Проверка выполнена установленной современной CLI напрямую: `node node_modules/prettier/bin/prettier.cjs --check --ignore-path /dev/null <7-файлов-архитектурной-правки> docs/log-company/UNTANGLE_DECISIONS_2026-11-16.md`. Dependencies не менялись. `git diff --check` также прошёл.

`graphify update .` выполнен из корня и отдельно из `packages/plugins/@log-company`; оба процесса завершились с exit 0. Это AST-обновление без LLM/API затрат; семантическое извлечение документации не запускалось.

| Граф                                                    | Узлы   | Связи   | Размер `graph.json` |
| ------------------------------------------------------- | ------ | ------- | ------------------- |
| `graphify-out/graph.json`                               | 51 284 | 142 467 | 79 776 808 байт     |
| `packages/plugins/@log-company/graphify-out/graph.json` | 6 186  | 18 680  | 10 799 751 байт     |

Обновлены `graph.json`, `graph.html` и `GRAPH_REPORT.md`; HTML автоматически построен на уровне сообществ из-за размера графов. Root-граф добавил два узла нового shared UI. Графовые запросы после обновления подтвердили:

- `ProcessDiscussionBlockComponent → useShipmentTarget`: один вызов, `EXTRACTED`.
- `WorkspaceShipmentSubform → ScopedNativeBlock`: один вызов, `EXTRACTED`; исходник компонента теперь `src/client/shared/ui/ScopedNativeBlock.tsx`, прежние feature exports указывают на него.
- `UploadProcessDocuments` и `DeleteProcessDocumentsForProcess` используют один `documentStorageOwnerPath`, связи `EXTRACTED`.
- `CollectionSearchModule` создаёт `CollectionSearchController`; сборка зависимостей остаётся в composition.

Логи: `/tmp/untangle-integration-graph-root.log`, `/tmp/untangle-integration-graph-own.log`, `/tmp/untangle-integration-graph-scoped-ui.log`, `/tmp/untangle-integration-graph-shipment-path.log`, `/tmp/untangle-integration-graph-scoped-path-own.log`, `/tmp/untangle-integration-graph-storage.log`, `/tmp/untangle-integration-graph-search.log`.

Ограничение AST-модели: инструмент сообщил о 2 762 файлах без извлечённых символов в root corpus из 10 048 code files и 225 из 1 077 в собственном corpus. В примерах — data/barrel/declaration/test-файлы. Поэтому отсутствие ребра само по себе не считается доказательством отсутствия зависимости; связанные исходники и архитектурные проверки также прочитаны. Сохранённые графы не исключались из итогового результата из-за размера.

Независимые повторные проверки frontend, backend/organization и финального переноса не оставили обязательных исправлений в согласованной области. Диалоги выбора чатов и организации оставлены отдельными, поскольку у них разные API и правила доступа; существующие общие окна и функции переиспользованы без нового диалогового framework. Все семь зафиксированных структурных проблем закрыты.

## Сохраняемые ограничения проверки

Проверены собственные CRM-плагины и их используемые границы NocoBase. Это не утверждение о полном рефакторинге всего upstream-графа из десятков тысяч узлов. Живой runtime не развёртывался, браузерный E2E со штатной установкой не выполнялся; для этой структурной правки проверены component/integration suites и сборки. PostgreSQL opt-in suite не запускался.

В тестовом окружении сохраняются диагностические предупреждения NocoBase/Ant Design/React и сообщения загрузчика о неустановленном build-артефакте `table-personalization`; перечисленные assertions и процессы завершились успешно. Сборка governance сообщает о превышении рекомендованного размера bundle. Эти сообщения не подавлялись, зависимости и пороги проверок не менялись.

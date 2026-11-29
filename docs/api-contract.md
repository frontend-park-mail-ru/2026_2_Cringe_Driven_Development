# Контракт API фронтенда

Единственный редактируемый исходник контракта Go —
[Identity](https://github.com/Cringe-Driven-Development-Team/backend/blob/api-123/spec/identity/openapi.json) и [Workspace](https://github.com/Cringe-Driven-Development-Team/backend/blob/api-123/spec/workspace/openapi.json)
([процесс backend](https://github.com/Cringe-Driven-Development-Team/backend/blob/main/docs/openapi.md)).
В `spec/` здесь лежит его копия `openapi.json` по полному Git SHA; ревизию фиксирует
`spec/contract-source.json` (`repository`, `path`, `revision`). Спеку проверяет Redocly в CI
backend, здесь Redocly не ставится и не запускается. По копии поддерживаются:

- `packages/schemas/src/types.ts` (`@cdd/schemas/types`) — DTO и карта операций `GoPaths`: обычный
  редактируемый TypeScript, не генерация. Описаны только операции, которые вызывает приложение.
  Вызовы BFF к Go идут через общий клиент `@cdd-team/http-client` (исходники — в frontend-packages):
  `identityRequest / workspaceRequest / onlineconfRequest` и транспорт `createGoFetch` в `apps/bff/src/go/fetch.ts` (адрес Go — обязательные `IDENTITY_API_URL`, `WORKSPACE_API_URL` и `ONLINECONF_API_URL`, умолчания нет; `X-BFF-Key` и
  таймаут 5 с; `Authorization: Bearer` передаёт сессия).
- `packages/schemas/src/validate.ts` (`@cdd/schemas/validate`) — вручную написанные общие проверки входов: `LOGIN`, `PASSWORD`, `loginValue`, `passwordValue` и входы маршрутов BFF. Формы браузера вызывают их до отправки, BFF — независимо после разбора HTTP-входа. Тексты правил для подсказок — `@cdd/schemas/inputs`. Длины и допустимые символы — только из контракта, своих копий ограничений не заводить.
- `apps/bff/src/go/responses.ts` — ручные проверки ответов Go, только для BFF (в браузер не импортируются): `unwrap(res, [status], validateResponse)` из `apps/bff/src/go/errors.ts`, несоответствие — `GoError('unexpected')`, клиенту — `BAD_GATEWAY`. Тип `Validator<DTO>` сверяет проверку с `types.ts`.

### Типы Go без генератора

Генератора OpenAPI - TypeScript нет (frontend#253). При изменении закреплённой копии агент или
разработчик сравнивает дифф спеки и в том же изменении правит затронутые DTO и `GoPaths`, вызовы и
проверки ответов; весь файл без необходимости не пересоздаётся. Типы можно править вручную, они
проходят обычное ревью и typecheck.

Компилятор проверяет приложение относительно написанных типов, но не доказывает их соответствие
OpenAPI: риск расхождения принят владельцем. Автоматической сверки типов со спекой в CI нет.
Ограничения min/max/pattern/format проверяются в рантайме ручными функциями: входы BFF — `@cdd/schemas/validate`, ответы Go — `apps/bff/src/go/responses.ts`. Изменение minLength/pattern в спеке typecheck не заметит: такие проверки правятся по диффу спеки вместе с типами.

Клиент контракт Go не читает: он ходит только в BFF, типы маршрутов — `BffPaths`
из `@cdd/bff` через `import type` (code-first, [frontend#254](https://github.com/Cringe-Driven-Development-Team/frontend/issues/254)).

Копия `spec/` коммитится и руками не правится: по диффу в PR видно, что поменялось в контракте Go. Правка контракта — PR в backend; после его мержа копия
обновляется здесь по SHA.

| Команда                          | Что делает                                                                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run contract:fetch api-123` | определяет SHA ветки backend (по умолчанию `main`), скачивает по нему `spec/identity/openapi.json` и `spec/workspace/openapi.json` и после успешного скачивания пишет этот SHA в манифест |
| `bun run contract:verify`        | побайтово сверяет `spec/identity/openapi.json` и `spec/workspace/openapi.json` с backend по SHA из манифеста                                                                              |

Обновление контракта:

1. Дождись успешного CI backend на нужной ветке (Redocly проверяет спеку там).
2. `bun run contract:fetch` — из `main` backend; `bun run contract:fetch api-123` — из ветки разделения API GitHub.
3. Вручную поправь `packages/schemas/src/types.ts` по диффу спеки ([типы Go](#типы-go-без-генератора)).

Несуществующая ветка, недоступный файл или сеть — ненулевой код, прежние `spec/identity/openapi.json` и `spec/workspace/openapi.json` и манифест
не меняются. CI (job `Check`) выполняет `contract:verify`.

## Файлы окружения блокнота

Клиент открывает список, подписывается на изменения и передаёт команды через `/api/runtime/files/*`.
BFF вызывает Workspace по адресу `WORKSPACE_API_URL` от имени пользователя. Окружение должно быть
готово, а относительные пути файлов отсчитываются от `/workspace`.

Загрузка идёт по 1 МиБ с подтверждённым байтовым смещением. Повтор запроса отправляет ту же часть по
тому же смещению. Файл появляется в каталоге после подтверждения завершения загрузки. Скачивание
открывается через `GET /api/runtime-sessions/:id/files/downloads/:transferId`: BFF передаёт поток и
заголовки диапазона из Workspace, а браузер сохраняет файл с именем из `Content-Disposition`.

Для сквозной проверки используйте архив 3 ГиБ в свободном окружении с квотой 5 ГиБ. Сравните SHA-256
оригинала, файла в `/workspace` и скачанного файла. Проверьте отмену, повтор после обрыва, конфликт
имени, заполнение квоты и передачу дольше idle-timeout. Перезапуск ядра должен сохранить файл,
а завершение окружения должно сделать операции недоступными.

## Spec First

Работаем по Spec First: сначала согласованный контракт в backend, затем реализация
фронтенда, BFF и Go. Неготовность Go не мешает разработке по контракту. Локальная копия
и типы Go могут отставать от main backend: отсутствие в них операции
не означает, что контракта ещё нет.

Перед задачей, затрагивающей Go API:

1. **Проверь актуальный контракт в backend** (`spec/identity/openapi.json` и `spec/workspace/openapi.json` в main или в ветке, заданной
   задачей). Если нужной операции нет, сначала согласуй её PR в backend. Не угадывай контракт
   по будущей реализации Go; копию `spec/` руками не правь.
2. **Обнови копию и типы:** `bun run contract:fetch` (из `main` backend после успешного CI) или `bun run contract:fetch api-123`, затем правка
   `packages/schemas/src/types.ts` по диффу спеки. Проверь
   методы, пути, тела запросов, ответы, ошибки и описания операций.
3. **Проверяй ответы, ошибки и состояние на реальном Go** ([ниже](#реальный-go)). Не обходи
   неготовый бэкенд собственным dev-сервером или моком, имитирующим Go, ослаблением схем или
   локальными правками копии спеки. Исключение — [мок Workspace](local-development.md#мок-workspace)
   для разработки интерфейса шеринга; приёмка — всё равно на настоящих сервисах.

4. **Проверь сценарии задачи.** Проверь нужные задаче успешные ответы и ошибки; в отчёте укажи
   ревизию Go и способ подключения.

Подробнее о запуске — в [локальной разработке](local-development.md#bff).

## Реальный Go

Интеграционная проверка состояния — сохранение, отзыв сессий, конфликты версий, сбои — идёт через
настоящий Go: `bun run dev` с явным `IDENTITY_API_URL и WORKSPACE_API_URL`. Без него BFF не стартует и подсказывает, как задать
адрес; внешние адреса сам не подставляет.

- `IDENTITY_API_URL и WORKSPACE_API_URL` — адрес Go **с префиксом API**: `http://127.0.0.1:8081/api/v1 и http://127.0.0.1:8082/api/v1`, а не корень сервера.
- `BFF_KEY` — S2S-ключ `X-BFF-Key`, если Go его проверяет (`BFF_API_KEY` на стороне Go). Без ключа
  такой Go отвечает `403` на все ручки. Значение — то же, что у выбранного Go.
- Обе переменные — в корневом `.env` (в git не попадает) или в окружении запуска.

Локальный Go в Docker не обязателен: есть два варианта.

- **Свой Go.** `docker compose up -d` в checkout backend (README backend); адрес и ключ — из его `.env`.
  Нужную ревизию backend выбирай под задачу, обычно ту, что закреплена в `spec/contract-source.json`.
- **Go команды через SSH-туннель** — ниже.

### Go команды через SSH-туннель

Production Go команды без локального Docker: туннель через gateway, сервисный ключ `BFF_KEY` из
ansible-vault infra и запуск — в [локальной разработке](local-development.md#фронт-с-go-команды-через-ssh-туннель).
Одной командой — `bun run dev:tunnel`: поднимает туннель и запускает `bun run dev` с адресом туннеля. Обычный
`bun run dev` туннель не запускает и без `IDENTITY_API_URL и WORKSPACE_API_URL` к production не подключается.

В отчёте PR для проверок на Go указываются его ревизия и способ подключения.

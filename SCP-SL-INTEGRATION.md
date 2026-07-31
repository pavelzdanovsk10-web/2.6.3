# Интеграция SCP:SL / EXILED с порталом 2.6

Игровой сервер передаёт запросы с заголовком `X-API-Key`, равным переменной `GAME_API_KEY` на портале.

## Начало ивента

```http
POST /api/game/events/start
```

```json
{
  "eventId": "server-1-unique-event-id",
  "serverId": "scp-main-1",
  "serverScope": "OnlyEvents",
  "eventName": "Прятки",
  "hostSteamId": "76561198000000000@steam",
  "startedAt": "2026-07-31T12:00:00Z"
}
```

`serverScope` принимает `OnlyEvents` или `Classic`.

## Завершение ивента

```http
POST /api/game/events/finish
```

```json
{
  "serverId": "scp-main-1",
  "durationSeconds": 600,
  "participantCount": 4,
  "roleplayLevel": "MRP",
  "preparationSeconds": 120,
  "helperCount": 2,
  "finishedAt": "2026-07-31T12:12:00Z"
}
```

`durationSeconds` — активное время ивента без подготовки.

Формула:

```text
коэффициент времени × participantCount × (RP + должность)
÷ max(1, preparationSeconds / 60)
÷ max(1, helperCount)

Коэффициент времени: 1–9 минут = 1; 10–20 минут = 2; 21–30 минут = 3; более 30 минут = 4.
```

Для приведённого примера активные 10 минут дают коэффициент времени 2. При должности с коэффициентом 5 результат равен 16 баллам. Нулевой делитель автоматически заменяется на 1.

Ответ содержит полный расчёт:

```json
{
  "success": true,
  "durationSeconds": 600,
  "serverScope": "OnlyEvents",
  "roleplayLevel": "MRP",
  "breakdown": {
    "durationMinutes": 10,
    "durationPoints": 2,
    "participantCount": 4,
    "positionPoints": 5,
    "roleplayPoints": 3,
    "preparationMinutes": 2,
    "preparationDivisor": 2,
    "helperCount": 2,
    "helperDivisor": 2,
    "corePoints": 64
  },
  "pointsAwarded": 16
}
```

## EventPortalSync

Используйте исходники `EventPortalSync 1.1.2` вместе с `EventPanel 1.8.1`. Плагин автоматически считывает:

- уровень RP;
- максимальное количество подключённых игроков;
- максимальное количество помощников;
- наблюдаемое время режима подготовки;
- активную длительность ивента.

Для каждого игрового сервера задайте собственные `server_id` и `server_scope`.

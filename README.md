# Task Management API with AI Task Assistant & Smart Triage

A TypeScript + Express REST API for managing tasks (Sequelize ORM), extended with an **AI Task Assistant** for natural-language task Q&A and a **Smart Triage** engine that recommends priority, tags, subtasks and effort.

The AI layer talks to **Azure OpenAI** or **OpenAI** through their chat completions REST APIs, and falls back to a **deterministic offline mock** when no keys are configured, so the service, demos and tests run without credentials or network access.

## Architecture

```mermaid
flowchart LR
    Client[API client / Postman] -->|REST JSON| Express[Express app]
    Express --> TaskRoutes["/api/task, /api/tasks<br/>Task CRUD + filters"]
    Express --> AiRoutes["/api/ai/status<br/>/api/ai/chat<br/>/api/ai/triage"]
    TaskRoutes --> Controller[Task controller]
    Controller --> ORM[Sequelize models]
    AiRoutes --> Validate[Input validation]
    Validate --> Assistant[TaskAssistant<br/>prompts + JSON normalisation]
    AiRoutes -. reads task context .-> ORM
    Assistant --> Selector{Provider selection}
    Selector -->|AZURE_OPENAI_* set| Azure[Azure OpenAI<br/>deployments chat completions]
    Selector -->|OPENAI_API_KEY set| OpenAI[OpenAI<br/>chat completions]
    Selector -->|no keys| Mock[Deterministic offline mock]
    ORM --> DB[(MySQL via DATABASE_URL<br/>or local SQLite)]
```

## Features

| Area | Details |
| --- | --- |
| Task CRUD | Create, read, update, delete tasks; paginated listing; filter by assignee and category (unchanged from the original API) |
| AI chat | `POST /api/ai/chat` answers natural-language questions about tasks, with optional conversation history |
| Smart triage | `POST /api/ai/triage` returns `priority`, `tags`, `subtasks`, `estimatedEffort` and `rationale` for an inline task or a stored `taskId` |
| Provider status | `GET /api/ai/status` reports the active provider and mode, never keys |
| Providers | Azure OpenAI (priority), OpenAI, deterministic offline mock |
| Validation | Structured `400` errors with details; malformed JSON returns `400 INVALID_JSON` |
| Error handling | Upstream AI failures and invalid model output return `502` with a safe message |
| Configuration | All credentials come from environment variables; no secrets in source |

## Quickstart

```bash
npm install
cp .env.example .env      # optional: add OPENAI_API_KEY or AZURE_OPENAI_* values
npm run build
npm start                 # http://localhost:3000
```

Without `DATABASE_URL` the API uses an in-memory SQLite database. Set `DATABASE_URL` to a MySQL connection string to use MySQL.

### Provider selection

1. **Azure OpenAI** when `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY` and `AZURE_OPENAI_DEPLOYMENT` are all set.
2. **OpenAI** when `OPENAI_API_KEY` is set.
3. **Offline mock** otherwise. The mock uses keyword and due-date rules, so the same input always gives the same output.

## API examples

### Chat over stored tasks

```bash
curl -s -X POST http://localhost:3000/api/ai/chat \
  -H 'Content-Type: application/json' \
  -d '{"message":"Which tasks are overdue?"}'
```

```json
{
  "reply": "Offline mock assistant: 1 pending task(s) are overdue: \"Write API docs\".",
  "context": { "taskCount": 3, "source": "database" },
  "provider": "mock",
  "model": "offline-deterministic-mock",
  "mode": "offline-mock"
}
```

Request fields: `message` (required string), `history` (optional array of `{ role: "user" | "assistant", content }`, max 20), `tasks` (optional array of task snapshots to use instead of stored tasks), `includeStoredTasks` (optional boolean, default `true`).

### Smart triage

```bash
curl -s -X POST http://localhost:3000/api/ai/triage \
  -H 'Content-Type: application/json' \
  -d '{"title":"URGENT: fix crash in checkout API","description":"Production users see an error","dueDate":"2026-12-29"}'
```

```json
{
  "task": { "title": "URGENT: fix crash in checkout API" },
  "priority": "high",
  "tags": ["bug", "api"],
  "subtasks": [
    "Clarify scope and acceptance criteria for \"URGENT: fix crash in checkout API\"",
    "Break \"URGENT: fix crash in checkout API\" into implementation steps",
    "Reproduce the issue and add a regression test",
    "Review, test and document the outcome"
  ],
  "estimatedEffort": "small",
  "rationale": "Offline mock triage: ...",
  "provider": "mock",
  "model": "offline-deterministic-mock",
  "mode": "offline-mock"
}
```

Triage a stored task instead: `{"taskId": 2}`.

### Existing task endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/task` | Create a task |
| GET | `/api/task/:id` | Get a task by id |
| PUT | `/api/task/:id` | Update a task |
| DELETE | `/api/task/:id` | Delete a task |
| GET | `/api/tasks?page=1&limit=10` | Paginated list |
| GET | `/api/tasks/assignedTo?assignedTo=` | Filter by assignee |
| GET | `/api/tasks/category?category=` | Filter by category |

A Postman collection is included: `task_management_api.postman_collection.json`.

## Project layout

```
src/
  app.ts                  Express app, route mounting, JSON error handling
  routes/taskRoutes.ts    Original task routes
  controllers/            Original task controller
  models/                 Sequelize task model and env-based connection
  ai/
    aiRoutes.ts           /api/ai endpoints
    taskAssistant.ts      Chat + triage orchestration, JSON parsing and normalisation
    provider.ts           Provider selection, OpenAI / Azure OpenAI HTTP adapter
    mockProvider.ts       Deterministic offline mock
    validation.ts         Request validation
    types.ts, errors.ts   Shared types and error classes
  tests/                  Jest + Supertest suites
```

## Tests

```bash
npm test
```

Latest run:

```
Test Suites: 2 passed, 2 total
Tests:       28 passed, 28 total
```

`npx tsc --noEmit -p .` completes with no errors.

The AI suite covers provider selection, the OpenAI and Azure OpenAI request shape (URL, headers, JSON mode) using a fake `fetch`, mock determinism, triage normalisation, chat and triage endpoints, validation errors, 404 for unknown tasks, upstream provider failures (502) and invalid model output (502). No test calls a real AI service or external database.

## Security notes

- API keys and database credentials are read only from environment variables. `.env` is git-ignored; `.env.example` contains empty placeholders.
- Upstream error bodies are not forwarded to clients.
- The hard-coded database connection string that existed in the original source was removed and replaced with `DATABASE_URL`.

## License

ISC

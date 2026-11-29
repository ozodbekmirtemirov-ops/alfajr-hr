# Edge Function `hr-ai`

AI-анализ для ALFAJR · HR DEPARTMENT (разбор регламентов, советы по KPI, резюме отчётов).
Без ключа функция отвечает `{ok:false, reason:"not_configured"}` — приложение показывает спокойное уведомление и работает в ручном режиме.

## Деплой через Supabase Dashboard (без CLI)
1. Supabase Dashboard → ваш проект → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Имя функции: `hr-ai` (строго так — клиент вызывает `functions.invoke('hr-ai')`).
3. Вставьте содержимое `supabase/functions/hr-ai/index.ts` целиком → **Deploy function**.
4. Оставьте включённой проверку JWT (**Verify JWT** = on) — функция дополнительно проверяет пользователя через `auth.getUser()`.

## Секрет с ключом Anthropic
1. Dashboard → **Edge Functions** → **Secrets** (или Project Settings → Edge Functions → Secrets).
2. **Add new secret**: Name `ANTHROPIC_API_KEY`, Value — ключ из https://console.anthropic.com (`sk-ant-...`). Сохранить.
3. Повторный деплой не нужен. `SUPABASE_URL` и `SUPABASE_ANON_KEY` задаются Supabase автоматически.

## Через CLI (альтернатива)
```bash
supabase functions deploy hr-ai --project-ref <ref>
supabase secrets set ANTHROPIC_API_KEY=sk-ant-... --project-ref <ref>
```

## Контракт
`POST /functions/v1/hr-ai` с заголовком `Authorization: Bearer <jwt пользователя>`, тело `{ "task": "...", "payload": {...} }`
(поля payload можно передавать и на верхнем уровне).

| task | payload | data |
|---|---|---|
| `regulation_parse` | `{text}` | `{tasks:[{title,frequency,target,unit,due_offset_days}], deadlines:[], actions:[], fine_rules:[{code,title,condition,amount}], summary}` |
| `kpi_advice` | `{goal, progress, today, period_end}` | `{status:'on_track'\|'behind'\|'insufficient_data', message, today_needed, week_needed}` |
| `report_summary` | `{facts}` | `{text}` |

Ошибки (всегда JSON): `not_configured`, `unauthorized` (401), `unknown_task`/`bad_request`/`empty_text` (400), `ai_error`, `bad_ai_response`, `ai_unreachable`.
Модель: `claude-sonnet-4-5`, `max_tokens` 2000. Промпты требуют анализировать только переданные факты, не придумывать нарушений и отвечать только JSON.

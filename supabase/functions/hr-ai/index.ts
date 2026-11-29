// ALFAJR · HR DEPARTMENT — Edge Function "hr-ai"
// POST { task, payload }  (payload fields may also be sent at top level)
// → 200 { ok:true, data } | { ok:false, reason }
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MODEL = "claude-sonnet-4-5";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const BASE = [
  "Ты — аналитический модуль внутренней HR-системы компании Alfajr Premium Brand.",
  "Строгие правила:",
  "1. Анализируй ТОЛЬКО предоставленные факты и текст. Ничего не додумывай и не добавляй от себя.",
  "2. Никогда не придумывай нарушения, события, цифры или суммы, которых нет во входных данных.",
  "3. Если данных недостаточно — прямо так и скажи (в рамках формата ответа).",
  "4. Пиши по-русски, коротко, доброжелательно и по делу.",
  "5. Отвечай ТОЛЬКО одним валидным JSON-объектом, без пояснений, без markdown и без ```.",
].join("\n");

const PROMPTS: Record<string, string> = {
  regulation_parse: BASE + `
Задача: разобрать текст регламента сотрудника на конкретные контролируемые задачи.
Формат ответа:
{"tasks":[{"title":"краткая формулировка действия","frequency":"once|daily|weekly|monthly","target":число повторений за период (целое ≥1),"unit":"единица (шт, Reels, отчёт...) или пустая строка","due_offset_days":число дней от начала действия регламента для разовых задач или null}],
 "deadlines":["сроки, явно указанные в тексте"],
 "actions":["обязательные действия, явно указанные в тексте"],
 "fine_rules":[{"code":"F1","title":"название правила","condition":"условие из текста","amount":сумма только если она явно указана в тексте, иначе null}],
 "summary":"2-3 предложения о сути регламента"}
Включай в tasks только то, что явно требуется текстом. Частоту и количество бери из текста ("ежедневно 2 Reels" → daily, target 2, unit "Reels"). Если количество не указано — target 1. Штрафные правила — только если в тексте прямо сказано о штрафе/взыскании; суммы не выдумывай.`,
  kpi_advice: BASE + `
Задача: оценить темп выполнения KPI-цели по фактическим данным.
Вход: goal (цель: target, unit, period_start, period_end), progress (фактические записи прогресса), today (сегодняшняя дата), period_end.
Посчитай, сколько осталось, сколько дней осталось, и нужный темп. Если записей прогресса нет или их слишком мало для вывода — status "insufficient_data".
Формат ответа:
{"status":"on_track|behind|insufficient_data","message":"1-2 предложения для сотрудника","today_needed":число или null,"week_needed":число или null}`,
  report_summary: BASE + `
Задача: написать краткое резюме отчёта по предоставленным фактам (посещаемость, задачи, KPI, штрафы и т.п.).
Используй только приведённые цифры. Не делай выводов о нарушениях, которых нет в фактах.
Формат ответа: {"text":"резюме 3-6 предложений"}`,
};

function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try { return JSON.parse(t); } catch (_) { /* fallthrough */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("bad_json");
}

const FREQS = ["once", "daily", "weekly", "monthly"];
const num = (v: unknown) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
const str = (v: unknown) => (v == null ? "" : String(v)).trim();
const strArr = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

function normalize(task: string, d: any): unknown {
  d = d && typeof d === "object" ? d : {};
  if (task === "regulation_parse") {
    return {
      tasks: (Array.isArray(d.tasks) ? d.tasks : []).map((x: any) => ({
        title: str(x?.title),
        frequency: FREQS.includes(x?.frequency) ? x.frequency : "once",
        target: Math.max(1, Math.round(num(x?.target) ?? 1)),
        unit: str(x?.unit),
        due_offset_days: num(x?.due_offset_days),
      })).filter((x: any) => x.title),
      deadlines: strArr(d.deadlines),
      actions: strArr(d.actions),
      fine_rules: (Array.isArray(d.fine_rules) ? d.fine_rules : []).map((x: any, i: number) => ({
        code: str(x?.code) || "F" + (i + 1), title: str(x?.title), condition: str(x?.condition), amount: num(x?.amount),
      })).filter((x: any) => x.title),
      summary: str(d.summary),
    };
  }
  if (task === "kpi_advice") {
    return {
      status: ["on_track", "behind", "insufficient_data"].includes(d.status) ? d.status : "insufficient_data",
      message: str(d.message), today_needed: num(d.today_needed), week_needed: num(d.week_needed),
    };
  }
  return { text: str(d.text) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, reason: "method_not_allowed" }, 405);

  // 1) verify caller
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ ok: false, reason: "unauthorized" }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: u, error: ue } = await sb.auth.getUser(auth.slice(7));
  if (ue || !u?.user) return json({ ok: false, reason: "unauthorized" }, 401);

  // 2) key
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json({ ok: false, reason: "not_configured" });

  // 3) input
  let body: any;
  try { body = await req.json(); } catch (_) { return json({ ok: false, reason: "bad_request" }, 400); }
  const task = str(body?.task);
  if (!PROMPTS[task]) return json({ ok: false, reason: "unknown_task" }, 400);
  const payload = body.payload && typeof body.payload === "object" ? body.payload : { ...body, task: undefined };
  if (task === "regulation_parse" && !str(payload.text)) return json({ ok: false, reason: "empty_text" }, 400);
  const userMsg = task === "regulation_parse"
    ? "Текст регламента:\n<<<\n" + String(payload.text).slice(0, 60000) + "\n>>>"
    : "Данные (JSON):\n" + JSON.stringify(payload).slice(0, 60000);

  // 4) call Anthropic
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 2000, system: PROMPTS[task], messages: [{ role: "user", content: userMsg }] }),
    });
    if (!r.ok) {
      console.error("anthropic", r.status, await r.text());
      return json({ ok: false, reason: "ai_error", status: r.status });
    }
    const out = await r.json();
    const text = (out.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    let parsed: unknown;
    try { parsed = extractJson(text); } catch (_) { return json({ ok: false, reason: "bad_ai_response" }); }
    return json({ ok: true, data: normalize(task, parsed) });
  } catch (e) {
    console.error(e);
    return json({ ok: false, reason: "ai_unreachable" });
  }
});

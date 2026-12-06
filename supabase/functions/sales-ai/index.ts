// ALFAJR · SALES DEPARTMENT — Edge Function "sales-ai" (Verify JWT = on)
// AI-помощник отдела продаж. Только ЧТЕНИЕ: данные берутся с правами самого пользователя (RLS),
// поэтому РОП видит лишь свою команду. Функция не умеет менять зарплаты, штрафы, бонусы или продажи.
// POST { question } -> { ok, data:{ text, facts_period } }
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const MODEL = Deno.env.get("SALES_AI_MODEL") || "claude-sonnet-4-5";

const tzDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(d);
const ymShift = (ym: string, k: number) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + k, 1)); return d.toISOString().slice(0, 7); };
const lastDay = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json({ ok: false, reason: "not_configured" });
  const auth = req.headers.get("Authorization") || "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer /, ""));
  if (!u?.user) return json({ ok: false, reason: "unauthorized" }, 401);
  const { data: role } = await sb.rpc("sl_my_role");
  if (role !== "ceo" && role !== "rop") return json({ ok: false, reason: "forbidden" }, 403);
  const { question } = await req.json().catch(() => ({}));
  if (!question || String(question).length > 1000) return json({ ok: false, reason: "bad_request" }, 400);

  const today = tzDate(new Date()), ym = today.slice(0, 7), prev = ymShift(ym, -1);
  const from = `${prev}-01`;
  const [ops, leads, plans, members, quality] = await Promise.all([
    sb.from("sl_operations").select("type,employee_id,amount,currency,op_date,product_name").eq("status", "active").gte("op_date", from).lte("op_date", today).limit(20000),
    sb.from("sl_crm_leads").select("employee_id,stage,loss_reason,created_at_crm,first_contact_at").gte("created_at_crm", from).limit(20000),
    sb.from("sl_plans").select("scope,employee_id,team_id,period_start,period_end,currency,target_amount,target_count").gte("period_end", from),
    sb.from("sl_members").select("employee_id,team_id,sales_role,active"),
    sb.from("sl_quality_reviews").select("employee_id,score_total,complaint,fail_reason,reviewed_at").gte("reviewed_at", from),
  ]);
  const ids = (members.data || []).map((m) => m.employee_id);
  const { data: names } = ids.length ? await sb.from(role === "ceo" ? "hr_profiles" : "hr_directory").select("id,first_name,last_name").in("id", ids) : { data: [] };
  const nm = new Map((names || []).map((p: any) => [p.id, `${p.first_name} ${p.last_name}`.trim()]));

  // агрегаты: по месяцу, оператору и валюте (валюты не смешиваются)
  const agg: Record<string, any> = {};
  const get = (k: string) => (agg[k] ||= { sales: 0, gifts: 0, refunds_cnt: 0, gross: 0, refunds: 0, net: 0 });
  for (const o of ops.data || []) {
    const per = o.op_date.slice(0, 7);
    for (const k of [`${per}|ВСЕ|${o.currency}`, `${per}|${nm.get(o.employee_id) || o.employee_id}|${o.currency}`]) {
      const a = get(k); const amt = Number(o.amount);
      if (o.type === "sale") { a.sales++; a.gross += amt; a.net += amt; }
      if (o.type === "gift") a.gifts++;
      if (o.type === "refund") { a.refunds_cnt++; a.refunds += amt; a.net -= amt; }
    }
  }
  const lead: Record<string, any> = {};
  const reasons: Record<string, number> = {};
  for (const l of leads.data || []) {
    const per = String(l.created_at_crm).slice(0, 7), who = nm.get(l.employee_id) || "без оператора";
    for (const k of [`${per}|ВСЕ`, `${per}|${who}`]) {
      const a = (lead[k] ||= { leads: 0, processed: 0, won: 0, lost: 0 });
      a.leads++; if (l.first_contact_at) a.processed++; if (l.stage === "won") a.won++; if (l.stage === "lost") a.lost++;
    }
    if (l.stage === "lost") reasons[`${who}: ${l.loss_reason || "не указана"}`] = (reasons[`${who}: ${l.loss_reason || "не указана"}`] || 0) + 1;
  }
  const facts = {
    today, current_month: ym, previous_month: prev, days_in_month: Number(lastDay(ym).slice(8)), days_passed: Number(today.slice(8)),
    role, sales_by_month_operator_currency: agg, leads_by_month_operator: lead, lost_reasons: reasons,
    plans: (plans.data || []).map((p: any) => ({ ...p, employee: nm.get(p.employee_id) || null })),
    quality: (quality.data || []).map((q: any) => ({ operator: nm.get(q.employee_id), score: q.score_total, complaint: q.complaint, fail_reason: q.fail_reason, date: q.reviewed_at })),
    notes: "Net = продажи − возвраты. Hadya (gifts) не входят в выручку. Конверсия = продажи / лиды. Валюты не суммировать между собой.",
  };

  const system = [
    "Ты — аналитик отдела продаж компании Alfajr Premium Brand. Отвечай по-русски, коротко и по делу.",
    "Используй ТОЛЬКО переданные факты. Никогда не придумывай цифры, имена или события. Если данных не хватает — так и скажи.",
    "Не смешивай валюты. Прогноз на конец месяца: линейная экстраполяция (факт / прошедшие дни × дней в месяце) — назови метод.",
    "Ты не можешь менять зарплаты, бонусы, штрафы или продажи — только анализ и рекомендации; решения принимает человек.",
    "Формат: 2–6 коротких абзацев или список. Ключевые цифры выделяй **жирным**.",
  ].join("\n");
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1500, system, messages: [{ role: "user", content: `Факты (JSON):\n${JSON.stringify(facts)}\n\nВопрос: ${question}` }] }),
    });
    const j = await r.json();
    if (!r.ok) return json({ ok: false, reason: "ai_error", error: j?.error?.message });
    const text = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
    return json({ ok: true, data: { text, facts_period: `${from} — ${today}` } });
  } catch (_) {
    return json({ ok: false, reason: "ai_unreachable" });
  }
});

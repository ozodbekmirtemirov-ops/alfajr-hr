// ALFAJR · INVENTORY — Edge Function "inv-reports"   (Verify JWT = OFF; защита внутри)
// Приём фото десятидневных отчётов из Telegram, распознавание таблицы, запись в inv_reports / inv_report_items.
//
// Вызовы:
//   POST  заголовок x-inv-key  {message}                 — от sales-telegram (фото из разрешённой группы)
//   POST  JWT администратора   {action:"recognize", report_id}  — распознать заново (или после добавления ключа)
//   POST  JWT администратора   {action:"upload", path, caption} — отчёт загружен вручную с сайта (фото уже в Storage)
//   POST  JWT администратора   {action:"status"}         — есть ли ключ ИИ, состояние бота
//
// Распознавание: ANTHROPIC_API_KEY (Claude), иначе GEMINI_API_KEY (бесплатный Google AI Studio).
//
// Принципы: ничего не придумывать. Сомнительное число/название → ячейка помечается и ждёт подтверждения.
// Повторно присланное то же фото → «дубликат», данные второй раз не добавляются.
// Новое фото за период, у которого уже есть отчёт → новая версия, заменяет старую только после подтверждения администратора.
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-inv-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const MODELS = [Deno.env.get("INV_OCR_MODEL") || "claude-sonnet-5-5", "claude-sonnet-4-5"];
const MONTHS_GEN = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];

async function secret(key: string) {
  const { data } = await admin.from("sl_secrets").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}
async function tg(method: string, body: Record<string, unknown>) {
  const token = await secret("tg_bot_token");
  if (!token) throw new Error("Токен бота не задан");
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false }));
  if (!j.ok) throw new Error(j.description || `Telegram ${method}`);
  return j.result;
}
async function tgFile(fileId: string): Promise<{ bytes: Uint8Array; ext: string }> {
  const token = await secret("tg_bot_token");
  const f = await tg("getFile", { file_id: fileId });
  const r = await fetch(`https://api.telegram.org/file/bot${token}/${f.file_path}`);
  if (!r.ok) throw new Error("Не удалось скачать фото из Telegram");
  return { bytes: new Uint8Array(await r.arrayBuffer()), ext: (String(f.file_path).split(".").pop() || "jpg").toLowerCase() };
}
async function sha256(b: Uint8Array) {
  const h = await crypto.subtle.digest("SHA-256", b);
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, "0")).join("");
}
function b64(bytes: Uint8Array) {
  let s = ""; const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(s);
}
const mediaType = (ext: string) => ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
const tzDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(d); // YYYY-MM-DD
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const periodLabel = (y: number, m: number, p: number) => `${p === 1 ? "1–10" : p === 2 ? "11–20" : `21–${lastDay(y, m)}`} ${MONTHS_GEN[m - 1]}`;
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
const norm = (t: string) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// период по дате отправки: отчёт присылают после окончания периода
function periodFromDate(d: Date) {
  const [y, m, day] = tzDate(d).split("-").map(Number);
  if (day >= 11 && day <= 20) return { year: y, month: m, period: 1 };
  if (day >= 21) return { year: y, month: m, period: 2 };
  const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
  return { year: py, month: pm, period: 3 };
}

async function log(level: string, message: string, details: Record<string, unknown> = {}) {
  await admin.from("sl_integration_logs").insert({ integration: "inventory", level, message, details });
}
async function notifyAdmins(title: string, body: string) {
  await admin.rpc("inv_notify_admins", { ttl: title, bdy: body });
}

// ---------- распознавание ----------
const PROMPT = `Ты распознаёшь фотографию бумажной или Excel-таблицы — десятидневного отчёта магазина ковров и джай-намазов Alfajr.
Отчёт охватывает период 1–10, 11–20 или 21–конец месяца. Строки — товары (например Premium, Premium ECO, Premium BIG, Premium Kids, Premium Pluse, Luxury, Décor katta, Decot kichik, CAVERO X, EXOTICA, Butun teri, Grammofon), столбцы — цена, количество, сумма; иногда отдельно продажи и подарки (hadya/подарок/sovg'a).

ГЛАВНОЕ ПРАВИЛО: ничего не придумывай. Если цифру или название нельзя прочитать уверенно — верни null и добавь имя поля в "uncertain". Не досчитывай пропущенные значения, переписывай только то, что видно.
Количество может быть дробным (1.5, 11.5, 41.5). Запятая — десятичный разделитель.
Строки "Итого/Jami/Всего" не включай в rows — перенеси их в "totals".

Ответь ТОЛЬКО JSON без пояснений:
{
 "is_report": true|false,            // это таблица отчёта о товарах? (а не чек, фото товара, скриншот переписки)
 "period": {"year": 2026|null, "month": 1..12|null, "period": 1|2|3|null, "evidence": "текст с фото, по которому определён период, или null"},
 "has_gift_split": true|false,       // есть ли отдельные столбцы продаж и подарков
 "rows": [{"name": "как написано", "price": число|null, "qty_sold": число|null, "qty_gift": число|null, "qty_total": число|null, "amount": число|null, "uncertain": ["имя поля", ...]}],
 "totals": {"qty": число|null, "amount": число|null},
 "notes": "что было трудно прочитать, коротко по-русски"
}
Если продажи и подарки не разделены — пиши количество в "qty_total", а qty_sold и qty_gift = null.`;

// Gemini (бесплатный лимит Google AI Studio): модель выбирается из списка доступных ключу
async function geminiModels(key: string): Promise<string[]> {
  const pref = Deno.env.get("GEMINI_MODEL");
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${key}`);
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`Gemini: ${j?.error?.message || r.status}`);
  const ver = (n: string) => { const m = n.match(/gemini-(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
  const list = (j.models || [])
    .filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m: any) => String(m.name).replace(/^models\//, ""))
    .filter((n: string) => /^gemini-[\d.]+-flash/.test(n) && !/image|tts|audio|live|lite|thinking|exp/.test(n))
    .sort((a: string, b: string) => (ver(b) - ver(a)) || (/preview/.test(a) ? 1 : 0) - (/preview/.test(b) ? 1 : 0));
  return [...new Set([...(pref ? [pref] : []), ...list])].slice(0, 4);
}
async function callGemini(key: string, imgB64: string, mt: string, prompt: string) {
  let lastErr = "";
  for (const model of await geminiModels(key)) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ inline_data: { mime_type: mt, data: imgB64 } }, { text: prompt }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 8000 },
      }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) { lastErr = `Gemini ${model}: ${j?.error?.message || r.status}`; if ([404, 429, 400, 503].includes(r.status)) continue; throw new Error(lastErr); }
    const text = (j?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) { lastErr = `Gemini ${model}: ответ не в формате JSON`; continue; }
    return { model, data: JSON.parse(m[0]) } as const;
  }
  throw new Error(lastErr || "Gemini: нет доступной модели");
}

async function callAI(imgB64: string, mt: string, caption: string | null, productNames: string[]) {
  const prompt = PROMPT + `\n\nТовары в каталоге: ${productNames.join(", ")}.` + (caption ? `\nПодпись к фото: «${caption}».` : "");
  if (Deno.env.get("ANTHROPIC_API_KEY")) return await callClaude(imgB64, mt, prompt);
  const g = Deno.env.get("GEMINI_API_KEY");
  if (g) return await callGemini(g, imgB64, mt, prompt);
  return { notConfigured: true } as const;
}

async function callClaude(imgB64: string, mt: string, prompt: string) {
  const key = Deno.env.get("ANTHROPIC_API_KEY")!;
  let lastErr = "";
  for (const model of MODELS) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model, max_tokens: 4000, temperature: 0,
        messages: [{ role: "user", content: [
          { type: "image", source: { type: "base64", media_type: mt, data: imgB64 } },
          { type: "text", text: prompt },
        ] }],
      }),
    });
    const j = await r.json().catch(() => null);
    if (r.status === 404 || (j?.error?.type === "not_found_error")) { lastErr = `модель ${model} недоступна`; continue; }
    if (!r.ok) throw new Error(`ИИ: ${j?.error?.message || r.status}`);
    const text = (j.content || []).map((c: any) => c.text || "").join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("ИИ вернул ответ не в формате JSON");
    return { model, data: JSON.parse(m[0]) } as const;
  }
  throw new Error(lastErr || "ИИ недоступен");
}

const FIELD_RU: Record<string, string> = { name: "название", price: "цена", qty_sold: "продано", qty_gift: "подарено", qty_total: "количество", amount: "сумма" };
type Item = { product_id: string | null; raw_name: string; price: number | null; qty_sold: number | null; qty_gift: number | null; qty_total: number | null; amount: number | null; uncertain: string[]; note: string | null };

async function recognize(reportId: string) {
  const { data: rep } = await admin.from("inv_reports").select("*").eq("id", reportId).single();
  if (!rep?.photo_path) throw new Error("У отчёта нет фото");
  await admin.from("inv_reports").update({ status: "processing", errors: null }).eq("id", reportId);
  const { data: file, error: dlErr } = await admin.storage.from("inv-reports").download(rep.photo_path);
  if (dlErr || !file) throw new Error("Фото не найдено в хранилище");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { data: products } = await admin.from("inv_products").select("id,name,price,archived");
  const { data: aliases } = await admin.from("inv_product_aliases").select("product_id,alias_norm");
  const ai = await callAI(b64(bytes), mediaType(rep.photo_path.split(".").pop() || "jpg"), rep.caption, (products || []).filter((p) => !p.archived).map((p) => p.name));
  if ("notConfigured" in ai) {
    await admin.from("inv_reports").update({ status: "awaiting_ai", errors: "Не задан ключ ИИ (GEMINI_API_KEY или ANTHROPIC_API_KEY) — распознавание ждёт ключа. Строки можно внести вручную." }).eq("id", reportId);
    return { status: "awaiting_ai" };
  }
  const d = ai.data || {};
  if (d.is_report === false) {
    await admin.from("inv_reports").update({ status: "ignored", ocr_raw: d, ocr_model: ai.model, errors: "На фото не таблица отчёта" }).eq("id", reportId);
    return { status: "ignored" };
  }

  // период: из текста на фото, иначе по дате отправки (тогда требуется подтверждение)
  let year = num(d.period?.year), month = num(d.period?.month), period = num(d.period?.period), periodSource = "photo";
  const byDate = periodFromDate(new Date(rep.sent_at || rep.received_at));
  if (!(year && month && period && period >= 1 && period <= 3 && month >= 1 && month <= 12)) {
    if (month && period && !year) { year = byDate.year; periodSource = "photo+date"; }
    else { ({ year, month, period } = byDate); periodSource = "date"; }
  }

  const byNorm = new Map<string, string>();
  for (const p of products || []) byNorm.set(norm(p.name), p.id);
  for (const a of aliases || []) if (!byNorm.has(a.alias_norm)) byNorm.set(a.alias_norm, a.product_id);
  const priceOf = new Map((products || []).map((p) => [p.id, Number(p.price)]));

  const items: Item[] = [];
  const problems: string[] = [];
  for (const row of Array.isArray(d.rows) ? d.rows : []) {
    const raw = String(row.name ?? "").trim();
    const unc = new Set<string>((Array.isArray(row.uncertain) ? row.uncertain : []).map(String));
    const pid = raw ? byNorm.get(norm(raw)) ?? null : null;
    if (!raw) unc.add("name");
    if (raw && !pid) unc.add("name");
    const it: Item = { product_id: pid, raw_name: raw || "?", price: num(row.price), qty_sold: num(row.qty_sold), qty_gift: num(row.qty_gift), qty_total: num(row.qty_total), amount: num(row.amount), uncertain: [], note: null };
    if (!d.has_gift_split && it.qty_total === null && it.qty_sold !== null) { it.qty_total = it.qty_sold; it.qty_sold = null; }
    if (d.has_gift_split && it.qty_total === null && it.qty_sold !== null) it.qty_total = (it.qty_sold || 0) + (it.qty_gift || 0);
    // цена не видна → берём текущую цену каталога и отмечаем для проверки (историческая цена фиксируется в строке)
    if (it.price === null && pid) { it.price = priceOf.get(pid) ?? null; unc.add("price"); it.note = "Цена не видна на фото — подставлена цена каталога"; }
    // арифметическая проверка: количество × цена = сумма
    const q = d.has_gift_split ? it.qty_sold : it.qty_total;
    if (it.amount !== null && q !== null && it.price !== null && Math.abs(q * it.price - it.amount) > 0.01) {
      unc.add("amount"); it.note = [it.note, `Количество × цена = ${+(q * it.price).toFixed(2)}, а на фото ${it.amount}`].filter(Boolean).join(". ");
    }
    if (q === null && it.qty_total === null) unc.add(d.has_gift_split ? "qty_sold" : "qty_total");
    it.uncertain = [...unc];
    if (it.uncertain.length) problems.push(`${it.raw_name}: ${it.uncertain.map((u) => FIELD_RU[u] || u).join(", ")}`);
    items.push(it);
  }
  // сверка с итоговой строкой фото
  const tq = num(d.totals?.qty), ta = num(d.totals?.amount);
  const sq = items.reduce((s, i) => s + (i.qty_total ?? i.qty_sold ?? 0), 0), sa = items.reduce((s, i) => s + (i.amount ?? 0), 0);
  const totalWarn: string[] = [];
  if (tq !== null && Math.abs(tq - sq) > 0.01) totalWarn.push(`итог количества на фото ${tq}, по строкам ${+sq.toFixed(2)}`);
  if (ta !== null && Math.abs(ta - sa) > 0.01) totalWarn.push(`итог суммы на фото ${ta}, по строкам ${+sa.toFixed(2)}`);

  await admin.from("inv_report_items").delete().eq("report_id", reportId);
  if (items.length) await admin.from("inv_report_items").insert(items.map((i, k) => ({ ...i, report_id: reportId, sort: k + 1 })));

  // есть ли уже действующий отчёт за этот период → это исправленная версия
  const { data: cur } = await admin.from("inv_reports").select("id,version").eq("year", year).eq("month", month).eq("period", period).eq("is_current", true).neq("id", reportId).maybeSingle();
  const errs = [...problems, ...totalWarn, periodSource === "date" ? "Период определён по дате отправки — проверьте" : ""].filter(Boolean);
  await admin.from("inv_reports").update({
    year, month, period, period_source: periodSource, has_gift_split: Boolean(d.has_gift_split), ocr_raw: d, ocr_model: ai.model,
    version: cur ? (cur.version || 1) + 1 : 1, replaces_id: cur?.id ?? null,
    status: "needs_review", errors: errs.join("; ") || null, notes: d.notes || null, processed_at: new Date().toISOString(),
  }).eq("id", reportId);

  // полностью уверенно, период с фото, нет прежней версии → подтверждаем автоматически
  const clean = items.length > 0 && errs.length === 0 && !cur && periodSource !== "date";
  if (clean) {
    const { error } = await admin.rpc("inv_confirm_report", { p_report: reportId, p_by_system: true });
    if (error) { await admin.from("inv_reports").update({ status: "needs_review", errors: error.message }).eq("id", reportId); return { status: "needs_review", year, month, period, problems: [error.message] }; }
    return { status: "processed", year, month, period };
  }
  return { status: "needs_review", year, month, period, replaces: cur?.id ?? null, problems: errs };
}

function resultText(r: any) {
  if (!r) return null;
  const pl = r.year ? periodLabel(r.year, r.month, r.period) : "";
  if (r.status === "processed") return `✅ Отчёт за ${pl} успешно обработан.`;
  if (r.status === "duplicate") return `↩️ Этот отчёт уже получен ранее — повторно не учитывается.`;
  if (r.status === "awaiting_ai") return `📥 Фото отчёта получено и сохранено. Распознавание включится после настройки ключа ИИ.`;
  if (r.status === "needs_review") return r.replaces
    ? `📝 Получена исправленная версия отчёта за ${pl}. Старые данные заменятся после подтверждения администратора.`
    : `📝 Отчёт за ${pl} распознан, но есть ячейки для проверки (${(r.problems || []).length}). Администратор подтвердит их на сайте.`;
  return null;
}

// ---------- фото из Telegram ----------
async function fromTelegram(m: any) {
  const chatId = m.chat?.id;
  const { data: grp } = await admin.from("sl_telegram_groups").select("id").eq("chat_id", chatId).eq("active", true).maybeSingle();
  if (!grp) return { status: "ignored", reason: "chat_not_allowed" };
  let fileId: string | null = null, uniq: string | null = null;
  if (Array.isArray(m.photo) && m.photo.length) { const big = m.photo[m.photo.length - 1]; fileId = big.file_id; uniq = big.file_unique_id; }
  else if (m.document && /^image\//.test(m.document.mime_type || "")) { fileId = m.document.file_id; uniq = m.document.file_unique_id; }
  if (!fileId) return { status: "ignored", reason: "no_photo" };

  const ins = await admin.from("inv_reports").insert({
    source: "telegram", chat_id: chatId, chat_title: m.chat?.title ?? null, message_id: m.message_id,
    from_name: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || null,
    tg_file_id: fileId, tg_file_unique_id: uniq, caption: m.caption ?? null,
    sent_at: new Date((m.date || Date.now() / 1000) * 1000).toISOString(), status: "received",
  }).select("id").single();
  if (ins.error) {
    if (/duplicate key/i.test(ins.error.message)) return { status: "ignored", reason: "already_received" }; // повторная доставка того же сообщения
    throw new Error(ins.error.message);
  }
  const id = ins.data.id;
  try {
    const { bytes, ext } = await tgFile(fileId);
    const hash = await sha256(bytes);
    const { data: dup } = await admin.from("inv_reports").select("id,year,month,period").eq("photo_sha256", hash).not("status", "in", "(duplicate,ignored,failed)").neq("id", id).limit(1).maybeSingle();
    const { data: dupU } = dup ? { data: null } : await admin.from("inv_reports").select("id").eq("tg_file_unique_id", uniq).not("status", "in", "(duplicate,ignored,failed)").neq("id", id).limit(1).maybeSingle();
    const path = `${tzDate(new Date()).slice(0, 7)}/${id}.${ext}`;
    await admin.storage.from("inv-reports").upload(path, bytes, { contentType: mediaType(ext), upsert: true });
    await admin.from("inv_reports").update({ photo_path: path, photo_sha256: hash }).eq("id", id);
    const orig = dup || dupU;
    if (orig) {
      await admin.from("inv_reports").update({ status: "duplicate", duplicate_of: orig.id, errors: "То же фото уже было получено" }).eq("id", id);
      return { status: "duplicate", id };
    }
    const r = await recognize(id);
    return { ...r, id };
  } catch (e) {
    const msg = (e as Error).message;
    await admin.from("inv_reports").update({ status: "failed", errors: msg }).eq("id", id);
    await log("error", "Отчёт из Telegram не обработан: " + msg, { report_id: id });
    await notifyAdmins("Ошибка обработки отчёта", msg);
    return { status: "failed", id, error: msg };
  }
}

async function isAdmin(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const u: SupabaseClient = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: usr } = await u.auth.getUser(auth.slice(7));
  if (!usr?.user) return false;
  const { data } = await u.rpc("inv_role");
  return data === "admin";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false }, 405);
  const body = await req.json().catch(() => ({}));

  // 1) от sales-telegram
  const k = req.headers.get("x-inv-key");
  if (k) {
    const expected = await secret("inv_internal_key");
    if (!expected || k !== expected) return json({ ok: false }, 401);
    const m = body?.message;
    if (!m?.chat) return json({ ok: true, status: "ignored" });
    const r: any = await fromTelegram(m);
    const text = resultText(r);
    if (text && r.status !== "ignored") {
      try { await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text }); } catch (_) { /* ответ необязателен */ }
    }
    if (r.status === "processed") await notifyAdmins("Отчёт обработан", text || "");
    if (r.status === "needs_review") await notifyAdmins("Отчёт ждёт проверки", text || "");
    return json({ ok: true, data: r });
  }

  // 2) сайт (только администратор)
  if (!(await isAdmin(req))) return json({ ok: false, reason: "forbidden" }, 403);
  try {
    if (body.action === "status") {
      const { data: st } = await admin.from("sl_integrations").select("status,config,last_event_at,last_error").eq("key", "telegram").maybeSingle();
      const { data: groups } = await admin.from("sl_telegram_groups").select("chat_id,title,active");
      const hasC = Boolean(Deno.env.get("ANTHROPIC_API_KEY")), hasG = Boolean(Deno.env.get("GEMINI_API_KEY"));
      return json({ ok: true, data: { ai: hasC || hasG, model: hasC ? MODELS[0] : hasG ? "Gemini (Google)" : null, telegram: st, groups } });
    }
    if (body.action === "recognize") {
      const r = await recognize(String(body.report_id));
      return json({ ok: true, data: r });
    }
    if (body.action === "upload") {
      const path = String(body.path || "");
      if (!path.startsWith("manual/")) return json({ ok: false, reason: "bad_path" }, 400);
      const { data: f } = await admin.storage.from("inv-reports").download(path);
      if (!f) return json({ ok: false, reason: "Фото не найдено" }, 400);
      const hash = await sha256(new Uint8Array(await f.arrayBuffer()));
      const { data: dup } = await admin.from("inv_reports").select("id").eq("photo_sha256", hash).not("status", "in", "(duplicate,ignored,failed)").limit(1).maybeSingle();
      const ins = await admin.from("inv_reports").insert({ source: "manual", photo_path: path, photo_sha256: hash, caption: body.caption || null, sent_at: new Date().toISOString(),
        status: dup ? "duplicate" : "received", duplicate_of: dup?.id ?? null, errors: dup ? "То же фото уже было получено" : null }).select("id").single();
      if (ins.error) throw new Error(ins.error.message);
      if (dup) return json({ ok: true, data: { status: "duplicate", id: ins.data.id } });
      const r = await recognize(ins.data.id);
      return json({ ok: true, data: { ...r, id: ins.data.id } });
    }
    return json({ ok: false, reason: "unknown_action" }, 400);
  } catch (e) {
    const msg = (e as Error).message;
    if (body.report_id) await admin.from("inv_reports").update({ status: "failed", errors: msg }).eq("id", body.report_id);
    return json({ ok: false, reason: msg });
  }
});

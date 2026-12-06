// ALFAJR · SALES DEPARTMENT — Edge Function "sales-telegram"
// Деплой с ОТКЛЮЧЁННОЙ проверкой JWT (Verify JWT = off): Telegram не умеет присылать JWT.
// Защита: Telegram-запросы проверяются по секретному заголовку X-Telegram-Bot-Api-Secret-Token,
// запросы приложения — по JWT пользователя (только CEO), cron — по x-cron-key.
//
// Режимы:
//   POST (от Telegram)                      — приём update, передача в sl_tg_ingest (идемпотентно)
//   POST {action:"setup", token}            — CEO: сохранить токен, установить webhook
//   POST {action:"status"}                  — CEO: getMe + getWebhookInfo
//   POST {action:"health"}                  — CEO или cron: проверка, Disconnected/восстановление
//   POST {action:"test", chat_id}           — CEO: тестовое сообщение в группу
//   POST {action:"disconnect"}              — CEO: удалить webhook
//   Фото в разрешённой группе дополнительно передаётся в функцию inv-reports (учёт и остатки)
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key, x-telegram-bot-api-secret-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const FN_URL = `${URL_}/functions/v1/sales-telegram`;

async function secret(key: string): Promise<string | null> {
  const { data } = await admin.from("sl_secrets").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}
async function setSecret(key: string, value: string) {
  const { error } = await admin.from("sl_secrets").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw new Error("Не удалось сохранить секрет на сервере: " + error.message);
}
async function tg(method: string, body: Record<string, unknown> = {}) {
  const token = await secret("tg_bot_token");
  if (!token) throw new Error("Токен бота не задан");
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({ ok: false, description: "bad response" }));
  if (!j.ok) throw new Error(j.description || `Telegram ${method} error`);
  return j.result;
}
async function log(level: string, message: string, details: Record<string, unknown> = {}) {
  await admin.from("sl_integration_logs").insert({ integration: "telegram", level, message, details });
}
async function setStatus(patch: Record<string, unknown>) {
  await admin.from("sl_integrations").update({ ...patch, updated_at: new Date().toISOString() }).eq("key", "telegram");
}
async function notifyCeo(title: string, body: string) {
  const { data } = await admin.from("hr_profiles").select("id").eq("role", "admin").eq("status", "active");
  if (data?.length) await admin.from("hr_notifications").insert(data.map((p) => ({ user_id: p.id, category: "sales", title, body, link: "#/s-integrations" })));
}
function randomKey() {
  const a = new Uint8Array(24); crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function isCeo(req: Request): Promise<boolean> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const userClient: SupabaseClient = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: u } = await userClient.auth.getUser(auth.slice(7));
  if (!u?.user) return false;
  const { data } = await userClient.rpc("sl_is_ceo");
  return data === true;
}

// ---------- проверка здоровья ----------
async function health() {
  const now = new Date();
  let problem: string | null = null;
  let info: any = null;
  try {
    info = await tg("getWebhookInfo");
    if (info.url !== FN_URL) problem = "Webhook не установлен на сервер приложения";
    else if (info.last_error_date && now.getTime() / 1000 - info.last_error_date < 15 * 60) problem = `Ошибка доставки: ${info.last_error_message || "неизвестно"}`;
  } catch (e) {
    problem = `Нет связи с Telegram: ${(e as Error).message}`;
  }
  const { data: st } = await admin.from("sl_integrations").select("status").eq("key", "telegram").single();
  if (problem) {
    if (st?.status !== "disconnected") {
      await admin.from("sl_bot_outages").insert({ reason: problem });
      await notifyCeo("Telegram-бот отключился", problem);
    }
    await setStatus({ status: "disconnected", last_error: problem, last_check_at: now.toISOString() });
    await log("error", problem, { webhook: info });
  } else {
    if (st?.status === "disconnected") {
      const { data: o } = await admin.from("sl_bot_outages").select("id,started_at").is("ended_at", null).order("started_at", { ascending: false }).limit(1).maybeSingle();
      if (o) await admin.from("sl_bot_outages").update({ ended_at: now.toISOString() }).eq("id", o.id);
      // Telegram хранит недоставленные update до 24 ч и досылает их сам; повтор безопасен (идемпотентность по chat_id+message_id)
      await notifyCeo("Telegram-бот снова работает", `Связь восстановлена. Ожидающих сообщений: ${info?.pending_update_count ?? 0} — они будут обработаны без двойного учёта.`);
      await log("info", "Связь восстановлена", { pending: info?.pending_update_count });
    }
    await setStatus({ status: "connected", last_error: null, last_check_at: now.toISOString() });
  }
  return { ok: !problem, problem, pending: info?.pending_update_count ?? null, url: info?.url ?? null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, reason: "method" }, 405);

  // ---------- 1. Webhook от Telegram ----------
  const tgSecret = req.headers.get("x-telegram-bot-api-secret-token");
  if (tgSecret) {
    const expected = await secret("tg_webhook_secret");
    if (!expected || tgSecret !== expected) return json({ ok: false }, 401);
    const upd = await req.json().catch(() => null);
    if (!upd) return json({ ok: true });
    const m = upd.message || upd.edited_message || upd.channel_post || upd.edited_channel_post;
    if (!m || !m.chat) return json({ ok: true });
    // Учёт и остатки: фото десятидневных отчётов передаются в inv-reports (в фоне, учёт продаж не затрагивается)
    if ((Array.isArray(m.photo) && m.photo.length) || /^image\//.test(m.document?.mime_type || "")) {
      const invKey = await secret("inv_internal_key");
      if (invKey) {
        const job = fetch(`${URL_}/functions/v1/inv-reports`, { method: "POST", headers: { "Content-Type": "application/json", "x-inv-key": invKey }, body: JSON.stringify({ message: m }) })
          .catch((e) => log("error", "inv-reports недоступна: " + (e as Error).message, { message_id: m.message_id }));
        try { EdgeRuntime.waitUntil(job); } catch (_) { await job; }
      }
    }
    const text = m.text ?? m.caption ?? "";
    const { data, error } = await admin.rpc("sl_tg_ingest", {
      p: {
        chat_id: m.chat.id, chat_title: m.chat.title ?? null, message_id: m.message_id, update_id: upd.update_id,
        text, from_id: m.from?.id ?? null,
        from_name: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || m.author_signature || null,
        date: m.date, edited: Boolean(upd.edited_message || upd.edited_channel_post),
      },
    });
    if (error) {
      await log("error", "Ошибка обработки сообщения: " + error.message, { update_id: upd.update_id });
      // 500 => Telegram повторит доставку позже; повтор безопасен
      return json({ ok: false }, 500);
    }
    // ответ в группу только при ошибке формата — чтобы оператор сразу исправил
    try {
      const st = (data as any)?.status;
      if (st === "invalid" || st === "unknown_operator") {
        const text = st === "invalid"
          ? `⚠️ Hisobga olinmadi / Не учтено\n• ${((data as any).errors || []).join("\n• ")}\nXabarni tahrirlang yoki qayta yuboring. / Исправьте сообщение или отправьте заново.`
          : `⏳ Sotuvchi «${(data as any).seller || ""}» tizimda topilmadi. Rahbar bog‘lagach, sotuv avtomatik hisobga olinadi. / Продавец не найден — учтётся автоматически после привязки.`;
        await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text });
      }
    } catch (_) { /* ответ в чат не обязателен */ }
    return json({ ok: true });
  }

  const body = await req.json().catch(() => ({}));
  const action = body?.action;

  // ---------- 2. Cron ----------
  const cronKey = req.headers.get("x-cron-key");
  if (cronKey) {
    const expected = await secret("cron_key");
    if (!expected || cronKey !== expected) return json({ ok: false }, 401);
    if (action === "health") return json({ ok: true, data: await health() });
    return json({ ok: false, reason: "unknown_action" }, 400);
  }

  // ---------- 3. Приложение (только CEO) ----------
  if (!(await isCeo(req))) return json({ ok: false, reason: "forbidden" }, 403);
  try {
    if (action === "setup") {
      const token = String(body.token || "").trim();
      if (!/^\d+:[\w-]{30,}$/.test(token)) return json({ ok: false, reason: "Неверный формат токена (пример: 123456:ABC...)" });
      await setSecret("tg_bot_token", token);
      const whs = randomKey();
      await setSecret("tg_webhook_secret", whs);
      if (!(await secret("cron_key"))) await setSecret("cron_key", randomKey());
      const me = await tg("getMe");
      await tg("setWebhook", { url: FN_URL, secret_token: whs, allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post"], drop_pending_updates: false });
      await setStatus({ status: "connected", last_error: null, last_check_at: new Date().toISOString(), config: { bot_username: me.username, bot_id: me.id, webhook: FN_URL } });
      await log("info", `Бот @${me.username} подключён`);
      return json({ ok: true, data: { username: me.username } });
    }
    if (action === "status") {
      const me = await tg("getMe"); const info = await tg("getWebhookInfo");
      return json({ ok: true, data: { username: me.username, webhook_ok: info.url === FN_URL, pending: info.pending_update_count, last_error: info.last_error_message || null, last_error_date: info.last_error_date || null } });
    }
    if (action === "health") return json({ ok: true, data: await health() });
    if (action === "test") {
      await tg("sendMessage", { chat_id: body.chat_id, text: "✅ Alfajr Sales Bot подключён к этой группе. Сообщения SALE / HADYA / REFUND будут учитываться автоматически." });
      return json({ ok: true });
    }
    if (action === "disconnect") {
      await tg("deleteWebhook", {});
      await setStatus({ status: "not_configured", config: {} });
      await admin.from("sl_secrets").delete().in("key", ["tg_bot_token", "tg_webhook_secret"]);
      await log("warn", "Бот отключён администратором");
      return json({ ok: true });
    }
    return json({ ok: false, reason: "unknown_action" }, 400);
  } catch (e) {
    const msg = (e as Error).message;
    await log("error", msg, { action });
    await setStatus({ last_error: msg });
    return json({ ok: false, reason: msg });
  }
});

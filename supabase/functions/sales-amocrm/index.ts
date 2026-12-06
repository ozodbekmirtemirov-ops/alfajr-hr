// ALFAJR · SALES DEPARTMENT — Edge Function "sales-amocrm"
// Официальный API amoCRM v4 + OAuth 2.0. Деплой с Verify JWT = off
// (amoCRM возвращает браузер на этот адрес без JWT; запросы приложения проверяются вручную — только CEO).
//
//   POST {action:"save_config", subdomain, client_id, client_secret, app_url} — CEO
//   POST {action:"auth_url"}                                                 — CEO: ссылка на вход в amoCRM
//   GET  ?code=…&state=…&referer=…                                            — возврат из amoCRM (OAuth)
//   POST {action:"sync", full?:bool}                                         — CEO вручную, или cron (x-cron-key)
//   POST {action:"set_auto", value:bool}                                     — CEO
//   POST {action:"disconnect"}                                               — CEO
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const FN_URL = `${URL_}/functions/v1/sales-amocrm`;

async function secret(k: string) { const { data } = await admin.from("sl_secrets").select("value").eq("key", k).maybeSingle(); return data?.value ?? null; }
async function setSecret(k: string, v: string) { const { error } = await admin.from("sl_secrets").upsert({ key: k, value: v, updated_at: new Date().toISOString() }); if (error) throw new Error("Не удалось сохранить секрет на сервере: " + error.message); }
async function log(level: string, message: string, details: Record<string, unknown> = {}) { await admin.from("sl_integration_logs").insert({ integration: "amocrm", level, message, details }); }
async function integ() { const { data } = await admin.from("sl_integrations").select("*").eq("key", "amocrm").single(); return data; }
async function setInteg(p: Record<string, unknown>) { await admin.from("sl_integrations").update({ ...p, updated_at: new Date().toISOString() }).eq("key", "amocrm"); }
async function notifyCeo(title: string, body: string) {
  const { data } = await admin.from("hr_profiles").select("id").eq("role", "admin").eq("status", "active");
  if (data?.length) await admin.from("hr_notifications").insert(data.map((p) => ({ user_id: p.id, category: "sales", title, body, link: "#/s-integrations" })));
}
function rnd() { const a = new Uint8Array(20); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join(""); }
async function isCeo(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const c = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u } = await c.auth.getUser(auth.slice(7));
  if (!u?.user) return false;
  const { data } = await c.rpc("sl_is_ceo");
  return data === true;
}
const ts = (u?: number | null) => (u ? new Date(u * 1000).toISOString() : null);

// ---------- OAuth токены ----------
async function tokenRequest(body: Record<string, string>) {
  const domain = await secret("amo_domain");
  const r = await fetch(`https://${domain}/oauth2/access_token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`amoCRM OAuth: ${j.hint || j.title || j.detail || r.status}`);
  await setSecret("amo_access_token", j.access_token);
  await setSecret("amo_refresh_token", j.refresh_token);
  await setSecret("amo_expires_at", String(Date.now() + (j.expires_in - 120) * 1000));
}
async function accessToken() {
  const exp = Number(await secret("amo_expires_at") || 0);
  if (Date.now() < exp) return (await secret("amo_access_token"))!;
  const rt = await secret("amo_refresh_token");
  if (!rt) throw new Error("amoCRM не авторизован");
  await tokenRequest({ client_id: (await secret("amo_client_id"))!, client_secret: (await secret("amo_client_secret"))!, grant_type: "refresh_token", refresh_token: rt, redirect_uri: FN_URL });
  return (await secret("amo_access_token"))!;
}
async function api(path: string): Promise<any> {
  const domain = await secret("amo_domain");
  const tok = await accessToken();
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`https://${domain}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
    if (r.status === 204) return null;
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 1100 * (attempt + 1))); continue; }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`amoCRM ${path.split("?")[0]}: ${j?.title || j?.detail || r.status}`);
    return j;
  }
  throw new Error("amoCRM: слишком много запросов");
}
// все страницы (amoCRM: не более 7 запросов в секунду)
async function all(path: string, key: string, maxPages = 200) {
  const out: any[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const j = await api(`${path}${sep}limit=250&page=${page}`);
    const items = j?._embedded?.[key] || [];
    out.push(...items);
    if (!j?._links?.next || items.length === 0) break;
    await new Promise((ok) => setTimeout(ok, 160));
  }
  return out;
}

// ---------- Синхронизация ----------
async function sync(trigger: "manual" | "auto", full = false) {
  const it = await integ();
  const { data: run } = await admin.from("sl_sync_runs").insert({ trigger }).select().single();
  const since = !full && it?.last_sync_at ? Math.floor(new Date(it.last_sync_at).getTime() / 1000) - 600 : Math.floor(Date.now() / 1000) - 180 * 86400;
  const stats: Record<string, number> = {};
  try {
    // пользователи amoCRM — для сопоставления с операторами
    const users = await all("/api/v4/users", "users", 5);
    stats.users = users.length;
    await setInteg({ config: { ...(it?.config || {}), users: users.map((u: any) => ({ id: u.id, name: u.name, email: u.email })) } });

    // воронки и статусы (142 = успешно, 143 = закрыто и не реализовано)
    const pipes = await all("/api/v4/leads/pipelines", "pipelines", 2);
    const { data: existing } = await admin.from("sl_crm_stage_map").select("pipeline_id,status_id");
    const known = new Set((existing || []).map((x: any) => `${x.pipeline_id}:${x.status_id}`));
    const maps: any[] = [];
    for (const p of pipes) {
      const sts = (p._embedded?.statuses || []).sort((a: any, b: any) => a.sort - b.sort);
      sts.forEach((s: any, i: number) => {
        const key = `${p.id}:${s.id}`;
        const stage = s.id === 142 ? "won" : s.id === 143 ? "lost" : i === 0 || s.type === 1 ? "new" : "in_progress";
        if (!known.has(key)) maps.push({ pipeline_id: p.id, status_id: s.id, status_name: s.name, pipeline_name: p.name, stage });
        else maps.push({ pipeline_id: p.id, status_id: s.id, status_name: s.name, pipeline_name: p.name });
      });
    }
    for (const m of maps) {
      if (m.stage) await admin.from("sl_crm_stage_map").upsert(m);
      else await admin.from("sl_crm_stage_map").update({ status_name: m.status_name, pipeline_name: m.pipeline_name }).eq("pipeline_id", m.pipeline_id).eq("status_id", m.status_id);
    }
    stats.statuses = maps.length;

    // сделки (leads)
    const leads = await all(`/api/v4/leads?with=contacts,loss_reason&filter[updated_at][from]=${since}`, "leads");
    stats.leads = leads.length;
    for (let i = 0; i < leads.length; i += 200) {
      const rows = leads.slice(i, i + 200).map((l: any) => ({
        amo_id: l.id, name: l.name, price: l.price ?? null, pipeline_id: l.pipeline_id, status_id: l.status_id,
        responsible_amo_id: l.responsible_user_id,
        contact_id: (l._embedded?.contacts || []).find((c: any) => c.is_main)?.id ?? l._embedded?.contacts?.[0]?.id ?? null,
        loss_reason: l._embedded?.loss_reason?.[0]?.name ?? null,
        created_at_crm: ts(l.created_at), closed_at: ts(l.closed_at), updated_at_crm: ts(l.updated_at), synced_at: new Date().toISOString(),
      }));
      const { error } = await admin.from("sl_crm_leads").upsert(rows);
      if (error) throw new Error("leads: " + error.message);
    }

    // контакты (клиенты)
    const contacts = await all(`/api/v4/contacts?filter[updated_at][from]=${since}`, "contacts");
    stats.contacts = contacts.length;
    const field = (c: any, code: string) => (c.custom_fields_values || []).find((f: any) => f.field_code === code)?.values?.[0]?.value ?? null;
    for (let i = 0; i < contacts.length; i += 200) {
      const { error } = await admin.from("sl_crm_contacts").upsert(contacts.slice(i, i + 200).map((c: any) => ({
        amo_id: c.id, name: c.name, phone: field(c, "PHONE"), email: field(c, "EMAIL"), responsible_amo_id: c.responsible_user_id,
        created_at_crm: ts(c.created_at), updated_at_crm: ts(c.updated_at), synced_at: new Date().toISOString(),
      })));
      if (error) throw new Error("contacts: " + error.message);
    }

    // задачи
    const tasks = await all(`/api/v4/tasks?filter[updated_at][from]=${since}`, "tasks");
    stats.tasks = tasks.length;
    const { data: mem } = await admin.from("sl_members").select("employee_id,amo_user_id").not("amo_user_id", "is", null);
    const byAmo = new Map((mem || []).map((m: any) => [Number(m.amo_user_id), m.employee_id]));
    const taskRows = tasks.filter((t: any) => byAmo.has(t.responsible_user_id)).map((t: any) => ({
      source: "amocrm", amo_id: t.id, employee_id: byAmo.get(t.responsible_user_id), lead_id: t.entity_type === "leads" ? t.entity_id : null,
      title: t.text || "Задача amoCRM", due_at: ts(t.complete_till), status: t.is_completed ? "done" : "open",
      done_at: t.is_completed ? ts(t.updated_at) : null, result: t.result?.text ?? null, created_by: null,
    }));
    for (let i = 0; i < taskRows.length; i += 200) {
      const { error } = await admin.from("sl_tasks").upsert(taskRows.slice(i, i + 200), { onConflict: "amo_id" });
      if (error) throw new Error("tasks: " + error.message);
    }

    // история смены статусов
    const events = await all(`/api/v4/events?filter[type]=lead_status_changed&filter[created_at][from]=${since}`, "events");
    stats.status_events = events.length;
    const evRows = events.map((e: any) => ({
      amo_id: String(e.id), lead_id: e.entity_id,
      from_status: e.value_before?.[0]?.lead_status?.id ?? null, to_status: e.value_after?.[0]?.lead_status?.id ?? null,
      employee_id: byAmo.get(e.created_by) ?? null, created_at_crm: ts(e.created_at),
    }));
    for (let i = 0; i < evRows.length; i += 200) {
      const { error } = await admin.from("sl_crm_lead_events").upsert(evRows.slice(i, i + 200));
      if (error) throw new Error("events: " + error.message);
    }

    // звонки — если телефония пишет их в amoCRM (примечания call_in / call_out)
    let calls: any[] = [];
    try { calls = await all(`/api/v4/leads/notes?filter[note_type][]=call_in&filter[note_type][]=call_out&filter[updated_at][from]=${since}`, "notes"); }
    catch (e) { await log("warn", "Звонки недоступны через API: " + (e as Error).message); }
    stats.calls = calls.length;
    const callRows = calls.map((n: any) => ({
      amo_id: String(n.id), lead_id: n.entity_id, employee_id: byAmo.get(n.responsible_user_id) ?? byAmo.get(n.created_by) ?? null,
      direction: n.note_type === "call_in" ? "in" : "out", duration_s: n.params?.duration ?? null, phone: n.params?.phone ?? null,
      recording_url: n.params?.link ?? null, called_at: ts(n.created_at),
    }));
    for (let i = 0; i < callRows.length; i += 200) {
      const { error } = await admin.from("sl_crm_calls").upsert(callRows.slice(i, i + 200));
      if (error) throw new Error("calls: " + error.message);
    }

    // пересчёт: этап воронки, оператор, «обработан», повторные звонки
    const { error: re } = await admin.rpc("sl_crm_after_sync");
    if (re) throw new Error("after_sync: " + re.message);

    await admin.from("sl_sync_runs").update({ status: "ok", finished_at: new Date().toISOString(), stats }).eq("id", run!.id);
    await setInteg({ status: "connected", last_sync_at: new Date().toISOString(), last_error: null });
    return stats;
  } catch (e) {
    const msg = (e as Error).message;
    await admin.from("sl_sync_runs").update({ status: "error", finished_at: new Date().toISOString(), stats, error: msg }).eq("id", run!.id);
    await setInteg({ status: "error", last_error: msg });
    await log("error", "Синхронизация: " + msg, stats);
    await notifyCeo("Ошибка синхронизации amoCRM", msg);
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);

  // ---------- возврат из amoCRM после входа ----------
  if (req.method === "GET") {
    const code = url.searchParams.get("code"), state = url.searchParams.get("state"), referer = url.searchParams.get("referer");
    const back = (await secret("amo_app_url")) || "/";
    const page = (ok: boolean, msg: string) => new Response(
      `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><body style="font:16px -apple-system,sans-serif;padding:40px;text-align:center;background:#F7F3EE;color:#1F1712"><h2>${ok ? "amoCRM подключён" : "Ошибка подключения"}</h2><p>${msg.replace(/</g, "&lt;")}</p><p><a href="${back}#/s-integrations" style="color:#6B4A35">Вернуться в приложение</a></p></body>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } });
    if (!code || !state || state !== (await secret("amo_oauth_state"))) return page(false, "Неверный или устаревший запрос. Начните подключение заново.");
    try {
      if (referer && /^[\w.-]+\.(amocrm\.(ru|com)|kommo\.com)$/.test(referer)) await setSecret("amo_domain", referer);
      await tokenRequest({ client_id: (await secret("amo_client_id"))!, client_secret: (await secret("amo_client_secret"))!, grant_type: "authorization_code", code, redirect_uri: FN_URL });
      await admin.from("sl_secrets").delete().eq("key", "amo_oauth_state");
      await setInteg({ status: "connected", last_error: null, config: { ...((await integ())?.config || {}), domain: await secret("amo_domain") } });
      await log("info", "OAuth-авторизация amoCRM выполнена");
      sync("manual", true).catch(() => {});
      return page(true, "Первая синхронизация запущена. Через пару минут данные появятся в разделе «Интеграции».");
    } catch (e) {
      await log("error", (e as Error).message); await setInteg({ status: "error", last_error: (e as Error).message });
      return page(false, (e as Error).message);
    }
  }

  const body = await req.json().catch(() => ({}));
  const action = body?.action;

  const cronKey = req.headers.get("x-cron-key");
  if (cronKey) {
    if (cronKey !== (await secret("cron_key"))) return json({ ok: false }, 401);
    const it = await integ();
    if (action !== "sync" || !it?.auto_sync || it.status === "not_configured") return json({ ok: true, skipped: true });
    try { return json({ ok: true, data: await sync("auto") }); } catch (e) { return json({ ok: false, reason: (e as Error).message }); }
  }

  if (!(await isCeo(req))) return json({ ok: false, reason: "forbidden" }, 403);
  try {
    if (action === "save_config") {
      const sub = String(body.subdomain || "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      const domain = sub.includes(".") ? sub : `${sub}.amocrm.ru`;
      if (!/^[\w.-]+\.(amocrm\.(ru|com)|kommo\.com)$/.test(domain)) return json({ ok: false, reason: "Укажите адрес аккаунта, например alfajr.amocrm.ru" });
      if (!body.client_id || !body.client_secret) return json({ ok: false, reason: "Нужны ID интеграции и секретный ключ" });
      await setSecret("amo_domain", domain);
      await setSecret("amo_client_id", String(body.client_id).trim());
      await setSecret("amo_client_secret", String(body.client_secret).trim());
      if (body.app_url) await setSecret("amo_app_url", String(body.app_url));
      if (!(await secret("cron_key"))) await setSecret("cron_key", rnd());
      await setInteg({ config: { ...((await integ())?.config || {}), domain, redirect_uri: FN_URL } });
      return json({ ok: true, data: { redirect_uri: FN_URL } });
    }
    if (action === "auth_url") {
      const cid = await secret("amo_client_id");
      if (!cid) return json({ ok: false, reason: "Сначала сохраните данные интеграции" });
      const st = rnd(); await setSecret("amo_oauth_state", st);
      if (body.app_url) await setSecret("amo_app_url", String(body.app_url));
      return json({ ok: true, data: { url: `https://www.amocrm.ru/oauth?client_id=${encodeURIComponent(cid)}&state=${st}&mode=post_message` } });
    }
    if (action === "sync") return json({ ok: true, data: await sync("manual", Boolean(body.full)) });
    if (action === "set_auto") { await setInteg({ auto_sync: Boolean(body.value) }); return json({ ok: true }); }
    if (action === "disconnect") {
      await admin.from("sl_secrets").delete().in("key", ["amo_access_token", "amo_refresh_token", "amo_expires_at", "amo_client_secret", "amo_oauth_state"]);
      await setInteg({ status: "not_configured", last_error: null });
      await log("warn", "amoCRM отключён администратором");
      return json({ ok: true });
    }
    return json({ ok: false, reason: "unknown_action" }, 400);
  } catch (e) {
    return json({ ok: false, reason: (e as Error).message });
  }
});

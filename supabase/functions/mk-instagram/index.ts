// ALFAJR · ОТДЕЛ МАРКЕТИНГА — Edge Function "mk-instagram"
// Забирает из официального Instagram API: профиль, публикации и Reels со статистикой, комментарии.
// Токен лежит только на сервере (sl_secrets.mk_ig_token), приложение его не видит.
//   POST {action:"sync", full?:bool}  — CEO/руководитель маркетинга из приложения, или cron (x-cron-key)
//   POST {action:"test"}              — проверить токен, вернуть имя аккаунта
// Деплой: Verify JWT = off (запросы проверяются вручную).
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const V = "v22.0";

async function secret(k: string) { const { data } = await admin.from("sl_secrets").select("value").eq("key", k).maybeSingle(); return (data?.value as string) ?? null; }
async function setSecret(k: string, v: string) { await admin.from("sl_secrets").upsert({ key: k, value: v, updated_at: new Date().toISOString() }); }

async function allowed(req: Request) {
  const ck = req.headers.get("x-cron-key");
  if (ck) return ck === (await secret("cron_key"));
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const c = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u } = await c.auth.getUser(auth.slice(7));
  if (!u?.user) return false;
  const { data } = await c.rpc("mk_is_lead");
  return data === true;
}

async function notifyLeads(title: string, body: string, link: string) {
  const { data: a } = await admin.from("hr_profiles").select("id").eq("role", "admin").eq("status", "active");
  const { data: l } = await admin.from("mk_members").select("employee_id").eq("mk_role", "lead").eq("active", true);
  const ids = [...new Set([...(a || []).map((x) => x.id), ...(l || []).map((x) => x.employee_id)])];
  if (ids.length) await admin.from("hr_notifications").insert(ids.map((id) => ({ user_id: id, category: "system", title, body, link })));
}

// ---------- тональность комментария (узбекский латиница/кириллица, русский, эмодзи) ----------
const NEG = /(yomon|qimmat|sifatsiz|sifati past|aldad|aldov|aldash|kelmadi|kech qoldi|buzil|yirtil|qaytar|pulimni|плох|дорог|обман|развод|не приш|не довез|брак|ужас|отврат|верните|кидал|мошен|жалоба|разочар|худш|не советую|ёмон|қиммат|сифатсиз|алдад|келмади|👎|😡|🤬|😤|💩)/i;
const QST = /(\?|narx|narhi|qancha|qanaqa|qayerda|qayerdan|manzil|dostavka|yetkaz|bormi|bor mi|bo'ladimi|olsa bo|razmer|o'lcham|rang|цена|сколько|стоит|где |адрес|доставк|есть ли|размер|цвет|как заказ|нарх|қанча|қаерда|етказ|борми|ўлчам)/i;
const POS = /(zo'r|zor|ajoyib|chiroyli|rahmat|yoqdi|gap yo'q|super|супер|класс|красив|спасибо|отлично|шикарн|прекрасн|молодц|зўр|ажойиб|чиройли|раҳмат|ёқди|❤|😍|🔥|👍|🥰|💯|👏|✨|💖|🤩)/i;
function sentiment(t: string) {
  const s = t || "";
  if (NEG.test(s)) return "negative";
  if (QST.test(s)) return "question";
  if (POS.test(s)) return "positive";
  return "neutral";
}

// ---------- запросы к API ----------
type Ctx = { base: string; token: string; account: string };
async function g(ctx: Ctx, path: string, params: Record<string, string> = {}) {
  const u = new URL(path.startsWith("http") ? path : `${ctx.base}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (!u.searchParams.has("access_token")) u.searchParams.set("access_token", ctx.token);
  const r = await fetch(u.toString());
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j?.error?.message || `HTTP ${r.status}`);
  return j;
}
async function pages(ctx: Ctx, path: string, params: Record<string, string>, max: number) {
  const out: any[] = [];
  let j = await g(ctx, path, params);
  while (true) {
    out.push(...(j.data || []));
    if (out.length >= max || !j.paging?.next) break;
    j = await g(ctx, j.paging.next);
  }
  return out.slice(0, max);
}

async function context(): Promise<Ctx> {
  const token = await secret("mk_ig_token");
  if (!token) throw new Error("Instagram не подключён: вставьте токен в «Маркетинг → Настройки».");
  const api = (await secret("mk_ig_api")) || (token.startsWith("EA") ? "facebook" : "instagram");
  let account = (await secret("mk_ig_account")) || "";
  const base = api === "facebook" ? `https://graph.facebook.com/${V}` : `https://graph.instagram.com/${V}`;
  const ctx = { base, token, account };
  if (api === "facebook" && !account) {
    const pg = await g(ctx, "me/accounts", { fields: "instagram_business_account{id,username}" });
    const ig = (pg.data || []).map((p: any) => p.instagram_business_account).find((x: any) => x?.id);
    if (!ig) throw new Error("К этой Facebook-странице не привязан бизнес-аккаунт Instagram.");
    account = ig.id; await setSecret("mk_ig_account", account); ctx.account = account;
  }
  if (api === "instagram" && !account) ctx.account = "me";
  return ctx;
}

// раз в неделю продлеваем долгоживущий токен Instagram (живёт 60 дней)
async function maybeRefresh(ctx: Ctx) {
  if (!ctx.base.includes("graph.instagram.com")) return;
  const last = await secret("mk_ig_refreshed");
  if (last && Date.now() - Date.parse(last) < 7 * 864e5) return;
  try {
    const j = await g(ctx, "https://graph.instagram.com/refresh_access_token", { grant_type: "ig_refresh_token", access_token: ctx.token });
    if (j.access_token) { await setSecret("mk_ig_token", j.access_token); ctx.token = j.access_token; }
  } catch (_) { /* короткоживущий токен не продлевается — не страшно */ }
  await setSecret("mk_ig_refreshed", new Date().toISOString());
}

async function insights(ctx: Ctx, m: any) {
  const reels = m.media_product_type === "REELS";
  const sets = reels
    ? ["views,reach,saved,shares,total_interactions,ig_reels_avg_watch_time", "views,reach,saved,shares,total_interactions", "reach,saved,shares", "reach"]
    : ["views,reach,saved,shares,total_interactions", "reach,saved,shares,total_interactions", "reach,saved", "reach"];
  for (const metric of sets) {
    try {
      const j = await g(ctx, `${m.id}/insights`, { metric });
      const o: Record<string, number> = {};
      for (const d of j.data || []) o[d.name] = d.values?.[0]?.value ?? d.total_value?.value ?? 0;
      return o;
    } catch (_) { /* метрика недоступна для этого типа — пробуем короче */ }
  }
  return {};
}

async function sync(full: boolean) {
  const ctx = await context();
  await maybeRefresh(ctx);
  const me = ctx.account;
  const prof = await g(ctx, me, { fields: "id,username,name,profile_picture_url,followers_count,follows_count,media_count" });
  const accId = String(prof.id || prof.user_id);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());
  await admin.from("mk_accounts").upsert({
    id: accId, username: prof.username, name: prof.name, picture: prof.profile_picture_url,
    followers: prof.followers_count, follows: prof.follows_count, media_count: prof.media_count,
    api: ctx.base.includes("facebook") ? "facebook" : "instagram", last_error: null,
  });
  const day: Record<string, unknown> = { account_id: accId, day: today, followers: prof.followers_count, media_count: prof.media_count };
  try {
    const ai = await g(ctx, `${me}/insights`, { metric: "reach,views,profile_views", period: "day", metric_type: "total_value" });
    for (const d of ai.data || []) day[d.name === "profile_views" ? "profile_views" : d.name] = d.total_value?.value ?? d.values?.[0]?.value ?? null;
  } catch (_) { /* статистика аккаунта может быть недоступна */ }
  await admin.from("mk_account_daily").upsert(day);

  const media = await pages(ctx, `${me}/media`, {
    fields: "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count", limit: "50",
  }, full ? 300 : 60);

  // медиана просмотров для «залетевших»
  const { data: old } = await admin.from("mk_posts").select("id,views,viral_notified").eq("account_id", accId);
  const oldMap = new Map((old || []).map((p: any) => [p.id, p]));
  const now = Date.now();
  let posts = 0, newComments = 0, negatives: string[] = [];
  const rows: any[] = [];
  for (const m of media) {
    const age = (now - Date.parse(m.timestamp)) / 864e5;
    const ins = full || age < 45 || !oldMap.has(m.id) ? await insights(ctx, m) : null;
    const row: any = {
      id: m.id, account_id: accId,
      kind: m.media_product_type === "REELS" ? "reels" : m.media_type === "CAROUSEL_ALBUM" ? "carousel" : m.media_type === "VIDEO" ? "video" : "photo",
      product_type: m.media_product_type, caption: m.caption || "", permalink: m.permalink,
      thumb: m.thumbnail_url || (m.media_type === "IMAGE" || m.media_type === "CAROUSEL_ALBUM" ? m.media_url : null),
      posted_at: m.timestamp, likes: m.like_count ?? 0, comments: m.comments_count ?? 0, updated_at: new Date().toISOString(),
    };
    if (ins) {
      row.views = ins.views ?? ins.plays ?? 0; row.reach = ins.reach ?? 0; row.saves = ins.saved ?? 0; row.shares = ins.shares ?? 0;
      row.interactions = ins.total_interactions ?? (row.likes + row.comments + row.saves + row.shares);
      if (ins.ig_reels_avg_watch_time != null) row.avg_watch_ms = Math.round(ins.ig_reels_avg_watch_time);
    }
    rows.push(row); posts++;
  }
  if (rows.length) {
    const { error } = await admin.from("mk_posts").upsert(rows);
    if (error) throw new Error("Сохранение публикаций: " + error.message);
    const hist = rows.filter((r) => r.views != null && (now - Date.parse(r.posted_at)) / 864e5 < 14)
      .map((r) => ({ post_id: r.id, views: r.views, reach: r.reach, likes: r.likes, comments: r.comments, saves: r.saves, shares: r.shares }));
    if (hist.length) await admin.from("mk_post_history").insert(hist);
  }

  // залетевшие: просмотры ≥ 2× медианы последних 30 публикаций и ≥ 1000
  const { data: all } = await admin.from("mk_posts").select("id,views,caption,permalink,viral_notified").eq("account_id", accId).order("posted_at", { ascending: false }).limit(30);
  const vs = (all || []).map((p: any) => p.views || 0).sort((a: number, b: number) => a - b);
  const med = vs.length ? vs[Math.floor(vs.length / 2)] : 0;
  for (const p of all || []) {
    if (!p.viral_notified && med > 0 && p.views >= 2 * med && p.views >= 1000) {
      await admin.from("mk_posts").update({ viral_notified: true }).eq("id", p.id);
      await notifyLeads("Видео залетело", `${(p.caption || "Публикация").split("\n")[0].slice(0, 70)} — ${p.views.toLocaleString("ru-RU")} просмотров (×${(p.views / med).toFixed(1)} от обычного)`, "#/mk-viral");
    }
  }

  // комментарии: последние 25 публикаций (или все при полной синхронизации)
  const withC = rows.filter((r) => r.comments > 0).slice(0, full ? 200 : 25);
  const { data: known } = await admin.from("mk_comments").select("id").in("post_id", withC.map((r) => r.id));
  const knownSet = new Set((known || []).map((c: any) => c.id));
  for (const r of withC) {
    let list: any[] = [];
    try { list = await pages(ctx, `${r.id}/comments`, { fields: "id,text,username,timestamp,like_count,replies{id,text,username,timestamp,like_count}", limit: "50" }, 300); }
    catch (_) { continue; }
    const out: any[] = [];
    for (const c of list) {
      const replies = c.replies?.data || [];
      const ownerReplied = replies.some((x: any) => x.username === prof.username);
      const own = c.username === prof.username;
      out.push({ id: c.id, post_id: r.id, username: c.username, text: c.text, ts: c.timestamp, like_count: c.like_count ?? 0,
        sentiment: own ? "neutral" : sentiment(c.text), from_owner: own, answered: ownerReplied });
      for (const x of replies) out.push({ id: x.id, post_id: r.id, parent_id: c.id, username: x.username, text: x.text, ts: x.timestamp,
        like_count: x.like_count ?? 0, sentiment: x.username === prof.username ? "neutral" : sentiment(x.text), from_owner: x.username === prof.username, answered: true });
    }
    for (const c of out) if (!knownSet.has(c.id) && !c.from_owner) { newComments++; if (c.sentiment === "negative" && !c.parent_id) negatives.push(`@${c.username}: ${String(c.text).slice(0, 80)}`); }
    // не затираем отметки «обработано» сотрудников: обновляем только данные из Instagram
    for (let i = 0; i < out.length; i += 200) {
      const chunk = out.slice(i, i + 200);
      const fresh = chunk.filter((c) => !knownSet.has(c.id));
      const seen = chunk.filter((c) => knownSet.has(c.id));
      if (fresh.length) await admin.from("mk_comments").insert(fresh);
      for (const c of seen) await admin.from("mk_comments").update({ text: c.text, like_count: c.like_count, answered: c.answered || undefined }).eq("id", c.id);
    }
  }
  if (negatives.length && old && old.length) {
    await notifyLeads(`Негативные отзывы: ${negatives.length}`, negatives.slice(0, 3).join("\n"), "#/mk-comments?f=negative");
  }
  await admin.from("mk_accounts").update({ last_sync_at: new Date().toISOString(), last_error: null }).eq("id", accId);
  return { ok: true, account: prof.username, followers: prof.followers_count, posts, newComments, negatives: negatives.length, median_views: med };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (!(await allowed(req))) return json({ ok: false, error: "Нет доступа" }, 403);
    const body = await req.json().catch(() => ({}));
    if (body.action === "test") {
      const ctx = await context();
      const p = await g(ctx, ctx.account, { fields: "id,username,followers_count,media_count" });
      return json({ ok: true, account: p.username, followers: p.followers_count, media: p.media_count });
    }
    if (body.action === "sync") {
      const { data: acc } = await admin.from("mk_accounts").select("auto_sync").limit(1).maybeSingle();
      if (req.headers.get("x-cron-key") && acc && acc.auto_sync === false) return json({ ok: true, skipped: true });
      if (req.headers.get("x-cron-key") && !(await secret("mk_ig_token"))) return json({ ok: true, skipped: "not_connected" });
      return json(await sync(!!body.full));
    }
    return json({ ok: false, error: "Неизвестное действие" }, 400);
  } catch (e) {
    const msg = String((e as Error)?.message || e);
    await admin.from("mk_accounts").update({ last_error: msg.slice(0, 300) }).neq("id", "");
    return json({ ok: false, error: msg }, 200);
  }
});

/* Alfajr · Учёт и остатки — ядро: вход, данные, расчёты, навигация */
(function () {
  const C = window.HR_CONFIG;
  const db = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const INV = window.INV = { db, C, state: {}, pages: {}, charts: [] };
  const MONTHS = ["Январь","Февраль","Март","Апрель","Май","Июнь","Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];
  const MONTHS_GEN = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
  INV.MONTHS = MONTHS; INV.MONTHS_GEN = MONTHS_GEN;

  // ---------- утилиты ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const n = (v) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
  const fq = (v) => { const x = n(v); if (x === null) return "—"; return x.toLocaleString("ru-RU", { maximumFractionDigits: 2 }); };
  const fm = (v, cur = "$") => { const x = n(v); if (x === null) return "—"; return (x < 0 ? "−" : "") + cur + Math.abs(x).toLocaleString("ru-RU", { maximumFractionDigits: 2 }); };
  const fd = (d) => d ? new Date(d).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";
  const fdt = (d) => d ? new Date(d).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  const today = () => { const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date()); return p; }; // YYYY-MM-DD
  const ymd = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pStart = (y, m, p) => ymd(y, m, p === 1 ? 1 : p === 2 ? 11 : 21);
  const pEnd = (y, m, p) => ymd(y, m, p === 1 ? 10 : p === 2 ? 20 : lastDay(y, m));
  const pName = (y, m, p) => (p === 1 ? "1–10" : p === 2 ? "11–20" : `21–${lastDay(y, m)}`);
  const pLabel = (y, m, p) => `${pName(y, m, p)} ${MONTHS_GEN[m - 1]}`;
  Object.assign(INV, { esc, n, fq, fm, fd, fdt, today, ymd, lastDay, pStart, pEnd, pName, pLabel });

  INV.toast = (msg, kind = "") => {
    const el = document.createElement("div"); el.className = "toast " + kind; el.textContent = msg;
    document.getElementById("toasts").appendChild(el); setTimeout(() => el.remove(), 4200);
  };
  INV.modal = (html, { wide = false, onMount } = {}) => {
    const root = document.getElementById("modal-root");
    const ov = document.createElement("div"); ov.className = "ov";
    ov.innerHTML = `<div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true">${html}</div>`;
    const close = () => ov.remove();
    ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
    ov.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
    root.appendChild(ov); onMount && onMount(ov.querySelector(".modal"), close); return close;
  };
  INV.confirm = (title, text, okLabel = "Подтвердить", danger = false) => new Promise((res) => {
    INV.modal(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="foot"><button class="btn" data-close>Отмена</button><button class="btn ${danger ? "danger" : "pri"}" id="cfm">${esc(okLabel)}</button></div>`,
      { onMount: (m, close) => { m.querySelector("#cfm").onclick = () => { close(); res(true); }; m.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => res(false))); } });
  });
  INV.err = (e) => { console.error(e); INV.toast(e?.message || String(e), "bad"); };
  INV.isAdmin = () => INV.state.role === "admin";

  // ---------- данные ----------
  async function q(p) { const { data, error } = await p; if (error) throw error; return data; }
  INV.q = q;
  INV.load = async function () {
    const s = INV.state;
    const [cats, prods, locs, reps, opens, snaps, aliases, recons] = await Promise.all([
      q(db.from("inv_categories").select("*").order("sort")),
      q(db.from("inv_products").select("*").order("sort").order("name")),
      q(db.from("inv_locations").select("*").order("sort")),
      q(db.from("inv_reports").select("id,year,month,period,status,source,chat_title,message_id,from_name,photo_path,caption,sent_at,received_at,processed_at,version,replaces_id,duplicate_of,is_current,has_gift_split,period_source,errors,notes,ocr_model,confirmed_at").order("received_at", { ascending: false })),
      q(db.from("inv_opening_balances").select("*")),
      q(db.from("inv_snapshots").select("*").order("count_date")),
      q(db.from("inv_product_aliases").select("*")),
      q(db.from("inv_reconciliations").select("*").order("run_at", { ascending: false })),
    ]);
    const curIds = reps.filter((r) => r.is_current).map((r) => r.id);
    const items = curIds.length ? await q(db.from("inv_report_items").select("*").in("report_id", curIds)) : [];
    Object.assign(s, { cats, prods, locs, reps, opens, snaps, aliases, recons, items });
    s.prodById = new Map(prods.map((p) => [p.id, p]));
    s.locById = new Map(locs.map((l) => [l.id, l]));
    s.itemsByRep = new Map(); for (const i of items) { if (!s.itemsByRep.has(i.report_id)) s.itemsByRep.set(i.report_id, []); s.itemsByRep.get(i.report_id).push(i); }
    s.current = reps.filter((r) => r.is_current);
    s.loadedAt = new Date();
  };
  INV.reportItems = async (id) => q(db.from("inv_report_items").select("*").eq("report_id", id).order("sort"));
  INV.photoUrl = async (path) => { if (!path) return null; const { data } = await db.storage.from("inv-reports").createSignedUrl(path, 3600); return data?.signedUrl || null; };
  INV.fn = async (body) => {
    const { data, error } = await db.functions.invoke("inv-reports", { body });
    if (error) { let m = error.message; try { const j = await error.context.json(); m = j.reason || m; } catch (_) {} throw new Error(m); }
    if (!data?.ok) throw new Error(data?.reason || "Ошибка сервера");
    return data.data;
  };

  // ---------- расчёты (только из сохранённых данных) ----------
  // строка отчёта → продажи / подарки / всего / сумма
  INV.lineVals = (r, i) => {
    const split = !!r.has_gift_split;
    const sold = split ? n(i.qty_sold) : null;
    const gift = split ? n(i.qty_gift) : null;
    const total = n(i.qty_total) ?? (split ? (sold || 0) + (gift || 0) : n(i.qty_sold));
    const qForSum = split ? sold : total;
    const amount = n(i.amount) ?? (qForSum !== null && n(i.price) !== null ? qForSum * n(i.price) : null);
    return { sold, gift, total, amount, split };
  };
  // действующие отчёты, чей период пересекается с [from,to]
  INV.reportsIn = (from, to) => INV.state.current.filter((r) => pStart(r.year, r.month, r.period) <= to && pEnd(r.year, r.month, r.period) >= from);
  // сводка по товарам
  INV.aggregate = (reps) => {
    const by = new Map(); let sold = 0, gift = 0, total = 0, amount = 0, splitAll = reps.length > 0;
    for (const r of reps) {
      if (!r.has_gift_split) splitAll = false;
      for (const i of INV.state.itemsByRep.get(r.id) || []) {
        const v = INV.lineVals(r, i); const k = i.product_id || "?" + i.raw_name;
        const a = by.get(k) || { product_id: i.product_id, name: INV.state.prodById.get(i.product_id)?.name || i.raw_name, sold: 0, gift: 0, total: 0, amount: 0, price: n(i.price) };
        a.sold += v.sold || 0; a.gift += v.gift || 0; a.total += v.total || 0; a.amount += v.amount || 0; a.price = n(i.price) ?? a.price;
        by.set(k, a); sold += v.sold || 0; gift += v.gift || 0; total += v.total || 0; amount += v.amount || 0;
      }
    }
    return { rows: [...by.values()].sort((x, y) => y.total - x.total), sold, gift, total, amount, splitAll, count: reps.length };
  };
  // остатки: начальные − расход по отчётам с даты начального остатка; по местам — только фактические пересчёты
  INV.stock = (asOf = today()) => {
    const s = INV.state; const res = new Map();
    for (const p of s.prods) res.set(p.id, { product_id: p.id, name: p.name, opening: 0, openDate: null, used: 0, calc: null, byLoc: new Map() });
    for (const o of s.opens) {
      const x = res.get(o.product_id); if (!x) continue;
      x.opening += Number(o.qty); x.openDate = !x.openDate || o.as_of < x.openDate ? o.as_of : x.openDate;
    }
    for (const x of res.values()) {
      if (!x.openDate) continue;
      for (const r of s.current) {
        const ps = pStart(r.year, r.month, r.period), pe = pEnd(r.year, r.month, r.period);
        if (ps < x.openDate || pe > asOf) continue;
        for (const i of s.itemsByRep.get(r.id) || []) if (i.product_id === x.product_id) x.used += INV.lineVals(r, i).total || 0;
      }
      x.calc = x.opening - x.used;
    }
    return res;
  };
  // последний фактический пересчёт по каждому месту хранения
  INV.lastCounts = () => {
    const s = INV.state; const out = new Map();
    for (const l of s.locs) {
      const dates = s.snaps.filter((x) => x.location_id === l.id).map((x) => x.count_date);
      const last = dates.length ? dates.sort().at(-1) : null;
      const rows = last ? s.snaps.filter((x) => x.location_id === l.id && x.count_date === last) : [];
      out.set(l.id, { loc: l, date: last, rows, total: rows.reduce((a, r) => a + Number(r.qty), 0) });
    }
    return out;
  };
  // отчёт не получен: периоды, закончившиеся > 2 дней назад, без отчёта
  INV.missingPeriods = (count = 6) => {
    const s = INV.state; const t = today(); const out = []; const first = s.opens.map((o) => o.as_of).sort()[0] || (s.reps.at(-1) ? s.reps.at(-1).received_at.slice(0, 10) : null);
    let [y, m] = t.split("-").map(Number);
    for (let k = 0; k < 4 && out.length < count; k++) {
      for (let p = 3; p >= 1; p--) {
        const end = pEnd(y, m, p); const dEnd = new Date(end + "T00:00:00"); dEnd.setDate(dEnd.getDate() + 2);
        if (dEnd.toISOString().slice(0, 10) > t) continue;
        if (first && end < first) continue;
        const has = s.reps.some((r) => r.year === y && r.month === m && r.period === p && !["duplicate", "ignored"].includes(r.status));
        if (!has) out.push({ year: y, month: m, period: p });
      }
      m--; if (m === 0) { m = 12; y--; }
    }
    return out;
  };

  // ---------- иконки ----------
  const I = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICON = {
    dash: I('<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>'),
    reports: I('<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>'),
    tg: I('<path d="M21 4 3 11l6 2 2 6 3-4 5 4z"/><path d="m9 13 8-6"/>'),
    inv: I('<path d="M3 8 12 3l9 5v8l-9 5-9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>'),
    recon: I('<path d="M4 12h16M4 6h10M4 18h10"/><path d="m17 15 3 3-3 3M17 3l3 3-3 3"/>'),
    prod: I('<path d="M4 7h16v13H4z"/><path d="M8 7V4h8v3"/>'),
    chart: I('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
    xls: I('<path d="M6 3h9l5 5v13H6z"/><path d="m9 12 5 6M14 12l-5 6"/>'),
    admin: I('<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.4-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.2-.8.2-1.2z"/>'),
    more: I('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'),
  };
  INV.ICON = ICON;
  const NAV = [
    ["dash", "Главная", "dash"], ["reports", "Отчёты", "reports"], ["telegram", "Telegram", "tg"], ["inventory", "Остатки", "inv"],
    ["recon", "Сверка", "recon"], ["products", "Товары", "prod"], ["analytics", "Аналитика", "chart"], ["export", "Excel", "xls"], ["admin", "Администрирование", "admin"],
  ];
  const TABS = [["dash", "Главная", "dash"], ["reports", "Отчёты", "reports"], ["inventory", "Остатки", "inv"], ["recon", "Сверка", "recon"], ["more", "Ещё", "more"]];

  function shell() {
    const cur = (location.hash.slice(1) || "dash").split("-")[0];
    document.getElementById("app").innerHTML = `<div class="shell">
      <aside class="side"><div class="brand"><div class="mark">A</div><div><b>Alfajr</b><small>Учёт и остатки</small></div></div>
        <nav class="nav">${NAV.filter(([k]) => k !== "admin" || INV.isAdmin()).map(([k, t, ic]) => `<a href="#${k}" class="${cur === k ? "on" : ""}">${ICON[ic]}${t}</a>`).join("")}</nav>
        <div class="foot">${esc(INV.state.me?.name || "")}<br><span>${INV.isAdmin() ? "Администратор" : "Просмотр"}</span> · <a href="#" id="logout">Выйти</a><br><a href="../">← Приложение Alfajr</a></div>
      </aside>
      <main class="main" id="page"></main>
      <nav class="tabbar">${TABS.map(([k, t, ic]) => `<a href="#${k}" class="${cur === k || (k === "more" && ["telegram", "products", "analytics", "export", "admin", "more"].includes(cur)) ? "on" : ""}">${ICON[ic]}${t}</a>`).join("")}</nav>
    </div>`;
    document.getElementById("logout").onclick = async (e) => { e.preventDefault(); await db.auth.signOut(); location.reload(); };
  }
  INV.pages.more = (el) => {
    el.innerHTML = `<div class="head"><div><h1>Ещё</h1></div></div><div class="list">${NAV.filter(([k]) => !["dash", "reports", "inventory", "recon"].includes(k) && (k !== "admin" || INV.isAdmin()))
      .map(([k, t, ic]) => `<a class="li" href="#${k}" style="color:inherit"><span style="width:22px">${ICON[ic]}</span><b class="grow">${t}</b><span class="muted">›</span></a>`).join("")}
      <a class="li" href="../" style="color:inherit"><b class="grow">← Приложение Alfajr</b></a><a class="li" href="#" id="lo2" style="color:var(--bad)"><b class="grow">Выйти</b></a></div>`;
    el.querySelector("#lo2").onclick = async (e) => { e.preventDefault(); await db.auth.signOut(); location.reload(); };
  };

  // подписи ячеек для таблиц .stack на телефоне
  new MutationObserver(() => { for (const c of document.querySelectorAll(".stack td:not([data-l])")) { let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan; c.dataset.l = c.closest("table").rows[0].cells[i]?.textContent || ""; } })
    .observe(document.documentElement, { childList: true, subtree: true });

  INV.route = async function () {
    INV.charts.forEach((c) => c.destroy()); INV.charts = [];
    const [page, ...args] = (location.hash.slice(1) || "dash").split("-");
    shell();
    const el = document.getElementById("page");
    const fn = INV.pages[page] || INV.pages.dash;
    try { await fn(el, args.join("-")); } catch (e) { el.innerHTML = `<div class="alert bad">Ошибка: ${esc(e.message)}</div>`; console.error(e); }
    window.scrollTo(0, 0);
  };
  INV.refresh = async () => { await INV.load(); await INV.route(); };

  // ---------- вход ----------
  function loginView(msg = "") {
    document.getElementById("app").innerHTML = `<div class="login"><form class="card" id="lf">
      <div class="mark" style="width:52px;height:52px;font-size:24px;border-radius:15px">A</div>
      <h1>Учёт и остатки</h1><p class="muted" style="margin:0 0 20px">Alfajr Premium Brand · вход для администратора</p>
      <div class="grid"><label class="f">Номер телефона<input class="inp" id="lp" inputmode="tel" autocomplete="username" placeholder="954409090" required></label>
      <label class="f">Пароль<input class="inp" id="lw" type="password" autocomplete="current-password" required></label>
      <div id="le" class="small bad">${esc(msg)}</div><button class="btn pri" id="lb" style="min-height:48px">Войти</button></div>
      <p class="small muted" style="margin-top:16px">Тот же номер и пароль, что в приложении Alfajr.</p></form></div>`;
    document.getElementById("lf").onsubmit = async (e) => {
      e.preventDefault(); const b = document.getElementById("lb"); b.disabled = true; b.textContent = "…";
      const email = String(document.getElementById("lp").value).replace(/\D/g, "") + "@" + C.EMAIL_DOMAIN;
      const { error } = await db.auth.signInWithPassword({ email, password: document.getElementById("lw").value });
      if (error) { b.disabled = false; b.textContent = "Войти"; document.getElementById("le").textContent = /invalid/i.test(error.message) ? "Неверный номер или пароль" : error.message; return; }
      INV.start();
    };
  }

  // вошли, но без прав: сессию не сбрасываем (она общая с приложением Alfajr), предлагаем войти другим аккаунтом
  async function noAccessView(session) {
    const { data: prof } = await db.from("hr_profiles").select("first_name,last_name,phone").eq("id", session.user.id).maybeSingle();
    const who = prof ? `${prof.first_name || ""} ${prof.last_name || ""}`.trim() + (prof.phone ? " · " + prof.phone : "") : session.user.email;
    document.getElementById("app").innerHTML = `<div class="login"><div class="card"><div class="mark" style="width:52px;height:52px;font-size:24px;border-radius:15px">A</div>
      <h1>Нет доступа к учёту</h1><p class="muted">Вы вошли как <b>${esc(who)}</b>. Учёт доступен администраторам Alfajr и сотрудникам, которым администратор выдал доступ.</p>
      <div class="grid" style="margin-top:16px"><button class="btn pri" id="other" style="min-height:48px">Войти другим аккаунтом</button><a class="btn" href="../">← Приложение Alfajr</a></div>
      <p class="small muted" style="margin-top:12px">Выход из этого аккаунта также выполнит выход из приложения Alfajr в этом браузере.</p></div></div>`;
    document.getElementById("other").onclick = async () => { await db.auth.signOut(); loginView(); };
  }

  INV.start = async function () {
    const boot = document.getElementById("boot");
    try {
      const { data: { session } } = await db.auth.getSession();
      if (!session) { boot.classList.add("hide"); return loginView(); }
      const { data: role, error: roleErr } = await db.rpc("inv_role");
      if (roleErr) throw roleErr;
      if (!role) { boot.classList.add("hide"); return noAccessView(session); }
      INV.state.role = role;
      const { data: prof } = await db.from("hr_profiles").select("first_name,last_name").eq("id", session.user.id).maybeSingle();
      INV.state.me = { id: session.user.id, name: prof ? `${prof.first_name || ""} ${prof.last_name || ""}`.trim() : session.user.email };
      await INV.load();
      window.addEventListener("hashchange", INV.route);
      await INV.route();
      // актуальные данные: при возврате на вкладку и раз в 2 минуты
      document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - INV.state.loadedAt > 60000) INV.refresh().catch(() => {}); });
      setInterval(() => { if (!document.hidden && !document.querySelector(".ov")) INV.refresh().catch(() => {}); }, 120000);
    } catch (e) {
      document.getElementById("app").innerHTML = `<div class="login"><div class="card"><h2>Не удалось загрузить данные</h2><p class="muted">${esc(e.message)}</p><button class="btn pri" onclick="location.reload()">Повторить</button></div></div>`;
    }
    boot.classList.add("hide");
  };
})();

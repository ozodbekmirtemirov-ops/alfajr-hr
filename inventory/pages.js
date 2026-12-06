/* Alfajr · Учёт — страницы: Главная, Отчёты, Telegram, Остатки */
(function () {
  const { esc, n, fq, fm, fd, fdt, today, pStart, pEnd, pName, pLabel, MONTHS, MONTHS_GEN } = INV;
  const S = () => INV.state;
  const STATUS = {
    received: ["Получен", "info"], processing: ["Распознаётся", "info"], awaiting_ai: ["Ждёт ключ ИИ", "warn"], needs_review: ["Нужна проверка", "warn"],
    processed: ["Обработан", "ok"], superseded: ["Заменён новой версией", ""], duplicate: ["Дубликат", ""], ignored: ["Не отчёт", ""], failed: ["Ошибка", "bad"],
  };
  INV.STATUS = STATUS;
  const badge = (st) => { const [t, k] = STATUS[st] || [st, ""]; return `<span class="badge ${k}"><span class="dot"></span>${t}</span>`; };
  INV.badge = badge;

  // ---------- период ----------
  INV.range = (key, custom) => {
    const t = today(); const [y, m] = t.split("-").map(Number); const d = new Date(t + "T00:00:00");
    const iso = (x) => x.toISOString().slice(0, 10);
    if (key === "today") return { from: t, to: t, label: "Сегодня" };
    if (key === "10d") { const f = new Date(d); f.setDate(f.getDate() - 9); return { from: iso(f), to: t, label: "Последние 10 дней" }; }
    if (key === "prev") { const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y; return { from: INV.ymd(py, pm, 1), to: INV.ymd(py, pm, INV.lastDay(py, pm)), label: MONTHS[pm - 1] + " " + py }; }
    if (key === "year") return { from: `${y}-01-01`, to: `${y}-12-31`, label: `${y} год` };
    if (key === "custom" && custom?.from && custom?.to) return { from: custom.from, to: custom.to, label: `${fd(custom.from)} – ${fd(custom.to)}` };
    return { from: INV.ymd(y, m, 1), to: INV.ymd(y, m, INV.lastDay(y, m)), label: MONTHS[m - 1] + " " + y };
  };
  const PERIODS = [["today", "Сегодня"], ["10d", "10 дней"], ["month", "Текущий месяц"], ["prev", "Прошлый месяц"], ["year", "Год"], ["custom", "Период…"]];
  INV.periodSeg = (cur) => `<div class="seg" id="pseg">${PERIODS.map(([k, t]) => `<button data-k="${k}" class="${cur === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
  INV.bindPeriod = (root, onPick) => {
    root.querySelectorAll("#pseg button").forEach((b) => b.onclick = () => {
      const k = b.dataset.k;
      if (k !== "custom") return onPick(k);
      INV.modal(`<h2>Произвольный период</h2><div class="grid g2"><label class="f">С<input class="inp" type="date" id="cf"></label><label class="f">По<input class="inp" type="date" id="ct"></label></div>
        <div class="foot"><button class="btn" data-close>Отмена</button><button class="btn pri" id="cok">Показать</button></div>`, { onMount: (m, close) => {
          m.querySelector("#cok").onclick = () => { const from = m.querySelector("#cf").value, to = m.querySelector("#ct").value; if (!from || !to || from > to) return INV.toast("Укажите даты", "bad"); close(); onPick("custom", { from, to }); };
        } });
    });
  };

  // ---------- Главная ----------
  INV.pages.dash = async (el) => {
    const s = S(); s.dashP = s.dashP || "month";
    const R = INV.range(s.dashP, s.dashC);
    const reps = INV.reportsIn(R.from, R.to);
    const A = INV.aggregate(reps);
    const stock = INV.stock(); const lc = INV.lastCounts();
    const byCode = (c) => [...lc.values()].find((x) => x.loc.code === c);
    const sk = byCode("sklad"), of = byCode("ofis");
    const others = [...lc.values()].filter((x) => !["sklad", "ofis"].includes(x.loc.code));
    const othersTotal = others.reduce((a, x) => a + x.total, 0), othersDated = others.some((x) => x.date);
    const calcTotal = [...stock.values()].reduce((a, x) => a + (x.calc ?? 0), 0), hasOpen = s.opens.length > 0;
    const last = s.reps.find((r) => !["ignored"].includes(r.status));
    const recon = s.recons[0];
    const missing = INV.missingPeriods(3);
    const anySplit = reps.some((r) => r.has_gift_split);
    const partial = reps.length && !A.splitAll && anySplit;
    const maxT = Math.max(1, ...A.rows.map((r) => r.total));

    el.innerHTML = `<div class="head"><div><h1>Главная</h1><p>${esc(R.label)} · отчётов за период: ${reps.length}</p></div><div class="act">${INV.periodSeg(s.dashP)}</div></div>
    ${missing.map((m) => `<div class="alert bad" style="margin-bottom:8px"><b>Отчёт не получен</b>&nbsp;за ${pLabel(m.year, m.month, m.period)} ${m.year}</div>`).join("")}
    <div class="grid g4">
      <div class="card kpi"><div class="l">Сумма продаж</div><div class="v">${fm(A.amount)}</div><div class="s">${A.splitAll || !reps.length ? "по отчётам за период" : "по отчётам; часть без разделения подарков"}</div></div>
      <div class="card kpi"><div class="l">Продано</div><div class="v">${A.splitAll ? fq(A.sold) : partial ? fq(A.sold) + "*" : "—"}</div><div class="s">${partial ? "* только отчёты с отдельными продажами" : reps.length && !anySplit ? "в отчётах только общее количество" : "штук"}</div></div>
      <div class="card kpi"><div class="l">Подарено</div><div class="v">${anySplit ? fq(A.gift) + (partial ? "*" : "") : "—"}</div><div class="s">${reps.length && !anySplit ? "не указано отдельно" : "штук"}</div></div>
      <div class="card kpi"><div class="l">Всего по отчётам</div><div class="v">${reps.length ? fq(A.total) : "—"}</div><div class="s">продажи + подарки</div></div>
    </div>
    <div class="grid g4" style="margin-top:14px">
      <div class="card kpi"><div class="l">Склад</div><div class="v">${sk?.date ? fq(sk.total) : "—"}</div><div class="s">${sk?.date ? "пересчёт " + fd(sk.date) : "нет фактических данных"}</div></div>
      <div class="card kpi"><div class="l">Офис</div><div class="v">${of?.date ? fq(of.total) : "—"}</div><div class="s">${of?.date ? "пересчёт " + fd(of.date) : "нет фактических данных"}</div></div>
      <div class="card kpi"><div class="l">Эколит, ЦУМ, Арка</div><div class="v">${othersDated ? fq(othersTotal) : "—"}</div><div class="s">${othersDated ? "по последним пересчётам" : "нет фактических данных"}</div></div>
      <div class="card kpi ${hasOpen && calcTotal < 0 ? "bad" : ""}"><div class="l">Расчётный остаток (всего)</div><div class="v">${hasOpen ? fq(calcTotal) : "—"}</div><div class="s">${hasOpen ? "начальный − расход по отчётам" : "введите начальные остатки"}</div></div>
    </div>
    <div class="grid g2 sec">
      <div class="card"><div class="row"><h2 style="margin:0">По товарам</h2><span class="sp"></span><a href="#analytics" class="small">Аналитика ›</a></div>
        ${A.rows.length ? `<div style="margin-top:10px">${A.rows.map((r) => `<div class="prow"><span>${esc(r.name)}</span><div class="bar"><i style="width:${(r.total / maxT * 100).toFixed(1)}%"></i></div><span class="n small" style="font-variant-numeric:tabular-nums">${fq(r.total)} шт · ${fm(r.amount)}</span></div>`).join("")}</div>`
          : `<div class="empty" style="margin-top:10px">За выбранный период нет обработанных отчётов</div>`}
      </div>
      <div class="grid" style="align-content:start">
        <div class="card"><h3>Последний отчёт</h3>${last ? `<div class="row"><b>${last.year ? pLabel(last.year, last.month, last.period) + " " + last.year : "Период не определён"}</b>${badge(last.status)}</div><div class="small muted">Получен ${fdt(last.received_at)}${last.chat_title ? " · " + esc(last.chat_title) : ""}</div><a class="small" href="#telegram-${last.id}">Открыть ›</a>` : `<p class="muted small">Отчётов ещё не было</p>`}</div>
        <div class="card"><h3>Синхронизация</h3><div class="list" id="sync"><div class="small muted">Проверяю…</div></div></div>
        <div class="card"><h3>Последняя сверка</h3>${recon ? `<div class="row"><b>${MONTHS[recon.month - 1]} ${recon.year}</b>${reconBadge(recon)}</div><div class="small muted">${fdt(recon.run_at)} · совпало ${recon.matched}, расхождений ${recon.mismatched}</div><a class="small" href="#recon">Открыть ›</a>` : `<p class="muted small">Сверка проводится после третьего отчёта месяца</p>`}</div>
      </div>
    </div>
    <div class="card sec"><h2>Количество по каждому товару</h2><div class="tw"><table class="t stack"><thead><tr><th>Товар</th><th class="n">Продано</th><th class="n">Подарено</th><th class="n">Всего за период</th><th class="n">Расчётный остаток</th></tr></thead><tbody>
      ${s.prods.filter((p) => !p.archived).map((p) => { const r = A.rows.find((x) => x.product_id === p.id); const st = stock.get(p.id);
        return `<tr><td>${esc(p.name)}</td><td class="n">${r && A.splitAll ? fq(r.sold) : r && partial ? fq(r.sold) + "*" : "—"}</td><td class="n">${r && anySplit ? fq(r.gift) : "—"}</td><td class="n">${r ? fq(r.total) : "—"}</td><td class="n ${st?.calc < 0 ? "bad" : ""}">${st?.calc === null ? "—" : fq(st.calc)}</td></tr>`; }).join("")}
    </tbody></table></div></div>`;
    INV.bindPeriod(el, (k, c) => { s.dashP = k; s.dashC = c; INV.route(); });
    syncStatus(el.querySelector("#sync"));
  };
  function reconBadge(r) { return r.status === "match" ? `<span class="badge ok">Совпадает</span>` : r.status === "mismatch" ? `<span class="badge bad">Есть расхождения</span>` : `<span class="badge warn">Неполная</span>`; }
  INV.reconBadge = reconBadge;
  async function syncStatus(box) {
    const out = [];
    try {
      if (INV.isAdmin()) {
        const st = await INV.fn({ action: "status" });
        const tgOk = st.telegram?.status === "connected";
        out.push(`<div class="row small"><span class="badge ${tgOk ? "ok" : "bad"}"><span class="dot"></span>Telegram</span><span class="muted">${tgOk ? "@" + esc(st.telegram?.config?.bot_username || "бот") + " подключён" : esc(st.telegram?.last_error || "не подключён")}</span></div>`);
        out.push(`<div class="row small"><span class="badge ${st.ai ? "ok" : "warn"}"><span class="dot"></span>Распознавание</span><span class="muted">${st.ai ? "включено" : "нужен ключ ИИ — фото сохраняются"}</span></div>`);
      } else {
        const tg = S().reps[0]; out.push(`<div class="row small"><span class="badge info">Telegram</span><span class="muted">последний отчёт ${tg ? fdt(tg.received_at) : "—"}</span></div>`);
      }
    } catch (e) { out.push(`<div class="row small"><span class="badge bad">Telegram</span><span class="muted">${esc(e.message)}</span></div>`); }
    try {
      const m0 = today().slice(0, 7) + "-01";
      const { count, error } = await INV.db.from("sl_operations").select("id", { count: "exact", head: true }).eq("status", "active").gte("op_date", m0);
      if (error) throw error;
      const { data: lastOp } = await INV.db.from("sl_operations").select("created_at").order("created_at", { ascending: false }).limit(1);
      out.push(`<div class="row small"><span class="badge ok"><span class="dot"></span>Alfajr</span><span class="muted">продаж за месяц: ${count ?? 0}${lastOp?.[0] ? " · последняя " + fdt(lastOp[0].created_at) : ""}</span></div>`);
    } catch (e) { out.push(`<div class="row small"><span class="badge bad">Alfajr</span><span class="muted">нет доступа к продажам</span></div>`); }
    box.innerHTML = out.join("");
  }

  // ---------- Отчёты (десятидневки) ----------
  INV.pages.reports = async (el) => {
    const s = S(); const t = today().split("-").map(Number);
    s.repY = s.repY || t[0]; s.repM = s.repM || t[1];
    const y = s.repY, m = s.repM;
    const months = []; for (let k = 0; k < 18; k++) { let mm = t[1] - k, yy = t[0]; while (mm <= 0) { mm += 12; yy--; } months.push([yy, mm]); }
    const reps = [1, 2, 3].map((p) => s.current.find((r) => r.year === y && r.month === m && r.period === p));
    const pending = s.reps.filter((r) => r.year === y && r.month === m && ["needs_review", "awaiting_ai", "processing", "received"].includes(r.status));
    const monthAgg = INV.aggregate(reps.filter(Boolean));
    const anySplit = reps.some((r) => r?.has_gift_split);
    el.innerHTML = `<div class="head"><div><h1>Отчёты</h1><p>Каждый месяц — три десятидневки и итог</p></div><div class="act">
      <select class="inp" id="ms" style="width:auto">${months.map(([yy, mm]) => `<option value="${yy}-${mm}" ${yy === y && mm === m ? "selected" : ""}>${MONTHS[mm - 1]} ${yy}</option>`).join("")}</select>
      ${INV.isAdmin() ? `<a class="btn" href="#telegram">Все фото</a>` : ""}</div></div>
    ${pending.length ? `<div class="alert warn" style="margin-bottom:14px">Ждут проверки: ${pending.map((r) => `<a href="#telegram-${r.id}">${r.period ? pName(r.year, r.month, r.period) : "период?"}</a>`).join(", ")}</div>` : ""}
    <div class="grid g3">${[1, 2, 3].map((p) => periodCard(y, m, p, reps[p - 1])).join("")}</div>
    <div class="card sec"><div class="row"><h2 style="margin:0">Итог за ${MONTHS[m - 1].toLowerCase()} ${y}</h2><span class="sp"></span><span class="badge">${monthAgg.count} из 3 отчётов</span></div>
      ${monthAgg.rows.length ? `<div class="grid g4" style="margin:14px 0"><div class="kpi"><div class="l">Сумма продаж</div><div class="v">${fm(monthAgg.amount)}</div></div>
        <div class="kpi"><div class="l">Продано</div><div class="v">${anySplit ? fq(monthAgg.sold) : "—"}</div></div><div class="kpi"><div class="l">Подарено</div><div class="v">${anySplit ? fq(monthAgg.gift) : "—"}</div></div>
        <div class="kpi"><div class="l">Общий объём</div><div class="v">${fq(monthAgg.total)}</div></div></div>
        ${!monthAgg.splitAll ? `<div class="alert info" style="margin-bottom:12px">${anySplit ? "Не во всех отчётах продажи и подарки указаны отдельно." : "В отчётах указано только общее количество — продажи и подарки не разделены."}</div>` : ""}
        <div class="tw"><table class="t stack"><thead><tr><th>Название</th>${[1, 2, 3].map((p) => `<th class="n pcol${p}">${pName(y, m, p)}</th>`).join("")}<th class="n">Количество</th><th class="n">Сумма</th></tr></thead><tbody>
        ${monthAgg.rows.map((r) => `<tr><td>${esc(r.name)}</td>${[1, 2, 3].map((p) => { const rep = reps[p - 1]; if (!rep) return `<td class="n pcol${p} muted">—</td>`; const it = (s.itemsByRep.get(rep.id) || []).filter((i) => (i.product_id || "?" + i.raw_name) === (r.product_id || "?" + r.name)); const q = it.reduce((a, i) => a + (INV.lineVals(rep, i).total || 0), 0); return `<td class="n pcol${p}">${it.length ? fq(q) : "—"}</td>`; }).join("")}<td class="n"><b>${fq(r.total)}</b></td><td class="n"><b>${fm(r.amount)}</b></td></tr>`).join("")}
        </tbody><tfoot><tr><td>Итого</td>${[1, 2, 3].map((p) => { const a = reps[p - 1] ? INV.aggregate([reps[p - 1]]) : null; return `<td class="n pcol${p}">${a ? fq(a.total) : "—"}</td>`; }).join("")}<td class="n">${fq(monthAgg.total)}</td><td class="n">${fm(monthAgg.amount)}</td></tr></tfoot></table></div>`
      : `<div class="empty" style="margin-top:12px">За этот месяц ещё нет обработанных отчётов</div>`}
    </div>`;
    el.querySelector("#ms").onchange = (e) => { const [yy, mm] = e.target.value.split("-").map(Number); s.repY = yy; s.repM = mm; INV.route(); };
  };
  function periodCard(y, m, p, rep) {
    const s = S();
    const ended = pEnd(y, m, p) < today();
    if (!rep) {
      const other = s.reps.find((r) => r.year === y && r.month === m && r.period === p && !["duplicate", "ignored", "superseded"].includes(r.status));
      return `<div class="card pcol${p}" style="background:var(--s)"><div class="row"><h3 style="margin:0">${pName(y, m, p)} ${MONTHS_GEN[m - 1]}</h3><span class="sp"></span>${other ? badge(other.status) : ended ? `<span class="badge bad">Отчёт не получен</span>` : `<span class="badge">Период идёт</span>`}</div>
        <div class="empty" style="margin-top:12px">${other ? `<a href="#telegram-${other.id}">Открыть и проверить ›</a>` : ended ? "Отчёт не получен" : "Отчёт придёт после окончания периода"}</div></div>`;
    }
    const items = s.itemsByRep.get(rep.id) || []; const a = INV.aggregate([rep]);
    return `<div class="card"><div class="row"><h3 style="margin:0">${pName(y, m, p)} ${MONTHS_GEN[m - 1]}</h3><span class="sp"></span>${badge(rep.status)}${rep.version > 1 ? `<span class="badge info">версия ${rep.version}</span>` : ""}</div>
      <div class="small muted" style="margin:4px 0 10px">Получен ${fdt(rep.received_at)}</div>
      <div class="tw"><table class="t"><thead><tr><th>Название</th><th class="n">Цена</th><th class="n">${rep.has_gift_split ? "Прод./Под." : "Кол-во"}</th><th class="n">Сумма</th></tr></thead><tbody>
      ${items.map((i) => { const v = INV.lineVals(rep, i); return `<tr><td>${esc(S().prodById.get(i.product_id)?.name || i.raw_name)}</td><td class="n">${fm(i.price)}</td><td class="n">${v.split ? fq(v.sold) + " / " + fq(v.gift) : fq(v.total)}</td><td class="n">${fm(v.amount)}</td></tr>`; }).join("")}
      </tbody><tfoot><tr><td>Итог</td><td></td><td class="n">${a.splitAll ? fq(a.sold) + " / " + fq(a.gift) : fq(a.total)}</td><td class="n">${fm(a.amount)}</td></tr></tfoot></table></div>
      <a class="small" href="#telegram-${rep.id}" style="display:inline-block;margin-top:10px">Фото и детали ›</a></div>`;
  }

  // ---------- Telegram Reports ----------
  INV.pages.telegram = async (el, id) => {
    if (id) return reportDetail(el, id);
    const s = S(); s.tgF = s.tgF || "all";
    const F = { all: () => true, review: (r) => ["needs_review", "awaiting_ai", "failed", "received", "processing"].includes(r.status), ok: (r) => r.status === "processed", other: (r) => ["duplicate", "ignored", "superseded"].includes(r.status) };
    const list = s.reps.filter(F[s.tgF]);
    el.innerHTML = `<div class="head"><div><h1>Telegram-отчёты</h1><p>Все полученные фото, распознанные данные и статусы</p></div><div class="act">
      ${INV.isAdmin() ? `<label class="btn"><input type="file" accept="image/*" id="up" hidden>Загрузить фото</label><button class="btn" id="man">Ввести вручную</button>` : ""}</div></div>
      <div class="seg" id="tf" style="margin-bottom:14px">${[["all", "Все"], ["review", "На проверку"], ["ok", "Обработаны"], ["other", "Дубликаты и замены"]].map(([k, t]) => `<button data-k="${k}" class="${s.tgF === k ? "on" : ""}">${t} <span class="muted">${s.reps.filter(F[k]).length}</span></button>`).join("")}</div>
      ${list.length ? `<div class="list">${list.map((r) => `<a class="li" href="#telegram-${r.id}" style="color:inherit">
        <img class="thumb" data-ph="${esc(r.photo_path || "")}" alt="">
        <div class="grow"><div class="row"><b>${r.year ? pLabel(r.year, r.month, r.period) + " " + r.year : "Период не определён"}</b>${badge(r.status)}${r.version > 1 ? `<span class="badge info">версия ${r.version}</span>` : ""}${r.is_current ? `<span class="badge ok">действующий</span>` : ""}</div>
        <div class="small muted">${r.source === "manual" ? "Загружен на сайте" : "Отправлен " + fdt(r.sent_at)} · получен ${fdt(r.received_at)}${r.from_name ? " · " + esc(r.from_name) : ""}${r.chat_title ? " · " + esc(r.chat_title) : ""}</div>
        ${r.errors ? `<div class="small ${r.status === "failed" ? "bad" : "warn"}">${esc(r.errors.slice(0, 180))}${r.errors.length > 180 ? "…" : ""}</div>` : ""}</div><span class="muted">›</span></a>`).join("")}</div>`
        : `<div class="empty">Здесь появятся фото отчётов, которые бот получит в Telegram-группе</div>`}`;
    el.querySelectorAll("#tf button").forEach((b) => b.onclick = () => { s.tgF = b.dataset.k; INV.route(); });
    el.querySelectorAll("img[data-ph]").forEach(async (img) => { const u = await INV.photoUrl(img.dataset.ph); if (u) img.src = u; else img.style.visibility = "hidden"; });
    const up = el.querySelector("#up");
    if (up) up.onchange = async () => {
      const f = up.files[0]; if (!f) return;
      INV.toast("Загружаю и распознаю…");
      try {
        const ext = (f.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z]/g, "") || "jpg";
        const path = `manual/${crypto.randomUUID()}.${ext}`;
        const { error } = await INV.db.storage.from("inv-reports").upload(path, f, { contentType: f.type || "image/jpeg" });
        if (error) throw error;
        const r = await INV.fn({ action: "upload", path });
        await INV.load(); location.hash = "telegram-" + r.id;
        INV.toast(r.status === "processed" ? `Отчёт за ${pLabel(r.year, r.month, r.period)} успешно обработан` : r.status === "duplicate" ? "Это фото уже было получено — повторно не учтено" : "Фото сохранено, проверьте данные", r.status === "processed" ? "ok" : "");
      } catch (e) { INV.err(e); await INV.refresh(); }
    };
    const man = el.querySelector("#man");
    if (man) man.onclick = async () => {
      try {
        const t = today().split("-").map(Number);
        const { data, error } = await INV.db.from("inv_reports").insert({ source: "manual", status: "needs_review", year: t[0], month: t[1], period: t[2] <= 10 ? 1 : t[2] <= 20 ? 2 : 3, period_source: "admin", has_gift_split: false, sent_at: new Date().toISOString() }).select("id").single();
        if (error) throw error; await INV.load(); location.hash = "telegram-" + data.id;
      } catch (e) { INV.err(e); }
    };
  };

  async function reportDetail(el, id) {
    const s = S();
    const { data: rep, error } = await INV.db.from("inv_reports").select("*").eq("id", id).maybeSingle();
    if (error || !rep) { el.innerHTML = `<div class="alert bad">Отчёт не найден</div>`; return; }
    let items = await INV.reportItems(id);
    const versions = rep.year ? s.reps.filter((r) => r.year === rep.year && r.month === rep.month && r.period === rep.period) : [rep];
    const admin = INV.isAdmin(); const editable = admin && !["superseded", "duplicate"].includes(rep.status) && !rep.is_current;
    const t = today().split("-").map(Number);
    const yrs = [t[0] - 1, t[0], t[0] + 1];
    let split = !!rep.has_gift_split;
    const prodOpts = (sel) => `<option value="">— не определён —</option>` + s.prods.map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}${p.archived ? " (архив)" : ""}</option>`).join("");
    const cell = (i, k, cls = "") => `<td class="n ${i.uncertain?.includes(k) ? "unc" : ""} ${cls}">${editable ? `<input class="cell" inputmode="decimal" data-k="${k}" value="${i[k] ?? ""}">` : fq(i[k])}</td>`;
    const rowHtml = (i, idx) => `<tr data-i="${idx}"><td class="${i.uncertain?.includes("name") || !i.product_id ? "unc" : ""}">${editable ? `<select class="cell" data-k="product_id">${prodOpts(i.product_id)}</select><div class="small muted" style="margin-top:3px">на фото: «${esc(i.raw_name || "")}»</div>` : esc(s.prodById.get(i.product_id)?.name || i.raw_name)}</td>
      ${cell(i, "price")}${split ? cell(i, "qty_sold") + cell(i, "qty_gift") : ""}${cell(i, "qty_total")}${cell(i, "amount")}
      ${editable ? `<td><button class="btn sm" data-del="${idx}" title="Удалить строку">✕</button></td>` : ""}</tr>${i.note ? `<tr><td colspan="7" class="small warn" style="padding-top:0">${esc(i.note)}</td></tr>` : ""}`;
    const draw = () => {
      el.innerHTML = `<div class="head"><div><a href="#telegram" class="small">‹ Telegram-отчёты</a><h1>${rep.year ? `Отчёт за ${pLabel(rep.year, rep.month, rep.period)} ${rep.year}` : "Отчёт"}</h1>
        <p class="row">${badge(rep.status)}${rep.version > 1 ? `<span class="badge info">версия ${rep.version}</span>` : ""}${rep.is_current ? `<span class="badge ok">действующие данные</span>` : ""}<span>получен ${fdt(rep.received_at)}</span></p></div>
        <div class="act">${admin && rep.photo_path && !["superseded", "duplicate"].includes(rep.status) && !rep.is_current ? `<button class="btn" id="reocr">Распознать заново</button>` : ""}${admin && rep.is_current ? `<button class="btn" id="fix">Исправить (новая версия)</button>` : ""}${editable ? `<button class="btn" id="save">Сохранить</button><button class="btn ok" id="conf">${versions.some((v) => v.is_current && v.id !== rep.id) ? "Заменить предыдущую версию" : "Подтвердить"}</button>` : ""}</div></div>
        ${rep.status === "duplicate" ? `<div class="alert warn" style="margin-bottom:12px">Это фото уже было получено раньше — данные второй раз не добавлены. ${rep.duplicate_of ? `<a href="#telegram-${rep.duplicate_of}">Открыть оригинал</a>` : ""}</div>` : ""}
        ${rep.status === "awaiting_ai" ? `<div class="alert warn" style="margin-bottom:12px">Распознавание включится после добавления ключа ИИ на сервере. Пока можно внести строки вручную.</div>` : ""}
        ${rep.errors && !["duplicate"].includes(rep.status) ? `<div class="alert ${rep.status === "failed" ? "bad" : "warn"}" style="margin-bottom:12px"><div><b>Требует внимания:</b> ${esc(rep.errors)}</div></div>` : ""}
        ${versions.some((v) => v.is_current && v.id !== rep.id) && editable ? `<div class="alert info" style="margin-bottom:12px">За этот период уже есть подтверждённый отчёт. После подтверждения новая версия заменит старые данные, а прежняя сохранится в истории.</div>` : ""}
        <div class="split"><div class="card">${rep.photo_path ? `<img class="photo" id="ph" alt="Фото отчёта"><a class="small" id="phl" target="_blank" rel="noopener" style="display:inline-block;margin-top:8px">Открыть фото в полном размере</a>` : `<div class="empty">Отчёт введён без фото</div>`}
          ${rep.caption ? `<p class="small muted">Подпись: ${esc(rep.caption)}</p>` : ""}
          <div class="small muted" style="margin-top:10px">${rep.chat_title ? "Группа: " + esc(rep.chat_title) + "<br>" : ""}${rep.from_name ? "Отправил: " + esc(rep.from_name) + "<br>" : ""}${rep.sent_at ? "Дата отправки: " + fdt(rep.sent_at) + "<br>" : ""}${rep.ocr_model ? "Распознано: " + esc(rep.ocr_model) : ""}${rep.notes ? "<br>Заметки: " + esc(rep.notes) : ""}</div>
          ${versions.length > 1 ? `<h3 style="margin-top:16px">История версий периода</h3><div class="list">${versions.map((v) => `<a class="li" href="#telegram-${v.id}" style="color:inherit;padding:8px 12px"><span class="grow small">Версия ${v.version} · ${fdt(v.received_at)}</span>${badge(v.status)}</a>`).join("")}</div>` : ""}
        </div>
        <div class="card"><div class="grid g4" style="margin-bottom:12px">
          <label class="f">Год<select class="inp" id="py" ${editable ? "" : "disabled"}>${yrs.map((y) => `<option ${y === rep.year ? "selected" : ""}>${y}</option>`).join("")}</select></label>
          <label class="f">Месяц<select class="inp" id="pm" ${editable ? "" : "disabled"}>${MONTHS.map((mm, k) => `<option value="${k + 1}" ${k + 1 === rep.month ? "selected" : ""}>${mm}</option>`).join("")}</select></label>
          <label class="f">Период<select class="inp" id="pp" ${editable ? "" : "disabled"}>${[1, 2, 3].map((p) => `<option value="${p}" ${p === rep.period ? "selected" : ""}>${p === 1 ? "1–10" : p === 2 ? "11–20" : "21–конец"}</option>`).join("")}</select></label>
          <label class="f">Продажи и подарки<select class="inp" id="sp" ${editable ? "" : "disabled"}><option value="0" ${!split ? "selected" : ""}>Общее кол-во</option><option value="1" ${split ? "selected" : ""}>Раздельно</option></select></label></div>
          ${rep.period_source === "date" ? `<div class="alert warn small" style="margin-bottom:10px">Период определён по дате отправки — проверьте.</div>` : ""}
          <div class="tw"><table class="t"><thead><tr><th>Товар</th><th class="n">Цена</th>${split ? `<th class="n">Продано</th><th class="n">Подарено</th>` : ""}<th class="n">${split ? "Всего" : "Количество"}</th><th class="n">Сумма</th>${editable ? "<th></th>" : ""}</tr></thead>
          <tbody>${items.map(rowHtml).join("") || `<tr><td colspan="7" class="muted">Строк нет</td></tr>`}</tbody>
          <tfoot><tr><td>Итог</td><td></td>${split ? `<td class="n">${fq(items.reduce((a, i) => a + (n(i.qty_sold) || 0), 0))}</td><td class="n">${fq(items.reduce((a, i) => a + (n(i.qty_gift) || 0), 0))}</td>` : ""}<td class="n">${fq(items.reduce((a, i) => a + (n(i.qty_total) || 0), 0))}</td><td class="n">${fm(items.reduce((a, i) => a + (n(i.amount) || 0), 0))}</td>${editable ? "<td></td>" : ""}</tr></tfoot></table></div>
          ${editable ? `<div class="row" style="margin-top:10px"><button class="btn sm" id="add">+ Строка</button><span class="small muted">Красные ячейки — система не уверена. Проверьте по фото и исправьте; отметка снимется после правки.</span></div>` : ""}
        </div></div>`;
      bind();
    };
    const collect = () => {
      el.querySelectorAll("tbody tr[data-i]").forEach((tr) => {
        const it = items[+tr.dataset.i];
        tr.querySelectorAll("[data-k]").forEach((inp) => {
          const k = inp.dataset.k; const v = inp.value.trim();
          const nv = k === "product_id" ? v || null : v === "" ? null : Number(v.replace(",", "."));
          const old = k === "product_id" ? it.product_id || null : it[k] === null || it[k] === undefined ? null : Number(it[k]);
          if (nv !== old || inp.dataset.touched) { it[k] = nv; it.uncertain = (it.uncertain || []).filter((u) => u !== (k === "product_id" ? "name" : k)); }
        });
      });
    };
    const bind = () => {
      if (rep.photo_path) INV.photoUrl(rep.photo_path).then((u) => { if (u) { el.querySelector("#ph").src = u; el.querySelector("#phl").href = u; } });
      const fx = el.querySelector("#fix");
      if (fx) fx.onclick = async () => {
        try {
          const { data: nr, error } = await INV.db.from("inv_reports").insert({ source: "manual", status: "needs_review", year: rep.year, month: rep.month, period: rep.period, period_source: "admin",
            has_gift_split: rep.has_gift_split, photo_path: rep.photo_path, caption: rep.caption, notes: "Исправление версии " + rep.version, sent_at: new Date().toISOString(), version: rep.version + 1, replaces_id: rep.id }).select("id").single();
          if (error) throw error;
          const { error: e2 } = await INV.db.rpc("inv_save_report", { p_report: nr.id, p: { year: rep.year, month: rep.month, period: rep.period, has_gift_split: rep.has_gift_split, notes: "Исправление версии " + rep.version, items: items.map((i) => ({ ...i, uncertain: [] })) } });
          if (e2) throw e2;
          await INV.load(); location.hash = "telegram-" + nr.id; INV.toast("Создана новая версия — внесите исправления и подтвердите замену");
        } catch (e) { INV.err(e); }
      };
      if (!editable) return;
      el.querySelectorAll("input.cell,select.cell").forEach((i) => i.addEventListener("change", () => { i.dataset.touched = 1; i.closest("td").classList.remove("unc"); }));
      el.querySelector("#sp").onchange = (e) => { collect(); split = e.target.value === "1"; draw(); };
      el.querySelector("#add").onclick = () => { collect(); items.push({ product_id: null, raw_name: "", price: null, qty_sold: null, qty_gift: null, qty_total: null, amount: null, uncertain: [] }); draw(); };
      el.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { collect(); items.splice(+b.dataset.del, 1); draw(); });
      el.querySelector("#save").onclick = () => save().then(() => INV.toast("Сохранено", "ok")).catch(INV.err);
      el.querySelector("#conf").onclick = async () => {
        try {
          await save();
          const bad = items.filter((i) => !i.product_id || (i.uncertain || []).length).length;
          if (bad) return INV.toast(`Проверьте отмеченные ячейки: ${bad}`, "bad");
          const { error } = await INV.db.rpc("inv_confirm_report", { p_report: id, p_by_system: false }); if (error) throw error;
          INV.toast(`Отчёт за ${pLabel(+el.querySelector("#py").value, +el.querySelector("#pm").value, +el.querySelector("#pp").value)} успешно обработан`, "ok");
          await INV.refresh();
        } catch (e) { INV.err(e); }
      };
      const re = el.querySelector("#reocr");
      if (re) re.onclick = async () => { if (!(await INV.confirm("Распознать заново?", "Текущие строки отчёта будут заменены результатом нового распознавания."))) return; try { INV.toast("Распознаю…"); const r = await INV.fn({ action: "recognize", report_id: id }); INV.toast(r.status === "processed" ? "Отчёт обработан" : r.status === "awaiting_ai" ? "Ключ ИИ не настроен" : "Готово — проверьте данные"); await INV.refresh(); } catch (e) { INV.err(e); } };
    };
    const save = async () => {
      collect();
      const payload = { year: +el.querySelector("#py").value, month: +el.querySelector("#pm").value, period: +el.querySelector("#pp").value, has_gift_split: split, notes: rep.notes,
        items: items.map((i) => ({ ...i, raw_name: i.raw_name || s.prodById.get(i.product_id)?.name || "", qty_total: i.qty_total ?? (split && (i.qty_sold !== null || i.qty_gift !== null) ? (Number(i.qty_sold) || 0) + (Number(i.qty_gift) || 0) : null), uncertain: i.uncertain || [] })) };
      const { error } = await INV.db.rpc("inv_save_report", { p_report: id, p: payload }); if (error) throw error;
      items = await INV.reportItems(id); Object.assign(rep, { year: payload.year, month: payload.month, period: payload.period, has_gift_split: split });
      // запомнить соответствие названия с фото и товара (для следующих распознаваний)
      for (const i of items) if (i.product_id && i.raw_name) {
        const nm = i.raw_name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        if (nm && nm !== (s.prodById.get(i.product_id)?.name || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") && !s.aliases.some((a) => a.alias_norm === nm))
          await INV.db.from("inv_product_aliases").insert({ product_id: i.product_id, alias: i.raw_name, alias_norm: nm, source: "report" }).then(({ data }) => data);
      }
      draw();
    };
    draw();
  }

  // ---------- Остатки ----------
  INV.pages.inventory = async (el) => {
    const s = S(); const stock = INV.stock(); const lc = INV.lastCounts();
    const countDates = [...new Set(s.snaps.map((x) => x.count_date))].sort().reverse();
    const cd = s.invDate && countDates.includes(s.invDate) ? s.invDate : countDates[0];
    const stockAt = cd ? INV.stock(cd) : null;
    const openDate = s.opens.map((o) => o.as_of).sort()[0];
    const prods = s.prods.filter((p) => !p.archived);
    el.innerHTML = `<div class="head"><div><h1>Остатки</h1><p>Пять мест хранения · расчёт по отчётам · сравнение с инвентаризацией</p></div>
      <div class="act">${INV.isAdmin() ? `<button class="btn" id="eo">Начальные остатки</button><button class="btn pri" id="ec">Ввести фактические остатки</button>` : ""}</div></div>
      ${!s.opens.length ? `<div class="alert info" style="margin-bottom:14px">Введите начальные остатки по каждому месту хранения — после этого система начнёт вести расчёт по отчётам.</div>` : ""}
      <div class="grid g3">${[...lc.values()].map((x) => `<div class="card"><div class="row"><h3 style="margin:0">${esc(x.loc.name)}</h3><span class="sp"></span><b style="font-size:20px">${x.date ? fq(x.total) : "—"}</b></div>
        <div class="small muted">${x.date ? "Последний введённый остаток · " + fd(x.date) : "Фактический остаток ещё не вводили"}</div>
        ${x.rows.length ? `<div style="margin-top:8px">${x.rows.filter((r) => Number(r.qty)).map((r) => `<div class="row small" style="padding:3px 0"><span>${esc(s.prodById.get(r.product_id)?.name)}</span><span class="sp"></span><b>${fq(r.qty)}</b></div>`).join("")}</div>` : ""}
        ${(() => { const op = s.opens.filter((o) => o.location_id === x.loc.id); return op.length ? `<div class="small muted" style="margin-top:8px;border-top:1px solid var(--line);padding-top:8px">Начальный остаток: ${fq(op.reduce((a, o) => a + Number(o.qty), 0))} на ${fd(op[0].as_of)}</div>` : ""; })()}
      </div>`).join("")}</div>
      <div class="card sec"><h2>Расчётный остаток по товарам</h2><p class="small muted" style="margin-top:-6px">Начальный остаток (все места) минус общий расход из отчётов с ${openDate ? fd(openDate) : "даты начальных остатков"}. Расход не распределяется по местам хранения: отчёты не указывают, откуда ушёл товар.</p>
        <div class="tw"><table class="t stack"><thead><tr><th>Товар</th><th class="n">Начальный</th><th class="n">Расход по отчётам</th><th class="n">Расчётный остаток</th></tr></thead><tbody>
        ${prods.map((p) => { const x = stock.get(p.id); return `<tr><td>${esc(p.name)}</td><td class="n">${x.openDate ? fq(x.opening) : "—"}</td><td class="n">${x.openDate ? fq(x.used) : "—"}</td><td class="n ${x.calc < 0 ? "bad" : ""}"><b>${x.calc === null ? "—" : fq(x.calc)}</b></td></tr>`; }).join("")}
        </tbody></table></div></div>
      <div class="card sec"><div class="row"><h2 style="margin:0">Инвентаризация: расчёт против факта</h2><span class="sp"></span>
        ${countDates.length ? `<select class="inp" id="cdsel" style="width:auto">${countDates.map((d) => `<option value="${d}" ${d === cd ? "selected" : ""}>${fd(d)}</option>`).join("")}</select>` : ""}</div>
        ${cd ? (() => { let ok = 0, bad = 0; const rows = prods.map((p) => { const fact = s.snaps.filter((x) => x.count_date === cd && x.product_id === p.id).reduce((a, x) => a + Number(x.qty), 0); const calc = stockAt.get(p.id).calc; const diff = calc === null ? null : fact - calc; if (diff !== null) (Math.abs(diff) < 0.005 ? ok++ : bad++); return { p, fact, calc, diff }; });
          return `<div class="row" style="margin:12px 0"><span class="badge ok">Совпало: ${ok}</span><span class="badge ${bad ? "bad" : "ok"}">Расхождений: ${bad}</span><span class="small muted">Дата инвентаризации: ${fd(cd)}</span></div>
          <div class="tw"><table class="t stack"><thead><tr><th>Товар</th><th class="n">Расчётный</th><th class="n">Фактический</th><th class="n">Разница</th></tr></thead><tbody>
          ${rows.map((r) => `<tr class="${r.diff === null ? "" : Math.abs(r.diff) < 0.005 ? "m" : "x"}"><td>${esc(r.p.name)}</td><td class="n">${r.calc === null ? "—" : fq(r.calc)}</td><td class="n">${fq(r.fact)}</td><td class="n"><b>${r.diff === null ? "—" : (r.diff > 0 ? "+" : "") + fq(r.diff)}</b></td></tr>`).join("")}
          </tbody></table></div>${INV.isAdmin() ? `<div class="row" style="margin-top:12px"><button class="btn" id="rebase">Принять факт на ${fd(cd)} как новые начальные остатки</button><span class="small muted">Расчёт дальше пойдёт от фактических цифр</span></div>` : ""}`; })()
          : `<div class="empty" style="margin-top:12px">В начале каждого месяца введите фактические остатки — здесь появится сравнение с расчётом</div>`}
      </div>`;
    const sel = el.querySelector("#cdsel"); if (sel) sel.onchange = (e) => { s.invDate = e.target.value; INV.route(); };
    if (!INV.isAdmin()) return;
    el.querySelector("#eo").onclick = () => gridEditor("open");
    el.querySelector("#ec").onclick = () => gridEditor("count");
    const rb = el.querySelector("#rebase");
    if (rb) rb.onclick = async () => {
      if (!(await INV.confirm("Новая точка отсчёта", `Начальные остатки будут заменены фактическими на ${fd(cd)}. Расчёт продолжится от этих цифр.`))) return;
      try {
        const rows = s.snaps.filter((x) => x.count_date === cd).map((x) => ({ location_id: x.location_id, product_id: x.product_id, qty: x.qty, as_of: cd, created_by: s.me.id, updated_at: new Date().toISOString() }));
        await INV.q(INV.db.from("inv_opening_balances").delete().neq("id", "00000000-0000-0000-0000-000000000000"));
        if (rows.length) await INV.q(INV.db.from("inv_opening_balances").insert(rows));
        INV.toast("Начальные остатки обновлены", "ok"); await INV.refresh();
      } catch (e) { INV.err(e); }
    };
  };
  function gridEditor(kind) {
    const s = S(); const prods = s.prods.filter((p) => !p.archived);
    const isOpen = kind === "open";
    const t = today(); const defDate = isOpen ? (s.opens[0]?.as_of || t) : t.slice(0, 8) + "01";
    const val = (lid, pid, date) => {
      if (isOpen) return s.opens.find((o) => o.location_id === lid && o.product_id === pid)?.qty ?? "";
      return s.snaps.find((x) => x.location_id === lid && x.product_id === pid && x.count_date === date)?.qty ?? "";
    };
    INV.modal(`<h2>${isOpen ? "Начальные остатки" : "Фактические остатки (инвентаризация)"}</h2>
      <p class="small muted" style="margin-top:-8px">${isOpen ? "Введите остатки каждого товара в каждом месте хранения на дату начала учёта. Отчёты за периоды с этой даты будут вычитаться из общего остатка." : "Пересчитанное количество на дату инвентаризации. Система сравнит с расчётом и покажет расхождения."} Дробные числа — через точку или запятую.</p>
      <label class="f" style="max-width:240px;margin-bottom:12px">${isOpen ? "На дату" : "Дата инвентаризации"}<input class="inp" type="date" id="gd" value="${defDate}"></label>
      <div class="tw"><table class="t"><thead><tr><th>Товар</th>${s.locs.map((l) => `<th class="n">${esc(l.name)}</th>`).join("")}</tr></thead><tbody id="gb"></tbody></table></div>
      <div class="foot"><button class="btn" data-close>Отмена</button><button class="btn pri" id="gs">Сохранить</button></div>`, { wide: true, onMount: (m, close) => {
        const fill = () => { const d = m.querySelector("#gd").value; m.querySelector("#gb").innerHTML = prods.map((p) => `<tr><td>${esc(p.name)}</td>${s.locs.map((l) => `<td class="n"><input class="cell" inputmode="decimal" data-l="${l.id}" data-p="${p.id}" value="${val(l.id, p.id, d)}"></td>`).join("")}</tr>`).join(""); };
        fill(); if (!isOpen) m.querySelector("#gd").onchange = fill;
        m.querySelector("#gs").onclick = async () => {
          const d = m.querySelector("#gd").value; if (!d) return INV.toast("Укажите дату", "bad");
          const rows = []; let bad = false;
          m.querySelectorAll("input[data-l]").forEach((i) => { const v = i.value.trim().replace(",", "."); if (v === "") return; const x = Number(v); if (!isFinite(x) || x < 0) { bad = true; i.closest("td").classList.add("unc"); return; } rows.push({ location_id: i.dataset.l, product_id: i.dataset.p, qty: x }); });
          if (bad) return INV.toast("Есть некорректные числа", "bad");
          try {
            if (isOpen) {
              await INV.q(INV.db.from("inv_opening_balances").upsert(rows.map((r) => ({ ...r, as_of: d, created_by: s.me.id, updated_at: new Date().toISOString() })), { onConflict: "location_id,product_id" }));
              const keep = new Set(rows.map((r) => r.location_id + r.product_id));
              const del = s.opens.filter((o) => !keep.has(o.location_id + o.product_id)).map((o) => o.id);
              if (del.length) await INV.q(INV.db.from("inv_opening_balances").delete().in("id", del));
            } else {
              await INV.q(INV.db.from("inv_snapshots").delete().eq("count_date", d));
              if (rows.length) await INV.q(INV.db.from("inv_snapshots").insert(rows.map((r) => ({ ...r, count_date: d, created_by: s.me.id }))));
              s.invDate = d;
            }
            close(); INV.toast("Сохранено", "ok"); await INV.refresh();
          } catch (e) { INV.err(e); }
        };
      } });
  }
})();

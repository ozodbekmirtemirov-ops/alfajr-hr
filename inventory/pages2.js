/* Alfajr · Учёт — страницы: Сверка, Товары, Аналитика, Excel, Администрирование */
(function () {
  const { esc, n, fq, fm, fd, fdt, today, pName, pLabel, MONTHS, MONTHS_GEN } = INV;
  const S = () => INV.state;

  // ---------- Месячная сверка ----------
  INV.pages.recon = async (el) => {
    const s = S(); const t = today().split("-").map(Number);
    let defY = t[1] === 1 ? t[0] - 1 : t[0], defM = t[1] === 1 ? 12 : t[1] - 1;
    if (s.recons[0]) { defY = s.recons[0].year; defM = s.recons[0].month; }
    s.recY = s.recY || defY; s.recM = s.recM || defM;
    const list = s.recons.filter((r) => r.year === s.recY && r.month === s.recM);
    const sel = list.find((r) => r.id === s.recId) || list[0];
    const items = sel ? await INV.q(INV.db.from("inv_reconciliation_items").select("*").eq("recon_id", sel.id).order("is_match").order("product_name")) : [];
    const months = []; for (let k = 0; k < 18; k++) { let mm = t[1] - k, yy = t[0]; while (mm <= 0) { mm += 12; yy--; } months.push([yy, mm]); }
    const have = s.current.filter((r) => r.year === s.recY && r.month === s.recM).length;
    el.innerHTML = `<div class="head"><div><h1>Месячная сверка</h1><p>Отчёты Telegram против фактических продаж Alfajr</p></div><div class="act">
      <select class="inp" id="rm" style="width:auto">${months.map(([yy, mm]) => `<option value="${yy}-${mm}" ${yy === s.recY && mm === s.recM ? "selected" : ""}>${MONTHS[mm - 1]} ${yy}</option>`).join("")}</select>
      ${INV.isAdmin() ? `<button class="btn pri" id="run">Провести сверку</button>` : ""}</div></div>
      <p class="small muted" style="margin-top:-8px">Сверка запускается автоматически один раз — после подтверждения третьего отчёта месяца. Подарки с продажами Alfajr не сравниваются. Система ничего не исправляет сама.</p>
      ${!sel ? `<div class="empty">За ${MONTHS[s.recM - 1].toLowerCase()} ${s.recY} сверки ещё не было. Отчётов за месяц: ${have} из 3.</div>` : `
      <div class="grid g4">
        <div class="card kpi ${sel.status === "match" ? "ok" : sel.status === "mismatch" ? "bad" : ""}"><div class="l">Общий статус</div><div class="v" style="font-size:22px">${sel.status === "match" ? "Совпадает" : sel.status === "mismatch" ? "Расхождения" : "Неполная"}</div><div class="s">${fdt(sel.run_at)}</div></div>
        <div class="card kpi ok"><div class="l">Совпали</div><div class="v">${sel.matched}</div><div class="s">товаров</div></div>
        <div class="card kpi ${sel.mismatched ? "bad" : ""}"><div class="l">С расхождениями</div><div class="v">${sel.mismatched}</div><div class="s">товаров</div></div>
        <div class="card kpi"><div class="l">Итого: Telegram / Alfajr</div><div class="v" style="font-size:22px">${fq(sel.tg_qty)} / ${fq(sel.alf_qty)}</div><div class="s">${fm(sel.tg_amount)} / ${fm(sel.alf_amount)}</div></div>
      </div>
      ${sel.note ? `<div class="alert ${sel.comparable ? "info" : "warn"} sec" style="margin-top:14px">${esc(sel.note)}</div>` : ""}
      <div class="card sec"><h2>Сравнение по товарам</h2><div class="tw"><table class="t stack"><thead><tr><th>Товар</th><th class="n">Telegram</th><th class="n">Alfajr</th><th class="n">Разница</th><th class="n">Сумма Telegram</th><th class="n">Сумма Alfajr</th><th class="n">Разница</th><th class="n">Подарки Alfajr</th></tr></thead><tbody>
        ${items.map((i) => `<tr class="${i.is_match ? "m" : "x"}"><td><b>${esc(i.product_name)}</b></td><td class="n">${fq(i.tg_qty)}</td><td class="n">${fq(i.alf_qty)}</td><td class="n"><b>${Number(i.diff_qty) > 0 ? "+" : ""}${fq(i.diff_qty)}</b></td><td class="n">${fm(i.tg_amount)}</td><td class="n">${fm(i.alf_amount)}</td><td class="n"><b>${Number(i.diff_amount) > 0 ? "+" : ""}${fm(i.diff_amount)}</b></td><td class="n muted">${fq(i.alf_gift_qty)}</td></tr>`).join("")}
      </tbody></table></div><p class="small muted">Разница = Telegram − Alfajr. Подарки Alfajr показаны для справки и в сравнение не входят. Строки «Не сопоставлено» — продажи Alfajr, название товара которых не связано с каталогом: добавьте соответствие в «Товары».</p></div>`}
      <div class="card sec"><h2>История сверок</h2>${s.recons.length ? `<div class="list">${s.recons.map((r) => `<a class="li" href="#recon" data-id="${r.id}" style="color:inherit"><b class="grow">${MONTHS[r.month - 1]} ${r.year}</b><span class="small muted">${fdt(r.run_at)} · ${r.trigger === "manual" ? "вручную" : "автоматически"}</span>${INV.reconBadge(r)}</a>`).join("")}</div>` : `<div class="empty">Сверок ещё не было</div>`}</div>`;
    el.querySelector("#rm").onchange = (e) => { const [yy, mm] = e.target.value.split("-").map(Number); s.recY = yy; s.recM = mm; s.recId = null; INV.route(); };
    el.querySelectorAll("[data-id]").forEach((a) => a.onclick = (e) => { e.preventDefault(); const r = s.recons.find((x) => x.id === a.dataset.id); s.recY = r.year; s.recM = r.month; s.recId = r.id; INV.route(); });
    const run = el.querySelector("#run");
    if (run) run.onclick = async () => {
      if (have < 3 && !(await INV.confirm("Не все отчёты получены", `За месяц подтверждено отчётов: ${have} из 3. Сверка будет неполной. Продолжить?`, "Провести"))) return;
      try { const { data, error } = await INV.db.rpc("inv_run_reconciliation", { p_year: s.recY, p_month: s.recM, p_trigger: "manual" }); if (error) throw error; s.recId = data; INV.toast("Сверка выполнена", "ok"); await INV.refresh(); } catch (e) { INV.err(e); }
    };
  };

  // ---------- Товары ----------
  INV.pages.products = async (el, pid) => {
    const s = S(); if (pid) return productDetail(el, pid);
    s.prodQ = s.prodQ || ""; s.prodArch = s.prodArch || false;
    const qn = s.prodQ.toLowerCase();
    const admin = INV.isAdmin();
    el.innerHTML = `<div class="head"><div><h1>Товары</h1><p>Каталог, цены и соответствия названий</p></div><div class="act">${admin ? `<button class="btn" id="ac">+ Категория</button><button class="btn pri" id="ap">+ Товар</button>` : ""}</div></div>
      <div class="row" style="margin-bottom:14px"><input class="inp" id="q" placeholder="Поиск товара" value="${esc(s.prodQ)}" style="max-width:320px"><label class="row small"><input type="checkbox" id="ar" ${s.prodArch ? "checked" : ""}> Показать архив</label></div>
      ${s.cats.map((c) => { const ps = s.prods.filter((p) => p.category_id === c.id && (s.prodArch || !p.archived) && (!qn || p.name.toLowerCase().includes(qn)));
        return ps.length || !qn ? `<div class="card sec" style="margin-top:14px"><div class="row"><h2 style="margin:0">${esc(c.name)}</h2>${admin ? `<button class="btn sm" data-rc="${c.id}">Переименовать</button>` : ""}</div>
        <div class="tw" style="margin-top:10px"><table class="t"><thead><tr><th>Товар</th><th class="n">Цена</th><th>Соответствия</th><th></th></tr></thead><tbody>
        ${ps.map((p) => `<tr class="click" data-p="${p.id}"><td><b>${esc(p.name)}</b>${p.archived ? ' <span class="badge">архив</span>' : ""}</td><td class="n">${fm(p.price)}</td><td class="small muted">${s.aliases.filter((a) => a.product_id === p.id).map((a) => esc(a.alias)).join(", ") || "—"}</td><td class="n muted">›</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Нет товаров</td></tr>`}
        </tbody></table></div></div>` : ""; }).join("")}
      ${(() => { const ps = s.prods.filter((p) => !p.category_id && (s.prodArch || !p.archived)); return ps.length ? `<div class="card sec"><h2>Без категории</h2>${ps.map((p) => `<div class="li click" data-p="${p.id}">${esc(p.name)} · ${fm(p.price)}</div>`).join("")}</div>` : ""; })()}`;
    const q = el.querySelector("#q"); q.oninput = () => { s.prodQ = q.value; clearTimeout(s._qt); s._qt = setTimeout(() => { INV.route().then(() => { const x = document.getElementById("q"); x.focus(); x.setSelectionRange(x.value.length, x.value.length); }); }, 250); };
    el.querySelector("#ar").onchange = (e) => { s.prodArch = e.target.checked; INV.route(); };
    el.querySelectorAll("[data-p]").forEach((r) => r.onclick = () => location.hash = "products-" + r.dataset.p);
    if (!admin) return;
    el.querySelector("#ap").onclick = () => productForm();
    el.querySelector("#ac").onclick = () => catForm();
    el.querySelectorAll("[data-rc]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); catForm(s.cats.find((c) => c.id === b.dataset.rc)); });
  };
  function catForm(c) {
    INV.modal(`<h2>${c ? "Категория" : "Новая категория"}</h2><label class="f">Название<input class="inp" id="cn" value="${esc(c?.name || "")}"></label><div class="foot"><button class="btn" data-close>Отмена</button><button class="btn pri" id="cs">Сохранить</button></div>`, { onMount: (m, close) => {
      m.querySelector("#cs").onclick = async () => { const name = m.querySelector("#cn").value.trim(); if (!name) return;
        try { if (c) await INV.q(INV.db.from("inv_categories").update({ name }).eq("id", c.id)); else await INV.q(INV.db.from("inv_categories").insert({ name, sort: S().cats.length + 1 })); close(); await INV.refresh(); } catch (e) { INV.err(e); } };
    } });
  }
  function productForm(p) {
    const s = S();
    INV.modal(`<h2>${p ? "Изменить товар" : "Новый товар"}</h2><div class="grid">
      <label class="f">Название<input class="inp" id="pn" value="${esc(p?.name || "")}"></label>
      <div class="grid g2"><label class="f">Цена<input class="inp" id="pp" inputmode="decimal" value="${p?.price ?? ""}"></label><label class="f">Единица<input class="inp" id="pu" value="${esc(p?.unit || "шт")}"></label></div>
      <label class="f">Категория<select class="inp" id="pc">${s.cats.map((c) => `<option value="${c.id}" ${c.id === p?.category_id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
      ${p ? `<p class="small muted">Новая цена применяется к новым отчётам. Суммы в старых отчётах сохраняют свою историческую цену.</p>` : ""}</div>
      <div class="foot"><button class="btn" data-close>Отмена</button><button class="btn pri" id="ps">Сохранить</button></div>`, { onMount: (m, close) => {
        m.querySelector("#ps").onclick = async () => {
          const row = { name: m.querySelector("#pn").value.trim(), price: Number(m.querySelector("#pp").value.replace(",", ".")), unit: m.querySelector("#pu").value.trim() || "шт", category_id: m.querySelector("#pc").value || null };
          if (!row.name || !isFinite(row.price) || row.price < 0) return INV.toast("Проверьте название и цену", "bad");
          try { if (p) await INV.q(INV.db.from("inv_products").update(row).eq("id", p.id)); else await INV.q(INV.db.from("inv_products").insert({ ...row, sort: s.prods.length + 1 })); close(); INV.toast("Сохранено", "ok"); await INV.refresh(); } catch (e) { INV.err(e); }
        };
      } });
  }
  async function productDetail(el, pid) {
    const s = S(); const p = s.prodById.get(pid); if (!p) { el.innerHTML = `<div class="alert bad">Товар не найден</div>`; return; }
    const [hist, items] = await Promise.all([
      INV.q(INV.db.from("inv_price_history").select("*").eq("product_id", pid).order("changed_at", { ascending: false })),
      INV.q(INV.db.from("inv_report_items").select("*,inv_reports!inner(year,month,period,is_current,has_gift_split)").eq("product_id", pid).eq("inv_reports.is_current", true)),
    ]);
    items.sort((a, b) => (b.inv_reports.year - a.inv_reports.year) || (b.inv_reports.month - a.inv_reports.month) || (b.inv_reports.period - a.inv_reports.period));
    const admin = INV.isAdmin();
    el.innerHTML = `<div class="head"><div><a href="#products" class="small">‹ Товары</a><h1>${esc(p.name)}</h1><p>${fm(p.price)} · ${esc(s.cats.find((c) => c.id === p.category_id)?.name || "")}${p.archived ? " · в архиве" : ""}</p></div>
      <div class="act">${admin ? `<button class="btn" id="ed">Изменить</button><button class="btn ${p.archived ? "" : "danger"}" id="arc">${p.archived ? "Вернуть из архива" : "В архив"}</button>` : ""}</div></div>
      <div class="grid g2"><div class="card"><h2>История продаж по отчётам</h2>${items.length ? `<div class="tw"><table class="t"><thead><tr><th>Период</th><th class="n">Цена</th><th class="n">Продано</th><th class="n">Подарено</th><th class="n">Всего</th><th class="n">Сумма</th></tr></thead><tbody>
        ${items.map((i) => { const r = i.inv_reports; const v = INV.lineVals(r, i); return `<tr><td>${pLabel(r.year, r.month, r.period)} ${r.year}</td><td class="n">${fm(i.price)}</td><td class="n">${v.split ? fq(v.sold) : "—"}</td><td class="n">${v.split ? fq(v.gift) : "—"}</td><td class="n">${fq(v.total)}</td><td class="n">${fm(v.amount)}</td></tr>`; }).join("")}</tbody></table></div>` : `<div class="empty">Пока нет данных</div>`}</div>
      <div class="grid" style="align-content:start"><div class="card"><h2>Соответствия названий</h2><p class="small muted" style="margin-top:-6px">Как товар пишут на фото отчётов и в продажах Alfajr. Используется при распознавании и сверке.</p>
        <div class="list">${s.aliases.filter((a) => a.product_id === pid).map((a) => `<div class="li" style="padding:8px 12px"><span class="grow">${esc(a.alias)}</span><span class="small muted">${a.source === "report" ? "из отчёта" : "вручную"}</span>${admin ? `<button class="btn sm" data-da="${a.id}">✕</button>` : ""}</div>`).join("") || `<div class="small muted">Нет</div>`}</div>
        ${admin ? `<div class="row" style="margin-top:10px"><input class="inp" id="al" placeholder="Например: Premium Plus" style="flex:1"><button class="btn" id="aa">Добавить</button></div>` : ""}</div>
        <div class="card"><h2>История цен</h2>${hist.map((h) => `<div class="row small" style="padding:4px 0"><span>${fdt(h.changed_at)}</span><span class="sp"></span><span>${h.old_price === null ? "" : fm(h.old_price) + " → "}<b>${fm(h.new_price)}</b></span></div>`).join("")}</div></div></div>`;
    if (!admin) return;
    el.querySelector("#ed").onclick = () => productForm(p);
    el.querySelector("#arc").onclick = async () => { try { await INV.q(INV.db.from("inv_products").update({ archived: !p.archived }).eq("id", pid)); await INV.refresh(); } catch (e) { INV.err(e); } };
    el.querySelector("#aa").onclick = async () => {
      const alias = el.querySelector("#al").value.trim(); const nm = alias.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""); if (!nm) return;
      try { await INV.q(INV.db.from("inv_product_aliases").insert({ product_id: pid, alias, alias_norm: nm, source: "manual" })); await INV.refresh(); } catch (e) { INV.err(/duplicate/.test(e.message) ? new Error("Это название уже привязано к товару") : e); }
    };
    el.querySelectorAll("[data-da]").forEach((b) => b.onclick = async () => { try { await INV.q(INV.db.from("inv_product_aliases").delete().eq("id", b.dataset.da)); await INV.refresh(); } catch (e) { INV.err(e); } });
  }

  // ---------- Аналитика ----------
  INV.pages.analytics = async (el) => {
    const s = S(); const t = today().split("-").map(Number);
    s.anY = s.anY || t[0]; s.anP = s.anP || "all";
    const years = [...new Set([t[0], ...s.current.map((r) => r.year)])].sort();
    const reps = s.current.filter((r) => r.year === s.anY);
    const pidOk = (pid) => s.anP === "all" || pid === s.anP;
    const css = getComputedStyle(document.documentElement);
    const C1 = css.getPropertyValue("--g").trim() || "#3a3a3c", OK = css.getPropertyValue("--ok").trim(), BAD = css.getPropertyValue("--bad").trim(), INF = css.getPropertyValue("--info").trim(), T3 = css.getPropertyValue("--t3").trim();
    const sumRep = (r) => { let a = 0, q = 0, sold = 0, gift = 0; for (const i of s.itemsByRep.get(r.id) || []) { if (!pidOk(i.product_id)) continue; const v = INV.lineVals(r, i); a += v.amount || 0; q += v.total || 0; sold += v.sold || 0; gift += v.gift || 0; } return { a, q, sold, gift }; };
    const byMonth = MONTHS.map((_, k) => reps.filter((r) => r.month === k + 1).reduce((acc, r) => { const x = sumRep(r); acc.a += x.a; acc.q += x.q; return acc; }, { a: 0, q: 0 }));
    const periods = []; for (let m = 1; m <= 12; m++) for (let p = 1; p <= 3; p++) { const r = reps.find((x) => x.month === m && x.period === p); if (r) periods.push({ label: `${pName(s.anY, m, p)}.${String(m).padStart(2, "0")}`, ...sumRep(r) }); }
    const A = INV.aggregate(reps); const rows = A.rows.filter((r) => pidOk(r.product_id));
    const topSold = [...rows].sort((a, b) => (b.sold || b.total) - (a.sold || a.total)).slice(0, 5);
    const topGift = [...rows].filter((r) => r.gift > 0).sort((a, b) => b.gift - a.gift).slice(0, 5);
    const snapDates = [...new Set(s.snaps.map((x) => x.count_date))].sort();
    el.innerHTML = `<div class="head"><div><h1>Аналитика</h1><p>По подтверждённым отчётам за ${s.anY} год</p></div><div class="act">
      <select class="inp" id="ay" style="width:auto">${years.map((y) => `<option ${y === s.anY ? "selected" : ""}>${y}</option>`).join("")}</select>
      <select class="inp" id="ap" style="width:auto"><option value="all">Все товары</option>${s.prods.map((p) => `<option value="${p.id}" ${p.id === s.anP ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div></div>
      <div class="grid g4"><div class="card kpi"><div class="l">Сумма продаж за год</div><div class="v">${fm(byMonth.reduce((a, x) => a + x.a, 0))}</div></div>
        <div class="card kpi"><div class="l">Всего по отчётам</div><div class="v">${fq(byMonth.reduce((a, x) => a + x.q, 0))}</div></div>
        <div class="card kpi"><div class="l">Подарено</div><div class="v">${fq(rows.reduce((a, r) => a + r.gift, 0))}</div><div class="s">${A.splitAll ? "" : "только отчёты с разделением"}</div></div>
        <div class="card kpi"><div class="l">Отчётов</div><div class="v">${reps.length}</div><div class="s">из 36 за год</div></div></div>
      ${!reps.length ? `<div class="empty sec">За ${s.anY} год ещё нет подтверждённых отчётов — графики появятся автоматически</div>` : `
      <div class="grid g2 sec"><div class="card"><h2>Продажи по месяцам</h2><div class="chart"><canvas id="c1"></canvas></div></div>
        <div class="card"><h2>Продажи по десятидневкам</h2><div class="chart"><canvas id="c2"></canvas></div></div>
        <div class="card"><h2>Продажи по товарам</h2><div class="chart"><canvas id="c3"></canvas></div></div>
        <div class="card"><h2>Подарки по товарам</h2><div class="chart"><canvas id="c4"></canvas></div></div>
        <div class="card"><h2>Сравнение месяцев</h2><div class="row" style="margin-bottom:8px"><select class="inp" id="m1" style="width:auto">${MONTHS.map((m, k) => `<option value="${k + 1}" ${k + 1 === (s.cmpA || Math.max(1, t[1] - 1)) ? "selected" : ""}>${m}</option>`).join("")}</select><span class="muted">и</span><select class="inp" id="m2" style="width:auto">${MONTHS.map((m, k) => `<option value="${k + 1}" ${k + 1 === (s.cmpB || t[1]) ? "selected" : ""}>${m}</option>`).join("")}</select></div><div class="chart"><canvas id="c5"></canvas></div></div>
        <div class="card"><h2>Сравнение периодов месяца</h2><div class="chart"><canvas id="c6"></canvas></div></div>
        <div class="card"><h2>Динамика остатков</h2>${snapDates.length ? `<div class="chart"><canvas id="c7"></canvas></div>` : `<div class="empty">Появится после ввода фактических остатков</div>`}</div>
        <div class="card"><h2>Лидеры</h2><h3 class="muted">Самые продаваемые</h3>${topSold.map((r, k) => `<div class="row small" style="padding:4px 0"><b>${k + 1}.</b> ${esc(r.name)}<span class="sp"></span>${fq(A.splitAll ? r.sold : r.total)} шт · ${fm(r.amount)}</div>`).join("")}
          <h3 class="muted" style="margin-top:12px">Больше всего подарков</h3>${topGift.length ? topGift.map((r, k) => `<div class="row small" style="padding:4px 0"><b>${k + 1}.</b> ${esc(r.name)}<span class="sp"></span>${fq(r.gift)} шт</div>`).join("") : `<div class="small muted">Нет данных о подарках</div>`}</div>
      </div>`}`;
    el.querySelector("#ay").onchange = (e) => { s.anY = +e.target.value; INV.route(); };
    el.querySelector("#ap").onchange = (e) => { s.anP = e.target.value; INV.route(); };
    if (!reps.length) return;
    Chart.defaults.font.family = "-apple-system,BlinkMacSystemFont,Inter,sans-serif"; Chart.defaults.color = T3; Chart.defaults.borderColor = "rgba(128,128,128,.15)";
    const mk = (id, cfg) => { const c = el.querySelector("#" + id); if (c) INV.charts.push(new Chart(c, { ...cfg, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: (cfg.data.datasets || []).length > 1, labels: { boxWidth: 10 } } }, scales: cfg.type === "doughnut" ? {} : { y: { beginAtZero: true } }, ...(cfg.options || {}) } })); };
    const short = MONTHS.map((m) => m.slice(0, 3));
    mk("c1", { type: "bar", data: { labels: short, datasets: [{ label: "Сумма", data: byMonth.map((x) => x.a), backgroundColor: C1, borderRadius: 6 }] } });
    mk("c2", { type: "line", data: { labels: periods.map((p) => p.label), datasets: [{ label: "Сумма", data: periods.map((p) => p.a), borderColor: INF, backgroundColor: INF, tension: .3 }] } });
    mk("c3", { type: "bar", data: { labels: rows.map((r) => r.name), datasets: [{ label: A.splitAll ? "Продано" : "Всего", data: rows.map((r) => A.splitAll ? r.sold : r.total), backgroundColor: OK, borderRadius: 6 }] }, options: { indexAxis: "y" } });
    mk("c4", { type: "bar", data: { labels: rows.map((r) => r.name), datasets: [{ label: "Подарено", data: rows.map((r) => r.gift), backgroundColor: BAD, borderRadius: 6 }] }, options: { indexAxis: "y" } });
    const ma = s.cmpA || Math.max(1, t[1] - 1), mb = s.cmpB || t[1];
    const monthRows = (m) => INV.aggregate(reps.filter((r) => r.month === m));
    const RA = monthRows(ma), RB = monthRows(mb); const names = [...new Set([...RA.rows, ...RB.rows].filter((r) => pidOk(r.product_id)).map((r) => r.name))];
    mk("c5", { type: "bar", data: { labels: names, datasets: [{ label: MONTHS[ma - 1], data: names.map((nm) => RA.rows.find((r) => r.name === nm)?.total || 0), backgroundColor: T3, borderRadius: 6 }, { label: MONTHS[mb - 1], data: names.map((nm) => RB.rows.find((r) => r.name === nm)?.total || 0), backgroundColor: C1, borderRadius: 6 }] } });
    mk("c6", { type: "bar", data: { labels: short, datasets: [1, 2, 3].map((p, k) => ({ label: p === 1 ? "1–10" : p === 2 ? "11–20" : "21–конец", data: MONTHS.map((_, m) => { const r = reps.find((x) => x.month === m + 1 && x.period === p); return r ? sumRep(r).q : 0; }), backgroundColor: [INF, OK, "#ff9f0a"][k], borderRadius: 4 })) } });
    if (snapDates.length) {
      const stockSeries = snapDates.map((d) => { const st = INV.stock(d); let c = 0; for (const x of st.values()) if (pidOk(x.product_id) && x.calc !== null) c += x.calc; return c; });
      const factSeries = snapDates.map((d) => s.snaps.filter((x) => x.count_date === d && pidOk(x.product_id)).reduce((a, x) => a + Number(x.qty), 0));
      mk("c7", { type: "line", data: { labels: snapDates.map(fd), datasets: [{ label: "Фактический", data: factSeries, borderColor: C1, backgroundColor: C1 }, { label: "Расчётный", data: stockSeries, borderColor: INF, backgroundColor: INF, borderDash: [5, 4] }] } });
    }
    el.querySelector("#m1").onchange = (e) => { s.cmpA = +e.target.value; INV.route(); };
    el.querySelector("#m2").onchange = (e) => { s.cmpB = +e.target.value; INV.route(); };
  };

  // ---------- Excel ----------
  INV.pages.export = async (el) => {
    const s = S(); const t = today().split("-").map(Number);
    const years = [...new Set([t[0], ...s.current.map((r) => r.year)])].sort().reverse();
    el.innerHTML = `<div class="head"><div><h1>Экспорт в Excel</h1><p>Файлы .xlsx с формулами, итогами и оформлением</p></div></div>
      <div class="grid g2">
        <div class="card"><h2>Весь год</h2><p class="small muted">Одна книга: годовая аналитика, 12 месячных листов (три десятидневки и итог), остатки, сверка Alfajr.</p>
          <div class="row"><select class="inp" id="ey" style="width:auto">${years.map((y) => `<option>${y}</option>`).join("")}</select><button class="btn pri" id="ex1">Скачать год</button></div></div>
        <div class="card"><h2>Один месяц</h2><div class="row"><select class="inp" id="emy" style="width:auto">${years.map((y) => `<option>${y}</option>`).join("")}</select><select class="inp" id="emm" style="width:auto">${MONTHS.map((m, k) => `<option value="${k + 1}" ${k + 1 === t[1] ? "selected" : ""}>${m}</option>`).join("")}</select><button class="btn" id="ex2">Скачать месяц</button></div></div>
        <div class="card"><h2>Одна десятидневка</h2><div class="row"><select class="inp" id="epy" style="width:auto">${years.map((y) => `<option>${y}</option>`).join("")}</select><select class="inp" id="epm" style="width:auto">${MONTHS.map((m, k) => `<option value="${k + 1}" ${k + 1 === t[1] ? "selected" : ""}>${m}</option>`).join("")}</select><select class="inp" id="epp" style="width:auto"><option value="1">1–10</option><option value="2">11–20</option><option value="3">21–конец</option></select><button class="btn" id="ex3">Скачать</button></div></div>
        <div class="card"><h2>Отдельно</h2><div class="row"><button class="btn" id="ex4">Только остатки</button><button class="btn" id="ex5">Только сверка</button></div></div>
      </div><p class="small muted sec">В файл попадают только подтверждённые (действующие) версии отчётов. Цены в месячных листах — исторические, из самих отчётов.</p>`;
    const go = async (fn) => { try { INV.toast("Готовлю файл…"); await INV.excel.ensure(); await fn(); } catch (e) { INV.err(e); } };
    el.querySelector("#ex1").onclick = () => go(() => INV.excel.year(+el.querySelector("#ey").value));
    el.querySelector("#ex2").onclick = () => go(() => INV.excel.month(+el.querySelector("#emy").value, +el.querySelector("#emm").value));
    el.querySelector("#ex3").onclick = () => go(() => INV.excel.period(+el.querySelector("#epy").value, +el.querySelector("#epm").value, +el.querySelector("#epp").value));
    el.querySelector("#ex4").onclick = () => go(() => INV.excel.stockOnly());
    el.querySelector("#ex5").onclick = () => go(() => INV.excel.reconOnly());
  };

  // ---------- Администрирование ----------
  INV.pages.admin = async (el) => {
    if (!INV.isAdmin()) { el.innerHTML = `<div class="alert bad">Только для администратора</div>`; return; }
    const s = S();
    const [acc, logs, profs] = await Promise.all([
      INV.q(INV.db.from("inv_access").select("*")),
      INV.q(INV.db.from("inv_audit_logs").select("id,at,user_id,action,entity,entity_id").order("id", { ascending: false }).limit(120)),
      INV.q(INV.db.from("hr_profiles").select("id,first_name,last_name,phone,role,status")),
    ]);
    const pName_ = (id) => { const p = profs.find((x) => x.id === id); return p ? `${p.first_name || ""} ${p.last_name || ""}`.trim() : id ? "—" : "Система"; };
    const ENT = { inv_products: "Товар", inv_categories: "Категория", inv_reports: "Отчёт", inv_opening_balances: "Начальный остаток", inv_snapshots: "Фактический остаток", inv_product_aliases: "Соответствие", inv_settings: "Настройка", inv_access: "Доступ", inv_locations: "Место хранения" };
    const ACT = { insert: "добавлено", update: "изменено", delete: "удалено" };
    el.innerHTML = `<div class="head"><div><h1>Администрирование</h1><p>Подключения, пользователи и журнал действий</p></div></div>
      <div class="grid g2">
        <div class="card"><h2>Telegram-бот</h2><div id="tgs" class="small muted">Проверяю…</div></div>
        <div class="card"><h2>Alfajr (продажи)</h2><p class="small muted">Источник — таблица продаж отдела продаж Alfajr (Telegram Sales Bot). Доступ только на чтение: данные Alfajr не изменяются.</p><div id="alfs" class="small muted">Проверяю…</div></div>
      </div>
      <div class="card sec"><div class="row"><h2 style="margin:0">Пользователи</h2><span class="sp"></span><button class="btn sm" id="au">+ Доступ</button></div>
        <p class="small muted">Администраторы приложения Alfajr имеют полный доступ автоматически. Здесь можно выдать доступ другим сотрудникам.</p>
        <div class="list">${profs.filter((p) => p.role === "admin" && p.status === "active").map((p) => `<div class="li"><b class="grow">${esc(pName_(p.id))}</b><span class="small muted">${esc(p.phone || "")}</span><span class="badge ok">Администратор Alfajr</span></div>`).join("")}
        ${acc.map((a) => `<div class="li"><b class="grow">${esc(pName_(a.user_id))}</b><span class="badge ${a.role === "admin" ? "ok" : "info"}">${a.role === "admin" ? "Администратор" : "Просмотр"}</span><button class="btn sm danger" data-ra="${a.user_id}">Убрать</button></div>`).join("")}</div></div>
      <div class="card sec"><h2>Журнал действий</h2><div class="tw"><table class="t stack"><thead><tr><th>Когда</th><th>Кто</th><th>Действие</th></tr></thead><tbody>
        ${logs.map((l) => `<tr><td class="small">${fdt(l.at)}</td><td>${esc(pName_(l.user_id))}</td><td>${ENT[l.entity] || esc(l.entity)} ${ACT[l.action] || esc(l.action)}</td></tr>`).join("")}</tbody></table></div></div>`;
    (async () => {
      const box = el.querySelector("#tgs");
      try {
        const st = await INV.fn({ action: "status" });
        box.innerHTML = `<div class="list"><div class="row"><span class="badge ${st.telegram?.status === "connected" ? "ok" : "bad"}"><span class="dot"></span>${st.telegram?.status === "connected" ? "Подключён" : "Не подключён"}</span><span>${st.telegram?.config?.bot_username ? "@" + esc(st.telegram.config.bot_username) : ""}</span></div>
          <div>Группы, из которых бот принимает отчёты: ${(st.groups || []).filter((g) => g.active).map((g) => `<b>${esc(g.title || g.chat_id)}</b>`).join(", ") || "нет"}</div>
          <div class="row"><span class="badge ${st.ai ? "ok" : "warn"}"><span class="dot"></span>Распознавание фото</span><span>${st.ai ? "включено (" + esc(st.model) + ")" : "нужен ключ GEMINI_API_KEY (бесплатно) или ANTHROPIC_API_KEY в секретах Supabase — до этого фото сохраняются и ждут"}</span></div>
          <div class="small muted">Бот общий с отделом продаж. Токен, группы и проверка связи настраиваются в приложении Alfajr → Продажи → Интеграции. Токены хранятся только на сервере.</div></div>`;
      } catch (e) { box.innerHTML = `<span class="bad">${esc(e.message)}</span> — функция inv-reports не отвечает.`; }
      const ab = el.querySelector("#alfs");
      try {
        const { count, error } = await INV.db.from("sl_operations").select("id", { count: "exact", head: true }).eq("status", "active"); if (error) throw error;
        const { data: lastOp } = await INV.db.from("sl_operations").select("created_at,product_name").order("created_at", { ascending: false }).limit(1);
        ab.innerHTML = `<div class="row"><span class="badge ok"><span class="dot"></span>Подключено</span><span>продаж в базе: ${count}${lastOp?.[0] ? " · последняя " + fdt(lastOp[0].created_at) : ""}</span></div>`;
      } catch (e) { ab.innerHTML = `<span class="bad">Нет доступа к продажам Alfajr: ${esc(e.message)}</span>`; }
    })();
    el.querySelector("#au").onclick = () => INV.modal(`<h2>Выдать доступ</h2><div class="grid"><label class="f">Сотрудник<select class="inp" id="up">${profs.filter((p) => p.role !== "admin" && p.status === "active").map((p) => `<option value="${p.id}">${esc(pName_(p.id))} · ${esc(p.phone || "")}</option>`).join("")}</select></label>
      <label class="f">Роль<select class="inp" id="ur"><option value="viewer">Просмотр</option><option value="admin">Администратор учёта</option></select></label></div>
      <div class="foot"><button class="btn" data-close>Отмена</button><button class="btn pri" id="us">Сохранить</button></div>`, { onMount: (m, close) => {
        m.querySelector("#us").onclick = async () => { try { await INV.q(INV.db.from("inv_access").upsert({ user_id: m.querySelector("#up").value, role: m.querySelector("#ur").value })); close(); INV.route(); } catch (e) { INV.err(e); } };
      } });
    el.querySelectorAll("[data-ra]").forEach((b) => b.onclick = async () => { if (!(await INV.confirm("Убрать доступ?", "Сотрудник больше не увидит учёт.", "Убрать", true))) return; try { await INV.q(INV.db.from("inv_access").delete().eq("user_id", b.dataset.ra)); INV.route(); } catch (e) { INV.err(e); } });
  };
})();

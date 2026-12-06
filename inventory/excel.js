/* Alfajr · Учёт — экспорт в Excel (.xlsx): формулы, итоги, цвета периодов, числовые форматы, границы */
(function () {
  const { MONTHS, MONTHS_GEN, pName, n, fd, today } = INV;
  const S = () => INV.state;
  const X = INV.excel = {};
  const FILL = { head: "FF1D1D1F", p1: "FFEAF1FF", p2: "FFEAF7EE", p3: "FFFFF3E3", tot: "FFF2F2F4", ok: "FFE3F4E8", bad: "FFFDE4E6", gift: "FFF6EEFB" };
  const QF = "#,##0.##;-#,##0.##;0", MF = '"$"#,##0.00;-"$"#,##0.00;"$"0.00';
  const thin = { style: "thin", color: { argb: "FFD0D0D5" } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  X.ensure = () => window.ExcelJS ? Promise.resolve() : new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
    sc.onload = () => res(); sc.onerror = () => rej(new Error("Не удалось загрузить модуль Excel")); document.head.appendChild(sc);
  });
  const fill = (c, argb) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb } }; };
  const col = (i) => { let s = ""; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const headRow = (ws, r, values, fills = []) => {
    const row = ws.getRow(r); values.forEach((v, k) => { const c = row.getCell(k + 1); c.value = v; c.font = { bold: true, color: { argb: fills[k] ? "FF1D1D1F" : "FFFFFFFF" } }; fill(c, fills[k] || FILL.head); c.alignment = { vertical: "middle", horizontal: k ? "center" : "left", wrapText: true }; c.border = border; });
    row.height = 30;
  };
  const title = (ws, text, sub, span) => {
    ws.mergeCells(1, 1, 1, span); const c = ws.getCell(1, 1); c.value = text; c.font = { bold: true, size: 15 };
    ws.mergeCells(2, 1, 2, span); const d = ws.getCell(2, 1); d.value = sub; d.font = { size: 10, color: { argb: "FF86868B" } };
  };
  async function save(wb, name) {
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    INV.toast("Файл готов: " + name, "ok");
  }
  const book = () => { const wb = new ExcelJS.Workbook(); wb.creator = "Alfajr · Учёт и остатки"; wb.created = new Date(); return wb; };

  // данные месяца: товар → по периодам {q, a, g, price}
  function monthData(y, m) {
    const s = S(); const reps = [1, 2, 3].map((p) => s.current.find((r) => r.year === y && r.month === m && r.period === p));
    const by = new Map(); let gifts = false;
    reps.forEach((r, k) => {
      if (!r) return; if (r.has_gift_split) gifts = true;
      for (const i of s.itemsByRep.get(r.id) || []) {
        const key = i.product_id || "?" + i.raw_name; const v = INV.lineVals(r, i);
        const row = by.get(key) || { name: s.prodById.get(i.product_id)?.name || i.raw_name, sort: s.prodById.get(i.product_id)?.sort ?? 999, price: null, per: [null, null, null] };
        const cur = row.per[k] || { q: 0, a: 0, g: 0, sold: 0 };
        cur.q += r.has_gift_split ? (v.sold || 0) : (v.total || 0); cur.g += v.gift || 0; cur.a += v.amount || 0; row.per[k] = cur; row.price = n(i.price) ?? row.price; by.set(key, row);
      }
    });
    return { reps, rows: [...by.values()].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)), gifts };
  }

  // месячный лист: Название | Цена | 1–10 кол | сумма | 11–20 кол | сумма | 21–конец кол | сумма | Итого кол | Итого сумма [+ подарки]
  function monthSheet(wb, y, m, only) {
    const ws = wb.addWorksheet(MONTHS[m - 1], { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }], properties: { tabColor: { argb: "FF3A3A3C" } } });
    const D = monthData(y, m); const P = only ? [only] : [1, 2, 3];
    const hdr = ["Название товара", "Цена"]; const fills = [null, null];
    for (const p of P) { const nm = p === 3 ? "21–конец" : pName(y, m, p); hdr.push(nm + " количество", nm + " сумма"); fills.push(FILL["p" + p], FILL["p" + p]); }
    if (!only) { hdr.push("Итого количество", "Итого сумма"); fills.push(FILL.tot, FILL.tot); }
    const giftStart = hdr.length;
    if (D.gifts) { for (const p of P) { hdr.push("Подарки " + (p === 3 ? "21–конец" : pName(y, m, p))); fills.push(FILL.gift); } if (!only) { hdr.push("Итого подарков"); fills.push(FILL.gift); } }
    title(ws, `Alfajr · ${only ? (only === 3 ? "21–" + INV.lastDay(y, m) : pName(y, m, only)) + " " + MONTHS_GEN[m - 1] : MONTHS[m - 1]} ${y}`,
      `Отчётов: ${D.reps.filter(Boolean).length} из 3 · ${D.gifts ? "продажи без подарков; подарки отдельными столбцами" : "количество по отчётам (продажи и подарки не разделены)"} · выгружено ${fd(new Date())}`, hdr.length);
    headRow(ws, 4, hdr, fills);
    ws.getColumn(1).width = 24; ws.getColumn(2).width = 10; for (let k = 3; k <= hdr.length; k++) ws.getColumn(k).width = 14;
    let r = 5;
    for (const row of D.rows) {
      const R = ws.getRow(r); R.getCell(1).value = row.name; R.getCell(2).value = row.price; R.getCell(2).numFmt = MF;
      let c = 3; const qCols = [], aCols = [];
      for (const p of P) {
        const v = row.per[p - 1]; const cq = R.getCell(c), ca = R.getCell(c + 1);
        cq.value = v ? v.q : null; ca.value = v ? v.a : null; cq.numFmt = QF; ca.numFmt = MF; fill(cq, FILL["p" + p]); fill(ca, FILL["p" + p]);
        qCols.push(col(c - 1)); aCols.push(col(c)); c += 2;
      }
      if (!only) {
        const tq = R.getCell(c), ta = R.getCell(c + 1);
        tq.value = { formula: qCols.map((x) => `${x}${r}`).join("+"), result: P.reduce((a, p) => a + (row.per[p - 1]?.q || 0), 0) };
        ta.value = { formula: aCols.map((x) => `${x}${r}`).join("+"), result: P.reduce((a, p) => a + (row.per[p - 1]?.a || 0), 0) };
        tq.numFmt = QF; ta.numFmt = MF; tq.font = ta.font = { bold: true }; fill(tq, FILL.tot); fill(ta, FILL.tot); c += 2;
      }
      if (D.gifts) {
        const gCols = [];
        for (const p of P) { const g = R.getCell(c); g.value = row.per[p - 1] ? row.per[p - 1].g : null; g.numFmt = QF; fill(g, FILL.gift); gCols.push(col(c - 1)); c++; }
        if (!only) { const g = R.getCell(c); g.value = { formula: gCols.map((x) => `${x}${r}`).join("+"), result: P.reduce((a, p) => a + (row.per[p - 1]?.g || 0), 0) }; g.numFmt = QF; g.font = { bold: true }; fill(g, FILL.gift); }
      }
      for (let k = 1; k <= hdr.length; k++) R.getCell(k).border = border;
      r++;
    }
    // итоговая строка
    const T = ws.getRow(r); T.getCell(1).value = "ИТОГО"; T.getCell(1).font = { bold: true };
    for (let k = 3; k <= hdr.length; k++) {
      const L = col(k - 1); const cell = T.getCell(k);
      cell.value = D.rows.length ? { formula: `SUM(${L}5:${L}${r - 1})` } : 0; cell.numFmt = /сумма/.test(hdr[k - 1]) ? MF : QF; cell.font = { bold: true };
    }
    for (let k = 1; k <= hdr.length; k++) { const cell = T.getCell(k); fill(cell, FILL.tot); cell.border = { ...border, top: { style: "medium", color: { argb: "FF1D1D1F" } } }; }
    if (!D.rows.length) { ws.getCell(r + 2, 1).value = "Нет подтверждённых отчётов за этот месяц"; ws.getCell(r + 2, 1).font = { italic: true, color: { argb: "FF86868B" } }; }
    return { ws, totalsRow: r, hdr, D };
  }

  function summarySheet(ws, y, monthInfo) {
    title(ws, `Alfajr · Годовая аналитика ${y}`, `Сформировано ${fd(new Date())} · по подтверждённым десятидневным отчётам`, 6);
    headRow(ws, 4, ["Месяц", "Отчётов (из 3)", "Количество", "Сумма продаж", "Подарки", "Сверка Alfajr"]);
    [16, 15, 14, 16, 12, 22].forEach((w, k) => ws.getColumn(k + 1).width = w);
    monthInfo.forEach((mi, k) => {
      const R = ws.getRow(5 + k); const sh = `'${MONTHS[k]}'`;
      const qCol = mi.qCol, aCol = mi.aCol, gCol = mi.gCol;
      R.getCell(1).value = MONTHS[k]; R.getCell(2).value = mi.count;
      R.getCell(3).value = { formula: `${sh}!${qCol}${mi.totalsRow}` }; R.getCell(3).numFmt = QF;
      R.getCell(4).value = { formula: `${sh}!${aCol}${mi.totalsRow}` }; R.getCell(4).numFmt = MF;
      R.getCell(5).value = gCol ? { formula: `${sh}!${gCol}${mi.totalsRow}` } : "—"; R.getCell(5).numFmt = QF;
      const rc = S().recons.find((x) => x.year === y && x.month === k + 1);
      const st = R.getCell(6); st.value = rc ? (rc.status === "match" ? "Совпадает" : rc.status === "mismatch" ? `Расхождений: ${rc.mismatched}` : "Неполная") : "—";
      if (rc) fill(st, rc.status === "match" ? FILL.ok : rc.status === "mismatch" ? FILL.bad : FILL.p3);
      for (let c = 1; c <= 6; c++) R.getCell(c).border = border;
    });
    const T = ws.getRow(17); T.getCell(1).value = "ИТОГО ЗА ГОД";
    T.getCell(2).value = { formula: "SUM(B5:B16)" }; T.getCell(3).value = { formula: "SUM(C5:C16)" }; T.getCell(4).value = { formula: "SUM(D5:D16)" }; T.getCell(5).value = { formula: "SUM(E5:E16)" };
    T.getCell(3).numFmt = QF; T.getCell(4).numFmt = MF; T.getCell(5).numFmt = QF;
    for (let c = 1; c <= 6; c++) { const cell = T.getCell(c); cell.font = { bold: true }; fill(cell, FILL.tot); cell.border = { ...border, top: { style: "medium", color: { argb: "FF1D1D1F" } } }; }
    // по товарам за год
    const A = INV.aggregate(S().current.filter((r) => r.year === y));
    ws.getCell(20, 1).value = "По товарам за год"; ws.getCell(20, 1).font = { bold: true, size: 13 };
    headRow(ws, 21, ["Товар", "Продано", "Подарено", "Всего", "Сумма"]);
    A.rows.forEach((r, k) => { const R = ws.getRow(22 + k); [r.name, A.splitAll ? r.sold : null, A.splitAll ? r.gift : null, r.total, r.amount].forEach((v, c) => { const cell = R.getCell(c + 1); cell.value = v; cell.border = border; if (c) cell.numFmt = c === 4 ? MF : QF; }); });
  }

  function stockSheet(wb) {
    const s = S(); const ws = wb.addWorksheet("Остатки", { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }], properties: { tabColor: { argb: "FF0066CC" } } });
    const stock = INV.stock(); const lc = INV.lastCounts(); const locs = s.locs;
    const hdr = ["Товар", ...locs.map((l) => `${l.name} (факт)`), "Факт всего", "Начальный", "Расход по отчётам", "Расчётный остаток", "Разница факт − расчёт"];
    title(ws, "Alfajr · Остатки", `Факт — последние введённые пересчёты по местам; расчёт — начальный остаток минус расход по отчётам (на ${fd(today())})`, hdr.length);
    headRow(ws, 4, hdr); ws.getColumn(1).width = 24; for (let k = 2; k <= hdr.length; k++) ws.getColumn(k).width = 14;
    const prods = s.prods.filter((p) => !p.archived); let r = 5;
    for (const p of prods) {
      const R = ws.getRow(r); R.getCell(1).value = p.name;
      locs.forEach((l, k) => { const c = lc.get(l.id); const v = c.rows.find((x) => x.product_id === p.id); const cell = R.getCell(2 + k); cell.value = c.date ? (v ? Number(v.qty) : 0) : null; cell.numFmt = QF; });
      const L1 = col(1), L2 = col(locs.length); const fc = R.getCell(2 + locs.length); fc.value = { formula: `SUM(${L1}${r}:${L2}${r})` }; fc.numFmt = QF; fc.font = { bold: true };
      const x = stock.get(p.id); const b = 3 + locs.length;
      R.getCell(b).value = x.openDate ? x.opening : null; R.getCell(b + 1).value = x.openDate ? x.used : null;
      R.getCell(b + 2).value = x.openDate ? { formula: `${col(b - 1)}${r}-${col(b)}${r}` } : null; R.getCell(b + 2).font = { bold: true };
      R.getCell(b + 3).value = x.openDate ? { formula: `${col(1 + locs.length)}${r}-${col(b + 1)}${r}` } : null;
      for (let k = b; k <= b + 3; k++) R.getCell(k).numFmt = QF;
      for (let k = 1; k <= hdr.length; k++) R.getCell(k).border = border;
      r++;
    }
    const T = ws.getRow(r); T.getCell(1).value = "ИТОГО";
    for (let k = 2; k <= hdr.length; k++) { T.getCell(k).value = { formula: `SUM(${col(k - 1)}5:${col(k - 1)}${r - 1})` }; T.getCell(k).numFmt = QF; }
    for (let k = 1; k <= hdr.length; k++) { const c = T.getCell(k); c.font = { bold: true }; fill(c, FILL.tot); c.border = { ...border, top: { style: "medium", color: { argb: "FF1D1D1F" } } }; }
    ws.getCell(r + 2, 1).value = "Даты пересчётов: " + [...lc.values()].map((c) => `${c.loc.name} — ${c.date ? fd(c.date) : "нет"}`).join("; ");
    ws.getCell(r + 2, 1).font = { size: 10, color: { argb: "FF86868B" } };
  }

  async function reconSheet(wb, y) {
    const s = S(); const ws = wb.addWorksheet("Сверка Alfajr", { views: [{ state: "frozen", ySplit: 4 }], properties: { tabColor: { argb: "FFD70015" } } });
    const recs = (y ? s.recons.filter((r) => r.year === y) : s.recons);
    const latest = new Map(); for (const r of recs) { const k = r.year * 100 + r.month; if (!latest.has(k)) latest.set(k, r); }
    const hdr = ["Месяц", "Товар", "Telegram кол-во", "Alfajr кол-во", "Разница", "Telegram сумма", "Alfajr сумма", "Разница суммы", "Подарки Alfajr", "Статус"];
    title(ws, "Alfajr · Сверка Telegram и Alfajr", "Разница = Telegram − Alfajr. Подарки Alfajr в сравнение не входят. Последняя сверка каждого месяца.", hdr.length);
    headRow(ws, 4, hdr); [14, 26, 14, 14, 12, 14, 14, 14, 13, 14].forEach((w, k) => ws.getColumn(k + 1).width = w);
    let r = 5;
    const ids = [...latest.values()].sort((a, b) => a.year - b.year || a.month - b.month);
    const items = ids.length ? await INV.q(INV.db.from("inv_reconciliation_items").select("*").in("recon_id", ids.map((x) => x.id))) : [];
    for (const rc of ids) {
      for (const i of items.filter((x) => x.recon_id === rc.id).sort((a, b) => a.product_name.localeCompare(b.product_name))) {
        const R = ws.getRow(r);
        const v = [`${MONTHS[rc.month - 1]} ${rc.year}`, i.product_name, Number(i.tg_qty), Number(i.alf_qty), { formula: `C${r}-D${r}` }, Number(i.tg_amount), Number(i.alf_amount), { formula: `F${r}-G${r}` }, Number(i.alf_gift_qty), i.is_match ? "Совпадает" : "Расхождение"];
        v.forEach((x, k) => { const c = R.getCell(k + 1); c.value = x; c.border = border; if ([2, 3, 4, 8].includes(k)) c.numFmt = QF; if ([5, 6, 7].includes(k)) c.numFmt = MF; fill(c, i.is_match ? FILL.ok : FILL.bad); });
        r++;
      }
      if (rc.note) { ws.getCell(r, 2).value = rc.note; ws.getCell(r, 2).font = { italic: true, size: 10, color: { argb: "FF86868B" } }; r++; }
      r++;
    }
    if (!ids.length) ws.getCell(5, 1).value = "Сверок ещё не было";
  }

  X.year = async (y) => {
    const wb = book(); const info = [];
    const ys = wb.addWorksheet("Годовая аналитика", { views: [{ state: "frozen", ySplit: 4 }], properties: { tabColor: { argb: "FF248A3D" } } });
    for (let m = 1; m <= 12; m++) {
      const { totalsRow, hdr, D } = monthSheet(wb, y, m);
      info.push({ totalsRow, count: D.reps.filter(Boolean).length, qCol: col(hdr.indexOf("Итого количество")), aCol: col(hdr.indexOf("Итого сумма")), gCol: hdr.indexOf("Итого подарков") >= 0 ? col(hdr.indexOf("Итого подарков")) : null });
    }
    summarySheet(ys, y, info);
    stockSheet(wb); await reconSheet(wb, y);
    await save(wb, `Alfajr_учёт_${y}.xlsx`);
  };
  X.month = async (y, m) => { const wb = book(); monthSheet(wb, y, m); await save(wb, `Alfajr_${MONTHS[m - 1]}_${y}.xlsx`); };
  X.period = async (y, m, p) => { const wb = book(); monthSheet(wb, y, m, p); await save(wb, `Alfajr_${p === 1 ? "1-10" : p === 2 ? "11-20" : "21-" + INV.lastDay(y, m)}_${MONTHS[m - 1]}_${y}.xlsx`); };
  X.stockOnly = async () => { const wb = book(); stockSheet(wb); await save(wb, `Alfajr_остатки_${today()}.xlsx`); };
  X.reconOnly = async () => { const wb = book(); await reconSheet(wb, null); await save(wb, `Alfajr_сверка_${today()}.xlsx`); };
})();

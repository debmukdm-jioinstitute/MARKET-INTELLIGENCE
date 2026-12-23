// Company and macro data from getmarketintelligence.in, shaped into data sheets and links for the model. Only the search text and share symbol are sent.

const UNIT = "Rupees crore unless stated";

// Text from the feed must never be read by Excel as a formula.
const text = (s) => (/^[=+\-@]/.test(String(s)) ? `'${s}` : String(s ?? ""));
const num = (v) => (typeof v === "number" && isFinite(v) ? v : "");
const head = (...cells) => ({ cells, style: "header" });
const note = (s) => ({ cells: [s], style: "text" });
const line = (cells, style, format) => ({ cells, style, format });

export const cleanSymbol = (raw) => {
  const s = String(raw).trim().toUpperCase();
  return /^[A-Z0-9&.\-]{1,20}$/.test(s) ? s : null;
};

// XMLHttpRequest rather than fetch, so that Internet Explorer 11 based Excel works too.
const getJson = (url) => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open("GET", url);
  xhr.timeout = 90000;
  xhr.onload = () => {
    let body = null;
    try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
    if (xhr.status === 200 && body) resolve(body);
    else reject(new Error(body?.error || `Market Intelligence data is unavailable (${xhr.status}).`));
  };
  xhr.onerror = xhr.ontimeout = () => reject(new Error("Could not reach Market Intelligence. Check your connection."));
  xhr.send();
});

export const searchCompanies = (query) => getJson(`/api/search/unified?q=${encodeURIComponent(query)}`)
  .then((body) => (body.symbols ?? []).filter((s) => s.market === "IN"));

export const fetchMarket = (symbol) => Promise.all([
  getJson(`/api/feeds/quotes/${encodeURIComponent(symbol)}`).catch(() => null),
  getJson("/api/macro/india").catch(() => null),
]).then(([quote, macro]) => ({ quote, macro }));

export const fetchCompany = (symbol) => Promise.all([
  getJson(`/api/research/financials?symbol=${encodeURIComponent(symbol)}&history=long`),
  fetchMarket(symbol),
]).then(([fin, market]) => ({ fin, ...market }));

const metrics = (macro) => Object.keys(macro?.sections ?? {}).reduce((all, k) => all.concat(macro.sections[k].metrics), []);
const lastPrice = (quote) => quote?.points?.[quote.points.length - 1];

export function marketSheet(symbol, quote, macro) {
  const p = lastPrice(quote);
  const rows = [
    head("Market Intelligence: price and macro data", "Value", "Unit", "As of"),
    line([`${symbol} share price (rupees)`, num(p?.value), "rupees", p?.date ?? "Not available"]),
    line(["Ten year government bond yield", num(metrics(macro).find((m) => m.id === "gsec10y_live")?.value), "%", macro?.fetchedAt?.slice(0, 10) ?? ""]),
    { cells: ["India and global indicators"], style: "section" },
  ];
  for (const m of metrics(macro)) {
    if (m.value == null) continue;
    rows.push(line([text(m.label), num(m.value), text(m.unit), text(String(m.source?.asOf ?? "").slice(0, 10))]));
  }
  return { name: "MI Market and Macro", rows };
}

function statementSheet(name, title, columns, groups) {
  const rows = [head(title, ...columns.map((c) => text(c.label))), note(UNIT)];
  for (const [section, list] of groups) {
    rows.push({ cells: [section], style: "section" });
    for (const r of list) rows.push(line([text(r.label), ...columns.map((c) => num(r.values[c.key]))], r.kind === "total" ? "total" : undefined));
  }
  return { name, rows };
}

export function companySheets(fin, quote, macro) {
  const title = (t) => `${text(fin.companyName)}: ${t}`;
  const groups = (period) => [["Profit and loss", fin.pl[period]], ["Balance sheet", fin.bs[period]], ["Cash flow", fin.cf[period]]];
  const sheets = [
    statementSheet("MI Profit and Loss", title("profit and loss"), fin.annuals, [groups("annuals")[0]]),
    statementSheet("MI Balance Sheet", title("balance sheet"), fin.annuals, [groups("annuals")[1]]),
    statementSheet("MI Cash Flow", title("cash flow"), fin.annuals, [groups("annuals")[2]]),
    statementSheet("MI Quarterly Results", title("quarterly results"), fin.quarters, groups("quarters")),
  ];
  const ratios = fin.ratios?.annuals ?? [];
  const RATIOS = [["opmPct", "Operating margin (%)"], ["npmPct", "Net profit margin (%)"], ["roePct", "Return on equity (%)"], ["rocePct", "Return on capital employed (%)"], ["debtToEquity", "Debt to equity"], ["currentRatio", "Current ratio"], ["interestCoverage", "Interest cover"], ["cfoToNetProfit", "Operating cash flow to net profit"]];
  sheets.push({ name: "MI Ratios", rows: [head(title("ratios"), ...ratios.map((r) => text(r.periodLabel))), ...RATIOS.map(([k, label]) => line([label, ...ratios.map((r) => num(r[k]))]))] });
  sheets.push(marketSheet(fin.symbol, quote, macro));
  // Sheets with no columns of figures (an export has no quarters or ratios here) are left out.
  return sheets.filter((s) => s.rows[0].cells.length > 1);
}

const excelDate = (v) => (typeof v === "number" ? new Date(Math.round((v - 25569) * 86400000)) : new Date(v));

/** Reads the "Data Sheet" tab of a file the user exported from Screener into the same shape as the Market Intelligence feed. */
export function screenerCompany(values) {
  const labels = values.map((r) => String(r[0]).trim().toLowerCase());
  const find = (label, from = 0) => labels.indexOf(label.toLowerCase(), from);
  const cell = (label) => values[find(label)]?.[1];
  const section = (title) => {
    const at = labels.findIndex((l) => l.startsWith(title));
    const dates = at < 0 ? -1 : find("Report Date", at);
    if (dates < 0) throw new Error("This does not look like a Screener export. The Data Sheet tab is incomplete.");
    const columns = values[dates].slice(1).map((v, i) => ({ v, i: i + 1 })).filter((c) => c.v !== "" && !isNaN(excelDate(c.v)));
    const years = columns.map((c) => {
      const date = excelDate(c.v);
      const fy = date.getUTCFullYear() + (date.getUTCMonth() > 2 ? 1 : 0);
      return { key: `FY${fy}`, label: `FY${fy}`, i: c.i };
    });
    const get = (label, year) => {
      const at2 = find(label, dates);
      const i = years.find((y) => y.key === year.key)?.i;
      return at2 < 0 || i === undefined ? 0 : Number(values[at2][i]) || 0;
    };
    return { years, get };
  };
  const pl = section("profit & loss");
  const bs = section("balance sheet");
  const cf = section("cash flow");
  if (!pl.years.length) throw new Error("No yearly figures found in the Data Sheet tab.");
  const annuals = pl.years.map(({ key, label }) => ({ key, label }));
  const row = (tag, label, fn) => ({ tag, label, kind: "item", values: Object.fromEntries(annuals.map((y) => [y.key, fn(y)])) });
  const P = (l) => (y) => pl.get(l, y);
  const B = (l) => (y) => bs.get(l, y);
  const materials = (y) => pl.get("Raw Material Cost", y) - pl.get("Change in Inventory", y);
  const expenses = (y) => materials(y) + ["Power and Fuel", "Other Mfr. Exp", "Employee Cost", "Selling and admin", "Other Expenses", "Depreciation", "Interest"].reduce((sum, l) => sum + pl.get(l, y), 0);
  const netBlock = (y) => bs.get("Net Block", y) + bs.get("Capital Work in Progress", y);
  // The export has no capital expenditure line, so it is the change in fixed assets plus depreciation.
  const capex = (y) => {
    const i = annuals.findIndex((a) => a.key === y.key);
    return i ? Math.max(0, netBlock(y) - netBlock(annuals[i - 1]) + pl.get("Depreciation", y)) : 0;
  };
  const face = Number(cell("Face Value")) || 0;
  const price = Number(cell("Current Price")) || 0;
  const name = String(cell("COMPANY NAME") || "Company");
  return {
    quote: price ? { points: [{ date: "Screener export", value: price }] } : null,
    fin: {
      symbol: cleanSymbol(name.split(" ")[0]) || "COMPANY", companyName: name, layout: "general", annuals, quarters: [],
      pl: { annuals: [
        row("RevenueFromOperations", "Sales", P("Sales")), row("CostOfMaterialsConsumed", "Material cost", materials), row("Expenses", "Total expenses", expenses),
        row("OtherIncome", "Other income", P("Other Income")), row("DepreciationDepletionAndAmortisationExpense", "Depreciation", P("Depreciation")), row("FinanceCosts", "Interest", P("Interest")),
        row("ProfitBeforeTax", "Profit before tax", P("Profit before tax")), row("TaxExpense", "Tax", P("Tax")), row("ProfitLossForPeriod", "Net profit", P("Net profit")),
        row("PaidUpValueOfEquityShareCapital", "Equity share capital", B("Equity Share Capital")), row("FaceValueOfEquityShareCapital", "Face value (rupees)", () => face),
      ], quarters: [] },
      bs: { annuals: [
        row("EquityShareCapital", "Equity share capital", B("Equity Share Capital")), row("Equity", "Total equity", (y) => bs.get("Equity Share Capital", y) + bs.get("Reserves", y)),
        row("BorrowingsNoncurrent", "Borrowings", B("Borrowings")), row("Assets", "Total assets", B("Total")), row("PropertyPlantAndEquipment", "Net block and work in progress", netBlock),
        row("Inventories", "Inventory", B("Inventory")), row("TradeReceivablesCurrent", "Receivables", B("Receivables")), row("CashAndCashEquivalents", "Cash and bank", B("Cash & Bank")),
      ], quarters: [] },
      cf: { annuals: [
        row("CashFlowsFromUsedInOperatingActivities", "Cash from operating activity", (y) => cf.get("Cash from Operating Activity", y)),
        row("CashFlowsFromUsedInInvestingActivities", "Cash from investing activity", (y) => cf.get("Cash from Investing Activity", y)),
        row("CashFlowsFromUsedInFinancingActivities", "Cash from financing activity", (y) => cf.get("Cash from Financing Activity", y)),
        row("PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "Capital expenditure (derived)", capex),
        row("DividendsPaidClassifiedAsFinancingActivities", "Dividends", P("Dividend Amount")),
      ], quarters: [] },
    },
  };
}

// Value of a statement tag for one year; missing tags count as zero.
const reader = (fin) => (statement, tag, column) => fin[statement].annuals.find((r) => r.tag === tag)?.values[column?.key] ?? 0;
const round = (v) => (isFinite(v) ? Math.round(v * 10000) / 10000 : 0);
const div = (a, b) => (b ? round(a / b) : 0);

const HISTORY = [
  ["h_units", "Revenue index used as units sold"], ["h_rev", "Revenue"], ["h_cogs", "Cost of goods sold"], ["h_opex", "Operating expenses"], ["h_dep", "Depreciation and amortisation"], ["h_int", "Interest expense"], ["h_tax", "Tax expense"],
  ["h_cash", "Cash and current investments"], ["h_rec", "Accounts receivable"], ["h_inv", "Inventory"], ["h_ppe", "Property plant and equipment"], ["h_oa", "Other assets"],
  ["h_pay", "Accounts payable"], ["h_debt", "Debt"], ["h_ol", "Other liabilities"], ["h_cap", "Share capital"], ["h_re", "Retained earnings and other equity"],
];

function yearFigures(get, y) {
  const pl = (tag) => get("pl", tag, y);
  const bs = (tag) => get("bs", tag, y);
  const rev = pl("RevenueFromOperations");
  const cogs = pl("CostOfMaterialsConsumed") + pl("PurchasesOfStockInTrade") + pl("ChangesInInventoriesOfFinishedGoodsWorkInProgressAndStockInTrade");
  const dep = pl("DepreciationDepletionAndAmortisationExpense");
  const int = pl("FinanceCosts");
  const cash = bs("CashAndCashEquivalents") + bs("BankBalanceOtherThanCashAndCashEquivalents") + bs("CurrentInvestments");
  const rec = bs("TradeReceivablesCurrent");
  const inv = bs("Inventories");
  const ppe = bs("PropertyPlantAndEquipment") + bs("CapitalWorkInProgress");
  const pay = bs("TradePayablesCurrent");
  const debt = bs("BorrowingsNoncurrent") + bs("BorrowingsCurrent");
  const cap = bs("EquityShareCapital");
  const f = {
    h_units: rev, h_rev: rev, h_cogs: cogs, h_opex: pl("Expenses") - cogs - dep - int, h_dep: dep, h_int: int, h_tax: pl("TaxExpense"),
    h_cash: cash, h_rec: rec, h_inv: inv, h_ppe: ppe, h_oa: bs("Assets") - cash - rec - inv - ppe,
    h_pay: pay, h_debt: debt, h_ol: bs("Assets") - bs("Equity") - pay - debt, h_cap: cap, h_re: bs("Equity") - cap,
  };
  for (const k in f) f[k] = round(f[k]);
  return f;
}

/** Fills the model from the statements. Returns { kind, links, shift, blank, sheets } for buildTemplates. */
export function companyModel(fin, quote, macro, feedName) {
  const get = reader(fin);
  const years = fin.annuals.slice(-3);
  if (!years.length) throw new Error(`No annual statements found for ${fin.symbol}.`);
  const last = years[years.length - 1];
  const price = lastPrice(quote)?.value;
  const rf = metrics(macro).find((m) => m.id === "gsec10y_live")?.value;
  const links = {};
  const feedTitle = `Market Intelligence: figures that feed the model for ${cleanSymbol(fin.symbol)}`;
  const feed = [head(feedTitle, "Value"), note(UNIT)];
  const ref = (column, row) => `='${feedName}'!$${column}$${row}`;
  const single = (key, label, value, format = "number") => {
    if (value === undefined || value === "") return;
    feed.push(line([label, round(value)], undefined, format));
    links[key] = ref("B", feed.length);
  };

  if (fin.layout === "bank") {
    const bs = (tag) => get("bs", tag, last);
    const pl = (tag) => get("pl", tag, last);
    const loans = bs("Advances");
    const invest = bs("Investments");
    const funds = bs("Deposits") + bs("Borrowings");
    single("loans", "Gross loans", loans);
    single("invest", "Investments", invest);
    single("otherA", "Other assets", bs("Assets") - loans - invest);
    single("deposits", "Deposits", bs("Deposits"));
    single("borrow", "Borrowings", bs("Borrowings"));
    single("equity", "Shareholders equity", bs("Capital") + bs("ReservesAndSurplus"));
    single("otherL", "Other liabilities", bs("Assets") - funds - bs("Capital") - bs("ReservesAndSurplus"));
    single("yLoan", "Yield on loans", div(pl("InterestOrDiscountOnAdvancesOrBills"), loans), "percent");
    single("yInv", "Yield on investments", div(pl("RevenueOnInvestments"), invest), "percent");
    single("cDep", "Cost of deposits", div(pl("InterestExpended"), funds), "percent");
    single("cBor", "Cost of borrowings", div(pl("InterestExpended"), funds), "percent");
    single("fee", "Fee income", pl("OtherIncome"));
    single("bOpex", "Operating expenses", pl("OperatingExpenses"));
    single("credit", "Credit cost as share of loans", div(pl("ProvisionsOtherThanTaxAndContingencies"), loans), "percent");
    single("bTax", "Tax rate", div(pl("TaxExpense"), pl("ProfitLossFromOrdinaryActivitiesBeforeTax")), "percent");
    feed.push(note("Bad loans, risk weighted assets and capital are not in the statements. Type them on the Bank sheet."));
    return { kind: "bank", links, shift: 0, blank: [], sheets: [{ name: feedName, rows: feed }] };
  }

  const figures = years.map((y) => yearFigures(get, y));
  const blank = [0, 1, 2].slice(0, 3 - years.length);
  feed[0] = head(feedTitle, ...blank.map(() => "Not reported"), ...years.map((y) => text(y.label)));
  for (const [key, label] of HISTORY) {
    feed.push(line([label, ...blank.map(() => ""), ...figures.map((f) => f[key])]));
    links[key] = [0, 1, 2].map((c) => (c < blank.length ? "" : ref(["B", "C", "D"][c], feed.length)));
  }
  feed.push(note("Companies do not report units, so units equals revenue and the price for each unit is 1."));
  feed.push(note("Other income and exceptional items are left out, so model profit differs from reported profit."));
  feed.push({ cells: ["Starting assumptions from the latest year"], style: "section" });
  // With a long history the starting assumptions are averages; otherwise they are the latest year.
  const every = fin.annuals.map((y) => yearFigures(get, y));
  const full = fin.annuals.filter((y) => get("bs", "Assets", y) || fin.layout === "bank");
  const rows = full.length ? full : fin.annuals;
  const all = rows.map((y) => yearFigures(get, y));
  const average = (fn) => {
    const picked = all.length > 3 ? all.map((_, i) => i).slice(1) : [all.length - 1];
    return round(picked.reduce((sum, i) => sum + fn(all[i], all[i - 1] ?? all[i], rows[i]), 0) / picked.length);
  };
  const now = all[all.length - 1];
  const opening = all[all.length - 2] ?? now;
  const first = every.findIndex((f) => f.h_rev > 0);
  const span = every.length - 1 - first;
  const growth = first < 0 || span < 1 ? 0 : (every[every.length - 1].h_rev / every[first].h_rev) ** (1 / span) - 1;
  const pbt = (f) => f.h_rev - f.h_cogs - f.h_opex - f.h_dep - f.h_int;
  single("volg", "Sales volume growth", growth, "percent");
  single("priceg", "Selling price growth", 0, "percent");
  single("cogsPct", "Cost of goods sold as share of revenue", average((f) => div(f.h_cogs, f.h_rev)), "percent");
  single("opexPct", "Operating expenses as share of revenue", average((f) => div(f.h_opex, f.h_rev)), "percent");
  single("taxRate", "Tax rate", Math.max(0, average((f) => div(f.h_tax, pbt(f)))), "percent");
  single("recDays", "Receivable days", average((f) => div(f.h_rec * 365, f.h_rev)));
  single("invDays", "Inventory days", average((f) => div(f.h_inv * 365, f.h_cogs)));
  single("payDays", "Payable days", average((f) => div(f.h_pay * 365, f.h_cogs)));
  single("capexPct", "Capital expenditure as share of revenue", average((f, _, y) => div(Math.abs(get("cf", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", y)), f.h_rev)), "percent");
  single("depPct", "Depreciation rate", average((f, p) => div(f.h_dep, p.h_ppe)), "percent");
  single("intRate", "Interest rate on debt", average((f, p) => div(f.h_int, p.h_debt)), "percent");
  single("repay", "Debt repayment amount", 0);
  single("payout", "Dividend payout ratio", Math.max(0, average((_, __, y) => div(Math.abs(get("cf", "DividendsPaidClassifiedAsFinancingActivities", y)), get("pl", "ProfitLossForPeriod", y)))), "percent");
  single("rf", "Risk free rate", rf === undefined ? undefined : rf / 100, "percent");
  single("kd", "Pre tax cost of debt", div(now.h_int, opening.h_debt) || undefined, "percent");
  // Paid up capital in crore divided by face value in rupees gives shares in crore.
  const shares = div(get("pl", "PaidUpValueOfEquityShareCapital", last), get("pl", "FaceValueOfEquityShareCapital", last));
  single("shares", "Shares outstanding (crore)", shares || undefined);
  single("price", "Current share price (rupees)", price);
  single("mve", "Market value of equity", shares && price ? shares * price : undefined);

  const shift = Number(String(last.key).replace(/\D/g, "").slice(0, 4)) - 2026;
  return { kind: "dcf", links, shift, blank, sheets: [{ name: feedName, rows: feed }] };
}

// Ready-made linked sheets. Returns { name, rows: [{ cells: [...], style }] }; cells are en-US formulas or values.
const YEARS = 5;
const FIRST_YEAR = 2026;
const COLS = ["B", "C", "D", "E", "F", "G"]; // B = last actual, C..G = forecast
const header = (title) => ({ cells: [title, `FY${FIRST_YEAR}A`, ...Array.from({ length: YEARS }, (_, i) => `FY${FIRST_YEAR + i + 1}F`)], style: "header" });
const section = (title) => ({ cells: [title], style: "section" });

/** 3-statement model. `spec` rows: [key, label, actual, forecast, format]; {key} = same column, {p:key} = previous column. */
function threeStatements(name) {
  const assume = (key, label, v, format = "percent") => [key, label, "", v, format, "input"];
  const spec = [
    "Assumptions",
    assume("g", "Revenue growth", 0.1),
    assume("cogsPct", "Cost of goods sold as share of revenue", 0.6),
    assume("opexPct", "Operating expenses as share of revenue", 0.2),
    assume("depPct", "Depreciation rate on opening property plant and equipment", 0.1),
    assume("capexPct", "Capital expenditure as share of revenue", 0.06),
    assume("intRate", "Interest rate on opening debt", 0.09),
    assume("taxRate", "Tax rate", 0.25),
    assume("recDays", "Receivable days", 45, "number"),
    assume("invDays", "Inventory days", 60, "number"),
    assume("payDays", "Payable days", 40, "number"),
    assume("repay", "Debt repayment amount", 20, "number"),
    assume("payout", "Dividend payout ratio", 0.2),
    "Income statement",
    ["rev", "Revenue", 1000, "={p:rev}*(1+{g})"],
    ["cogs", "Cost of goods sold", 600, "={rev}*{cogsPct}"],
    ["gp", "Gross profit", "={rev}-{cogs}", "={rev}-{cogs}"],
    ["opex", "Operating expenses", 200, "={rev}*{opexPct}"],
    ["dep", "Depreciation and amortisation", 40, "={p:ppe}*{depPct}"],
    ["ebit", "Earnings before interest and tax", "={gp}-{opex}-{dep}", "={gp}-{opex}-{dep}"],
    ["int", "Interest expense", 27, "={p:debt}*{intRate}"],
    ["pbt", "Profit before tax", "={ebit}-{int}", "={ebit}-{int}"],
    ["tax", "Tax expense", 33.25, "=MAX({pbt},0)*{taxRate}"],
    ["ni", "Net income", "={pbt}-{tax}", "={pbt}-{tax}"],
    "Balance sheet",
    ["cash", "Cash", 100, "={close}"],
    ["rec", "Accounts receivable", 123, "={rev}*{recDays}/365"],
    ["inv", "Inventory", 99, "={cogs}*{invDays}/365"],
    ["ppe", "Property plant and equipment", 400, "={p:ppe}+{capex2}-{dep}"],
    ["ta", "Total assets", "={cash}+{rec}+{inv}+{ppe}", "={cash}+{rec}+{inv}+{ppe}"],
    ["pay", "Accounts payable", 66, "={cogs}*{payDays}/365"],
    ["debt", "Debt", 300, "={p:debt}-{repaid}"],
    ["cap", "Share capital", 200, "={p:cap}"],
    ["re", "Retained earnings", 156, "={p:re}+{ni}-{div}"],
    ["tle", "Total liabilities and equity", "={pay}+{debt}+{cap}+{re}", "={pay}+{debt}+{cap}+{re}"],
    ["chk", "Balance check", "=ROUND({ta}-{tle},4)", "=ROUND({ta}-{tle},4)"],
    "Cash flow statement",
    ["cfni", "Net income for cash flow", "", "={ni}"],
    ["cfdep", "Add back depreciation", "", "={dep}"],
    ["cfwc", "Change in working capital", "", "=({p:rec}-{rec})+({p:inv}-{inv})+({pay}-{p:pay})"],
    ["cfo", "Cash flow from operations", "", "={cfni}+{cfdep}+{cfwc}"],
    ["capex2", "Capital expenditure", "", "={rev}*{capexPct}"],
    ["cfi", "Cash flow from investing", "", "=-{capex2}"],
    ["repaid", "Debt repaid", "", "=MIN({repay},{p:debt})"],
    ["div", "Dividends paid", "", "=MAX({ni},0)*{payout}"],
    ["cff", "Cash flow from financing", "", "=-{repaid}-{div}"],
    ["open", "Opening cash", "", "={p:cash}"],
    ["close", "Closing cash", "", "={open}+{cfo}+{cfi}+{cff}"],
  ];
  const rowOf = {};
  spec.forEach((s, i) => { if (Array.isArray(s)) rowOf[s[0]] = i + 2; });
  const fill = (f, c) => (typeof f !== "string" ? f : f.replace(/\{(p:)?(\w+)\}/g, (_, prev, key) => (prev ? COLS[c - 1] : COLS[c]) + rowOf[key]));
  const rows = [header("Three statement model"), ...spec.map((s) => {
    if (!Array.isArray(s)) return section(s);
    const [, label, actual, forecast, format = "number", style] = s;
    return { cells: [label, fill(actual, 0), ...Array.from({ length: YEARS }, (_, i) => fill(forecast, i + 1))], format, style };
  })];
  return { name, rows, rowOf };
}

function wacc(name) {
  const inp = (label, v, format = "percent") => ({ cells: [label, v], format, style: "input" });
  const calc = (label, f, format = "percent", style) => ({ cells: [label, f], format, style });
  return { name, rows: [
    { cells: ["Weighted Average Cost of Capital (WACC)", "Value"], style: "header" },
    inp("Risk free rate", 0.07),                       // 2
    inp("Beta", 1.1, "number"),                        // 3
    inp("Equity risk premium", 0.06),                  // 4
    inp("Pre tax cost of debt", 0.09),                 // 5
    inp("Tax rate", 0.25),                             // 6
    inp("Market value of equity", 1500, "number"),     // 7
    inp("Market value of debt", 300, "number"),        // 8
    calc("Cost of equity", "=B2+B3*B4"),               // 9
    calc("After tax cost of debt", "=B5*(1-B6)"),      // 10
    calc("Weight of equity", "=B7/(B7+B8)"),           // 11
    calc("Weight of debt", "=B8/(B7+B8)"),             // 12
    calc("Weighted average cost of capital", "=B11*B9+B12*B10", "percent", "total"), // 13
  ] };
}

/** DCF linked to the model and WACC sheets, with a live 5x5 sensitivity grid (plain formulas, works in every Excel). */
function dcf(name, model, waccName) {
  const q = (s) => `'${s.replace(/'/g, "''")}'!`;
  const m = (key, i) => `${q(model.name)}${COLS[i + 1]}${model.rowOf[key]}`;
  const line = (label, f, format = "number", style) => ({ cells: [label, ...Array.from({ length: YEARS }, (_, i) => f(i, COLS[i]))], format, style });
  const one = (label, v, format = "number", style) => ({ cells: [label, v], format, style });
  const rows = [
    { cells: ["Discounted cash flow valuation", ...Array.from({ length: YEARS }, (_, i) => `FY${FIRST_YEAR + i + 1}F`)], style: "header" },
    one("Weighted average cost of capital", `=${q(waccName)}B13`, "percent"),           // 2
    one("Terminal growth rate", 0.04, "percent", "input"),                              // 3
    one("Shares outstanding", 100, "number", "input"),                                  // 4
    one("Net debt", `=${q(model.name)}B${model.rowOf.debt}-${q(model.name)}B${model.rowOf.cash}`), // 5
    line("Year number", (i) => i + 1, "number"),                                        // 6
    line("Operating profit after tax", (i) => `=${m("ebit", i)}*(1-${m("taxRate", i)})`), // 7
    line("Depreciation", (i) => `=${m("dep", i)}`),                                     // 8
    line("Capital expenditure", (i) => `=${m("capex2", i)}`),                           // 9
    line("Change in working capital", (i) => `=${m("cfwc", i)}`),                       // 10
    line("Free cash flow", (_, c) => { const x = COLS[COLS.indexOf(c)]; return `=${x}7+${x}8-${x}9+${x}10`; }, "number", "total"), // 11
    line("Present value of free cash flow", (_, c) => { const x = COLS[COLS.indexOf(c)]; return `=${x}11/(1+$B$2)^${x}6`; }), // 12
  ];
  // Line rows start in column B, so their five years sit in B..F.
  rows.push(
    one("Terminal value", '=IF(B2>B3,F11*(1+B3)/(B2-B3),"Growth must be below WACC")'), // 13
    one("Enterprise value", "=SUM(B12:F12)+B13/(1+B2)^F6"),                             // 14
    one("Equity value", "=B14-B5"),                                                     // 15
    one("Value per share", "=B15/B4", "number", "total"),                               // 16
    { cells: ["Value per share sensitivity: rows are WACC, columns are terminal growth"], style: "section" }, // 17
    { cells: ["WACC and growth", "=$B$3-1%", "=$B$3-0.5%", "=$B$3", "=$B$3+0.5%", "=$B$3+1%"], format: "percent", style: "gridTop" }, // 18
  );
  ["-2%", "-1%", "+0", "+1%", "+2%"].forEach((d, i) => {
    const r = 19 + i;
    rows.push({ cells: [d === "+0" ? "=$B$2" : `=$B$2${d}`, ...["B", "C", "D", "E", "F"].map((c) =>
      `=IF($A${r}>${c}$18,(NPV($A${r},$B$11:$F$11)+$F$11*(1+${c}$18)/($A${r}-${c}$18)/(1+$A${r})^$F$6-$B$5)/$B$4,"n/a")`)], format: "number", style: "gridRow" });
  });
  return { name, rows };
}

/** taken = existing sheet names; new sheets never overwrite them. */
export function buildTemplates(kind, taken = []) {
  const used = new Set(taken.map((s) => s.toLowerCase()));
  const free = (base) => {
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    return name;
  };
  if (kind === "wacc") return [wacc(free("WACC"))];
  const model = threeStatements(free("Three Statement"));
  if (kind === "three") return [model];
  const w = wacc(free("WACC"));
  return [model, w, dcf(free("Valuation"), model, w.name)];
}

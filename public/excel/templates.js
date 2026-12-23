// Ready-made linked model pack. Returns [{ name, rows: [{ cells, format, style }] }]; cells are en-US formulas or values.
// Time-series sheets share one layout: A label, B to D actuals, E to I forecast. Single figures sit in column B.
import { colName } from "./engine.js";

const YEARS = ["FY2024A", "FY2025A", "FY2026A", "FY2027F", "FY2028F", "FY2029F", "FY2030F", "FY2031F"];
const BASE = 2; // FY2026A, the last actual
const FIRST = 3; // FY2027F

// Row helpers. Formulas use {key} same column, {p:key} previous column, {$key} single figure,
// {base:key} last actual, {last:key} final forecast year, {all:key} the five forecast cells.
const H = (title) => ({ header: [title, ...YEARS] });
const V = (title) => ({ header: [title, "Value"] });
const S = (title) => ({ section: title });
const row = (k, label, actual, forecast, format = "number", style) => ({ k, label, actual, forecast, format, style });
const one = (k, label, v, format = "number", style) => ({ k, label, v, format, style });
const assume = (k, label, v, format = "percent") => row(k, label, "", v, format, "key");
const input = (k, label, v, format = "number") => one(k, label, v, format, "input");
/** A literal table row; "#" in a formula is this row's number. */
const T = (cells, format = "number", style) => ({ table: cells, format, style });
const peer = (name, price, shares, netDebt, revenue, ebitda, ni) =>
  T([name, price, shares, netDebt, revenue, ebitda, ni, "=B#*C#", "=H#+D#", "=I#/E#", "=I#/F#", "=H#/G#"]);
const middle = (label, fn) => T([label, "", "", "", "", "", "", "", "", `=${fn}(J3:J7)`, `=${fn}(K3:K7)`, `=${fn}(L3:L7)`], "multiple", "total");

/** Actual columns linked to the Historicals sheet, forecast from a formula. */
const linked = (k, label, forecast, style, source = "h_" + k) => row(k, label, `={${source}}`, forecast, "number", style);

const SHEETS = {
  Cover: [], // filled in by buildTemplates once the pack is known
  "Executive Summary": [
    V("Executive Summary"),
    S("Operating outlook"),
    one("x_rev", "Summary: revenue in FY2031F", "={last:rev}"),
    one("x_margin", "Summary: operating margin in FY2031F", "={last:ebit}/{last:rev}", "percent"),
    one("x_ni", "Summary: net income in FY2031F", "={last:ni}"),
    S("Discounted cash flow"),
    one("x_wacc", "Summary: cost of capital", "={$wacc}", "percent"),
    one("x_ev", "Summary: enterprise value", "={$ev}"),
    one("x_vps", "Summary: intrinsic value for each share", "={$vps}", "number", "total"),
    S("Leveraged buyout"),
    one("x_moic", "Summary: money multiple for the sponsor", "={$moic}", "multiple"),
    one("x_irr", "Summary: sponsor annual return", "={$irr}", "percent", "total"),
    S("Model integrity"),
    one("x_chk", "Summary: largest balance sheet difference", "=MAX({all:chk})-MIN({all:chk})", "number", "total"),
  ],
  Assumptions: [
    H("Assumptions and drivers"),
    S("Operating drivers"),
    assume("volg", "Sales volume growth", 0.1),
    assume("priceg", "Selling price growth", 0),
    assume("cogsPct", "Cost of goods sold as share of revenue", 0.6),
    assume("opexPct", "Operating expenses as share of revenue", 0.2),
    assume("taxRate", "Tax rate", 0.25),
    S("Working capital drivers"),
    assume("recDays", "Receivable days", 45, "number"),
    assume("invDays", "Inventory days", 60, "number"),
    assume("payDays", "Payable days", 40, "number"),
    S("Capital and financing drivers"),
    assume("capexPct", "Capital expenditure as share of revenue", 0.06),
    assume("depPct", "Depreciation rate on opening property plant and equipment", 0.1),
    assume("intRate", "Interest rate on opening debt", 0.09),
    assume("repay", "Debt repayment amount", 20, "number"),
    assume("payout", "Dividend payout ratio", 0.2),
  ],
  Historicals: [
    H("Historical financials"),
    S("Income statement"),
    row("h_units", "Units sold", [82.6, 90.9, 100], ""),
    row("h_rev", "Revenue", [826, 909, 1000], ""),
    row("h_cogs", "Cost of goods sold", [504, 550, 600], ""),
    row("h_opex", "Operating expenses", [169, 183, 200], ""),
    row("h_dep", "Depreciation and amortisation", [34, 37, 40], ""),
    row("h_int", "Interest expense", [29, 28, 27], ""),
    row("h_tax", "Tax expense", [22.5, 27.75, 33.25], ""),
    S("Balance sheet"),
    row("h_cash", "Cash", [70, 85, 100], ""),
    row("h_rec", "Accounts receivable", [102, 112, 123], ""),
    row("h_inv", "Inventory", [83, 91, 99], ""),
    row("h_ppe", "Property plant and equipment", [350, 375, 400], ""),
    row("h_oa", "Other assets", [0, 0, 0], ""),
    row("h_pay", "Accounts payable", [55, 60, 66], ""),
    row("h_debt", "Debt", [340, 320, 300], ""),
    row("h_ol", "Other liabilities", [0, 0, 0], ""),
    row("h_cap", "Share capital", [200, 200, 200], ""),
    row("h_re", "Retained earnings", [10, 83, 156], ""),
  ],
  "Three Statements": [
    H("Three statement model"),
    S("Income statement"),
    linked("rev", "Revenue", "={rs_rev}"),
    linked("cogs", "Cost of goods sold", "={cs_cogs}"),
    row("gp", "Gross profit", "={rev}-{cogs}", "={rev}-{cogs}", "number", "total"),
    linked("opex", "Operating expenses", "={cs_opex}"),
    row("ebitda_is", "EBITDA", "={gp}-{opex}", "={gp}-{opex}", "number", "total"),
    row("ebitda_m", "EBITDA margin", "={ebitda_is}/{rev}", "={ebitda_is}/{rev}", "percent"),
    linked("dep", "Depreciation and amortisation", "={ppe_dep}"),
    row("ebit", "Earnings before interest and tax", "={gp}-{opex}-{dep}", "={gp}-{opex}-{dep}", "number", "total"),
    linked("int", "Interest expense", "={p:debt}*{intRate}"),
    row("pbt", "Profit before tax", "={ebit}-{int}", "={ebit}-{int}"),
    linked("tax", "Tax expense", "=MAX({pbt},0)*{taxRate}"),
    row("ni", "Net income", "={pbt}-{tax}", "={pbt}-{tax}", "number", "total"),
    S("Balance sheet"),
    linked("cash", "Cash", "={close}"),
    linked("rec", "Accounts receivable", "={wc_rec}"),
    linked("inv", "Inventory", "={wc_inv}"),
    linked("ppe", "Property plant and equipment", "={ppe_close}"),
    linked("oa", "Other assets", "={p:oa}"),
    row("ta", "Total assets", "={cash}+{rec}+{inv}+{ppe}+{oa}", "={cash}+{rec}+{inv}+{ppe}+{oa}", "number", "total"),
    linked("pay", "Accounts payable", "={wc_pay}"),
    linked("debt", "Debt", "={p:debt}-{repaid}"),
    linked("ol", "Other liabilities", "={p:ol}"),
    linked("cap", "Share capital", "={p:cap}"),
    linked("re", "Retained earnings", "={p:re}+{ni}-{div}"),
    row("tle", "Total liabilities and equity", "={pay}+{debt}+{ol}+{cap}+{re}", "={pay}+{debt}+{ol}+{cap}+{re}", "number", "total"),
    row("chk", "Balance check", "=ROUND({ta}-{tle},4)", "=ROUND({ta}-{tle},4)"),
    S("Cash flow statement"),
    row("cfni", "Net income for cash flow", "", "={ni}"),
    row("cfdep", "Add back depreciation", "", "={dep}"),
    row("cfwc", "Movement in working capital", "", "={wc_change}"),
    row("cfo", "Cash flow from operations", "", "={cfni}+{cfdep}+{cfwc}", "number", "total"),
    row("cfi", "Cash flow from investing", "", "=-{ppe_capex}", "number", "total"),
    row("repaid", "Debt repaid", "", "=MIN({repay},{p:debt})"),
    row("div", "Dividends paid", "", "=MAX({ni},0)*{payout}"),
    row("cff", "Cash flow from financing", "", "=-{repaid}-{div}", "number", "total"),
    row("open", "Opening cash", "", "={p:cash}"),
    row("close", "Closing cash", "", "={open}+{cfo}+{cfi}+{cff}", "number", "total"),
  ],
  "Revenue Schedule": [
    H("Revenue schedule"),
    linked("rs_units", "Units sold", "={p:rs_units}*(1+{volg})", undefined, "h_units"),
    row("rs_price", "Price for each unit", "={h_rev}/{h_units}", "={p:rs_price}*(1+{priceg})"),
    row("rs_rev", "Revenue", "={rs_units}*{rs_price}", "={rs_units}*{rs_price}", "number", "total"),
  ],
  "Cost Schedule": [
    H("Cost schedule and gross profit"),
    linked("cs_cogs", "Cost of goods sold", "={rs_rev}*{cogsPct}", undefined, "h_cogs"),
    linked("cs_opex", "Operating expenses", "={rs_rev}*{opexPct}", undefined, "h_opex"),
    row("cs_total", "Total operating costs", "={cs_cogs}+{cs_opex}", "={cs_cogs}+{cs_opex}", "number", "total"),
    row("cs_gp", "Gross profit", "={rs_rev}-{cs_cogs}", "={rs_rev}-{cs_cogs}", "number", "total"),
    row("cs_gm", "Gross margin", "={cs_gp}/{rs_rev}", "={cs_gp}/{rs_rev}", "percent"),
  ],
  "Working Capital": [
    H("Working capital schedule"),
    linked("wc_rec", "Accounts receivable", "={rev}*{recDays}/365", undefined, "h_rec"),
    linked("wc_inv", "Inventory", "={cogs}*{invDays}/365", undefined, "h_inv"),
    linked("wc_pay", "Accounts payable", "={cogs}*{payDays}/365", undefined, "h_pay"),
    row("nwc", "Net working capital", "={wc_rec}+{wc_inv}-{wc_pay}", "={wc_rec}+{wc_inv}-{wc_pay}", "number", "total"),
    row("wc_change", "Change in working capital", "", "={p:nwc}-{nwc}"),
  ],
  "PPE Schedule": [
    H("Property, plant, equipment and depreciation schedule"),
    row("ppe_open", "Opening property plant and equipment", "", "={p:ppe_close}"),
    row("ppe_capex", "Capital expenditure", "", "={rev}*{capexPct}"),
    row("ppe_dep", "Depreciation and amortisation", "", "={ppe_open}*{depPct}"),
    linked("ppe_close", "Closing property plant and equipment", "={ppe_open}+{ppe_capex}-{ppe_dep}", "total", "h_ppe"),
  ],
  UFCF: [
    H("Unlevered free cash flow schedule"),
    row("u_ebit", "Operating profit", "", "={ebit}"),
    row("u_tax", "Tax on operating profit", "", "=MAX({u_ebit},0)*{taxRate}"),
    row("nopat", "Operating profit after tax", "", "={u_ebit}-{u_tax}", "number", "total"),
    row("u_dep", "Depreciation", "", "={ppe_dep}"),
    row("u_capex", "Capital expenditure", "", "={ppe_capex}"),
    row("u_wc", "Change in working capital", "", "={wc_change}"),
    row("ufcf", "Unlevered free cash flow", "", "={nopat}+{u_dep}-{u_capex}+{u_wc}", "number", "total"),
  ],
  WACC: [
    V("Weighted Average Cost of Capital (WACC)"),
    one("rf", "Risk free rate", 0.07, "percent", "key"),
    one("beta", "Beta", 1.1, "multiple", "key"),
    one("erp", "Equity risk premium", 0.06, "percent", "key"),
    one("kd", "Pre tax cost of debt", 0.09, "percent", "key"),
    one("wtax", "Tax rate for cost of capital", "={E:taxRate}", "percent"),
    one("mve", "Market value of equity", 1500, "number", "key"),
    one("mvd", "Market value of debt", "={base:debt}"),
    one("ke", "Cost of equity", "={$rf}+{$beta}*{$erp}", "percent"),
    one("kdat", "After tax cost of debt", "={$kd}*(1-{$wtax})", "percent"),
    one("we", "Weight of equity", "={$mve}/({$mve}+{$mvd})", "percent"),
    one("wd", "Weight of debt", "={$mvd}/({$mve}+{$mvd})", "percent"),
    one("wacc", "Weighted average cost of capital", "={$we}*{$ke}+{$wd}*{$kdat}", "percent", "total"),
  ],
  DCF: [
    H("Discounted cash flow valuation"),
    one("dwacc", "Discount rate", "={$wacc}", "percent"),
    one("tg", "Terminal growth rate", 0.04, "percent", "key"),
    one("shares", "Shares outstanding", 100, "number", "input"),
    one("price", "Current share price", 12, "number", "key"),
    one("netdebt", "Net debt", "={base:debt}-{base:cash}"),
    row("yr", "Year number", "", [1, 2, 3, 4, 5]),
    row("fcf", "Free cash flow", "", "={ufcf}"),
    row("pv", "Present value of free cash flow", "", "={fcf}/(1+{$dwacc})^{yr}"),
    one("tv", "Terminal value", '=IF({$dwacc}>{$tg},{last:fcf}*(1+{$tg})/({$dwacc}-{$tg}),"Growth must be below the discount rate")'),
    one("ev", "Enterprise value", "=SUM({all:pv})+{$tv}/(1+{$dwacc})^{last:yr}", "number", "total"),
    one("eq", "Equity value", "={$ev}-{$netdebt}"),
    one("vps", "Value per share", "={$eq}/{$shares}", "number", "total"),
  ],
  Sensitivities: [
    V("Sensitivities"),
    { grid: "Value per share: rows are cost of capital, columns are terminal growth", id: "gridVps", x: ["{$tg}", [-0.01, -0.005, 0, 0.005, 0.01]], y: ["{$dwacc}", [-0.02, -0.01, 0, 0.01, 0.02]],
      cell: '=IF({y}>{x},(NPV({y},{all:fcf})+{last:fcf}*(1+{x})/({y}-{x})/(1+{y})^{last:yr}-{$netdebt})/{$shares},"n/a")' },
    { grid: "Enterprise value: rows are cost of capital, columns are terminal growth", id: "gridEv", x: ["{$tg}", [-0.01, -0.005, 0, 0.005, 0.01]], y: ["{$dwacc}", [-0.02, -0.01, 0, 0.01, 0.02]],
      cell: '=IF({y}>{x},NPV({y},{all:fcf})+{last:fcf}*(1+{x})/({y}-{x})/(1+{y})^{last:yr},"n/a")' },
  ],
  "Sources and Uses": [
    V("Sources and uses of funds"),
    S("Transaction assumptions"),
    one("ltm", "EBITDA at entry", "={base:ebit}+{base:dep}"),
    one("entryX", "Entry multiple of EBITDA", 8, "multiple", "key"),
    one("snrX", "Senior debt as multiple of EBITDA", 3, "multiple", "key"),
    one("subX", "Subordinated debt as multiple of EBITDA", 1.5, "multiple", "key"),
    one("feePct", "Transaction fees as share of price", 0.02, "percent", "key"),
    one("finPct", "Financing fees as share of new debt", 0.02, "percent", "key"),
    one("minCash", "Minimum cash left in the business", 50, "number", "key"),
    S("Uses"),
    one("price_ev", "Purchase enterprise value", "={$ltm}*{$entryX}"),
    one("tfee", "Transaction fees", "={$price_ev}*{$feePct}"),
    one("ffee", "Financing fees", "=({$snr}+{$sub})*{$finPct}"),
    one("cashbs", "Cash funded to balance sheet", "={$minCash}"),
    one("uses", "Total uses", "={$price_ev}+{$tfee}+{$ffee}+{$cashbs}", "number", "total"),
    S("Sources"),
    one("snr", "Senior debt", "={$ltm}*{$snrX}"),
    one("sub", "Subordinated debt", "={$ltm}*{$subX}"),
    one("spon", "Sponsor equity", "={$uses}-{$snr}-{$sub}"),
    one("sources", "Total sources", "={$snr}+{$sub}+{$spon}", "number", "total"),
    one("sucheck", "Sources less uses", "=ROUND({$sources}-{$uses},4)"),
  ],
  PPA: [
    V("Purchase price allocation"),
    one("eqprice", "Equity purchase price", "={$price_ev}-{base:debt}+{base:cash}", "number", "total"),
    one("book", "Book value of equity acquired", "={base:cap}+{base:re}"),
    one("ppeUp", "Write up of property plant and equipment", 50, "number", "key"),
    one("intang", "Identified intangible assets", 150, "number", "key"),
    one("dtl", "Deferred tax liability", "=({$ppeUp}+{$intang})*{E:taxRate}"),
    one("fair", "Fair value of net assets", "={$book}+{$ppeUp}+{$intang}-{$dtl}", "number", "total"),
    one("goodwill", "Goodwill", "={$eqprice}-{$fair}", "number", "total"),
  ],
  "Debt Schedule": [
    H("Debt and interest schedule"),
    one("snrRate", "Senior interest rate", 0.095, "percent", "key"),
    one("subRate", "Subordinated interest rate", 0.13, "percent", "key"),
    one("amort", "Senior mandatory repayment each year as share of original", 0.01, "percent", "key"),
    S("Cash available"),
    row("lfcf", "Cash flow after interest", "", "={ufcf}-({sint}+{jint})*(1-{taxRate})"),
    S("Senior debt"),
    row("sopen", "Senior debt opening", "", "={p:sclose}"),
    row("mand", "Mandatory repayment", "", "=MIN({sopen},{$snr}*{$amort})"),
    row("sweep", "Cash sweep repayment", "", "=MAX(0,MIN({sopen}-{mand},{p:lcash}+{lfcf}-{mand}-{$minCash}))"),
    row("sclose", "Senior debt closing", "={$snr}", "={sopen}-{mand}-{sweep}", "number", "total"),
    row("sint", "Senior interest", "", "={sopen}*{$snrRate}"),
    S("Subordinated debt"),
    row("jclose", "Subordinated debt closing", "={$sub}", "={p:jclose}", "number", "total"),
    row("jint", "Subordinated interest", "", "={p:jclose}*{$subRate}"),
    S("Credit statistics"),
    row("lcash", "Cash balance after debt service", "={$minCash}", "={p:lcash}+{lfcf}-{mand}-{sweep}"),
    row("short", "Funding shortfall below minimum cash", "", "=MAX(0,{$minCash}-{lcash})"),
    row("tdebt", "Total acquisition debt", "={sclose}+{jclose}", "={sclose}+{jclose}", "number", "total"),
    row("ebitda", "EBITDA", "={ebit}+{dep}", "={ebit}+{dep}"),
    row("lev", "Debt to EBITDA", "={tdebt}/{ebitda}", "={tdebt}/{ebitda}", "multiple"),
    row("cover", "EBITDA to interest", "", "={ebitda}/({sint}+{jint})", "multiple"),
  ],
  Returns: [
    V("Returns analysis"),
    one("exitX", "Exit multiple of EBITDA", 8, "multiple", "key"),
    one("exitE", "EBITDA at exit", "={last:ebitda}"),
    one("exitEv", "Exit enterprise value", "={$exitE}*{$exitX}"),
    one("exitDebt", "Debt repaid at exit", "={last:tdebt}"),
    one("exitCash", "Cash at exit", "={last:lcash}"),
    one("exitEq", "Exit equity value", "={$exitEv}-{$exitDebt}+{$exitCash}", "number", "total"),
    one("moic", "Money multiple", "={$exitEq}/{$spon}", "multiple", "total"),
    one("irr", "Internal rate of return", "=IF({$moic}>0,{$moic}^(1/{last:yr0})-1,-1)", "percent", "total"),
    one("yr0", "Holding period in years", 5, "number", "input"),
    { grid: "Annual return: rows are exit multiple, columns are change in exit EBITDA", id: "gridIrr", corner: "Exit multiple and EBITDA change", format: "percent", labelFormat: "multiple", x: [0, [-0.2, -0.1, 0, 0.1, 0.2]], y: ["{$exitX}", [-2, -1, 0, 1, 2]],
      cell: "=IF({y}*{$exitE}*(1+{x})-{$exitDebt}+{$exitCash}>0,(({y}*{$exitE}*(1+{x})-{$exitDebt}+{$exitCash})/{$spon})^(1/{$yr0})-1,-1)" },
  ],
  Merger: [
    V("Merger accretion and dilution"),
    S("Acquirer"),
    input("aPrice", "Acquirer share price", 100),
    input("aShares", "Acquirer shares outstanding", 200),
    input("aNi", "Acquirer net income", 1500),
    S("Target"),
    input("tPrice", "Target share price", 40),
    input("tShares", "Target shares outstanding", 100),
    input("tNi", "Target net income", 300),
    S("Deal terms"),
    one("prem", "Offer premium", 0.25, "percent", "key"),
    one("cashPct", "Share of price paid in cash", 0.4, "percent", "key"),
    one("dRate", "Interest rate on new debt", 0.09, "percent", "key"),
    one("mTax", "Tax rate for the deal", 0.25, "percent", "key"),
    one("syn", "Yearly savings before tax", 50, "number", "key"),
    one("fees", "Deal fees funded with debt", 60, "number", "key"),
    S("Result"),
    one("offer", "Offer price for each share", "={$tPrice}*(1+{$prem})"),
    one("deal", "Equity purchase price", "={$offer}*{$tShares}", "number", "total"),
    one("newDebt", "New debt", "={$deal}*{$cashPct}+{$fees}"),
    one("newShares", "New shares issued", "={$deal}*(1-{$cashPct})/{$aPrice}"),
    one("pfNi", "Combined net income", "={$aNi}+{$tNi}+({$syn}-{$newDebt}*{$dRate})*(1-{$mTax})"),
    one("pfShares", "Combined shares", "={$aShares}+{$newShares}"),
    one("epsAlone", "Earnings for each share before the deal", "={$aNi}/{$aShares}"),
    one("epsPf", "Earnings for each share after the deal", "={$pfNi}/{$pfShares}", "number", "total"),
    one("accretion", "Accretion or dilution", "={$epsPf}/{$epsAlone}-1", "percent", "total"),
    { grid: "Accretion or dilution: rows are offer premium, columns are share paid in cash", id: "gridMerger", corner: "Premium and cash share", format: "percent",
      x: ["{$cashPct}", [-0.4, -0.2, 0, 0.2, 0.4]], y: ["{$prem}", [-0.1, -0.05, 0, 0.05, 0.1]],
      cell: "=(({$aNi}+{$tNi}+({$syn}-({$tPrice}*(1+{y})*{$tShares}*{x}+{$fees})*{$dRate})*(1-{$mTax}))/({$aShares}+{$tPrice}*(1+{y})*{$tShares}*(1-{x})/{$aPrice}))/({$aNi}/{$aShares})-1" },
  ],
  "Comparable Companies": [
    { header: ["Comparable company analysis", "Share price", "Shares", "Net debt", "Revenue", "EBITDA", "Net income", "Market value", "Enterprise value", "Value to revenue", "Value to EBITDA", "Price to earnings"] },
    S("Peer companies (replace with real figures)"),
    peer("Peer one", 120, 50, 800, 3000, 600, 300),
    peer("Peer two", 80, 90, 1200, 4200, 780, 390),
    peer("Peer three", 210, 30, 500, 2500, 560, 310),
    peer("Peer four", 55, 160, 1500, 5100, 900, 420),
    peer("Peer five", 95, 70, 700, 2900, 610, 330),
    middle("Median", "MEDIAN"),
    middle("Average", "AVERAGE"),
    S("Company being valued"),
    input("cRev", "Company revenue", 2000),
    input("cEbitda", "Company EBITDA", 400),
    input("cNi", "Company net income", 200),
    input("cDebt", "Company net debt", 300),
    input("cShares", "Company shares outstanding", 40),
    S("Implied value for each share, at the peer median"),
    one("vRev", "Using value to revenue", "=(J8*{$cRev}-{$cDebt})/{$cShares}"),
    one("vEbitda", "Using value to EBITDA", "=(K8*{$cEbitda}-{$cDebt})/{$cShares}", "number", "total"),
    one("vPe", "Using price to earnings", "=L8*{$cNi}/{$cShares}"),
  ],
  Bank: [
    V("Bank model and valuation"),
    S("Balance sheet"),
    input("loans", "Gross loans", 10000),
    input("invest", "Investments", 3000),
    input("otherA", "Other assets", 1000),
    input("deposits", "Deposits", 11000),
    input("borrow", "Borrowings", 1500),
    input("equity", "Shareholders equity", 1500),
    input("otherL", "Other liabilities", 0),
    one("assets", "Total assets", "={$loans}+{$invest}+{$otherA}", "number", "total"),
    one("bchk", "Balance check", "={$assets}-{$deposits}-{$borrow}-{$equity}-{$otherL}"),
    S("Rates and costs"),
    one("yLoan", "Yield on loans", 0.1, "percent", "key"),
    one("yInv", "Yield on investments", 0.07, "percent", "key"),
    one("cDep", "Cost of deposits", 0.05, "percent", "key"),
    one("cBor", "Cost of borrowings", 0.08, "percent", "key"),
    input("fee", "Fee income", 200),
    input("bOpex", "Operating expenses of the bank", 350),
    one("credit", "Credit cost as share of loans", 0.015, "percent", "key"),
    one("bTax", "Bank tax rate", 0.25, "percent", "key"),
    S("Profit"),
    one("nii", "Net interest income", "={$loans}*{$yLoan}+{$invest}*{$yInv}-{$deposits}*{$cDep}-{$borrow}*{$cBor}", "number", "total"),
    one("ppop", "Profit before provisions", "={$nii}+{$fee}-{$bOpex}"),
    one("prov", "Provisions for bad loans", "={$loans}*{$credit}"),
    one("bNi", "Bank net income", "=({$ppop}-{$prov})*(1-{$bTax})", "number", "total"),
    S("Ratios"),
    one("nim", "Net interest margin", "={$nii}/({$loans}+{$invest})", "percent"),
    one("cti", "Cost to income ratio", "={$bOpex}/({$nii}+{$fee})", "percent"),
    one("roa", "Return on assets", "={$bNi}/{$assets}", "percent"),
    one("roe", "Return on equity", "={$bNi}/{$equity}", "percent", "total"),
    one("ldr", "Loans to deposits", "={$loans}/{$deposits}", "percent"),
    S("Asset quality and capital"),
    input("gnpa", "Gross bad loans", 300),
    input("held", "Provisions held", 200),
    input("rwa", "Risk weighted assets", 9000),
    input("capital", "Regulatory capital", 1500),
    one("gnpaR", "Gross bad loan ratio", "={$gnpa}/{$loans}", "percent"),
    one("nnpaR", "Net bad loan ratio", "=({$gnpa}-{$held})/({$loans}-{$held})", "percent"),
    one("pcr", "Provision coverage ratio", "={$held}/{$gnpa}", "percent"),
    one("car", "Capital adequacy ratio", "={$capital}/{$rwa}", "percent", "total"),
    S("Valuation"),
    one("coe", "Bank cost of equity", 0.14, "percent", "key"),
    one("bg", "Bank long term growth", 0.05, "percent", "key"),
    one("pb", "Justified price to book", '=IF({$coe}>{$bg},({$roe}-{$bg})/({$coe}-{$bg}),"Growth must be below the cost of equity")', "multiple"),
    one("bValue", "Implied equity value of the bank", "={$pb}*{$equity}", "number", "total"),
  ],
  Insurer: [
    V("General insurer model and valuation"),
    S("Premiums and claims"),
    input("gwp", "Gross written premium", 5000),
    input("ceded", "Premium ceded to reinsurers", 750),
    input("upr", "Increase in unearned premium reserve", 200),
    input("claims", "Net claims incurred", 2900),
    input("comm", "Net commission", 300),
    input("iOpex", "Operating expenses of the insurer", 800),
    S("Investments and capital"),
    input("float", "Investment assets", 8000),
    one("iYield", "Investment yield", 0.07, "percent", "key"),
    one("iTax", "Insurer tax rate", 0.25, "percent", "key"),
    input("iEquity", "Insurer shareholders equity", 2500),
    input("asm", "Available solvency margin", 2400),
    input("rsm", "Required solvency margin", 1200),
    S("Profit"),
    one("nwp", "Net written premium", "={$gwp}-{$ceded}"),
    one("nep", "Net earned premium", "={$nwp}-{$upr}", "number", "total"),
    one("uw", "Underwriting result", "={$nep}-{$claims}-{$comm}-{$iOpex}", "number", "total"),
    one("iInc", "Investment income", "={$float}*{$iYield}"),
    one("iNi", "Insurer net income", "=({$uw}+{$iInc})*(1-{$iTax})", "number", "total"),
    S("Ratios"),
    one("lossR", "Loss ratio", "={$claims}/{$nep}", "percent"),
    one("expR", "Expense ratio", "=({$comm}+{$iOpex})/{$nwp}", "percent"),
    one("combined", "Combined ratio", "={$lossR}+{$expR}", "percent", "total"),
    one("iRoe", "Insurer return on equity", "={$iNi}/{$iEquity}", "percent", "total"),
    one("solv", "Solvency ratio", "={$asm}/{$rsm}", "multiple"),
    S("Valuation"),
    one("iCoe", "Insurer cost of equity", 0.13, "percent", "key"),
    one("ig", "Insurer long term growth", 0.06, "percent", "key"),
    one("iPb", "Justified price to book for the insurer", '=IF({$iCoe}>{$ig},({$iRoe}-{$ig})/({$iCoe}-{$ig}),"Growth must be below the cost of equity")', "multiple"),
    one("iValue", "Implied equity value of the insurer", "={$iPb}*{$iEquity}", "number", "total"),
  ],
};

const CORE = ["Assumptions", "Historicals", "Revenue Schedule", "Cost Schedule", "Three Statements", "Working Capital", "PPE Schedule"];
const PACKS = {
  three: CORE,
  dcf: ["Executive Summary", ...CORE, "UFCF", "WACC", "DCF", "Sensitivities"],
  lbo: ["Executive Summary", ...CORE, "UFCF", "Sources and Uses", "PPA", "Debt Schedule", "Returns"],
  merger: ["Merger"],
  comps: ["Comparable Companies"],
  bank: ["Bank"],
  insurer: ["Insurer"],
  full: ["Executive Summary", ...CORE, "UFCF", "WACC", "DCF", "Sensitivities", "Sources and Uses", "PPA", "Debt Schedule", "Returns"],
};

const PURPOSE = {
  Merger: "Whether a deal raises or lowers earnings for each share",
  "Comparable Companies": "Peer multiples and the value they imply",
  Bank: "Margins, asset quality, capital and price to book",
  Insurer: "Loss, expense and combined ratios, solvency and value",
  "Executive Summary": "Headline results and integrity checks",
  Assumptions: "Every operating driver (yellow cells)",
  Historicals: "Three years of reported figures",
  "Revenue Schedule": "Units sold multiplied by price",
  "Cost Schedule": "Costs, gross profit and gross margin",
  "Three Statements": "Linked income statement, balance sheet and cash flow",
  "Working Capital": "Receivables, inventory and payables",
  "PPE Schedule": "Capital expenditure and depreciation",
  UFCF: "Unlevered free cash flow",
  WACC: "Cost of capital",
  DCF: "Discounted cash flow valuation",
  Sensitivities: "Value under different rates",
  "Sources and Uses": "Buyout funding",
  PPA: "Purchase price allocation and goodwill",
  "Debt Schedule": "Repayments, interest and credit statistics",
  Returns: "Sponsor money multiple and annual return",
};

const cover = () => [
  V("Cover and table of contents"),
  { text: ["Market Intelligence Model Studio", "Illustrative figures. Replace them before use."] },
  S("Contents"),
  S("Colour legend"),
  { text: ["Blue text", "Typed input"], legend: { color: "#0000FF" } },
  { text: ["Black text", "Formula on the same sheet"], legend: { color: "#000000" } },
  { text: ["Green text", "Link to another sheet"], legend: { color: "#008000" } },
  { text: ["Red text", "Link to another workbook, or an error"], legend: { color: "#FF0000" } },
  { text: ["Yellow cell", "Key assumption to adjust"], legend: { fill: "#FFF2CC" } },
  { text: ["Light blue cell", "Total or summary row"], legend: { fill: "#DDEBF7" } },
];

const KEYS = /\{(\$|p:|base:|last:|all:|E:)?(\w+)\}/g;

/** kind = three | dcf | lbo | full | merger | comps | bank | insurer. taken = existing sheet names; new sheets never overwrite them. */
export function buildTemplates(kind, taken = [], data = {}) {
  const { links = {}, shift = 0, blank = [], company } = data;
  // Year labels follow the company's latest reported year.
  const years = (s) => (shift && typeof s === "string" ? s.replace(/FY(20\d\d)/g, (_, y) => `FY${+y + shift}`) : s);
  const used = new Set(taken.map((s) => s.toLowerCase()));
  const free = (base) => {
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    return name;
  };
  const ids = ["Cover", ...PACKS[kind]];
  const name = Object.fromEntries(ids.map((id) => [id, free(id)]));

  // First pass: fix every row number so formulas can point forwards as well as back.
  const at = {};
  const plan = ids.map((id) => {
    const spec = id === "Cover" ? cover() : SHEETS[id];
    const lines = [];
    for (const item of spec) {
      if (item.grid) {
        lines.push({ section: item.grid }, { top: item });
        item.y[1].forEach((_, i) => lines.push({ body: item, i }));
      } else if (id === "Cover" && item.section === "Contents") {
        lines.push(item, ...PACKS[kind].map((s) => ({ text: [name[s], PURPOSE[s]] })));
      } else lines.push(item);
    }
    lines.forEach((line, i) => { if (line.k) at[line.k] = { id, r: i + 1 }; });
    return { id, lines };
  });

  return plan.map(({ id, lines }) => {
    const has = (formula) => [...String(formula).matchAll(KEYS)].every((m) => at[m[2]]);
    const fill = (formula, col) => {
      if (typeof formula !== "string") return formula;
      return formula.replace(KEYS, (_, mode, key) => {
        const target = at[key];
        const sheet = target.id === id ? "" : `'${name[target.id]}'!`;
        const cell = (c) => `${sheet}${colName(c + 1)}${target.r}`;
        if (mode === "$") return `${sheet}$B$${target.r}`;
        if (mode === "base:") return cell(BASE);
        if (mode === "last:") return target.id === "Returns" ? `${sheet}$B$${target.r}` : cell(YEARS.length - 1);
        if (mode === "all:") return `${sheet}$${colName(FIRST + 1)}$${target.r}:$${colName(YEARS.length)}$${target.r}`;
        if (mode === "E:") return cell(FIRST);
        return cell(mode === "p:" ? col - 1 : col);
      });
    };
    const rows = lines.map((raw, n) => {
      let line = raw;
      if (raw.k in links) {
        const to = links[raw.k];
        line = "v" in raw ? { ...raw, v: to } : Array.isArray(to) ? { ...raw, actual: to } : { ...raw, forecast: to };
      }
      if (line.table) return { cells: line.table.map((c) => (typeof c === "string" && c.startsWith("=") ? c.replace(/#/g, n + 1) : c)), format: line.format, style: line.style };
      if (line.header) return { cells: line.header.map(years), style: "header" };
      if (line.section) return { cells: [line.section], style: "section" };
      if (line.text) return { cells: company && line.text[0] === "Market Intelligence Model Studio" ? [line.text[0], company] : line.text, style: "text", legend: line.legend };
      if (line.top) {
        const { x } = line.top;
        const centre = x[0] === 0 ? 0 : fill(x[0], 1);
        return { cells: [line.top.corner ?? "Rate and growth", ...x[1].map((d) => (centre === 0 ? d : `=${centre}${d < 0 ? d : `+${d}`}`))], format: "percent", style: "gridTop" };
      }
      if (line.body) {
        const { y, cell } = line.body;
        const top = lines.findIndex((l) => l.top === line.body) + 1;
        const d = y[1][line.i];
        // The grid placeholders are filled first so they are not read as row names.
        const cells = y[1].map((_, j) => fill(cell.replace(/\{y\}/g, `$A${n + 1}`).replace(/\{x\}/g, `${colName(j + 1)}$${top}`), 1));
        return { cells: [`=${fill(y[0], 1)}${d < 0 ? d : `+${d}`}`, ...cells], format: line.body.format ?? "number", labelFormat: line.body.labelFormat ?? "percent", style: "gridRow" };
      }
      if ("v" in line) return has(line.v) ? { cells: [years(line.label), fill(line.v, 1)], format: line.format, style: line.style } : null;
      const actual = YEARS.slice(0, FIRST).map((_, c) => {
        // A year the company has not reported stays empty instead of dividing by zero.
        if (blank.includes(c)) return "";
        const a = Array.isArray(line.actual) ? line.actual[c] : line.actual;
        // A formula that needs the previous year cannot start in the first column.
        if (typeof a === "string" && a.startsWith("={$") && c !== BASE) return "";
        return fill(a, c);
      });
      const forecast = YEARS.slice(FIRST).map((_, i) => fill(Array.isArray(line.forecast) ? line.forecast[i] : line.forecast, FIRST + i));
      return { cells: [line.label, ...actual, ...forecast], format: line.format, style: line.style };
    });
    // Rows that depend on a sheet outside this pack are blanked so row numbers stay put.
    return { name: name[id], rows: rows.map((r) => r ?? { cells: [""], style: "text" }) };
  });
}

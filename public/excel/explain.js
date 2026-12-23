// Whole-model commentary and formula explainer. Pure logic: rules drawn from standard valuation practice, no network.
import { analyze, audit, colName } from "./engine.js";

// Row labels as they appear (normalised) across common valuation layouts, most specific first.
const NAMES = {
  revenue: ["revenue", "total revenue", "net sales", "sales", "revenue from operations", "net revenue"],
  ebit: ["earnings before interest and tax", "ebit", "operating profit", "operating income"],
  ebitda: ["ebitda", "earnings before interest tax depreciation and amortisation"],
  netIncome: ["net income", "net profit", "profit after tax", "pat"],
  fcf: ["free cash flow", "free cash flow to firm", "unlevered free cash flow", "fcff", "fcf"],
  pvFcf: ["present value of free cash flow", "present value of fcf", "pv of fcf", "discounted free cash flow", "pv of free cash flow"],
  capex: ["capital expenditure", "capital expenditures", "capex"],
  dep: ["depreciation and amortisation", "depreciation and amortization", "depreciation"],
  debt: ["debt", "total debt", "borrowings", "total borrowings"],
  cash: ["cash", "cash and cash equivalents"],
  wacc: ["weighted average cost of capital", "wacc", "discount rate"],
  g: ["terminal growth rate", "terminal growth", "perpetual growth rate", "long term growth rate"],
  tv: ["terminal value"],
  ev: ["enterprise value"],
  equity: ["equity value", "implied equity value"],
  perShare: ["value per share", "intrinsic value per share", "implied share price", "fair value per share", "target price"],
  price: ["current share price", "current market price", "share price", "market price"],
};

/** sheets = [{ name, grid }] for every sheet with content. */
export function readBook(sheets) {
  return sheets.map(({ name, grid }) => ({ name, model: analyze(grid) }));
}

function find(book, key) {
  // The same label can appear on several sheets: keep the one with the longest history and forecast.
  let best = null;
  for (const want of NAMES[key]) {
    for (const { name, model } of book) {
      for (const row of model.rows) {
        if (row.key !== want) continue;
        const values = model.grid.values[row.r];
        const label = model.label - model.col0;
        const periods = model.periods.map((c) => ({ v: values[c - model.col0], year: String(model.grid.values.map((x) => x[c - model.col0]).find((x) => /(19|20)\d{2}|^fy/i.test(String(x))) ?? "") })).filter((p) => typeof p.v === "number");
        const first = values.slice(label + 1).find((v) => typeof v === "number");
        if (first === undefined) continue;
        if (!best || periods.length > best.series.length) best = { sheet: name, label: row.name, series: periods, value: first };
      }
    }
    if (best) return best;
  }
  return null;
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const money = (x) => x.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 0 });
const cagr = (s) => (s.length > 1 && s[0].v > 0 && s.at(-1).v > 0 ? (s.at(-1).v / s[0].v) ** (1 / (s.length - 1)) - 1 : null);
const span = (s) => (s[0].year && s.at(-1).year ? `${s[0].year} to ${s.at(-1).year}` : `${s.length} periods`);

/** Returns [{ section, level: "info" | "warn", text }] describing the whole model. */
export function comment(book) {
  const out = [];
  const add = (section, text, level = "info") => out.push({ section, text, level });
  const f = Object.fromEntries(Object.keys(NAMES).map((k) => [k, find(book, k)]));

  // Structure
  let formulas = 0;
  let linked = 0;
  const problems = [];
  for (const { name, model } of book) {
    const flat = model.grid.formulas.flat().filter((x) => typeof x === "string" && x.startsWith("="));
    formulas += flat.length;
    linked += flat.filter((x) => x.includes("!")).length;
    problems.push(...audit(model).map((i) => `${name}!${i.cell}: ${i.message}`));
  }
  add("Structure", `${book.length} sheet${book.length > 1 ? "s" : ""} (${book.map((s) => s.name).join(", ")}), ${formulas} formulas, ${linked} of them linking across sheets.`);
  if (problems.length) add("Integrity", `${problems.length} problem${problems.length > 1 ? "s" : ""} to fix before relying on any result. First: ${problems.slice(0, 3).join("; ")}.`, "warn");
  else add("Integrity", "No formula errors, broken row patterns or balance mismatches found.");

  // Operating forecast
  const rev = f.revenue?.series ?? [];
  if (cagr(rev) !== null) {
    const rate = cagr(rev);
    add("Growth", `${f.revenue.label} moves from ${money(rev[0].v)} to ${money(rev.at(-1).v)} over ${span(rev)}, ${pct(rate)} compound a year.`);
    if (rate > 0.2) add("Growth", "Growth above 20% a year for the whole forecast is rare. Show what capacity and market share support it.", "warn");
    if (rate < 0) add("Growth", "The business shrinks over the forecast. A positive terminal growth rate needs a stated turnaround.", "warn");
  }
  const profit = f.ebit ?? f.ebitda;
  if (profit && rev.length > 1 && profit.series.length === rev.length && rev[0].v && rev.at(-1).v) {
    const [a, b] = [profit.series[0].v / rev[0].v, profit.series.at(-1).v / rev.at(-1).v];
    add("Profitability", `${profit.label} margin goes from ${pct(a)} to ${pct(b)}.`);
    if (b - a > 0.05) add("Profitability", `Margin widens by ${((b - a) * 100).toFixed(1)} percentage points. This is often where a valuation is too hopeful: name the driver.`, "warn");
    if (b < 0) add("Profitability", "Still loss making in the final year, so the terminal value rests on profits the forecast never shows.", "warn");
  }
  const losses = f.netIncome?.series.filter((p) => p.v < 0) ?? [];
  if (losses.length) add("Profitability", `${f.netIncome.label} is negative in ${losses.length} of ${f.netIncome.series.length} periods.`, "warn");

  // Cash flow and balance sheet
  const fcf = f.fcf?.series ?? [];
  if (fcf.length) {
    const neg = fcf.filter((p) => p.v < 0).length;
    add("Cash flow", `Free cash flow runs from ${money(fcf[0].v)} to ${money(fcf.at(-1).v)}${neg ? `, negative in ${neg} of ${fcf.length} periods` : ""}.`, neg ? "warn" : "info");
  }
  if (f.capex?.series.length && f.dep?.series.length) {
    const ratio = Math.abs(f.capex.series.at(-1).v) / Math.abs(f.dep.series.at(-1).v || 1);
    add("Reinvestment", `Final year capital expenditure is ${ratio.toFixed(1)} times depreciation.`);
    if (ratio < 1 && f.g?.value > 0) add("Reinvestment", "Spending less than depreciation cannot support perpetual growth: the asset base would shrink.", "warn");
  }
  if (f.cash?.series.some((p) => p.v < 0)) add("Balance sheet", "Cash turns negative in the forecast. The plan needs new borrowing or equity that the model does not show.", "warn");
  if (f.debt?.series.length && profit?.series.length && profit.series.at(-1).v > 0) {
    const lev = f.debt.series.at(-1).v / profit.series.at(-1).v;
    add("Balance sheet", `Final year debt is ${lev.toFixed(1)} times ${profit.label}.`, lev > 4 ? "warn" : "info");
  }

  // Valuation
  const wacc = f.wacc?.value;
  const g = f.g?.value;
  if (wacc !== undefined) {
    add("Discount rate", `Weighted average cost of capital is ${pct(wacc)}.`);
    if (wacc < 0.06 || wacc > 0.2) add("Discount rate", "That is outside the usual 6% to 20% range. Recheck beta, premiums and weights.", "warn");
  }
  if (wacc !== undefined && g !== undefined) {
    if (g >= wacc) add("Terminal value", `Terminal growth ${pct(g)} is not below the discount rate ${pct(wacc)}, so the terminal value is meaningless.`, "warn");
    else {
      add("Terminal value", `Terminal growth is ${pct(g)}, a spread of ${((wacc - g) * 100).toFixed(1)} percentage points under the discount rate.`);
      if (wacc - g < 0.03) add("Terminal value", "A spread under 3 percentage points makes the value swing sharply on small changes.", "warn");
      if (g > 0.06) add("Terminal value", "Perpetual growth above 6% implies the company eventually outgrows the economy.", "warn");
    }
  }
  if (f.ev && f.pvFcf?.series.length) {
    const explicit = f.pvFcf.series.reduce((s, p) => s + p.v, 0);
    const share = 1 - explicit / f.ev.value;
    add("Valuation", `Enterprise value ${money(f.ev.value)}: ${pct(1 - share)} from the forecast years, ${pct(share)} from the terminal value.`, share > 0.75 ? "warn" : "info");
    if (share > 0.75) add("Valuation", "More than three quarters sits beyond the forecast. Treat the sensitivity grid as the real answer, not the single figure.", "warn");
  }
  if (f.equity) add("Valuation", `Equity value is ${money(f.equity.value)}.`, f.equity.value < 0 ? "warn" : "info");
  if (f.perShare) {
    let text = `Value per share is ${money(f.perShare.value)}.`;
    if (f.price?.value > 0) text += ` Against a market price of ${money(f.price.value)} that is ${pct(Math.abs(f.perShare.value / f.price.value - 1))} ${f.perShare.value >= f.price.value ? "higher" : "lower"}.`;
    add("Valuation", text);
  }
  const missing = [["revenue", "revenue"], ["fcf", "free cash flow"], ["wacc", "discount rate"], ["g", "terminal growth"], ["ev", "enterprise value"]].filter(([k]) => !f[k]).map(([, n]) => n);
  if (missing.length) add("Coverage", `Not found by name, so not commented on: ${missing.join(", ")}.`);
  return out;
}

const REF = /(?:(?:'((?:[^']|'')+)'|([A-Za-z_]\w*))!)?\$?\b([A-Z]{1,3})\$?([1-9]\d*)(?::\$?([A-Z]{1,3})\$?([1-9]\d*))?(?![\w(])/g;
const colIndex = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** "Revenue (FY2027F) = Revenue (FY2026A) × (1 + Revenue growth (FY2027F))" for one cell. */
export function explainCell(book, sheetName, r, c) {
  const nameOf = (sheet, col, row) => {
    const model = book.find((s) => s.name === sheet)?.model;
    const address = colName(col) + (row + 1);
    if (!model) return address;
    const label = model.rows.find((x) => x.r + model.row0 === row)?.name;
    if (!label) return address;
    const i = col - model.col0;
    const period = model.periods.includes(col) ? model.grid.values.map((x) => String(x[i])).find((v) => /(19|20)\d{2}|^fy/i.test(v)) : "";
    return `${sheet === sheetName ? "" : `${sheet}: `}${label}${period ? ` (${period})` : ""}`;
  };
  const model = book.find((s) => s.name === sheetName)?.model;
  const formula = model?.grid.formulas[r - model.row0]?.[c - model.col0];
  const value = model?.grid.values[r - model.row0]?.[c - model.col0];
  const target = nameOf(sheetName, c, r);
  if (formula === undefined || formula === "") return "This cell is empty.";
  if (typeof formula !== "string" || !formula.startsWith("=")) return `${target} is a typed input: ${formula}. Changing it changes everything that refers to it.`;
  const words = formula.slice(1)
    .replace(REF, (_, quoted, plain, c1, r1, c2, r2) => {
      const sheet = quoted?.replace(/''/g, "'") ?? plain ?? sheetName;
      const a = nameOf(sheet, colIndex(c1), r1 - 1);
      return c2 ? `[${a} through ${nameOf(sheet, colIndex(c2), r2 - 1)}]` : `[${a}]`;
    })
    .replace(/\*/g, " × ").replace(/\//g, " ÷ ").replace(/\+/g, " + ").replace(/([\]\d)%])-/g, "$1 − ");
  return `${target} = ${words}. Current result: ${typeof value === "number" ? money(+value.toFixed(4)) : value}.`;
}

import { readFileSync } from "node:fs";
import { cleanSymbol, companyModel, companySheets, screenerCompany } from "../public/excel/data.js";
import { parse } from "acorn";
import { describe, expect, it } from "vitest";
import { bundle, OUTPUT } from "./build-excel-addin.mjs";
import { analyze, audit, colName, colorOf, nudges, plan } from "../public/excel/engine.js";
import { buildTemplates } from "../public/excel/templates.js";
import { TOOLS, literal, parseRange, toolFor } from "../public/excel/functions.js";
import { comment, explainCell, readBook } from "../public/excel/explain.js";

// Minimal evaluator for the formulas the templates emit.
function book(sheets) {
  const byName = Object.fromEntries(sheets.map((s) => [s.name, s.rows.map((r) => r.cells)]));
  const memo = new Map();
  const get = (sheet, col, row) => {
    const id = `${sheet}!${col}${row}`;
    if (memo.has(id)) {
      if (memo.get(id) === "busy") throw new Error(`circular reference at ${id}`);
      return memo.get(id);
    }
    if (!byName[sheet]) throw new Error(`no sheet ${sheet}`);
    memo.set(id, "busy");
    const raw = byName[sheet][row - 1]?.[col.charCodeAt(0) - 65] ?? "";
    const value = typeof raw === "string" && raw.startsWith("=") ? run(sheet, raw.slice(1)) : raw === "" ? 0 : raw;
    memo.set(id, value);
    return value;
  };
  const range = (sheet, c1, r1, c2, r2) => {
    const out = [];
    for (let c = c1.charCodeAt(0); c <= c2.charCodeAt(0); c++) for (let r = r1; r <= r2; r++) out.push(get(sheet, String.fromCharCode(c), r));
    return out;
  };
  const fns = {
    SUM: (...a) => a.flat().reduce((x, y) => x + y, 0),
    MAX: (...a) => Math.max(...a.flat()), MIN: (...a) => Math.min(...a.flat()), ROUND: (x, d) => +x.toFixed(d),
    IF: (c, a, b) => (c ? a : b),
    AVERAGE: (a) => a.reduce((x, y) => x + y, 0) / a.length,
    MEDIAN: (a) => { const s = [...a].sort((x, y) => x - y); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; },
    NPV: (rate, flows) => flows.reduce((s, v, i) => s + v / (1 + rate) ** (i + 1), 0),
  };
  function run(sheet, f) {
    const js = f
      .replace(/(\d+(?:\.\d+)?)%/g, "($1/100)")
      .replace(/(?:'([^']+)'!)?\$?\b([A-Z])\$?(\d+)(?::\$?([A-Z])\$?(\d+))?(?![A-Za-z(])/g, (_, s, c, r, c2, r2) => {
        const on = JSON.stringify(s ?? sheet);
        return c2 ? `range(${on},"${c}",${r},"${c2}",${r2})` : `get(${on},"${c}",${r})`;
      })
      .replace(/\^/g, "**")
      .replace(/--/g, "- -");
    return new Function("get", "range", ...Object.keys(fns), `return ${js}`)(get, range, ...Object.values(fns));
  }
  return (sheet, ref) => get(sheet, ref.match(/^[A-Z]/)[0], +ref.slice(1));
}
/** Computed grid of every sheet, as Excel would report it. */
function computed(sheets) {
  const get = book(sheets);
  return sheets.map((s) => {
    const width = Math.max(2, ...s.rows.map((r) => r.cells.length));
    const formulas = s.rows.map((r) => Array.from({ length: width }, (_, c) => r.cells[c] ?? ""));
    const values = formulas.map((row, r) => row.map((f, c) => (typeof f === "string" && f.startsWith("=") ? get(s.name, colName(c) + (r + 1)) : f)));
    return { name: s.name, formulas, values };
  });
}
const rowOf = (sheet, label) => {
  const i = sheet.rows.findIndex((r) => r.cells[0] === label);
  if (i < 0) throw new Error(`no row ${label} on ${sheet.name}`);
  return i + 1;
};

const gridOf = (values, formulas = values) => ({ values, formulas, formulasR1C1: formulas, row0: 0, col0: 0 });
const model = () => analyze(gridOf([
  ["Line", "FY2026A", "FY2027F", "FY2028F"],
  ["Revenue", 1000, "", ""],
  ["Cost of goods sold", 600, "", ""],
  ["Gross profit", 400, "", ""],
  ["Accounts receivable", 100, "", ""],
]));
const formulas = (text) => plan(text, model()).cells.map((c) => c.f);

describe("plain English to formulas", () => {
  it("handles growth, share of, days, arithmetic, sum, flat and constants", () => {
    expect(formulas("revenue grows 10%")).toEqual(["=B2*(1+10%)", "=C2*(1+10%)"]);
    expect(formulas("cogs is 60% of sales")).toEqual(["=C2*60%", "=D2*60%"]);
    expect(formulas("gross profit = revenue - cost of goods sold")).toEqual(["=C2-C3", "=D2-D3"]);
    expect(formulas("receivables is 45 days of revenue")).toEqual(["=C2*45/365", "=D2*45/365"]);
    expect(formulas("gross profit is sum of revenue to cost of goods sold")).toEqual(["=SUM(C2:C3)", "=D2:D3"].map((f, i) => (i ? "=SUM(D2:D3)" : f)));
    expect(formulas("revenue stays flat")).toEqual(["=B2", "=C2"]);
    expect(formulas("revenue is 1,200")).toEqual([1200, 1200]);
  });
  it("asks a multiple-choice question instead of guessing", () => {
    const q = plan("profit grows 5%", model());
    expect(q.kind).toBe("ask");
    expect(q.options[0].command).toBe("Gross profit grows 5%");
    expect(plan("revenue 8% please", model()).kind).toBe("ask");
    expect(plan(plan("revenue 8% please", model()).options[0].command, model()).kind).toBe("formulas");
  });
  it("refuses circular references", () => {
    expect(plan("revenue = revenue + 5", model()).kind).toBe("error");
  });
  it("counts overwritten cells and lists what to fill next", () => {
    expect(plan("revenue grows 10%", model()).overwrite).toBe(0);
    expect(nudges(model())).toContain("Revenue");
  });
});

describe("audit", () => {
  it("finds typed numbers, broken patterns, errors and imbalance", () => {
    const values = [["Line", "FY2026A", "FY2027F", "FY2028F", "FY2029F"], ["Revenue", 1, 2, 3, 9], ["Balance check", 0, 0, 5, "#REF!"]];
    const f = [values[0], ["Revenue", 1, "=RC[-1]+1", "=RC[-1]+1", 9], ["Balance check", 0, 0, 5, "=#REF!"]];
    const issues = audit(analyze(gridOf(values, f)));
    expect(issues.find((i) => i.cell === "E2").fix.r1c1).toBe("=RC[-1]+1");
    expect(issues.some((i) => i.cell === "D3" && /does not balance/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.cell === "E3" && /#REF!/.test(i.message))).toBe(true);
  });
});

describe("model pack", () => {
  let cache;
  const pack = () => {
    if (!cache) {
      const sheets = buildTemplates("full", ["WACC"]);
      const get = book(sheets);
      const by = Object.fromEntries(sheets.map((s) => [s.name, s]));
      cache = { sheets, get, by, at: (sheet, label, col = "B") => get(sheet, col + rowOf(by[sheet], label)) };
    }
    return cache;
  };

  it("has every requested tab and never reuses a name", () => {
    expect(pack().sheets.map((s) => s.name)).toEqual(["Cover", "Executive Summary", "Assumptions", "Historicals", "Revenue Schedule", "Cost Schedule", "Three Statements", "Working Capital", "PPE Schedule", "UFCF", "WACC 2", "DCF", "Sensitivities", "Sources and Uses", "PPA", "Debt Schedule", "Returns"]);
  });
  it("every formula in every pack calculates without circularity", () => {
    for (const kind of ["three", "dcf", "lbo", "full"]) {
      for (const s of computed(buildTemplates(kind))) {
        for (const v of s.values.flat()) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
      }
    }
  });
  it("balances in every year", () => {
    for (const c of ["B", "C", "D", "E", "F", "G", "H", "I"]) expect(pack().at("Three Statements", "Balance check", c)).toBeCloseTo(0, 8);
  });
  it("calculates cost of capital with debt taken from the balance sheet", () => {
    const expected = (1500 / 1800) * (0.07 + 1.1 * 0.06) + (300 / 1800) * 0.09 * 0.75;
    expect(pack().at("WACC 2", "Weighted average cost of capital")).toBeCloseTo(expected, 10);
  });
  it("sensitivity centre equals the value per share", () => {
    const { by, get, at } = pack();
    const top = by.Sensitivities.rows.findIndex((r) => r.style === "gridTop") + 1;
    expect(get("Sensitivities", `D${top + 3}`)).toBeCloseTo(at("DCF", "Value per share"), 8);
  });
  it("funds the buyout exactly and allocates the whole price", () => {
    const { at } = pack();
    expect(at("Sources and Uses", "Sources less uses")).toBe(0);
    expect(at("PPA", "Goodwill") + at("PPA", "Fair value of net assets")).toBeCloseTo(at("PPA", "Equity purchase price"), 8);
  });
  it("repays debt, keeps minimum cash and reports returns", () => {
    const { by, get, at } = pack();
    for (const c of ["E", "F", "G", "H", "I"]) {
      expect(at("Debt Schedule", "Funding shortfall below minimum cash", c)).toBeCloseTo(0, 8);
      expect(at("Debt Schedule", "Cash balance after debt service", c)).toBeGreaterThanOrEqual(50 - 1e-9);
      expect(at("Debt Schedule", "Senior debt closing", c)).toBeLessThan(at("Debt Schedule", "Senior debt opening", c));
    }
    const moic = at("Returns", "Money multiple");
    expect(moic).toBeGreaterThan(1);
    expect(at("Returns", "Internal rate of return")).toBeCloseTo(moic ** 0.2 - 1, 10);
    const top = by.Returns.rows.findIndex((r) => r.style === "gridTop") + 1;
    expect(get("Returns", `D${top + 3}`)).toBeCloseTo(at("Returns", "Internal rate of return"), 10);
  });
  it("is clean under its own audit", () => {
    for (const s of computed(pack().sheets)) expect(audit(analyze(gridOf(s.values, s.formulas))), s.name).toEqual([]);
  });
});

describe("colour standard", () => {
  it("follows the banking convention", () => {
    expect([colorOf(5), colorOf("=A1*2"), colorOf("='WACC'!B2"), colorOf("=[Book.xlsx]Sheet1!A1"), colorOf("=1/0", "#DIV/0!"), colorOf("Label")])
      .toEqual(["#0000FF", "#000000", "#008000", "#FF0000", "#FF0000", null]);
  });
});

// Standard valuation cases: same linked pack, different assumptions.
function valuation(inputs = {}) {
  const sheets = buildTemplates("dcf");
  const set = (sheet, label, v, from, to) => {
    const s = sheets.find((x) => x.name === sheet);
    const cells = s.rows[rowOf(s, label) - 1].cells;
    cells.fill(v, from, to ?? cells.length);
  };
  const drivers = { rateOfGrowth: "Sales volume growth", cogsPct: "Cost of goods sold as share of revenue", capexPct: "Capital expenditure as share of revenue" };
  for (const [key, v] of Object.entries(inputs)) {
    if (key === "g") set("DCF", "Terminal growth rate", v, 1, 2);
    else set("Assumptions", drivers[key], v, 4);
  }
  return readBook(computed(sheets).map((s) => ({ name: s.name, grid: gridOf(s.values, s.formulas) })));
}
const warnings = (inputs) => comment(valuation(inputs)).filter((c) => c.level === "warn").map((c) => c.text).join(" | ");
const everything = (inputs) => comment(valuation(inputs)).map((c) => c.text).join(" | ");

describe("commentary on standard valuation cases", () => {
  it("stable company: reads growth, discount rate, terminal value and value per share", () => {
    const text = everything({});
    for (const part of [/10\.0% compound/, /cost of capital is/, /from the terminal value/, /Value per share is/]) expect(text).toMatch(part);
    expect(text).not.toMatch(/Not found by name/);
  });
  it("flags hyper growth", () => expect(warnings({ rateOfGrowth: 0.35 })).toMatch(/above 20% a year/));
  it("loss making", () => expect(warnings({ cogsPct: 0.9 })).toMatch(/negative/));
  it("capital heavy", () => expect(warnings({ capexPct: 0.45 })).toMatch(/Free cash flow|Cash turns negative/));
  it("under-investment with growth", () => expect(warnings({ capexPct: 0.01 })).toMatch(/less than depreciation/));
  it("impossible terminal growth", () => expect(warnings({ g: 0.2 })).toMatch(/meaningless/));
  it("reads a differently labelled model", () => {
    const grid = gridOf([["Item", "FY2027F", "FY2028F"], ["Net sales", 100, 150], ["FCFF", 10, -5], ["Discount rate", 0.11, ""], ["Terminal growth", 0.05, ""]]);
    const text = comment(readBook([{ name: "DCF", grid }])).map((c) => c.text).join(" ");
    expect(text).toMatch(/50\.0% compound/);
    expect(text).toMatch(/negative in 1 of 2/);
    expect(text).toMatch(/Not found by name.*enterprise value/);
  });
  it("explains a cell in words", () => {
    const b = valuation();
    const rowIn = (sheet, name) => b.find((x) => x.name === sheet).model.rows.find((r) => r.name === name).r;
    expect(explainCell(b, "Revenue Schedule", rowIn("Revenue Schedule", "Units sold"), 4)).toMatch(/^Units sold \(FY2027F\) = \[Units sold \(FY2026A\)\] × \(1 \+ \[Assumptions: Sales volume growth \(FY2027F\)\]\)/);
    expect(explainCell(b, "DCF", rowIn("DCF", "Net debt"), 1)).toMatch(/\[Three Statements: Debt \(FY2026A\)\]/);
  });
});

describe("fill suggestions", () => {
  const sheet = (rows) => analyze({ values: rows, formulas: rows, formulasR1C1: rows, row0: 0, col0: 0 });
  it("never offers to spread a single typed input across the years", () => {
    const m = sheet([["Line", "FY2025A", "FY2026A", "FY2027F"], ["Discount rate", 0.12, "", ""], ["Revenue", 90, 100, ""]]);
    expect(nudges(m)).toEqual(["Revenue"]);
  });
});

describe("merger, comparables, bank and insurer", () => {
  const value = (kind, sheet, label) => {
    const sheets = buildTemplates(kind);
    const rows = sheets.find((s) => s.name === sheet).rows;
    return book(sheets)(sheet, "B" + (rows.findIndex((r) => r.cells[0] === label) + 1));
  };
  it("works out accretion, with the grid centre equal to the headline", () => {
    const sheets = buildTemplates("merger");
    const rows = sheets.find((s) => s.name === "Merger").rows;
    const headline = value("merger", "Merger", "Accretion or dilution");
    expect(headline).toBeCloseTo((1500 + 300 + (50 - 2060 * 0.09) * 0.75) / (200 + 30) / 7.5 - 1, 8);
    // The third of five grid rows and columns is the deal as typed.
    const top = rows.findIndex((r) => r.cells[0] === "Premium and cash share");
    expect(book(sheets)("Merger", "D" + (top + 4))).toBeCloseTo(headline, 8);
  });
  it("values a company from the peer median", () => {
    expect(value("comps", "Comparable Companies", "Using price to earnings")).toBeGreaterThan(0);
  });
  it("balances the bank and computes the insurer combined ratio", () => {
    expect(value("bank", "Bank", "Balance check")).toBe(0);
    expect(value("bank", "Bank", "Net interest income")).toBe(540);
    expect(value("insurer", "Insurer", "Combined ratio")).toBeCloseTo(2900 / 4050 + 1100 / 4250, 8);
  });
});

describe("company data from Market Intelligence", () => {
  const col = (key) => ({ key, label: key.replace("20", ""), periodKind: "annual" });
  const rows = (o) => Object.entries(o).map(([tag, v]) => ({ tag, label: tag, kind: "item", unit: "cr", values: { FY2025: v[0], FY2026: v[1] } }));
  const both = (o) => ({ annuals: rows(o), quarters: [] });
  const fin = {
    symbol: "TEST", companyName: "=Test Limited", layout: "general", annuals: [col("FY2025"), col("FY2026")], quarters: [],
    pl: both({ RevenueFromOperations: [900, 1000], CostOfMaterialsConsumed: [500, 550], FinanceCosts: [20, 22], DepreciationDepletionAndAmortisationExpense: [30, 35], Expenses: [700, 760], TaxExpense: [40, 48], PaidUpValueOfEquityShareCapital: [100, 100], FaceValueOfEquityShareCapital: [10, 10] }),
    bs: both({ Assets: [1500, 1700], Equity: [800, 900], CashAndCashEquivalents: [100, 120], Inventories: [90, 100], PropertyPlantAndEquipment: [700, 780], BorrowingsNoncurrent: [300, 320], TradePayablesCurrent: [80, 90], EquityShareCapital: [100, 100] }),
    cf: both({ PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities: [-60, -80] }),
  };
  const quote = { points: [{ date: "2026-12-23", value: 250 }] };
  const macro = { fetchedAt: "2026-12-23T00:00:00Z", sections: { rates: { metrics: [{ id: "gsec10y_live", label: "Ten year yield", value: 7.2, unit: "%" }] } } };
  const build = () => {
    const model = companyModel(fin, quote, macro, "MI Model Feed");
    return buildTemplates(model.kind, ["MI Model Feed"], model).concat(model.sheets);
  };
  it("feeds reported figures into a balanced model with no errors", () => {
    const sheets = computed(build());
    for (const s of sheets) for (const v of s.values.flat()) if (typeof v === "number") expect(Number.isFinite(v), s.name).toBe(true);
    const three = sheets.find((s) => s.name === "Three Statements");
    const at = (label) => three.values.find((r) => r[0] === label);
    expect(at("Revenue").slice(2, 4)).toEqual([900, 1000]);
    for (const v of at("Balance check").slice(2)) expect(Math.abs(v)).toBeLessThan(0.001);
    const dcf = sheets.find((s) => s.name === "DCF");
    expect(dcf.values.find((r) => r[0] === "Current share price")[1]).toBe(250);
  });
  it("never lets feed text become a formula, and refuses odd symbols", () => {
    const names = companySheets(fin, quote, macro).map((s) => s.rows[0].cells[0]);
    expect(names.filter((n) => n.startsWith("="))).toEqual([]);
    expect(cleanSymbol(" reliance ")).toBe("RELIANCE");
    expect(cleanSymbol("a/b?c=1")).toBeNull();
  });
});

describe("ten year history from a Screener export", () => {
  const years = Array.from({ length: 10 }, (_, i) => 2017 + i);
  // Excel date serial for 31 March of each year.
  const dates = ["Report Date", ...years.map((y) => Date.UTC(y, 2, 31) / 86400000 + 25569)];
  const line = (label, fn) => [label, ...years.map((_, i) => fn(i))];
  const data = [
    ["COMPANY NAME", "Test Limited"], ["Face Value", 10], ["Current Price", 500],
    ["PROFIT & LOSS"], dates, line("Sales", (i) => 1000 * 1.1 ** i), line("Raw Material Cost", (i) => 500 * 1.1 ** i), line("Depreciation", () => 40), line("Interest", () => 20), line("Tax", () => 50), line("Net profit", () => 150), line("Dividend Amount", () => 30),
    ["BALANCE SHEET"], dates, line("Equity Share Capital", () => 100), line("Reserves", (i) => 800 + 100 * i), line("Borrowings", () => 300), line("Total", (i) => 1500 + 100 * i), line("Net Block", (i) => 700 + 20 * i), line("Inventory", () => 100), line("Receivables", () => 120), line("Cash & Bank", () => 90),
    ["CASH FLOW:"], dates, line("Cash from Operating Activity", () => 200),
  ];
  it("reads ten years and builds a balanced model from averages", () => {
    const { fin, quote } = screenerCompany(data);
    expect(fin.annuals.map((y) => y.key)).toEqual(years.map((y) => `FY${y}`));
    const model = companyModel(fin, quote, null, "MI Model Feed");
    const sheets = computed(buildTemplates(model.kind, ["MI Model Feed"], model).concat(model.sheets));
    const three = sheets.find((s) => s.name === "Three Statements");
    for (const v of three.values.find((r) => r[0] === "Balance check").slice(1)) expect(Math.abs(v)).toBeLessThan(0.001);
    const feed = sheets.find((s) => s.name === "MI Model Feed").values;
    expect(feed.find((r) => r[0] === "Sales volume growth")[1]).toBeCloseTo(0.1, 3);
    expect(companySheets(fin, quote, null)[0].rows[0].cells).toHaveLength(11);
  });
  it("refuses a sheet that is not an export", () => {
    expect(() => screenerCompany([["hello", 1]])).toThrow("Screener export");
  });
});

describe("guided Excel tools", () => {
  const run = (id, values, extra) => TOOLS.find((t) => t.id === id).build(values, extra).cells;
  const first = (id, values, extra) => run(id, values, extra)[0].f;

  it("writes each function, locking lookup tables when filled down", () => {
    expect(run("if", { test: "B2", op: ">", value: "100", yes: "High", no: "Low", into: "C2:C3" }).map((c) => c.f)).toEqual(['=IF(B2>100,"High","Low")', '=IF(B3>100,"High","Low")']);
    expect(first("sumif", { where: "A2:A9", match: "North", sum: "B2:B9", into: "D2" })).toBe('=SUMIF($A$2:$A$9,"North",$B$2:$B$9)');
    expect(first("sumifs", { sum: "C2:C9", where1: "A2:A9", match1: "North", where2: "B2:B9", match2: ">100", into: "E2" })).toBe('=SUMIFS($C$2:$C$9,$A$2:$A$9,"North",$B$2:$B$9,">100")');
    expect(first("vlookup", { key: "A2", table: "F2:H9", col: "2", into: "B2" })).toBe("=VLOOKUP(A2,$F$2:$H$9,2,FALSE)");
    expect(first("hlookup", { key: "A2", table: "B1:F4", row: "3", into: "B9" })).toBe("=HLOOKUP(A2,$B$1:$F$4,3,FALSE)");
    expect(first("choose", { pick: "B1", options: "B3, B4", into: "B9" })).toBe("=CHOOSE($B$1,B3,B4)");
    expect(first("join", { parts: "A2, B2", sep: "space", into: "C2" })).toBe('=A2&" "&B2');
  });
  it("uses INDEX and MATCH where XLOOKUP does not exist", () => {
    const v = { key: "A2", find: "F2:F9", give: "H2:H9", missing: "None", into: "B2" };
    expect(first("xlookup", v)).toBe('=XLOOKUP(A2,$F$2:$F$9,$H$2:$H$9,"None")');
    expect(first("xlookup", v, { xlookup: false })).toBe('=IFERROR(INDEX($H$2:$H$9,MATCH(A2,$F$2:$F$9,0)),"None")');
  });
  it("transposes with live links, fills down and protects formulas", () => {
    expect(run("transpose", { from: "A1:B1", into: "A3" })).toEqual([{ r: 2, c: 0, f: "=A1" }, { r: 3, c: 0, f: "=B1" }]);
    expect(run("fill", { cells: "D2:D4" }, { r1c1At: () => "=RC[-1]*2" }).map((c) => [c.r, c.r1c1])).toEqual([[2, "=RC[-1]*2"], [3, "=RC[-1]*2"]]);
    expect(first("iferror", { cells: "D2", other: "0" }, { formulaAt: () => "=A2/B2" })).toBe("=IFERROR(A2/B2,0)");
  });
  it("rejects bad input instead of writing a broken formula", () => {
    expect(() => parseRange("hello")).toThrow();
    expect(() => parseRange("A1:Z9999")).toThrow(/too large/);
    expect(() => run("vlookup", { key: "A2", table: "F2:H9", col: "9", into: "B2" })).toThrow(/outside/);
    expect(() => run("transpose", { from: "A1:B2", into: "B2" })).toThrow(/overwrite/);
    expect(literal('say "hi"')).toBe('"say ""hi"""');
  });
  it("opens a tool from a sentence without hijacking modelling instructions", () => {
    expect(toolFor("vlookup").id).toBe("vlookup");
    expect(toolFor("sum ifs by region").id).toBe("sumifs");
    expect(toolFor("make a data table").id).toBe("datatable");
    expect(toolFor("add data bars").id).toBe("databars");
    expect(toolFor("revenue grows 10%")).toBeNull();
    expect(toolFor("gross profit = revenue - cost of goods sold")).toBeNull();
  });
});

describe("old Excel build", () => {
  const built = readFileSync(OUTPUT, "utf8");
  it("is current: rebuild with node scripts/build-excel-addin.mjs", async () => expect(built).toBe(await bundle()), 60000);
  it("is plain ECMAScript 5, which Internet Explorer 11 can read", () => expect(() => parse(built, { ecmaVersion: 5 })).not.toThrow());
});

describe("Mac installer download", () => {
  it("zips the current script, still executable", async () => {
    const { execFileSync } = await import("node:child_process");
    const { readFileSync } = await import("node:fs");
    const zip = "public/excel/install-mac.zip";
    expect(execFileSync("unzip", ["-p", zip], { encoding: "utf8" })).toBe(readFileSync("public/excel/install-mac.command", "utf8"));
    expect(execFileSync("unzip", ["-Z", zip], { encoding: "utf8" })).toMatch(/-rwx.*install-mac\.command/);
  });
});

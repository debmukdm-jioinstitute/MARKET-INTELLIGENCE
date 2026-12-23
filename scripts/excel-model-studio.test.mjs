import { describe, expect, it } from "vitest";
import { analyze, audit, colName, nudges, plan } from "../public/excel/engine.js";
import { buildTemplates } from "../public/excel/templates.js";

// Minimal evaluator for the formulas the templates emit.
function book(sheets) {
  const byName = Object.fromEntries(sheets.map((s) => [s.name, s.rows.map((r) => r.cells)]));
  const memo = new Map();
  const get = (sheet, ref) => {
    const id = `${sheet}!${ref}`;
    if (memo.has(id)) return memo.get(id);
    const [, col, row] = ref.match(/^([A-Z])(\d+)$/);
    const raw = byName[sheet][row - 1]?.[col.charCodeAt(0) - 65] ?? "";
    const value = typeof raw === "string" && raw.startsWith("=") ? run(sheet, raw.slice(1)) : raw === "" ? 0 : raw;
    memo.set(id, value);
    return value;
  };
  const range = (sheet, a, b) => {
    const out = [];
    for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) for (let r = +a.slice(1); r <= +b.slice(1); r++) out.push(get(sheet, String.fromCharCode(c) + r));
    return out;
  };
  const fns = {
    SUM: (...a) => a.flat().reduce((x, y) => x + y, 0),
    MAX: Math.max, MIN: Math.min, ROUND: (x, d) => +x.toFixed(d),
    IF: (c, a, b) => (c ? a : b),
    NPV: (rate, flows) => flows.reduce((s, v, i) => s + v / (1 + rate) ** (i + 1), 0),
  };
  function run(sheet, f) {
    const js = f
      .replace(/(\d+(?:\.\d+)?)%/g, "($1/100)")
      .replace(/(?:'([^']+)'!)?\$?([A-Z])\$?(\d+)(?::\$?([A-Z])\$?(\d+))?(?![A-Za-z(])/g, (_, s, c, r, c2, r2) =>
        c2 ? `range(${JSON.stringify(s ?? sheet)},"${c}${r}","${c2}${r2}")` : `get(${JSON.stringify(s ?? sheet)},"${c}${r}")`)
      .replace(/\^/g, "**");
    return new Function("get", "range", ...Object.keys(fns), `return ${js}`)(get, range, ...Object.values(fns));
  }
  return get;
}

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

describe("templates", () => {
  const sheets = buildTemplates("dcf", ["WACC"]);
  const [three, waccSheet, val] = sheets;
  const get = book(sheets);
  it("never reuses an existing sheet name", () => expect(waccSheet.name).toBe("WACC 2"));
  it("balances in every year", () => {
    for (const c of ["B", "C", "D", "E", "F", "G"]) expect(get(three.name, `${c}${three.rowOf.chk}`)).toBe(0);
  });
  it("calculates cost of capital", () => {
    const expected = (1500 / 1800) * (0.07 + 1.1 * 0.06) + (300 / 1800) * 0.09 * 0.75;
    expect(get(waccSheet.name, "B13")).toBeCloseTo(expected, 10);
  });
  it("sensitivity centre equals the value per share", () => {
    expect(get(val.name, "B16")).toBeGreaterThan(0);
    expect(get(val.name, "D21")).toBeCloseTo(get(val.name, "B16"), 8);
    expect(get(val.name, "D19")).toBeGreaterThan(get(val.name, "D23"));
  });
  it("has no clean-sheet audit issues", () => {
    const values = three.rows.map((r) => Array.from({ length: 7 }, (_, c) => (r.cells[c] === undefined ? "" : r.style === "header" || c === 0 || r.cells[c] === "" ? r.cells[c] : get(three.name, colName(c) + (three.rows.indexOf(r) + 1)))));
    expect(audit(analyze(gridOf(values))).length).toBe(0);
  });
});

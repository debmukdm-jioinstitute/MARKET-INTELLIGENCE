// Guided Excel tools: each one is a few labelled boxes that become a formula or a workbook action.
import { colName } from "./engine.js";

const LIMIT = 5000; // shortcut: one tool run touches at most 5,000 cells, raise if real sheets need more
const colIndex = (s) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const RANGE = /^(?:('(?:[^']|'')+'|[A-Za-z_]\w*)!)?\$?([A-Za-z]{1,3})\$?([1-9]\d*)(?::\$?([A-Za-z]{1,3})\$?([1-9]\d*))?$/;

/** "Sheet!A2:B5" to zero-based corners; throws a readable message otherwise. */
export function parseRange(text) {
  const m = String(text).trim().match(RANGE);
  if (!m) throw new Error(`“${text}” is not a cell or range. Use something like A2 or A2:A20.`);
  const [r1, c1] = [m[3] - 1, colIndex(m[2])];
  const [r2, c2] = m[4] ? [m[5] - 1, colIndex(m[4])] : [r1, c1];
  const box = { sheet: m[1] ?? "", r: Math.min(r1, r2), c: Math.min(c1, c2), rows: Math.abs(r2 - r1) + 1, cols: Math.abs(c2 - c1) + 1 };
  if (box.rows * box.cols > LIMIT) throw new Error(`That range is too large. Keep it under ${LIMIT.toLocaleString("en-US")} cells.`);
  return box;
}

const addr = (r, c, lock) => (lock ? `$${colName(c)}$${r + 1}` : colName(c) + (r + 1));
/** A range as written in a formula; `lock` pins it so it does not move when the formula is filled down. */
function ref(text, lock = true) {
  const b = parseRange(text);
  const first = addr(b.r, b.c, lock);
  const last = addr(b.r + b.rows - 1, b.c + b.cols - 1, lock);
  return `${b.sheet ? `${b.sheet}!` : ""}${first === last ? first : `${first}:${last}`}`;
}

/** What the user typed as a value: a cell, a number, or otherwise plain text in quotes. */
export function literal(text) {
  const t = String(text).trim();
  if (RANGE.test(t)) return ref(t, false);
  if (/^-?\d+(\.\d+)?%?$/.test(t)) return t;
  return `"${t.replace(/"/g, '""')}"`;
}
/** A SUMIF criterion: ">100", "North" or a cell. */
const criterion = (text) => (/^(<>|>=|<=|>|<|=)/.test(text.trim()) ? `"${text.trim().replace(/"/g, '""')}"` : literal(text));
const positive = (text, name) => {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number of 1 or more.`);
  return n;
};

/** One formula per destination cell; `make(row offset)` returns it. */
function down(target, make) {
  const b = parseRange(target);
  return { cells: Array.from({ length: b.rows }, (_, i) => ({ r: b.r + i, c: b.c, f: make(i) })) };
}
/** A cell reference that moves down with each filled row. */
const row = (text, i) => {
  if (!RANGE.test(text.trim())) return literal(text);
  const b = parseRange(text);
  return `${b.sheet ? `${b.sheet}!` : ""}${addr(b.r + i, b.c)}`;
};
const into = ["into", "Write result into (cell, or range to fill down)", "D2"];

export const TOOLS = [
  { id: "if", label: "IF", words: /\bif function\b|^if\b/i, fields: [["test", "Cell to test", "B2"], ["op", "Comparison (>, <, =, >=, <=, <>)", ">"], ["value", "Compare with", "100"], ["yes", "Result when true", "High"], ["no", "Result when false", "Low"], into],
    build: (v) => {
      if (!/^(<>|>=|<=|>|<|=)$/.test(v.op.trim())) throw new Error("The comparison must be one of > < = >= <= <>.");
      return down(v.into, (i) => `=IF(${row(v.test, i)}${v.op.trim()}${literal(v.value)},${literal(v.yes)},${literal(v.no)})`);
    } },
  { id: "sumif", label: "SUMIF", words: /\bsum ?if\b(?!s)/i, fields: [["where", "Range to test", "A2:A20"], ["match", "Condition (text, >100, or a cell)", "North"], ["sum", "Range to add up", "B2:B20"], into],
    build: (v) => down(v.into, (i) => `=SUMIF(${ref(v.where)},${RANGE.test(v.match.trim()) ? row(v.match, i) : criterion(v.match)},${ref(v.sum)})`) },
  { id: "sumifs", label: "SUMIFS", words: /\bsum ?ifs\b/i, fields: [["sum", "Range to add up", "C2:C20"], ["where1", "First range to test", "A2:A20"], ["match1", "First condition", "North"], ["where2", "Second range to test", "B2:B20"], ["match2", "Second condition", ">100"], into],
    build: (v) => down(v.into, (i) => `=SUMIFS(${ref(v.sum)},${ref(v.where1)},${RANGE.test(v.match1.trim()) ? row(v.match1, i) : criterion(v.match1)},${ref(v.where2)},${RANGE.test(v.match2.trim()) ? row(v.match2, i) : criterion(v.match2)})`) },
  { id: "vlookup", label: "VLOOKUP", words: /\bv ?lookup\b/i, fields: [["key", "Value to look up", "A2"], ["table", "Table (first column holds the value)", "F2:H20"], ["col", "Column number to return", "2"], into],
    build: (v) => {
      const col = positive(v.col, "The column number");
      if (col > parseRange(v.table).cols) throw new Error("The column number is outside the table.");
      return down(v.into, (i) => `=VLOOKUP(${row(v.key, i)},${ref(v.table)},${col},FALSE)`);
    } },
  { id: "hlookup", label: "HLOOKUP", words: /\bh ?lookup\b/i, fields: [["key", "Value to look up", "A2"], ["table", "Table (first row holds the value)", "B1:F4"], ["row", "Row number to return", "2"], into],
    build: (v) => {
      const n = positive(v.row, "The row number");
      if (n > parseRange(v.table).rows) throw new Error("The row number is outside the table.");
      return down(v.into, (i) => `=HLOOKUP(${row(v.key, i)},${ref(v.table)},${n},FALSE)`);
    } },
  { id: "xlookup", label: "XLOOKUP", words: /\bx ?lookup\b/i, fields: [["key", "Value to look up", "A2"], ["find", "Range to search", "F2:F20"], ["give", "Range to return", "H2:H20"], ["missing", "Result when not found", "Not found"], into],
    // Excel 2016 and 2019 have no XLOOKUP, so they get the same result from INDEX and MATCH.
    build: (v, { xlookup = true } = {}) => down(v.into, (i) => (xlookup
      ? `=XLOOKUP(${row(v.key, i)},${ref(v.find)},${ref(v.give)},${literal(v.missing)})`
      : `=IFERROR(INDEX(${ref(v.give)},MATCH(${row(v.key, i)},${ref(v.find)},0)),${literal(v.missing)})`)) },
  { id: "iferror", label: "IFERROR", words: /\bif ?error\b/i, fields: [["cells", "Formulas to protect", "D2:D20"], ["other", "Show this instead of an error", "0"]],
    build: (v, { formulaAt }) => {
      const b = parseRange(v.cells);
      const cells = [];
      for (let i = 0; i < b.rows; i++) for (let j = 0; j < b.cols; j++) {
        const f = formulaAt(b.r + i, b.c + j);
        if (typeof f === "string" && f.startsWith("=") && !/^=IFERROR\(/i.test(f)) cells.push({ r: b.r + i, c: b.c + j, f: `=IFERROR(${f.slice(1)},${literal(v.other)})` });
      }
      if (!cells.length) throw new Error("There are no unprotected formulas in that range.");
      return { cells };
    } },
  { id: "choose", label: "CHOOSE (scenario switch)", words: /\bchoose\b|\bscenario\b/i, fields: [["pick", "Cell holding the scenario number", "B1"], ["options", "Choices, separated by commas", "B3, B4, B5"], into],
    build: (v) => {
      const options = v.options.split(",").map((o) => o.trim()).filter(Boolean);
      if (options.length < 2) throw new Error("Give at least two choices.");
      return down(v.into, () => `=CHOOSE(${ref(v.pick)},${options.map(literal).join(",")})`);
    } },
  { id: "join", label: "Join text", words: /\bjoin\b|\bconcat/i, fields: [["parts", "First cells to join, separated by commas", "A2, B2"], ["sep", "Put between them", "space"], into],
    build: (v) => {
      const sep = v.sep.trim().toLowerCase() === "space" || v.sep === "" ? " " : v.sep;
      const parts = v.parts.split(",").map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) throw new Error("Give at least two cells to join.");
      return down(v.into, (i) => "=" + parts.map((p) => row(p, i)).join(`&"${sep.replace(/"/g, '""')}"&`));
    } },
  { id: "fill", label: "Fill down or across", words: /\bfill\b/i, fields: [["cells", "Range whose first cell is copied", "D2:D20"]],
    build: (v, { r1c1At }) => {
      const b = parseRange(v.cells);
      const first = r1c1At(b.r, b.c);
      if (first === "" || first === undefined) throw new Error("The first cell of that range is empty.");
      const cells = [];
      for (let i = 0; i < b.rows; i++) for (let j = 0; j < b.cols; j++) if (i || j) cells.push({ r: b.r + i, c: b.c + j, r1c1: first });
      return { cells };
    } },
  { id: "transpose", label: "Transpose (linked)", words: /\btranspose\b/i, fields: [["from", "Range to turn", "A1:D3"], ["into", "Top left cell of the result", "F1"]],
    build: (v) => {
      const a = parseRange(v.from);
      const t = parseRange(v.into);
      const cells = [];
      for (let i = 0; i < a.rows; i++) for (let j = 0; j < a.cols; j++) cells.push({ r: t.r + j, c: t.c + i, f: `=${a.sheet ? `${a.sheet}!` : ""}${addr(a.r + i, a.c + j)}` });
      if (!a.sheet && cells.some((x) => x.r >= a.r && x.r < a.r + a.rows && x.c >= a.c && x.c < a.c + a.cols)) throw new Error("The result would overwrite the range being turned. Pick a cell outside it.");
      return { cells };
    } },

  // Workbook actions. `need` is the Excel interface version; `run` returns how to undo it.
  { id: "sort", label: "Sort", words: /\bsort/i, need: "1.2", fields: [["cells", "Range without headings", "A2:C20"], ["col", "Sort by column number", "1"], ["order", "Order: ascending or descending", "ascending"]],
    check: (v) => { if (positive(v.col, "The column number") > parseRange(v.cells).cols) throw new Error("The column number is outside the range."); },
    run: (sheet, v) => {
      const range = sheet.getRange(ref(v.cells, false));
      range.sort.apply([{ key: Number(v.col) - 1, ascending: !/^d/i.test(v.order.trim()) }]);
    }, restores: "cells" },
  { id: "filter", label: "Filter", words: /\bfilter/i, need: "1.9", fields: [["cells", "Range including headings", "A1:C20"]],
    check: (v) => parseRange(v.cells),
    run: (sheet, v) => { sheet.autoFilter.apply(ref(v.cells, false)); return (s) => s.autoFilter.remove(); } },
  { id: "group", label: "Group rows", words: /\bgroup/i, need: "1.10", fields: [["cells", "Rows to group, for example A3:A8", "A3:A8"]],
    check: (v) => parseRange(v.cells),
    run: (sheet, v) => {
      sheet.getRange(ref(v.cells, false)).group("ByRows");
      return (s) => s.getRange(ref(v.cells, false)).ungroup("ByRows");
    } },
  { id: "validation", label: "Data validation list", words: /\bvalidation\b|\bdrop ?down\b/i, need: "1.8", fields: [["cells", "Cells that get a drop down", "B2:B20"], ["list", "Choices, separated by commas, or a range", "Base, Upside, Downside"]],
    check: (v) => { parseRange(v.cells); if (!v.list.trim()) throw new Error("Give the choices."); },
    run: (sheet, v) => {
      const source = RANGE.test(v.list.trim()) ? `=${ref(v.list)}` : v.list.split(",").map((s) => s.trim()).filter(Boolean).join(",");
      const validation = sheet.getRange(ref(v.cells, false)).dataValidation;
      validation.clear();
      validation.rule = { list: { inCellDropDown: true, source } };
      return (s) => s.getRange(ref(v.cells, false)).dataValidation.clear();
    } },
  { id: "highlight", label: "Highlight cells rule", words: /\bhighlight|\bconditional format/i, need: "1.6", fields: [["cells", "Cells to check", "B2:B20"], ["rule", "Rule: greater than, less than or equal to", "greater than"], ["value", "Number", "100"]],
    check: (v) => {
      parseRange(v.cells);
      if (!/^(greater than|less than|equal to)$/i.test(v.rule.trim())) throw new Error("The rule must be greater than, less than or equal to.");
      if (!Number.isFinite(Number(v.value))) throw new Error("The value must be a number.");
    },
    run: (sheet, v) => conditional(sheet, v.cells, "CellValue", (format) => {
      format.cellValue.format.fill.color = "#FFC7CE";
      format.cellValue.format.font.color = "#9C0006";
      format.cellValue.rule = { formula1: `=${Number(v.value)}`, operator: { "greater than": "GreaterThan", "less than": "LessThan", "equal to": "EqualTo" }[v.rule.trim().toLowerCase()] };
    }) },
  { id: "databars", label: "Data bars", words: /\bdata ?bars?\b/i, need: "1.6", fields: [["cells", "Cells", "B2:B20"]],
    check: (v) => parseRange(v.cells), run: (sheet, v) => conditional(sheet, v.cells, "DataBar", () => {}) },
  { id: "icons", label: "Icon sets", words: /\bicons?\b/i, need: "1.6", fields: [["cells", "Cells", "B2:B20"]],
    check: (v) => parseRange(v.cells), run: (sheet, v) => conditional(sheet, v.cells, "IconSet", (format) => { format.iconSet.style = "ThreeArrows"; }) },
];

// Adds one conditional format and undoes only that one, leaving the user's own rules alone.
function conditional(sheet, cells, type, set) {
  const format = sheet.getRange(ref(cells, false)).conditionalFormats.add(type);
  set(format);
  format.load("id");
  return (s) => s.getRange(ref(cells, false)).conditionalFormats.getItem(format.id).delete();
}

/** The tool a sentence is asking for, if it names one. "Data table" opens sensitivity analysis instead. */
export function toolFor(text) {
  if (/\bdata ?table\b/i.test(text)) return { id: "datatable" };
  if (/\bsum ?ifs\b/i.test(text)) return TOOLS.find((t) => t.id === "sumifs");
  // A sentence with "=" or "is" is a modelling instruction, not a request for a tool.
  if (/=|\b(is|grows|stays)\b/i.test(text)) return null;
  return TOOLS.find((t) => t.words.test(text)) ?? null;
}

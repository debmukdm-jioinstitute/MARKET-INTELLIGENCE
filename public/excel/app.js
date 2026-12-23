// Excel glue for the task pane. All decisions live in engine.js and templates.js.
import { analyze, audit, colName, findRow, nudges, plan, steps } from "./engine.js";
import { buildTemplates } from "./templates.js";
import { comment, explainCell, readBook } from "./explain.js";

const $ = (id) => document.getElementById(id);
const history = []; // [{ sheet, cells: [{ r, c, f }] }] previous contents, for undo
const a1 = (r, c) => colName(c) + (r + 1);

function el(tag, text, props = {}) {
  return Object.assign(document.createElement(tag), { textContent: text }, props);
}
function show(...nodes) { $("out").replaceChildren(...nodes); }
const say = (text, cls = "") => show(el("p", text, { className: cls }));
const button = (text, onclick, className = "") => el("button", text, { onclick, className });

// Excel 2016 without updates only has ExcelApi 1.1; newer calls are skipped there.
const supports = (v) => window.Office?.context?.requirements?.isSetSupported("ExcelApi", v) ?? true;
const usedRange = (sheet) => (supports("1.2") ? sheet.getUsedRange(true) : sheet.getUsedRange());
function setWidth(range, width) {
  if (supports("1.2")) range.format.columnWidth = width;
}

// Every Excel action goes through here so failures are always shown to the user.
async function excel(work) {
  if (!window.Excel || !supports("1.1")) return say("Open this panel inside Microsoft Excel 2016 or later to use it.", "bad");
  try {
    return await window.Excel.run(work);
  } catch (e) {
    say(`Excel could not do that: ${e.message}`, "bad");
  }
}

async function readSheet(ctx) {
  const sheet = ctx.workbook.worksheets.getActiveWorksheet();
  const used = usedRange(sheet);
  sheet.load("name");
  used.load("values,formulas,formulasR1C1,rowIndex,columnIndex");
  await ctx.sync();
  const model = analyze({ values: used.values, formulas: used.formulas, formulasR1C1: used.formulasR1C1, row0: used.rowIndex, col0: used.columnIndex });
  return { sheet, model };
}

/** Writes cells on one sheet, remembering what was there. */
async function write(sheetName, cells) {
  await excel(async (ctx) => {
    const sheet = ctx.workbook.worksheets.getItem(sheetName);
    const ranges = cells.map(({ r, c }) => sheet.getRange(a1(r, c)).load("formulas"));
    await ctx.sync();
    const before = cells.map(({ r, c }, i) => ({ r, c, f: ranges[i].formulas[0][0] }));
    cells.forEach((cell, i) => { ranges[i][cell.r1c1 ? "formulasR1C1" : "formulas"] = [[cell.r1c1 ?? cell.f]]; });
    await ctx.sync();
    history.push({ sheet: sheetName, cells: before });
    say(`Done. ${cells.length} cell${cells.length > 1 ? "s" : ""} written on ${sheetName}.`);
  });
  await refreshNudges();
}

async function preview() {
  const text = $("cmd").value.trim();
  if (!text) return say("Type a sentence first, for example: revenue grows 10%.");
  await excel(async (ctx) => {
    const { sheet, model } = await readSheet(ctx);
    const p = plan(text, model);
    if (p.kind === "error") return say(p.message, "bad");
    if (p.kind === "ask") {
      return show(el("p", p.question), ...p.options.map((o) => button(o.label, () => { $("cmd").value = o.command; preview(); }, "choice")));
    }
    const list = el("ul", "");
    list.append(...p.cells.map((c) => el("li", `${a1(c.r, c.c)}: ${typeof c.f === "number" && c.f !== 0 && Math.abs(c.f) < 1 ? `${+(c.f * 100).toFixed(4)}%` : c.f}`)));
    const note = p.overwrite ? el("p", `This replaces ${p.overwrite} filled cell${p.overwrite > 1 ? "s" : ""}.`, { className: "bad" }) : "";
    const name = sheet.name;
    show(el("p", p.title), list, note, button("Apply", () => write(name, p.cells), "primary"), " ", button("Cancel", () => show()));
  });
}

async function check() {
  await excel(async (ctx) => {
    const { sheet, model } = await readSheet(ctx);
    const issues = audit(model);
    if (!issues.length) return say("No problems found on this sheet.");
    const name = sheet.name;
    const list = el("ul", "");
    for (const issue of issues.slice(0, 30)) {
      const item = el("li", `${issue.cell}: ${issue.message} `);
      if (issue.fix) item.append(button("Fix", () => write(name, [issue.fix])));
      list.append(item);
    }
    show(el("p", `${issues.length} problem${issues.length > 1 ? "s" : ""} found. Nothing changes until you press Fix.`), list);
  });
}

async function undo() {
  const last = history.pop();
  if (!last) return say("Nothing to undo in this session.");
  await excel(async (ctx) => {
    const sheet = ctx.workbook.worksheets.getItem(last.sheet);
    for (const { r, c, f } of last.cells) sheet.getRange(a1(r, c)).formulas = [[f]];
    await ctx.sync();
    say(`Restored ${last.cells.length} cell${last.cells.length > 1 ? "s" : ""} on ${last.sheet}.`);
  });
}

async function refreshNudges() {
  if (!window.Excel) return;
  try {
    await window.Excel.run(async (ctx) => {
      const { model } = await readSheet(ctx);
      $("nudge").replaceChildren(...nudges(model).map((name) => button(`Fill ${name}`, () => { $("cmd").value = `${name} `; $("cmd").focus(); })));
      if (!$("nudge").children.length) $("nudge").append(el("span", "Nothing waiting. Try Check the sheet or Sensitivity analysis."));
    });
  } catch {
    $("nudge").replaceChildren(el("span", "Open a sheet with labelled rows, or build a template."));
  }
}

const NUMBER = "#,##0.00;(#,##0.00)";
const FILL = { header: "#1A73E8", section: "#E8F0FE", gridTop: "#E8F0FE" };

async function build(kind) {
  await excel(async (ctx) => {
    const sheets = ctx.workbook.worksheets;
    sheets.load("items/name");
    await ctx.sync();
    const made = buildTemplates(kind, sheets.items.map((s) => s.name));
    const added = made.map((t) => ({ t, sheet: sheets.add(t.name) }));
    for (const { t, sheet } of added) {
      const width = Math.max(...t.rows.map((r) => r.cells.length));
      t.rows.forEach((row, i) => {
        const range = sheet.getRange(`A${i + 1}:${colName(width - 1)}${i + 1}`);
        range.formulas = [Array.from({ length: width }, (_, c) => row.cells[c] ?? "")];
        range.format.font.name = "Google Sans";
        if (FILL[row.style]) range.format.fill.color = FILL[row.style];
        if (row.style === "header") range.format.font.color = "#FFFFFF";
        if (["header", "section", "total", "gridTop"].includes(row.style)) range.format.font.bold = true;
        if (row.cells.length < 2 || row.style === "header") return;
        const values = sheet.getRange(`B${i + 1}:${colName(width - 1)}${i + 1}`);
        values.numberFormat = [Array(width - 1).fill(row.format === "percent" ? "0.0%" : NUMBER)];
        if (row.style === "input") values.format.font.color = "#174EA6";
      });
      setWidth(sheet.getRange("A:A"), 300);
      setWidth(sheet.getRange(`B:${colName(width - 1)}`), 80);
    }
    added.at(-1).sheet.activate();
    await ctx.sync();
    say(`Added ${made.map((t) => t.name).join(", ")}. Blue numbers are inputs: change them and everything updates.`);
  });
  await refreshNudges();
}

// Sensitivity for any sheet: flex one or two typed inputs, read the output, restore, report on a new sheet.
function sensitivityForm() {
  const field = (id, label, placeholder) => {
    const wrap = el("p", label);
    wrap.append(el("input", "", { id, placeholder, style: "width:100%;min-height:36px" }));
    return wrap;
  };
  show(
    field("sOut", "Result to watch (cell or line name)", "B16 or Value per share"),
    field("sA", "First input cell", "B3"),
    field("sB", "Second input cell (optional)", "B4"),
    button("Run", runSensitivity, "primary"),
    el("p", "The full valuation model already has a live sensitivity grid at the bottom of its Valuation sheet."),
  );
}

async function runSensitivity() {
  const [out, inA, inB] = ["sOut", "sA", "sB"].map((id) => $(id).value.trim());
  if (!out || !inA) return;
  await excel(async (ctx) => {
    const { sheet, model } = await readSheet(ctx);
    const toCell = (text) => {
      if (/^[A-Z]{1,3}[1-9]\d*$/i.test(text)) return text.toUpperCase();
      const row = findRow(text, model).row;
      return row && a1(row.r + model.row0, model.forecast.at(-1));
    };
    const cells = [out, inA, inB].map((t) => (t ? toCell(t) : null));
    if (!cells[0] || !cells[1] || (inB && !cells[2])) return say("I could not find one of those. Use a cell address such as B3.", "bad");
    const output = sheet.getRange(cells[0]);
    const inputs = cells.slice(1).filter(Boolean).map((c) => sheet.getRange(c));
    inputs.forEach((r) => r.load("formulas"));
    await ctx.sync();
    const bases = inputs.map((r) => r.formulas[0][0]);
    if (bases.some((b) => typeof b !== "number" || b === 0)) return say("Each input must be a typed number (not a formula, blank or zero).", "bad");
    const [xs, ys] = [steps(bases[0]), bases[1] === undefined ? [null] : steps(bases[1])];
    const grid = [];
    try {
      for (const x of xs) {
        const line = [x];
        for (const y of ys) {
          inputs[0].values = [[x]];
          if (y !== null) inputs[1].values = [[y]];
          ctx.workbook.application.calculate("Full");
          output.load("values");
          await ctx.sync();
          line.push(output.values[0][0]);
        }
        grid.push(line);
      }
    } finally {
      inputs.forEach((r, i) => { r.formulas = [[bases[i]]]; });
      await ctx.sync();
    }
    const sheets = ctx.workbook.worksheets;
    sheets.load("items/name");
    await ctx.sync();
    const taken = new Set(sheets.items.map((s) => s.name.toLowerCase()));
    let name = "Sensitivity";
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `Sensitivity ${i}`;
    const report = sheets.add(name);
    const head = [`${cells[1]} (down) / ${cells[2] ?? "result"} (across)`, ...ys.map((y) => y ?? cells[0])];
    const table = [head, ...grid];
    const range = report.getRange(`A2:${colName(head.length - 1)}${table.length + 1}`);
    range.values = table;
    range.format.font.name = "Google Sans";
    report.getRange("A1").values = [[`${cells[0]} on ${sheet.name}. Snapshot values: run again after changing the model.`]];
    setWidth(report.getRange("A:A"), 180);
    report.activate();
    await ctx.sync();
    say(`Sensitivity written to the new sheet ${name}. Your inputs are restored.`);
  });
}

async function loadBook(ctx) {
  const sheets = ctx.workbook.worksheets;
  sheets.load("items/name");
  await ctx.sync();
  // Our own report sheets are not part of the model.
  const parts = sheets.items.filter((s) => !/^(Analysis|Sensitivity)( \d+)?$/.test(s.name)).map((s) => ({ name: s.name, used: usedRange(s) }));
  parts.forEach((p) => p.used.load("values,formulas,formulasR1C1,rowIndex,columnIndex"));
  await ctx.sync();
  return readBook(parts.filter((p) => p.used.values.some((row) => row.some((v) => v !== ""))).map(({ name, used }) => ({ name, grid: { values: used.values, formulas: used.formulas, formulasR1C1: used.formulasR1C1, row0: used.rowIndex, col0: used.columnIndex } })));
}

async function analyse() {
  await excel(async (ctx) => {
    const notes = comment(await loadBook(ctx));
    const list = el("ul", "");
    for (const n of notes) list.append(el("li", `${n.section}: ${n.text}`, { className: n.level === "warn" ? "bad" : "" }));
    show(el("p", "Model commentary"), list, button("Write to a new sheet", () => writeReport(notes), "primary"));
  });
}

async function writeReport(notes) {
  await excel(async (ctx) => {
    const sheets = ctx.workbook.worksheets;
    sheets.load("items/name");
    await ctx.sync();
    const taken = new Set(sheets.items.map((s) => s.name.toLowerCase()));
    let name = "Analysis";
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `Analysis ${i}`;
    const report = sheets.add(name);
    const rows = [["Section", "Type", "Comment"], ...notes.map((n) => [n.section, n.level === "warn" ? "Check this" : "Note", n.text])];
    const range = report.getRange(`A1:C${rows.length}`);
    range.values = rows;
    range.format.font.name = "Google Sans";
    range.format.wrapText = true;
    const head = report.getRange("A1:C1");
    head.format.fill.color = FILL.header;
    head.format.font.color = "#FFFFFF";
    head.format.font.bold = true;
    setWidth(report.getRange("A:B"), 90);
    setWidth(report.getRange("C:C"), 480);
    report.activate();
    await ctx.sync();
    say(`Commentary written to the new sheet ${name}. It is a snapshot: run again after changing the model.`);
  });
}

async function explain() {
  await excel(async (ctx) => {
    const sheet = ctx.workbook.worksheets.getActiveWorksheet();
    const cell = ctx.workbook.getSelectedRange();
    sheet.load("name");
    cell.load("rowIndex,columnIndex");
    const book = await loadBook(ctx);
    say(explainCell(book, sheet.name, cell.rowIndex, cell.columnIndex));
  });
}

document.querySelectorAll("[data-build]").forEach((b) => { b.onclick = () => build(b.dataset.build); });
document.querySelectorAll("#examples button").forEach((b) => { b.onclick = () => { $("cmd").value = b.textContent; preview(); }; });
$("preview").onclick = preview;
$("check").onclick = check;
$("undo").onclick = undo;
$("sens").onclick = sensitivityForm;
$("analyse").onclick = analyse;
$("explain").onclick = explain;
$("cmd").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); preview(); } };

window.Office?.onReady(() => {
  refreshNudges();
  window.Office.context.document?.addHandlerAsync?.(window.Office.EventType.DocumentSelectionChanged, refreshNudges);
});

// Excel glue for the task pane. All decisions live in engine.js and templates.js.
import { analyze, audit, colName, colorOf, findRow, nudges, plan, steps } from "./engine.js";
import { buildTemplates } from "./templates.js";
import { TOOLS, parseRange, toolFor } from "./functions.js";
import { cleanSymbol, companyModel, companySheets, fetchCompany, fetchMarket, marketSheet, screenerCompany, searchCompanies } from "./data.js";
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

function status(message, cls = "") {
  $("status").textContent = message;
  $("status").className = cls;
}

// Every action shows at once that it started and how it ended, and a second click waits for the first.
let running = false;
async function run(label, work) {
  if (running) return;
  running = true;
  document.body.className = "busy";
  if (!$("out").querySelector("input")) show();
  status(`${label}: working...`);
  try {
    await work();
    if ($("out").querySelector(".bad:not(li):not([data-note])")) status(`${label}: not completed. See the message below.`, "bad");
    else status(`${label}: done.`);
  } catch (e) {
    status(`${label}: not completed.`, "bad");
    say(e.message, "bad");
  } finally {
    running = false;
    document.body.className = "";
  }
}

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
  const tool = toolFor(text);
  if (tool) return tool.id === "datatable" ? sensitivityForm() : toolForm(tool.id);
  await excel(async (ctx) => {
    const { sheet, model } = await readSheet(ctx);
    const p = plan(text, model);
    if (p.kind === "error") return say(p.message, "bad");
    if (p.kind === "ask") {
      return show(el("p", p.question), ...p.options.map((o) => button(o.label, () => { $("cmd").value = o.command; doPreview(); }, "choice")));
    }
    const list = el("ul", "");
    list.append(...p.cells.map((c) => el("li", `${a1(c.r, c.c)}: ${typeof c.f === "number" && c.f !== 0 && Math.abs(c.f) < 1 ? `${+(c.f * 100).toFixed(4)}%` : c.f}`)));
    const note = p.overwrite ? el("p", `This replaces ${p.overwrite} filled cell${p.overwrite > 1 ? "s" : ""}.`, { className: "bad" }) : "";
    if (note) note.setAttribute("data-note", "");
    const name = sheet.name;
    show(el("p", p.title), list, note, button("Apply", () => run("Apply", () => write(name, p.cells)), "primary"), " ", button("Cancel", () => show()));
  });
}

const doPreview = () => run("Preview formulas", preview);

async function check() {
  await excel(async (ctx) => {
    const { sheet, model } = await readSheet(ctx);
    const issues = audit(model);
    if (!issues.length) return say("No problems found on this sheet.");
    const name = sheet.name;
    const list = el("ul", "");
    for (const issue of issues.slice(0, 30)) {
      const item = el("li", `${issue.cell}: ${issue.message} `);
      if (issue.fix) item.append(button("Fix", () => run("Fix", () => write(name, [issue.fix]))));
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
    if (last.revert) {
      last.revert(sheet);
      await ctx.sync();
      return say(`Undone on ${last.sheet}.`);
    }
    for (const { r, c, f } of last.cells) sheet.getRange(a1(r, c)).formulas = [[f]];
    await ctx.sync();
    say(`Restored ${last.cells.length} cell${last.cells.length > 1 ? "s" : ""} on ${last.sheet}.`);
  });
}

let nudgeTimer;
async function refreshNudges() {
  if (!window.Excel) return;
  try {
    await window.Excel.run(async (ctx) => {
      const { model } = await readSheet(ctx);
      $("nudge").replaceChildren(...nudges(model).map((name) => button(`Fill ${name}`, () => { $("cmd").value = `${name} `; $("cmd").focus(); })));
      if (!$("nudge").children.length) $("nudge").append(el("span", "No empty model lines on this sheet. Try Check the sheet, or build a template."));
    });
  } catch {
    $("nudge").replaceChildren(el("span", "Open a sheet with labelled rows, or build a template."));
  }
}

const FORMATS = { percent: "0.0%", multiple: '0.00"x"', number: "#,##0.00;(#,##0.00)" };
const FILL = { header: "#1F3864", section: "#D9E1F2", total: "#DDEBF7", gridTop: "#DDEBF7", key: "#FFF2CC" };

async function build(kind) {
  await excel(async (ctx) => {
    const sheets = ctx.workbook.worksheets;
    sheets.load("items/name");
    await ctx.sync();
    const made = buildTemplates(kind, sheets.items.map((s) => s.name));
    const first = writeSheets(ctx, made);
    first.activate();
    await ctx.sync();
    say(`Added ${made.length} sheets. Blue numbers are inputs, yellow cells are the key assumptions.`);
  });
  await refreshNudges();
}

/** Adds and formats the sheets. Returns the first one. */
function writeSheets(ctx, made) {
  if (supports("1.6")) ctx.workbook.application.suspendApiCalculationUntilNextSync();
  if (supports("1.9")) ctx.workbook.application.suspendScreenUpdatingUntilNextSync();
  const sheets = ctx.workbook.worksheets;
  const added = made.map((t) => ({ t, sheet: sheets.add(t.name) }));
  for (const { t, sheet } of added) {
    const width = Math.max(2, ...t.rows.map((r) => r.cells.length));
    const at = (col, row) => sheet.getRange(`${colName(col)}${row}`);
    const all = sheet.getRange(`A1:${colName(width - 1)}${t.rows.length}`);
    all.formulas = t.rows.map((r) => Array.from({ length: width }, (_, c) => r.cells[c] ?? ""));
    all.format.font.name = "Google Sans";
    t.rows.forEach((row, i) => {
      const line = sheet.getRange(`A${i + 1}:${colName(width - 1)}${i + 1}`);
      if (row.style === "header") {
        line.format.fill.color = FILL.header;
        line.format.font.color = "#FFFFFF";
        line.format.font.bold = true;
        return;
      }
      if (["section", "total", "gridTop"].includes(row.style)) {
        line.format.fill.color = FILL[row.style];
        line.format.font.bold = true;
      }
      if (row.legend) {
        if (row.legend.color) at(0, i + 1).format.font.color = row.legend.color;
        if (row.legend.fill) at(0, i + 1).format.fill.color = row.legend.fill;
      }
      if (row.style === "text" || row.style === "section") return;
      if (row.labelFormat) at(0, i + 1).numberFormat = [[FORMATS[row.labelFormat]]];
      row.cells.forEach((cell, c) => {
        if (c === 0 && row.style !== "gridRow") return;
        const color = colorOf(cell);
        if (!color) return;
        const target = at(c, i + 1);
        target.format.font.color = color;
        target.numberFormat = [[FORMATS[row.format] ?? FORMATS.number]];
        if (row.style === "key") target.format.fill.color = FILL.key;
      });
    });
    setWidth(sheet.getRange("A:A"), t.name.startsWith("Cover") ? 160 : 290);
    setWidth(sheet.getRange(`B:${colName(width - 1)}`), t.name.startsWith("Cover") ? 320 : 85);
  }
  return added[0].sheet;
}

const symbolInput = () => {
  const symbol = cleanSymbol($("symbol").value);
  if (!symbol) say("Type the share symbol used on the National Stock Exchange, for example RELIANCE.", "bad");
  return symbol;
};

// Listed-company dropdown under the symbol box. A plain list, because Excel's webviews do not all show <datalist>.
let searchTimer;
function suggest() {
  const query = $("symbol").value.trim();
  const list = $("matches");
  clearTimeout(searchTimer);
  list.replaceChildren();
  if (query.length < 2) return;
  searchTimer = setTimeout(async () => {
    let hits;
    try {
      hits = await searchCompanies(query);
    } catch (e) {
      hits = e.message;
    }
    if (query !== $("symbol").value.trim()) return; // the user has typed on
    if (typeof hits === "string") return list.replaceChildren(el("p", hits, { className: "bad" }));
    if (!hits.length) return list.replaceChildren(el("p", "No listed company found."));
    list.replaceChildren(...hits.map((s) => button(`${s.name} (${s.symbol})`, () => { $("symbol").value = s.symbol; list.replaceChildren(); }, "choice")));
  }, 300);
}

async function loadCompany() {
  const symbol = symbolInput();
  if (!symbol) return;
  const listed = [...$("matches").querySelectorAll("button")];
  if (listed.length && !listed.some((b) => b.textContent.endsWith(`(${symbol})`))) return say("Pick a company from the list under the box first.", "bad");
  say(`Getting ${symbol} from Market Intelligence. This can take a minute.`);
  let company;
  try {
    company = await fetchCompany(symbol);
  } catch (e) {
    return say(e.message, "bad");
  }
  await addCompany(company);
}

// The user downloads the file from Screener themselves and copies its Data Sheet tab here; nothing is fetched from Screener.
async function loadScreener() {
  let values;
  await excel(async (ctx) => {
    const sheets = ctx.workbook.worksheets;
    sheets.load("items/name");
    await ctx.sync();
    const tab = sheets.items.find((s) => s.name.trim().toLowerCase() === "data sheet");
    if (!tab) return say('Open the file you exported from Screener, copy its "Data Sheet" tab into this workbook, then press the button again.', "bad");
    const used = usedRange(sheets.getItem(tab.name)).load("values");
    await ctx.sync();
    values = used.values;
  });
  if (!values) return;
  let company;
  try {
    company = screenerCompany(values);
  } catch (e) {
    return say(e.message, "bad");
  }
  const { macro } = await fetchMarket(company.fin.symbol);
  await addCompany({ ...company, macro });
}

async function addCompany({ fin, quote, macro }) {
  await excel(async (ctx) => {
    const sheets = ctx.workbook.worksheets;
    sheets.load("items/name");
    await ctx.sync();
    const taken = sheets.items.map((s) => s.name);
    const free = (base) => {
      let name = base;
      for (let i = 2; taken.some((t) => t.toLowerCase() === name.toLowerCase()); i++) name = `${base} ${i}`;
      taken.push(name);
      return name;
    };
    const model = companyModel(fin, quote, macro, free("MI Model Feed"));
    const raw = companySheets(fin, quote, macro).map((s) => ({ ...s, name: free(s.name) }));
    const made = buildTemplates(model.kind, taken, { ...model, company: `${fin.companyName} (${fin.symbol})` });
    const first = writeSheets(ctx, made.concat(model.sheets, raw));
    first.activate();
    await ctx.sync();
    say(`Added ${made.length + model.sheets.length + raw.length} sheets for ${fin.companyName}. Model inputs link to the MI Model Feed sheet. Check the yellow assumptions before using any value.`);
  });
  await refreshNudges();
}

// Updates price and macro figures in place, matched by label, so model links and typed assumptions stay.
async function refreshData() {
  const symbol = symbolInput();
  if (!symbol) return;
  say("Refreshing price and macro data.");
  const { quote, macro } = await fetchMarket(symbol);
  if (!quote && !macro) return say("Market Intelligence data is unavailable. Nothing was changed.", "bad");
  const fresh = marketSheet(symbol, quote, macro);
  await excel(async (ctx) => {
    const sheets = ctx.workbook.worksheets;
    sheets.load("items/name");
    await ctx.sync();
    const targets = sheets.items.filter((s) => s.name.startsWith(fresh.name));
    const columns = targets.map((s) => sheets.getItem(s.name).getRange("A1:A120").load("values"));
    const feeds = sheets.items.filter((s) => s.name.startsWith("MI Model Feed")).map((s) => sheets.getItem(s.name).getRange("A1:B80").load("values"));
    await ctx.sync();
    let count = 0;
    targets.forEach((s, i) => {
      const labels = columns[i].values.map((r) => r[0]);
      if (!labels.some((l) => String(l).startsWith(`${symbol} share price`))) return;
      const sheet = sheets.getItem(s.name);
      for (const row of fresh.rows) {
        const at = labels.indexOf(row.cells[0]);
        if (at < 1 || row.cells.length < 4 || row.cells[1] === "") continue;
        sheet.getRange(`B${at + 1}:D${at + 1}`).values = [row.cells.slice(1)];
        count++;
      }
    });
    if (!count) return say(`No ${symbol} data sheet found. Use Build company model first.`, "bad");
    // The model reads price, market value and bond yield from the feed sheet, so those are updated too.
    const price = fresh.rows[1].cells[1];
    const yieldPct = fresh.rows[2].cells[1];
    feeds.forEach((range) => {
      if (!String(range.values[0][0]).endsWith(` for ${symbol}`)) return;
      const value = (label) => range.values.findIndex((r) => r[0] === label);
      const set = (label, v) => { const at = value(label); if (at >= 0 && v !== "") range.getCell(at, 1).values = [[v]]; };
      set("Current share price (rupees)", price);
      set("Risk free rate", yieldPct === "" ? "" : yieldPct / 100);
      const shares = value("Shares outstanding (crore)");
      if (shares >= 0 && price !== "") set("Market value of equity", range.values[shares][1] * price);
    });
    await ctx.sync();
    say(`Updated ${count} figures for ${symbol}. Share price is as of ${fresh.rows[1].cells[3]}.`);
  });
}

// Recolour any existing sheet to the font colour standard. Fills and values are left as they are.
async function applyColours() {
  await excel(async (ctx) => {
    const sheet = ctx.workbook.worksheets.getActiveWorksheet();
    const used = usedRange(sheet);
    used.load("values,formulas,rowIndex,columnIndex");
    await ctx.sync();
    let count = 0;
    used.formulas.forEach((row, i) => row.forEach((f, j) => {
      const color = colorOf(f, used.values[i][j]);
      if (!color) return;
      sheet.getRange(a1(used.rowIndex + i, used.columnIndex + j)).format.font.color = color;
      count++;
    }));
    await ctx.sync();
    say(`Coloured ${count} cells: blue inputs, black same sheet formulas, green links to other sheets, red outside links and errors.`);
  });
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
    button("Run", () => run("Sensitivity analysis", runSensitivity), "primary"),
    el("p", "The complete model pack also has live sensitivity grids on its Sensitivities sheet."),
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
    show(el("p", "Model commentary"), list, button("Write to a new sheet", () => run("Write commentary", () => writeReport(notes)), "primary"));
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

// Guided Excel tools: a few boxes, then the same preview and apply as plain English.
function toolForm(id) {
  const tool = TOOLS.find((t) => t.id === id);
  if (!tool) return show();
  const inputs = tool.fields.map(([key, label, example]) => {
    const wrap = el("p", label);
    wrap.append(el("input", "", { id: `f_${key}`, placeholder: `Example: ${example}`, style: "width:100%;min-height:36px" }));
    return wrap;
  });
  show(el("p", tool.label), ...inputs, button(tool.run ? "Apply" : "Preview formulas", () => run(tool.label, () => runTool(tool)), "primary"));
}

async function runTool(tool) {
  const values = {};
  for (const [key] of tool.fields) values[key] = $(`f_${key}`).value;
  if (tool.fields.some(([key]) => key !== "sep" && !values[key].trim())) return say("Fill in every box first.", "bad");
  if (tool.need && !supports(tool.need)) return say(`${tool.label} needs a newer version of Excel than this one. Microsoft 365 has it.`, "bad");
  await excel(async (ctx) => {
    const { sheet, model } = await readSheet(ctx);
    const name = sheet.name;
    const at = (grid, r, c) => grid[r - model.row0]?.[c - model.col0] ?? "";
    if (tool.run) {
      tool.check(values);
      let before;
      if (tool.restores) {
        const box = parseRange(values[tool.restores]);
        before = [];
        for (let i = 0; i < box.rows; i++) for (let j = 0; j < box.cols; j++) before.push({ r: box.r + i, c: box.c + j, f: at(model.grid.formulas, box.r + i, box.c + j) });
      }
      const revert = tool.run(sheet, values);
      await ctx.sync();
      history.push(before ? { sheet: name, cells: before } : { sheet: name, revert });
      return say(`${tool.label} applied on ${name}. Undo last change reverses it.`);
    }
    const { cells } = tool.build(values, { xlookup: supports("1.11"), formulaAt: (r, c) => at(model.grid.formulas, r, c), r1c1At: (r, c) => at(model.grid.formulasR1C1, r, c) });
    const list = el("ul", "");
    list.append(...cells.slice(0, 12).map((c) => el("li", `${a1(c.r, c.c)}: ${c.f ?? "copy of the first cell"}`)));
    if (cells.length > 12) list.append(el("li", `and ${cells.length - 12} more`));
    const filled = cells.filter((c) => at(model.grid.formulas, c.r, c.c) !== "").length;
    const note = filled ? el("p", `This replaces ${filled} filled cell${filled > 1 ? "s" : ""}.`, { className: "bad" }) : "";
    if (note) note.setAttribute("data-note", "");
    show(el("p", tool.label), list, note, button("Apply", () => run("Apply", () => write(name, cells)), "primary"), " ", button("Cancel", () => show()));
  });
}

for (const t of [...TOOLS, { id: "datatable", label: "Data table (sensitivity)" }]) $("tool").append(el("option", t.label, { value: t.id }));
$("tool").onchange = () => {
  const id = $("tool").value;
  $("tool").value = ""; // so the same tool can be picked again
  if (id === "datatable") sensitivityForm();
  else if (id) toolForm(id);
};

document.querySelectorAll("[data-build]").forEach((b) => { b.onclick = () => run(b.textContent, () => build(b.dataset.build)); });
document.querySelectorAll("#examples button").forEach((b) => { b.onclick = () => { $("cmd").value = b.textContent; doPreview(); }; });
$("preview").onclick = doPreview;
$("check").onclick = () => run("Check the sheet", check);
$("undo").onclick = () => run("Undo last change", undo);
$("sens").onclick = sensitivityForm;
$("analyse").onclick = () => run("Analyse whole model", analyse);
$("colour").onclick = () => run("Apply colour standard", applyColours);
$("explain").onclick = () => run("Explain selected cell", explain);
$("load").onclick = () => run("Build company model", loadCompany);
$("symbol").oninput = suggest;
$("screener").onclick = () => run("Screener export", loadScreener);
$("refresh").onclick = () => run("Refresh price and macro data", refreshData);
$("cmd").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); doPreview(); } };

window.Office?.onReady(() => {
  refreshNudges();
  window.Office.context.document?.addHandlerAsync?.(window.Office.EventType.DocumentSelectionChanged, () => {
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => { if (!running) refreshNudges(); }, 800);
  });
});

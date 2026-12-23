// Market Intelligence Model Studio: pure logic (no Excel calls), tested by scripts/excel-model-studio.test.mjs.

export const colName = (i) => (i < 26 ? "" : colName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
const addr = (r, c) => colName(c) + (r + 1);

const PERIOD = /^(fy|cy)?\s?'?(19|20)\d{2}\s?[aefp]?$|^(fy|q[1-4])\s?'?\d{2}\s?[aefp]?$/i;
const norm = (s) => String(s).toLowerCase().replace(/&/g, " and ").replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const isFormula = (f) => typeof f === "string" && f.startsWith("=");

/** grid = { values, formulas, formulasR1C1, row0, col0 } from the sheet's used range. */
export function analyze(grid) {
  const { values, row0, col0 } = grid;
  const width = values[0]?.length ?? 0;
  const textCount = (c) => values.filter((row) => typeof row[c] === "string" && /[a-z]/i.test(row[c]) && !PERIOD.test(row[c])).length;
  let label = 0;
  for (let c = 1; c < Math.min(width, 4); c++) if (textCount(c) > textCount(label)) label = c;

  let header = -1;
  let periods = [];
  values.forEach((row, r) => {
    const hits = row.map((v, c) => (c > label && PERIOD.test(String(v).trim()) ? c : -1)).filter((c) => c >= 0);
    if (hits.length > periods.length && hits.length >= 2) [header, periods] = [r, hits];
  });
  const suffixed = periods.some((c) => /[aefp]$/i.test(String(values[header][c]).trim()));
  // Forecast columns: not marked actual; with no A/E/F markers, everything after the first period.
  const forecast = !periods.length ? [label + 1] : suffixed ? periods.filter((c) => !/a$/i.test(String(values[header][c]).trim())) : periods.slice(1);

  const rows = [];
  values.forEach((row, r) => {
    const name = typeof row[label] === "string" ? row[label].trim() : "";
    if (name && r !== header && !PERIOD.test(name)) rows.push({ name, key: norm(name), r });
  });
  return { grid, rows, label: label + col0, periods: periods.map((c) => c + col0), forecast: forecast.map((c) => c + col0), row0, col0 };
}

const ALIASES = {
  sales: "revenue", turnover: "revenue", cogs: "cost of goods sold", opex: "operating expenses",
  ebit: "earnings before interest and tax", pat: "net income", "net profit": "net income",
  capex: "capital expenditure", ppe: "property plant and equipment", receivables: "accounts receivable",
  debtors: "accounts receivable", creditors: "accounts payable", payables: "accounts payable",
  depreciation: "depreciation and amortisation", wacc: "weighted average cost of capital",
};

/** Returns { row } on a confident match, else { options: [rows] } for a multiple-choice question. */
export function findRow(phrase, model) {
  const raw = norm(phrase).replace(/^(the|total of) /, "");
  for (const want of [raw, ALIASES[raw]].filter(Boolean)) {
    const exact = model.rows.filter((r) => r.key === want);
    if (exact.length === 1) return { row: exact[0] };
    if (exact.length > 1) return { options: exact };
  }
  const words = (ALIASES[raw] ?? raw).split(" ");
  const scored = model.rows
    .map((r) => ({ r, s: words.filter((w) => r.key.split(" ").some((k) => k === w || (w.length > 3 && k.startsWith(w)))).length / Math.max(words.length, r.key.split(" ").length) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  return { options: scored.slice(0, 4).map((x) => x.r) };
}

const num = (s) => {
  const m = String(s).trim().match(/^(-?[\d,]*\.?\d+)\s*(%|percent)?$/i);
  return m ? Number(m[1].replace(/,/g, "")) / (m[2] ? 100 : 1) : null;
};

const OPS = [[/\s+(?:plus|and then add)\s+|\s*\+\s*/, "+"], [/\s+(?:minus|less)\s+|\s+-\s+|\s*−\s*/, "-"], [/\s+(?:times|multiplied by)\s+|\s*[*×]\s*/, "*"], [/\s+divided by\s+|\s*[/÷]\s*/, "/"]];
const OP_SPLIT = new RegExp(`(${OPS.map((o) => o[0].source).join("|")})`, "i");
const opSign = (t) => OPS.find(([re]) => new RegExp(`^(?:${re.source})$`, "i").test(t))?.[1];

const ask = (question, options) => ({ kind: "ask", question, options });
const fail = (message) => ({ kind: "error", message });

/**
 * Turns one English sentence into a plan:
 *  { kind: "formulas", cells: [{r,c,f}], title, overwrite } | { kind: "ask", question, options: [{label, command}] } | { kind: "error", message }
 */
export function plan(text, model) {
  const t = text.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
  if (!model.rows.length) return fail("This sheet has no labelled rows. Add names in one column, or use Build to create a template.");
  let m;
  let target;
  let spec;
  if ((m = t.match(/^(?:grow |increase )(.+?) (?:by|at) (-?[\d.,]+\s*(?:%|percent))(?: .*)?$/i))) [target, spec] = [m[1], { type: "grow", rate: num(m[2]) }];
  else if ((m = t.match(/^(.+?) (?:grows|increases|rises|growing)(?: by| at)? (-?[\d.,]+\s*(?:%|percent))(?: .*)?$/i))) [target, spec] = [m[1], { type: "grow", rate: num(m[2]) }];
  else if ((m = t.match(/^(.+?) (?:falls|declines|decreases|drops)(?: by| at)? ([\d.,]+\s*(?:%|percent))(?: .*)?$/i))) [target, spec] = [m[1], { type: "grow", rate: -num(m[2]) }];
  else if ((m = t.match(/^(.+?) (?:(?:is|=|equals) )?(?:the )?sum of (.+?) to (.+)$/i))) [target, spec] = [m[1], { type: "sum", from: m[2], to: m[3] }];
  else if ((m = t.match(/^(.+?) (?:is|=|equals) ([\d.,]+) days (?:of|on) (.+)$/i))) [target, spec] = [m[1], { type: "days", days: num(m[2]), base: m[3] }];
  else if ((m = t.match(/^(.+?) (?:is|=|equals) (-?[\d.,]+\s*(?:%|percent)) of (.+)$/i))) [target, spec] = [m[1], { type: "pct", rate: num(m[2]), base: m[3] }];
  else if ((m = t.match(/^(.+?) (?:stays|remains|is kept|is held) (?:flat|constant|the same)$/i))) [target, spec] = [m[1], { type: "flat" }];
  else if ((m = t.match(/^(.+?)\s*(?:=| is | equals |stays at |remains at )\s*(.+)$/i))) [target, spec] = [m[1], { type: "expr", expr: m[2].trim() }];
  else return guess(t, model);

  const pick = (phrase, role) => {
    const found = findRow(phrase, model);
    if (found.row) return found.row;
    const options = found.options.length ? found.options : model.rows.slice(0, 4);
    throw ask(`Which line did you mean by “${phrase.trim()}” (${role})?`,
      options.map((r) => ({ label: `${r.name} (row ${r.r + model.row0 + 1})`, command: text.replace(phrase.trim(), r.name) })));
  };

  try {
    const row = pick(target, "line to fill");
    const R = row.r + model.row0;
    const cellOf = (r, c) => addr(r.r + model.row0, c);
    let make;
    let cols = model.forecast;
    if (spec.type === "grow" || spec.type === "flat") {
      cols = cols.filter((c) => c > model.label + 1);
      make = (c) => (spec.type === "flat" ? `=${addr(R, c - 1)}` : `=${addr(R, c - 1)}*(1+${pct(spec.rate)})`);
    } else if (spec.type === "pct") {
      const base = pick(spec.base, "base line");
      make = (c) => `=${cellOf(base, c)}*${pct(spec.rate)}`;
    } else if (spec.type === "days") {
      const base = pick(spec.base, "base line");
      make = (c) => `=${cellOf(base, c)}*${spec.days}/365`;
    } else if (spec.type === "sum") {
      const from = pick(spec.from, "first line");
      const to = pick(spec.to, "last line");
      if (Math.min(from.r, to.r) <= row.r && row.r <= Math.max(from.r, to.r)) return fail("That sum would include its own cell (a circular reference).");
      make = (c) => `=SUM(${cellOf(from, c)}:${cellOf(to, c)})`;
    } else if (num(spec.expr) !== null) {
      make = () => num(spec.expr);
    } else {
      const parts = spec.expr.split(OP_SPLIT).filter((p) => p !== undefined && p.trim() !== "");
      const terms = [];
      for (let i = 0; i < parts.length; i++) {
        const sign = i % 2 ? opSign(parts[i]) : null;
        if (i % 2) terms.push(() => sign);
        else {
          const n = num(parts[i]);
          if (n !== null) terms.push(() => String(n));
          else {
            const ref = pick(parts[i], "used in the formula");
            if (ref === row) return fail("A line cannot use itself in the same period (circular reference).");
            terms.push((c) => cellOf(ref, c));
          }
        }
      }
      if (terms.length % 2 === 0) return fail("The formula is incomplete.");
      make = (c) => "=" + terms.map((f) => f(c)).join("");
    }
    if (!cols.length) return fail("No forecast columns found. Add a header row such as FY2026A, FY2027F, FY2028F.");
    const cells = cols.map((c) => ({ r: R, c, f: make(c) }));
    const overwrite = cells.filter(({ r, c }) => (model.grid.formulas[r - model.row0]?.[c - model.col0] ?? "") !== "").length;
    return { kind: "formulas", cells, overwrite, title: `${row.name}: ${addr(R, cols[0])} to ${addr(R, cols.at(-1))}` };
  } catch (e) {
    if (e.kind === "ask") return e;
    throw e;
  }
}

const pct = (r) => `${+(r * 100).toFixed(6)}%`;

// Unrecognised sentence: keep whatever we can read and offer the supported shapes as choices.
function guess(t, model) {
  const rate = t.match(/-?[\d.,]+\s*(%|percent)/i)?.[0];
  const n = t.match(/-?\d[\d,]*\.?\d*/)?.[0];
  const hits = model.rows.filter((r) => r.key && ` ${norm(t)} `.includes(` ${r.key} `)).sort((a, b) => b.key.length - a.key.length);
  const line = hits[0]?.name;
  if (!line) {
    return ask("Which line is this about?", model.rows.slice(0, 6).map((r) => ({ label: r.name, command: `${r.name} ${rate ? `grows ${rate}` : "stays flat"}` })));
  }
  const options = [];
  if (rate) {
    options.push({ label: `${line} grows ${rate} every period`, command: `${line} grows ${rate}` });
    const base = hits[1]?.name ?? model.rows.find((r) => r.key === "revenue")?.name;
    if (base && base !== line) options.push({ label: `${line} is ${rate} of ${base}`, command: `${line} is ${rate} of ${base}` });
  }
  if (n) options.push({ label: `${line} is ${rate ?? n} in every period`, command: `${line} is ${rate ?? n}` });
  options.push({ label: `${line} stays flat`, command: `${line} stays flat` });
  return ask("What should happen to this line?", options);
}

/** Lines that still have empty forecast cells: the next things to fill. */
export function nudges(model) {
  const { values, formulas } = model.grid;
  return model.rows
    .filter(({ r }) => {
      const cells = model.forecast.map((c) => formulas[r]?.[c - model.col0] ?? "");
      // Suggest a fill only when there is something to fill from: a part filled forecast, or a figure in
      // the last actual period. A single typed input (a discount rate, say) must not be spread across years.
      const before = model.forecast[0] - 1;
      const seeded = before > model.label ? values[r][before - model.col0] !== "" : values[r].some((v, c) => c + model.col0 > model.label && v !== "");
      return cells.some((f) => f === "") && (seeded || cells.some((f) => f !== ""));
    })
    .map((r) => r.name)
    .slice(0, 4);
}

/** Checks the sheet. Each issue: { cell, message, fix?: { r, c, r1c1 } }. */
export function audit(model) {
  const { values, formulas, formulasR1C1 } = model.grid;
  const issues = [];
  values.forEach((row, i) => {
    const r = i + model.row0;
    const cols = model.forecast.map((c) => c - model.col0);
    const counts = {};
    for (const c of cols) if (isFormula(formulas[i][c])) counts[formulasR1C1[i][c]] = (counts[formulasR1C1[i][c]] ?? 0) + 1;
    const [usual, times] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? [];
    row.forEach((v, c) => {
      const cell = addr(r, c + model.col0);
      const inForecast = cols.includes(c);
      const fix = inForecast && times >= 2 && formulasR1C1[i][c] !== usual ? { r, c: c + model.col0, r1c1: usual } : undefined;
      if (typeof v === "string" && /^#(REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!|SPILL!|CALC!)/.test(v)) issues.push({ cell, message: `Formula error ${v}`, fix });
      else if (fix && !isFormula(formulas[i][c]) && formulas[i][c] !== "") issues.push({ cell, message: "Typed number where the rest of the row is a formula", fix });
      else if (fix && isFormula(formulas[i][c])) issues.push({ cell, message: "Formula differs from the rest of the row", fix });
    });
  });
  for (const { name, key, r } of model.rows) {
    if (!key.includes("balance check")) continue;
    values[r].forEach((v, c) => {
      if (c + model.col0 > model.label && typeof v === "number" && Math.abs(v) > 0.005) issues.push({ cell: addr(r + model.row0, c + model.col0), message: `${name} is ${v.toFixed(2)}, not zero: the balance sheet does not balance` });
    });
  }
  return issues;
}

/** Banking font colour standard: blue input, black same sheet, green other sheet, red other workbook or error. null = leave alone. */
export function colorOf(formula, value) {
  if (typeof value === "string" && value.startsWith("#")) return "#FF0000";
  if (typeof formula === "number") return "#0000FF";
  if (!isFormula(formula)) return null;
  const code = formula.replace(/"[^"]*"/g, ""); // text inside quotes is not a reference
  if (/\[[^\]]+\][^!]*!/.test(code)) return "#FF0000";
  return code.includes("!") ? "#008000" : "#000000";
}

/** Test values for an on-sheet sensitivity: absolute steps for rates, proportional steps otherwise. */
export const steps = (base) => (Math.abs(base) < 1 ? [-0.02, -0.01, 0, 0.01, 0.02].map((d) => +(base + d).toFixed(6)) : [0.8, 0.9, 1, 1.1, 1.2].map((k) => +(base * k).toFixed(6)));

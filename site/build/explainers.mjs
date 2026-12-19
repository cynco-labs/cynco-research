/**
 * The two hand-built figures: the pipelines with the swapped model calls
 * marked, and a synthetic statement that shows why a balance chain catches
 * what field accuracy misses. Neither reads the results; the statement rows
 * are invented.
 */
import { esc } from "./format.mjs";

const LANES = [
  {
    title: "Statement, scan path",
    nodes: [
      { kind: "doc", label: "Image-only PDF", sub: ["rendered at", "150 dpi"] },
      { kind: "model", label: "Transcribe", sub: ["vision read of", "up to 40 pages"] },
      { kind: "prod", label: "Layout parser", sub: ["known layouts", "parse exactly"] },
      { kind: "model", label: "Structured read", sub: ["only if the layout", "is unknown"] },
      { kind: "check", label: "Balance checks", sub: ["identity and", "running chain"] },
      { kind: "model", label: "One repair", sub: ["kept only if it", "stays on the page"], loop: true },
      { kind: "out", label: "Review", sub: ["scans are never", "auto-accepted"] },
    ],
  },
  {
    title: "Bank-line coding",
    nodes: [
      { kind: "doc", label: "25 bank lines", sub: ["plus the client's", "chart of accounts"] },
      { kind: "model", label: "Code each line", sub: ["account code", "and confidence"] },
      { kind: "prod", label: "Read the reply", sub: ["malformed entries", "dropped"] },
      { kind: "check", label: "Guards", sub: ["chart, confidence,", "direction"] },
      { kind: "out", label: "Suggestion", sub: ["or left open", "for a person"] },
    ],
  },
  {
    title: "Bill reading",
    nodes: [
      { kind: "doc", label: "Purchase PDF", sub: ["text layer, scan", "or photo"] },
      { kind: "prod", label: "Printed evidence", sub: ["fields and rows", "from the text layer"] },
      { kind: "model", label: "Extract the bill", sub: ["header fields", "and line items"] },
      { kind: "check", label: "Verify", sub: ["arithmetic and", "printed values"] },
      { kind: "model", label: "One repair", sub: ["only with printed", "evidence"], loop: true },
      { kind: "out", label: "Verified", sub: ["or sent to", "review"] },
    ],
  },
];

export function pipelineDiagram() {
  const W = 980, laneH = 120, bw = 128, bh = 62, gap = 14, left = 0, top = 12;
  const H = top + LANES.length * laneH + 34;
  let body = "";
  LANES.forEach((lane, li) => {
    const y0 = top + li * laneH;
    body += `<text class="lane-title" x="${left}" y="${y0 + 12}">${esc(lane.title)}</text>`;
    const by = y0 + 26;
    lane.nodes.forEach((n, i) => {
      const bx = left + i * (bw + gap);
      if (i > 0) {
        const ax = bx - gap;
        body += `<line class="flow" x1="${ax + 1}" x2="${bx - 3}" y1="${by + bh / 2}" y2="${by + bh / 2}" marker-end="url(#arrow)"/>`;
      }
      if (n.loop) {
        const px = bx - gap / 2 - bw / 2;
        body += `<path class="flow loop" d="M${bx + bw / 2} ${by + bh}v12H${px}v-10" marker-end="url(#arrow)"/>`;
      }
      body += `<g class="node ${n.kind}"><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${n.kind === "out" ? 16 : 3}"/><text class="node-label" x="${bx + 10}" y="${by + 22}">${esc(n.label)}</text>${n.sub.map((line, k) => `<text class="node-sub" x="${bx + 10}" y="${by + 38 + k * 13}">${esc(line)}</text>`).join("")}</g>`;
    });
  });
  const key = [
    ["model", "Model call: the only thing the bench swaps"],
    ["prod", "Production code, unchanged"],
    ["check", "Deterministic check"],
    ["out", "Where the result goes"],
  ]
    .map(([k, label], i) => `<g class="node ${k}" transform="translate(${i * 245} ${H - 16})"><rect x="0" y="-10" width="14" height="14" rx="${k === "out" ? 7 : 2}"/><text class="node-sub key" x="22" y="1">${esc(label)}</text></g>`)
    .join("");
  return `<svg class="chart diagram" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="pipe-t pipe-d"><title id="pipe-t">The three production pipelines under test</title><desc id="pipe-d">Statements: an image-only PDF is transcribed by the model, parsed, checked against its balances, repaired once at most, and always sent to review. Coding: 25 bank lines and the chart go to the model, the reply is parsed and guarded, and coded lines become suggestions. Bills: printed evidence is read from the text layer, the model extracts the bill, the result is verified and repaired once at most. Only the model calls are swapped between arms.</desc><defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" class="arrowhead"/></marker><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="hatch-line"/></pattern></defs>${body}${key}</svg>`;
}

const n = (x) => x.toLocaleString("en-US");

/** The harness, left to right: what is fixed before a model runs, what is swapped, and how a score becomes a claim. */
export function methodDiagram(method) {
  const steps = [
    ["prod", "Freeze", ["case manifest written", "before any model runs"]],
    ["prod", "Interleave", ["seeded shuffle across", "clusters: fair prefixes"]],
    ["model", "Swap the model", ["request rewritten at", "the gateway only"]],
    ["prod", "Cache", ["every answer, by arm,", "repeat and exact request"]],
    ["check", "Void faults", ["network and provider", "faults are never scored"]],
    ["check", "Score", ["against references", "no arm produced"]],
    ["out", "Cluster intervals", ["t with G − 1 df, paired,", "Holm-adjusted"]],
  ];
  const bw = 128, bh = 70, gap = 14, W = steps.length * bw + (steps.length - 1) * gap, H = bh + 30;
  const body = steps
    .map(([kind, label, sub], i) => {
      const bx = i * (bw + gap);
      const arrow = i ? `<line class="flow" x1="${bx - gap + 1}" x2="${bx - 3}" y1="${24 + bh / 2}" y2="${24 + bh / 2}" marker-end="url(#m-arrow)"/>` : "";
      return `${arrow}<text class="step-n" x="${bx}" y="12">${String(i + 1).padStart(2, "0")}</text><g class="node ${kind}"><rect x="${bx}" y="24" width="${bw}" height="${bh}" rx="${kind === "out" ? 16 : 3}"/><text class="node-label" x="${bx + 10}" y="46">${esc(label)}</text>${sub.map((line, k) => `<text class="node-sub" x="${bx + 10}" y="${62 + k * 13}">${esc(line)}</text>`).join("")}</g>`;
    })
    .join("");
  return `<svg class="chart diagram" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="meth-t meth-d"><title id="meth-t">The evaluation harness in seven steps</title><desc id="meth-d">The case manifest is frozen, interleaved across clusters with a seeded shuffle, the model request is swapped at the gateway, every answer is cached, runs that hit a network or provider fault are voided, answers are scored against references no arm produced, and intervals are cluster-robust t intervals, paired with production and Holm-adjusted.</desc><defs><marker id="m-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" class="arrowhead"/></marker></defs>${body}</svg>`;
}

/** Where each bill label comes from. Counts are the labelling run's, from study.json. */
export function labelFlow(L) {
  const W = 640, H = 196, x = (v) => (v / L.fieldsExtracted) * W;
  const split = x(L.unanimous);
  const card = (cx, w, kind, label, sub) => `<g class="node ${kind}"><rect x="${cx}" y="112" width="${w}" height="70" rx="3"/><text class="node-label" x="${cx + 10}" y="134">${esc(label)}</text>${sub.map((line, k) => `<text class="node-sub" x="${cx + 10}" y="${150 + k * 13}">${esc(line)}</text>`).join("")}</g>`;
  const drop = (from, to) => `<path class="flow" d="M${from} 62V88H${to}V109" marker-end="url(#l-arrow)"/>`;
  return `<svg class="chart diagram label-flow" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="lf-t lf-d"><title id="lf-t">Where bill labels come from</title><desc id="lf-d">${n(L.fieldsExtracted)} extracted fields: ${n(L.unanimous)} on which every arm agrees become silver labels, with a ${Math.round(L.auditShare * 100)}% blind audit sample; ${n(L.disputed)} disputed fields go to ${L.judgeLabelled ? `two blind model judges, which agree on ${n(L.judgeLabelled)}` : "blind adjudication"}.</desc><defs><marker id="l-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" class="arrowhead"/></marker></defs><text class="note" x="0" y="12">${n(L.fieldsExtracted)} fields: ${n(L.bills)} bills × ${L.fieldsPerBill} fields</text><rect class="seg right" x="0" y="22" width="${split - 1}" height="38" rx="3"/><rect class="seg disputed" x="${split + 1}" y="22" width="${W - split - 1}" height="38" rx="3"/><text class="seg-label" x="10" y="46">${n(L.unanimous)} unanimous</text><text class="seg-label on-warn" x="${split + 8}" y="46">${n(L.disputed)}</text>${drop(110, 110)}${drop(split * 0.72, 330)}${drop(split + (W - split) / 2, 545)}${card(0, 200, "prod", "Silver label", ["every answering arm agrees;", "blind to a shared mistake"])}${card(220, 200, "check", `Blind audit, ${Math.round(L.auditShare * 100)}%`, L.auditFields ? [`${n(L.auditFields)} re-checked unmarked;`, `${n(L.auditOverturned)} overturned`] : ["a random sample, unmarked,", "sizes that blind spot"])}${card(440, 200, "model", L.judgeLabelled ? "Judged label" : "Adjudicated label", L.judgeLabelled ? [`two non-arm judges agree`, `on ${n(L.judgeLabelled)} of ${n(L.disputed)}, arms hidden`] : [`${n(L.disputed)} disputed fields,`, "arms hidden"])}</svg>`;
}

/** Invented rows in minor units. Nothing here comes from a client document. */
const DOC = {
  opening: 1240000,
  rows: [
    { date: "01/03", desc: "DUITNOW QR SALES 0000", amount: 125000, dir: "CR" },
    { date: "02/03", desc: "FPX SAMPLE SUPPLIER A", amount: 348000, dir: "DR" },
    { date: "03/03", desc: "JOMPAY SAMPLE UTILITY", amount: 61240, dir: "DR" },
    { date: "04/03", desc: "IBG SAMPLE SUPPLIER B", amount: 164280, dir: "DR" },
    { date: "05/03", desc: "CARD SETTLEMENT 0000", amount: 290525, dir: "CR" },
  ],
};
DOC.rows.reduce((bal, row) => (row.balance = bal + (row.dir === "CR" ? row.amount : -row.amount)), DOC.opening);
DOC.closing = DOC.rows[DOC.rows.length - 1].balance;

const SCENARIOS = [
  { id: "right", label: "Read correctly", read: (rows) => rows },
  { id: "sign", label: "Mis-sign one row", read: (rows) => rows.map((r, i) => (i === 3 ? { ...r, dir: "CR", wrong: true } : r)) },
  { id: "drop", label: "Drop one row", read: (rows) => rows.filter((_, i) => i !== 1) },
];

const rm = (minor) => {
  const s = (Math.abs(minor) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return minor < 0 ? `−${s}` : s;
};

function scenarioTable(sc) {
  const read = sc.read(DOC.rows);
  let prev = DOC.opening;
  let credits = 0, debits = 0, firstBreak = null;
  const body = read
    .map((row, i) => {
      const signed = row.dir === "CR" ? row.amount : -row.amount;
      if (signed > 0) credits += signed;
      else debits -= signed;
      const expected = prev + signed;
      const holds = expected === row.balance;
      if (!holds && firstBreak === null) firstBreak = i;
      const off = row.balance - expected;
      prev = row.balance;
      return `<tr class="${holds ? "" : "broken"} ${row.wrong ? "misread" : ""}"><td>${row.date}</td><td class="desc">${esc(row.desc)}</td><td class="amt">${rm(row.amount)} <span class="dir">${row.dir}</span></td><td class="amt">${rm(row.balance)}</td><td class="chk">${holds ? '<span class="ok" aria-label="link holds">✓</span>' : `<span class="bad">✗ off by ${rm(Math.abs(off))}</span>`}</td></tr>`;
    })
    .join("");
  const computed = DOC.opening + credits - debits;
  const identityOff = DOC.closing - computed;
  const rowsRight = read.filter((r) => !r.wrong).length;
  const digitsRight = read.length;
  const verdict =
    sc.id === "right"
      ? "Every link holds and the identity closes. The read is consistent with every balance the bank printed."
      : sc.id === "sign"
        ? `Score each printed figure on its own and this read is perfect: all ${digitsRight} dates, amounts and balances match the page. The chain breaks at exactly one row, by twice its amount, which is the signature of a sign error. Once direction counts, ${rowsRight} of ${DOC.rows.length} rows are right, and cash would be overstated by RM ${rm(Math.abs(identityOff))}.`
        : `${read.length} of ${DOC.rows.length} rows came back, each transcribed perfectly, so precision on returned rows is 100%. The next link breaks by exactly the missing amount, which says what to look for and where.`;
  return `<div class="statement-read" data-scenario="${sc.id}">
<div class="statement-wrap"><table class="statement"><caption class="sr-only">${esc(sc.label)}: synthetic statement read</caption>
<thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col" class="amt">Amount</th><th scope="col" class="amt">Printed balance</th><th scope="col">Chain</th></tr></thead>
<tbody><tr class="open"><td></td><td class="desc">Opening balance</td><td></td><td class="amt">${rm(DOC.opening)}</td><td></td></tr>${body}</tbody>
<tfoot><tr><td></td><td class="desc" colspan="2">Opening + credits − debits</td><td class="amt">${rm(computed)}</td><td class="chk">${identityOff === 0 ? '<span class="ok">= closing</span>' : `<span class="bad">closing is ${rm(DOC.closing)}, off by ${rm(Math.abs(identityOff))}</span>`}</td></tr></tfoot>
</table></div>
<p class="verdict">${esc(verdict)}</p>
</div>`;
}

export function statementExplainer() {
  const buttons = SCENARIOS.map((s, i) => `<button type="button" data-show="${s.id}" aria-pressed="${i === 1}">${esc(s.label)}</button>`).join("");
  return `<div class="explainer" data-default="sign">
<div class="explainer-controls" role="group" aria-label="Choose a read of the synthetic statement" hidden>${buttons}</div>
${SCENARIOS.map(scenarioTable).join("\n")}
<p class="synthetic-note">Synthetic example. The rows, names and amounts are invented for illustration and come from no client document. Amounts in RM; CR is money in, DR money out.</p>
</div>`;
}

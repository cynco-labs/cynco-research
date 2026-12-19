/**
 * The study write-up, as a full-width lead (abstract and headline table) and
 * the body that sits beside the contents list. Every number and every comparative sentence is
 * computed from the derived view, so swapping in the final results file
 * rewrites the findings with it.
 */
import { esc, pct, pp, ci, usd, secs, times, armLabel, armShort, shortName, pval } from "./format.mjs";
import { pareto, forest, effortPanels, latency, coveragePrecision, outcomes, stability, legend, fieldMatrix, failures, glyph } from "./charts.mjs";
import { callout, statusBadge } from "./layout.mjs";
import { pipelineDiagram, statementExplainer, methodDiagram, labelFlow } from "./explainers.mjs";
import { factsOf } from "./model.mjs";
import { scorecard } from "./scorecard.mjs";
import { bibtex } from "./exports.mjs";

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const count = (n) => WORDS[n] ?? String(n);
const Count = (n) => {
  const w = count(n);
  return w[0].toUpperCase() + w.slice(1);
};
const list = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const range = ([a, b]) => (a === b ? `${a}` : `${a} to ${b}`);

let figN = 0;
function figure({ id, title, caption, body, table, wide = false, legendHtml = "" }) {
  figN++;
  return `<figure id="${id}" class="fig${wide ? " wide" : ""}">
<figcaption class="fig-head"><a class="fig-n" href="#${id}" aria-label="Link to figure ${figN}">Figure ${figN}</a> ${title}</figcaption>
${legendHtml}
<div class="fig-body">${body}</div>
<p class="fig-caption">${caption}</p>
${table ? `<details class="fig-data"><summary>Data for figure ${figN}</summary>${table}</details>` : ""}
</figure>`;
}

/** A column is right-aligned when every cell in it is a figure. Empty cells show the app's em dash. */
const FIGURE = /^(?:n\/a|—|baseline|[−+\-]?\$?[\d.,]+(?:%| pp| s| ms|×)?(?: \[.*\])?(?: \/ [\d,]+)?)$/;
function table(head, rows, cls = "") {
  const plain = (c) => String(c).replace(/<[^>]+>/g, "").trim();
  const numeric = head.map((_, i) => i > 0 && rows.every((row) => FIGURE.test(plain(row[i]))));
  const n = (i) => (numeric[i] ? ' class="n"' : "");
  return `<div class="table-wrap"><table class="data ${cls}"><thead><tr>${head.map((h, i) => `<th scope="col"${n(i)}>${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((c, i) => (i === 0 ? `<th scope="row">${c}</th>` : `<td${n(i)}>${c === "n/a" ? "—" : c}</td>`)).join("")}</tr>`)
    .join("")}</tbody></table></div>`;
}

const failRate = (a) => (typeof a.failed === "number" ? `${Math.round(a.failed * a.cases)} / ${a.cases}` : "n/a");

function resultsTable(task) {
  const lined = task.arms.some((a) => a.lines);
  const head = ["Arm", "n", task.meta.metric, "vs production", task.meta.exact, "Failed", "USD / case", "p50", task.arms.some((a) => a.cases < 20) ? "max" : "p95"];
  if (lined) head.push("Coverage", "Precision", "Macro-F1");
  const rows = task.arms.map((a) => {
    const row = [esc(armLabel(a)), a.cases, ci(a.metric), a.isBaseline ? "baseline" : a.delta ? `${pp(a.delta.point)} [${pp(a.delta.lo).replace(" pp", "")}, ${pp(a.delta.hi).replace(" pp", "")}]` : "n/a", ci(a.exact), failRate(a), usd(a.cost), secs(a.p50), secs(a.p95)];
    if (lined) row.push(pct(a.lines?.coverage), pct(a.lines?.precision), a.lines?.macroF1 != null ? a.lines.macroF1.toFixed(3) : "n/a");
    return row;
  });
  return table(head, rows);
}

/** One sentence per measurable task: how production does and which challengers clear it. */
function taskSentence(task, f) {
  const name = task.meta.title.toLowerCase();
  if (!task.measurable) return "";
  const n = f.better.length + f.worse.length + f.suggestive.length + f.unclear.length;
  if (n === 0) {
    return `On ${name}, production scores ${pct(f.base.metric.point)} on ${task.meta.metric.toLowerCase()} and the highest-scoring arm, ${armLabel(f.best)}, ${pct(f.best.metric.point)}. The results carry no interval or paired comparison for this measure, so the difference is not tested.`;
  }
  let s = `On ${name}, production scores ${pct(f.base.metric.point)} on ${task.meta.metric.toLowerCase()}`;
  if (f.better.length === n && n > 0) s += `, and all ${count(n)} challengers score higher on paired comparison`;
  else if (f.better.length) s += `; ${count(f.better.length)} of ${count(n)} challengers score higher on paired comparison`;
  else if (f.suggestive.length) s += `; no challenger clears it once the ${count(n)} comparisons are adjusted for`;
  else s += `; no challenger is distinguishable from it yet`;
  if (f.worse.length) s += `, while ${count(f.worse.length)} score${f.worse.length === 1 ? "s" : ""} lower`;
  s += ".";
  if (f.suggestive.length) s += ` ${suggestiveSentence(f.suggestive, n, task)}`;
  if (f.better.length && f.better.every((a) => a.delta.lo < 0.01)) s += ` Those intervals clear zero by less than a point, on ${range(f.caseRange)} ${task.meta.caseNounPlural} an arm, and an arm that got every case right cannot lose one to resampling, so this is weak evidence.`;
  if (f.cheapestBetter) s += ` The cheapest of those, ${armLabel(f.cheapestBetter)}, costs ${times(f.cheapestBetter.cost / f.base.cost)} as much per ${task.meta.caseNoun}${f.cheapestBetter.cases < f.base.cases ? `, on the ${f.cheapestBetter.cases} of ${f.base.cases} ${task.meta.caseNounPlural} it covers` : ""}.`;
  return s;
}

/** Arms whose interval excludes zero but whose Holm-adjusted test does not, said plainly. */
/** Exact zero-failure bounds, one per group of perfect arms that read the same number of statements. */
function ceilingBounds(arms) {
  const groups = new Map();
  for (const a of arms) {
    const key = `${a.cases}|${a.metric.clusters ?? 1}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  return [...groups.values()]
    .map((g) => {
      const { cases, metric } = g[0];
      const clusters = metric.clusters ?? 1;
      const who = g.length === 1 ? esc(armLabel(g[0])) : `the ${count(g.length)} arms that read ${cases}`;
      return `For ${who}, with no miss in ${cases} statements from ${clusters} accounts, the exact 95% upper bound on the share of statements with an error is ${pct(1 - 0.05 ** (1 / cases))} if statements are independent and ${pct(1 - 0.05 ** (1 / clusters))} if only accounts are.`;
    })
    .join(" ");
}

/** How far the bill result rests on the bill-number definition, from the rule variant that drops it. */
function definitionSentence(task, rules) {
  const v = rules?.find((r) => r.name === "transfer-slip reference is not a bill number");
  if (!task.measurable || !v) return "";
  const arms = Object.entries(v.arms).filter(([, x]) => x.vsBaseline);
  const clear = arms.filter(([, x]) => x.vsBaseline.lo > 0).length;
  return ` That count rests partly on a definition chosen after outputs were seen: on a bank transfer slip, the reference the payer typed counts as the bill number. Under the judges' definition, where it does not, ${clear === arms.length ? `all ${count(arms.length)}` : `${count(clear)} of ${count(arms.length)}`} challengers' paired intervals exclude zero before adjustment (appendix).`;
}

/** The statement contrast that matters to a bookkeeper, stated as counts because no test covers it. */
function countedSentence(task, S) {
  const base = S?.[task.baseline.id];
  if (!task.measurable || !base) return "";
  const clean = task.arms.filter((a) => a.id !== task.baseline.id && S[a.id]?.wrongReads === 0 && a.cases === task.baseline.cases);
  if (!clean.length) return "";
  const models = [...new Set(clean.map((a) => esc(a.name)))];
  return ` In counts, which no test here covers: production read ${n(base.wrongReads)} of its ${n(base.statements - base.failedReads)} statements wrong, and every ${list(models)} arm read all ${n(task.baseline.cases)} right.`;
}

function suggestiveSentence(arms, n, task) {
  const ps = [...new Set(arms.map((a) => pval(a.delta.pHolm)))];
  const same = new Set(arms.map((a) => a.delta.point.toFixed(6))).size === 1;
  const models = [...new Set(arms.map((a) => esc(a.name)))];
  const who = same && arms.length > 2 ? `All ${count(arms.length)} ${list(models)} arms` : list(arms.map((a) => esc(armLabel(a))));
  return `${who} ${arms.length === 1 ? "scores" : "score"} ${same ? pp(arms[0].delta.point) : "higher"} with ${arms.length === 1 ? "an interval" : "intervals"} that exclude${arms.length === 1 ? "s" : ""} zero (unadjusted p = ${list([...new Set(arms.map((a) => pval(a.delta.p)))])}), but Holm adjustment across the ${count(n)} comparisons on ${task.meta.title.toLowerCase()} gives p = ${list(ps)}.${same && arms.length > 1 ? ` The ${count(arms.length)} arms have identical differences, so Holm counts one result ${count(arms.length)} times and is conservative here.` : ""}`;
}

function abstract(m, tasks) {
  const facts = new Map(tasks.map((t) => [t.id, factsOf(t)]));
  const challengers = m.armsDoc.arms.length - 1;
  const challengerModels = m.armsDoc.arms.filter((a) => a.id !== m.study.baseline).map((a) => m.armsDoc.models[a.model]);
  const models = new Set(challengerModels.map((md) => md.name)).size;
  const second = challengerModels.find((md) => md.sameWeightsAs);
  const maxEfforts = Math.max(...Object.values(m.armsDoc.models).map((md) => md.efforts.length));
  const parts = [
    `We hold Cynco's production pipelines for bank statements, bank-line coding and bills fixed and swap only the model inside them. ${Count(challengers)} challenger arms, ${count(models)} models at up to ${count(maxEfforts)} reasoning efforts, are compared with production's model on frozen case sets drawn from real client records.${second ? ` ${esc(second.name)} runs twice, through ${esc(m.armsDoc.models[second.sameWeightsAs].provider)}'s API and through ${esc(second.provider)}, which checks whether the provider changes the answers.` : ""} Intervals treat accounts, vendors or chunks as the independent unit rather than single cases, every comparison with production is paired on the same cases, and the tests are adjusted for the number of challengers.`,
  ];
  for (const t of tasks) parts.push(`${taskSentence(t, facts.get(t.id))}${t.id === "bank-scan" ? countedSentence(t, m.analysis?.["bank-scan"]) : ""}${t.id === "bill-read" ? definitionSentence(t, m.analysis?.["bill-rules"]) : ""}`);
  const held = tasks.filter((t) => t.status === "held");
  if (held.length) parts.push(`${list(held.map((t) => t.meta.title))} results are held in this release: ${held.map((t) => esc(t.meta.hold.charAt(0).toLowerCase() + t.meta.hold.slice(1))).join(" ")}`);
  const cl = tasks.find((t) => facts.get(t.id).lines);
  if (cl) {
    const L = facts.get(cl.id).lines;
    if (L.mostPrecise && !L.mostPrecise.isBaseline) {
      parts.push(
        `Accuracy is not the whole story on coding. ${armLabel(L.mostPrecise)} leaves ${pct(L.mostPrecise.lines.notCoded, 0)} of lines for a person but is right on ${pct(L.mostPrecise.lines.precision, 0)} of those it codes, against ${pct(L.baseLines.precision, 0)} for production. Lines coded to the wrong account, the error a bulk accept posts silently, fall from ${pct(L.baseLines.codedWrong, 0)} with production to ${pct(L.fewestWrong.lines.codedWrong, 0)} with ${armLabel(L.fewestWrong)}.`,
      );
    }
  }
  const pending = tasks.filter((t) => t.status === "pending");
  if (pending.length) parts.push(`${list(pending.map((t) => t.meta.title))} accuracy awaits blind adjudication of the disputed fields, so for ${pending.length === 1 ? "it" : "them"} we report cost and latency only.`);
  return parts.filter(Boolean).map((p) => `<p>${p}</p>`).join("");
}

const tile = (kind, title, body) => `<li><span class="kind">${esc(kind)}</span><strong>${title}</strong><span class="body">${body}</span></li>`;

function findings(tasks, observations) {
  const items = [];
  for (const t of tasks) {
    const f = factsOf(t);
    if (!t.measurable) continue;
    if (f.best && !f.best.isBaseline) {
      const tied = t.arms.filter((a) => a.metric?.point === f.best.metric.point);
      const civ = (d) => (d ? ` (paired ${pp(d.point)}, 95% CI ${pp(d.lo).replace(" pp", "")} to ${pp(d.hi).replace(" pp", "")})` : "");
      if (tied.length > 1) {
        const los = tied.map((a) => a.delta?.lo).filter((v) => typeof v === "number");
        items.push(tile("Measured", `${esc(t.meta.title)}.`, `${Count(tied.length)} arms tie for the highest score, ${pct(f.best.metric.point)}, against production's ${pct(f.base.metric.point)}: ${esc(list(tied.map(armShort)))}.${f.best.metric.point === 1 ? ` Each returned every reference row on every ${t.meta.caseNoun} it read, so they cannot be ranked against each other yet.` : ""}${los.length ? ` On paired comparison the lower bounds of their intervals start at ${pp(Math.min(...los))}.` : ""}`));
      } else {
        items.push(tile("Measured", `${esc(t.meta.title)}.`, `Highest score: ${esc(armLabel(f.best))}, ${pct(f.best.metric.point)} against production's ${pct(f.base.metric.point)}${civ(f.best.delta)}.`));
      }
    }
    if (f.lines?.mostPrecise && !f.lines.mostPrecise.isBaseline) {
      const p = f.lines.mostPrecise;
      items.push(tile("Measured, no interval", `Abstention buys precision.`, `${esc(armLabel(p))} codes ${pct(p.lines.coverage, 0)} of lines and is right on ${pct(p.lines.precision, 0)} of them. Production codes ${pct(f.base.lines.coverage, 0)} and is right on ${pct(f.base.lines.precision, 0)}. A line left open costs a reviewer a moment; a line coded wrong costs a correcting entry later.`));
    }
  }
  const costly = tasks.filter((t) => t.measurable && factsOf(t).cheapestBetter);
  if (costly.length) {
    const cheapestEverywhere = tasks.filter((t) => t.status !== "held").every((t) => t.arms.every((a) => a.isBaseline || a.cost >= t.baseline.cost));
    items.push(tile("Measured", `Every gain costs money.`, `${cheapestEverywhere ? `Production is the cheapest arm on every task this release reads. ` : ""}${costly
      .map((t) => {
        const f = factsOf(t);
        return `On ${t.meta.title.toLowerCase()}, the cheapest arm that beats it, ${armShort(f.cheapestBetter)}, costs ${times(f.cheapestBetter.cost / f.base.cost)} as much.`;
      })
      .join(" ")}`));
  }
  for (const t of tasks.filter((x) => x.status === "pending")) {
    items.push(tile("Status", `${esc(t.meta.title)}: not yet scored.`, `Until the disputed fields are adjudicated, the only labels are the fields every arm agreed on, which every arm matches by construction.`));
  }
  for (const t of tasks.filter((x) => x.status === "held")) {
    const base = t.baseline;
    items.push(tile("Status", `${esc(t.meta.title)}: on hold.`, `${esc(t.meta.hold)} <a href="#scan-held">See the counts</a>.`));
  }
  for (const o of observations) {
    const t = tasks.find((x) => x.id === o.task);
    const verified = t?.arms.map((a) => a.s.extra.verifiedShare).filter((v) => typeof v === "number") ?? [];
    const measured = o.resultsField === "extra.verifiedShare" && verified.length ? ` In this file the verified share ${Math.min(...verified) === Math.max(...verified) ? `is ${pct(verified[0], 0)} for all ${count(verified.length)} arms` : `runs from ${pct(Math.min(...verified), 0)} to ${pct(Math.max(...verified), 0)} across ${count(verified.length)} arms`}, production included.` : "";
    items.push(tile(o.kind, `${esc(o.title)}.`, `${esc(o.text)}${measured}`));
  }
  return `<ol class="findings">${items.join("")}</ol>`;
}

function datasheet(title, rows) {
  return `<section class="datasheet"><h4>${esc(title)}</h4><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl></section>`;
}

/** "204 statements" when the count is known, the bare noun when it is not; `pendingNote` flags the gap once. */
const counted = (v, noun) => (v == null ? noun : `${v.toLocaleString("en-US")} ${noun}`);
const pendingNote = (...vs) => (vs.some((v) => v == null) ? ` <span class="pending">exact counts pending</span>` : "");

export function article(m) {
  figN = 0;
  const { study, tasks, armsDoc } = m;
  const T = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const scan = T["bank-scan"], cls = T["bank-classify"], bill = T["bill-read"];
  const allArms = tasks[0].arms;
  const lgd = legend(allArms);
  const ds = study.datasets;

  const latDomain = (() => {
    const v = tasks.filter((t) => t.status !== "held").flatMap((t) => t.arms.flatMap((a) => [a.p50, a.p95])).filter((x) => typeof x === "number" && x > 0);
    return [10 ** Math.floor(Math.log10(Math.min(...v))), 10 ** Math.ceil(Math.log10(Math.max(...v)))];
  })();

  const caseSpan = tasks.map((t) => `${range(factsOf(t).caseRange)} ${t.meta.caseNounPlural}`);

  const sections = [];

  const lead = `<section id="abstract" class="abstract"><h2 class="sr-only">Abstract</h2>${abstract(m, tasks)}</section>\n${headline(m, tasks)}`;

  sections.push(`<section id="findings"><h2>${m.preliminary ? "Findings so far" : "Findings"}</h2>
<p>Each tile is labelled with what stands behind it: a measurement from the results file, a status, or an observation from the harness that the file does not carry.</p>${findings(tasks, m.observations)}
<p class="aside-note">${m.preliminary ? `These are preliminary. ${esc(study.progressNote)} Arms have scored ${list(caseSpan)} each.` : `Arms scored ${list(caseSpan)} each.`}</p></section>`);

  sections.push(`<section id="intro"><h2><span class="sn">1</span>Why swap only the model</h2>
<p>Most model benchmarks score a model on a task written for the benchmark. An accounting product does not run models that way. Between the document and the ledger sit page splitting, prompts, schemas, deterministic parsers, arithmetic checks and a repair pass, and a model that is better in isolation can be worse once those parts have done their work, or better in ways the checks would have caught anyway.</p>
<p>So this study keeps all of that fixed. The request Cynco's pipeline would send to its production model is intercepted and sent to the arm under test instead, translated into that provider's format, and the answer comes back into the same code a customer's document goes through. The question it answers is narrow and practical: <em>if we changed the model in production tomorrow, what would change for the books?</em></p>
<p>That question has three parts. How often is the output right. When it is wrong, does the pipeline notice, or does the error reach the ledger unseen. And what does each answer cost in money and in time.</p>
</section>`);

  sections.push(`<section id="pipelines"><h2><span class="sn">2</span>Tasks and pipelines</h2>
<p>Three stages of the product are under test. Each is the production code path, called as a customer's upload would call it.</p>
${figure({
    id: "fig-pipelines",
    wide: true,
    title: "The three pipelines. Only the model calls, in blue, change between arms.",
    body: pipelineDiagram(),
    caption: "Everything else runs as it does for a customer: the same prompts, schemas, parsers, checks and repair rules. The bench intercepts the outgoing model request at the network layer, so no line of production code is edited.",
  })}
<h3 id="scan">2.1 Statements on the scan path</h3>
<p>A bank statement is a running ledger the bank has already balanced. Every row prints an amount and the balance after it, and the statement prints the opening and closing balance. Two identities follow. Opening balance plus credits minus debits equals the closing balance. And each printed balance equals the one before it, moved by the row between them.</p>
<p>The pipeline uses both. A statement with a text layer is read by a deterministic parser when its layout is known, in milliseconds and with no model. A scan has no text layer, so a vision model transcribes the pages first and the transcript stands in for the text from then on: the same parser, then a structured model read if the layout is unknown. Every read is checked against the two identities. A read that fails gets one repair prompt carrying the exact arithmetic: which identity failed, by how much, and near which dates the chain breaks. The repair is kept only if it is strictly better, keeps the opening and closing balances the statement prints, and adds no figure the statement does not print. A model asked to make the books balance will otherwise invent the row that balances them.</p>
<p>One detail matters more than it looks. Before checking the chain, the pipeline discards any balance the model returned that does not appear on the page. A balance the model computed itself agrees with its own mistake, so a mis-signed row would pass the check and the error would surface one row later, at the next printed balance.</p>
${figure({
    id: "fig-chain",
    title: "Why a reconciled chain is a stronger signal than field accuracy.",
    body: statementExplainer(),
    caption: "Each row is checked against two numbers the bank printed: the balance before it and the balance after it. A per-field score treats a mis-signed row as correct, because every digit is right. The chain does not, and it says which row to look at.",
  })}
<p>This is why the bench scores a statement row as right only if its date, its signed amount and its running balance all match the reference row, and calls a statement right only if every row matches and the opening and closing balances do too. A transcription that keeps every digit and loses one sign is a wrong statement.</p>
<p>On a scan there is a limit to what the checks can prove. The printed figures the pipeline checks against are themselves the model's transcript, so the check compares the model with itself. A digit misread consistently in both an amount and a balance can pass. That is why the pipeline never imports a scanned statement without a person comparing the transcript with the pages, and why the bench scores against reference rows that no model produced.</p>

<h3 id="coding">2.2 Bank-line coding</h3>
<p>Coding assigns each bank line to an account in the client's chart. The pipeline sends lines in chunks of 25, each with its direction (money in or money out), amount and description, alongside the client's chart of accounts and a short business profile. The model replies with an account code and a confidence for each line, or no answer. Three guards then run on every answer before it becomes a suggestion.</p>
<ul class="tight">
<li><strong>In the chart.</strong> A code the chart does not offer is refused. The bank's own account is not offered, and neither is trade receivables: customer receipts are matched to invoices, never coded by a model.</li>
<li><strong>Confidence above zero.</strong> A zero-confidence answer is treated as no answer.</li>
<li><strong>Direction.</strong> Some pairings are wrong whatever the narrative says. Money received is never an owner's drawing, which is a contra-equity account. Money paid out is never revenue. The one legitimate outflow against revenue is a refund to a customer, and that belongs in sales returns, a contra-revenue account that carries a debit balance and reduces revenue. The chart types returns, refund and discount accounts as contra-revenue, so the guard lets a refund through and refuses a payment coded to plain sales.</li>
</ul>
<p>A refused answer becomes an open line for a person, not a wrong suggestion. The guards move errors out of the costly bucket into the cheap one, which is why the study reports how many lines each arm codes as well as how many it codes right.</p>

<h3 id="bills">2.3 Bill reading</h3>
<p>Bill reading turns a purchase document into a draft bill: supplier, bill number, issue and due dates, currency, subtotal, tax, total and line items. A PDF with a text layer is sent as text, and the pipeline also reads printed evidence from that text on its own: the figures and rows a parser can find without a model. A scan or photo has no text, so the vision model reads the image.</p>
<p>Verification then checks the draft two ways. The arithmetic must tie with no tolerance: each line's quantity times price less its discount gives its amount, the lines add up to the subtotal, and subtotal less discount plus tax and rounding gives the total. And every header field and line must match a distinct printed value. A draft that passes both is <em>verified</em> and skips the reviewer. If the arithmetic fails but the printed evidence is complete and unambiguous, one repair prompt carries the discrepancies back, and the repair is accepted only if it verifies and keeps every field the first read had matched. Without printed evidence, which is every scan and photo, there is nothing independent to verify against, so the bill goes to review.</p>
</section>`);

  const mostPrecise = cls ? factsOf(cls).lines?.mostPrecise : null;

  sections.push(`<section id="data"><h2><span class="sn">3</span>Datasets</h2>
<p>All three case sets are real client records, used with the owner's agreement and never published. They are described here in the manner of a datasheet.${Object.values(ds).some((d) => Object.values(d).some((v) => v == null)) ? " Counts marked pending will be confirmed before the final release." : ""}</p>
<div class="datasheets">
${datasheet("Statements", [
    ["Composition", `Malaysian bank statements: ${counted(ds["bank-scan"].documents, "statements")} from ${counted(ds["bank-scan"].accounts, "accounts")}.${pendingNote(ds["bank-scan"].documents, ds["bank-scan"].accounts)} Only statements of 40 pages or fewer, the production scan cap, are eligible.`],
    ["Unit and cluster", "A case is one statement. Cases are clustered by bank account, because statements from one account share a layout and fail together."],
    ["Reference", "Rows, opening and closing balances from a checked private statement set. No model produced them."],
    ["Preparation", "Each statement is rendered to page images at 150 dpi and rebuilt as a PDF with no text layer, so it takes the scan path."],
    ["Known bias", "A clean render has no skew, blur, stamps or folds. Accuracy here is an upper bound on accuracy for real scans."],
  ])}
${datasheet("Bank lines", [
    ["Composition", `One food-and-beverage client's FY2025 ledger: ${counted(ds["bank-classify"].lines, "bank lines")} from its bank accounts, in chunks of 25.${pendingNote(ds["bank-classify"].lines)}`],
    ["Sampling", "One line per description shape per account, digits removed, so thousands of near-identical QR sales count once, as the app also sends one representative per shape. At most 15 lines per account."],
    ["Reference", "Each line's final account in the ledger, written by the firm's rule engine and held to the bank balance at every month end. Lines the engine marked unmatched, suspense or to confirm with the client are left out."],
    ["What it measures", "Agreement with this firm's coding of this client, not independent truth. See section 8."],
  ])}
${datasheet("Purchase documents", [
    ["Composition", `One client's filed purchase documents: ${counted(ds["bill-read"].documents, "documents")} from ${counted(ds["bill-read"].vendors, "vendors")}, across cost of sales, overheads and professional fees.${pendingNote(ds["bill-read"].documents, ds["bill-read"].vendors)} At most four per vendor; exact duplicates removed.`],
    ["Unit and cluster", "A case is one document, clustered by vendor."],
    ["Reference", `Silver and judged field labels, described in section 4.4.${bill?.meta.labelling ? ` ${labellingSentence(bill.meta.labelling)}` : ""}`],
    ["Known bias", "One client, so one set of suppliers and layouts. Vendor-level clustering widens the intervals to reflect it."],
  ])}
</div>
</section>`);

  sections.push(`<section id="method"><h2><span class="sn">4</span>Method</h2>
<p>The harness exists to make one comparison fair: the same cases, the same pipeline, a different model. Each step below removes one way a difference could come from something other than the model.</p>
${figure({
    id: "fig-method",
    wide: true,
    title: "The harness. One step swaps the model; the rest hold everything else still.",
    body: methodDiagram(study.method),
    caption: "Cases are fixed before any model runs, the swap happens at the network layer, answers are cached so scoring changes replay for free, a run that hit a network or provider fault is voided, not scored, and every interval treats clusters as the independent unit and pairs each arm with production.",
  })}
<h3>4.1 Frozen case sets</h3>
<p>Each task's manifest of cases was written once, before any model ran, and is only read afterwards. Its order is a seeded hash shuffle interleaved across clusters, so every prefix of the manifest is spread over as many accounts, vendors or chunks as it can reach. ${m.preliminary ? "A partial run, like the one these preliminary numbers come from, is" : "A partial run is"} therefore a fair sample of the whole rather than the first account's statements. No case was added, removed or reordered after a result was seen.</p>
<h3>4.2 Arms</h3>
<p>An arm is one model at one reasoning effort. Production's configuration, ${esc(armsDoc.models.luna.name)} with no reasoning effort, is the baseline every other arm is read against.</p>
${table(
    ["Model", "Provider", "Model ID", "Efforts", "PDF input", "USD per 1M in / cached / out"],
    Object.values(armsDoc.models).map((md) => [esc(md.name), esc(md.provider), `<code>${esc(md.apiModel)}</code>`, esc(md.efforts.join(", ")), md.pdfInput === "native" ? "native" : "page images, 150 dpi", `${md.price.input} / ${md.price.cachedInput} / ${md.price.output}${md.pricePeak ? ` <span class="dim">(peak ${md.pricePeak.input} / ${md.pricePeak.cachedInput} / ${md.pricePeak.output})</span>` : ""}`]),
    "arms",
  )}
<p>A reasoning model spends output tokens thinking before it writes its answer. Production sets output caps sized for a model that does not think, so each reasoning arm gets headroom on top of production's cap: ${armsDoc.reasoningHeadroom.low.toLocaleString("en-US")} tokens at low effort, ${armsDoc.reasoningHeadroom.medium.toLocaleString("en-US")} at medium and ${armsDoc.reasoningHeadroom.high.toLocaleString("en-US")} at high, clamped to the provider's maximum. Without it an arm would be scored on the cap, not the model. Reasoning arms run at their provider's default temperature, the only one they accept. DeepSeek reads no PDFs, so its arms receive each page as a 150 dpi image, which is what production would have to send it. It maps a requested medium effort to high, so it has no medium arm.${Object.values(armsDoc.models).filter((md) => md.sameWeightsAs).map((md) => ` The same weights are also served by ${esc(md.provider)} (<code>${esc(md.apiModel)}</code>), at a flat ${md.price.input} / ${md.price.cachedInput} / ${md.price.output} USD per million tokens. Those arms get the same page images and the same headroom, so the two providers can be compared on the same cases.`).join("")}</p>
<h3>4.3 The model-only swap</h3>
<p>The pipeline sends every model request to one gateway endpoint in the shape its production model takes. The bench wraps the network call, takes that request, and sends it to the arm under test in its provider's wire format, then returns the answer in the shape the pipeline reads. Prompts, schemas, page splitting, verification and repair all run unchanged. Every answer is cached by arm, repeat and exact request, so a rerun or a change to scoring replays the same answers at no cost, and a repeat with a new index measures run-to-run variance with fresh calls.</p>
<p>A provider fault, such as a rate limit or a server error, is retried, up to ${count(study.method.maxAttempts)} attempts in all, and counted. A fault in the bench itself is reported and left unrecorded so the next run retries it. The harness voids any run that hit a network or provider fault rather than scoring it, so neither kind scores as the model's answer. An answer that comes back but is unusable, such as unreadable output or a refusal, is the model's answer and scores as a failure.</p>
${m.observations.filter((o) => o.kind === "Infrastructure fault").map((o) => callout("info", `<p><strong>${esc(o.title)}.</strong> ${esc(o.text)}</p>`, o.title)).join("")}
<h3 id="labels">4.4 Scoring and labels</h3>
<p><strong>Statements.</strong> A row is a date, a signed amount and a running balance in minor units. Returned rows are matched to reference rows as a multiset, so a statement printed newest first and read that way is not wrong. The partial score is the share of reference rows matched. A statement is exactly right when every row matches, no extra row is returned and both end balances are right.</p>
<p><strong>Coding.</strong> A line is right when its code equals the ledger's. Line accuracy is the share of all lines coded right, coverage the share coded at all, and precision the share of coded lines that are right, so line accuracy is coverage times precision. Macro-F1 averages F1 across accounts so that rare accounts count as much as common ones. A chunk is exactly right only if all 25 lines are${cls && cls.arms.every((a) => a.exact?.point === 0) ? ", which no arm has yet managed on any chunk" : ""}, so the chunk-level figure is reported but not used.</p>
<p><strong>Bills.</strong> No bill in this set was ever labelled, so labels are built from the runs without trusting any one arm. Fields are compared after normalisation: case, spacing, punctuation and company suffixes do not count, RM is MYR, and amounts compare to the cent. Three pairs of answers are scored as one: a bill with no subtotal line has the total as its subtotal, a bill with no due date is due on issue, and no tax reads the same as 0.00 or blank. A field every answering arm agrees on is a <em>silver</em> label. A disputed field goes to two judges from model families that are not arms${bill?.meta.labelling?.judges ? ` (${list(bill.meta.labelling.judges.map(esc))})` : ""}. Each reads the bill itself and picks among the distinct answers, shown shuffled with no arm named and no vote count, or writes another value, and must quote where the bill prints it. On a bill with a text layer, an answer whose quote the text does not contain is void. A disputed field is labelled only when both judges agree. Separately, deterministic rules over the text layer settle the fields they can: the vendor is the supplier, never the bank or marketplace that carried the payment, and any other field takes the one candidate printed beside its label. Where the rules settled a field, the judges' answer must match them too. The judges also re-check a random tenth of the silver fields, mixed in and unmarked, to measure how often unanimous arms are wrong. The field definitions the judges work from are part of the published method: the bill number is the document's own number, not an order or payment reference. Scoring makes one exception, chosen by Cynco after outputs were seen: a bank transfer slip has no number of its own, so there the reference the payer typed on the payment line counts as right, as does a blank. The judges' definition is scored alongside it in the appendix. One case has two defensible answers and is left unscored: on a marketplace purchase the bill prints the seller while the firm files it under the marketplace, so the vendor of those ${n(bill?.meta.labelling?.ambiguous ?? 0)} bills is not scored.</p>
${bill?.meta.labelling ? figure({
    id: "fig-labels",
    title: "Where a bill label comes from",
    body: labelFlow(bill.meta.labelling),
    caption: labellingCaption(bill.meta.labelling),
  }) : ""}
${bill?.meta.labelling?.judgeLabelled ? labelChecks(bill.meta.labelling) : `<p>Silver labels have a known blind spot: when every model makes the same mistake, the label is wrong and no arm is penalised. The audit sample estimates how large that blind spot is. Until the disputed fields are adjudicated, the only labels are silver and every arm matches them by construction, so a field accuracy computed now says nothing. This release reports no bill accuracy for that reason.</p>`}
<h3>4.5 Statistics</h3>
<p>Cases from one account, vendor or chunk are not independent: they share a layout, a supplier or a prompt. Every interval is therefore a 95% cluster-robust t interval: the variance of the mean is estimated from cluster totals with the small-sample correction G/(G − 1), and the critical value comes from Student's t with G − 1 degrees of freedom, where G is the number of clusters (14 chunks, 16 accounts, 51 vendors). With this few clusters a percentile bootstrap undercovers, so the bootstrap that earlier releases reported, ${n(study.method.bootstrapDraws)} cluster draws from a fixed seed, is kept beside each interval in the results file and compared in the appendix. Intervals are clamped to the range the measure can take. Differences from production are paired: each arm's score on a case minus production's on the same case, over the cases both arms ran. Pairing removes the variation between cases, which is most of the variation. Each paired difference also carries a t test, and the p-values are Holm-adjusted across every challenger on the same task. A difference counts as better or worse only when its interval excludes zero and the adjusted test agrees; one that clears zero only before adjustment is reported as such. Repeat 0 is the headline run; further repeats feed only the stability figures.</p>
<p>A sample with no errors has no variance, so an arm that got every case right shows a zero-width interval. Where that happens the text gives the exact 95% upper bound on its error rate instead, once treating cases as independent and once treating only clusters as independent. The scoring, labelling, inference and rerun choices made after outputs were seen are listed in the decision log in the appendix, and the bill scores are recomputed without each scoring rule. Every measure in section 6 was defined after the results were known, so that section is exploratory.</p>
<p>Cost is the sum over every call a case made, at each provider's list price on ${esc(armsDoc.pricesRead)}, with cached input priced separately and DeepSeek's peak-hour price applied by the time each call ran. Wall time is per case, from first request to scored output, with several cases in flight at once, so it includes queueing at the provider.</p>
</section>`);

  const res = [];
  const read = tasks.filter((t) => t.status !== "held");
  const heldTasks = tasks.filter((t) => t.status === "held");
  res.push(`<section id="results"><h2><span class="sn">5</span>Results</h2>${m.preliminary ? callout("warning", `<p><strong>Preliminary.</strong> ${esc(study.progressNote)}</p>`) : ""}
${heldTasks.map((t) => `<h3 id="scan-held">${esc(t.meta.title)}: on hold</h3>
${callout("info", `<p>${esc(t.meta.hold)}</p>`)}
<p>${heldEvidence(t)} The counts below are the results file's own. A failure here means nothing usable came back for that ${esc(t.meta.caseNoun)}; the file does not say why, and some of these may be faults outside the model. ${heldNote(t, armsDoc)}</p>
${figure({
    id: `fig-failed-${t.id}`,
    title: `${esc(t.meta.title)}: ${esc(t.meta.caseNounPlural)} with nothing usable returned`,
    legendHtml: legend(allArms, { efforts: false }),
    body: failures(t, m.preliminary),
    caption: `Counts from the results file, repeat 0. The full row for each arm, including the accuracy and cost figures this release does not interpret, is in the data table and in the appendix.`,
    table: resultsTable(t),
  })}`).join("")}
<h3 id="frontier">5.1 Accuracy against cost</h3>
<p>Each panel plots one task${heldTasks.length ? `; ${list(heldTasks.map((t) => t.meta.title.toLowerCase()))} ${heldTasks.length === 1 ? "is" : "are"} left out while held` : ""}. Cost is on a log scale because within a task the arms differ in cost by up to ${times(Math.max(...read.map((t) => factsOf(t).maxCost / factsOf(t).minCost)))}. The stepped line is the frontier: arms no other arm beats on both accuracy and cost, judged on point estimates. Hollow, half-filled and solid markers are low, medium and high effort; thin lines join one model's efforts.</p>
${read
    .map((t) =>
      figure({
        id: `fig-pareto-${t.id}`,
        title: `${esc(t.meta.title)}: ${t.measurable ? `${esc(t.meta.metric.toLowerCase())} against cost per ${esc(t.meta.caseNoun)}` : "cost per case only"}`,
        legendHtml: lgd,
        body: pareto(t, m.preliminary),
        caption: t.measurable
          ? `${t.arms.some((a) => a.metric && a.metric.lo != null) ? `Whiskers are 95% cluster-robust t intervals over ${esc(t.meta.clusterPlural)}.` : "The results carry no interval for this measure, so no whiskers are drawn."} ${esc(t.meta.metric)} is the ${esc(t.meta.metricNote)}.`
          : `No accuracy axis: this task cannot be scored until the disputed fields are adjudicated.`,
        table: resultsTable(t),
      }),
    )
    .join("")}
${scan?.measurable && factsOf(scan).ceiling.length > 1 ? `<p>On statements, ${count(factsOf(scan).ceiling.length)} arms returned every reference row of every statement they read. Their intervals collapse to a point because a sample with no errors has no variance, not because the rate is known to be 100%. ${ceilingBounds(factsOf(scan).ceiling)} Production ${scan.baseline.failed > 0 ? `failed outright on ${failRate(scan.baseline)} statements and` : ""} scored ${pct(scan.baseline.metric.point)}.</p>` : ""}

<h3 id="paired">5.2 Paired differences from production</h3>
<p>The frontier compares point estimates. The forest plots below compare each challenger with production on the same cases, which is the comparison that decides whether a switch would help.</p>
${tasks
    .filter((t) => t.measurable && forest(t, false))
    .map((t) => figure({ id: `fig-forest-${t.id}`, title: `${esc(t.meta.title)}: difference from production`, body: forest(t, m.preliminary), table: table(["Arm", "Paired difference", "95% CI low", "95% CI high", "p", "Holm p", "Pairs", "Clusters"], t.arms.filter((a) => a.delta).map((a) => [esc(armLabel(a)), pp(a.delta.point), pp(a.delta.lo), pp(a.delta.hi), pval(a.delta.p), pval(a.delta.pHolm), a.delta.n, a.delta.clusters ?? "n/a"])), caption: `A value in bold clears zero and survives Holm adjustment across the challengers on this task. ${(() => {
      const f = factsOf(t);
      return f.suggestive.length ? `${list(f.suggestive.map((a) => esc(armShort(a))))} clear${f.suggestive.length === 1 ? "s" : ""} zero only before adjustment. ` : "";
    })()}${(() => {
      const f = factsOf(t);
      const thin = f.better.filter((a) => a.delta.lo < 0.01);
      if (!thin.length) return "";
      return thin.length === f.better.length
        ? `${f.better.length === 1 ? "The one that clears it does" : `All ${count(f.better.length)} that clear it do`} so by less than one point at the lower bound.`
        : `${Count(thin.length)} of the ${count(f.better.length)} that clear it do so by less than one point at the lower bound.`;
    })()}` }))
    .join("")}

<h3 id="effort">5.3 Effort</h3>
<p>More effort means more reasoning tokens, which costs more and takes longer. The panels below show what it buys.</p>
${read
    .map((t) => {
      const panels = effortPanels(t, m.preliminary);
      return figure({
        id: `fig-effort-${t.id}`,
        title: `${esc(t.meta.title)}: ${t.measurable ? "accuracy, cost and time" : "cost and time"} by effort`,
        legendHtml: legend(allArms.filter((a) => !a.isBaseline), { efforts: false }),
        body: `<div class="panels panels-${panels.length}">${panels.join("")}</div>`,
        caption: `Lines join one model's efforts; markers are offset slightly so intervals do not overlap. The dashed line is production, which has no effort setting. Cost and time are on log scales.`,
        table: table(["Arm", t.measurable ? t.meta.metric : null, "USD / case", "p50"].filter(Boolean), t.arms.map((a) => [esc(armLabel(a)), t.measurable ? ci(a.metric) : null, usd(a.cost), secs(a.p50)].filter((c) => c !== null))),
      });
    })
    .join("")}
${effortSentence(tasks)}

${cls ? `<h3 id="abstention">5.4 Coverage and precision in coding</h3>
<p>An arm can raise line accuracy by coding more lines or by coding them better, and the two are not worth the same. A line left open is a prompt for a person, who codes it in a moment. A line coded to the wrong account becomes a suggestion that is accepted in bulk with the rest, and is found later at reconciliation or review, if at all.</p>
${figure({
      id: "fig-coverage",
      title: "Coding: coverage against precision",
      legendHtml: lgd,
      body: coveragePrecision(cls, m.preliminary),
      caption: `Each curve joins points of equal line accuracy, since line accuracy is coverage times precision. Moving right codes more lines; moving up codes them better. Coverage counts lines the arm coded and the guards kept, so an open line is either the model declining or a guard refusing its answer. These figures pool lines across ${esc(cls.meta.clusterPlural)} and carry no interval.`,
      table: table(["Arm", "Coverage", "Precision when coded", "Line accuracy", "Coded wrong", "Not coded"], cls.arms.filter((a) => a.lines).map((a) => [esc(armLabel(a)), pct(a.lines.coverage), pct(a.lines.precision), pct(a.lines.accuracy), pct(a.lines.codedWrong), pct(a.lines.notCoded)])),
    })}
${figure({
      id: "fig-outcomes",
      title: "Coding: where each line ends up",
      body: `<ul class="legend"><li><span class="sw seg-right"></span>coded right</li><li><span class="sw seg-wrong"></span>coded to a different account</li><li><span class="sw seg-open"></span>left open for a person</li></ul>${outcomes(cls, m.preliminary)}`,
      table: table(["Arm", "Coded right", "Coded wrong", "Left open"], cls.arms.filter((a) => a.lines).map((a) => [esc(armLabel(a)), pct(a.lines.accuracy), pct(a.lines.codedWrong), pct(a.lines.notCoded)])),
      caption: "Coded wrong is coverage minus line accuracy: lines that would be posted to a different account than the firm's ledger holds if the suggestions were accepted as they stand.",
    })}
${mostPrecise && !mostPrecise.isBaseline ? `<p>${esc(armLabel(mostPrecise))} is the clearest case. It codes ${pct(mostPrecise.lines.coverage, 0)} of lines against production's ${pct(cls.baseline.lines.coverage, 0)}, but its precision is ${pct(mostPrecise.lines.precision, 0)} against ${pct(cls.baseline.lines.precision, 0)}. Its line accuracy, ${pct(mostPrecise.lines.accuracy)}, ${mostPrecise.lines.accuracy < factsOf(cls).best.metric.point ? `is below the best arm's ${pct(factsOf(cls).best.metric.point)}, yet it posts the fewest lines to the wrong account` : "is also the best"}. For a firm that accepts suggestions in bulk, that is the number to watch.</p>` : ""}` : ""}

${tasks.some((t) => t.arms.some((a) => a.variance)) ? `<h3 id="stability">5.5 Stability across repeats</h3>
<p>The same request sent twice does not always get the same answer. ${tasks.filter((t) => t.arms.some((a) => a.variance)).map((t) => t.meta.title).join(" and ")} ran repeats with fresh calls; the figure shows the share of cases whose score moved.</p>
${tasks
      .filter((t) => stability(t, false))
      .map((t) =>
        figure({
          id: `fig-stability-${t.id}`,
          title: `${esc(t.meta.title)}: how often a score changed on a repeat`,
          body: stability(t, m.preliminary),
          caption: `Mean spread is the average gap between an arm's best and worst score on the same case across repeats, in percentage points. Each arm has ${range([Math.min(...t.arms.filter((a) => a.variance).map((a) => a.variance.cases)), Math.max(...t.arms.filter((a) => a.variance).map((a) => a.variance.cases))])} ${esc(t.meta.caseNounPlural)} run at least twice; the results file does not say how many repeats each had.`,
          table: table(["Arm", `${t.meta.caseNounPlural} repeated`, "Changed", "Mean spread"], t.arms.filter((a) => a.variance).map((a) => [esc(armLabel(a)), a.variance.cases, pct(a.variance.changed), pp(a.variance.meanSpread).replace("+", "")])),
        }),
      )
      .join("")}
${stabilitySentence(tasks)}` : ""}

${bill && !bill.measurable ? `<h3 id="bill-status">5.6 Bills: awaiting labels</h3>
<p>Bill accuracy is pending human adjudication. The accuracy fields in this release's results file were scored only against the fields every arm agreed on, so they carry no information, and the site neither plots nor quotes them. Cost and latency are real and appear in section 7. <a href="#fig-labels">Section 4.4</a> shows where the labels stand.</p>` : ""}
${providerSection(tasks, armsDoc, m.preliminary)}
${bill && bill.measurable ? `<h3 id="bill-status">5.6 Bills by field</h3>
<p>Field accuracy is the share of a bill's labelled fields read right, averaged over bills, against the silver labels and ${n(bill.meta.labelling.judgeLabelled)} labels both judges agreed on (<a href="#fig-labels">section 4.4</a>). The headline figure carries a cluster-robust interval over vendors and a paired difference from production; the per-field figures below carry no interval.</p>
${figure({
      id: "fig-fields",
      title: "Bills: accuracy by field",
      body: fieldMatrix(bill, m.preliminary) ?? "",
      caption: "Share of labelled values read right, per field. A failed read scores every field wrong; a field with no label yet is left out.",
      table: table(["Arm", "Field accuracy", "Every field right", ...Object.keys(bill.arms[0].s.extra).filter((k) => !["verifiedShare", "fieldAccuracy", "billAllFieldsRight"].includes(k))], bill.arms.map((a) => [esc(armLabel(a)), pct(a.s.extra.fieldAccuracy), pct(a.s.extra.billAllFieldsRight), ...Object.entries(a.s.extra).filter(([k]) => !["verifiedShare", "fieldAccuracy", "billAllFieldsRight"].includes(k)).map(([, v]) => pct(v))])),
    })}` : ""}
</section>`);
  sections.push(res.join(""));

  const verifier = bill ? m.observations.find((o) => o.task === bill.id && o.resultsField === "extra.verifiedShare") : null;
  sections.push(`<section id="errors"><h2><span class="sn">6</span>Error analysis: which errors cost</h2>
<p>An error a person reviews costs a few minutes. An error that passes every check and is accepted without review is posted to the ledger, flows into the trial balance, the tax return and the management accounts, and is found at reconciliation, at year end, or by an auditor. Correcting it then means reversing entries, sometimes in a closed period. The costly error is the one that is <em>accepted and wrong</em>, and each pipeline has its own gate that decides what is accepted.</p>
<p>Every measure in this section was defined after the results were known. It describes these runs and tests nothing.</p>
${table(
    ["Pipeline", "What counts as accepted", "Accepted and wrong in this release"],
    [
      ["Statements, scan path", "Nothing. A scan always asks a person to compare the transcript with the pages.", scan ? (scan.arms.every((a) => !a.s.accepted) ? "none accepted, for every arm, by design" : list(scan.arms.filter((a) => a.s.acceptedWrong > 0).map((a) => `${armShort(a)} ${pct(a.s.acceptedWrong)}`)) || "no accepted statement was wrong") : "n/a"],
      ["Bank-line coding", "A coded line is a suggestion the user accepts in bulk.", cls?.arms.some((a) => a.lines) ? `${pct(Math.min(...cls.arms.filter((a) => a.lines).map((a) => a.lines.codedWrong)), 0)} to ${pct(Math.max(...cls.arms.filter((a) => a.lines).map((a) => a.lines.codedWrong)), 0)} of lines coded wrong` : "n/a"],
      ["Bill reading", "A verified bill skips the reviewer.", bill ? (verifier ? "not a model metric: see below" : "accuracy pending labels") : "n/a"],
    ],
    "gates",
  )}
<p><strong>Statements.</strong> On the scan path the gate is closed for every arm, so accepted-and-wrong is zero by construction and the comparison is about how much work the reviewer inherits. A read that reconciles needs a glance; a read with a broken chain needs the reviewer to find the row. ${scan && !scan.measurable ? `Statement results are held in this release (<a href="#scan-held">see section 5</a>), so that work is not yet measured.` : "The worst case is a wrong read whose balances still add up, because the arithmetic check passes it and only a line-by-line comparison would find it."}</p>
${m.analysis ? statementErrors(m.analysis["bank-scan"], tasks) : ""}
<p><strong>Coding.</strong> The chunk-level accepted figures in the results file are uninformative here: any chunk with one coded line counts as accepted, and a chunk counts as right only if all 25 lines are${cls && cls.arms.every((a) => a.s.accepted === 1 && a.s.acceptedWrong === 1) ? ", so every arm scores 100% accepted and 100% accepted-and-wrong" : ""}. The line-level equivalent is the coded-wrong share in <a href="#fig-outcomes">section 5.4</a>, and it is where arms differ most.</p>
${m.analysis ? codingErrors(m.analysis["bank-classify"], tasks) : ""}
${m.analysis && bill?.measurable ? billErrors(m.analysis["bill-read"], m.analysis["bill-rules"], tasks) : ""}
<p><strong>Bills.</strong> ${verifier ? `${esc(verifier.text)} The results file agrees: its verified share is ${list([...new Set(bill.arms.map((a) => pct(a.s.extra.verifiedShare, 0)))])} for ${bill.arms.length === 1 ? "the one arm" : `all ${count(bill.arms.length)} arms`}, production included. No figure on this site compares arms on it.` : "Bill accuracy awaits labels."}</p>
<p><strong>Failures.</strong> ${tasks
    .map((t) => {
      const failing = t.arms.filter((a) => a.failed > 0);
      return failing.length ? `On ${t.meta.title.toLowerCase()}, ${list(failing.map((a) => `${armShort(a)} failed on ${failRate(a)}`))}.` : `On ${t.meta.title.toLowerCase()}, no arm failed outright.`;
    })
    .join(" ")} A failure scores zero and goes to a person with the reason shown; it is never accepted.${heldTasks.length ? ` The ${list(heldTasks.map((t) => t.meta.title.toLowerCase()))} counts are on hold and are not read as model errors (<a href="#scan-held">section 5</a>).` : ""}</p>
</section>`);

  sections.push(`<section id="cost"><h2><span class="sn">7</span>Cost and latency</h2>
<p>${read
    .map((t) => {
      const sorted = [...t.arms].sort((a, b) => a.cost - b.cost);
      const lo = sorted[0], hi = sorted[sorted.length - 1];
      return `On ${t.meta.title.toLowerCase()}, cost per ${t.meta.caseNoun} runs from ${usd(lo.cost)} (${armShort(lo)}) to ${usd(hi.cost)} (${armShort(hi)}), a factor of ${times(hi.cost / lo.cost)}.`;
    })
    .join(" ")} ${read.every((t) => t.arms.every((a) => a.isBaseline || a.cost >= t.baseline.cost)) ? `Production's model is the cheapest on every task shown. ` : ""}${read.some((t) => new Set(t.arms.map((a) => a.cases)).size > 1) ? "Where arms scored different numbers of cases, as the Workers AI arms on bills did, each mean is over that arm's own cases. " : ""}Prices are list prices and change; the token counts behind them are in the run records, so cost can be recomputed at any price.</p>
<p>We have two quantiles of wall time per arm, not the distribution, so the figure draws the range from median to the upper quantile. With fewer than 20 cases the 95th percentile is the slowest case, and the figure labels it as the maximum.</p>
${read
    .map((t) =>
      figure({
        id: `fig-latency-${t.id}`,
        title: `${esc(t.meta.title)}: wall time per ${esc(t.meta.caseNoun)}`,
        body: latency(t, m.preliminary, latDomain),
        table: table(["Arm", "n", "p50", t.arms.some((a) => a.cases < 20) ? "max" : "p95"], t.arms.map((a) => [esc(armLabel(a)), a.cases, secs(a.p50), secs(a.p95)])),
        caption: `Dot is the median, tick the ${t.arms.some((a) => a.cases < 20) ? "slowest case" : "95th percentile"}. Every panel shares one log axis. Times include every call a case made, repairs included, and queueing at the provider.`,
      }),
    )
    .join("")}
</section>`);

  sections.push(`<section id="validity"><h2><span class="sn">8</span>Threats to validity</h2>
<p>Each threat below says which way it could move the numbers and what the study does about it. None of them is removed by more arms or a longer run.</p>
<div class="table-wrap"><table class="data threats"><thead><tr><th scope="col">Threat</th><th scope="col">What it does to the numbers</th><th scope="col">What we do</th></tr></thead><tbody>${threats(m, tasks, caseSpan).map(([t, effect, response]) => `<tr><th scope="row">${t}</th><td>${effect}</td><td>${response}</td></tr>`).join("")}</tbody></table></div>
</section>`);

  sections.push(`<section id="repro"><h2><span class="sn">9</span>Reproducibility and open data</h2>
<p>We publish everything except the documents. The documents are client records: bank statements, a ledger and purchase bills. They cannot be released, and the site shows none of their contents. What is released:</p>
<ul class="files">
<li><a href="results.json" download>results.json</a> <span class="dim">the aggregate results, exactly as the report script emitted them.${bill && !bill.measurable ? " In this release the bill-read accuracy fields in <code>extra</code> were scored against unanimous fields only and carry no information; use its cost and latency only." : ""} SHA-256 <code class="hash">${m.resultsSha256}</code></span></li>
<li><a href="results.csv" download>results.csv</a> <span class="dim">one row per task and arm, the view this page reads. Scores of a task that is on hold or awaiting labels are left empty.</span></li>
<li><a href="study.json" download>study.json</a> <span class="dim">study ID, version, status, task definitions, labelled observations, caveats and changelog</span></li>
<li><a href="arms.json" download>arms.json</a> <span class="dim">model cards and arm definitions: provider, model, effort, input mode, token limits, reasoning headroom and prices</span></li>
<li><a href="/schema/results.v1.schema.json">results.v1.schema.json</a> <span class="dim">JSON Schema 2020-12 for the results file; every field is documented</span></li>
<li><a href="croissant.json" download>croissant.json</a> <span class="dim">Croissant-style metadata describing <code>results.csv</code> field by field. It describes the published aggregates only; the documents are private.</span></li>
<li><a href="CITATION.cff" download>CITATION.cff</a> <span class="dim">citation metadata in the Citation File Format</span></li>
</ul>
<p>The page also embeds a schema.org <code>Dataset</code> description as JSON-LD, so dataset search engines can index the release.</p>
<h3>How to reproduce</h3>
<ol class="tight">
<li><strong>Check the page against the file.</strong> Every figure and every number in the text is computed from <code>results.json</code> when the site is built, and the build refuses a file that does not match the schema. Download the file, verify its SHA-256, and recompute any figure from it or from <code>results.csv</code>.</li>
<li><strong>Replay a run.</strong> With the documents, the bench reproduces a run exactly: manifests are frozen, every answer is cached by arm, repeat and exact request, so a rescore replays the same answers at no cost, and the intervals are computed in closed form, with the comparison bootstrap on a fixed seed, so they come out the same.</li>
<li><strong>Run the design on your own documents.</strong> The harness runs inside Cynco's application code and is not published. Section 4 describes it: wrap the pipeline's outgoing model request, translate it to each arm's provider using <code>arms.json</code>, freeze and interleave the manifest, cache answers, void faulted runs, and compute cluster-robust intervals with pairing.</li>
</ol>
<h3>Licence</h3>
<p>${esc(study.license.scope)} They are released under <a href="${esc(study.license.url)}" rel="license">${esc(study.license.name)}</a> (<code>${esc(study.license.id)}</code>).</p>
<h3>Cite</h3>
<pre class="cite"><code>${esc(bibtex(m))}</code></pre>
<h3>Changelog</h3>
<ol class="changelog">${study.changelog.map((c) => `<li><span class="ver">v${esc(c.version)}</span> <time datetime="${esc(c.date)}">${esc(c.date)}</time> ${statusBadge(c.status)} ${esc(c.note)}</li>`).join("")}</ol>
</section>`);

  sections.push(`<section id="appendix"><h2>Appendix: full results</h2>${tasks.map((t) => `<h3>${esc(t.meta.title)}</h3>${t.status === "held" ? `<p class="dim small">On hold: these figures are published as the results file has them and are not interpreted in this release.</p>` : ""}${resultsTable(t)}`).join("")}
${robustness(m, tasks)}
<p class="dim small">n is cases scored in the headline run. Intervals are 95% cluster-robust t intervals; a dash marks a figure the task does not define or cannot yet score. Failed counts cases with no usable output.</p></section>`);

  return { lead, body: sections.join("\n") };
}

const n = (x) => x.toLocaleString("en-US");

function labellingSentence(L) {
  return `${n(L.bills)} bills times ${count(L.fieldsPerBill)} fields gives ${n(L.fieldsExtracted)} fields; every model agrees on ${n(L.unanimous)} and ${n(L.disputed)} are disputed.`;
}

const labellingCaption = (L) =>
  L.judgeLabelled
    ? `Counts from the labelling run, not the results file. ${labellingSentence(L)} ${n(L.judgeLabelled)} of the ${n(L.disputed)} disputed fields become labels from the judges' agreed answer; ${n(L.unlabelled)} without an agreed answer and ${n(L.ambiguous ?? 0)} marketplace vendors are left unscored. The judges also re-checked ${n(L.auditFields)} unanimous fields, a ${pct(L.auditShare, 0)} audit, and overturned ${n(L.auditOverturned)}.`
    : `Counts from the labelling queue, not the results file. ${labellingSentence(L)} ${n(L.queuedFields)} fields on ${n(L.queuedBills)} bills are queued for blind labelling, including a ${pct(L.auditShare, 0)} audit of the unanimous fields, which estimates how often every arm agrees on a wrong answer.`;

/** What the bill labels rest on: judge agreement, the text-rule cross-check, the quote check and the audit. */
const labelChecks = (L) =>
  `<p>Silver labels have a known blind spot: when every model makes the same mistake, the label is wrong and no arm is penalised. The judges overturned ${n(L.auditOverturned)} of the ${n(L.auditFields)} audited unanimous fields${L.auditOverturned === 0 ? ", so the blind spot is too small to measure at this sample size" : `, so the blind spot is about ${pct(L.auditOverturned / L.auditFields)} of fields`}. On the disputed fields the two judges gave the same answer on ${n(L.judgeAgreed)} of the ${n(L.judgeUsable)} where both answers were usable (${pct(L.judgeAgreed / L.judgeUsable)}), and each matched the text rules on all ${n(L.textSettled)} fields the rules settled. That match is not fully independent: most rule-settled fields are vendors, and the judges were given the same rule that a bank or marketplace carrying the payment is not the vendor. ${n(L.quotesVoided)} answers were voided because their quote was not on the bill. No bill label was decided by a person.</p>`;

/** What the held file shows, computed, so the reason for the hold is on the page without reading a score from it. */
function heldEvidence(t) {
  const fails = t.arms.map((a) => a.failed).filter((v) => typeof v === "number");
  const p50s = t.arms.map((a) => a.p50).filter((v) => typeof v === "number");
  return `In this file every arm, production included, returned nothing usable on between ${pct(Math.min(...fails), 0)} and ${pct(Math.max(...fails), 0)} of its ${esc(t.meta.caseNounPlural)}, and median wall times run from ${secs(Math.min(...p50s))} to ${secs(Math.max(...p50s))}.`;
}

function headline(m, tasks) {
  const { armsDoc, study } = m;
  const models = Object.values(armsDoc.models);
  const byStatus = (st) => tasks.filter((t) => t.status === st).length;
  const states = [[byStatus("scored"), "scored"], [byStatus("pending"), "awaiting labels"], [byStatus("held"), "on hold"]].filter(([k]) => k).map(([k, label]) => `${count(k)} ${label}`);
  const runs = tasks.reduce((sum, t) => sum + t.arms.reduce((x, a) => x + a.cases, 0), 0);
  const stats = [
    [armsDoc.arms.length, "arms", `${count(armsDoc.arms.length - 1)} challengers and production`],
    [new Set(models.map((md) => md.name)).size, "models", `served by ${count(new Set(models.map((md) => md.provider)).size)} providers`],
    [tasks.length, "production pipelines", list(states)],
    [n(runs), "case runs", "in the results file, headline repeat"],
    ...(m.analysis?.["bill-labelling"] ? [(({ fieldsExtracted: all, unlabelled, ambiguous }) => [n(all - unlabelled - ambiguous), "bill fields labelled", `of ${n(all)}, by every arm agreeing or two blind judges`])(m.analysis["bill-labelling"])] : []),
  ];
  return `<section id="headline"><h2>Headline results</h2>
<dl class="stats">${stats.map(([v, k, sub]) => `<div><dt>${esc(k)}</dt><dd class="v">${v}</dd><dd>${esc(sub)}</dd></div>`).join("")}</dl>
<figure id="scorecard" class="fig wide scorecard">
<figcaption class="fig-head"><a class="fig-n" href="#scorecard" aria-label="Link to table 1">Table 1</a> Every arm on every pipeline, with ${pct(study.method.confidence, 0)} intervals and the paired difference from production.</figcaption>
${scorecard(tasks, glyph)}
<p class="fig-caption">Each interval is a cluster-robust t interval. The paired difference is each arm's score minus production's on the same cases; it is set in bold when its interval excludes zero and the Holm-adjusted test across the challengers on that pipeline agrees. Within a column every interval is drawn on one axis, and the dashed tick marks production or zero. The grey multiplier beside a cost is that cost relative to production. A pipeline that is not scored shows its status instead of a number${m.preliminary ? ". Preliminary: these figures will change" : ""}.</p>
</figure></section>`;
}

/** Each row: the threat, the direction it can move a result, and the study's answer to it. */
function threats(m, tasks, caseSpan) {
  const { armsDoc } = m;
  const bill = tasks.find((t) => t.id === "bill-read");
  const L = bill?.meta.labelling;
  const twin = Object.values(armsDoc.models).find((md) => md.sameWeightsAs);
  const first = twin ? armsDoc.models[twin.sameWeightsAs] : null;
  const rep = tasks.filter((t) => t.arms.some((a) => a.variance));
  const once = tasks.filter((t) => !rep.includes(t));
  const breaker = m.observations.find((o) => o.kind === "Infrastructure fault");
  return [
    ["A single client's data", "Coding and bills come from one food-and-beverage client: one chart of accounts, one set of suppliers and layouts. Results may not carry to other industries, in either direction.", "Intervals resample vendors and chunks, which widens them to reflect the dependence. The claim is limited to this client's records."],
    ["Rule-engine labels for coding", "The reference is the firm's own final coding, written by its rule engine and held to the bank balance at every month end. A reconciled bank account proves the cash, not the choice of account, so an arm that disagrees with the ledger is sometimes right. Line accuracy measures agreement with this firm's conventions.", "Lines the firm marked doubtful are excluded. The measure is named agreement, not truth, wherever it is reported."],
    ["The scan proxy", `Statements are clean ${m.study.method.scanDpi} dpi renders with the text layer removed, not photocopies or phone photos. No skew, blur, stamps or folds, so statement accuracy is an upper bound on accuracy for real scans.`, "Stated as an upper bound. Reference rows come from a checked set that no model produced."],
    ...(twin ? [["Provider equivalence", `${esc(first.name)} is served by ${esc(first.provider)}'s own API and by ${esc(twin.provider)} from the same weights. Serving stacks differ in quantisation, sampling defaults and limits, so one provider's result is not automatically the model's.`, `Both providers run as separate arms on the same cases (<a href="#providers">section 5.7</a>). The results file carries no paired interval between them, so the comparison is descriptive.`]] : []),
    ["Infrastructure faults", `A network or provider fault scored as a wrong answer would count against the model. ${breaker ? esc(breaker.text) : ""}`, `A run that hit a network or provider fault is voided, not scored. ${tasks.filter((t) => t.status === "held").map((t) => `${esc(t.meta.title)} is on hold while it is rerun.`).join(" ")}`],
    ["Few clusters", `${m.preliminary ? `This release covers ${list(caseSpan)} per arm. ` : ""}The independent units are 14 chunks, 16 accounts and 51 vendors, not the hundreds of cases. With this few, intervals are wide and a percentile bootstrap is too narrow.`, "Intervals are cluster-robust t intervals with G − 1 degrees of freedom, and the bootstrap is published beside them for comparison (appendix). Every score carries its interval, its n and its number of clusters."],
    ["Scoring rules chosen after outputs were seen", "Three equivalences between bill answers, the transfer-slip bill number, the unscored marketplace vendors and the per-bill average were all decided after the arms' outputs were read, which leaves room to favour one arm without meaning to.", `Each is listed in the decision log, and the bill scores are recomputed without each one and without all of them (appendix). Dropping a rule leaves the fields it decides unlabelled, so the appendix also bounds the gap to production over those fields, labelling them with production's answers at one end and the challenger's at the other.${ruleFloors(m)}`],
    ["An easier subset of lines", "One line per description shape is kept and doubtful lines are left out. The set over-represents distinct, rarer lines relative to volume and omits the hardest ones.", "Described in the datasheet. Line accuracy here is not volume-weighted accuracy in production."],
    ["Silver labels share the models' blind spots", "A field every arm reads the same wrong way becomes a wrong silver label that penalises no one, which flatters every arm equally.", bill && !bill.measurable ? "A blind audit sample of the unanimous fields will size this before bill accuracy is published." : L ? `A blind audit of ${n(L.auditFields)} unanimous fields found ${n(L.auditOverturned)} wrong.` : "A blind audit sample of the unanimous fields sizes it."],
    ...(L?.judgeLabelled ? [["Model judges for bill labels", "Disputed bill fields were decided by two model judges, not a person. A judge can share the arms' blind spots, or prefer answers written the way its own family writes them.", `Both judges come from families that are not arms, read the bill itself, must quote the printed value and must agree. They agreed on ${pct(L.judgeAgreed / L.judgeUsable)} of disputed fields and matched the deterministic text rules on all ${n(L.textSettled)}. Where the Sonnet and Sol arms split, the Anthropic judge sided with Sol ${L.headToHead.anthropicJudge.sol} times to ${L.headToHead.anthropicJudge.sonnet} and the OpenAI judge ${L.headToHead.openaiJudge.sol} to ${L.headToHead.openaiJudge.sonnet}, so no preference for its own family shows.`]] : []),
    ...(L?.judgeLabelled ? [["Field definitions", "Bill and vendor scores depend on what counts as the field: the bill number is the document's own number, or on a transfer slip the payer's reference, and a bill paid by transfer names the payee, not the bank. Those two fields are where arms differ most. Under the judges' stricter bill-number definition GPT-6.2 Sol leads Claude Sonnet 5.5 on bills and the DeepSeek arms do not clear production, so the definition moves the ranking.", "The definitions are stated in the method; the judges were given theirs word for word, and the bills are scored under both in the appendix. Per-field accuracy is published in section 5.6."]] : []),
    ["Prompts written for production", "The prompts were developed against the production model. Challengers run on prompts nobody tuned for them, which may understate them.", "Deliberate: it is the comparison a switch would face. It is not a measure of each model's best."],
    ...(once.length ? [[`Repeats on ${rep.length ? list(rep.map((t) => t.meta.title.toLowerCase())) : "no task"} only`, `${list(once.map((t) => t.meta.title))} ran once per arm, so ${once.length === 1 ? "its" : "their"} scores include an unmeasured component of chance.`, "Repeat stability is reported where repeats ran."]] : []),
    ["Many comparisons", `${Count(tasks[0].arms.length - 1)} challengers on ${count(tasks.length)} tasks produce many intervals. About one in twenty would clear zero by chance.`, "Paired tests are Holm-adjusted within each task, and a difference counts only when the adjusted test agrees with its interval. Intervals themselves are unadjusted. Holm is conservative where several arms have identical differences, as the perfect statement arms do."],
    ["Moving targets", `Providers update models behind a fixed name, and prices change. Wall time includes the gateway, provider queueing and our concurrency.`, `Results hold for the model versions served during the run and prices read on ${esc(armsDoc.pricesRead)}. Token counts are kept, so cost can be recomputed.`],
  ];
}

function effortSentence(tasks) {
  const sentences = [];
  for (const t of tasks) {
    if (!t.measurable) continue;
    const clauses = [];
    for (const f of [...new Set(t.arms.filter((a) => !a.isBaseline).map((a) => a.family))]) {
      const xs = t.arms.filter((a) => a.family === f && a.metric).sort((a, b) => a.effortRank - b.effortRank);
      if (xs.length < 2) continue;
      const lo = xs[0], hi = xs[xs.length - 1];
      const dAcc = hi.metric.point - lo.metric.point;
      const dCost = times(hi.cost / lo.cost);
      if (Math.abs(dAcc) < 0.005) clauses.push(`${shortName(lo)} scores the same at high effort as at low, ${pct(hi.metric.point)}, for ${dCost} the cost`);
      else if (dAcc < 0) {
        const failures = Math.round(hi.failed * hi.cases);
        const allFailures = failures > 0 && Math.abs(1 - hi.metric.point - hi.failed) < 1e-9;
        clauses.push(`${shortName(lo)} scores lower at high effort than at low, ${pct(hi.metric.point)} against ${pct(lo.metric.point)}, for ${dCost} the cost${allFailures ? `; the whole gap is ${count(failures)} failed ${failures === 1 ? t.meta.caseNoun : t.meta.caseNounPlural}` : ""}`);
      }
    }
    if (clauses.length) sentences.push(`On ${t.meta.title.toLowerCase()}, ${list(clauses)}.`);
  }
  return sentences.length ? `<p>More effort is not reliably better. ${sentences.join(" ")}</p>` : "";
}

function stabilitySentence(tasks) {
  const t = tasks.find((x) => x.arms.some((a) => a.variance));
  if (!t) return "";
  const arms = t.arms.filter((a) => a.variance);
  const most = [...arms].sort((a, b) => b.variance.changed - a.variance.changed)[0];
  const least = [...arms].sort((a, b) => a.variance.changed - b.variance.changed)[0];
  return `<p>${esc(armLabel(most))} changed most often: ${pct(most.variance.changed, 0)} of ${esc(t.meta.caseNounPlural)} scored differently on a repeat. ${esc(armLabel(least))} changed least, at ${pct(least.variance.changed, 0)}. With this few cases the ranking is rough; these counts rest on ${range([Math.min(...arms.map((a) => a.variance.cases)), Math.max(...arms.map((a) => a.variance.cases))])} repeated ${esc(t.meta.caseNounPlural)} per arm.</p>`;
}

/** What a held task's rows can and cannot say, per provider: billing faults, and the second provider standing in. */
function heldNote(t, armsDoc) {
  const faults = t.meta.providerFaults ?? {};
  return Object.entries(faults)
    .map(([family, note]) => {
      const own = t.arms.filter((a) => a.family === family);
      const twins = t.arms.filter((a) => armsDoc.models[a.family]?.sameWeightsAs === family);
      const rows = (xs) => list(xs.map((a) => `${failRate(a)} at ${a.effortLabel} effort`));
      let out = `${esc(note)} For ${esc(own[0]?.name ?? family)} that leaves ${rows(own)} unreadable as a model result.`;
      if (twins.length) {
        const p50s = twins.map((a) => secs(a.p50));
        out += ` The same weights served by ${esc(armsDoc.models[twins[0].family].provider)} are therefore the DeepSeek statement result in this release, and they returned nothing usable on ${rows(twins)}, with median wall times of ${list(p50s)}.`;
      }
      return out;
    })
    .join(" ");
}

/** One model through two providers: the same cases, side by side. Descriptive: the file has no paired interval between them. */
function providerSection(tasks, armsDoc, prelim) {
  const pairs = Object.entries(armsDoc.models).filter(([, md]) => md.sameWeightsAs);
  if (!pairs.length) return "";
  return pairs
    .map(([fam, md]) => {
      const first = armsDoc.models[md.sameWeightsAs];
      const blocks = tasks
        .map((t) => {
          const A = t.arms.filter((a) => a.family === md.sameWeightsAs), B = t.arms.filter((a) => a.family === fam);
          if (!A.length || !B.length) return "";
          const rows = [...A, ...B].sort((x, y) => x.effortRank - y.effortRank || (x.family === fam) - (y.family === fam));
          const head = ["Arm", "n", t.measurable ? t.meta.metric : null, t.measurable && rows.some((a) => a.lines) ? "Coverage" : null, t.measurable && rows.some((a) => a.lines) ? "Precision" : null, "Failed", "USD / case", "p50"].filter(Boolean);
          const body = rows.map((a) => [esc(armLabel(a)), a.cases, t.measurable ? pct(a.metric?.point) : null, t.measurable && a.lines ? pct(a.lines.coverage) : t.measurable && rows.some((x) => x.lines) ? "n/a" : null, t.measurable && a.lines ? pct(a.lines.precision) : t.measurable && rows.some((x) => x.lines) ? "n/a" : null, failRate(a), usd(a.cost), secs(a.p50)].filter((c) => c !== null));
          let says;
          if (t.status === "held") says = `On hold with the rest of the statement results; see <a href="#scan-held">above</a>.`;
          else {
            const efforts = [...new Set(B.map((a) => a.effort))].filter((e) => A.some((a) => a.effort === e));
            says = efforts
              .map((e) => {
                const a = A.find((x) => x.effort === e), b = B.find((x) => x.effort === e);
                const acc = t.measurable ? `${t.meta.metric.toLowerCase()} is ${pct(a.metric.point)} through ${esc(first.provider)} and ${pct(b.metric.point)} through ${esc(md.provider)}${b.failed !== a.failed ? `, with ${failRate(b)} ${esc(t.meta.caseNounPlural)} failed against ${failRate(a)}` : ""}. ` : "";
                return `At ${e} effort, ${acc}${esc(md.provider)} costs ${times(b.cost / a.cost)} as much per ${esc(t.meta.caseNoun)} and takes a median ${secs(b.p50)} against ${secs(a.p50)}${b.cases !== a.cases ? `, over ${b.cases} ${esc(t.meta.caseNounPlural)} against ${a.cases}` : ""}.`;
              })
              .join(" ");
            if (!t.measurable) says += ` Accuracy awaits adjudication, so only cost and time are compared.`;
          }
          return `<h4>${esc(t.meta.title)}</h4><p>${says}</p>${table(head, body)}`;
        })
        .join("");
      return `<h3 id="providers">5.7 One model, two providers</h3>
<p>${esc(first.name)} ran through ${esc(first.provider)}'s own API and through ${esc(md.provider)}, with the same weights, the same page images and the same reasoning headroom. If the provider made no difference, the two would score alike on the same cases. The results file holds no paired interval between them, so what follows describes the two side by side; it does not test the difference.</p>
${blocks}`;
    })
    .join("");
}

/** Arms by id, from whichever task lists them. */
const armsById = (tasks) => new Map(tasks.flatMap((t) => t.arms.map((a) => [a.id, a])));
const armName = (byId, id) => esc(byId.has(id) ? armShort(byId.get(id)) : id);
const orderOf = (byId, ids) => [...ids].sort((x, y) => [...byId.keys()].indexOf(x) - [...byId.keys()].indexOf(y));

function statementErrors(S, tasks) {
  const byId = armsById(tasks);
  const ids = orderOf(byId, Object.keys(S));
  const base = S["luna@prod"];
  const kinds = ["balance", "sign", "date", "amount", "dropped", "extra"];
  const kindName = { balance: "running balance misread", sign: "sign flipped", date: "date misread", amount: "amount misread", dropped: "row missing", extra: "extra row" };
  const total = (x) => kinds.reduce((s, k) => s + x.rowErrors[k], 0);
  const top = base ? [...kinds].sort((a, b) => base.rowErrors[b] - base.rowErrors[a]) : [];
  const clean = ids.filter((id) => S[id].wrongReads === 0);
  return `${figure({
    id: "fig-money",
    title: "Statements: money misstated and wrong reads the balance check would pass",
    wide: true,
    body: table(
      ["Arm", "Read", "With a money error [95% CI]", "Turnover misstated", "Median RM when wrong", "Wrong reads", "Balance still adds up"],
      ids.map((id) => {
        const x = S[id];
        return [armName(byId, id), x.statements - x.failedReads, x.withMoneyErrorUpper != null ? `none (≤ ${pct(x.withMoneyErrorUpper)})` : ci(x.withMoneyError), `${(x.misstatedShareOfTurnover * 100).toFixed(2)}%`, x.medianMisstatedWhenWrong == null ? "—" : `RM ${x.medianMisstatedWhenWrong.toLocaleString("en-US", { maximumFractionDigits: 0 })}`, x.wrongReads, x.silentWrongReads];
      }),
    ),
    caption: "A money error is a row missing, invented, or on the wrong date or for the wrong amount; a misread running balance alone is not one. Turnover is the sum of the reference rows' absolute amounts. Money misstated on a statement is the larger of the reference money the read missed and the money it read that the reference lacks, so a misread row counts once. Failed reads import nothing and say so, and are left out here. The bound in brackets for an arm with no money error is the exact 95% upper bound treating accounts as independent. A wrong read whose opening balance plus its rows still gives its closing balance passes the pipeline's arithmetic check.",
  })}
${base ? `<p>Production's misses are not small. ${pct(base.withMoneyError.point, 0)} of the statements it read carry at least one row with the wrong date or amount, misstating ${(base.misstatedShareOfTurnover * 100).toFixed(1)}% of turnover, with a median of RM ${Math.round(base.medianMisstatedWhenWrong ?? 0).toLocaleString("en-US")} on a statement that has any. ${Count(base.silentWrongReads)} of its ${n(base.wrongReads)} wrong reads still balance, so the arithmetic check passes them; the pipeline marks ${base.silentFlagged ? `${n(base.silentFlagged)} of those incomplete for another reason and gives the rest` : "all of them"} only the review notice every scanned read carries. Its ${n(total(base))} mismatched rows are mostly ${kindName[top[0]]} (${n(base.rowErrors[top[0]])}), then ${kindName[top[1]]} (${n(base.rowErrors[top[1]])}) and ${kindName[top[2]]} (${n(base.rowErrors[top[2]])}). ${clean.length ? `${list(clean.map((id) => `${armName(byId, id)}${S[id].statements < base.statements ? ` (on its ${S[id].statements} statements)` : ""}`))} ${clean.length === 1 ? "has" : "have"} no wrong read at all.` : ""}</p>` : ""}
${breakdown(S, byId, ids, "byPages", "Statements exactly right, by length", "pages")}${breakdown(S, byId, ids, "byLayout", "Statements exactly right, by layout", "layout")}`;
}

function breakdown(S, byId, ids, key, title, what) {
  const groups = Object.keys(S[ids[0]][key]).sort();
  return figure({
    id: `fig-break-${what}`,
    title,
    wide: true,
    body: table(["Arm", ...groups.map((g) => `${esc(g)} (n = ${S[ids[0]][key][g].n})`)], ids.map((id) => [armName(byId, id), ...groups.map((g) => {
      const c = S[id][key][g];
      return c ? `${c.exact} (${pct(c.exact / c.n, 0)})` : "—";
    })])),
    caption: `Statements read exactly right out of each group. Groups are small and share accounts, so these counts carry no interval and are descriptive only.${what === "layout" ? " Layouts are named by how they print amounts." : ""}`,
  });
}

function codingErrors(Cd, tasks) {
  const byId = armsById(tasks);
  const ids = orderOf(byId, Object.keys(Cd));
  const at = (x, t) => x.confidenceCurve.find((c) => c.threshold === t);
  const T = 0.9;
  const best = [...ids].sort((a, b) => (at(Cd[b], T)?.autoAccepted ?? 0) - (at(Cd[a], T)?.autoAccepted ?? 0))[0];
  const base = Cd["luna@prod"];
  const calib = [...ids].sort((a, b) => Cd[a].calibrationError - Cd[b].calibrationError);
  return `${figure({
    id: "fig-confidence",
    title: "Coding: what an auto-accept threshold would let through",
    wide: true,
    body: table(
      ["Arm", "Calibration error", ...[0.7, 0.8, 0.9, 0.95].map((t) => `Confidence ≥ ${t}: accepted / right`), "Wrong codes crossing statements"],
      ids.map((id) => {
        const x = Cd[id];
        return [armName(byId, id), x.calibrationError.toFixed(3), ...[0.7, 0.8, 0.9, 0.95].map((t) => {
          const c = at(x, t);
          return c ? `${pct(c.autoAccepted, 0)} / ${pct(c.accuracyWhenAccepted, 0)}` : "—";
        }), `${x.crossStatement} of ${x.wrongCodes}`];
      }),
    ),
    caption: "Each model states a confidence for each code. Accepted is the share of all lines coded at or above the threshold; right is the accuracy of those. Calibration error is the expected gap between stated confidence and accuracy over ten bins: 0 means a stated 0.8 is right 80% of the time. A wrong code that moves a line between the balance sheet and profit and loss distorts both statements, so it costs more than a wrong expense account.",
  })}
<p>Accuracy at a fixed threshold is what decides an auto-accept setting. At a confidence of ${T} or more, ${armName(byId, best)} would accept ${pct(at(Cd[best], T).autoAccepted, 0)} of lines at ${pct(at(Cd[best], T).accuracyWhenAccepted, 0)} accuracy${base ? `, against ${pct(at(base, T).autoAccepted, 0)} at ${pct(at(base, T).accuracyWhenAccepted, 0)} for production` : ""}. The best calibrated is ${armName(byId, calib[0])} (${Cd[calib[0]].calibrationError.toFixed(3)})${base ? `; production's stated confidence overstates its accuracy the most (${base.calibrationError.toFixed(3)})` : ""}. The thresholds are the same for every arm, so these rows compare models, not tuned settings.</p>`;
}

function billErrors(B, rules, tasks) {
  const byId = armsById(tasks);
  const ids = orderOf(byId, Object.keys(B));
  const fields = [...new Set(ids.flatMap((id) => Object.keys(B[id].errors)))];
  const fieldName = { vendorName: "Supplier", billNumber: "Bill no.", issueDate: "Issue date", dueDate: "Due date", currency: "Currency", subtotalAmount: "Subtotal", taxAmount: "Tax", totalAmount: "Total" };
  const order = Object.keys(fieldName).filter((f) => fields.includes(f));
  const sonnet = ids.filter((id) => id.startsWith("sonnet@"));
  const sol = ids.filter((id) => id.startsWith("sol@"));
  return `${figure({
    id: "fig-bill-errors",
    title: "Bills: kinds of field error",
    wide: true,
    body: table(["Arm", ...order.map((f) => fieldName[f])], ids.map((id) => [armName(byId, id), ...order.map((f) => {
      const e = B[id].errors[f];
      return e ? `${e["wrong value"]} / ${e.missed} / ${e.invented}` : "0 / 0 / 0";
    })])),
    caption: "Each cell is wrong value / missed / invented: a different value from the label, a blank where the label has a value, and a value where the label is blank. A reference read off a transfer slip's payment line scores right and is not counted.",
  })}
${sonnet.length && sol.length ? (() => {
    const slip = (ids) => ids.reduce((s, id) => s + B[id].inventedBillNumbers["payment line"], 0);
    const gain = (ids) => ids.reduce((s, id) => s + B[id].paymentLineGain, 0) / ids.length;
    const bank = (ids) => ids.reduce((s, id) => s + B[id].paymentLineOnBankDocs, 0);
    const models = [...new Set(ids.map((id) => id.split("@")[0]))].map((k) => ids.filter((id) => id.split("@")[0] === k));
    const strict = rules?.find((r) => r.name === "transfer-slip reference is not a bill number");
    const ds = ids.filter((id) => id.startsWith("dsflash") && strict?.arms[id]?.vsBaseline);
    const dsCross = ds.filter((id) => strict.arms[id].vsBaseline.lo <= 0).length;
    const mean = (g, f) => g.reduce((s, id) => s + f(id), 0) / g.length;
    const gapStrict = strict ? mean(sol, (id) => strict.arms[id].accuracy) - mean(sonnet, (id) => strict.arms[id].accuracy) : null;
    return `<p>Bank transfer slips filed as bills are where the bill-number definition matters. A slip has no number of its own, but the payer types a reference on its payment line, often the number of the invoice being paid. The judges' labels leave the bill number blank there; the published scores count the reference as right too. Across its three efforts Claude Sonnet 5.5 gave that reference on ${list(sonnet.map((id) => String(B[id].inventedBillNumbers["payment line"])))} bills, against ${list(sol.map((id) => String(B[id].inventedBillNumbers["payment line"])))} for GPT-6.2 Sol. ${bank(models.flat()) === slip(models.flat()) ? "Every one, for every arm, is" : `${n(bank(models.flat()))} of the ${n(slip(models.flat()))} across all arms are`} on a document whose text names a bank. Counting the reference raises bill accuracy, on average over each model's arms, by ${list(models.map((g) => `${pp(gain(g))} for ${armName(byId, g[0]).replace(/ (low|medium|high)$/i, "")}`))}.${gapStrict !== null ? ` Under the judges' definition (appendix), GPT-6.2 Sol's field accuracy is ${pp(gapStrict)} above Sonnet's on average${ds.length ? ` and ${dsCross === ds.length ? `every DeepSeek arm's` : `${count(dsCross)} of ${count(ds.length)} DeepSeek arms'`} interval against production crosses zero` : ""}, so both comparisons rest on the definition more than on reading.` : ""}</p>`;
  })() : ""}`;
}

/** The lowest gap to production any labelling of the strictest rule set's dropped fields allows, per model. */
function ruleFloors(m) {
  const rules = m.analysis?.["bill-rules"];
  const strict = rules?.reduce((a, r) => (r.droppedByRule > (a?.droppedByRule ?? -1) ? r : a), null);
  if (!strict?.droppedByRule) return "";
  const names = new Map(m.armsDoc.arms.map((a) => [a.id, m.armsDoc.models[a.model].name + (m.armsDoc.models[a.model].sameWeightsAs ? ` (${m.armsDoc.models[a.model].provider})` : "")]));
  const floors = new Map();
  for (const [id, x] of Object.entries(strict.arms)) {
    if (!x.gapBounds) continue;
    const name = names.get(id) ?? id;
    floors.set(name, Math.min(floors.get(name) ?? Infinity, x.gapBounds[0]));
  }
  const positive = [...floors].filter(([, v]) => v > 0.0005).map(([k]) => esc(k));
  return ` Under "${esc(strict.name)}", with ${n(strict.droppedByRule)} fields dropped, the lowest mean gap any labelling allows is ${list([...floors].map(([k, v]) => `${esc(k)} ${pp(v)}`))}${positive.length ? `, so the point estimate stays above zero for ${list(positive)}` : ""}. These are bounds on point estimates against production, not intervals.`;
}

/** Interval method, scoring-rule sensitivity and the decision log. */
function robustness(m, tasks) {
  const byId = armsById(tasks);
  const rules = m.analysis?.["bill-rules"];
  const decisions = m.study.decisions ?? [];
  const intervalRows = tasks.filter((t) => t.measurable).flatMap((t) => t.arms.filter((a) => a.delta?.boot).map((a) => [esc(t.meta.short), esc(armShort(a)), pp(a.delta.point), `[${pp(a.delta.lo).replace(" pp", "")}, ${pp(a.delta.hi).replace(" pp", "")}]`, `[${pp(a.delta.boot.lo).replace(" pp", "")}, ${pp(a.delta.boot.hi).replace(" pp", "")}]`, pval(a.delta.pHolm)]));
  const paired = tasks.filter((t) => t.measurable).flatMap((t) => t.arms.filter((a) => a.delta?.boot));
  const wider = paired.filter((a) => a.delta.hi - a.delta.lo > a.delta.boot.hi - a.delta.boot.lo).length;
  const excludes = (lo, hi) => lo > 0 || hi < 0;
  const flips = tasks.filter((t) => t.measurable).flatMap((t) => t.arms.filter((a) => a.delta?.boot && excludes(a.delta.lo, a.delta.hi) !== excludes(a.delta.boot.lo, a.delta.boot.hi)).map((a) => `${esc(armShort(a))} on ${esc(t.meta.short.toLowerCase())}`));
  const show = ["luna@prod", "sol@low", "sol@medium", "sol@high", "sonnet@low", "sonnet@medium", "sonnet@high", "dsflash@high", "dsflash-cf@high"].filter((id) => rules?.[0]?.arms[id]);
  return `<h3 id="intervals">Interval method</h3>
<p>Every paired difference under the cluster-robust t interval this release reports and under the cluster bootstrap that 1.0.0 reported. The t interval is the wider of the two in ${n(wider)} of ${n(paired.length)} rows, as expected with this few clusters. ${flips.length ? `The two methods disagree on whether the difference clears zero for ${list(flips)}; the bootstrap clears it and the t interval does not.` : "The two methods agree on which differences clear zero."}</p>
${table(["Task", "Arm", "Difference", "t interval", "Bootstrap", "Holm p"], intervalRows)}
${rules ? `<h3 id="rules">Bill scores under each scoring rule</h3>
<p>Field accuracy under every rule set the decision log names. Labels are re-derived from the judges' raw answers under each set; a field that only splits under a stricter rule was never sent to the judges and goes unlabelled. The second column counts every unlabelled field, including the ${n(rules[0].unlabelled)} unlabelled under every rule set. Each cell is field accuracy, then the paired difference from production with its interval. Where a rule set drops fields, the last line gives the range of that difference over every labelling of them: each dropped field labelled with production's answer, then with the arm's.</p>
${table(["Rule set", "Unlabelled", ...show.map((id) => armName(byId, id))], rules.map((r) => [esc(r.name), r.unlabelled, ...show.map((id) => {
    const x = r.arms[id];
    return x ? `${pct(x.accuracy)}${x.vsBaseline ? `<br><span class="dim">${pp(x.vsBaseline.point)} [${pp(x.vsBaseline.lo).replace(" pp", "")}, ${pp(x.vsBaseline.hi).replace(" pp", "")}]</span>` : ""}${x.gapBounds ? `<br><span class="dim">any labelling: ${pp(x.gapBounds[0]).replace(" pp", "")} to ${pp(x.gapBounds[1])}</span>` : ""}` : "—";
  })]))}` : ""}
${decisions.length ? `<h3 id="decisions">Decision log</h3>
<p>The scoring, labelling, inference and rerun choices made after any output was seen, in the release that made it. The error measures in section 6 are not listed one by one: all were defined after the results were known.</p>
${table(["Release", "Decision", "Why"], decisions.map((d) => [esc(d.version), esc(d.decision), esc(d.why)]))}` : ""}`;
}

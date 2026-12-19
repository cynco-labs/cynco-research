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
  return ` We allowed a payment reference as the bill number after reviewing the results. Under the stricter rule, ${clear === arms.length ? `all ${count(arms.length)}` : `${count(clear)} of ${count(arms.length)}`} comparisons have intervals above zero before adjustment.`;
}

function abstract(m, tasks) {
  const first = m.analysis?.["bank-scan"];
  return tasks.map(t => {
    const f = factsOf(t);
    if (!t.measurable) return `<p>${esc(t.meta.title)} is ${t.status === "held" ? "on hold" : "awaiting labels"}.</p>`;
    const b = t.baseline;
    const a = f.best;
    const gap = a.delta ? `${pp(a.delta.point)} vs production, 95% CI ${pp(a.delta.lo)} to ${pp(a.delta.hi)}` : "";
    if (t.id === "bank-scan") {
      const record = first?.[b.id];
      const perfect = t.arms.filter(x=>x.exact.point === 1 && x.cases === b.cases);
      const paired = f.suggestive[0]?.delta;
      return `<p><strong>Which statements needed corrections?</strong> ${esc(b.name)} matched ${Math.round(b.exact.point*b.cases)} of ${b.cases} statements in full. ${record ? `It returned ${record.wrongReads} with errors and failed to read ${record.failedReads}.` : ""} ${perfect.length ? `${Count(perfect.length)} configurations matched all ${b.cases}.` : ""} ${f.better.length ? `${Count(f.better.length)} improved row accuracy after adjustment.` : `After adjustment, no configuration showed a statistically significant gain in average row accuracy.`} ${paired ? `<a href="#paired">See the paired tests</a>.` : ""}</p>`;
    }
    if (t.id === "bank-classify") {
      return `<p><strong>Which model matched the ledger?</strong> ${esc(armLabel(a))} had the highest agreement at ${pct(a.metric.point)}${gap ? ` (${gap})` : ""}. Production matched ${pct(b.metric.point)} of lines. The reference comes from the firm's own coding rules. <a href="#abstention">Compare unassigned lines and wrong codes</a>.</p>`;
    }
    return `<p><strong>How often did bill fields match?</strong> ${esc(armLabel(a))} scored ${pct(a.metric.point)} against the field labels${gap ? ` (${gap})` : ""}. Production scored ${pct(b.metric.point)}. The labels use model agreement and automated review, so shared errors can go undetected. <a href="#rules">Check the scoring rules</a>.</p>`;
  }).join("");
}

function findings(tasks, observations) {
  const rows = [];
  const coding = tasks.find(t=>t.id==="bank-classify" && t.measurable);
  if (coding) {
    const {mostPrecise:p, baseLines:b, fewestWrong:w} = factsOf(coding).lines;
    rows.push(["Account coding","What happens when the model leaves a line blank?",
      `${armLabel(p)} left ${pct(p.lines.notCoded)} of lines for review. Of the lines it coded, ${pct(p.lines.precision)} matched the ledger. Production matched ${pct(b.precision)} of the lines it coded. Counting all lines, ${armLabel(w)} assigned the wrong account least often, at ${pct(w.lines.codedWrong)} versus ${pct(b.codedWrong)} for production.`]);
  }
  const savings = tasks.filter(t=>t.measurable && factsOf(t).cheapestBetter);
  if (savings.length) rows.push(["Cost per case","What did the improvements cost?", savings.map(t=>{
    const a=factsOf(t).cheapestBetter;
    return `For ${t.meta.title.toLowerCase()}, ${armLabel(a)} was the cheapest configuration with a statistically significant gain. It cost ${usd(a.cost)} per ${t.meta.caseNoun}, ${times(a.cost/t.baseline.cost)} the production cost.`;
  }).join(" ")]);
  for (const o of observations.filter(o=>!o.resultsField && o.kind!=="Infrastructure fault")) {
    rows.push([o.kind, o.title, o.text]);
  }
  return `<ol class="findings">${rows.map(([kind,title,body])=>`<li><span class="kind">${esc(kind)}</span><strong>${esc(title)}</strong><span class="body">${esc(body)}</span></li>`).join("")}</ol>`;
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

  const lead = `<section id="abstract" class="abstract"><h2 class="sr-only">Summary</h2>${abstract(m, tasks)}</section>${headline(m, tasks)}`;
  sections.push(`<section id="findings"><h2>What the scores leave out</h2>${findings(tasks,m.observations)}</section>`);

  sections.push(`<section id="intro"><h2><span class="sn">1</span>What does a model change in practice?</h2>
<p>A model can copy every digit of a withdrawal and still turn it into a deposit. If the running balance catches the error, an accountant can fix it before posting. If the error passes, the ledger can be wrong even when the field score looks excellent.</p>
<p>We sent the same requests through Cynco's usual accounting software and changed the model configuration. We measured how often the answer matched the reference, which mistakes passed the checks, and how much time and money each case took.</p>

</section>`);

  sections.push(`<section id="pipelines"><h2><span class="sn">2</span>Tasks and pipelines</h2>
<p>These workflows use the same instructions and checks that run when a customer uploads a document. Each has a different reason to send an item to a reviewer.</p>
${figure({
    id: "fig-pipelines",
    wide: true,
    title: "Where each workflow uses a model",
    body: pipelineDiagram(),
    caption: "Everything else runs as it does for a customer: the same prompts, schemas, parsers, checks and repair rules. The test software intercepts the outgoing model request at the network layer, so no line of production code is edited.",
  })}
<h3 id="scan">2.1 Reading a scanned statement</h3>
<p>We check the bank's arithmetic at two levels. Opening balance plus credits minus debits must equal closing balance. Each transaction must also explain the change between the balances immediately before and after it.</p>
<p>For a known layout with selectable text, a parser reads the statement directly. For a scan, a vision model first transcribes the pages. The same parser then reads the transcript. An unfamiliar layout requires a model to extract the structured rows.</p>
<p>If the balances disagree, the model gets one correction attempt. We tell it how much the balance differs and where the discrepancy starts. We accept a correction only if it improves the reconciliation, preserves the printed opening and closing balances and introduces no unsupported figures.</p>
<p>We discard a balance if we cannot find it on the page. A model can calculate a new balance from its own incorrect amount. That pushes the first visible discrepancy to the next printed balance.</p>

${figure({
    id: "fig-chain",
    title: "How one missing minus sign changes the balance",
    body: statementExplainer(),
    caption: "Each row is checked against two numbers the bank printed: the balance before it and the balance after it. A digit check can miss a reversed sign. Comparing the balances before and after the transaction tells the reviewer where to look.",
  })}
<p>A correct row must match the date, signed amount and running balance. To match the entire statement, the model must also return exactly the reference rows and both end balances.</p>
<p>A scan can still balance after a transcription error. The model might misread a transaction and its balance in a consistent way. A person therefore checks every scanned statement against its pages before import. We score against a separate numerical reference.</p>

<h3 id="coding">2.2 Bank-line coding</h3>
<p>Cynco sends a batch of 25 transactions with the client's chart of accounts and business profile. For each line the model sees the description, amount and direction of payment. It can suggest an account with a confidence score or leave the line open.</p>
<p>The software rejects suggestions outside the chart, answers with zero confidence and codes that conflict with the direction of payment. It excludes the bank account itself and handles customer receipts through invoice matching.</p>
<p>For example, an outgoing payment cannot count as sales revenue. A customer refund can go to a sales returns account because it reduces revenue. A rejected suggestion goes to a person. A wrong suggestion that survives these checks can enter the ledger if the user accepts the batch.</p>

<h3 id="bills">2.3 Bill reading</h3>
<p>A draft bill includes the supplier, document number, dates, currency, line items, subtotal, tax and total. For a PDF with selectable text, a separate parser collects printed evidence to check the model's answers. Scans and photos require visual review.</p>
<p>To skip review, the draft must pass two checks. Each quantity times its price, less any line discount, must match the line amount. The lines must add up to the subtotal and the total must account for discounts, tax and rounding. Every field and line must also match a distinct value on the document.</p>
<p>If the arithmetic fails and the printed evidence is unambiguous, the model can try once more. The revised draft must pass both checks and keep every field that previously matched.</p>

</section>`);

  const mostPrecise = cls ? factsOf(cls).lines?.mostPrecise : null;

  sections.push(`<section id="data"><h2><span class="sn">3</span>Datasets</h2>
<p>All three case sets are real client records, used with the owner's agreement and never published. Earlier model runs included these statements. They can measure changes between versions, but a fresh test needs unseen records.${Object.values(ds).some((d) => Object.values(d).some((v) => v == null)) ? " Counts marked pending will be confirmed before the final release." : ""}</p>
<div class="datasheets">
${datasheet("Statements", [
    ["Composition", `Malaysian bank statements: ${counted(ds["bank-scan"].documents, "statements")} from ${counted(ds["bank-scan"].accounts, "accounts")}.${pendingNote(ds["bank-scan"].documents, ds["bank-scan"].accounts)} Only statements of 40 pages or fewer, the production scan cap, are eligible.`],
    ["Unit and cluster", "A case is one statement. Cases are clustered by bank account, because statements from one account share a layout and fail together."],
    ["Reference", "Rows, opening and closing balances from a checked private statement set. No model produced them."],
    ["Preparation", "Each statement is rendered to page images at 150 dpi and rebuilt as a PDF with no text layer, so it takes the scan path."],
    ["Known bias", "A clean render has no skew, blur, stamps or folds. These results may overstate performance on photographed pages."],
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
<p>We fixed the cases, prompts, page splitting and validation rules. We changed the model, its reasoning setting and, where necessary, how the provider received the document.</p>
${figure({
    id: "fig-method",
    wide: true,
    title: "How we compared models on the same documents",
    body: methodDiagram(study.method),
    caption: "Cases are fixed before any model runs, the swap happens at the network layer, answers are cached so scoring changes replay for free, a run that hit a network or provider fault is voided, not scored, and every interval treats clusters as the independent unit and pairs each arm with production.",
  })}
<h3>4.1 Frozen case sets</h3>
<p>We saved the case list and order before the first run. A seeded shuffle alternated between accounts, vendors or transaction batches. That spreads partial runs across groups, although a shorter run can still differ from the full sample.</p>
<h3>4.2 Model configurations</h3>
<p>We call one combination of model, provider and reasoning setting an <em>arm</em>. The baseline is Cynco's production configuration, ${esc(armsDoc.models.luna.name)} with reasoning disabled.</p>

${table(
    ["Model", "Provider", "Model ID", "Efforts", "PDF input", "USD per 1M in / cached / out"],
    Object.values(armsDoc.models).map((md) => [esc(md.name), esc(md.provider), `<code>${esc(md.apiModel)}</code>`, esc(md.efforts.join(", ")), md.pdfInput === "native" ? "native" : "page images, 150 dpi", `${md.price.input} / ${md.price.cachedInput} / ${md.price.output}${md.pricePeak ? ` <span class="dim">(peak ${md.pricePeak.input} / ${md.pricePeak.cachedInput} / ${md.pricePeak.output})</span>` : ""}`]),
    "arms",
  )}
<p>Reasoning consumes part of the output budget. We added ${armsDoc.reasoningHeadroom.low.toLocaleString("en-US")} tokens at low effort, ${armsDoc.reasoningHeadroom.medium.toLocaleString("en-US")} at medium and ${armsDoc.reasoningHeadroom.high.toLocaleString("en-US")} at high, up to each provider's limit. These models ran at the provider's default temperature. The different token limits can affect how often a response gets cut short.</p>
<p>DeepSeek received ${study.method.scanDpi} dpi page images because it could not take PDFs directly. It treats medium effort as high, so we tested low and high. We sent the same images with the same extra token budget through both providers. The table gives each provider's prices.</p>
<h3>4.3 How we sent requests</h3>
<p>The test code translated each production request into the provider's format and converted the reply back. We cached responses by configuration, repeat number and exact request. Rescoring uses the same responses. A new repeat number starts a fresh run.</p>
<p>We logged provider errors and allowed up to ${count(study.method.maxAttempts)} attempts. We discarded runs affected by network or provider faults and ran them again. Test software failures also required a rerun. Refusals and unreadable answers count as model failures.</p>

${m.observations.filter((o) => o.kind === "Infrastructure fault").map((o) => callout("info", `<p><strong>${esc(o.title)}.</strong> ${esc(o.text)}</p>`, o.title)).join("")}
<h3 id="labels">4.4 Scoring and labels</h3>
<p><strong>Statements.</strong> We matched rows by date, signed amount and balance in minor currency units. Row order can differ, but repeated rows must appear the correct number of times. We calculated the fraction of reference rows matched for each statement, then averaged those scores. An exact match also requires both end balances and no extra rows.</p>
<p><strong>Account coding.</strong> Coverage is the fraction of lines with a suggested account. Precision is the fraction of those suggestions that match the ledger. Multiplying the two gives agreement across all lines. Macro-F1 gives each account equal weight. ${cls?.arms.every(a=>a.exact?.point===0) ? "No configuration matched all 25 lines in a single batch." : ""}</p>

<p><strong>Bill fields.</strong> We compared amounts to the cent and treated RM and MYR as the same currency. We ignored case, spaces, punctuation and company suffixes. The scoring rules allow a missing subtotal to equal the total, a missing due date to equal the issue date and a blank tax field to equal zero.</p>
<p>When all responding models agreed, we used their answer as a provisional label, called a silver label. Two other models${bill?.meta.labelling?.judges ? ` (${list(bill.meta.labelling.judges.map(esc))})` : ""} independently reviewed disputes. Each judge saw the document and a shuffled list of answers without names or vote counts. It could supply another answer. Both had to agree and quote supporting text. For searchable PDFs we rejected quotes we could not find.</p>
<p>We also checked values printed beside field names. Where those rules produced a result, both judges had to agree with it. The supplier is the vendor. A bank or marketplace may have handled the payment. We omitted ${n(bill?.meta.labelling?.ambiguous ?? 0)} vendor labels where the seller on the bill and the marketplace in the firm's records were both defensible.</p>
<p>We changed one rule after seeing the outputs. The judges used the document's own number. A transfer slip has no bill number, so Cynco also accepted the payer's reference or a blank. The <a href="#rules">appendix</a> gives scores under both definitions.</p>
${bill?.meta.labelling ? figure({
    id: "fig-labels",
    title: "Where a bill label comes from",
    body: labelFlow(bill.meta.labelling),
    caption: labellingCaption(bill.meta.labelling),
  }) : ""}
${bill?.meta.labelling?.judgeLabelled ? labelChecks(bill.meta.labelling) : `<p>Silver labels have a known blind spot: when every model makes the same mistake, the label is wrong and no arm is penalised. The audit sample estimates how large that blind spot is. Until the disputed fields are adjudicated, the only labels are silver and every arm matches them by construction, so a field accuracy computed now says nothing. This release reports no bill accuracy for that reason.</p>`}
<h3>4.5 Statistics</h3>
<p>Statements from one account often share a layout. Bills from one vendor and transactions in one request have similar dependencies. We grouped observations by account, vendor or transaction batch before estimating uncertainty.</p>
<p>We calculated 95% cluster-robust confidence intervals from group totals. With <em>G</em> groups, we applied the correction G/(G − 1) and used Student's t distribution with G − 1 degrees of freedom. We limited each interval to the metric's possible range. The JSON also includes the earlier percentile bootstrap with ${n(study.method.bootstrapDraws)} seeded cluster draws.</p>
<p>For each configuration we subtracted production's score on the same cases. We used paired t tests and adjusted the p-values across configurations within each task using Holm's method. We report a significant difference only if the interval excludes zero and the adjusted test agrees. The first run supplies the main results. Later runs measure stability.</p>
<p>Perfect scores have no observed variation. We therefore report upper bounds on the error rate under two assumptions about independence. The appendix lists decisions we made after seeing the results, including changes to the bill scoring rules.</p>
<p>We priced each call using the provider's rates on ${esc(armsDoc.pricesRead)}, including cached inputs and DeepSeek's peak hours. Elapsed time runs from the first request to the scored output. It includes queueing while other cases ran concurrently.</p>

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
<h3 id="frontier">5.1 What higher scores cost</h3>
<p>Higher points mean better scores. Points farther right cost more. A logarithmic axis lets us show a ${times(Math.max(...read.map(t=>factsOf(t).maxCost/factsOf(t).minCost)))} cost difference. The steps connect the best observed score at each price. Thin lines join settings for the same model. Hollow, half-filled and solid symbols mark low, medium and high effort.</p>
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
${scan?.measurable && factsOf(scan).ceiling.length > 1 ? `<p>On statements, ${count(factsOf(scan).ceiling.length)} arms returned every reference row of every statement they read. Without observed errors, the estimated interval has zero width. New scans can still contain mistakes.</p><p>${ceilingBounds(factsOf(scan).ceiling)} Production ${scan.baseline.failed > 0 ? `failed outright on ${failRate(scan.baseline)} statements and` : ""} scored ${pct(scan.baseline.metric.point)}.</p>` : ""}

<h3 id="paired">5.2 Paired differences from production</h3>
<p>${tasks.filter(t=>t.measurable).map(t=>{ const f=factsOf(t); return `For ${t.meta.title.toLowerCase()}, ${f.better.length} of ${t.arms.length-1} alternatives scored significantly higher than production after adjustment.`; }).join(' ')}</p><p>Each point compares one configuration with production on the same cases. A point to the right of zero favours that configuration. The line through it shows the confidence interval.</p>
${tasks
    .filter((t) => t.measurable && forest(t, false))
    .map((t) => figure({ id: `fig-forest-${t.id}`, title: `${esc(t.meta.title)}: difference from production`, body: forest(t, m.preliminary), table: table(["Arm", "Paired difference", "95% CI low", "95% CI high", "p", "Holm p", "Pairs", "Clusters"], t.arms.filter((a) => a.delta).map((a) => [esc(armLabel(a)), pp(a.delta.point), pp(a.delta.lo), pp(a.delta.hi), pval(a.delta.p), pval(a.delta.pHolm), a.delta.n, a.delta.clusters ?? "n/a"])), caption: `Bold values mark statistically significant differences after Holm adjustment. ${(() => {
      const f = factsOf(t);
      return f.suggestive.length ? `${list(f.suggestive.map((a) => esc(armShort(a))))} met the significance threshold only before adjustment. ` : "";
    })()}${(() => {
      const f = factsOf(t);
      const thin = f.better.filter(a=>a.delta.lo < 0.01);
      return thin.length ? `For ${list(thin.map(a=>esc(armShort(a))))}, the lower confidence limit was less than one percentage point above zero.` : "";
    })()}` }))
    .join("")}

<h3 id="effort">5.3 Does more reasoning help?</h3>
<p>A higher reasoning setting allows the model to spend more tokens on a case. Compare each model's scores with its cost and response time.</p>
${read
    .map((t) => {
      const panels = effortPanels(t, m.preliminary);
      return figure({
        id: `fig-effort-${t.id}`,
        title: `${esc(t.meta.title)}: ${t.measurable ? "accuracy, cost and time" : "cost and time"} by effort`,
        legendHtml: legend(allArms.filter((a) => !a.isBaseline), { efforts: false }),
        body: `<div class="panels panels-${panels.length}">${panels.join("")}</div>`,
        caption: `Lines connect settings for the same model. We offset the markers to separate the intervals. The dashed line is production, which has no effort setting. Cost and time are on log scales.`,
        table: table(["Arm", t.measurable ? t.meta.metric : null, "USD / case", "p50"].filter(Boolean), t.arms.map((a) => [esc(armLabel(a)), t.measurable ? ci(a.metric) : null, usd(a.cost), secs(a.p50)].filter((c) => c !== null))),
      });
    })
    .join("")}
${effortSentence(tasks)}

${cls ? `<h3 id="abstention">5.4 Coverage and precision in coding</h3>
<p>Suggesting an account for more lines raises coverage. Getting a larger share of those suggestions right raises precision. An open line asks a person to choose the account. A wrong suggestion can go straight into the ledger if someone accepts the batch.</p>
${figure({
      id: "fig-coverage",
      title: "Coding: coverage against precision",
      legendHtml: lgd,
      body: coveragePrecision(cls, m.preliminary),
      caption: `Each curve connects points with equal line accuracy. Moving right increases coverage. Moving up codes them better. Coverage counts lines the arm coded and the guards kept, so an open line is either the model declining or a guard refusing its answer. These figures pool lines across ${esc(cls.meta.clusterPlural)} and carry no interval.`,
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
<p>${tasks.filter((t) => t.arms.some((a) => a.variance)).map((t) => t.meta.title).join(" and ")} used fresh calls for each repeat. The figure shows how often the score changed.</p>
${tasks
      .filter((t) => stability(t, false))
      .map((t) =>
        figure({
          id: `fig-stability-${t.id}`,
          title: `${esc(t.meta.title)}: how often a score changed on a repeat`,
          body: stability(t, m.preliminary),
          caption: `Mean spread is the average gap between an arm's best and worst score on the same case across repeats, in percentage points. Each arm has ${range([Math.min(...t.arms.filter((a) => a.variance).map((a) => a.variance.cases)), Math.max(...t.arms.filter((a) => a.variance).map((a) => a.variance.cases))])} ${esc(t.meta.caseNounPlural)} run at least twice. The file omits individual repeat counts.`,
          table: table(["Arm", `${t.meta.caseNounPlural} repeated`, "Changed", "Mean spread"], t.arms.filter((a) => a.variance).map((a) => [esc(armLabel(a)), a.variance.cases, pct(a.variance.changed), pp(a.variance.meanSpread).replace("+", "")])),
        }),
      )
      .join("")}
${stabilitySentence(tasks)}` : ""}

${bill && !bill.measurable ? `<h3 id="bill-status">5.6 Bills: awaiting labels</h3>
<p>Bill accuracy is pending human adjudication. The accuracy fields in this release's results file were scored only against the fields every arm agreed on, so they carry no information, and the site neither plots nor quotes them. Cost and latency are real and appear in section 7. <a href="#fig-labels">Section 4.4</a> shows where the labels stand.</p>` : ""}
${providerSection(tasks, armsDoc, m.preliminary)}
${bill && bill.measurable ? `<h3 id="bill-status">5.6 Bills by field</h3>
<p>For each bill we divided the number of matching fields by the number with a label. We averaged those fractions across bills. The <a href="#fig-labels">labels</a> include unanimous answers and ${n(bill.meta.labelling.judgeLabelled)} fields settled by both judges. The overall interval accounts for bills from the same vendor. Individual fields below have no interval.</p>
${figure({
      id: "fig-fields",
      title: "Bills: accuracy by field",
      body: fieldMatrix(bill, m.preliminary) ?? "",
      caption: "Share of labelled values read right, per field. A failed read scores zero on each labelled field. We exclude fields without labels.",
      table: table(["Arm", "Field accuracy", "Every field right", ...Object.keys(bill.arms[0].s.extra).filter((k) => !["verifiedShare", "fieldAccuracy", "billAllFieldsRight"].includes(k))], bill.arms.map((a) => [esc(armLabel(a)), pct(a.s.extra.fieldAccuracy), pct(a.s.extra.billAllFieldsRight), ...Object.entries(a.s.extra).filter(([k]) => !["verifiedShare", "fieldAccuracy", "billAllFieldsRight"].includes(k)).map(([, v]) => pct(v))])),
    })}` : ""}
</section>`);
  sections.push(res.join(""));

  const verifier = bill ? m.observations.find((o) => o.task === bill.id && o.resultsField === "extra.verifiedShare") : null;
  sections.push(`<section id="errors"><h2><span class="sn">6</span>Which errors could reach the ledger?</h2>
<p>An accountant can correct a flagged transaction before posting. If a wrong answer passes the checks, it may take a later reconciliation to find it. We looked for that second kind of error in each workflow.</p>
<p class="aside-note">We chose these measures after seeing the results. Treat this section as exploratory.</p>

${table(
    ["Pipeline", "What counts as accepted", "Accepted and wrong in this release"],
    [
      ["Statements, scan path", "Nothing. A scan always asks a person to compare the transcript with the pages.", scan ? (scan.arms.every((a) => !a.s.accepted) ? "none accepted, for every arm, by design" : list(scan.arms.filter((a) => a.s.acceptedWrong > 0).map((a) => `${armShort(a)} ${pct(a.s.acceptedWrong)}`)) || "no accepted statement was wrong") : "n/a"],
      ["Bank-line coding", "A coded line is a suggestion the user accepts in bulk.", cls?.arms.some((a) => a.lines) ? `${pct(Math.min(...cls.arms.filter((a) => a.lines).map((a) => a.lines.codedWrong)), 0)} to ${pct(Math.max(...cls.arms.filter((a) => a.lines).map((a) => a.lines.codedWrong)), 0)} of lines coded wrong` : "n/a"],
      ["Bill reading", "A verified bill skips the reviewer.", bill ? (verifier ? "not a model metric: see below" : "accuracy pending labels") : "n/a"],
    ],
    "gates",
  )}
<p><strong>Statements.</strong> Every scan goes to a person, so no configuration can post an incorrect scan automatically. A wrong statement that still balances matters because a reviewer may need to compare each row with the page to find the error.</p>
${m.analysis ? statementErrors(m.analysis["bank-scan"], tasks) : ""}
<p><strong>Account coding.</strong> One suggested account makes a whole batch count as accepted, but all 25 codes must match for that batch to count as correct. ${cls?.arms.every(a=>a.s.accepted===1 && a.s.acceptedWrong===1) ? "Every configuration therefore records 100% accepted and 100% accepted with errors at the batch level." : ""} Use the <a href="#fig-outcomes">share of individual lines assigned to the wrong account</a> to compare the risk of bulk approval.</p>
${m.analysis ? codingErrors(m.analysis["bank-classify"], tasks) : ""}
${m.analysis && bill?.measurable ? billErrors(m.analysis["bill-read"], m.analysis["bill-rules"], tasks) : ""}
<p><strong>Bills.</strong> ${verifier ? `${esc(verifier.text)} The verified share was ${list([...new Set(bill.arms.map((a) => pct(a.s.extra.verifiedShare, 0)))])} for ${bill.arms.length === 1 ? "the one arm" : `all ${count(bill.arms.length)} arms`}, production included. No figure on this site compares arms on it.` : "Bill accuracy awaits labels."}</p>
<p><strong>Failures.</strong> ${tasks
    .map((t) => {
      const failing = t.arms.filter((a) => a.failed > 0);
      return failing.length ? `On ${t.meta.title.toLowerCase()}, ${list(failing.map((a) => `${armShort(a)} failed on ${failRate(a)}`))}.` : `On ${t.meta.title.toLowerCase()}, no arm failed outright.`;
    })
    .join(" ")} A failed read scores zero. A reviewer sees the reason for the failure.${heldTasks.length ? ` The ${list(heldTasks.map((t) => t.meta.title.toLowerCase()))} counts are on hold and are not read as model errors (<a href="#scan-held">section 5</a>).` : ""}</p>
</section>`);

  sections.push(`<section id="cost"><h2><span class="sn">7</span>Cost and latency</h2>
<p>${read
    .map((t) => {
      const sorted = [...t.arms].sort((a, b) => a.cost - b.cost);
      const lo = sorted[0], hi = sorted[sorted.length - 1];
      return `<strong>${esc(t.meta.title)}.</strong> ${armShort(lo)} cost ${usd(lo.cost)} per ${t.meta.caseNoun}. ${armShort(hi)} cost ${usd(hi.cost)}, or ${times(hi.cost / lo.cost)} as much.</p><p>`;
    })
    .join(" ")} ${read.every((t) => t.arms.every((a) => a.isBaseline || a.cost >= t.baseline.cost)) ? `Production's model is the cheapest on every task shown. ` : ""}${read.some((t) => new Set(t.arms.map((a) => a.cases)).size > 1) ? "Each mean covers the cases that configuration processed. " : ""}These estimates use list prices. You can recalculate costs from the token counts in the private run records.</p>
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

  sections.push(`<section id="validity"><h2><span class="sn">8</span>Limitations</h2>
<p>The sample covers a limited set of accounts and suppliers. The table explains how the case selection, reference labels and model settings affect what we can conclude.</p>

<div class="table-wrap"><table class="data threats"><thead><tr><th scope="col">Threat</th><th scope="col">What it does to the numbers</th><th scope="col">What we do</th></tr></thead><tbody>${threats(m, tasks, caseSpan).map(([t, effect, response]) => `<tr><th scope="row">${t}</th><td>${effect}</td><td>${response}</td></tr>`).join("")}</tbody></table></div>
</section>`);

  sections.push(`<section id="repro"><h2><span class="sn">9</span>Reproducibility and open data</h2>
<p>We publish aggregate results, error counts and the <a href="https://github.com/cynco-labs/cynco-research">scoring code</a>. Client records, individual predictions and production integrations stay private.</p>
<ul class="files">
<li><a href="results.json" download>results.json</a> <span class="dim">the aggregate results, exactly as the report script emitted them.${bill && !bill.measurable ? " In this release the bill-read accuracy fields in <code>extra</code> were scored against unanimous fields only and carry no information; use its cost and latency only." : ""} SHA-256 <code class="hash">${m.resultsSha256}</code></span></li>
<li><a href="results.csv" download>results.csv</a> <span class="dim">One row per task and configuration. Blank scores indicate missing labels or a task on hold.</span></li>
${study.analysis ? `<li><a href="analysis.json" download>analysis.json</a> <span class="dim">Error counts, label sources and the effect of changes to the scoring rules.</span></li>` : ""}
<li><a href="study.json" download>study.json</a> <span class="dim">study ID, version, status, task definitions, labelled observations, caveats and changelog</span></li>
<li><a href="arms.json" download>arms.json</a> <span class="dim">model cards and arm definitions: provider, model, effort, input mode, token limits, reasoning headroom and prices</span></li>
<li><a href="/schema/results.v1.schema.json">results.v1.schema.json</a> <span class="dim">JSON Schema 2020-12 for the results file; every field is documented</span></li>
<li><a href="croissant.json" download>croissant.json</a> <span class="dim">Croissant-style metadata describing <code>results.csv</code> field by field. It describes the published aggregates only; the documents are private.</span></li>
<li><a href="CITATION.cff" download>CITATION.cff</a> <span class="dim">citation metadata in the Citation File Format</span></li>
</ul>
<p>The page also embeds a schema.org <code>Dataset</code> description as JSON-LD, so dataset search engines can index the release.</p>
<h3>Check the results</h3>
<ol class="tight">
<li>Compare the checksum on the <a href="/open/">open data page</a> with your copy of <code>results.json</code>. The <a href="https://github.com/cynco-labs/cynco-research/blob/main/validation/public.py">public checks</a> rebuild the study and verify the downloads.</li>
<li>To reproduce the scores from the original responses, you need the private inputs. The offline replay restricts the runs to the published configurations before calculating labels and comparisons.</li>
<li>To repeat the experiment with your own records, freeze your sample first. Record the requests, provider settings and replies. Score each model on the same cases and group related documents before estimating uncertainty.</li>

</ol>
<h3>Licence</h3>
<p>We release the aggregate results, study metadata, model cards, schema and figures under <a href="${esc(study.license.url)}" rel="license">${esc(study.license.name)}</a> (<code>${esc(study.license.id)}</code>).</p>
<h3>Cite</h3>
<pre class="cite"><code>${esc(bibtex(m))}</code></pre>
<h3>Changelog</h3>
<ol class="changelog">${study.changelog.map((c) => `<li><span class="ver">v${esc(c.version)}</span> <time datetime="${esc(c.date)}">${esc(c.date)}</time> ${statusBadge(c.status)} ${esc(c.note)}</li>`).join("")}</ol>
</section>`);

  sections.push(`<section id="appendix"><h2>Appendix: full results</h2>${tasks.map((t) => `<h3>${esc(t.meta.title)}</h3>${t.status === "held" ? `<p class="dim small">On hold: these figures are published as the results file has them and are not interpreted in this release.</p>` : ""}${resultsTable(t)}`).join("")}
${robustness(m, tasks)}
<p class="dim small">n is cases scored in the headline run. Intervals are 95% cluster-robust t intervals. A dash marks a figure the task does not define or cannot yet score. Failed counts cases with no usable output.</p></section>`);

  return { lead, body: sections.join("\n") };
}

const n = (x) => x.toLocaleString("en-US");

function labellingSentence(L) {
  return `We checked ${count(L.fieldsPerBill)} fields on each of ${n(L.bills)} bills. Of ${n(L.fieldsExtracted)} fields, the models agreed on ${n(L.unanimous)} and disagreed on ${n(L.disputed)}.`;
}

const labellingCaption = (L) =>
  L.judgeLabelled
    ? `${labellingSentence(L)} ${n(L.judgeLabelled)} of the ${n(L.disputed)} disputed fields received a label from the judges. We excluded ${n(L.unlabelled)} fields without agreement and ${n(L.ambiguous ?? 0)} ambiguous marketplace vendors. The judges also re-checked ${n(L.auditFields)} unanimous fields, a ${pct(L.auditShare, 0)} audit, and overturned ${n(L.auditOverturned)}.`
    : `Counts from the labelling queue, not the results file. ${labellingSentence(L)} ${n(L.queuedFields)} fields on ${n(L.queuedBills)} bills are queued for blind labelling, including a ${pct(L.auditShare, 0)} audit of the unanimous fields, which estimates how often every arm agrees on a wrong answer.`;

/** What the bill labels rest on: judge agreement, the text-rule cross-check, the quote check and the audit. */
const labelChecks = (L) =>
  `<p>All models can agree on the same wrong answer. We mixed ${n(L.auditFields)} randomly selected unanimous fields into the disputes without identifying them. The judges overturned ${n(L.auditOverturned)}. The sample cannot rule out errors elsewhere.</p>
<p>Both judges gave usable answers for ${n(L.judgeUsable)} disputed fields and agreed on ${n(L.judgeAgreed)} (${pct(L.judgeAgreed/L.judgeUsable)}). We rejected ${n(L.quotesVoided)} answers because the quoted text was absent. On all ${n(L.textSettled)} fields resolved by text rules, the judges matched those rules. They shared the same vendor definition, which limits the independence of that check. No person adjudicated the bill labels.</p>`;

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
    [armsDoc.arms.length, "arms", `${count(armsDoc.arms.length - 1)} alternatives and production`],
    [new Set(models.map((md) => md.name)).size, "models", `served by ${count(new Set(models.map((md) => md.provider)).size)} providers`],
    [tasks.length, "production pipelines", list(states)],
    [n(runs), "case runs", "in the main evaluation"],
    ...(m.analysis?.["bill-labelling"] ? [(({ fieldsExtracted: all, unlabelled, ambiguous }) => [n(all - unlabelled - ambiguous), "bill fields labelled", `of ${n(all)}, by every arm agreeing or two blind judges`])(m.analysis["bill-labelling"])] : []),
  ];
  return `<section id="headline"><h2>Model comparison</h2>
<dl class="stats">${stats.map(([v, k, sub]) => `<div><dt>${esc(k)}</dt><dd class="v">${v}</dd><dd>${esc(sub)}</dd></div>`).join("")}</dl>
<figure id="scorecard" class="fig wide scorecard">
<figcaption class="fig-head"><a class="fig-n" href="#scorecard">Table 1</a> Scores and cost per case. Each arm combines a model, provider and reasoning setting. Differences are in percentage points (pp).</figcaption>
${scorecard(tasks,glyph)}
<p class="fig-caption">The bars show ${pct(study.method.confidence,0)} confidence intervals. The dashed line marks the production score or a difference of zero. A bold difference passed both the interval check and the Holm-adjusted test. Costs are in US dollars. The multiplier compares each cost with production. <a href="#method">How we calculated these figures</a>.</p>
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
    ["Clean scans", `Statements are clean ${m.study.method.scanDpi} dpi renders with the text layer removed, not photocopies or phone photos. Photographed pages may introduce blur, folds or skew that affect accuracy.`, "We tested transcription against checked rows. We would need photographs to measure the effect of scan quality."],
    ...(twin ? [["Provider equivalence", `${esc(first.name)} is served by ${esc(first.provider)}'s own API and by ${esc(twin.provider)} from the same weights. Serving stacks differ in quantisation, sampling defaults and limits, so one provider's result is not automatically the model's.`, `Both providers run as separate arms on the same cases (<a href="#providers">section 5.7</a>). The results file carries no paired interval between them, so the comparison is descriptive.`]] : []),
    ["Infrastructure faults", `A network or provider fault scored as a wrong answer would count against the model. ${breaker ? esc(breaker.text) : ""}`, `A run that hit a network or provider fault is voided, not scored. ${tasks.filter((t) => t.status === "held").map((t) => `${esc(t.meta.title)} is on hold while it is rerun.`).join(" ")}`],
    ["Few clusters", `${m.preliminary ? `This release covers ${list(caseSpan)} per arm. ` : ""}We grouped cases into 14 batches, 16 accounts and 51 vendors. With this few, intervals are wide and a percentile bootstrap is too narrow.`, "Intervals are cluster-robust t intervals with G − 1 degrees of freedom, and the bootstrap is published beside them for comparison (appendix). Every score carries its interval, its n and its number of clusters."],
    ["Scoring rules chosen after outputs were seen", "Three equivalences between bill answers, the transfer-slip bill number, the unscored marketplace vendors and the per-bill average were all decided after the arms' outputs were read, which leaves room to favour one arm without meaning to.", `Each is listed in the decision log, and the bill scores are recomputed without each one and without all of them (appendix). Dropping a rule leaves the fields it decides unlabelled, so the appendix also bounds the gap to production over those fields, labelling them with production's answers at one end and the challenger's at the other.${ruleFloors(m)}`],
    ["An easier subset of lines", "One line per description shape is kept and doubtful lines are left out. The set over-represents distinct, rarer lines relative to volume and omits the hardest ones.", "Described in the datasheet. Line accuracy here is not volume-weighted accuracy in production."],
    ["Silver labels share the models' blind spots", "A field every arm reads the same wrong way becomes a wrong silver label that penalises no one, which flatters every arm equally.", bill && !bill.measurable ? "A blind audit sample of the unanimous fields will size this before bill accuracy is published." : L ? `A blind audit of ${n(L.auditFields)} unanimous fields found ${n(L.auditOverturned)} wrong.` : "A blind audit sample of the unanimous fields sizes it."],
    ...(L?.judgeLabelled ? [["Model judges for bill labels", "Disputed bill fields were decided by two model judges, not a person. A judge can share the arms' blind spots, or prefer answers written the way its own family writes them.", `Both judges come from families that are not arms, read the bill itself, must quote the printed value and must agree. They agreed on ${pct(L.judgeAgreed / L.judgeUsable)} of disputed fields and matched the deterministic text rules on all ${n(L.textSettled)}. Where the Sonnet and Sol arms split, the Anthropic judge sided with Sol ${L.headToHead.anthropicJudge.sol} times to ${L.headToHead.anthropicJudge.sonnet} and the OpenAI judge ${L.headToHead.openaiJudge.sol} to ${L.headToHead.openaiJudge.sonnet}, so no preference for its own family shows.`]] : []),
    ...(L?.judgeLabelled ? [["Field definitions", "Bill and vendor scores depend on what counts as the field: the bill number is the document's own number, or on a transfer slip the payer's reference, and a bill paid by transfer names the payee, not the bank. Those two fields are where arms differ most. Under the judges' stricter bill-number definition GPT-6.2 Sol leads Claude Sonnet 5.5 on bills and the DeepSeek arms do not clear production, so the definition moves the ranking.", "Section 4 lists the instructions for the judges. The appendix scores bills under both definitions. Section 5.6 reports results by field."]] : []),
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
      if (Math.abs(dAcc) < 0.005) clauses.push(`${shortName(lo)} scored ${pct(lo.metric.point,2)} at low effort and ${pct(hi.metric.point,2)} at high effort. The high setting cost ${dCost} as much`);
      else if (dAcc < 0) {
        const failures = Math.round(hi.failed * hi.cases);
        const allFailures = failures > 0 && Math.abs(1 - hi.metric.point - hi.failed) < 1e-9;
        clauses.push(`${shortName(lo)} scores lower at high effort than at low, ${pct(hi.metric.point)} against ${pct(lo.metric.point)}, for ${dCost} the cost${allFailures ? `; the whole gap is ${count(failures)} failed ${failures === 1 ? t.meta.caseNoun : t.meta.caseNounPlural}` : ""}`);
      }
    }
    if (clauses.length) sentences.push(`<li><strong>${esc(t.meta.title)}.</strong> ${clauses.join(". ")}.</li>`);
  }
  return sentences.length ? `<p>These settings changed scores by less than half a percentage point or reduced them.</p><ul class="tight">${sentences.join("")}</ul>` : "";
}

function stabilitySentence(tasks) {
  const t = tasks.find((x) => x.arms.some((a) => a.variance));
  if (!t) return "";
  const arms = t.arms.filter((a) => a.variance);
  const most = [...arms].sort((a, b) => b.variance.changed - a.variance.changed)[0];
  const least = [...arms].sort((a, b) => a.variance.changed - b.variance.changed)[0];
  return `<p>${esc(armLabel(most))} changed most often: ${pct(most.variance.changed, 0)} of ${esc(t.meta.caseNounPlural)} scored differently on a repeat. ${esc(armLabel(least))} changed least, at ${pct(least.variance.changed, 0)}. Treat this ranking cautiously. It covers ${range([Math.min(...arms.map((a) => a.variance.cases)), Math.max(...arms.map((a) => a.variance.cases))])} repeated ${esc(t.meta.caseNounPlural)} per arm.</p>`;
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
<p>${esc(first.name)} ran through ${esc(first.provider)}'s own API and through ${esc(md.provider)}, with the same weights, the same page images and the same reasoning headroom. We have no paired interval between providers. The table describes the observed differences without a statistical test.</p>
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
    caption: "We count missing or extra rows, incorrect dates and incorrect amounts as money errors. An incorrect running balance alone is not one. Turnover is the sum of the reference rows' absolute amounts. Money misstated on a statement is the larger of the reference money the read missed and the money it read that the reference lacks, so a misread row counts once. Failed reads import nothing and say so, and are left out here. The bound in brackets for an arm with no money error is the exact 95% upper bound treating accounts as independent. A wrong read whose opening balance plus its rows still gives its closing balance passes the pipeline's arithmetic check.",
  })}
${base ? `<p>Of the statements production returned, ${pct(base.withMoneyError.point, 0)} contained a monetary error. The discrepancies totalled ${(base.misstatedShareOfTurnover * 100).toFixed(1)}% of turnover, with a median of RM ${Math.round(base.medianMisstatedWhenWrong ?? 0).toLocaleString("en-US")} per affected statement.</p><p>${Count(base.silentWrongReads)} of its ${n(base.wrongReads)} wrong reads still balance, so the arithmetic check passes them. The software marks ${base.silentFlagged ? `${n(base.silentFlagged)} of those incomplete for another reason and gives the rest` : "all of them"} only the review notice every scanned read carries. </p><p>Of ${n(total(base))} mismatched rows, the most common problems were ${kindName[top[0]]} (${n(base.rowErrors[top[0]])}), then ${kindName[top[1]]} (${n(base.rowErrors[top[1]])}) and ${kindName[top[2]]} (${n(base.rowErrors[top[2]])}). ${clean.length ? `${list(clean.map((id) => `${armName(byId, id)}${S[id].statements < base.statements ? ` (on its ${S[id].statements} statements)` : ""}`))} ${clean.length === 1 ? "has" : "have"} no wrong read at all.` : ""}</p>` : ""}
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
    caption: "Accepted measures the share of lines at or above the confidence threshold. Accuracy measures how often those lines match the ledger. Calibration error measures the gap between confidence and accuracy across ten bands. A code that moves a transaction between the balance sheet and the income statement affects both reports.",
  })}
<p>At a confidence of ${T} or more, ${armName(byId, best)} would accept ${pct(at(Cd[best], T).autoAccepted, 0)} of lines at ${pct(at(Cd[best], T).accuracyWhenAccepted, 0)} accuracy${base ? `, against ${pct(at(base, T).autoAccepted, 0)} at ${pct(at(base, T).accuracyWhenAccepted, 0)} for production` : ""}. The best calibrated is ${armName(byId, calib[0])} (${Cd[calib[0]].calibrationError.toFixed(3)})${base ? `. Production had the largest calibration gap (${base.calibrationError.toFixed(3)})` : ""}. We used the same thresholds for all configurations.</p>`;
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
    return `<p>On a transfer slip, the judges left the bill number blank. We also accepted the payer's reference. Across three reasoning settings Claude Sonnet 5.5 returned this reference on ${list(sonnet.map((id) => String(B[id].inventedBillNumbers["payment line"])))} bills, against ${list(sol.map((id) => String(B[id].inventedBillNumbers["payment line"])))} for GPT-6.2 Sol. ${bank(models.flat()) === slip(models.flat()) ? "Every one, for every arm, is" : `${n(bank(models.flat()))} of the ${n(slip(models.flat()))} across all arms are`} on a document whose text names a bank. </p><p>Across settings, accepting this reference raised average field scores by ${list(models.map((g) => `${pp(gain(g))} for ${armName(byId, g[0]).replace(/ (low|medium|high)$/i, "")}`))}.${gapStrict !== null ? ` Under the judges' definition (appendix), GPT-6.2 Sol's field accuracy is ${pp(gapStrict)} above Sonnet's on average${ds.length ? ` and ${dsCross === ds.length ? `every DeepSeek arm's` : `${count(dsCross)} of ${count(ds.length)} DeepSeek arms'`} interval against production crosses zero` : ""}, so the choice of scoring rule affects both comparisons.` : ""}</p>`;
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
<p>The table compares the current cluster-robust t intervals with the bootstrap intervals from version 1.0.0. The t intervals were wider in ${n(wider)} of ${n(paired.length)} comparisons. ${flips.length ? `The two methods disagree on whether the intervals exclude zero for ${list(flips)}. Only the bootstrap intervals do.` : "The two methods agree on which differences clear zero."}</p>
${table(["Task", "Arm", "Difference", "t interval", "Bootstrap", "Holm p"], intervalRows)}
${rules ? `<h3 id="rules">How scoring rules affect bill results</h3><p>${definitionSentence(tasks.find(t=>t.id==="bill-read"),rules)}</p>
<p>We recalculated labels from the judges' original answers for each rule set. If only a stricter rule reveals a disagreement, the field has no judge decision and remains unlabelled.</p><p> The second column counts every unlabelled field, including the ${n(rules[0].unlabelled)} unlabelled under every rule set. Each cell is field accuracy, then the paired difference from production with its interval. Where a rule set drops fields, the last line gives the range of that difference over every labelling of them: each dropped field labelled with production's answer, then with the arm's.</p>
${table(["Rule set", "Unlabelled", ...show.map((id) => armName(byId, id))], rules.map((r) => [esc(r.name), r.unlabelled, ...show.map((id) => {
    const x = r.arms[id];
    return x ? `${pct(x.accuracy)}${x.vsBaseline ? `<br><span class="dim">${pp(x.vsBaseline.point)} [${pp(x.vsBaseline.lo).replace(" pp", "")}, ${pp(x.vsBaseline.hi).replace(" pp", "")}]</span>` : ""}${x.gapBounds ? `<br><span class="dim">any labelling: ${pp(x.gapBounds[0]).replace(" pp", "")} to ${pp(x.gapBounds[1])}</span>` : ""}` : "—";
  })]))}` : ""}
${decisions.length ? `<h3 id="decisions">Decision log</h3>
<p>The scoring, labelling, inference and rerun choices made after any output was seen, in the release that made it. The error measures in section 6 are not listed one by one: all were defined after the results were known.</p>
${table(["Release", "Decision", "Why"], decisions.map((d) => [esc(d.version), esc(d.decision), esc(d.why)]))}` : ""}`;
}

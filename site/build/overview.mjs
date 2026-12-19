import { armLabel, esc, pct, usd } from "./format.mjs";

export const dateLabel = (iso) =>
  new Date(iso).toLocaleDateString("en-GB", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

export function statementFigure(m) {
  const task = m.tasks.find((t) => t.id === "bank-scan" && t.measurable);
  if (!task || !m.analysis?.[task.id]) return "";
  const counts = task.arms.map((a) => {
    const { statements, wrongReads, failedReads } = m.analysis[task.id][a.id];
    const exact = statements - wrongReads - failedReads;
    if (statements !== a.cases || exact !== Math.round(a.exact.point * a.cases))
      throw Error("Inconsistent statement counts");
    return {
      id: a.id,
      label: armLabel(a),
      exact,
      wrongReads,
      failedReads,
      total: statements,
      cost: usd(a.cost),
    };
  });
  const size = Math.max(...counts.map((c) => c.total));
  const first = counts.find((_, i) => task.arms[i].isBaseline);
  const mark = (i) =>
    i < first.exact
      ? "match"
      : i < first.exact + first.wrongReads
        ? "error"
        : i < first.total
          ? "miss"
          : "absent";
  return `<figure class="statement-figure">
<div class="plot-header"><span class="eyebrow">Statement check</span><select aria-label="Compare statement results by model" hidden>${counts.map((c) => `<option value="${esc(JSON.stringify(c))}"${c === first ? " selected" : ""}>${esc(c.label)}</option>`).join("")}</select><noscript>${esc(first.label)}</noscript></div>
<div class="paper-grid" aria-hidden="true">${Array.from({ length: size }, (_, i) => `<i class="${mark(i)}"></i>`).join("")}</div>
<figcaption aria-live="polite" aria-atomic="true">
<div class="keys">${[
    ["match", "exact", "Exact"],
    ["error", "wrongReads", "With errors"],
    ["miss", "failedReads", "Failed"],
  ]
    .map(
      ([color, key, label]) =>
        `<span><i class="${color}"></i><b data-value="${key}">${first[key]}</b> ${label}</span>`,
    )
    .join("")}</div>
<div class="plot-note"><span>Each symbol represents one of <b data-value="total">${first.total}</b> scans.</span> <span><b data-value="cost">${first.cost}</b> per scan</span></div>
<p class="sample-warning" hidden>This provider completed a smaller sample. Compare only the scans both models processed.</p>
</figcaption></figure>`;
}

const taskLabels = {
  "bank-scan": "Scanned statements",
  "bank-classify": "Account coding",
  "bill-read": "Supplier bills",
};

export function taskIndex(m) {
  const { study } = m;
  const link = `/studies/${study.slug}/`;
  const ds = study.datasets;
  const descriptions = {
    "bank-scan": [
      `${ds["bank-scan"].documents} statements`,
      "Did the model copy each date, signed amount and running balance correctly?",
      "scan",
    ],
    "bank-classify": [
      `${ds["bank-classify"].lines} bank transactions`,
      "Did the model pick the same account as the firm's ledger?",
      "coding",
    ],
    "bill-read": [
      `${ds["bill-read"].documents} bills`,
      "Which supplier names, dates and amounts matched the reference labels?",
      "bills",
    ],
  };
  return `<section class="study-list"><div class="section-line"><span class="eyebrow">${esc(study.id)} / ${esc(study.title)}</span><a href="${link}#scorecard">Compare all configurations ↗</a></div>
<div class="questions">${m.tasks
    .map((t, i) => {
      const [sample, question, anchor] = descriptions[t.id];
      return `<a href="${link}#${anchor}"><span class="question-no mono">0${i + 1} / ${sample}</span><h3>${taskLabels[t.id]} <span aria-hidden="true">↗</span></h3><p>${question}</p></a>`;
    })
    .join("")}</div></section>`;
}

export function studySummary(m) {
  const labels = {
    "bank-scan": "Mean row accuracy",
    "bank-classify": "Ledger agreement",
    "bill-read": "Field agreement",
  };
  return `<div class="summary-list"><div class="section-line"><span class="eyebrow">Production model</span><span>${esc(m.tasks[0].baseline.name)}</span></div>${m.tasks.map((t) => `<div class="summary-measure"><div><span>${taskLabels[t.id]}</span><small>${labels[t.id]}</small></div>${t.measurable ? `<span class="measure-track"><i style="width:${pct(t.baseline.metric.point)}"></i></span><b>${pct(t.baseline.metric.point)}</b>` : `<small>${esc(t.status)}</small>`}</div>`).join("")}<p>Each task uses a different measure. Compare models within a task.</p></div>`;
}

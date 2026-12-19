/**
 * The headline table for a task, with one row per configuration. A scored task shows its
 * measure and the paired difference from production, each with its 95%
 * interval drawn on an axis shared down the column. A pending or held task
 * shows its status in place of a score, so a hold cannot be read as a zero.
 */
import { esc, pct, pp, ci, usd, times, armLabel, clearOf } from "./format.mjs";
import { marker } from "./charts.mjs";

const ok = (x) => typeof x === "number" && Number.isFinite(x);
const r = (x) => Math.round(x * 10) / 10;
const W = 108, H = 22, PAD = 8;

const scaleOf = (lo, hi) => (v) => PAD + ((v - lo) / (hi - lo)) * (W - 2 * PAD);

/** The column's domain: every bound in it, widened to whole steps so the end labels are round. */
function domainOf(intervals, step, include = []) {
  const vals = intervals.flatMap((c) => [c?.point, c?.lo, c?.hi]).concat(include).filter(ok);
  const lo = Math.floor(Math.min(...vals) / step) * step, hi = Math.ceil(Math.max(...vals) / step) * step;
  return [lo, hi > lo ? hi : lo + step];
}

function cellPlot(a, c, [lo, hi], ref, tip) {
  if (!c || !ok(c.point)) return "";
  const x = scaleOf(lo, hi);
  const whisker = ok(c.lo) && ok(c.hi) ? `<line class="whisker-line fam-${a.family}" x1="${r(x(c.lo))}" x2="${r(x(c.hi))}" y1="${H / 2}" y2="${H / 2}"/>` : "";
  return `<svg class="chart cell-plot" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><line class="cell-axis" x1="${PAD}" x2="${W - PAD}" y1="${H / 2}" y2="${H / 2}"/>${ok(ref) ? `<line class="ref" x1="${r(x(ref))}" x2="${r(x(ref))}" y1="1" y2="${H - 1}"/>` : ""}${whisker}${marker(a, x(c.point), H / 2, tip, 3.6)}</svg>`;
}

const axisHead = ([lo, hi], fmt, ref, refLabel) => {
  const x = scaleOf(lo, hi);
  return `<svg class="chart cell-plot cell-head" viewBox="0 0 ${W} 14" width="${W}" height="14" aria-hidden="true"><text x="${PAD}" y="10">${esc(fmt(lo))}</text><text x="${W - PAD}" y="10" text-anchor="end">${esc(fmt(hi))}</text>${ok(ref) && x(ref) > 38 && x(ref) < W - 38 ? `<text x="${r(x(ref))}" y="10" text-anchor="middle">${esc(refLabel)}</text>` : ""}</svg>`;
};

const STATUS_ORDER = { scored: 0, pending: 1, held: 2 };
const STATUS_BADGE = {
  scored: "",
  pending: `<span class="badge badge-dot warning">Awaiting gold labels</span>`,
  held: `<span class="badge badge-dot">On hold</span>`,
};

function columnsOf(task) {
  const base = task.baseline;
  if (task.status === "held") return [{ head: `<span class="sr-only">Status</span>`, hold: "On hold" }];
  const costCol = {
    head: `USD / ${task.meta.caseNoun.split(" ")[0]}`,
    num: true,
    cell: (a) => `${usd(a.cost)}${a.isBaseline || !ok(a.cost) ? "" : ` <span class="dim rel">${times(a.cost / base.cost)}</span>`}`,
  };
  if (task.status === "pending") return [{ head: `<span class="sr-only">Status</span>`, hold: "Not scored" }, costCol];

  const mDom = domainOf(task.arms.map((a) => a.metric), 0.05);
  const dDom = domainOf(task.arms.map((a) => a.delta), 0.05, [0]);
  const best = Math.max(...task.arms.map((a) => a.metric?.point).filter(ok));
  const metricCol = {
      head: `${task.meta.metric} <span class="dim">[95% CI]</span>`,
      axis: axisHead(mDom, (v) => pct(v, 0), base.metric?.point, "prod."),
      cell: (a) =>
        `<span class="v${a.metric?.point === best ? " best" : ""}">${pct(a.metric?.point)}</span><span class="ci">${ok(a.metric?.lo) ? `[${pct(a.metric.lo, 0)}, ${pct(a.metric.hi, 0)}]` : ""}</span>${cellPlot(a, a.metric, mDom, base.metric?.point, `${armLabel(a)} | ${task.meta.metric}: ${ci(a.metric)} | n = ${a.cases}`)}`,
    };
  const deltaCol = {
      head: `Change vs production <span class="dim">[95% CI]</span>`,
      axis: axisHead(dDom, (v) => pp(v, 0).replace(" pp", ""), 0, "0"),
      cell: (a) => {
        if (a.isBaseline) return `<span class="dim">baseline</span>`;
        const d = a.delta;
        if (!d || !ok(d.point)) return `<span class="dim">—</span>`;
        const clear = clearOf(d);
        return `<span class="v${clear ? " clear" : " unclear"}">${pp(d.point)}</span><span class="ci">[${pp(d.lo).replace(" pp", "")}, ${pp(d.hi).replace(" pp", "")}]</span>${cellPlot(a, d, dDom, 0, `${armLabel(a)} | ${pp(d.point)} [${pp(d.lo)}, ${pp(d.hi)}] vs production | ${d.n} paired ${task.meta.caseNounPlural}`)}`;
      },
    };
  return [
    metricCol,
    ...(task.arms.some((a) => ok(a.delta?.point)) ? [deltaCol] : []),
    ...(task.arms.some((a) => a.lines) ? [{ head: "Wrong account", num: true, cell: (a) => pct(a.lines?.codedWrong) }] : []),
    costCol,
  ];
}

export function scorecard(tasks, rowMarker) {
  const choices = tasks.map(t=>`<button type="button" data-task="${t.id}" aria-controls="scores-${t.id}">${esc(t.meta.short)}</button>`).join("");
  const panels = tasks.map(t=>`<div id="scores-${t.id}" class="task-panel">
<p class="score-note">${esc(t.meta.metric)} measures the ${esc(t.meta.metricNote)}. <span class="mobile-note">Brackets show 95% confidence intervals.</span></p>
${taskTable([t],rowMarker)}</div>`).join("");
  return `<div class="task-switch" role="group" aria-label="Select a comparison" hidden>${choices}<button type="button" data-task="all">All tasks</button></div>${panels}`;
}

function taskTable(tasks, rowMarker) {
  const ordered = [...tasks].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
  const groups = ordered.map((t) => ({ t, cols: columnsOf(t) }));
  const arms = ordered[0].arms;
  const head1 = groups.map(({ t, cols }) => `<th scope="colgroup" colspan="${cols.length}" class="grp"><span class="grp-t">${esc(t.meta.title)}</span>${t.status === "scored" ? `<span class="grp-n">${esc(nRange(t))}</span>` : STATUS_BADGE[t.status]}</th>`).join("");
  const head2 = groups.map(({ cols }) => cols.map((c, i) => `<th scope="col" class="${i === 0 ? "first " : ""}${c.num ? "n" : ""}">${c.head}${c.axis ?? ""}</th>`).join("")).join("");
  const body = arms
    .map((arm, ri) => {
      const cells = groups
        .map(({ t, cols }) => {
          const a = t.arms.find((x) => x.id === arm.id);
          return cols
            .map((c, i) => {
              const cls = `${i === 0 ? "first " : ""}${c.num ? "n" : ""}`;
              if (c.hold) return ri === 0 ? `<td rowspan="${arms.length}" class="hold ${cls}"><span>${esc(c.hold)}</span></td>` : "";
              const label = c === cols[0] && c.axis ? t.meta.metric : c.axis ? "vs production" : c.head;
              return `<td class="${cls}" data-label="${esc(label)}">${c.axis ? `<div class="pc">${a ? c.cell(a) : "—"}</div>` : a ? c.cell(a) : "—"}</td>`;
            })
            .join("");
        })
        .join("");
      return `<tr${arm.isBaseline ? ' class="base"' : ""}><th scope="row"><span class="arm">${rowMarker(arm)}<span class="arm-n">${esc(arm.model.name)}</span><span class="arm-e">${esc(arm.name === arm.model.name ? arm.effortLabel : `${arm.model.provider} · ${arm.effortLabel}`)} · n = ${arm.cases}</span></span></th>${cells}</tr>`;
    })
    .join("");
  const notes = ordered
    .filter((t) => t.status !== "scored" || t.meta.note)
    .map((t) => `<li>${STATUS_BADGE[t.status]}<span><strong>${esc(t.meta.title)}.</strong> ${esc(t.status === "scored" ? t.meta.note : t.status === "held" ? t.meta.hold : `Accuracy awaits blind adjudication of the disputed fields, so only cost is shown. ${nRange(t)}.`)}</span></li>`)
    .join("");
  return `<div class="table-wrap sc-wrap" tabindex="0" role="region" aria-label="${esc(tasks[0].meta.title)} results"><table class="sc"><thead><tr><th scope="col" rowspan="2" class="arm-h">Model and setting</th>${head1}</tr><tr>${head2}</tr></thead><tbody>${body}</tbody></table></div>${notes ? `<ul class="sc-notes">${notes}</ul>` : ""}`;
}

const nRange = (t) => {
  const ns = t.arms.map((a) => a.cases);
  const lo = Math.min(...ns), hi = Math.max(...ns);
  return `n = ${lo === hi ? lo : `${lo} to ${hi}`} ${t.meta.caseNounPlural}`;
};

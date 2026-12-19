/**
 * Figures as inline SVG, drawn at build time from the derived study view.
 * Colour comes from CSS classes (fam-*, eff-*), so dark mode restyles the
 * same markup. Every mark carries data-tip for the hover layer, and every
 * figure ships a table of the same numbers.
 */
import { esc, pct, pp, ci, usd, secs, armLabel, armShort, shortName, clearOf } from "./format.mjs";

const linear = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
const logScale = (d0, d1, r0, r1) => {
  const f = linear(Math.log10(d0), Math.log10(d1), r0, r1);
  return (v) => f(Math.log10(v));
};
const r = (x) => Math.round(x * 10) / 10;
const ok = (x) => typeof x === "number" && Number.isFinite(x);

/** 1-2-5 ticks inside [lo, hi] on a log axis. */
function logTicks(lo, hi) {
  const out = [];
  for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** k;
      if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v);
    }
  }
  return out;
}

/** Drop ticks that would sit closer than `min` px to the previous kept one. */
const thin = (ticks, x, min = 46) => ticks.reduce((kept, t) => (kept.length && x(t) - x(kept[kept.length - 1]) < min ? kept : [...kept, t]), []);

/** Axis dollars: as few digits as the tick needs. */
const usdTick = (v) => `$${v >= 1 ? v.toFixed(0) : Number(v.toPrecision(1)).toString()}`;

function linTicks(lo, hi, target = 5) {
  const raw = (hi - lo) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

/** Spread labels apart vertically so none overlaps, keeping order. */
function declutter(items, gap, min, max) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i++) sorted[i].y = Math.max(sorted[i].y, sorted[i - 1].y + gap);
  const over = sorted.length ? sorted[sorted.length - 1].y - max : 0;
  if (over > 0) for (const it of sorted) it.y -= over;
  for (let i = 0; i < sorted.length; i++) sorted[i].y = Math.max(sorted[i].y, min + i * gap);
  return items;
}

function shape(family, x, y, size) {
  const s = size;
  switch (family) {
    case "luna":
      return `<path d="M${r(x)} ${r(y - s * 1.25)}L${r(x + s * 1.25)} ${r(y)}L${r(x)} ${r(y + s * 1.25)}L${r(x - s * 1.25)} ${r(y)}Z"/>`;
    case "sonnet":
      return `<rect x="${r(x - s)}" y="${r(y - s)}" width="${r(2 * s)}" height="${r(2 * s)}" rx="1"/>`;
    case "dsflash":
      return `<path d="M${r(x)} ${r(y - s * 1.25)}L${r(x + s * 1.2)} ${r(y + s * 0.85)}L${r(x - s * 1.2)} ${r(y + s * 0.85)}Z"/>`;
    // Same model, second provider: the same hue, the triangle turned over.
    case "dsflash-cf":
      return `<path d="M${r(x)} ${r(y + s * 1.25)}L${r(x + s * 1.2)} ${r(y - s * 0.85)}L${r(x - s * 1.2)} ${r(y - s * 0.85)}Z"/>`;
    default:
      return `<circle cx="${r(x)}" cy="${r(y)}" r="${r(s)}"/>`;
  }
}

/** Points that would land on top of each other are fanned a few pixels apart, in arm order. */
function fan(items) {
  const seen = new Map();
  return items.map((it) => {
    const key = `${Math.round(it.px / 5)}|${Math.round(it.py / 5)}`;
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    return { ...it, px: it.px + k * 7 };
  });
}

/** A marker with its surface ring, its hit target and its tooltip. */
export function marker(a, x, y, tip, size = 4.5) {
  return `<g class="pt fam-${a.family} eff-${a.effort}" data-tip="${esc(tip)}"><circle class="hit" cx="${r(x)}" cy="${r(y)}" r="13"/><g class="ring">${shape(a.family, x, y, size)}</g><g class="mk">${shape(a.family, x, y, size)}</g></g>`;
}

/** The bare marker, for legends and row headers. */
export const glyph = (a) =>
  `<svg class="glyph" viewBox="0 0 16 16" aria-hidden="true"><g class="pt fam-${a.family} eff-${a.effort}"><g class="mk">${shape(a.family, 8, 8, 4.5)}</g></g></svg>`;

/** Kumo's dot badge, drawn inside the figure so a screenshot or a saved SVG carries the status with it. */
const stamp = (prelim, w, at) => {
  if (!prelim) return "";
  const bw = 86, x = at === "left" ? 0.5 : w - bw - 0.5;
  return `<g class="status-pill" aria-hidden="true"><rect x="${x}" y="0.5" width="${bw}" height="20" rx="10"/><circle cx="${x + 12}" cy="10.5" r="3.5"/><text x="${x + 21}" y="14.5">Preliminary</text></g>`;
};

let figureCount = 0;
function svg(w, h, title, desc, body, prelim, stampAt = "right") {
  const id = `f${++figureCount}`;
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" tabindex="0" aria-labelledby="${id}a ${id}b"><title id="${id}a">${esc(title)}</title><desc id="${id}b">${esc(desc)}</desc>${body}${stamp(prelim, w, stampAt)}</svg>`;
}

function axisX(ticks, x, y0, y1, fmt, label, w) {
  const grid = ticks.map((t) => `<line class="grid" x1="${r(x(t))}" x2="${r(x(t))}" y1="${y0}" y2="${y1}"/>`).join("");
  const text = ticks.map((t) => `<text class="tick" x="${r(x(t))}" y="${y1 + 16}" text-anchor="middle">${esc(fmt(t))}</text>`).join("");
  return `${grid}<line class="axis" x1="${r(x(ticks[0]))}" x2="${w}" y1="${y1}" y2="${y1}"/>${text}${label ? `<text class="axis-title" x="${w}" y="${y1 + 34}" text-anchor="end">${esc(label)}</text>` : ""}`;
}

function axisY(ticks, y, x0, x1, fmt, label, labelY = 20) {
  const grid = ticks.map((t) => `<line class="grid" x1="${x0}" x2="${x1}" y1="${r(y(t))}" y2="${r(y(t))}"/>`).join("");
  const text = ticks.map((t) => `<text class="tick" x="${x0 - 8}" y="${r(y(t)) + 3.5}" text-anchor="end">${esc(fmt(t))}</text>`).join("");
  return `${grid}${text}${label ? `<text class="axis-title" x="6" y="${labelY}">${esc(label)}</text>` : ""}`;
}

const tipOf = (task, a) =>
  `${armLabel(a)} | ${task.meta.metric}: ${ci(a.metric)} | ${usd(a.cost)} per ${task.meta.caseNoun} | n = ${a.cases}`;

/** Accuracy against cost per case, log cost, with the frontier of arms nothing beats on both. */
export function pareto(task, prelim) {
  const W = 600, H = 400, L = 56, R = 112, T = 30, B = 52;
  const arms = task.arms.filter((a) => ok(a.cost));
  const costs = arms.map((a) => a.cost);
  const c0 = Math.min(...costs) / 1.8, c1 = Math.max(...costs) * 1.8;
  const x = logScale(c0, c1, L, W - R);
  const xTicks = thin(logTicks(c0, c1), x);

  if (!task.measurable) {
    const H = 190, y0 = 110;
    const pts = arms.map((a) => marker(a, x(a.cost), y0, `${armLabel(a)} | ${usd(a.cost)} per ${task.meta.caseNoun} | accuracy awaits labels`)).join("");
    const body = `${axisX(xTicks, x, y0 - 40, y0 + 40, usdTick, `Cost per ${task.meta.caseNoun}, USD (log)`, W - R)}<text class="note" x="${L}" y="${y0 - 62}">Accuracy is not yet measurable: it awaits blind adjudication of the disputed fields.</text><text class="note" x="${L}" y="${y0 - 48}">Only the cost axis is shown.</text>${pts}`;
    return svg(W, H, `${task.meta.title}: cost per case`, `Cost per ${task.meta.caseNoun} for each arm. Accuracy is pending labels.`, body, prelim);
  }

  const scored = arms.filter((a) => a.metric && ok(a.metric.point));
  const lows = scored.map((a) => (ok(a.metric.lo) ? a.metric.lo : a.metric.point));
  const highs = scored.map((a) => (ok(a.metric.hi) ? a.metric.hi : a.metric.point));
  // Scores live in [0, 1]; keep at least five points of range, widening downward when every arm sits at 100%.
  const yMax = Math.min(1, Math.max(0.05, Math.ceil(Math.max(...highs) * 20) / 20));
  const yMin = Math.max(0, Math.min(Math.floor(Math.min(...lows) * 20) / 20, yMax - 0.05));
  const y = linear(yMin, yMax, H - B, T + 8);
  const yTicks = linTicks(yMin, yMax, 5);

  const front = task.frontier.map((id) => scored.find((a) => a.id === id));
  let d = "";
  front.forEach((a, i) => {
    const px = x(a.cost), py = y(a.metric.point);
    d += i === 0 ? `M${r(px)} ${r(py)}` : `H${r(px)}V${r(py)}`;
  });
  d += `H${W - R}`;
  const frontier = `<path class="frontier-area" d="${d}V${H - B}H${r(x(front[0].cost))}Z"/><path class="frontier" d="${d}"/>`;

  const base = task.baseline;
  const baseLine = base.metric
    ? `<line class="ref" x1="${L}" x2="${W - R}" y1="${r(y(base.metric.point))}" y2="${r(y(base.metric.point))}"/><text class="ref-label" x="${W - R + 6}" y="${r(y(base.metric.point)) + 4}">production ${pct(base.metric.point)}</text>`
    : "";

  const families = [...new Set(scored.filter((a) => !a.isBaseline).map((a) => a.family))];
  const paths = families
    .map((f) => {
      const pts = scored.filter((a) => a.family === f).sort((p, q) => p.effortRank - q.effortRank);
      return `<polyline class="effort-path fam-${f}" points="${pts.map((a) => `${r(x(a.cost))},${r(y(a.metric.point))}`).join(" ")}"/>`;
    })
    .join("");

  const whiskers = scored
    .filter((a) => ok(a.metric.lo) && ok(a.metric.hi) && a.metric.hi > a.metric.lo)
    .map((a) => {
      const px = r(x(a.cost));
      return `<g class="whisker fam-${a.family}"><line x1="${px}" x2="${px}" y1="${r(y(a.metric.lo))}" y2="${r(y(a.metric.hi))}"/><line x1="${px - 3}" x2="${px + 3}" y1="${r(y(a.metric.lo))}" y2="${r(y(a.metric.lo))}"/><line x1="${px - 3}" x2="${px + 3}" y1="${r(y(a.metric.hi))}" y2="${r(y(a.metric.hi))}"/></g>`;
    })
    .join("");

  const placed = fan(scored.map((a) => ({ a, px: x(a.cost), py: y(a.metric.point) })));
  const marks = placed.map(({ a, px, py }) => marker(a, px, py, tipOf(task, a))).join("");

  const labels = declutter(
    families.map((f) => {
      const top = placed.filter((p) => p.a.family === f).sort((p, q) => q.a.cost - p.a.cost)[0];
      return { f, x: top.px + 10, y: top.py + 4, name: shortName(top.a) };
    }).concat([{ f: "luna", x: x(base.cost) + 10, y: y(base.metric.point) + 16, name: "Production" }]),
    13,
    T + 10,
    H - B - 4,
  )
    .map((l) => `<text class="direct fam-${l.f}" x="${r(l.x)}" y="${r(l.y)}">${esc(l.name)}</text>`)
    .join("");

  const ceiling = task.arms.filter((a) => a.metric?.point === 1 && a.metric.lo === 1).length;
  const ceilingNote = ceiling
    ? `<text class="note" x="${L + 4}" y="${H - B - 8}">${ceiling} arms at 100% with an interval of [100%, 100%]: no case to resample was wrong, not proof of certainty.</text>`
    : "";

  const body = `${axisY(yTicks, y, L, W - R, (v) => pct(v, 0), task.meta.metric)}${axisX(xTicks, x, T, H - B, usdTick, `Cost per ${task.meta.caseNoun}, USD (log)`, W - R)}${frontier}${front.length > 1 ? `<text class="frontier-label" x="${W - R + 6}" y="${r(y(front[front.length - 1].metric.point)) - 6}">frontier</text>` : ""}${baseLine}${paths}${whiskers}${marks}${labels}${ceilingNote}`;
  return svg(W, H, `${task.meta.title}: ${task.meta.metric.toLowerCase()} against cost`, `Each arm's ${task.meta.metric.toLowerCase()} with its 95% interval, against mean cost per ${task.meta.caseNoun} on a log scale. The stepped line joins arms no other arm beats on both.`, body, prelim);
}

/** Paired differences from production, one row per challenger, with the numbers beside them. */
export function forest(task, prelim) {
  const rows = task.arms.filter((a) => !a.isBaseline && a.delta && ok(a.delta.point));
  if (!rows.length) return null;
  const RH = 30, T = 34, W = 640, LBL = 150, NUM = 170, B = 40;
  const H = T + rows.length * RH + B;
  const vals = rows.flatMap((a) => [a.delta.lo, a.delta.hi, a.delta.point]).filter(ok);
  const span = Math.max(Math.abs(Math.min(0, ...vals)), Math.abs(Math.max(0, ...vals)));
  const lo = Math.min(0, ...vals) < 0 ? -Math.ceil(span * 20) / 20 : 0 - Math.ceil(span * 20) / 80;
  const hi = Math.ceil(Math.max(0, ...vals) * 20) / 20 || 0.05;
  const x = linear(lo, hi, LBL + 10, W - NUM - 10);
  const ticks = linTicks(lo, hi, 5);
  const body = [
    ticks.map((t) => `<line class="grid" x1="${r(x(t))}" x2="${r(x(t))}" y1="${T - 6}" y2="${H - B}"/><text class="tick" x="${r(x(t))}" y="${H - B + 16}" text-anchor="middle">${esc(pp(t, 0).replace(" pp", ""))}</text>`).join(""),
    `<line class="zero" x1="${r(x(0))}" x2="${r(x(0))}" y1="${T - 10}" y2="${H - B}"/><text class="ref-label" x="${r(x(0))}" y="${T - 14}" text-anchor="middle">= production</text>`,
    `<text class="axis-title" x="${W - NUM - 10}" y="${H - B + 34}" text-anchor="end">Paired difference from production, percentage points</text>`,
    `<text class="col-head" x="${W - NUM + 6}" y="${T - 14}">difference [95% CI]</text>`,
    rows
      .map((a, i) => {
        const cy = T + i * RH + RH / 2;
        const clear = clearOf(a.delta) ? "clear" : "unclear";
        const wl = ok(a.delta.lo) && ok(a.delta.hi)
          ? `<line class="whisker-line fam-${a.family}" x1="${r(x(a.delta.lo))}" x2="${r(x(a.delta.hi))}" y1="${cy}" y2="${cy}"/>`
          : "";
        return `<g class="row">${i % 2 ? "" : `<rect class="band" x="0" y="${cy - RH / 2}" width="${W}" height="${RH}"/>`}<text class="row-label" x="0" y="${cy + 4}">${esc(armShort(a))}</text>${wl}${marker(a, x(a.delta.point), cy, `${armLabel(a)} | ${pp(a.delta.point)} [${pp(a.delta.lo)}, ${pp(a.delta.hi)}] vs production | ${a.delta.n} paired ${task.meta.caseNounPlural}`)}<text class="num ${clear}" x="${W - NUM + 6}" y="${cy + 4}">${esc(pp(a.delta.point))} <tspan class="dim">[${esc(pp(a.delta.lo).replace(" pp", ""))}, ${esc(pp(a.delta.hi).replace(" pp", ""))}]</tspan></text></g>`;
      })
      .join(""),
  ].join("");
  return svg(W, H, `${task.meta.title}: difference from production`, `Paired difference in ${task.meta.metric.toLowerCase()} between each challenger and production on the same ${task.meta.caseNounPlural}, with 95% cluster-robust t intervals.`, body, prelim, "left");
}

const EFFORTS = ["low", "medium", "high"];

/** One measure across effort levels, a line per model, production as a reference. */
function effortPanel(task, { value, interval, scale, fmt, tick = fmt, label, refLabel, W = 300, H = 260 }, prelim) {
  const L = 52, R = 16, T = 30, B = 40;
  const arms = task.arms.filter((a) => !a.isBaseline && ok(value(a)));
  const families = [...new Set(arms.map((a) => a.family))];
  const xs = linear(0, 2, L + 24, W - R - 24);
  const allVals = task.arms.flatMap((a) => [value(a), interval?.(a)?.lo, interval?.(a)?.hi]).filter(ok);
  let y, ticks;
  if (scale === "log") {
    const lo = 10 ** Math.floor(Math.log10(Math.min(...allVals))), hi = 10 ** Math.ceil(Math.log10(Math.max(...allVals)));
    y = logScale(lo, hi, H - B, T);
    ticks = thin(logTicks(lo, hi), (v) => -y(v), 22);
  } else {
    const hi = Math.min(1, Math.ceil(Math.max(...allVals) * 20) / 20);
    const lo = Math.min(Math.max(0, Math.floor(Math.min(...allVals) * 20) / 20), hi - 0.05);
    y = linear(lo, hi, H - B, T);
    ticks = linTicks(lo, hi, 4);
  }
  const dodge = (f) => (families.indexOf(f) - (families.length - 1) / 2) * 7;
  const base = task.baseline;
  const ref = ok(value(base))
    ? `<line class="ref" x1="${L}" x2="${W - R}" y1="${r(y(value(base)))}" y2="${r(y(value(base)))}"/><text class="ref-label" x="${L + 6}" y="${r(y(value(base))) - 5}">${esc(refLabel)} ${esc(fmt(value(base)))}</text>`
    : "";
  const body = [
    axisY(ticks, y, L, W - R, tick, label),
    EFFORTS.map((e, i) => `<text class="tick" x="${r(xs(i))}" y="${H - B + 18}" text-anchor="middle">${e}</text>`).join(""),
    `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`,
    ref,
    families
      .map((f) => {
        const pts = arms.filter((a) => a.family === f).sort((p, q) => p.effortRank - q.effortRank);
        const at = (a) => [xs(EFFORTS.indexOf(a.effort)) + dodge(f), y(value(a))];
        const line = `<polyline class="series fam-${f}" points="${pts.map((a) => at(a).map(r).join(",")).join(" ")}"/>`;
        const wh = interval
          ? pts
              .filter((a) => ok(interval(a)?.lo) && ok(interval(a)?.hi))
              .map((a) => `<line class="whisker-line fam-${f}" x1="${r(at(a)[0])}" x2="${r(at(a)[0])}" y1="${r(y(interval(a).lo))}" y2="${r(y(interval(a).hi))}"/>`)
              .join("")
          : "";
        return line + wh + pts.map((a) => marker(a, ...at(a), `${armLabel(a)} | ${label}: ${fmt(value(a))}${interval && ok(interval(a)?.lo) && ok(interval(a)?.hi) ? ` [${fmt(interval(a).lo)}, ${fmt(interval(a).hi)}]` : ""}`)).join("");
      })
      .join(""),
  ].join("");
  return svg(W, H, `${task.meta.title}: ${label} by effort`, `${label} at each reasoning effort, one line per model, production as a dashed reference.`, body, prelim);
}

export function effortPanels(task, prelim) {
  const specs = [
    task.measurable ? { value: (a) => a.metric?.point, interval: (a) => a.metric, scale: "lin", fmt: (v) => pct(v, 0), label: task.meta.metric } : null,
    { value: (a) => a.cost, scale: "log", fmt: usd, tick: usdTick, label: `USD per ${task.meta.caseNoun}` },
    { value: (a) => a.p50, scale: "log", fmt: secs, tick: (v) => `${v} s`, label: `Median seconds per ${task.meta.caseNoun}` },
  ].filter(Boolean);
  // One status badge for the row of panels, on the first, whose title is short enough to clear it.
  return specs.map((spec, i) => effortPanel(task, { ...spec, refLabel: "production" }, prelim && i === 0));
}

/** p50 to p95 wall time per arm. Two quantiles, so a range, not a distribution. */
export function latency(task, prelim, domain) {
  const arms = task.arms.filter((a) => ok(a.p50) && ok(a.p95));
  const RH = 24, T = 28, W = 640, LBL = 120, NUM = 120, B = 40;
  const H = T + arms.length * RH + B;
  const x = logScale(domain[0], domain[1], LBL + 8, W - NUM - 8);
  const ticks = thin(logTicks(domain[0], domain[1]), x, 40);
  const smallN = arms.some((a) => a.cases < 20);
  const body = [
    ticks.map((t) => `<line class="grid" x1="${r(x(t))}" x2="${r(x(t))}" y1="${T - 6}" y2="${H - B}"/><text class="tick" x="${r(x(t))}" y="${H - B + 16}" text-anchor="middle">${t} s</text>`).join(""),
    `<text class="axis-title" x="${W - NUM - 8}" y="${H - B + 34}" text-anchor="end">Wall time per ${esc(task.meta.caseNoun)}, log scale</text>`,
    `<text class="col-head" x="${W - NUM + 8}" y="${T - 10}">p50 · ${smallN ? "max" : "p95"}</text>`,
    arms
      .map((a, i) => {
        const cy = T + i * RH + RH / 2;
        return `<g class="row">${i % 2 ? "" : `<rect class="band" x="0" y="${cy - RH / 2}" width="${W}" height="${RH}"/>`}<text class="row-label" x="0" y="${cy + 4}">${esc(armShort(a))}</text><line class="range fam-${a.family}" x1="${r(x(a.p50))}" x2="${r(x(a.p95))}" y1="${cy}" y2="${cy}"/><line class="p95 fam-${a.family}" x1="${r(x(a.p95))}" x2="${r(x(a.p95))}" y1="${cy - 6}" y2="${cy + 6}"/>${marker(a, x(a.p50), cy, `${armLabel(a)} | p50 ${secs(a.p50)} | ${a.cases < 20 ? "max" : "p95"} ${secs(a.p95)} | n = ${a.cases}`, 4)}<text class="num" x="${W - NUM + 8}" y="${cy + 4}">${secs(a.p50)} <tspan class="dim">· ${secs(a.p95)}</tspan></text></g>`;
      })
      .join(""),
  ].join("");
  return svg(W, H, `${task.meta.title}: wall time`, `Median and ${smallN ? "maximum" : "95th percentile"} wall time per ${task.meta.caseNoun} for each arm, log scale.`, body, prelim, "left");
}

/** Coverage against precision when coded, with curves of equal line accuracy (accuracy = coverage x precision). */
export function coveragePrecision(task, prelim) {
  const arms = task.arms.filter((a) => a.lines);
  if (!arms.length) return null;
  const W = 600, H = 400, L = 56, R = 70, T = 30, B = 52;
  const covs = arms.map((a) => a.lines.coverage), precs = arms.map((a) => a.lines.precision);
  const x0 = Math.floor(Math.min(...covs) * 50) / 50 - 0.02, x1 = 1;
  const y0 = Math.floor(Math.min(...precs) * 20) / 20 - 0.02, y1 = Math.min(1, Math.ceil(Math.max(...precs) * 20) / 20 + 0.02);
  const x = linear(x0, x1, L, W - R), y = linear(y0, y1, H - B, T);
  const accs = arms.map((a) => a.lines.accuracy);
  const isoLevels = [];
  for (let v = Math.floor(Math.min(...accs) * 20) / 20; v <= Math.ceil(Math.max(...accs) * 20) / 20 + 1e-9; v += 0.05) isoLevels.push(Number(v.toFixed(2)));
  const iso = isoLevels
    .map((acc) => {
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const c = x0 + ((x1 - x0) * i) / 40, p = acc / c;
        if (p >= y0 && p <= y1) pts.push(`${r(x(c))},${r(y(p))}`);
      }
      if (pts.length < 2) return "";
      const [lx, ly] = pts[pts.length - 1].split(",");
      return `<polyline class="iso" points="${pts.join(" ")}"/><text class="iso-label" x="${Number(lx) + 4}" y="${Number(ly) + 4}">${pct(acc, 0)}</text>`;
    })
    .join("");
  const placed = fan(arms.map((a) => ({ a, px: x(a.lines.coverage), py: y(a.lines.precision) })));
  const marks = placed
    .map(({ a, px, py }) => marker(a, px, py, `${armLabel(a)} | coverage ${pct(a.lines.coverage)} | precision when coded ${pct(a.lines.precision)} | line accuracy ${pct(a.lines.accuracy)}`))
    .join("");
  const families = [...new Set(arms.map((a) => a.family))];
  const labels = declutter(
    families.map((f) => {
      const pts = placed.filter((p) => p.a.family === f);
      const left = Math.min(...pts.map((p) => p.px));
      const cy = pts.reduce((s, p) => s + p.py, 0) / pts.length;
      return { f, x: left - 10, y: cy + 4, name: f === "luna" ? "Production" : shortName(pts[0].a) };
    }),
    14, T + 10, H - B - 4,
  )
    .map((l) => `<text class="direct fam-${l.f}" x="${r(l.x)}" y="${r(l.y)}" text-anchor="end">${esc(l.name)}</text>`)
    .join("");
  const body = `${axisY(linTicks(y0, y1, 5), y, L, W - R, (v) => pct(v, 0), "Precision when coded")}${axisX(linTicks(x0, x1, 5), x, T, H - B, (v) => pct(v, 0), "Coverage: share of lines the arm coded", W - R)}${iso}<text class="iso-title" x="${W - R + 4}" y="${T + 30}">line</text><text class="iso-title" x="${W - R + 4}" y="${T + 42}">accuracy</text>${marks}${labels}`;
  return svg(W, H, `${task.meta.title}: coverage against precision`, "Share of lines each arm coded against the share of its coded lines that match the ledger. Curves join points of equal line accuracy.", body, prelim);
}

/** Every line ends in one of three places: right, coded wrong (the costly one), or left for a person. */
export function outcomes(task, prelim) {
  const arms = task.arms.filter((a) => a.lines);
  if (!arms.length) return null;
  const RH = 28, T = 30, W = 640, LBL = 120, NUM = 120, B = 12;
  const H = T + arms.length * RH + B;
  const x = linear(0, 1, LBL + 8, W - NUM - 8);
  const seg = (cls, from, to, cy, tip) =>
    to - from > 0.0005
      ? `<rect class="seg ${cls}" x="${r(x(from) + (from > 0 ? 1 : 0))}" y="${cy - 9}" width="${r(Math.max(0.5, x(to) - x(from) - (from > 0 ? 1 : 0) - (to < 1 ? 1 : 0)))}" height="18" rx="2" data-tip="${esc(tip)}"/>`
      : "";
  const body = [
    `<text class="col-head" x="${W - NUM + 8}" y="${T - 10}">coded wrong</text>`,
    arms
      .map((a, i) => {
        const cy = T + i * RH + RH / 2;
        const { accuracy, codedWrong, notCoded } = a.lines;
        const right = accuracy, wrongEnd = accuracy + codedWrong;
        const label = x(right) - x(0) > 44 ? `<text class="seg-label" x="${r(x(0) + 6)}" y="${cy + 4}">${pct(right, 0)}</text>` : "";
        return `<g class="row"><text class="row-label" x="0" y="${cy + 4}">${esc(armShort(a))}</text>${seg("right", 0, right, cy, `${armLabel(a)} | right ${pct(right)}`)}${seg("wrong", right, wrongEnd, cy, `${armLabel(a)} | coded wrong ${pct(codedWrong)}`)}${seg("open", wrongEnd, 1, cy, `${armLabel(a)} | not coded ${pct(notCoded)}`)}${label}<text class="num wrong-num" x="${W - NUM + 8}" y="${cy + 4}">${pct(codedWrong)}</text></g>`;
      })
      .join(""),
  ].join("");
  return svg(W, H, `${task.meta.title}: where each line ends`, "For each arm, the share of bank lines coded right, coded to a different account than the ledger, and not coded.", body, prelim, "left");
}

/** How often a chunk's score moved between identical repeats. */
export function stability(task, prelim) {
  const arms = task.arms.filter((a) => a.variance && ok(a.variance.changed));
  if (!arms.length) return null;
  const RH = 26, T = 24, W = 640, LBL = 120, NUM = 150, B = 40;
  const H = T + arms.length * RH + B;
  const x = linear(0, 1, LBL + 8, W - NUM - 8);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const body = [
    ticks.map((t) => `<line class="grid" x1="${r(x(t))}" x2="${r(x(t))}" y1="${T - 6}" y2="${H - B}"/><text class="tick" x="${r(x(t))}" y="${H - B + 16}" text-anchor="middle">${pct(t, 0)}</text>`).join(""),
    `<text class="axis-title" x="${W - NUM - 8}" y="${H - B + 34}" text-anchor="end">Share of ${esc(task.meta.caseNounPlural)} whose score changed between repeats</text>`,
    `<text class="col-head" x="${W - NUM + 8}" y="${T - 8}">changed · mean spread</text>`,
    arms
      .map((a, i) => {
        const cy = T + i * RH + RH / 2;
        const v = a.variance;
        const w = Math.max(1, x(v.changed) - x(0));
        return `<g class="row"><text class="row-label" x="0" y="${cy + 4}">${esc(armShort(a))}</text><path class="bar fam-${a.family}" d="M${r(x(0))} ${cy - 8}h${r(Math.max(0, w - 4))}a4 4 0 0 1 4 4v8a4 4 0 0 1 -4 4h${r(-Math.max(0, w - 4))}z" data-tip="${esc(`${armLabel(a)} | ${pct(v.changed, 0)} of ${v.cases} ${task.meta.caseNounPlural} changed | mean spread ${pp(v.meanSpread)}`)}"/><text class="num" x="${W - NUM + 8}" y="${cy + 4}">${pct(v.changed, 0)} <tspan class="dim">· ${pp(v.meanSpread).replace("+", "")}</tspan></text></g>`;
      })
      .join(""),
  ].join("");
  return svg(W, H, `${task.meta.title}: repeat stability`, "Share of cases whose score changed when the same request was sent again, per arm.", body, prelim, "left");
}

/** Share of cases that returned nothing usable, per arm, with the count beside it. */
export function failures(task, prelim) {
  const arms = task.arms.filter((a) => ok(a.failed));
  if (!arms.length) return null;
  const RH = 26, T = 30, W = 640, LBL = 128, NUM = 112, B = 40;
  const H = T + arms.length * RH + B;
  const x = linear(0, 1, LBL + 8, W - NUM - 8);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const body = [
    ticks.map((t) => `<line class="grid" x1="${r(x(t))}" x2="${r(x(t))}" y1="${T - 6}" y2="${H - B}"/><text class="tick" x="${r(x(t))}" y="${H - B + 16}" text-anchor="middle">${pct(t, 0)}</text>`).join(""),
    `<text class="axis-title" x="${W - NUM - 8}" y="${H - B + 34}" text-anchor="end">Share of ${esc(task.meta.caseNounPlural)} with nothing usable returned</text>`,
    `<text class="col-head" x="${W - NUM + 8}" y="${T - 10}">failed / scored</text>`,
    arms
      .map((a, i) => {
        const cy = T + i * RH + RH / 2;
        const n = Math.round(a.failed * a.cases);
        const w = Math.max(0, x(a.failed) - x(0));
        return `<g class="row fam-${a.family}"><rect class="band" x="0" y="${cy - RH / 2}" width="${W}" height="${RH}"/><text class="row-label" x="0" y="${cy + 4}">${esc(armShort(a))}</text><rect class="fail-track" x="${r(x(0))}" y="${cy - 5}" width="${r(x(1) - x(0))}" height="10" rx="2"/>${w > 0 ? `<rect class="fail-bar" x="${r(x(0))}" y="${cy - 5}" width="${r(Math.max(2, w))}" height="10" rx="2" data-tip="${esc(`${armLabel(a)} | ${n} of ${a.cases} ${task.meta.caseNounPlural} failed (${pct(a.failed, 0)})`)}"/>` : ""}<text class="num" x="${W - NUM + 8}" y="${cy + 4}">${n} <tspan class="dim">/ ${a.cases}</tspan></text></g>`;
      })
      .join(""),
  ].join("");
  return svg(W, H, `${task.meta.title}: cases that failed`, `Share of ${task.meta.caseNounPlural} for which each arm returned nothing usable.`, body, prelim, "left");
}

/** A thumbnail of the paired differences for a study card: one interval per challenger around the zero line. */
export function sparkForest(task) {
  const rows = task.arms.filter((a) => !a.isBaseline && a.delta && ok(a.delta.point));
  if (!rows.length) return "";
  const W = 220, RH = 11, T = 4, H = T + rows.length * RH + 4;
  const vals = rows.flatMap((a) => [a.delta.lo, a.delta.hi, a.delta.point, 0]).filter(ok);
  const x = linear(Math.min(...vals), Math.max(...vals), 6, W - 6);
  const body = rows
    .map((a, i) => {
      const cy = T + i * RH + RH / 2;
      const wl = ok(a.delta.lo) && ok(a.delta.hi) ? `<line class="whisker-line fam-${a.family}" x1="${r(x(a.delta.lo))}" x2="${r(x(a.delta.hi))}" y1="${cy}" y2="${cy}"/>` : "";
      return `${wl}<g class="pt fam-${a.family} eff-${a.effort}"><g class="mk">${shape(a.family, x(a.delta.point), cy, 2.6)}</g></g>`;
    })
    .join("");
  return `<svg class="chart spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><line class="zero" x1="${r(x(0))}" x2="${r(x(0))}" y1="0" y2="${H}"/>${body}</svg>`;
}

/** The legend, in HTML so it wraps and reads as text. */
export function legend(arms, { efforts = true } = {}) {
  const fams = [];
  for (const a of arms) if (!fams.some((f) => f.family === a.family)) fams.push(a);
  const famItems = fams.map((a) => `<li>${glyph({ ...a, effort: a.isBaseline ? "none" : "high" })}${esc(a.isBaseline ? `${a.name}, production` : a.name)}</li>`).join("");
  const effItems = efforts ? EFFORTS.map((e) => `<li>${glyph({ family: "neutral", effort: e })}${e}</li>`).join("") : "";
  return `<ul class="legend">${famItems}</ul>${efforts ? `<ul class="legend legend-effort"><li class="legend-k">Effort</li>${effItems}</ul>` : ""}`;
}

const FIELD_NAMES = { vendorName: "Supplier", billNumber: "Bill no.", issueDate: "Issue date", dueDate: "Due date", currency: "Currency", subtotalAmount: "Subtotal", taxAmount: "Tax", totalAmount: "Total" };

/** Accuracy per bill field and arm, shaded by value. Drawn only once gold labels exist. */
export function fieldMatrix(task, prelim) {
  const fields = Object.keys(FIELD_NAMES).filter((f) => task.arms.some((a) => ok(a.s.extra[f])));
  if (!fields.length) return null;
  const vals = task.arms.flatMap((a) => fields.map((f) => a.s.extra[f])).filter(ok);
  const lo = Math.min(...vals);
  const RH = 28, T = 34, LBL = 120, W = 640, B = 8;
  const cw = (W - LBL) / fields.length;
  const H = T + task.arms.length * RH + B;
  const shade = (v) => (lo >= 1 ? 0.15 : 0.12 + 0.78 * ((v - lo) / (1 - lo)));
  const body = [
    fields.map((f, j) => `<text class="col-head" x="${r(LBL + j * cw + cw / 2)}" y="${T - 10}" text-anchor="middle">${esc(FIELD_NAMES[f])}</text>`).join(""),
    task.arms
      .map((a, i) => {
        const y = T + i * RH;
        return `<text class="row-label" x="0" y="${y + RH / 2 + 4}">${esc(armShort(a))}</text>${fields
          .map((f, j) => {
            const v = a.s.extra[f];
            if (!ok(v)) return "";
            const t = shade(v);
            return `<g data-tip="${esc(`${armLabel(a)} | ${FIELD_NAMES[f]}: ${pct(v)} right`)}"><rect class="cell" x="${r(LBL + j * cw + 1)}" y="${y + 1}" width="${r(cw - 2)}" height="${RH - 2}" rx="2" style="fill: color-mix(in oklab, var(--data-1) ${Math.round(t * 100)}%, var(--base))"/><text class="cell-label${t > 0.55 ? " on-dark" : ""}" x="${r(LBL + j * cw + cw / 2)}" y="${y + RH / 2 + 4}" text-anchor="middle">${pct(v, 0)}</text></g>`;
          })
          .join("")}`;
      })
      .join(""),
  ].join("");
  return svg(W, H, `${task.meta.title}: accuracy by field`, "Share of labelled values each arm read right, per bill field. Darker is more accurate.", body, prelim, "left");
}

import { esc, pct, pp, armShort } from "./format.mjs";
import { sparkForest } from "./charts.mjs";
import { csvColumns } from "./exports.mjs";
import { wordmark } from "./brand.mjs";

/** Runs before first paint, so a stored, requested or system theme never flashes. */
const THEME_BOOT = `(()=>{const r=document.documentElement;r.classList.add("js");let t=null;try{const q=new URLSearchParams(location.search).get("theme");t=q==="light"||q==="dark"?q:localStorage.getItem("theme")}catch{}if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";r.dataset.theme=t})()`;

const ICON = {
  sun: `<svg class="i-sun" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.2M8 13.3v1.2M1.5 8h1.2M13.3 8h1.2M3.4 3.4l.85.85M11.75 11.75l.85.85M3.4 12.6l.85-.85M11.75 4.25l.85-.85"/></svg>`,
  moon: `<svg class="i-moon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1Z"/></svg>`,
  out: `<svg class="ext-arrow" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="M3 2h5v5M8 2 2 8"/></svg>`,
  warning: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.3 13H1.7Z" fill="currentColor" opacity=".2"/><path d="M8 2.2 14.3 13H1.7Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M8 6.4v3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="11" r=".75" fill="currentColor"/></svg>`,
  info: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.3" fill="currentColor" opacity=".2"/><circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8 7.2v3.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="5.2" r=".75" fill="currentColor"/></svg>`,
};

/** The ui-v2 Callout: Kumo banner tint, its own ink, an icon that inherits it. */
export const callout = (variant, html, label) =>
  `<aside class="callout ${variant}" role="note"${label ? ` aria-label="${esc(label)}"` : ""}>${ICON[variant === "warning" ? "warning" : "info"]}<div>${html}</div></aside>`;

export function page({ title, description, path, body, head = "" }) {
  const nav = (href, label) => `<a href="${href}"${path === href ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="color-scheme" content="light dark">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="article">
<meta property="og:url" content="https://evals.cynco.io${esc(path)}">
<link rel="canonical" href="https://evals.cynco.io${esc(path)}">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/geist-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css">
<script>${THEME_BOOT}</script>
${head}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-head">
<div class="site-head-in">
  <a class="brand" href="/" aria-label="Cynco Evals home">${wordmark("wordmark")}<span class="badge badge-beta brand-tag">Evals</span></a>
  <nav class="site-nav" aria-label="Site">${nav("/", "Studies")}<a href="https://cynco.io">cynco.io ${ICON.out}</a></nav>
  <div class="head-actions">
    <a class="btn btn-glass btn-sm" href="/open/"${path === "/open/" ? ' aria-current="page"' : ""}>Open data</a>
    <button class="btn btn-glass icon-btn theme-toggle" type="button" aria-label="Switch colour theme">${ICON.sun}${ICON.moon}</button>
  </div>
</div>
</header>
<main id="main">
${body}
</main>
<footer class="site-foot">
<div class="site-foot-in">
  <div>
    <p class="brand-line">${wordmark()}<span>Evals</span></p>
    <p>Research by Cynco on how AI models handle accounting records. We publish aggregate results and keep client documents private.</p>
  </div>
  <nav aria-label="Footer"><a href="/">Studies</a><a href="/open/">Open data</a><a href="https://github.com/cynco-labs/cynco-research">Source code</a><a href="https://cynco.io">Cynco</a></nav>
</div>
</footer>
<script src="/assets/app.js" defer></script>
</body>
</html>`;
}

/** Kumo's dot badge: an outlined pill, the dot carrying the state. */
export function statusBadge(status) {
  return status === "final" ? `<span class="badge badge-dot success">Final</span>` : `<span class="badge badge-dot warning">Preliminary</span>`;
}

/** The first scored task's paired differences as a thumbnail, with the largest one stated. Empty until a task is scored. */
export function studyPreview(tasks) {
  const scored = tasks.find((t) => t.status === "scored");
  const best = scored?.arms.filter((a) => typeof a.delta?.point === "number").sort((a, b) => b.delta.point - a.delta.point)[0];
  if (!best) return "";
  return `<span class="preview"><span class="preview-k">${esc(scored.meta.title)}: paired difference from production, 95% CI</span>${sparkForest(scored)}<span class="preview-v">Largest: ${esc(armShort(best))}, ${esc(pp(best.delta.point))} <span class="dim">[${esc(pp(best.delta.lo).replace(" pp", ""))}, ${esc(pp(best.delta.hi).replace(" pp", ""))}]</span></span></span>`;
}

export function indexPage(studies) {
  const latest = studies[0];
  const { study } = latest;
  const task = latest.tasks.find(t => t.id === "bank-scan" && t.measurable);
  const base = task?.baseline;
  const text = base ? `Cynco's production model averaged ${pct(base.metric.point)} row accuracy. It matched every row and both balances on ${Math.round(base.exact.point * base.cases)} of ${base.cases} statements.` : study.subtitle;
  const heading = base ? "How well does AI read a bank statement?" : study.title;
  const rows = studies
    .map(({ study, tasks, armsDoc }) => {
      const models = new Set(Object.values(armsDoc.models).map((md) => md.name)).size;
      return `<li><a href="/studies/${esc(study.slug)}/" class="study-card">
<span>
<span class="top"><span class="mono">${esc(study.id)}</span>${statusBadge(study.status)}<span>v${esc(study.version)}</span><time datetime="${esc(study.released)}">${esc(study.released)}</time></span>
<span class="t">${esc(study.title)}</span>
<span class="s">${esc(study.subtitle)}</span>
</span>
<span class="side">${studyPreview(tasks)}<span class="facts"><span><b>${tasks.length}</b>tasks</span><span><b>${models}</b>models</span><span><b>${armsDoc.arms.length}</b>arms</span></span></span>
</a></li>`;
    })
    .join("");
  return page({
    title: "Cynco Evals | AI in accounting",
    description: text,
    path: "/",
    body: `<div class="wrap">
<section class="index-hero">
<p class="chip"><span class="k">Cynco</span> Evals</p>
<h1 class="page-title">${esc(heading)}</h1>
<p class="lede">${esc(text)}</p>
<div class="hero-actions"><a class="btn btn-ink" href="/studies/${esc(studies[0]?.study.slug ?? "")}/">Read the latest study</a><a class="btn btn-glass" href="/open/">Open data</a></div>
</section>
<section class="index-block" aria-labelledby="studies-h">
<div class="section-head"><h2 id="studies-h">Studies</h2></div>
<ol class="studies">${rows}</ol>
</section>
<section class="index-block" aria-labelledby="commit-h">
<div class="section-head"><h2 id="commit-h">How we test models</h2></div>
<ol class="commitments">
<li><span class="c-k">Production settings</span>Each model receives the same accounting instructions. Cynco applies its usual checks and repair rules.</li>
<li><span class="c-k">Fixed cases</span>We choose the documents before testing begins.</li>
<li><span class="c-k">Paired comparisons</span>We compare scores on cases both models processed and account for records that share an account or vendor.</li>
<li><span class="c-k">Errors and costs</span>We measure how often an error passes the checks, how long each task takes and what it costs.</li>
<li><span class="c-k">Open results</span>We publish aggregate scores and keep client records private.</li>
<li><span class="c-k">Release status</span>We mark results as preliminary until the analysis is complete.</li>
</ol>
</section>
</div>`,
  });
}

export function openPage(studies, schema) {
  const fieldRows = (def) =>
    Object.entries(def.properties)
      .map(([k, v]) => {
        const type = v.$ref ? v.$ref.replace("#/$defs/", "") : v.anyOf ? v.anyOf.map((a) => (a.$ref ? a.$ref.replace("#/$defs/", "") : a.type)).join(" | ") : [v.type].flat().join(" | ");
        return `<tr><th scope="row"><code>${esc(k)}</code></th><td><code>${esc(type)}</code></td><td>${esc(v.description ?? schema.$defs[v.$ref?.replace("#/$defs/", "")]?.description ?? "")}</td></tr>`;
      })
      .join("");
  const defTable = (name) => `<h3 id="def-${name}"><code>${name}</code></h3>${schema.$defs[name].description ? `<p>${esc(schema.$defs[name].description)}</p>` : ""}<div class="table-wrap"><table class="data schema"><thead><tr><th scope="col">Field</th><th scope="col">Type</th><th scope="col">Meaning</th></tr></thead><tbody>${fieldRows(schema.$defs[name])}</tbody></table></div>`;
  const studyFiles = studies.map(({ study, resultsSha256 }) => {
    const path = `/studies/${esc(study.slug)}/`;
    const files = [["results.csv","Results spreadsheet"],["results.json","Results with intervals"],["analysis.json","Error analysis"],["study.json","Study details"],["arms.json","Model settings"],["croissant.json","CSV metadata"],["CITATION.cff","Citation"]];
    const links = files
      .filter(([name]) => name !== "analysis.json" || study.analysis)
      .map(([name, title]) => `<a href="${path}${name}" title="${title}" download>${name}</a>`)
      .join(" · ");
    return `<tr><th scope="row"><a href="${path}"><code>${esc(study.id)}</code></a></th><td>${statusBadge(study.status)} <span class="dim">v${esc(study.version)}</span></td><td>${links}</td><td><code class="hash">${resultsSha256.slice(0, 16)}…</code></td></tr>`;
  }).join("");
  return page({
    title:"Open data | Cynco Evals",
    description:"Download the results, model settings and error analysis for each Cynco study.",
    path:"/open/",
    body: `<div class="wrap"><article class="doc">
<p class="chip"><span class="k">Evals</span> Open data</p>
<h1 class="page-title">Open data</h1>
<p class="lede">Start with the CSV to compare models in a spreadsheet. The JSON files include confidence intervals, scoring rules and error counts. We publish no client records.</p>
<h2>Files</h2>
<div class="table-wrap"><table class="data files"><thead><tr><th scope="col">Study</th><th scope="col">Release</th><th scope="col">Files</th><th scope="col">Results SHA-256</th></tr></thead><tbody>${studyFiles}</tbody></table></div>
<p><a href="/studies.json">Study index</a> · <a href="/schema/results.v1.schema.json">Results schema</a> · <a href="/schema/analysis.v1.schema.json">Analysis schema</a> · <a href="#csv">CSV columns</a> · <a href="#versions">Release policy</a></p>
${studies.some((m) => m.caveats.length) ? `<h2>Before you compare scores</h2>${callout("warning", `<ul class="tight" style="margin:0">${studies.flatMap((m) => m.caveats.map((c) => `<li><a href="/studies/${esc(m.study.slug)}/">${esc(m.study.id)}</a> ${esc(c)}</li>`)).join("")}</ul>`, "Caveats")}<p class="dim small">The same caveats are listed under <code>caveats</code> in each study's <code>study.json</code>.</p>` : ""}
<h2>Reading the results JSON</h2>
<p>${esc(schema.description)}</p>
<p>Look up a task by its ID. Each entry in <code>summary</code> describes one model configuration, called an <a href="#def-arm">arm</a>. Use that ID in <code>variance</code> to check how much scores changed across runs.</p>
${defTable("arm")}${defTable("interval")}${defTable("variance")}
<h2 id="csv">CSV columns</h2>
<p>Each row describes one configuration on one task. A blank score means the task is on hold or lacks labels. Check the study notes before using raw values in <code>results.json</code>.</p>
<div class="table-wrap"><table class="data schema"><thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col">Meaning</th></tr></thead><tbody>${csvColumns.map(([k, desc, type]) => `<tr><th scope="row"><code>${esc(k)}</code></th><td><code>${esc(type.replace("sc:", "").toLowerCase())}</code></td><td>${esc(desc)}</td></tr>`).join("")}</tbody></table></div>
<h2>Metadata and reuse</h2>
<p>Use <code>study.json</code> for case counts, scoring definitions and release notes. In <code>arms.json</code> you can check providers, reasoning settings, document formats, token limits and list prices. The <code>sameWeightsAs</code> field links providers that host the same model.</p>
<p>Each study embeds schema.org Dataset metadata in JSON-LD. The Croissant file describes each CSV column. For citations, download <code>CITATION.cff</code> or copy the BibTeX entry in the study.</p>
<p>${studies.map(({study})=>`<a href="${esc(study.license.url)}" rel="license">${esc(study.license.name)}</a> covers the aggregate results, metadata, schema and figures for ${esc(study.id)}.`).join(" ")}</p>
<h2 id="versions">Release policy</h2>
<p>A study ID identifies a question and a set of cases. Preliminary releases may change as runs finish. Final releases report the completed analysis and document gaps in coverage.</p>
<p>We change the major version when we change the method or cases, the minor version when we add data and the patch version when we correct an error. The schema has its own version. Removing or redefining a field requires a new major version and URL.</p>
</article></div>`,
  });
}

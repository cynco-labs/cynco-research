import { esc, pct } from "./format.mjs";
import { dateLabel, statementFigure, taskIndex } from "./overview.mjs";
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
  <a class="brand" href="/" aria-label="Cynco Evals home">${wordmark("wordmark")}<span class="brand-tag">Evals</span></a>
  <nav class="site-nav" aria-label="Site">${nav("/", "Overview")}${nav("/studies/001-pipeline-models/", "Study")}${nav("/open/", "Open data")}</nav>
  <div class="head-actions">
    <a class="repo-link" href="https://github.com/cynco-labs/cynco-research">GitHub ${ICON.out}</a>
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
  <nav aria-label="Footer"><a href="/">Overview</a><a href="/open/">Open data</a><a href="https://github.com/cynco-labs/cynco-research">Source code</a><a href="https://cynco.io">Cynco</a></nav>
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

export function indexPage(studies) {
  const latest = studies[0];
  const { study } = latest;
  const task = latest.tasks.find(t => t.id === "bank-scan" && t.measurable);
  const base = task?.baseline;
  const text = base ? `Cynco's production model averaged ${pct(base.metric.point)} row accuracy. It matched every row and both balances on ${Math.round(base.exact.point * base.cases)} of ${base.cases} statements.` : study.subtitle;
  const heading = base ? "How well does AI read a bank statement?" : study.title;
  return page({
    title: "Cynco Evals | AI in accounting",
    description: text,
    path: "/",
    body: `<div class="wrap home">
<section class="cover">
<div class="cover-copy">
<div class="edition"><span class="eyebrow">Cynco research</span><time datetime="${study.released}">${dateLabel(study.released)}</time></div>
<h1>${esc(heading)}</h1>
<p class="lede">${esc(text)}</p>
<div class="hero-actions"><a class="btn btn-ink" href="/studies/${study.slug}/">Read the study <span aria-hidden="true">→</span></a><a class="text-link" href="/open/">Get the data</a></div>
</div>
${statementFigure(latest)}
</section>
${studies.map(taskIndex).join("")}
<section class="method-note"><h2>How we test models</h2><div>
<p>We choose the documents before testing begins. Each model receives the same accounting instructions. Cynco then applies its usual checks and repair rules.</p>
<p>We compare results on the cases both models processed. We also measure how often an error passes the checks, how long each task takes and what it costs.</p>
<a href="/studies/${study.slug}/#method">Read the method →</a></div></section>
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
  const studyFiles = studies.map(({study, resultsSha256}) => {
    const path = `/studies/${study.slug}/`;
    const files = [["results.csv","Results spreadsheet"],["results.json","Results with intervals"],["analysis.json","Error analysis"],["study.json","Study details"],["arms.json","Model settings"],["croissant.json","CSV metadata"],["CITATION.cff","Citation"]];
    return `<section class="file-release"><div class="section-line"><a href="${path}">${study.id} / ${esc(study.title)}</a><span>v${study.version} · ${dateLabel(study.released)}</span></div>
<div class="file-list">${files.filter(([name])=>name!=="analysis.json"||study.analysis).map(([name,title])=>`<a href="${path}${name}" download><span>${title}</span><code>${name}</code><span aria-hidden="true">↓</span></a>`).join("")}</div>
<p class="digest">SHA-256 for results.json <code>${resultsSha256}</code></p></section>`;
  }).join("");
  return page({
    title:"Open data | Cynco Evals",
    description:"Download the results, model settings and error analysis for each Cynco study.",
    path:"/open/",
    body: `<div class="wrap"><article class="doc">
<p class="eyebrow">Cynco research</p>
<h1 class="page-title">Open data</h1>
<p class="lede">Start with the CSV to compare models in a spreadsheet. The JSON files include confidence intervals, scoring rules and error counts. We publish no client records.</p>
${studyFiles}
<nav class="doc-links" aria-label="File reference"><a href="/studies.json">Study index</a><a href="/schema/results.v1.schema.json">Results schema</a><a href="/schema/analysis.v1.schema.json">Analysis schema</a><a href="#csv">CSV columns</a><a href="#versions">Release policy</a></nav>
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

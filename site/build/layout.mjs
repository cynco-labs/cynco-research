import { esc, pp, armShort } from "./format.mjs";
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
    <p>Cynco Evals publishes how Cynco chooses the models inside its accounting pipelines: methods, metrics and machine-readable results, so anyone can check them.</p>
    <p>Figures are computed from the published results files when the site is built. No client document, name or transaction appears on this site.</p>
  </div>
  <nav aria-label="Footer"><a href="/">Studies</a><a href="/open/">Open data</a><a href="/schema/results.v1.schema.json">Schema</a><a href="https://cynco.io">cynco.io</a></nav>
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
    title: "Cynco Evals",
    description: "Model evaluations on Cynco's production accounting pipelines, with methods, metrics and machine-readable results.",
    path: "/",
    body: `<div class="wrap">
<section class="index-hero">
<p class="chip"><span class="k">Cynco</span> Evals</p>
<h1 class="page-title">How we choose the models that read the books.</h1>
<p class="lede">Cynco runs language models inside its accounting pipelines: reading bank statements, coding bank lines, drafting bills. Before a model goes into production, we test it in the pipeline it would run in, on the kind of records it would see, and publish what we find.</p>
<div class="hero-actions"><a class="btn btn-ink" href="/studies/${esc(studies[0]?.study.slug ?? "")}/">Read the latest study</a><a class="btn btn-glass" href="/open/">Open data</a></div>
</section>
<section class="index-block" aria-labelledby="studies-h">
<div class="section-head"><h2 id="studies-h">Studies</h2></div>
<ol class="studies">${rows}</ol>
</section>
<section class="index-block" aria-labelledby="commit-h">
<div class="section-head"><h2 id="commit-h">What every study commits to</h2></div>
<ol class="commitments">
<li><span class="c-k">Production, not a proxy</span>The model runs inside the real pipeline, with its prompts, parsers and checks. Only the model changes.</li>
<li><span class="c-k">Cases fixed in advance</span>Each case set is frozen before any model runs, so no case is chosen after a result is seen.</li>
<li><span class="c-k">Honest intervals</span>Intervals resample the units cases depend on, such as accounts or vendors, and comparisons are paired on the same cases.</li>
<li><span class="c-k">Errors weighed by cost</span>We report how often a wrong answer would pass the pipeline's own checks, not only how often answers are right.</li>
<li><span class="c-k">Open results</span>Aggregate results ship as JSON with a published schema. Client documents never leave the firm.</li>
<li><span class="c-k">Status on the label</span>A study in progress is marked preliminary on every page and every figure until its final release.</li>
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
  const studyFiles = studies
    .map(({ study, resultsSha256 }) => `<tr><th scope="row"><a href="/studies/${esc(study.slug)}/"><code>${esc(study.id)}</code></a></th><td>${statusBadge(study.status)} <span class="dim">v${esc(study.version)}</span></td><td><a href="/studies/${esc(study.slug)}/results.json" download>results.json</a> · <a href="/studies/${esc(study.slug)}/results.csv" download>results.csv</a> · <a href="/studies/${esc(study.slug)}/croissant.json" download>croissant.json</a> · <a href="/studies/${esc(study.slug)}/CITATION.cff" download>CITATION.cff</a> · <a href="/studies/${esc(study.slug)}/study.json" download>study.json</a> · <a href="/studies/${esc(study.slug)}/arms.json" download>arms.json</a></td><td><code class="hash">${resultsSha256.slice(0, 16)}…</code></td></tr>`)
    .join("");
  return page({
    title: "Open data and formats | Cynco Evals",
    description: "Machine-readable results, their JSON Schema, model cards and the versioning rules for Cynco Evals studies.",
    path: "/open/",
    body: `<div class="wrap"><article class="doc">
<p class="chip"><span class="k">Evals</span> Open data</p>
<h1 class="page-title">Results you can check</h1>
<p class="lede">Every figure on this site is drawn from a JSON file you can download. This page documents the files, their schema and how studies are versioned.</p>
<h2>Files</h2>
<div class="table-wrap"><table class="data files"><thead><tr><th scope="col">Study</th><th scope="col">Release</th><th scope="col">Files</th><th scope="col">Results SHA-256</th></tr></thead><tbody>${studyFiles}</tbody></table></div>
<p>The registry of studies is at <a href="/studies.json">/studies.json</a>. The schema below is at <a href="/schema/results.v1.schema.json">/schema/results.v1.schema.json</a> (JSON Schema 2020-12). The site's build validates every results file against it and refuses one that does not match.</p>
${studies.some((m) => m.caveats.length) ? `<h2>Caveats on published files</h2>${callout("warning", `<ul class="tight" style="margin:0">${studies.flatMap((m) => m.caveats.map((c) => `<li><a href="/studies/${esc(m.study.slug)}/">${esc(m.study.id)}</a> ${esc(c)}</li>`)).join("")}</ul>`, "Caveats")}<p class="dim small">The same caveats are listed under <code>caveats</code> in each study's <code>study.json</code>.</p>` : ""}
<h2>Results schema, v1</h2>
<p>${esc(schema.description)}</p>
<p>The file is an object keyed by task ID. Each task holds a <code>summary</code> array, one <a href="#def-arm"><code>arm</code></a> per arm, and a <code>variance</code> object keyed by arm.</p>
${defTable("arm")}${defTable("interval")}${defTable("variance")}
<h2>Results as CSV</h2>
<p><code>results.csv</code> is the view the study page reads: one row per task and arm, in RFC 4180 CSV with a header row. Score columns are empty for a task that is on hold or awaiting labels, exactly as the page leaves them out; the raw values stay in <code>results.json</code> with the caveats above.</p>
<div class="table-wrap"><table class="data schema"><thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col">Meaning</th></tr></thead><tbody>${csvColumns.map(([k, desc, type]) => `<tr><th scope="row"><code>${esc(k)}</code></th><td><code>${esc(type.replace("sc:", "").toLowerCase())}</code></td><td>${esc(desc)}</td></tr>`).join("")}</tbody></table></div>
<h2>Metadata standards</h2>
<ul class="tight">
<li><strong>schema.org Dataset.</strong> Each study page embeds a <code>Dataset</code> description as JSON-LD, with its version, licence, files and checksums.</li>
<li><strong>Croissant.</strong> <code>croissant.json</code> describes <code>results.csv</code> as one record set with a typed field per column, in the MLCommons Croissant vocabulary. It describes the published aggregates only. The documents behind them are private client records and are not part of any dataset here.</li>
<li><strong>Citation File Format.</strong> <code>CITATION.cff</code> carries the citation; the study page also gives BibTeX.</li>
<li><strong>Licence.</strong> ${studies.map(({ study }) => `<code>${esc(study.id)}</code>: <a href="${esc(study.license.url)}" rel="license">${esc(study.license.name)}</a>.`).join(" ")} The licence covers the aggregates, metadata, schema and figures.</li>
</ul>
<h2>Study metadata</h2>
<p><code>study.json</code> carries the study ID, title, version, release date, status and changelog, the plain-language definition of each task's measures, and the dataset counts. <code>arms.json</code> is the model card for every arm: provider, model identifier, reasoning effort, how PDFs reach the model, output limits, the reasoning headroom added on top of production's cap, and the list prices used for cost. Where one model is served by two providers, each provider is its own entry and <code>sameWeightsAs</code> links them.</p>
<h2>Versions and status</h2>
<ul class="tight">
<li>A study ID, such as <code>CYE-001</code>, names one question asked of one frozen set of cases. It never changes meaning.</li>
<li>Versions follow <code>major.minor.patch</code>. A major version changes the method or the cases, a minor version adds data to the same method, and a patch corrects an error. Every version is listed in the study's changelog.</li>
<li>Status is <code>preliminary</code> while a run is in progress and <code>final</code> once every arm has scored every case. Preliminary results are marked as such on the page, on every figure and in the downloaded metadata.</li>
<li>The schema is versioned separately. A field may be added in a minor revision of the schema; removing or redefining one makes a new major version with a new URL.</li>
</ul>
</article></div>`,
  });
}

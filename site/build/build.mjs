/**
 * Builds the static site into dist/.
 *
 *   node build/build.mjs
 *
 * Each directory under studies/ with a study.json becomes a page. The status
 * in study.json picks the results file; the build validates it against the
 * published schema, draws every figure from it, and fails rather than
 * publish a file it cannot read or a page that leaks a local path.
 * PRIVACY_TERMS_FILE may name a newline-separated list of further terms
 * (kept outside this directory) that must not appear in the output.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadStudy } from "./model.mjs";
import { article } from "./article.mjs";
import { page, indexPage, openPage, statusBadge, callout, studyPreview } from "./layout.mjs";
import { faviconSvg } from "./brand.mjs";
import { esc } from "./format.mjs";
import { resultsCsv, datasetJsonLd, croissant, citationCff } from "./exports.mjs";
import { createHash } from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Built beside dist/ and swapped in only once it passes, so a failed build never blanks a running preview.
const LIVE = join(ROOT, "dist");
const DIST = join(ROOT, "dist.next");

const write = (rel, content) => {
  const path = join(DIST, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

const TOC = [
  ["abstract", "Summary"],
  ["headline", "Model comparison"],
  ["findings", "Findings"],
  ["intro", "1 Research question"],
  ["pipelines", "2 Tasks and pipelines"],
  ["data", "3 Datasets"],
  ["method", "4 Method"],
  ["results", "5 Results"],
  ["errors", "6 Error analysis"],
  ["cost", "7 Cost and latency"],
  ["validity", "8 Limitations"],
  ["repro", "9 Reproducibility"],
  ["appendix", "Appendix"],
];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const json = (v) => JSON.stringify(v, null, 2) + "\n";

function studyPage(m, hashes) {
  const { study } = m;
  const prelim = m.preliminary;
  const toc = `<nav class="toc" aria-label="On this page"><p class="toc-h">On this page</p><ol>${TOC.map(([id, label]) => `<li><a href="#${id}">${esc(label)}</a></li>`).join("")}</ol></nav>`;
  const preview = studyPreview(m.tasks);
  const hero = `<header class="hero${preview ? " has-aside" : ""}">
<div class="hero-main">
<p class="chip"><span class="k">Study</span><span class="mono">${esc(study.id)}</span></p>
<h1>${esc(study.title)}</h1>
<p class="lede">We tested ${m.armsDoc.arms.length} model configurations on scanned statements, bank transactions and bills. Which changes reduced errors, and what did they cost?</p>
<p class="hero-meta">${statusBadge(study.status)}<span>Version <span class="mono">${esc(study.version)}</span></span><time datetime="${esc(study.released)}">${esc(study.released)}</time><span>${esc(study.authors)}</span></p>
<div class="hero-actions"><a class="btn btn-ink" href="results.json" download>Download results <span class="meta">JSON</span></a><a class="btn btn-glass" href="results.csv" download>Results <span class="meta">CSV</span></a><a class="btn btn-glass" href="arms.json" download>Model cards</a><a class="btn btn-glass" href="/schema/results.v1.schema.json">Schema</a></div>
${prelim ? callout("warning", `<p><strong>Preliminary results.</strong> ${esc(study.progressNote)} Do not cite these figures as final.</p>`, "Preliminary results") : ""}
</div>${preview ? `<a class="hero-aside" href="#scorecard" aria-label="Headline results table">${preview}<span class="hero-aside-more">Compare all models in Table 1</span></a>` : ""}
</header>`;
  const { lead, body } = article(m);
  return page({
    title: `${study.title} | ${study.id} | Cynco Evals`,
    description: "How model choice affects accuracy, cost and review work for bank statements, account coding and supplier bills.",
    path: `/studies/${study.slug}/`,
    head: `<script type="application/ld+json">${JSON.stringify(datasetJsonLd(m, hashes)).replace(/</g, "\\u003c")}</script>`,
    body: `<article class="study"><div class="wrap paper lead">${hero}${lead}</div><div class="study-grid"><div class="paper">${body}</div>${toc}</div></article>`,
  });
}

function privacyCheck() {
  const generic = [/\/Users\//, /~\//, /\.beancount/, /\.jsonl\b/];
  const extra = process.env.PRIVACY_TERMS_FILE
    ? readFileSync(process.env.PRIVACY_TERMS_FILE, "utf8").split("\n").map((t) => t.trim()).filter(Boolean)
    : [];
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, name.name);
      if (name.isDirectory()) walk(p);
      else if (/\.(html|json|js|css|svg|txt|csv|cff|xml)$/.test(name.name)) {
        const text = readFileSync(p, "utf8");
        for (const re of generic) if (re.test(text)) hits.push(`${p.slice(DIST.length)}: ${re}`);
        const lower = text.toLowerCase();
        for (const t of extra) if (lower.includes(t.toLowerCase())) hits.push(`${p.slice(DIST.length)}: a term from PRIVACY_TERMS_FILE`);
      }
    }
  };
  walk(DIST);
  if (hits.length) throw new Error(`build: privacy check failed\n  ${hits.join("\n  ")}`);
  return extra.length;
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST);
cpSync(join(ROOT, "site"), join(DIST, "assets"), { recursive: true });
write("assets/favicon.svg", faviconSvg());
cpSync(join(ROOT, "schema"), join(DIST, "schema"), { recursive: true });
cpSync(join(ROOT, "site-root"), DIST, { recursive: true });

const schema = JSON.parse(readFileSync(join(ROOT, "schema/results.v1.schema.json"), "utf8"));
const studies = readdirSync(join(ROOT, "studies"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(ROOT, "studies", d.name, "study.json")))
  .map((d) => loadStudy(ROOT, join("studies", d.name)))
  .sort((a, b) => (a.study.id < b.study.id ? 1 : -1));

for (const m of studies) {
  const base = `studies/${m.study.slug}`;
  const csv = resultsCsv(m);
  const hashes = { json: m.resultsSha256, csv: sha256(csv) };
  write(`${base}/index.html`, studyPage(m, hashes));
  write(`${base}/results.json`, m.resultsText);
  if (m.study.analysis) write(`${base}/analysis.json`, readFileSync(join(ROOT,m.study.analysis),"utf8"));
  write(`${base}/results.csv`, csv);
  write(`${base}/croissant.json`, json(croissant(m, hashes)));
  write(`${base}/CITATION.cff`, citationCff(m));
  write(`${base}/arms.json`, json(m.armsDoc));
  const { results, ...meta } = m.study;
  write(`${base}/study.json`, JSON.stringify({ ...meta, observations: m.observations, resultsFile: "results.json", resultsSha256: m.resultsSha256, schema: "https://evals.cynco.io/schema/results.v1.schema.json", caveats: m.caveats }, null, 2) + "\n");
}

write("index.html", indexPage(studies));
write("open/index.html", openPage(studies, schema));
write(
  "studies.json",
  JSON.stringify(
    studies.map(({ study, resultsSha256 }) => ({ id: study.id, title: study.title, status: study.status, version: study.version, released: study.released, url: `https://evals.cynco.io/studies/${study.slug}/`, results: `https://evals.cynco.io/studies/${study.slug}/results.json`, resultsSha256 })),
    null,
    2,
  ) + "\n",
);
write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["/", "/open/", ...studies.map((m) => `/studies/${m.study.slug}/`)].map((path) => `  <url><loc>https://evals.cynco.io${path}</loc></url>`).join("\n")}\n</urlset>\n`,
);
write("404.html", page({ title: "Not found | Cynco Evals", description: "Page not found.", path: "/404", body: `<div class="wrap"><article class="doc"><p class="chip"><span class="k">Error</span> 404</p><h1 class="page-title">Page not found</h1><p class="lede">Check the study index for the current link or browse the available downloads.</p><div class="hero-actions"><a class="btn btn-ink" href="/">See every study</a></div></article></div>` }));

if (!process.env.PRIVACY_TERMS_FILE) process.stderr.write("warning: PRIVACY_TERMS_FILE is not set; only generic path checks ran\n");
const extraTerms = privacyCheck();
for (const m of studies) {
  process.stdout.write(`${m.study.id} ${m.study.status} v${m.study.version}: ${m.tasks.map((t) => `${t.id} (${t.arms.length} arms, ${t.status})`).join(", ")} from ${m.resultsPath}\n`);
}
rmSync(LIVE, { recursive: true, force: true });
renameSync(DIST, LIVE);
process.stdout.write(`dist/ built; privacy check passed (${extraTerms} extra terms)\n`);

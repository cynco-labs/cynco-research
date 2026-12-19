/**
 * Machine-readable companions to a study: a tidy CSV of what the page reads,
 * schema.org and Croissant-style metadata, and citation files. Scores of a
 * held or pending task are left blank here exactly as the page leaves them out.
 */
const SITE = "https://evals.cynco.io";

const COLUMNS = [
  ["study_id", "Study identifier.", "sc:Text"],
  ["version", "Study version.", "sc:Text"],
  ["status", "preliminary or final.", "sc:Text"],
  ["task", "Task identifier.", "sc:Text"],
  ["task_status", "scored, pending (labels not ready) or held (run under review). Score columns are empty unless scored.", "sc:Text"],
  ["arm", "model@effort.", "sc:Text"],
  ["model", "Model name.", "sc:Text"],
  ["provider", "Provider that served the model.", "sc:Text"],
  ["api_model", "Provider's model identifier.", "sc:Text"],
  ["effort", "Reasoning effort; none for the production baseline.", "sc:Text"],
  ["is_baseline", "true for the production arm.", "sc:Boolean"],
  ["cases", "Cases scored in the headline run.", "sc:Integer"],
  ["failed_share", "Share of cases with nothing usable returned.", "sc:Float"],
  ["metric_name", "Name of the task's headline measure.", "sc:Text"],
  ["metric", "Headline measure, mean over cases, in [0, 1].", "sc:Float"],
  ["metric_lo", "Lower bound of the 95% cluster-robust t interval.", "sc:Float"],
  ["metric_hi", "Upper bound of the 95% cluster-robust t interval.", "sc:Float"],
  ["delta_vs_baseline", "Paired difference from the baseline on shared cases.", "sc:Float"],
  ["delta_lo", "Lower bound of the paired difference.", "sc:Float"],
  ["delta_hi", "Upper bound of the paired difference.", "sc:Float"],
  ["delta_n", "Case pairs behind the paired difference.", "sc:Integer"],
  ["coverage", "Coding only: share of lines the arm coded.", "sc:Float"],
  ["precision_when_coded", "Coding only: share of coded lines that match the ledger.", "sc:Float"],
  ["coded_wrong", "Coding only: share of all lines coded to a different account.", "sc:Float"],
  ["macro_f1", "Coding only: F1 averaged across accounts.", "sc:Float"],
  ["cost_usd_per_case", "Mean provider cost per case, USD.", "sc:Float"],
  ["p50_s", "Median wall time per case, seconds.", "sc:Float"],
  ["p95_s", "95th percentile wall time per case, seconds; the maximum below 20 cases.", "sc:Float"],
  ["repeat_cases", "Cases run at least twice.", "sc:Integer"],
  ["repeat_changed_share", "Share of repeated cases whose score changed.", "sc:Float"],
  ["repeat_mean_spread", "Mean max-minus-min score across repeats.", "sc:Float"],
];

const cell = (v) => {
  if (v == null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function resultsCsv(m) {
  const rows = m.tasks.flatMap((t) =>
    t.arms.map((a) => {
      const scored = t.status === "scored";
      const read = t.status !== "held";
      return {
        study_id: m.study.id,
        version: m.study.version,
        status: m.study.status,
        task: t.id,
        task_status: t.status,
        arm: a.id,
        model: a.model.name,
        provider: a.model.provider,
        api_model: a.model.apiModel,
        effort: a.effort,
        is_baseline: a.isBaseline,
        cases: a.cases,
        failed_share: a.failed,
        metric_name: t.meta.metric,
        metric: scored ? a.metric?.point : null,
        metric_lo: scored ? a.metric?.lo : null,
        metric_hi: scored ? a.metric?.hi : null,
        delta_vs_baseline: scored ? a.delta?.point : null,
        delta_lo: scored ? a.delta?.lo : null,
        delta_hi: scored ? a.delta?.hi : null,
        delta_n: scored ? a.delta?.n : null,
        coverage: scored ? a.lines?.coverage : null,
        precision_when_coded: scored ? a.lines?.precision : null,
        coded_wrong: scored ? a.lines?.codedWrong : null,
        macro_f1: scored ? a.lines?.macroF1 : null,
        cost_usd_per_case: read ? a.cost : null,
        p50_s: read ? a.p50 : null,
        p95_s: read ? a.p95 : null,
        repeat_cases: a.variance?.cases,
        repeat_changed_share: a.variance?.changed,
        repeat_mean_spread: a.variance?.meanSpread,
      };
    }),
  );
  return [COLUMNS.map(([k]) => k).join(","), ...rows.map((row) => COLUMNS.map(([k]) => cell(row[k])).join(","))].join("\n") + "\n";
}

const studyUrl = (m) => `${SITE}/studies/${m.study.slug}/`;
const PRIVATE_NOTE = "The underlying documents are private client records and are not part of this dataset; only aggregate results are published.";
const description = (m) => `${m.study.subtitle}. Aggregate results of Cynco study ${m.study.id}, version ${m.study.version} (${m.study.status}). ${PRIVATE_NOTE}`;

const distribution = (m, hashes) => [
  { "@type": "DataDownload", name: "results.json", contentUrl: `${studyUrl(m)}results.json`, encodingFormat: "application/json", sha256: hashes.json },
  { "@type": "DataDownload", name: "results.csv", contentUrl: `${studyUrl(m)}results.csv`, encodingFormat: "text/csv", sha256: hashes.csv },
];

/** schema.org Dataset for the page head. */
export function datasetJsonLd(m, hashes) {
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "@id": `${studyUrl(m)}#dataset`,
    name: `${m.study.id}: ${m.study.title}`,
    description: description(m),
    url: studyUrl(m),
    identifier: m.study.id,
    version: m.study.version,
    datePublished: m.study.released,
    creativeWorkStatus: m.study.status,
    license: m.study.license.url,
    isAccessibleForFree: true,
    creator: { "@type": "Organization", name: m.study.authors, url: "https://cynco.io" },
    publisher: { "@type": "Organization", name: "Cynco", url: "https://cynco.io" },
    keywords: ["LLM evaluation", "accounting", "document extraction", "bank statements", "transaction categorisation", "cluster-robust inference"],
    measurementTechnique: "Model-only swap inside production pipelines; 95% cluster-robust t intervals; paired differences against the production baseline, Holm-adjusted within each task.",
    variableMeasured: m.tasks.map((t) => ({ "@type": "PropertyValue", name: `${t.id}: ${t.meta.metric}`, description: t.meta.metricNote })),
    distribution: distribution(m, hashes),
    subjectOf: { "@type": "DataDownload", name: "JSON Schema", contentUrl: `${SITE}/schema/results.v1.schema.json`, encodingFormat: "application/schema+json" },
  };
}

/** Croissant-style description of results.csv: one record set, one field per column. */
export function croissant(m, hashes) {
  return {
    "@context": {
      // The standard Croissant 1.0 context, key for key.
      "@language": "en",
      "@vocab": "https://schema.org/",
      citeAs: "cr:citeAs",
      column: "cr:column",
      conformsTo: "dct:conformsTo",
      cr: "http://mlcommons.org/croissant/",
      rai: "http://mlcommons.org/croissant/RAI/",
      data: { "@id": "cr:data", "@type": "@json" },
      dataType: { "@id": "cr:dataType", "@type": "@vocab" },
      dct: "http://purl.org/dc/terms/",
      equivalentProperty: "cr:equivalentProperty",
      examples: { "@id": "cr:examples", "@type": "@json" },
      extract: "cr:extract",
      field: "cr:field",
      fileProperty: "cr:fileProperty",
      fileObject: "cr:fileObject",
      fileSet: "cr:fileSet",
      format: "cr:format",
      includes: "cr:includes",
      isLiveDataset: "cr:isLiveDataset",
      jsonPath: "cr:jsonPath",
      key: "cr:key",
      md5: "cr:md5",
      parentField: "cr:parentField",
      path: "cr:path",
      recordSet: "cr:recordSet",
      references: "cr:references",
      regex: "cr:regex",
      repeated: "cr:repeated",
      replace: "cr:replace",
      samplingRate: "cr:samplingRate",
      sc: "https://schema.org/",
      separator: "cr:separator",
      source: "cr:source",
      subField: "cr:subField",
      transform: "cr:transform",
    },
    "@type": "sc:Dataset",
    conformsTo: "http://mlcommons.org/croissant/1.0",
    name: `cynco-${m.study.id.toLowerCase()}-results`,
    description: description(m),
    url: studyUrl(m),
    version: m.study.version,
    datePublished: m.study.released,
    license: m.study.license.url,
    creator: { "@type": "sc:Organization", name: m.study.authors, url: "https://cynco.io" },
    citeAs: bibtex(m),
    distribution: [
      { "@type": "cr:FileObject", "@id": "results.csv", name: "results.csv", contentUrl: `${studyUrl(m)}results.csv`, encodingFormat: "text/csv", sha256: hashes.csv },
      { "@type": "cr:FileObject", "@id": "results.json", name: "results.json", contentUrl: `${studyUrl(m)}results.json`, encodingFormat: "application/json", sha256: hashes.json },
    ],
    recordSet: [
      {
        "@type": "cr:RecordSet",
        "@id": "arms",
        name: "arms",
        description: "One record per task and arm.",
        field: COLUMNS.map(([name, desc, dataType]) => ({
          "@type": "cr:Field",
          "@id": `arms/${name}`,
          name,
          description: desc,
          dataType,
          source: { fileObject: { "@id": "results.csv" }, extract: { column: name } },
        })),
      },
    ],
  };
}

const citeKey = (m) => `cynco_${m.study.id.toLowerCase().replace(/-/g, "_")}`;

export function bibtex(m) {
  const { study } = m;
  return `@misc{${citeKey(m)},
  title        = {${study.title}: ${study.subtitle}},
  author       = {{${study.authors}}},
  year         = {${study.released.slice(0, 4)}},
  howpublished = {Cynco Evals},
  note         = {Study ${study.id}, version ${study.version}${m.preliminary ? ", preliminary" : ""}},
  url          = {${studyUrl(m)}}
}`;
}

/** Citation File Format 1.2.0. */
export function citationCff(m) {
  const { study } = m;
  const q = (s) => JSON.stringify(String(s));
  return `cff-version: 1.2.0
message: ${q("If you use these results, please cite the study.")}
type: dataset
title: ${q(`${study.title}: ${study.subtitle}`)}
authors:
  - name: ${q(study.authors)}
version: ${q(study.version)}
date-released: ${q(study.released)}
identifiers:
  - type: other
    value: ${q(study.id)}
license: ${study.license.id}
url: ${q(studyUrl(m))}
`;
}

export const csvColumns = COLUMNS;

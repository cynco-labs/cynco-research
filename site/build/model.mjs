/**
 * Loads a study, checks its results against the published schema, and
 * derives the one view every chart, table and sentence reads from. Nothing
 * downstream reads the raw results file, so a number on the page always
 * traces back through here.
 */
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { validate } from "./validate.mjs";

const EFFORT_RANK = { none: 0, low: 1, medium: 2, high: 3 };

/**
 * What each task's numbers mean. `metric` is the headline accuracy with its
 * interval, or null when the task cannot yet be scored; `delta` is the paired
 * difference from the baseline on that same measure.
 */
const TASK_KINDS = {
  "bank-scan": {
    metric: (s) => s.partial,
    delta: (s) => s.partialVsBaseline,
    exact: (s) => s.correct,
  },
  "bank-classify": {
    metric: (s) => s.partial,
    delta: (s) => s.partialVsBaseline,
    exact: (s) => s.correct,
    lines: (s) => {
      const { coverage, precisionWhenCoded, lineAccuracy, macroF1, lines } = s.extra;
      if ([coverage, precisionWhenCoded, lineAccuracy].some((x) => typeof x !== "number")) return null;
      return {
        lines,
        coverage,
        precision: precisionWhenCoded,
        accuracy: lineAccuracy,
        // Coded lines that do not match the ledger: what a bulk accept would post wrong.
        codedWrong: Math.max(0, coverage - lineAccuracy),
        notCoded: 1 - coverage,
        macroF1,
      };
    },
  },
  "bill-read": {
    // Until the disputed fields are adjudicated, the only labels are fields
    // every arm agreed on, which every arm matches by construction.
    metric: (s, meta) => (meta.labelling?.judgeLabelled > 0 ? s.partial : null),
    delta: (s, meta) => (meta.labelling?.judgeLabelled > 0 ? s.partialVsBaseline : null),
    exact: (s, meta) => (meta.labelling?.judgeLabelled > 0 ? s.correct : null),
  },
};

const fail = (msg) => {
  throw new Error(`build: ${msg}`);
};

export function loadStudy(root, studyDir) {
  const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
  const study = read(join(studyDir, "study.json"));
  const armsDoc = read(join(studyDir, "arms.json"));
  if (!(study.status in study.results)) fail(`status "${study.status}" has no results file in study.json`);
  const resultsPath = study.results[study.status];
  if (!existsSync(join(root, resultsPath))) fail(`${resultsPath} is missing; status "${study.status}" needs it`);
  const resultsText = readFileSync(join(root, resultsPath), "utf8");
  const results = JSON.parse(resultsText);
  const schema = read("schema/results.v1.schema.json");
  const errors = validate(schema, results);
  if (errors.length) fail(`${resultsPath} does not match results.v1:\n  ${errors.slice(0, 20).join("\n  ")}`);

  // The error analysis and every count the page states about labelling come
  // from the bench's analysis file, never from numbers typed into study.json.
  const analysis = study.analysis ? read(study.analysis) : null;
  if (analysis) {
    const aErrors = validate(read("schema/analysis.v1.schema.json"), analysis);
    if (aErrors.length) fail(`${study.analysis} does not match analysis.v1:\n  ${aErrors.slice(0, 20).join("\n  ")}`);
    const L = study.tasks["bill-read"]?.labelling;
    if (L) {
      const typed = Object.entries(L).filter(([, v]) => typeof v === "number" || (typeof v === "object" && !Array.isArray(v)));
      if (typed.length) fail(`study.json bill-read.labelling has hand-typed counts (${typed.map(([k]) => k).join(", ")}); they come from ${study.analysis}`);
      study.tasks["bill-read"].labelling = { ...L, ...analysis["bill-labelling"] };
    }
  }

  const armMeta = new Map(armsDoc.arms.map((a) => [a.id, a]));
  // Two providers serving the same weights share a model name; the provider tells them apart.
  const sharedName = (md) => Object.values(armsDoc.models).filter((o) => o.name === md.name).length > 1;
  const tasks = Object.entries(results).map(([id, raw]) => {
    const kind = TASK_KINDS[id] ?? fail(`unknown task "${id}": add it to TASK_KINDS and study.json`);
    const meta = study.tasks[id] ?? fail(`task "${id}" is not described in study.json`);
    const arms = raw.summary.map((s) => {
      const a = armMeta.get(s.arm) ?? fail(`arm "${s.arm}" is not in arms.json`);
      const model = armsDoc.models[a.model];
      return {
        id: s.arm,
        family: a.model,
        effort: a.effort,
        effortRank: EFFORT_RANK[a.effort],
        model,
        isBaseline: s.arm === study.baseline,
        name: sharedName(model) ? `${model.name} via ${model.provider}` : model.name,
        effortLabel: a.effort === "none" ? "production" : a.effort,
        s,
        cases: s.cases,
        failed: s.failed,
        metric: kind.metric(s, meta),
        delta: kind.delta(s, meta),
        exact: kind.exact(s, meta),
        lines: kind.lines?.(s) ?? null,
        cost: s.costPerCase,
        p50: s.p50s,
        p95: s.p95s,
        variance: raw.variance[s.arm] ?? null,
      };
    });
    arms.sort((x, y) => (x.isBaseline ? -1 : y.isBaseline ? 1 : familyOrder(x) - familyOrder(y) || x.effortRank - y.effortRank));
    const baseline = arms.find((a) => a.isBaseline) ?? fail(`task "${id}" has no ${study.baseline} arm`);
    if (id === "bill-read" && meta.labelling?.judgeLabelled > 0 && arms.every((a) => a.metric?.point === 1)) {
      process.stderr.write(`warning: bill-read has adjudicated labels but every arm scores 1; check the results file carries them\n`);
    }
    // held: the file has numbers, but the run behind them is under review, so nothing is read from them.
    const status = meta.hold ? "held" : arms.some((a) => a.metric) ? "scored" : "pending";
    const measurable = status === "scored";
    return { id, meta, arms, baseline, status, measurable, confidence: study.method.confidence, frontier: measurable ? frontier(arms) : [] };
  });
  tasks.sort((a, b) => Object.keys(study.tasks).indexOf(a.id) - Object.keys(study.tasks).indexOf(b.id));

  // Fields in the published file that must not be read as results.
  const caveats = tasks
    .filter((t) => t.status === "held")
    .map((t) => `${t.id}: on hold. ${t.meta.hold}`);
  caveats.push(...tasks
    .filter((t) => t.status === "pending" && t.id === "bill-read")
    .map(() => "bill-read: extra.fieldAccuracy, extra.billAllFieldsRight and the per-field values were scored only against fields every arm agreed on, before human adjudication. They carry no information; use costPerCase and latency only."));
  const fill = (o) => o.text.replace(/\{(\w+)\}/g, (_, k) => (typeof o[k] === "number" ? o[k].toLocaleString("en-US") : fail(`observation "${o.id}" has no value for {${k}}`)));
  const observations = (study.observations ?? []).map((o) => {
    const facts = o.facts ? factValues(o.facts, analysis) : {};
    const withFacts = { ...o, ...facts };
    return { ...withFacts, text: fill(withFacts) };
  });
  caveats.push(...observations.filter((o) => o.resultsField).map((o) => `${o.task}: ${o.resultsField}. ${o.text}`));
  return {
    study,
    armsDoc,
    tasks,
    caveats,
    observations,
    resultsPath,
    resultsText,
    resultsSha256: createHash("sha256").update(resultsText).digest("hex"),
    preliminary: study.status !== "final",
    analysis,
  };
}

/** The numbers an observation states, computed from the analysis file. */
function factValues(name, analysis) {
  if (!analysis?.[name]) fail(`an observation reads "${name}" but the analysis file has no such section`);
  if (name === "bill-vendors") {
    const v = analysis[name];
    const max = (prefix, k) => Math.max(...Object.entries(v).filter(([arm]) => arm.startsWith(prefix)).map(([, x]) => x[k]));
    return {
      bills: v["luna@prod"].bills,
      lunaBank: v["luna@prod"].bank,
      lunaFolder: v["luna@prod"].folder,
      solBank: max("sol@", "bank"),
      solFolder: max("sol@", "folder"),
      sonnetBank: max("sonnet@", "bank"),
      sonnetFolder: max("sonnet@", "folder"),
    };
  }
  fail(`no rule for observation facts "${name}"`);
}

const FAMILY_ORDER = ["luna", "sol", "sonnet", "dsflash", "dsflash-cf"];
const familyOrder = (a) => {
  const i = FAMILY_ORDER.indexOf(a.family);
  return i < 0 ? FAMILY_ORDER.length : i;
};

/** Arms no other arm beats on both accuracy and cost, by point estimate. */
function frontier(arms) {
  const scored = arms.filter((a) => a.metric?.point != null && a.cost != null).sort((a, b) => a.cost - b.cost || b.metric.point - a.metric.point);
  const out = [];
  let best = -Infinity;
  for (const a of scored) {
    if (a.metric.point > best) {
      out.push(a.id);
      best = a.metric.point;
    }
  }
  return out;
}

/** The facts the abstract and the results prose state, computed so they follow the data. */
export function factsOf(task) {
  const challengers = task.arms.filter((a) => !a.isBaseline);
  const base = task.baseline;
  const withMetric = task.arms.filter((a) => a.metric?.point != null);
  const best = [...withMetric].sort((a, b) => b.metric.point - a.metric.point)[0] ?? null;
  // Better or worse means the interval excludes zero and the Holm-adjusted test agrees.
  // An interval that excludes zero while the adjusted test does not is suggestive, and said to be.
  const holds = (a) => a.delta?.pHolm == null || a.delta.pHolm < 1 - task.confidence;
  const better = challengers.filter((a) => a.delta?.lo != null && a.delta.lo > 0 && holds(a));
  const worse = challengers.filter((a) => a.delta?.hi != null && a.delta.hi < 0 && holds(a));
  const suggestive = challengers.filter((a) => a.delta?.lo != null && (a.delta.lo > 0 || a.delta.hi < 0) && !holds(a));
  const unclear = challengers.filter((a) => a.delta && !better.includes(a) && !worse.includes(a) && !suggestive.includes(a));
  const cheapestBetter = [...better].sort((a, b) => a.cost - b.cost)[0] ?? null;
  const ceiling = withMetric.filter((a) => a.metric.point === 1);
  const costs = task.arms.map((a) => a.cost).filter((c) => c != null);
  const caseRange = [Math.min(...task.arms.map((a) => a.cases)), Math.max(...task.arms.map((a) => a.cases))];
  const facts = { base, best, better, worse, suggestive, unclear, cheapestBetter, ceiling, caseRange, minCost: Math.min(...costs), maxCost: Math.max(...costs) };
  const lined = task.arms.filter((a) => a.lines);
  if (lined.length) {
    const byPrecision = [...lined].sort((a, b) => b.lines.precision - a.lines.precision);
    const byWrong = [...lined].sort((a, b) => a.lines.codedWrong - b.lines.codedWrong);
    facts.lines = { mostPrecise: byPrecision[0], fewestWrong: byWrong[0], baseLines: base.lines, byWrong };
  }
  return facts;
}

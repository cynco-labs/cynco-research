/**
 * Summarise runs per task and arm.
 *
 *   node benchmarks/report.ts [--task bank-scan] [--json]
 *
 * Intervals are 95% cluster-robust t intervals over clusters (accounts,
 * vendors, chunks), not cases: cases from one account share its layout and
 * are not independent (stats.ts). The cluster bootstrap is kept beside each
 * as `boot`. Differences against the baseline are paired on the cases both
 * arms ran, tested, and Holm-adjusted across the arms of one task.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  BILL_FIELDS,
  dataOf,
  fieldRight,
  loadLabels,
  type Labels,
} from "./billLabels.ts";
import type { RunRecord } from "./task.ts";
import { BENCH_DIR } from "./paths.ts";
import { clusterT, holm } from "./stats.ts";

const BASELINE = "luna@prod";
const B = 2000;

const { values } = parseArgs({
  options: { task: { type: "string" }, json: { type: "boolean" } },
});

function load(task: string): RunRecord[] {
  const path = join(BENCH_DIR, "runs", `${task}.jsonl`);
  return existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as RunRecord)
    : [];
}

/** Deterministic PRNG so a report reproduces exactly. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : NaN;
};

/**
 * Mean of `f` over cases: a cluster-robust t interval as the headline
 * (stats.ts), with the cluster bootstrap kept alongside for comparison.
 */
function clustered<T extends { cluster: string }>(
  items: T[],
  f: (t: T) => number,
  range: [number, number] = [0, 1],
  test = false,
) {
  const byCluster = new Map<string, number[]>();
  for (const t of items) {
    const v = f(t);
    if (Number.isNaN(v)) continue;
    byCluster.set(t.cluster, [...(byCluster.get(t.cluster) ?? []), v]);
  }
  const clusters = [...byCluster.values()];
  const point = mean(clusters.flat());
  const draw = rng(17);
  const boots: number[] = [];
  for (let b = 0; b < B && clusters.length > 1; b++) {
    const sample: number[] = [];
    for (let i = 0; i < clusters.length; i++)
      sample.push(...clusters[Math.floor(draw() * clusters.length)]!);
    boots.push(mean(sample));
  }
  return {
    ...clusterT(clusters, range, test),
    point,
    boot: { lo: pct(boots, 0.025), hi: pct(boots, 0.975) },
  };
}

type Clustered = ReturnType<typeof clustered> & { pHolm?: number };

interface ArmSummary {
  arm: string;
  cases: number;
  failed: number;
  correct: Clustered | null;
  partial: Clustered;
  partialVsBaseline: Clustered | null;
  accepted: number;
  acceptedWrong: number;
  costPerCase: number;
  p50s: number;
  p95s: number;
  extra: Record<string, number>;
}

function summarise(task: string, records: RunRecord[]): ArmSummary[] {
  // Repeat 0 is the headline; repeats feed the variance section.
  const first = records.filter((r) => r.repeat === 0);
  const arms = [...new Set(first.map((r) => r.arm))].sort((a, b) =>
    a === BASELINE ? -1 : b === BASELINE ? 1 : a < b ? -1 : 1,
  );
  const baseline = new Map(
    first.filter((r) => r.arm === BASELINE).map((r) => [r.case, r]),
  );
  const summary: ArmSummary[] = arms.map((arm) => {
    const rs = first.filter((r) => r.arm === arm);
    const labelled = rs.filter((r) => r.score.correct !== null);
    const paired = rs
      .filter((r) => baseline.has(r.case))
      .map((r) => ({
        cluster: r.cluster,
        d: r.score.partial - baseline.get(r.case)!.score.partial,
      }));
    const extra: Record<string, number> = {};
    if (task === "bank-classify") Object.assign(extra, classifyLines(rs));
    if (task === "bill-read") {
      extra.verifiedShare = mean(rs.map((r) => (r.score.accepted ? 1 : 0)));
      // Silver labels alone are the fields every arm agreed on, so every arm
      // scores 1 on them: accuracy means something only once disputed fields are settled.
      if (
        billLabels &&
        Object.values(billLabels.source).some((s) => s !== "silver")
      ) {
        Object.assign(extra, billFields(rs, billLabels));
      }
    }
    return {
      arm,
      cases: rs.length,
      failed: mean(rs.map((r) => (r.score.failed ? 1 : 0))),
      correct: labelled.length
        ? clustered(labelled, (r) => (r.score.correct ? 1 : 0))
        : null,
      partial: clustered(rs, (r) => r.score.partial),
      partialVsBaseline:
        arm === BASELINE || !paired.length
          ? null
          : clustered(paired, (p) => p.d, [-1, 1], true),
      accepted: mean(rs.map((r) => (r.score.accepted ? 1 : 0))),
      acceptedWrong: mean(
        rs.map((r) => (r.score.accepted && r.score.correct === false ? 1 : 0)),
      ),
      costPerCase: mean(
        rs.map((r) => r.calls.reduce((s, c) => s + c.costUsd, 0)),
      ),
      p50s: pct(
        rs.map((r) => r.wallMs / 1000),
        0.5,
      ),
      p95s: pct(
        rs.map((r) => r.wallMs / 1000),
        0.95,
      ),
      extra,
    };
  });
  // Holm across the arms compared with the baseline on this task.
  const challengers = summary.filter((s) => s.partialVsBaseline);
  holm(challengers.map((s) => s.partialVsBaseline!.p ?? NaN)).forEach(
    (p, i) => {
      challengers[i]!.partialVsBaseline!.pHolm = p;
    },
  );
  return summary;
}

/** Line-level figures for categorisation: accuracy, how often it answers, and macro-F1. */
function classifyLines(rs: RunRecord[]): Record<string, number> {
  type L = { label: string; predicted: string | null; outcome: string };
  const lines = rs.flatMap((r) => (r.score.details.lines as L[]) ?? []);
  const labels = [...new Set(lines.map((l) => l.label))];
  const f1s = labels.map((label) => {
    const tp = lines.filter(
      (l) => l.label === label && l.predicted === label,
    ).length;
    const fp = lines.filter(
      (l) => l.label !== label && l.predicted === label,
    ).length;
    const fn = lines.filter(
      (l) => l.label === label && l.predicted !== label,
    ).length;
    return tp === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn);
  });
  const coded = lines.filter((l) => l.outcome === "coded");
  return {
    lines: lines.length,
    lineAccuracy: mean(lines.map((l) => (l.predicted === l.label ? 1 : 0))),
    coverage: coded.length / lines.length,
    precisionWhenCoded: mean(
      coded.map((l) => (l.predicted === l.label ? 1 : 0)),
    ),
    macroF1: mean(f1s),
  };
}

const billLabels: Labels | null =
  (values.task ?? "bill-read") === "bill-read" &&
  existsSync(join(BENCH_DIR, "runs", "bill-read.jsonl"))
    ? loadLabels()
    : null;

/**
 * Bill fields against the labels: a failed read scores every field wrong, and
 * a field with no label yet (disputed, not adjudicated) is left out.
 */
function billFields(rs: RunRecord[], labels: Labels): Record<string, number> {
  const hits: Record<string, number[]> = {};
  const allRight: number[] = [];
  for (const r of rs) {
    const data = dataOf(r);
    let all = 1;
    let hasLabel = false;
    for (const field of BILL_FIELDS) {
      const want = labels.values[`${r.case}|${field}`];
      if (want === undefined) continue;
      hasLabel = true;
      const ok =
        data !== null && fieldRight(r.case, field, data[field], want) ? 1 : 0;
      (hits[field] ??= []).push(ok);
      all = Math.min(all, ok);
    }
    if (hasLabel) allRight.push(all);
  }
  const perField = Object.fromEntries(
    Object.entries(hits).map(([f, xs]) => [f, mean(xs)]),
  );
  return {
    fieldAccuracy: mean(Object.values(hits).flat()),
    billAllFieldsRight: mean(allRight),
    ...perField,
  };
}

/**
 * With labels beyond silver, a bill's score becomes its share of labelled
 * fields read right, and "correct" means every labelled field right, so bills
 * get the same clustered intervals and paired differences as the other tasks.
 */
function scoreBills(rs: RunRecord[]): RunRecord[] {
  if (
    !billLabels ||
    !Object.values(billLabels.source).some((s) => s !== "silver")
  )
    return rs;
  const labels = billLabels;
  return rs.map((r) => {
    const data = dataOf(r);
    const hits = BILL_FIELDS.flatMap((field) => {
      const want = labels.values[`${r.case}|${field}`];
      return want === undefined
        ? []
        : [
            data !== null && fieldRight(r.case, field, data[field], want)
              ? 1
              : 0,
          ];
    });
    if (!hits.length) return r;
    return {
      ...r,
      score: {
        ...r.score,
        partial: mean(hits),
        correct: hits.every((h) => h === 1),
      },
    };
  });
}

/** How much an arm's answer moves between identical repeats. */
function variance(records: RunRecord[]) {
  const byKey = new Map<string, number[]>();
  for (const r of records) {
    const k = `${r.arm}|${r.case}`;
    byKey.set(k, [...(byKey.get(k) ?? []), r.score.partial]);
  }
  const byArm = new Map<string, number[]>();
  for (const [k, xs] of byKey) {
    if (xs.length < 2) continue;
    const arm = k.split("|")[0]!;
    byArm.set(arm, [
      ...(byArm.get(arm) ?? []),
      Math.max(...xs) - Math.min(...xs),
    ]);
  }
  return Object.fromEntries(
    [...byArm].map(([arm, spreads]) => [
      arm,
      {
        cases: spreads.length,
        meanSpread: mean(spreads),
        changed: mean(spreads.map((s) => (s > 0 ? 1 : 0))),
      },
    ]),
  );
}

const f = (x: number, d = 3) => (Number.isNaN(x) ? "-" : x.toFixed(d));
const ci = (c: { point: number; lo: number; hi: number } | null, d = 3) =>
  c ? `${f(c.point, d)} [${f(c.lo, d)}, ${f(c.hi, d)}]` : "-";

const publishedTasks = ["bank-scan", "bank-classify", "bill-read"];
if (values.task && !publishedTasks.includes(values.task))
  throw new Error("Unknown task");
const tasks = values.task ? [values.task] : publishedTasks;
const out: Record<string, unknown> = {};
for (const task of tasks) {
  const records = task === "bill-read" ? scoreBills(load(task)) : load(task);
  const summary = summarise(task, records);
  out[task] = { summary, variance: variance(records) };
  if (values.json) continue;
  process.stdout.write(`\n## ${task}\n\n`);
  process.stdout.write(
    "| arm | n | failed | exact | partial [95% CI] | partial vs luna [95% CI] | accepted | accepted+wrong | $/case | p50 s | p95 s | extra |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n",
  );
  for (const s of summary) {
    const extra = Object.entries(s.extra)
      .map(([k, v]) => `${k}=${f(v)}`)
      .join(" ");
    process.stdout.write(
      `| ${s.arm} | ${s.cases} | ${f(s.failed, 2)} | ${ci(s.correct, 2)} | ${ci(s.partial)} | ${ci(s.partialVsBaseline)} | ${f(s.accepted, 2)} | ${f(s.acceptedWrong, 2)} | ${f(s.costPerCase, 4)} | ${f(s.p50s, 1)} | ${f(s.p95s, 1)} | ${extra} |\n`,
    );
  }
  const v = variance(records);
  if (Object.keys(v).length)
    process.stdout.write(`\nRepeat variance: ${JSON.stringify(v)}\n`);
  if (task === "bill-read" && billLabels) {
    const gold = Object.values(billLabels.source).filter(
      (x) => x === "gold",
    ).length;
    const text = Object.values(billLabels.source).filter(
      (x) => x === "text",
    ).length;
    const judge = Object.values(billLabels.source).filter(
      (x) => x === "judge",
    ).length;
    // The audit is what billJudge.ts sent unmarked, not every unanimous
    // field that happens to carry a judge answer under the current rules.
    const summaryPath = join(BENCH_DIR, "labels", "judge-summary.json");
    const audit = existsSync(summaryPath)
      ? (JSON.parse(readFileSync(summaryPath, "utf8")) as {
          auditTotal: number;
          auditOverturned: number;
        })
      : null;
    process.stdout.write(
      `\nBill labels: ${Object.keys(billLabels.values).length} fields, ${text} settled from the text layer, ${judge} by two agreeing model judges, ${gold} judged by a person. ${audit ? `The judges overturned ${audit.auditOverturned} of ${audit.auditTotal} unanimous fields in the blind audit.` : "No judge summary: run billJudge.ts merge."}\n`,
    );
  }
}
if (values.json) process.stdout.write(JSON.stringify(out, null, 1) + "\n");

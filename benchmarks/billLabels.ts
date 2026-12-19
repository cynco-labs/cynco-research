import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunRecord } from "./task.ts";
import { numberSource } from "./billText.ts";
import { BENCH_DIR } from "./paths.ts";

/** Banks that carry a payment but do not supply the goods, in normalised form. */
export const BANKS = [
  "MALAYANBANKING",
  "MAYBANK",
  "CIMB",
  "PUBLICBANK",
  "RHB",
  "HONGLEONG",
  "AMBANK",
  "BANKISLAM",
];
/** Marketplaces and wallets, likewise. */
export const MARKETPLACES = ["SHOPEE", "LAZADA", "GRAB", "TOUCHNGO"];

export const BILL_FIELDS = [
  "vendorName",
  "billNumber",
  "issueDate",
  "dueDate",
  "currency",
  "subtotalAmount",
  "taxAmount",
  "totalAmount",
] as const;
type Field = (typeof BILL_FIELDS)[number];
export const AUDIT_SHARE = 0.1;

type Data = Partial<Record<Field, string | number | null>>;

/**
 * Which answers count as the same. The equivalences and the marketplace
 * exclusion were added after outputs were seen; analysis.ts scores every
 * combination so their effect is published, not hidden.
 */
export interface ScoringRules {
  /** Tax of 0.00 and a blank tax are one answer. */
  taxZeroIsBlank: boolean;
  /** A blank subtotal means the total. */
  blankSubtotalIsTotal: boolean;
  /** A blank due date means the issue date. */
  blankDueIsIssue: boolean;
  /** Leave the fields in labels/ambiguous.json unscored. */
  skipAmbiguous: boolean;
  /**
   * On a bank transfer slip, the reference on the payment line is a right
   * bill number, as is a blank. The judges were told to take the document's
   * own number, which a slip lacks; the product owner chose the reference.
   */
  paymentLineNumbers: boolean;
}

export const RULES: ScoringRules = {
  taxZeroIsBlank: true,
  blankSubtotalIsTotal: true,
  blankDueIsIssue: true,
  skipAmbiguous: true,
  paymentLineNumbers: true,
};

/** Whether `value` is a right answer for a field whose label is `want`. */
export function fieldRight(
  caseId: string,
  field: Field,
  value: string | number | null | undefined,
  want: string,
  rules: ScoringRules = RULES,
): boolean {
  const got = normalise(field, value, rules);
  if (got === want) return true;
  return (
    rules.paymentLineNumbers &&
    field === "billNumber" &&
    want === "∅" &&
    got !== "∅" &&
    numberSource(caseId, String(value)) === "payment line"
  );
}

/** The rules that change which value a field is labelled with, as opposed to how answers are scored. */
const labelsUnder = (r: ScoringRules) =>
  [r.taxZeroIsBlank, r.blankSubtotalIsTotal, r.blankDueIsIssue].join();

/** The form a field is compared in: case, spacing, punctuation and company suffixes do not count. */
export function normalise(
  field: Field,
  value: unknown,
  rules: ScoringRules = RULES,
): string {
  if (value === null || value === undefined || value === "") return "∅";
  if (rules.taxZeroIsBlank && field === "taxAmount" && Number(value) === 0)
    return "∅";
  if (field.endsWith("Amount")) return Number(value).toFixed(2);
  const s = String(value).toUpperCase();
  if (field === "vendorName") {
    return s
      .replace(/\(.*?\)/g, "")
      .replace(
        /\b(SDN|BHD|BERHAD|PLT|ENTERPRISE|ENTERPRISES|TRADING|M)\b\.?/g,
        "",
      )
      .replace(/[^A-Z0-9]/g, "");
  }
  if (field === "billNumber") return s.replace(/[^A-Z0-9]/g, "");
  if (field === "currency") return s.trim() === "RM" ? "MYR" : s.trim();
  return s.trim();
}

export interface Labels {
  /** `case|field` -> the normalised right value. */
  values: Record<string, string>;
  /** silver: every arm agreed; text: settled by billTextLabels.ts; judge: two model judges agreed (billJudge.ts); gold: judged by the person. */
  source: Record<string, "silver" | "text" | "judge" | "gold">;
  /** Silver fields the person or both judges also checked: did the unanimous value hold? */
  audit: Array<{ key: string; unanimous: string; person: string }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

/** The extracted fields of a successful read, or null. */
export function dataOf(r: RunRecord, rules: ScoringRules = RULES): Data | null {
  const outcome = isRecord(r.output) ? r.output.outcome : undefined;
  if (!isRecord(outcome) || outcome.ok !== true || !isRecord(outcome.data))
    return null;
  const data = outcome.data;
  const fields: Data = {};
  for (const f of BILL_FIELDS) {
    const v = data[f];
    if (typeof v === "string" || typeof v === "number" || v === null)
      fields[f] = v;
  }
  // A bill with no subtotal line has the total as its subtotal, and one with no
  // due date is due on issue, so leaving either blank is the same answer as
  // copying it across.
  if (rules.blankSubtotalIsTotal)
    fields.subtotalAmount ??= fields.totalAmount ?? null;
  if (rules.blankDueIsIssue) fields.dueDate ??= fields.issueDate ?? null;
  return fields;
}

export const fieldOf = (key: string): Field | undefined =>
  BILL_FIELDS.find((f) => f === key.split("|")[1]);

export function loadBillRecords(): RunRecord[] {
  return readFileSync(join(BENCH_DIR, "runs", "bill-read.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l): RunRecord => JSON.parse(l))
    .filter((r) => r.repeat === 0);
}

/** Per case and field: each distinct normalised value, an example of how it was written, and its arms. */
export function candidates(records: RunRecord[], rules: ScoringRules = RULES) {
  const out = new Map<string, Map<string, { shown: string; arms: string[] }>>();
  for (const r of records) {
    const data = dataOf(r, rules);
    if (!data) continue;
    for (const field of BILL_FIELDS) {
      const key = `${r.case}|${field}`;
      const byValue = out.get(key) ?? new Map();
      const norm = normalise(field, data[field], rules);
      const entry = byValue.get(norm) ?? {
        shown:
          data[field] === null || data[field] === undefined
            ? "(blank)"
            : String(data[field]),
        arms: [],
      };
      entry.arms.push(r.arm);
      byValue.set(norm, entry);
      out.set(key, byValue);
    }
  }
  return out;
}

export const inAudit = (key: string) =>
  parseInt(
    createHash("sha256").update(`audit:${key}`).digest("hex").slice(0, 8),
    16,
  ) /
    2 ** 32 <
  AUDIT_SHARE;

function labelFile(name: string): Record<string, string> {
  const path = join(BENCH_DIR, "labels", name);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}
const textLabels = () => labelFile("text.json");

interface Judgment {
  judge: string;
  key: string;
  norm: string | null;
  shown: string;
  quoteOk: boolean | null;
}

/**
 * The judges' labels under `rules`: a field is labelled when every judge gave
 * a usable answer, the answers agree, and they match the text rules where
 * those settled the field. billJudge.ts merge writes this for RULES.
 */
export function judgedLabels(
  rules: ScoringRules = RULES,
): Record<string, string> {
  const path = join(BENCH_DIR, "labels", "judge-raw.jsonl");
  if (!existsSync(path)) return {};
  const raw = readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l): Judgment => JSON.parse(l));
  const judges = [...new Set(raw.map((r) => r.judge))];
  const byKey = new Map<string, Map<string, Judgment>>();
  for (const r of raw)
    byKey.set(r.key, (byKey.get(r.key) ?? new Map()).set(r.judge, r));
  const text = textLabels();
  const out: Record<string, string> = {};
  for (const [key, m] of byKey) {
    const field = fieldOf(key)!;
    const answers = judges.map((j) => {
      const r = m.get(j);
      if (!r || r.norm === null || r.quoteOk === false) return null;
      return r.norm === "∅" ? "∅" : normalise(field, r.shown, rules);
    });
    if (answers.some((a) => a === null) || new Set(answers).size !== 1)
      continue;
    const agreed = answers[0]!;
    const tx = text[key];
    if (
      tx !== undefined &&
      normalise(field, tx === "(blank)" ? null : tx, rules) !== agreed
    )
      continue;
    out[key] =
      agreed === "∅"
        ? "(blank)"
        : [...m.values()].find(
            (r) =>
              r.norm !== null &&
              r.norm !== "∅" &&
              normalise(field, r.shown, rules) === agreed,
          )!.shown;
  }
  return out;
}

export function loadLabels(rules: ScoringRules = RULES): Labels | null {
  const records = loadBillRecords();
  const cands = candidates(records, rules);
  const goldPath = join(BENCH_DIR, "labels", "adjudicated.json");
  const gold: Record<string, string> = existsSync(goldPath)
    ? JSON.parse(readFileSync(goldPath, "utf8"))
    : {};
  const text = textLabels();
  const judged =
    labelsUnder(rules) === labelsUnder(RULES)
      ? labelFile("judged.json")
      : judgedLabels(rules);
  // Fields where two readings are both defensible, kept unscored; the file gives each key's reason.
  const ambiguous = labelFile("ambiguous.json");
  const labels: Labels = { values: {}, source: {}, audit: [] };
  for (const [key, byValue] of cands) {
    const field = fieldOf(key);
    if (!field || (rules.skipAmbiguous && ambiguous[key] !== undefined))
      continue;
    const read = (v: string | undefined) =>
      v === undefined
        ? undefined
        : normalise(field, v === "(blank)" ? null : v, rules);
    const person = read(gold[key]);
    const judge = read(judged[key]);
    if (byValue.size === 1) {
      const unanimous = [...byValue.keys()][0]!;
      const checked = person ?? judge;
      if (checked !== undefined)
        labels.audit.push({ key, unanimous, person: checked });
      labels.values[key] = checked ?? unanimous;
      labels.source[key] =
        person !== undefined
          ? "gold"
          : judge !== undefined && judge !== unanimous
            ? "judge"
            : "silver";
    } else if (person !== undefined) {
      labels.values[key] = person;
      labels.source[key] = "gold";
    } else if (judge !== undefined) {
      labels.values[key] = judge;
      labels.source[key] = "judge";
    } else if (text[key] !== undefined) {
      labels.values[key] = normalise(
        field,
        text[key] === "(blank)" ? null : text[key],
        rules,
      );
      labels.source[key] = "text";
    }
  }
  return Object.keys(labels.values).length ? labels : null;
}

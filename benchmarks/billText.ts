/**
 * A bill's text layer and where a number on it is printed. Shared by the
 * scoring rules (billLabels.ts) and the error analysis (analysis.ts).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BENCH_DIR, benchConfig } from "./paths.ts";

let texts: Map<string, string> | null = null;

/** The bill's text layer, empty for a scan. */
export function billText(caseId: string): string {
  if (!texts) {
    const manifest: Array<{ id: string; path: string }> = JSON.parse(
      readFileSync(join(BENCH_DIR, "manifests", "bill-read.json"), "utf8"),
    );
    texts = new Map();
    for (const c of manifest) {
      let text = "";
      try {
        text = execFileSync(
          "pdftotext",
          ["-layout", join(benchConfig().purchasesDir, c.path), "-"],
          { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
        );
      } catch {
        // A scan or unreadable PDF has no text layer.
      }
      texts.set(c.id, text);
    }
  }
  return texts.get(caseId) ?? "";
}

const squash = (s: string) => s.replace(/[^A-Z0-9]/gi, "").toUpperCase();

export type NumberSource =
  | "receipt line"
  | "payment line"
  | "order or reference line"
  | "other line"
  | "not in text";

/** Line labels, most specific first. A receipt number is a receipt's own number, so it is kept apart. */
const LINE_KINDS: Array<[NumberSource, RegExp]> = [
  ["receipt line", /receipt/i],
  ["payment line", /payment|transaction|txn/i],
  ["order or reference line", /order|p\.?o\b|ref/i],
];

/**
 * The text-layer line that prints a number, named by its label. On a bank
 * transfer slip the payment line carries the reference the payer typed,
 * usually the number of the supplier invoice being paid.
 */
export function numberSource(caseId: string, value: string): NumberSource {
  const target = squash(value);
  const line = billText(caseId)
    .split("\n")
    .find((l) => squash(l).includes(target));
  if (!line) return "not in text";
  return LINE_KINDS.find(([, re]) => re.test(line))?.[0] ?? "other line";
}

/** Whether the bill's text layer names one of `banks`, as a transfer slip does. */
export function namesAny(caseId: string, banks: readonly string[]): boolean {
  const squashed = squash(billText(caseId));
  return banks.some((b) => squashed.includes(b));
}

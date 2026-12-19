/**
 * Where the private inputs live. Nothing private is named in code: the
 * locations and the client's profile are read from config.json in the bench
 * directory, which stays on the owner's machine with the runs and the cache.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const BENCH_DIR =
  process.env.BENCH_DIR ?? join(process.env.HOME!, "Cynco-Model-Bench");

interface Config {
  /** The client's filed purchase PDFs, one folder per category and vendor. */
  purchasesDir: string;
  /** The client's beancount ledger, the reference for bank-line coding. */
  ledgerDir: string;
  /** The checked statement set: statements.csv, transactions.csv and the PDFs. */
  statementsDir: string;
  /** The business profile the coding pipeline is given, as production gives it. */
  client: { name: string; industry: string };
}

let cached: Config | undefined;
export function benchConfig(): Config {
  if (cached) return cached;
  const path = join(BENCH_DIR, "config.json");
  if (!existsSync(path)) throw new Error(`${path} is missing; see README.md`);
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  const isRecord = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null;
  const str = (o: Record<string, unknown>, k: string) => {
    const v = o[k];
    if (typeof v !== "string" || !v)
      throw new Error(`config.json: ${k} must be a non-empty string`);
    return v.replace(/^~(?=\/)/, process.env.HOME!);
  };
  if (!isRecord(raw) || !isRecord(raw.client))
    throw new Error("config.json: expected an object with a client object");
  cached = {
    purchasesDir: str(raw, "purchasesDir"),
    ledgerDir: str(raw, "ledgerDir"),
    statementsDir: str(raw, "statementsDir"),
    client: {
      name: str(raw.client, "name"),
      industry: str(raw.client, "industry"),
    },
  };
  return cached;
}

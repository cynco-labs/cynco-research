export interface CallRecord {
  arm: string;
  status: number;
  ms: number;
  cached: boolean;
  attempts: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  finish: string;
  error?: string;
}

/** Every task reports the same headline fields, plus its own details. */
export interface Score {
  /** The whole document or chunk came out right; null until labels exist (bills). */
  correct: boolean | null;
  /** The app would let it through without a person looking. */
  accepted: boolean;
  /** Nothing usable came back: an error, a refusal, unreadable output. */
  failed: boolean;
  /** Partial credit in [0, 1], the task's own measure. */
  partial: number;
  details: Record<string, unknown>;
}

export interface RunRecord<Output = unknown> {
  task: string;
  case: string;
  cluster: string;
  strata: string;
  arm: string;
  repeat: number;
  at: string;
  wallMs: number;
  score: Score;
  calls: CallRecord[];
  output: Output;
}

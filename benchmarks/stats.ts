/**
 * Inference for clustered cases. With 14 to 51 clusters a percentile
 * bootstrap undercovers, so the headline interval is a cluster-robust t
 * interval (CR1 variance, G - 1 degrees of freedom; Cameron and Miller, 2015),
 * and paired differences get a t test whose p-values are Holm-adjusted across
 * the arms compared with the baseline on one task.
 */

/** ln Γ(x), Lanczos approximation. */
function lnGamma(x: number): number {
  const g = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012,
    9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5)
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  x -= 1;
  let a = 0.99999999999980993;
  const t = x + 7.5;
  g.forEach((c, i) => (a += c / (x + i + 1)));
  return (
    0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a)
  );
}

/** Continued fraction for the regularised incomplete beta (Numerical Recipes betacf). */
function betaCf(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    for (const aa of [
      (m * (b - m) * x) / ((a + m2 - 1) * (a + m2)),
      (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1)),
    ]) {
      d = 1 + aa * d;
      d = 1 / (Math.abs(d) < tiny ? tiny : d);
      c = 1 + aa / c;
      if (Math.abs(c) < tiny) c = tiny;
      h *= d * c;
    }
    if (Math.abs(d * c - 1) < 1e-12) break;
  }
  return h;
}

function incompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    lnGamma(a + b) -
      lnGamma(a) -
      lnGamma(b) +
      a * Math.log(x) +
      b * Math.log(1 - x),
  );
  return x < (a + 1) / (a + b + 2)
    ? (front * betaCf(a, b, x)) / a
    : 1 - (front * betaCf(b, a, 1 - x)) / b;
}

/** P(T <= t) for Student's t with `df` degrees of freedom. */
export function tCdf(t: number, df: number): number {
  const tail = 0.5 * incompleteBeta(df / 2, 0.5, df / (df + t * t));
  return t >= 0 ? 1 - tail : tail;
}

/** The t value below which `p` of the distribution lies. */
export function tQuantile(p: number, df: number): number {
  let lo = -1e3,
    hi = 1e3;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (tCdf(mid, df) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface Interval {
  point: number;
  lo: number;
  hi: number;
  n: number;
  clusters: number;
  /** Two-sided p-value for a mean of zero; set for paired differences only. */
  p?: number;
}

/**
 * Mean over cases with a 95% cluster-robust t interval, clamped to the range
 * the measure can take. One cluster leaves the variance undefined: no bounds.
 */
export function clusterT(
  byCluster: number[][],
  range: [number, number],
  test: boolean,
): Interval {
  const values = byCluster.flat();
  const n = values.length,
    G = byCluster.length;
  const point = values.reduce((a, b) => a + b, 0) / n;
  if (G < 2)
    return {
      point,
      lo: NaN,
      hi: NaN,
      n,
      clusters: G,
      ...(test ? { p: NaN } : {}),
    };
  const scores = byCluster.map((xs) => xs.reduce((s, v) => s + (v - point), 0));
  const variance =
    ((G / (G - 1)) * scores.reduce((s, x) => s + x * x, 0)) / (n * n);
  const se = Math.sqrt(variance);
  const crit = tQuantile(0.975, G - 1);
  const clamp = (v: number) => Math.min(range[1], Math.max(range[0], v));
  const p =
    se === 0
      ? point === 0
        ? 1
        : 0
      : 2 * (1 - tCdf(Math.abs(point / se), G - 1));
  return {
    point,
    lo: clamp(point - crit * se),
    hi: clamp(point + crit * se),
    n,
    clusters: G,
    ...(test ? { p } : {}),
  };
}

/** Holm step-down adjustment; NaN p-values pass through. */
export function holm(ps: number[]): number[] {
  const order = ps
    .map((p, i) => ({ p, i }))
    .filter((x) => !Number.isNaN(x.p))
    .sort((a, b) => a.p - b.p);
  const out = ps.map(() => NaN);
  let running = 0;
  order.forEach(({ p, i }, k) => {
    running = Math.max(running, Math.min(1, (order.length - k) * p));
    out[i] = running;
  });
  return out;
}

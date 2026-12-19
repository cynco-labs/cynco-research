export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const num = (x) => typeof x === "number" && Number.isFinite(x);

export const pct = (x, d = 1) => (num(x) ? `${(x * 100).toFixed(d)}%` : "n/a");

/** Percentage points, signed. A minus sign, not a hyphen. */
export const pp = (x, d = 1) => {
  if (!num(x)) return "n/a";
  const v = (x * 100).toFixed(d);
  return Number(v) === 0 ? `${d ? `0.${"0".repeat(d)}` : "0"} pp` : `${x > 0 ? "+" : "−"}${v.replace("-", "")} pp`;
};

/** A paired difference whose interval excludes zero and whose Holm-adjusted test agrees. */
export const clearOf = (d) => num(d?.lo) && num(d?.hi) && (d.lo > 0 || d.hi < 0) && (!num(d.pHolm) || d.pHolm < 0.05);

/** A p-value as people write it. */
export const pval = (p) => (!num(p) ? "n/a" : p < 0.001 ? "< 0.001" : p.toFixed(3));

export const ci = (c, f = pct) => (c && num(c.point) ? (num(c.lo) && num(c.hi) ? `${f(c.point)} [${f(c.lo)}, ${f(c.hi)}]` : f(c.point)) : "n/a");

/** US dollars with enough significant digits to tell a $0.0003 arm from a $0.0007 one. */
export const usd = (x) => {
  if (!num(x)) return "n/a";
  if (x >= 1) return `$${x.toFixed(2)}`;
  if (x >= 0.1) return `$${x.toFixed(3)}`;
  const digits = Math.max(2, -Math.floor(Math.log10(x)) + 1);
  return `$${x.toFixed(digits)}`;
};

export const secs = (x) => (!num(x) ? "n/a" : x < 0.1 ? `${Math.round(x * 1000)} ms` : x >= 100 ? `${Math.round(x)} s` : x >= 10 ? `${x.toFixed(0)} s` : `${x.toFixed(1)} s`);

export const times = (x) => (!num(x) ? "n/a" : x >= 10 ? `${Math.round(x)}×` : `${x.toFixed(1)}×`);

export const armLabel = (a) => (a.isBaseline ? `${a.name} (production)` : `${a.name} · ${a.effortLabel}`);
export const armShort = (a) => (a.isBaseline ? "Production" : `${shortName(a)} ${a.effortLabel}`);
export const shortName = (a) => ({ luna: "Luna", sol: "Sol", sonnet: "Sonnet", dsflash: "DS Flash", "dsflash-cf": "DS Flash CF" })[a.family] ?? a.name;

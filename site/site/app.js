// Progressive enhancement only: every figure, table and explainer reads without this file.
document.documentElement.classList.add("js");

const root = document.documentElement;
const toggle = document.querySelector(".theme-toggle");
if (toggle) {
  const current = () => root.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const label = () => toggle.setAttribute("aria-label", `Colour theme: ${current()}. Switch to ${current() === "dark" ? "light" : "dark"}.`);
  label();
  toggle.addEventListener("click", () => {
    const next = current() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch {}
    label();
  });
}

const tip = document.createElement("div");
tip.className = "tip";
tip.setAttribute("role", "status");
document.body.append(tip);
let hot = null;
const show = (el, x, y) => {
  const [head, ...rest] = el.dataset.tip.split(" | ");
  tip.replaceChildren(Object.assign(document.createElement("b"), { textContent: head }), ...rest.flatMap((t) => [document.createElement("br"), t]));
  tip.classList.add("on");
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x + 14))}px`;
  tip.style.top = `${y - h - 12 < 8 ? y + 18 : y - h - 12}px`;
};
const hide = () => { tip.classList.remove("on"); hot?.classList.remove("is-hot"); hot = null; };
document.addEventListener("pointerover", (e) => {
  const el = e.target.closest?.("[data-tip]");
  if (!el || !el.dataset.tip) return hide();
  if (hot !== el) { hot?.classList.remove("is-hot"); hot = el; el.classList.add("is-hot"); }
  show(el, e.clientX, e.clientY);
});
document.addEventListener("pointermove", (e) => { if (hot) show(hot, e.clientX, e.clientY); });
document.addEventListener("scroll", hide, { passive: true });

// One tab stop per figure; the arrow keys walk its marks and Escape lets go.
const STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
document.addEventListener("keydown", (e) => {
  const chart = e.target.closest?.("svg.chart[tabindex]");
  if (!chart) return;
  if (e.key === "Escape") return hide();
  if (!(e.key in STEP)) return;
  const marks = [...chart.querySelectorAll("[data-tip]")].filter((el) => el.dataset.tip);
  if (!marks.length) return;
  e.preventDefault();
  const next = marks[(marks.indexOf(hot) + STEP[e.key] + marks.length) % marks.length];
  hot?.classList.remove("is-hot");
  hot = next;
  next.classList.add("is-hot");
  const box = next.getBoundingClientRect();
  show(next, box.left + box.width / 2, box.top);
});
document.addEventListener("focusout", (e) => { if (e.target.closest?.("svg.chart[tabindex]")) hide(); });

// A closed data table would print as a bare heading.
addEventListener("beforeprint", () => { for (const d of document.querySelectorAll("details.fig-data")) d.open = true; });

for (const ex of document.querySelectorAll(".explainer")) {
  const controls = ex.querySelector(".explainer-controls");
  const reads = [...ex.querySelectorAll(".statement-read")];
  const pick = (id) => {
    for (const r of reads) r.classList.toggle("is-shown", r.dataset.scenario === id);
    for (const b of controls.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.show === id));
  };
  controls.hidden = false;
  controls.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) pick(b.dataset.show); });
  pick(ex.dataset.default);
}

const links = [...document.querySelectorAll(".study-grid .toc a")];
if (links.length && "IntersectionObserver" in window) {
  const byId = new Map(links.map((a) => [a.hash.slice(1), a]));
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      for (const a of links) a.removeAttribute("aria-current");
      byId.get(en.target.id)?.setAttribute("aria-current", "true");
    }
  }, { rootMargin: "-20% 0px -70% 0px" });
  for (const id of byId.keys()) { const s = document.getElementById(id); if (s) io.observe(s); }
}

for (const figure of document.querySelectorAll(".statement-figure")) {
  const selector = figure.querySelector("select");
  const marks = [...figure.querySelectorAll(".paper-grid i")];
  selector.hidden = false;
  const render = () => {
    const data = JSON.parse(selector.value);
    for (const node of figure.querySelectorAll("[data-value]")) node.textContent = data[node.dataset.value];
    marks.forEach((mark,i) => {
      mark.className = i < data.exact ? "match" : i < data.exact + data.wrongReads ? "error" : i < data.total ? "miss" : "absent";
    });
    figure.querySelector(".sample-warning").hidden = data.total === marks.length;
  };
  selector.addEventListener("change", render);
  render();
}
for (const jump of document.querySelectorAll(".jump")) {
  jump.addEventListener("click", event => {
    if (event.target.closest("a")) jump.open = false;
  });
}

for (const control of document.querySelectorAll(".task-switch")) {
  const buttons = control.querySelectorAll("button");
  const panels = control.parentNode.querySelectorAll(".task-panel");
  function choose(task) {
    for (const button of buttons) button.setAttribute("aria-pressed", String(task === button.dataset.task));
    for (const panel of panels) panel.hidden = task !== "all" && panel.id !== "scores-" + task;
  }
  for (const button of buttons) button.addEventListener("click", () => choose(button.dataset.task));
  choose(buttons[0].dataset.task);
  control.hidden = false;
}

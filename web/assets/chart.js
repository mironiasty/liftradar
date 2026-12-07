// The step charts of the resort, ski area, country and stats pages.

// Nice upper bound for the y axis: 1, 2 or 5 times a power of ten.

import { el } from "./dom.js";
import { present } from "./format.js";
import { DATE_LOCALE, t, viennaTime } from "./i18n.js";

function niceMax(v) {
  if (v <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * power).find((m) => m >= v) ?? 10 * power;
}

// A step line (values hold until the next run), redrawn when its box resizes.
export function chart(title, unit, colour, points) {
  const box = el("div", { class: "chart" }, el("h3", {}, title));
  const known = points.filter((p) => present(p.v));
  if (known.length < 2) {
    box.append(el("p", { class: "empty" }, t("Not enough runs yet.")));
    return box;
  }
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  // For screen readers, the chart in words: its latest value, and since when it runs (the line itself, and the
  // hover's values, only show it).
  const latest = known.at(-1);
  const day = (/** @type {Date} */ d) => viennaTime(d.toISOString(), { day: "numeric", month: "short" });
  svg.setAttribute("role", "img");
  svg.setAttribute(
    "aria-label",
    t("{title}: {value} on {date}, since {start}", {
      title,
      value: `${Math.round(latest.v * 10) / 10}${unit ? ` ${unit}` : ""}`,
      date: day(latest.t),
      start: day(points[0].t),
    }),
  );
  const tip = el("div", { class: "tip", hidden: "" });
  box.append(svg, tip);
  const node = (tag, attributes) => {
    const n = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v);
    return n;
  };
  const format = (v) => `${Math.round(v * 10) / 10}${unit ? ` ${unit}` : ""}`;
  const H = 150,
    top = 10,
    bottom = 20,
    left = 34,
    right = 10;

  const draw = () => {
    const W = box.clientWidth;
    if (!W) return;
    svg.replaceChildren();
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const t0 = points[0].t.getTime(),
      t1 = Math.max(points.at(-1).t.getTime(), t0 + 1);
    const max = niceMax(Math.max(...known.map((p) => p.v)));
    const x = (t) => left + ((t.getTime() - t0) / (t1 - t0)) * (W - left - right);
    const y = (v) => top + (1 - v / max) * (H - top - bottom);
    for (const v of [0, max / 2, max]) {
      svg.append(node("line", { class: "grid", x1: left, x2: W - right, y1: y(v), y2: y(v) }));
      const text = node("text", { class: "axis", x: left - 6, y: y(v) + 3, "text-anchor": "end" });
      text.textContent = String(v);
      svg.append(text);
    }
    for (const [t, anchor] of [
      [points[0].t, "start"],
      [points.at(-1).t, "end"],
    ]) {
      const text = node("text", { class: "axis", x: x(t), y: H - 4, "text-anchor": anchor });
      text.textContent = t.toLocaleDateString(DATE_LOCALE, {
        timeZone: "Europe/Vienna",
        day: "numeric",
        month: "short",
      });
      svg.append(text);
    }
    let d = "",
      previous = null;
    for (const p of points) {
      if (!present(p.v)) {
        previous = null;
        continue;
      }
      d += previous ? ` H${x(p.t)} V${y(p.v)}` : ` M${x(p.t)} ${y(p.v)}`;
      previous = p;
    }
    svg.append(node("path", { d, fill: "none", stroke: colour, "stroke-width": 2, "stroke-linejoin": "round" }));
    const last = known.at(-1);
    svg.append(
      node("circle", { cx: x(last.t), cy: y(last.v), r: 4, fill: colour, stroke: "var(--bg)", "stroke-width": 2 }),
    );

    // Hover: the value in force at the pointer (the latest run before it).
    const cursor = node("line", {
      x1: 0,
      x2: 0,
      y1: top,
      y2: H - bottom,
      stroke: "var(--muted)",
      "stroke-dasharray": "2 3",
      visibility: "hidden",
    });
    const dot = node("circle", { r: 4, fill: colour, stroke: "var(--bg)", "stroke-width": 2, visibility: "hidden" });
    const hit = node("rect", { x: left, y: 0, width: W - left - right, height: H, fill: "transparent" });
    svg.append(cursor, dot, hit);
    const hide = () => {
      cursor.setAttribute("visibility", "hidden");
      dot.setAttribute("visibility", "hidden");
      tip.hidden = true;
    };
    hit.addEventListener("pointermove", (event) => {
      const px = event.clientX - svg.getBoundingClientRect().left;
      const p = [...points].reverse().find((q) => x(q.t) <= px + 1) ?? points[0];
      if (!present(p.v)) return hide();
      for (const [n, k, v] of [
        [cursor, "x1", x(p.t)],
        [cursor, "x2", x(p.t)],
        [dot, "cx", x(p.t)],
        [dot, "cy", y(p.v)],
      ])
        n.setAttribute(k, v);
      cursor.setAttribute("visibility", "visible");
      dot.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.textContent = `${format(p.v)} · ${viennaTime(p.t.toISOString(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
      tip.style.left = `${x(p.t)}px`;
      tip.style.top = `${y(p.v) + box.querySelector("h3").offsetHeight - 6}px`;
    });
    hit.addEventListener("pointerleave", hide);
  };
  new ResizeObserver(draw).observe(box);
  return box;
}

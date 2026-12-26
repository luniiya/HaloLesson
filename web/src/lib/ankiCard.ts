import { ankiCardDocument, type AnkiStudyCard } from "@halolesson/shared";
import href from "katex/dist/katex.min.css?url";
import { renderMath } from "./katex";

const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue("--color-" + name);
export type CardContent = Pick<AnkiStudyCard, "question" | "answer" | "css" | "ord" | "typeAnswer">;
export function applyCardTheme(doc: Document, dark: boolean) {
  for (const name of ["nightMode", "night_mode"]) doc.body.classList.toggle(name, dark);
  for (const name of ["ink", "surface", "wolf", "cardinal"]) doc.documentElement.style.setProperty("--halo-" + name, color(name));
}
export function cardHTML(card: CardContent, reveal: boolean, typed: string, dark: boolean) {
  const doc = new DOMParser().parseFromString("<!doctype html><body></body>", "text/html");
  // Parse in an inert template so media only loads inside the sandbox's CSP.
  const template = doc.createElement("template");
  template.innerHTML = reveal ? card.answer : card.question;
  const root = template.content;
  // Keep the frame on the card, including if a note contains a refresh tag.
  root.querySelectorAll("meta,base,script,iframe,object,embed").forEach((el) => el.remove());
  for (const el of root.querySelectorAll<HTMLElement>(".anki-math")) {
    const source = el.textContent || "";
    try {
      el.innerHTML = renderMath(source, el.dataset.display === "1");
      if (!el.querySelector(".katex-error")) continue;
    } catch {}
    el.textContent = source;
    el.classList.add("anki-error");
  }
  for (const el of root.querySelectorAll(".anki-type")) {
    el.replaceChildren();
    if (!reveal || !card.typeAnswer) continue;
    const { expected, ignoreAccents } = card.typeAnswer;
    const normalize = (s: string) => (ignoreAccents ? s.normalize("NFD").replace(/\p{M}/gu, "") : s.normalize());
    const answer = Array.from(typed.trim().normalize()),
      correct = Array.from(expected.trim().normalize());
    const matches = (c: string, i: number, other: string[]) => other[i] != null && normalize(c) === normalize(other[i]);
    function line(chars: string[], other: string[], bad: string) {
      chars.forEach((c, i) => {
        const span = doc.createElement("span");
        span.className = matches(c, i, other) ? "typeGood" : bad;
        span.textContent = c;
        el.append(span);
      });
    }
    line(answer, correct, "typeBad");
    if (normalize(typed.trim()) !== normalize(expected.trim())) {
      el.append(doc.createElement("br"));
      line(correct, answer, "typeMissed");
    }
  }
  for (const el of root.querySelectorAll(".anki-sound")) {
    const button = doc.createElement("button");
    button.textContent = "▶";
    button.setAttribute("aria-label", "Play audio");
    el.replaceChildren(button);
  }

  const css = `body{font-family:system-ui;color:var(--halo-ink,${color("ink")});background:var(--halo-surface,${color("surface")})}
.anki-error,.katex-error{color:var(--halo-cardinal,${color("cardinal")})!important}
.anki-sound button{color:inherit;background:transparent;border:2px solid currentColor;border-radius:50%;width:2.5em;height:2.5em;cursor:pointer}
.anki-math[data-display="1"]{display:block;max-width:100%;overflow-x:auto}
${card.css}`;
  return ankiCardDocument({
    body: template.innerHTML,
    css,
    ord: card.ord,
    dark,
    assetOrigin: location.origin,
    katexHref: new URL(href, location.href).href,
  });
}

export function occlusions(doc: Document) {
  const image = doc.querySelector<HTMLImageElement>("#image-occlusion-container img") ?? doc.querySelector("img");
  const shapes = doc.querySelectorAll<HTMLElement>("[data-shape]");
  if (!image || !shapes.length) return;
  const svg = (name: string) => doc.createElementNS("http://www.w3.org/2000/svg", name);
  const layer = svg("svg");
  layer.setAttribute("viewBox", "0 0 1 1");
  layer.setAttribute("preserveAspectRatio", "none");
  layer.style.cssText = "position:absolute;pointer-events:none;z-index:10";
  for (const el of shapes) {
    const d = el.dataset;
    const shape = svg(d.shape === "polygon" ? "polygon" : d.shape === "ellipse" ? "ellipse" : d.shape === "text" ? "text" : "rect");
    const raw = [d.left, d.top, d.width, d.height, d.rx, d.ry, ...(d.points ?? "").split(/[ ,]+/)];
    const scale = raw.some((n) => Number(n) > 1) ? 100 : 1;
    const unit = (n?: string) => Number(n || 0) / scale;
    const x = unit(d.left),
      y = unit(d.top),
      w = unit(d.width),
      h = unit(d.height);
    const attrs = {
      x,
      y,
      width: w,
      height: h,
      cx: x + w / 2,
      cy: y + h / 2,
      rx: d.shape === "ellipse" ? unit(d.rx) || w / 2 : 0,
      ry: d.shape === "ellipse" ? unit(d.ry) || h / 2 : 0,
      points: (d.points ?? "").split(/[ ,]+/).map(unit).join(" "),
    };
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, String(v));
    const highlight = el.classList.contains("cloze-highlight");
    shape.setAttribute("fill", highlight ? "transparent" : el.classList.contains("cloze-inactive") ? color("wolf") : color("cardinal"));
    shape.setAttribute("stroke", highlight ? getComputedStyle(document.documentElement).getPropertyValue("--accent") : color("ink"));
    shape.setAttribute("stroke-width", ".004");
    if (d.shape === "text") {
      shape.setAttribute("font-size", String(unit(d.fontSize) || 0.04));
      shape.textContent = d.text ?? "";
      shape.setAttribute("fill", color("ink"));
      shape.setAttribute("stroke", "none");
    }
    layer.append(shape);
  }
  doc.body.append(layer);
  return {
    image,
    fit: () => {
      const r = image.getBoundingClientRect();
      const view = doc.defaultView!;
      Object.assign(layer.style, {
        left: r.left + view.scrollX + "px",
        top: r.top + view.scrollY + "px",
        width: r.width + "px",
        height: r.height + "px",
      });
    },
  };
}

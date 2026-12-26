import { useLayoutEffect, useRef } from "react";
import type { AnkiNotetype } from "@halolesson/shared";
export default function NoteFields({
  model,
  fields,
  change,
}: {
  model: AnkiNotetype;
  fields: Record<string, string>;
  change: (fields: Record<string, string>) => void;
}) {
  const nodes = useRef(new Map<string, HTMLTextAreaElement>());
  const active = useRef("");
  useLayoutEffect(() => {
    for (const el of nodes.current.values()) {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + 5 + "px";
    }
  }, [fields, model]);
  function wrap(left: string, right: string) {
    const el = nodes.current.get(active.current) ?? nodes.current.values().next().value;
    if (!el) return;
    const { selectionStart: start, selectionEnd: end } = el;
    el.setRangeText(left + el.value.slice(start, end) + right, start, end);
    change({ ...fields, [el.name]: el.value });
    el.focus();
    el.setSelectionRange(start + left.length, end + left.length);
  }
  const num =
    1 +
    Math.max(
      0,
      ...Array.from(
        Object.values(fields)
          .join(" ")
          .matchAll(/{{c(\d+)::/g),
        (m) => Number(m[1]),
      ),
    );
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {[
          ["Bold", "<b>", "</b>"],
          ["Italic", "<i>", "</i>"],
          ["Math", "\\(", "\\)"],
          ...(model.kind === "cloze" ? [["Cloze", "{{c" + num + "::", "}}"]] : []),
        ].map(([label, l, r]) => (
          <button
            key={label}
            type="button"
            className="rounded-xl border-2 border-swan px-3 py-1 text-sm font-black hover:bg-eel active:translate-y-0.5"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => wrap(l, r)}
          >
            {label}
          </button>
        ))}
      </div>
      {model.fields.map(({ name, description }, i) => (
        <label key={name} className="form-label">
          {name}
          <textarea
            ref={(el) => {
              if (el) nodes.current.set(name, el);
              else nodes.current.delete(name);
            }}
            name={name}
            autoFocus={!i}
            rows={2}
            placeholder={description}
            className="form-input resize-none"
            value={fields[name] ?? ""}
            onFocus={() => (active.current = name)}
            onChange={(e) => change({ ...fields, [name]: e.target.value })}
          />
        </label>
      ))}
    </>
  );
}

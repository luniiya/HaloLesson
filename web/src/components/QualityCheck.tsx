import { useState } from "react";
import { Link } from "react-router";
import type { LintReport } from "@halolesson/shared";
import { api } from "$lib/api";
import Button from "./Button";

export default function QualityCheck({ path, onSelect }: {
  path: string;
  onSelect?: (skillId: string) => void;
}) {
  const [report, setReport] = useState<LintReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  async function check() {
    setChecking(true);
    setReport(null);
    setError("");
    try {
      setReport(await api<LintReport>(path));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check quality");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 text-sm font-semibold">
      <Button variant="secondary" disabled={checking} onClick={() => void check()}>{checking ? "Checking…" : "Check quality"}</Button>
      {error && <p role="alert" className="notice-error">{error}</p>}
      {report && (report.warnings.length === 0 ? (
        <p role="status">No problems found in {report.checked} {report.checked === 1 ? "exercise" : "exercises"}.</p>
      ) : (
        <>
          {(["problem", "hint"] as const).map((severity) => {
            const warnings = report.warnings.filter((warning) => warning.severity === severity);
            if (!warnings.length) return null;
            return (
              <section key={severity}>
                <h3 className={`mb-2 font-black ${severity === "problem" ? "text-cardinal" : "text-secondary"}`}>
                  {severity === "problem" ? "Problems" : "Hints"} ({warnings.length})
                </h3>
                <ul className="flex flex-col gap-2">
                  {warnings.map(({ skillId, skillTitle, message }, index) => (
                    <li key={index} className="rounded-xl bg-eel">
                      {onSelect && skillId ? (
                        <button type="button" className="w-full rounded-xl p-3 text-left hover:bg-swan" onClick={() => onSelect(skillId)}>
                          <span className="block font-extrabold text-secondary">{skillTitle ?? "Open skill"}</span>
                          {message}
                        </button>
                      ) : (
                        <p className="p-3">{onSelect && <strong className="block">Whole subject</strong>}{message}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <p className="text-xs leading-5 text-wolf">Open <Link to="/agent" className="font-extrabold text-secondary">Connect agent</Link> to ask an agent to fix these exercises.</p>
        </>
      ))}
    </div>
  );
}

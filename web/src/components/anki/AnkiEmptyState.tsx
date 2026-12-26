import { Link } from "react-router";
import { IconCards, IconRefresh } from "@tabler/icons-react";
import type { AnkiStatus } from "@halolesson/shared";
import { blocked, isWorking, syncAnki } from "$lib/anki";
import Button from "../Button";
import { SyncWarning } from "./SyncStatus";
export default function AnkiEmptyState({ status: s }: { status: AnkiStatus }) {
  const working = isWorking(s);
  return (
    <section className="settings-card flex flex-col items-center gap-4 py-12 text-center font-bold text-wolf">
      {working ? <IconRefresh className="animate-spin text-secondary" size={40} /> : <IconCards size={40} className="text-secondary" />}
      {!s.linked ? (
        <>
          <h2 className="text-xl font-black text-ink">Link your Anki account</h2>
          <p>Sign in with AnkiWeb or your own sync server to study your decks here.</p>
          <Link className="button button-primary" to="/settings/anki">
            Open Anki settings
          </Link>
        </>
      ) : blocked(s) ? (
        <SyncWarning status={s} />
      ) : s.ready ? (
        <p>No decks yet. Create a deck to get started.</p>
      ) : working ? (
        <p>Downloading your Anki collection…</p>
      ) : (
        <>
          <p role="alert">{s.error || "Collection unavailable"}</p>
          <Button onClick={() => syncAnki(true)}>Try again</Button>
        </>
      )}
    </section>
  );
}

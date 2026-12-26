import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { IconCards, IconRefresh } from "@tabler/icons-react";
import { ANKIWEB_SYNC_URL, DEFAULT_ANKI_REVIEW_KEYS, UNBINDABLE_REVIEW_KEYS, type AnkiStatus } from "@halolesson/shared";
import { api } from "$lib/api";
import { syncAnki, pendingText, hasPending, formatBytes, keyLabel, refreshAnki, resetReviewKeys, REVIEW_ACTIONS, saveReviewKey, setAnkiStatus, useAnkiStatus, useReviewKeys, type ReviewAction } from "$lib/anki";
import { formatRelative } from "$lib/server";
import Button from "../../components/Button";
import ConfirmDialog from "../../components/ConfirmDialog";

const STATUS_TEXT: Record<string, string> = {
  idle: "Up to date",
  downloading: "Downloading your collection…",
  syncing: "Syncing…",
  error: "Last sync failed",
  needs_download: "Needs a fresh download",
  conflict: "Needs a fresh download",
};

function LinkForm() {
  const [server, setServer] = useState<"ankiweb" | "custom">("ankiweb");
  const [endpoint, setEndpoint] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const status = await api<AnkiStatus>("/api/anki/link", {
        method: "POST",
        body: JSON.stringify({ endpoint: server === "ankiweb" ? ANKIWEB_SYNC_URL : endpoint, username, password }),
      });
      setPassword("");
      setAnkiStatus(status);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not link your Anki account");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="settings-card flex flex-col gap-4" onSubmit={submit}>
      <div>
        <h2 className="settings-card-title">Link your Anki account</h2>
        <p className="settings-card-hint">
          Study your Anki decks here on any device; reviews go back to Anki when you sync, and your Anki reviews join your statistics.
          Your password is only used once to sign in and is never stored.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-extrabold text-wolf">Sync server</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 px-4 py-3 font-extrabold ${server === "ankiweb" ? "border-secondary bg-secondary-pale text-secondary" : "border-swan text-wolf"}`}>
            <input type="radio" name="server" className="accent-(--color-secondary)" checked={server === "ankiweb"} onChange={() => setServer("ankiweb")} />
            AnkiWeb
          </label>
          <label className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 px-4 py-3 font-extrabold ${server === "custom" ? "border-secondary bg-secondary-pale text-secondary" : "border-swan text-wolf"}`}>
            <input type="radio" name="server" className="accent-(--color-secondary)" checked={server === "custom"} onChange={() => setServer("custom")} />
            Self-hosted server
          </label>
        </div>
      </fieldset>
      {server === "custom" && (
        <label className="form-label">Server address
          <input className="form-input" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://anki.example.com/" inputMode="url" autoComplete="url" required />
          <span className="text-xs font-semibold text-hare">The same address you set under Syncing in Anki's preferences.</span>
        </label>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="form-label">{server === "ankiweb" ? "AnkiWeb email" : "Username"}
          <input className="form-input" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
        </label>
        <label className="form-label">Password
          <input type="password" className="form-input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
        </label>
      </div>
      {error && <p role="alert" className="notice-error">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" disabled={busy}>{busy ? "Signing in…" : "Link account"}</Button>
      </div>
    </form>
  );
}

function LinkedCard({ status }: { status: AnkiStatus }) {
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"unlink" | "download" | "recover" | null>(null);
  const working = status.busy || status.status === "downloading" || status.status === "syncing";
  const needsDownload = status.status === "conflict" || status.status === "needs_download" || !status.ready;

  async function run(path: string, body: Record<string, unknown> = {}) {
    setError("");
    try {
      setAnkiStatus(await api<AnkiStatus>(path, { method: "POST", body: JSON.stringify(body) }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong");
      void refreshAnki();
    }
  }

  return (
    <section className="settings-card flex flex-col gap-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-secondary-pale text-secondary" aria-hidden="true"><IconCards size={26} /></span>
          <div className="min-w-0">
            <h2 className="settings-card-title truncate">{status.username}</h2>
            <p className="text-sm font-semibold text-wolf">{status.ankiWeb ? "AnkiWeb" : status.endpoint}</p>
          </div>
        </div>
        <Button variant="secondary" className="shrink-0 gap-2" disabled={working || needsDownload} onClick={() => void syncAnki()}>
          <IconRefresh size={19} className={working ? "animate-spin" : ""} aria-hidden="true" />{working ? "Syncing" : "Sync now"}
        </Button>
      </div>

      <dl className="grid gap-3 rounded-xl bg-eel p-4 text-sm sm:grid-cols-3">
        <div><dt className="font-bold text-wolf">Status</dt><dd className="font-extrabold">{STATUS_TEXT[status.status ?? "idle"] ?? status.status}</dd></div>
        <div><dt className="font-bold text-wolf">Last synced</dt><dd className="font-extrabold">{status.syncedAt ? formatRelative(status.syncedAt).replace("Active now", "Just now") : "Not yet"}</dd></div>
        <div>
          <dt className="font-bold text-wolf">Waiting to send</dt>
          <dd className="font-extrabold">{pendingText(status)}{status.collectionBytes > 0 && <span className="font-semibold text-wolf"> · {formatBytes(status.collectionBytes)}</span>}</dd>
        </div>
      </dl>

      {status.error && <p role="alert" className="notice-error">{status.error}</p>}
      {error && <p role="alert" className="notice-error">{error}</p>}
      {status.ready && !needsDownload && <Link to="/flashcards" className="button button-primary self-start">Study flashcards</Link>}

      <div className="flex flex-wrap justify-end gap-2 border-t-2 border-swan pt-4">
        {status.status === "conflict" ? (
          <Button disabled={working} onClick={() => setConfirm("recover")}>Recover new notes</Button>
        ) : (
          <Button variant="ghost" disabled={working} onClick={() => (hasPending(status) ? setConfirm("download") : void run("/api/anki/download"))}>Download again</Button>
        )}
        <Button variant="ghost" className="text-cardinal" disabled={working} onClick={() => setConfirm("unlink")}>Unlink</Button>
      </div>

      {confirm === "unlink" && (
        <ConfirmDialog
          title="Unlink Anki?"
          confirmLabel="Unlink"
          danger
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            setAnkiStatus(await api<AnkiStatus>(`/api/anki${hasPending(status) ? "?discardPending=1" : ""}`, { method: "DELETE" }));
          }}
        >
          {hasPending(status)
            ? `${pendingText(status)} waiting to sync will be lost. Sync first to keep them. `
            : ""}
          haloLesson forgets your sign-in and the downloaded collection. Nothing changes in Anki.
        </ConfirmDialog>
      )}
      {confirm === "recover" && status.status === "conflict" && (
        <ConfirmDialog
          title="Recover new notes and download again?"
          confirmLabel="Recover and download"
          danger
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            setAnkiStatus(await api<AnkiStatus>("/api/anki/download", { method: "POST", body: "{}" }));
          }}
        >
          Downloading Anki’s copy preserves newly created notes. Pending reviews and unsynced edits to existing notes will be lost.
        </ConfirmDialog>
      )}
      {confirm === "download" && status.status !== "conflict" && (
        <ConfirmDialog
          title="Discard unsynced work and download again?"
          confirmLabel="Discard and download"
          danger
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            setAnkiStatus(await api<AnkiStatus>("/api/anki/download", { method: "POST", body: JSON.stringify({ discardPending: true }) }));
          }}
        >
          Downloading replaces this collection with Anki's copy. You will lose {pendingText(status)} waiting to sync.
        </ConfirmDialog>
      )}
    </section>
  );
}

// Click a key, then press the new one (Escape cancels). Saved on the account.
function ReviewKeysCard() {
  const keys = useReviewKeys();
  const [listening, setListening] = useState<ReviewAction | null>(null);
  const changed = REVIEW_ACTIONS.some(({ action }) => keys[action] !== DEFAULT_ANKI_REVIEW_KEYS[action]);

  useEffect(() => {
    if (window.location.hash === "#keys") document.getElementById("keys")?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    if (!listening) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" && UNBINDABLE_REVIEW_KEYS.includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key !== "Escape") void saveReviewKey(listening, event.key);
      setListening(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [listening]);

  return (
    <section id="keys" className="settings-card flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="settings-card-title">Review keys</h2>
          <p className="settings-card-hint">Keyboard shortcuts while studying flashcards, saved on your account so every device uses them. Once the answer shows, the show-answer key also answers Good, as in Anki.</p>
        </div>
        {changed && <Button variant="ghost" className="shrink-0" onClick={() => void resetReviewKeys()}>Reset</Button>}
      </div>
      <ul className="grid gap-2 sm:grid-cols-5">
        {REVIEW_ACTIONS.map(({ action, label }) => (
          <li key={action}>
            <button
              type="button"
              onClick={() => setListening(listening === action ? null : action)}
              aria-label={`${label}: ${keyLabel(keys[action])}. Change key`}
              className={`flex w-full items-center justify-between gap-2 rounded-xl border-2 px-3.5 py-2.5 text-left transition-colors sm:flex-col sm:items-start ${listening === action ? "border-secondary bg-secondary-pale" : "border-swan hover:bg-eel"}`}
            >
              <span className="text-sm font-extrabold text-wolf">{label}</span>
              <kbd className={`min-w-10 rounded-lg border-2 border-b-4 px-2 py-0.5 text-center text-sm font-black ${listening === action ? "border-secondary text-secondary" : "border-swan text-ink"}`}>
                {listening === action ? "Press a key" : keyLabel(keys[action])}
              </kbd>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function AnkiSettings() {
  const status = useAnkiStatus();
  if (!status) return <div className="settings-card h-48 animate-pulse bg-eel" aria-label="Loading Anki" />;
  return (
    <>
      {status.linked ? <LinkedCard status={status} /> : <LinkForm />}
      {status.linked && <ReviewKeysCard />}
      <section className="settings-card">
        <h2 className="settings-card-title">How it works</h2>
        <ul className="settings-card-hint list-disc space-y-1 pl-5">
          <li>Your collection is downloaded here; Anki's schedule (FSRS or SM-2, per deck preset) decides what's due.</li>
          <li>Flashcards syncs automatically when opened, when you return, and shortly after reviews and edits. Undo is available until sync starts.</li>
          <li>Images and audio use synced media. Card scripts are disabled. Study filtered decks in Anki.</li>
          <li>Collapsed decks stay on this device. Dollar-delimited math renders here only. Use \(…\) for Anki compatibility.</li>
        </ul>
      </section>
    </>
  );
}

import { Link } from "react-router";
import { IconRefresh, IconClock, IconCloudCheck, IconCloudOff } from "@tabler/icons-react";
import type { AnkiStatus } from "@halolesson/shared";
import { blocked, isWorking, hasPending, pendingText, syncAnki } from "$lib/anki";
import { formatRelative } from "$lib/server";
import Button from "../Button";

export function SyncWarning({ status: s }: { status: AnkiStatus }) {
  return blocked(s) ? (
    <p role="alert" className="notice-error">
      {s.error || "Your Anki collection needs attention."}{" "}
      <Link to="/settings/anki" className="underline">
        Open Anki settings
      </Link>
    </p>
  ) : null;
}
export default function SyncStatus({ status: s, compact = false }: { status: AnkiStatus; compact?: boolean }) {
  const busy = isWorking(s),
    failed = s.status === "error",
    pending = hasPending(s),
    Icon = busy ? IconRefresh : failed || blocked(s) ? IconCloudOff : pending ? IconClock : IconCloudCheck;
  const label = busy ? "Syncing…" : failed ? "Sync failed" : blocked(s) ? "Sync paused" : "";
  const waiting = pending ? pendingText(s) + " waiting to sync" : "";
  return (
    <div
      className={
        "flex items-center gap-2 font-bold text-wolf " +
        (compact ? "justify-end text-xs" : "justify-between rounded-2xl bg-eel px-4 py-2 text-sm")
      }
    >
      <span role="status" title={s.error || undefined} className="flex flex-wrap items-center gap-x-2">
        <Icon size={17} className={busy ? "animate-spin" : ""} />
        {label || waiting || (s.syncedAt ? "Synced" : "Ready")}
        {!compact && !label && !pending && s.syncedAt && " " + formatRelative(s.syncedAt).replace("Active now", "just now").toLowerCase()}
        {label && !busy && waiting && <span>· {waiting}</span>}
      </span>
      {(!compact || failed) && (
        <Button
          variant={compact ? "ghost" : "secondary"}
          className="min-h-8 shrink-0 px-3 py-1 text-xs"
          disabled={busy || blocked(s)}
          onClick={() => syncAnki()}
        >
          {failed ? "Retry" : "Sync"}
        </Button>
      )}
    </div>
  );
}

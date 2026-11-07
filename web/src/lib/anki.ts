import { useEffect, useSyncExternalStore } from "react";
import { bindAnkiReviewKey, DEFAULT_ANKI_REVIEW_KEYS, normaliseReviewKey, type AnkiReviewAction, type AnkiReviewKeys, type AnkiStatus } from "@halolesson/shared";
import { api } from "./api";

// One shared copy of the Anki link status, so the sidebar, Settings and the
// Flashcards page agree. While a sync or download runs it is polled.
let status: AnkiStatus | null = null;
let loading: Promise<AnkiStatus | null> | null = null;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: AnkiStatus | null) {
  status = next;
  listeners.forEach((listener) => listener());
  clearTimeout(pollTimer);
  if (next?.busy || next?.status === "downloading" || next?.status === "syncing") {
    pollTimer = setTimeout(() => void refreshAnki(), 1500);
  }
}

export function refreshAnki(): Promise<AnkiStatus | null> {
  loading ??= api<AnkiStatus>("/api/anki")
    .then((next) => {
      set(next);
      return next;
    })
    .catch(() => status)
    .finally(() => {
      loading = null;
    });
  return loading;
}

// For responses that already carry the new status.
export function setAnkiStatus(next: AnkiStatus) {
  set(next);
}

export function useAnkiStatus(): AnkiStatus | null {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
  );
  useEffect(() => {
    if (!status) void refreshAnki();
  }, []);
  return value;
}

// Forget the cached status (on logout) so another account never sees it.
export function resetAnki() {
  clearTimeout(pollTimer);
  status = null;
  listeners.forEach((listener) => listener());
}

export const tzOffset = () => new Date().getTimezoneOffset();

export function formatInterval(seconds: number): string {
  if (seconds < 60) return "<1m";
  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)}h`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.round((days / 30) * 10) / 10}mo`;
  return `${Math.round((days / 365) * 10) / 10}y`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

// ---------- review keys (saved on the account, so every device uses them) ----------

export type ReviewAction = AnkiReviewAction;
export const REVIEW_ACTIONS: Array<{ action: ReviewAction; label: string }> = [
  { action: "show", label: "Show answer" },
  { action: "again", label: "Again" },
  { action: "hard", label: "Hard" },
  { action: "good", label: "Good" },
  { action: "easy", label: "Easy" },
];

// They ride along with the Anki status, so there is one copy to keep fresh.
export function useReviewKeys(): AnkiReviewKeys {
  return useAnkiStatus()?.reviewKeys ?? DEFAULT_ANKI_REVIEW_KEYS;
}

// Shown at once, then the server's answer replaces it (or undoes it on failure).
export async function saveReviewKey(action: ReviewAction, pressed: string) {
  if (status) set({ ...status, reviewKeys: bindAnkiReviewKey(status.reviewKeys, action, pressed) });
  await sendKeys({ action, key: normaliseReviewKey(pressed) });
}

export async function resetReviewKeys() {
  if (status) set({ ...status, reviewKeys: { ...DEFAULT_ANKI_REVIEW_KEYS } });
  await sendKeys({ reset: true });
}

async function sendKeys(body: Record<string, unknown>) {
  try {
    set(await api<AnkiStatus>("/api/anki/keys", { method: "PUT", body: JSON.stringify(body) }));
  } catch {
    await refreshAnki();
  }
}

export function keyLabel(key: string): string {
  if (key === " ") return "Space";
  if (key.startsWith("Arrow")) return { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" }[key] ?? key;
  return key.length === 1 ? key.toUpperCase() : key;
}

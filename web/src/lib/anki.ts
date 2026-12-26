import { useEffect, useSyncExternalStore } from "react";
import {
  bindAnkiReviewKey,
  DEFAULT_ANKI_REVIEW_KEYS,
  normaliseReviewKey,
  type AnkiDeck,
  type AnkiReviewAction,
  type AnkiReviewKeys,
  type AnkiStatus,
} from "@halolesson/shared";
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
    if (!inFlight) pollTimer = setTimeout(() => void refreshAnki(), 1500);
  } else if (trailing && !inFlight && !timer) {
    scheduleSync();
  }
}

export function refreshAnki(): Promise<AnkiStatus | null> {
  const generation = session;
  loading ??= api<AnkiStatus>("/api/anki")
    .then((next) => {
      if (generation === session && !inFlight) set(next);
      return next;
    })
    .catch(() => {
      if (generation === session && status && isWorking(status) && !inFlight) set(status);
      return status;
    })
    .finally(() => {
      if (generation === session) loading = null;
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
  session++;
  loading = null;
  inFlight = null;
  lastAttempt = 0;
  clearTimeout(timer);
  timer = undefined;
  trailing = false;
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

export const isWorking = (s: AnkiStatus) => s.busy || s.status === "syncing" || s.status === "downloading";
export const blocked = (s: AnkiStatus) => s.status === "conflict" || s.status === "needs_download";
export const hasPending = (s: AnkiStatus) => s.pendingReviews > 0 || s.pendingChanges > 0;
export function pendingText(s: AnkiStatus) {
  const count = (n: number, name: string) => (n ? n + " " + name + (n === 1 ? "" : "s") : "");
  return [count(s.pendingChanges, "change"), count(s.pendingReviews, "review")].filter(Boolean).join(" and ") || "No pending changes";
}
export const getDecks = () => api<AnkiDeck[]>("/api/anki/decks?tzOffset=" + tzOffset());

// A sync belongs to the account, not to the deck route. Keep the debounce alive
// across navigation, but invalidate timers and late responses on logout.
let session = 0,
  lastAttempt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;
let trailing = false;
export function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void syncAnki();
  }, 1500);
}
export function syncAnki(download = false): Promise<void> {
  if (!status?.linked || blocked(status) || (!status.ready && !download)) return Promise.resolve();
  if (inFlight || isWorking(status)) {
    trailing = true;
    return inFlight ?? Promise.resolve();
  }
  clearTimeout(timer);
  timer = undefined;
  trailing = false;
  lastAttempt = Date.now();
  const generation = session;
  const previous = status;
  inFlight = api<AnkiStatus>(download ? "/api/anki/download" : "/api/anki/sync", { method: "POST", body: JSON.stringify({ wait: true }) })
    .then((next) => {
      if (session === generation) set(next);
    })
    .catch((err) => {
      if (session === generation && status) set({ ...status, busy: false, status: "error", error: String(err) });
    })
    .finally(() => {
      if (session !== generation) return;
      inFlight = null;
      if (status && isWorking(status)) set(status);
      else if (trailing && !timer) scheduleSync();
    });
  set({ ...previous, busy: true, status: download ? "downloading" : "syncing", error: null });
  return inFlight;
}
export function useAutoSync(s: AnkiStatus | null) {
  const ready = !!s?.linked && s.ready && !blocked(s);
  useEffect(() => {
    if (!ready) return;
    function resume(event?: Event) {
      if (
        document.visibilityState === "hidden" ||
        timer ||
        inFlight ||
        !status ||
        isWorking(status) ||
        (event && Date.now() - lastAttempt < 60000)
      )
        return;
      void syncAnki();
    }
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
    };
  }, [ready]);
}

// Only retry explicit busy rejections. An ambiguous network failure may have
// already saved the review, so it must never trigger a blind second write.
export async function postAnki<T>(path: string, data: object = {}, method = "POST"): Promise<T> {
  const generation = session;
  const syncAtStart = inFlight;
  const mutating = path !== "notes/info" && !("dryRun" in data && data.dryRun);
  // Preserve the quiet period if a new answer or undo starts just before the timer.
  if (mutating && timer) scheduleSync();
  const send = () => api<T>("/api/anki/" + path, { method, body: JSON.stringify(data) });
  let result: T;
  try {
    result = await send();
  } catch (error) {
    if (!(error instanceof Error) || !/^Anki is syncing/i.test(error.message)) throw error;
    await (inFlight ?? syncAtStart ?? refreshAnki());
    if (generation !== session || !status?.linked || blocked(status)) throw error;
    result = await send();
  }
  const batch = (result ?? {}) as { created?: number; updated?: number; results?: unknown[] };
  const changed = !batch.results || batch.created || batch.updated;
  if (changed && generation === session && mutating) {
    scheduleSync();
    void refreshAnki();
  }
  return result;
}

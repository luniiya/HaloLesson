import { useEffect, useSyncExternalStore } from "react";
import type { AnkiStatus } from "@halolesson/shared";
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

// ---------- review keys (per device, like the theme: keyboards differ) ----------

export type ReviewAction = "show" | "again" | "hard" | "good" | "easy";
export const REVIEW_ACTIONS: Array<{ action: ReviewAction; label: string }> = [
  { action: "show", label: "Show answer" },
  { action: "again", label: "Again" },
  { action: "hard", label: "Hard" },
  { action: "good", label: "Good" },
  { action: "easy", label: "Easy" },
];
export type ReviewKeys = Record<ReviewAction, string>;
// Anki's own defaults.
export const DEFAULT_REVIEW_KEYS: ReviewKeys = { show: " ", again: "1", hard: "2", good: "3", easy: "4" };
const KEYS_KEY = "halolesson:anki-keys";
const keyListeners = new Set<() => void>();

function storedKeys(): ReviewKeys {
  try {
    const raw = JSON.parse(localStorage.getItem(KEYS_KEY) ?? "null") as Partial<ReviewKeys> | null;
    if (raw && typeof raw === "object") {
      const keys = { ...DEFAULT_REVIEW_KEYS };
      for (const { action } of REVIEW_ACTIONS) if (typeof raw[action] === "string" && raw[action]) keys[action] = raw[action];
      return keys;
    }
  } catch {}
  return DEFAULT_REVIEW_KEYS;
}

let reviewKeys = storedKeys();

// Gives the action this key; an action that had the key swaps to the old one.
export function bindReviewKey(action: ReviewAction, pressed: string) {
  const key = normaliseKey(pressed);
  const next = { ...reviewKeys };
  const holder = REVIEW_ACTIONS.find((entry) => next[entry.action] === key)?.action;
  if (holder && holder !== action) next[holder] = next[action];
  next[action] = key;
  saveKeys(next);
}

export function resetReviewKeys() {
  saveKeys(DEFAULT_REVIEW_KEYS);
}

function saveKeys(next: ReviewKeys) {
  reviewKeys = next;
  try {
    localStorage.setItem(KEYS_KEY, JSON.stringify(next));
  } catch {}
  keyListeners.forEach((listener) => listener());
}

export function useReviewKeys(): ReviewKeys {
  return useSyncExternalStore(
    (listener) => {
      keyListeners.add(listener);
      return () => keyListeners.delete(listener);
    },
    () => reviewKeys,
  );
}

// Letters match with or without Shift.
export const normaliseKey = (key: string) => (key.length === 1 ? key.toLowerCase() : key);

export function keyLabel(key: string): string {
  if (key === " ") return "Space";
  if (key.startsWith("Arrow")) return { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" }[key] ?? key;
  return key.length === 1 ? key.toUpperCase() : key;
}

/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { CallLogEntry } from "./index";
import { localStorage } from "@utils/localStorage";

const entries: CallLogEntry[] = [];
const subscriptions = new Set<() => void>();

export type TimeFormat = "human" | "24h" | "compact";

let timeFormat: TimeFormat = "human";

const STORAGE_KEY = "callLogger_entries";

function saveEntries(): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
        console.log("[CallLogger] Saved", entries.length, "entries to localStorage");
    } catch (e) {
        console.error("[CallLogger] Failed to save entries:", e);
    }
}

export function loadFromStorage(): void {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        console.log("[CallLogger] loadFromStorage: raw =", raw ? `${raw.length} chars` : "null/empty");
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            console.error("[CallLogger] Parsed storage is not an array:", parsed);
            return;
        }
        entries.length = 0;
        for (const entry of parsed) {
            if (entry && typeof entry.timestamp === "number") {
                entries.push({ ...entry, time: formatTimestamp(new Date(entry.timestamp)) });
            } else {
                entries.push(entry);
            }
        }
        while (entries.length > 100) entries.pop();
        console.log("[CallLogger] Loaded", entries.length, "entries from localStorage");
        subscriptions.forEach(fn => fn());
    } catch (e) {
        console.error("[CallLogger] Failed to load entries:", e);
    }
}

export function setTimeFormat(format: string): void {
    if (format === "24h" || format === "compact" || format === "human") {
        timeFormat = format;
    }
}

export function formatTimestamp(date: Date): string {
    switch (timeFormat) {
        case "24h":
            return date.toLocaleTimeString(undefined, {
                hour12: false,
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
            });
        case "compact":
            return date.toLocaleTimeString(undefined, {
                hour12: false,
                hour: "2-digit",
                minute: "2-digit",
            });
        default:
            return date.toLocaleTimeString(undefined, {
                hour12: true,
                hour: "numeric",
                minute: "2-digit",
                second: "2-digit",
            });
    }
}

export function addEntry(entry: Omit<CallLogEntry, "time" | "timestamp">): void {
    const date = new Date();
    const time = formatTimestamp(date);
    entries.unshift({ ...entry, time, timestamp: date.getTime() });
    while (entries.length > 100) entries.pop();
    saveEntries();
    subscriptions.forEach(fn => fn());
}

export function getEntries(): CallLogEntry[] {
    return [...entries];
}

export function clearLogs(): void {
    entries.length = 0;
    try {
        localStorage.removeItem(STORAGE_KEY);
        console.log("[CallLogger] Cleared entries from localStorage");
    } catch (e) {
        console.error("[CallLogger] Failed to clear entries:", e);
    }
    subscriptions.forEach(fn => fn());
}

export function subscribe(listener: () => void): () => void {
    subscriptions.add(listener);
    return () => {
        subscriptions.delete(listener);
    };
}

export function setMaxEntries(max: number): void {
    while (entries.length > max) entries.pop();
    saveEntries();
}

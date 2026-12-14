/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { Logger } from "@utils/Logger";
import { ChannelStore, SelectedChannelStore, UserStore, VoiceStateStore, FriendRowStore } from "@webpack/common";
import { ChannelType } from "@vencord/discord-types/enums";
import type { User } from "@vencord/discord-types";

import { addEntry, clearLogs, formatTimestamp, loadFromStorage, setMaxEntries, subscribe, setTimeFormat } from "./logs";
import { openCallLog } from "./components/CallLogModal";
import { LogsButton, LogIcon } from "./components/LogsButton";

const log = new Logger("CallLogger");

// Only private voice channels — DMs and group DMs (GCs), no servers
const VOICE_CHANNEL_TYPES = new Set([ChannelType.DM, ChannelType.GROUP_DM]);

const settings = definePluginSettings({
    timeFormat: {
        type: OptionType.SELECT,
        description: "Format for log timestamps.",
        options: [
            { label: "Human readable (2:32:10 PM)", value: "human", default: true },
            { label: "24-hour clock (14:32:10)", value: "24h" },
            { label: "Compact (14:32)", value: "compact" },
        ],
        onChange: (v: string) => setTimeFormat(v),
    },
    logJoinLeave: {
        type: OptionType.BOOLEAN,
        description: "Log when users join, leave, or move between voice channels.",
        default: true,
    },
    logMuteDeafen: {
        type: OptionType.BOOLEAN,
        description: "Log when users are server muted/deafened or unmuted/undeafened.",
        default: true,
    },
    logSelfMuteDeafen: {
        type: OptionType.BOOLEAN,
        description: "Log when you or others mute or deafen themselves (self mute/deafen).",
        default: true,
    },
    logVideo: {
        type: OptionType.BOOLEAN,
        description: "Log when users turn their camera on or off.",
        default: true,
    },
    logStream: {
        type: OptionType.BOOLEAN,
        description: "Log when users start or stop sharing their screen.",
        default: true,
    },
    onlyMyVoiceChannel: {
        type: OptionType.BOOLEAN,
        description: "Only log events in the voice channel you are currently in.",
        default: true,
    },
    maxEntries: {
        type: OptionType.NUMBER,
        description: "Maximum number of log entries to keep in memory.",
        default: 100,
    },
    logTts: {
        type: OptionType.BOOLEAN,
        description: "Speak call events out loud using text-to-speech.",
        default: false,
    },
    ttsUseDisplayName: {
        type: OptionType.BOOLEAN,
        description: "Use display names instead of usernames for text-to-speech.",
        default: false,
    },
    ttsVolume: {
        type: OptionType.SLIDER,
        description: "Volume for text-to-speech (0 = mute, 100 = full).",
        markers: [0, 25, 50, 75, 100],
        default: 50,
        stickToMarkers: false,
    },
});

export interface CallLogEntry {
    time: string;
    /** Raw ms timestamp the entry occurred at, for date grouping */
    timestamp?: number;
    type:
        | "join"
        | "leave"
        | "move"
        | "server_mute"
        | "server_unmute"
        | "server_deafen"
        | "server_undeafen"
        | "self_mute"
        | "self_unmute"
        | "self_deafen"
        | "self_undeafen"
        | "self_video_on"
        | "self_video_off"
        | "self_stream_start"
        | "self_stream_stop";
    userId: string;
    username: string;
    channelId?: string;
    channelName?: string;
    oldChannelId?: string;
    newChannelId?: string;
    /** How long they were muted/deafened before this event (formatted, e.g. "5m 32s") */
    duration?: string;
}

interface TrackedState {
    mute: boolean;
    deaf: boolean;
    selfMute: boolean;
    selfDeaf: boolean;
    selfVideo: boolean;
    selfStream?: boolean;
    channelId?: string;
    /** Timestamp (ms) when each state was observed to turn on, for duration tracking */
    serverMutedSince?: number;
    serverDeafenedSince?: number;
    selfMutedSince?: number;
    selfDeafenedSince?: number;
    /** Timestamp (ms) of when the user left the call, to show how long they were out when they rejoin */
    offlineSince?: number;
}

interface RawVoiceState {
    userId: string;
    channelId: string | null;
    oldChannelId?: string | null;
    mute: boolean;
    deaf: boolean;
    selfMute: boolean;
    selfDeaf: boolean;
    selfVideo: boolean;
    selfStream?: boolean;
    user?: { username?: string };
    [key: string]: unknown;
}

const previousStates = new Map<string, TrackedState>();

/** Formats a duration in a short human readable way, e.g. "1d 2h 3m 4s" */
function formatDuration(ms: number): string {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts: string[] = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    parts.push(`${seconds}s`);
    return parts.join(" ");
}

function getUserName(userId: string): string {
    try {
        const user: User | undefined = UserStore.getUsers()[userId];
        return user?.username ?? userId;
    } catch {
        return userId;
    }
}

function getChannelName(channelId: string | null | undefined): string | undefined {
    if (!channelId) return undefined;
    try {
        const channel = ChannelStore.getBasicChannel(channelId);
        return channel?.name;
    } catch {
        return undefined;
    }
}

function isLoggedChannel(channelId?: string | null): boolean {
    if (!channelId) return false;
    const channel = ChannelStore.getBasicChannel(channelId);
    return !!channel && VOICE_CHANNEL_TYPES.has(channel.type);
}

/** Converts a short duration like "5m 32s" into speech-friendly text like "5 minutes and 32 seconds" */
function durationToSpeech(formatted: string): string {
    const parts: string[] = [];
    for (const token of formatted.split(/\s+/)) {
        const m = /^(\d+)(d|h|m|s)$/.exec(token);
        if (!m) continue;
        const n = Number(m[1]);
        const unit = m[2] === "d" ? "day" : m[2] === "h" ? "hour" : m[2] === "m" ? "minute" : "second";
        parts.push(`${n} ${unit}${n === 1 ? "" : "s"}`);
    }
    if (parts.length === 0) return formatted;
    if (parts.length === 1) return parts[0];
    return parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}

/** Builds a natural spoken sentence for a log entry */
function speakableMessage(entry: Omit<CallLogEntry, "time">): string {
    const who = entry.username;
    const dur = entry.duration ? durationToSpeech(entry.duration) : "";

    switch (entry.type) {
        case "join":
            return dur ? `${who} joined the call after being away for ${dur}` : `${who} joined the call`;
        case "leave":
            return `${who} left the call`;
        case "move":
            return `${who} moved to another channel`;
        case "server_mute":
            return `${who} was muted by the server`;
        case "server_unmute":
            return dur ? `${who} was unmuted by the server after ${dur}` : `${who} was unmuted by the server`;
        case "server_deafen":
            return `${who} was deafened by the server`;
        case "server_undeafen":
            return dur ? `${who} was undeafened by the server after ${dur}` : `${who} was undeafened by the server`;
        case "self_mute":
            return `${who} muted themselves`;
        case "self_unmute":
            return dur ? `${who} unmuted themselves after ${dur}` : `${who} unmuted themselves`;
        case "self_deafen":
            return `${who} deafened themselves`;
        case "self_undeafen":
            return dur ? `${who} undeafened themselves after ${dur}` : `${who} undeafened themselves`;
        case "self_video_on":
            return `${who} turned on their camera`;
        case "self_video_off":
            return `${who} turned off their camera`;
        case "self_stream_start":
            return `${who} started sharing their screen`;
        case "self_stream_stop":
            return `${who} stopped sharing their screen`;
        default:
            return `${who} did something in the call`;
    }
}

function pickTtsVoice(): SpeechSynthesisVoice | null {
    const voices = speechSynthesis.getVoices();
    if (!voices.length) return null;

    // Prefer natural/enhanced English voices, then any en-US, then any English, then default
    const preferred = [
        (v: SpeechSynthesisVoice) => /natural|online/i.test(v.name) && /^en(-|_|$)/i.test(v.lang),
        (v: SpeechSynthesisVoice) => /google us english/i.test(v.name),
        (v: SpeechSynthesisVoice) => /microsoft.*(aria|guy|jenny|zira|david)/i.test(v.name) && /^en(-|_|$)/i.test(v.lang),
        (v: SpeechSynthesisVoice) => /^en-US$/i.test(v.lang),
        (v: SpeechSynthesisVoice) => /^en(-|_|$)/i.test(v.lang),
    ];

    for (const pick of preferred) {
        const match = voices.find(pick);
        if (match) return match;
    }
    return null;
}

function speakLogEntry(entry: Omit<CallLogEntry, "time">): void {
    if (typeof speechSynthesis === "undefined") return;
    const name = settings.store.ttsUseDisplayName ? getSpeakableName(entry.userId, entry.username) : entry.username;
    const utterance = new SpeechSynthesisUtterance(speakableMessage({ ...entry, username: name }));
    const voice = pickTtsVoice();
    if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
    } else {
        utterance.lang = "en-US";
    }
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = (settings.store.ttsVolume ?? 50) / 100;
    speechSynthesis.speak(utterance);
}

/** Resolves a speakable name: friend nickname > display name > username */
function getSpeakableName(userId: string, fallback: string): string {
    try {
        // Friend nickname (remark name set by you) takes priority
        const friendRow = FriendRowStore?.getRow?.(userId);
        if (friendRow?.name) return friendRow.name;

        // Then Discord display name (global name)
        const user: User | undefined = UserStore.getUsers()[userId];
        if (user?.globalName) return user.globalName;

        return user?.username ?? fallback;
    } catch {
        return fallback;
    }
}

function addLogEntry(entry: Omit<CallLogEntry, "time">): void {
    addEntry(entry);

    const who = `[${entry.userId}] ${entry.username}`;
    const where = entry.channelName ? `in #${entry.channelName}` : "";
    const fromTo = entry.oldChannelId && entry.newChannelId && entry.oldChannelId !== entry.newChannelId ? ` from #${getChannelName(entry.oldChannelId) ?? entry.oldChannelId}` : "";

    let message: string;
    switch (entry.type) {
        case "join":
            message = `JOIN — ${who} joined ${where}`;
            if (entry.duration) message += ` (was out for ${entry.duration})`;
            break;
        case "leave":
            message = `LEAVE — ${who} left ${where}`;
            break;
        case "move":
            message = `MOVE — ${who} moved${fromTo} to #${entry.channelName ?? entry.channelId}`;
            break;
        case "server_mute":
            message = `SERVER MUTE — ${who} was muted ${where}`;
            break;
        case "server_unmute":
            message = `SERVER UNMUTE — ${who} was unmuted ${where}`;
            if (entry.duration) message += ` (was muted for ${entry.duration})`;
            break;
        case "server_deafen":
            message = `SERVER DEAFEN — ${who} was deafened ${where}`;
            break;
        case "server_undeafen":
            message = `SERVER UNDEAFEN — ${who} was undeafened ${where}`;
            if (entry.duration) message += ` (was deafened for ${entry.duration})`;
            break;
        case "self_mute":
            message = `SELF MUTE — ${who} muted themselves ${where}`;
            break;
        case "self_unmute":
            message = `SELF UNMUTE — ${who} unmuted themselves ${where}`;
            if (entry.duration) message += ` (was muted for ${entry.duration})`;
            break;
        case "self_deafen":
            message = `SELF DEAFEN — ${who} deafened themselves ${where}`;
            break;
        case "self_undeafen":
            message = `SELF UNDEAFEN — ${who} undeafened themselves ${where}`;
            if (entry.duration) message += ` (was deafened for ${entry.duration})`;
            break;
        case "self_video_on":
            message = `SELF VIDEO — ${who} turned on camera ${where}`;
            break;
        case "self_video_off":
            message = `SELF VIDEO — ${who} turned off camera ${where}`;
            break;
        case "self_stream_start":
            message = `SCREEN SHARE — ${who} started sharing their screen ${where}`;
            break;
        case "self_stream_stop":
            message = `SCREEN SHARE — ${who} stopped sharing their screen — probably hiding something ${where}`;
            break;
    }

    log.log(`[${formatTimestamp(new Date())}] ${message}`);

    if (settings.store.logTts) {
        speakLogEntry(entry);
    }
}

export default definePlugin({
    name: "Call Logger",
    description: "Logs voice call events (join, leave, mute, deafen, camera, screen share) in DMs and group calls with the time they happened and the user who did it.",
    tags: ["Voice", "Utility"],
    authors: [{ name: "Illegalcord User", id: 0n }],
    dependencies: ["HeaderBarAPI"],
    settings,

    headerBarButton: {
        icon: LogIcon,
        render: LogsButton
    },

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: RawVoiceState[] }) {
            const clientId = UserStore.getCurrentUser().id;
            const myChannelId = settings.store.onlyMyVoiceChannel ? SelectedChannelStore.getVoiceChannelId() : undefined;

            // If "only my voice channel" is on and we're not in a call, don't log anything
            if (settings.store.onlyMyVoiceChannel && !myChannelId) return;

            for (const state of voiceStates) {
                const { userId, channelId, oldChannelId, mute, deaf, selfMute, selfDeaf, selfVideo, selfStream } = state;

                // Skip our own mute/deafen changes unless enabled
                if (userId === clientId && !settings.store.logSelfMuteDeafen) {
                    continue;
                }

                // Only log events in channels we care about
                if (myChannelId && channelId !== myChannelId && oldChannelId !== myChannelId) continue;
                if (channelId && !isLoggedChannel(channelId)) continue;
                if (oldChannelId && !isLoggedChannel(oldChannelId)) continue;

                const username = state.user?.username ?? getUserName(userId);
                const channelName = getChannelName(channelId ?? oldChannelId);
                const prev = previousStates.get(userId);
                const now = Date.now();

                // --- join / leave / move ---
                if (oldChannelId !== channelId) {
                    if (!oldChannelId && channelId) {
                        const wasAlreadyInCall = prev && prev.channelId;
                        if (!wasAlreadyInCall && settings.store.logJoinLeave) {
                            // Only log a join if we've seen this user before (real transition from out to in),
                            // or if it's us joining (we know we just entered). For other users with no previous
                            // state, they may have been in the call before the plugin loaded — don't falsely log.
                            if (prev !== undefined || userId === clientId) {
                                addLogEntry({
                                    type: "join",
                                    userId,
                                    username,
                                    channelId,
                                    channelName,
                                    // If they left and came back, show how long they were out
                                    duration: prev?.offlineSince !== undefined ? formatDuration(now - prev.offlineSince) : undefined,
                                });
                            }
                        }
                    } else if (oldChannelId && !channelId) {
                        const wasAlreadyInCall = prev && prev.channelId;
                        if (wasAlreadyInCall && settings.store.logJoinLeave) {
                            addLogEntry({
                                type: "leave",
                                userId,
                                username,
                                channelId: oldChannelId ?? undefined,
                                channelName: getChannelName(oldChannelId),
                            });
                        }
                    } else if (oldChannelId && channelId) {
                        if (settings.store.logJoinLeave) {
                            addLogEntry({
                                type: "move",
                                userId,
                                username,
                                channelId: channelId ?? undefined,
                                channelName,
                                oldChannelId: oldChannelId ?? undefined,
                                newChannelId: channelId ?? undefined,
                            });
                        }
                    }
                }

                // --- mute / deafen ---
                if (prev) {
                    if (settings.store.logMuteDeafen) {
                        if (mute !== prev.mute) {
                            const duration = !mute && prev.serverMutedSince !== undefined ? formatDuration(now - prev.serverMutedSince) : undefined;
                            addLogEntry({ type: mute ? "server_mute" : "server_unmute", userId, username, channelId: channelId ?? undefined, channelName, duration });
                        }
                        if (deaf !== prev.deaf) {
                            const duration = !deaf && prev.serverDeafenedSince !== undefined ? formatDuration(now - prev.serverDeafenedSince) : undefined;
                            addLogEntry({ type: deaf ? "server_deafen" : "server_undeafen", userId, username, channelId: channelId ?? undefined, channelName, duration });
                        }
                    }

                    if (settings.store.logSelfMuteDeafen) {
                        if (selfMute !== prev.selfMute) {
                            const duration = !selfMute && prev.selfMutedSince !== undefined ? formatDuration(now - prev.selfMutedSince) : undefined;
                            addLogEntry({ type: selfMute ? "self_mute" : "self_unmute", userId, username, channelId: channelId ?? undefined, channelName, duration });
                        }
                        if (selfDeaf !== prev.selfDeaf) {
                            const duration = !selfDeaf && prev.selfDeafenedSince !== undefined ? formatDuration(now - prev.selfDeafenedSince) : undefined;
                            addLogEntry({ type: selfDeaf ? "self_deafen" : "self_undeafen", userId, username, channelId: channelId ?? undefined, channelName, duration });
                        }
                    }

                    if (settings.store.logVideo && prev && selfVideo !== prev.selfVideo) {
                        addLogEntry({ type: selfVideo ? "self_video_on" : "self_video_off", userId, username, channelId: channelId ?? undefined, channelName });
                    }

                    if (settings.store.logStream && prev && selfStream !== prev.selfStream) {
                        addLogEntry({ type: selfStream ? "self_stream_start" : "self_stream_stop", userId, username, channelId: channelId ?? undefined, channelName });
                    }
                }

                previousStates.set(userId, {
                    mute, deaf, selfMute, selfDeaf, selfVideo, selfStream,
                    channelId: channelId ?? undefined,
                    serverMutedSince: mute ? (prev?.serverMutedSince ?? now) : undefined,
                    serverDeafenedSince: deaf ? (prev?.serverDeafenedSince ?? now) : undefined,
                    selfMutedSince: selfMute ? (prev?.selfMutedSince ?? now) : undefined,
                    selfDeafenedSince: selfDeaf ? (prev?.selfDeafenedSince ?? now) : undefined,
                    // Remember when they left so we can show how long they were out when they rejoin
                    offlineSince: channelId ? undefined : (prev?.offlineSince ?? now),
                });
            }
        },
    },

    start() {
        setTimeFormat(settings.store.timeFormat);
        loadFromStorage();
        setMaxEntries(settings.store.maxEntries);

        // Seed previous states for the voice channel we're already in so mute/deaf changes
        // are detected from the moment the plugin starts.
        const myChannelId = SelectedChannelStore.getVoiceChannelId();
        if (myChannelId) {
            const states = VoiceStateStore.getVoiceStatesForChannel(myChannelId);
            for (const [userId, s] of Object.entries(states)) {
                const now = Date.now();
                previousStates.set(userId, {
                    mute: s.mute,
                    deaf: s.deaf,
                    selfMute: s.selfMute,
                    selfDeaf: s.selfDeaf,
                    selfVideo: s.selfVideo,
                    selfStream: s.selfStream,
                    channelId: s.channelId ?? undefined,
                    // Seed from plugin start, so durations count from when the plugin loaded
                    // if the user was already muted/deafened when it started
                    serverMutedSince: s.mute ? now : undefined,
                    serverDeafenedSince: s.deaf ? now : undefined,
                    selfMutedSince: s.selfMute ? now : undefined,
                    selfDeafenedSince: s.selfDeaf ? now : undefined,
                });
            }
        }
    },

    stop() {
        previousStates.clear();
        // Don't clear logs here — we want them to survive reloads.
        // Use "Clear logs" in the modal if you want to wipe them.
    },
});

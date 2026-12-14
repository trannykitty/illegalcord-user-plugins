/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./../style.css";

import { classes } from "@utils/misc";
import { classNameFactory } from "@utils/css";
import { Channel } from "@vencord/discord-types";
import { Modal, openModal, React, ScrollerThin, UserStore, IconUtils } from "@webpack/common";

import { clearLogs, getEntries, subscribe } from "../logs";

const cl = classNameFactory("call-log-");

function getEventIcon(type: string): string {
    const icons: Record<string, string> = {
        join: "▶",
        leave: "⏹",
        move: "↔",
        server_mute: "🔇",
        server_unmute: "🔊",
        server_deafen: "🔇",
        server_undeafen: "🔊",
        self_mute: "🔇",
        self_unmute: "🔊",
        self_deafen: "🔇",
        self_undeafen: "🔊",
        self_video_on: "📹",
        self_video_off: "📷",
        self_stream_start: "🖥️",
        self_stream_stop: "🙈",
    };
    return icons[type] ?? "•";
}

/** "(muted for 5m 32s)" / "(deafened for ...)" / "(out for ...)" suffix for duration entries */
function formatDurationSuffix(entry: { type: string; duration?: string; }): string {
    if (!entry.duration) return "";
    if (entry.type === "join") return ` (out for ${entry.duration})`;
    if (entry.type === "server_unmute" || entry.type === "self_unmute") return ` (muted for ${entry.duration})`;
    if (entry.type === "server_undeafen" || entry.type === "self_undeafen") return ` (deafened for ${entry.duration})`;
    return "";
}

function isSameDay(a: number, b: number): boolean {
    const da = new Date(a);
    const db = new Date(b);
    return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

/** e.g. "November 5, 2026" — like Discord's day separators */
function formatDateDivider(timestamp: number): string {
    return new Date(timestamp).toLocaleDateString(undefined, {
        month: "long",
        day: "numeric",
        year: "numeric",
    });
}

function formatEntry(entry: ReturnType<typeof getEntries>[number], muteCount = 0): string {
    const detail = entry.oldChannelId && entry.newChannelId && entry.oldChannelId !== entry.newChannelId
        ? ` moved from #${entry.oldChannelId} to #${entry.newChannelId}`
        : entry.channelName
            ? ` in #${entry.channelName}`
            : "";
    const muteInfo = muteCount > 0 ? ` [Muted ${muteCount} time${muteCount === 1 ? "" : "s"} total]` : "";
    return `[${entry.time}] ${entry.username}${muteInfo} ${formatType(entry.type)}${detail}${formatDurationSuffix(entry)}`;
}

function formatType(type: string): string {
    const labels: Record<string, string> = {
        join: "Joined",
        leave: "Left",
        move: "Moved",
        server_mute: "Server muted",
        server_unmute: "Server unmuted",
        server_deafen: "Server deafened",
        server_undeafen: "Server undeafened",
        self_mute: "Self muted",
        self_unmute: "Self unmuted",
        self_deafen: "Self deafened",
        self_undeafen: "Self undeafened",
        self_video_on: "Turned on camera",
        self_video_off: "Turned off camera",
        self_stream_start: "Started sharing screen",
        self_stream_stop: "Stopped sharing — hiding something?",
    };
    return labels[type] ?? type;
}

export function openCallLog(channel: Channel) {
    return openModal(props => (
        <CallLogModal props={props} channel={channel} />
    ));
}

function isMuteEvent(type: string): boolean {
    return type === "self_mute";
}

export function CallLogModal({ channel, props }: { channel: Channel; props: any; }) {
    const [entries, setEntries] = React.useState<ReturnType<typeof getEntries>>(getEntries());

    React.useEffect(() => {
        const unsub = subscribe(() => setEntries(getEntries()));
        return unsub;
    }, []);

    const muteCounts = React.useMemo(() => {
        const counts = new Map<string, number>();
        for (const entry of entries) {
            if (isMuteEvent(entry.type)) {
                counts.set(entry.userId, (counts.get(entry.userId) ?? 0) + 1);
            }
        }
        return counts;
    }, [entries]);

    const copyAll = () => {
        // Group lines under a date header when the day changes, like the visible dividers
        const parts: string[] = [];
        let lastDay: string | null = null;
        for (const entry of entries) {
            if (entry.timestamp != null) {
                const day = new Date(entry.timestamp).toDateString();
                if (day !== lastDay) {
                    parts.push(formatDateDivider(entry.timestamp));
                    lastDay = day;
                }
            }
            const muteCount = muteCounts.get(entry.userId) ?? 0;
            parts.push(formatEntry(entry, muteCount));
        }
        const text = parts.join("\n");
        navigator.clipboard.writeText(text).catch(() => {
            const ta = document.createElement("textarea");
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
        });
    };

    const copyEntry = (entry: ReturnType<typeof getEntries>[number]) => {
        const muteCount = muteCounts.get(entry.userId) ?? 0;
        const text = formatEntry(entry, muteCount);
        navigator.clipboard.writeText(text).catch(() => {
            const ta = document.createElement("textarea");
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
        });
    };

    return (
        <Modal
            {...props}
            size="lg"
            title={`Call Log — ${channel.name ?? "Private Call"}`}
            actions={[
                {
                    text: "Copy all logs",
                    variant: "primary",
                    onClick: copyAll
                },
                {
                    text: "Clear logs",
                    variant: "dangerPrimary",
                    onClick: () => clearLogs()
                }
            ]}
        >
            <ScrollerThin fade className={classes(cl("scroller"))}>
                {entries.length > 0 ? entries.map((entry, i) => {
                    const user = UserStore.getUser(entry.userId);
                    const avatar = user
                        ? user.getAvatarURL(channel.getGuildId())
                        : IconUtils.getDefaultAvatarURL(entry.userId);

                    // Discord-style day divider when the date changes between consecutive entries
                    const prev = entries[i - 1];
                    const showDivider = i > 0
                        && entry.timestamp != null
                        && prev.timestamp != null
                        && !isSameDay(entry.timestamp, prev.timestamp);

                    const muteCount = muteCounts.get(entry.userId) ?? 0;

                    return (
                        <React.Fragment key={`entry-${i}`}>
                            {showDivider && (
                                <div className={cl("day-divider")}>
                                    {formatDateDivider(entry.timestamp!)}
                                </div>
                            )}
                            <div className={cl("entry")} onClick={() => copyEntry(entry)} role="button" tabIndex={0} onKeyDown={e => e.key === "Enter" && copyEntry(entry)}>
                                <span className={cl("time")}>{entry.time}</span>
                            <img
                                className={cl("avatar")}
                                src={avatar}
                                alt={entry.username}
                                loading="lazy"
                            />
                            <div className={cl("content")}>
                                {muteCount > 0 && (
                                    <span
                                        className={cl("mute-count")}
                                        role="button"
                                        tabIndex={0}
                                        title="Click to copy mute count"
                                        onClick={e => {
                                            e.stopPropagation();
                                            const text = `Muted ${muteCount} time${muteCount === 1 ? "" : "s"} total`;
                                            navigator.clipboard.writeText(text).catch(() => {
                                                const ta = document.createElement("textarea");
                                                ta.value = text;
                                                document.body.appendChild(ta);
                                                ta.select();
                                                document.execCommand("copy");
                                                document.body.removeChild(ta);
                                            });
                                        }}
                                        onKeyDown={e => {
                                            if (e.key === "Enter") {
                                                e.stopPropagation();
                                                const text = `Muted ${muteCount} time${muteCount === 1 ? "" : "s"} total`;
                                                navigator.clipboard.writeText(text).catch(() => {
                                                    const ta = document.createElement("textarea");
                                                    ta.value = text;
                                                    document.body.appendChild(ta);
                                                    ta.select();
                                                    document.execCommand("copy");
                                                    document.body.removeChild(ta);
                                                });
                                            }
                                        }}
                                    >
                                        Muted {muteCount} time{muteCount === 1 ? "" : "s"} total
                                    </span>
                                )}
                                <span className={cl("user")}>{entry.username}</span>
                                <span className={classes(cl("type"), cl(entry.type))}>
                                    {getEventIcon(entry.type)} {formatType(entry.type)}
                                </span>
                                {entry.duration
                                    ? <span className={cl("duration")}>{formatDurationSuffix(entry).replace(/^\(|\)$/g, "")}</span>
                                    : null
                                }
                                {entry.oldChannelId && entry.newChannelId && entry.oldChannelId !== entry.newChannelId
                                    ? <span className={cl("detail")}>moved from #{entry.oldChannelId} to #{entry.newChannelId}</span>
                                    : entry.channelName
                                        ? <span className={cl("detail")}>in #{entry.channelName}</span>
                                        : null
                                }
                            </div>
                            <span className={cl("copy-hint")} title="Click to copy">📋</span>
                            </div>
                        </React.Fragment>
                    );
                }) : (
                    <div className={cl("empty")}>
                        <span style={{ fontSize: 28, marginBottom: 8 }}>📞</span>
                        No call logs to display.
                    </div>
                )}
            </ScrollerThin>
        </Modal>
    );
}

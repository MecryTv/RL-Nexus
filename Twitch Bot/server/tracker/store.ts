import { PLAYLIST_KEYS, ranked, toMmr, type ISkill, type PlaylistKey } from "../../shared/ranks.ts";
import { listStreamers, type IStreamer } from "../auth/store.ts";
import { query, withTransaction } from "../db.ts";
import type { IMatch } from "./compare.ts";

/** Was der Minutentakt liest und schreibt. */

export interface IOpenSession {
    readonly id: number;
    readonly userId: string;
    readonly startedAt: number;
    readonly lastSeenAt: number;
}

/** Das Ergebnis eines Abrufs, gespeichert in einem Rutsch. */
export interface IPollSave {
    readonly userId: string;
    /** Das Konto, für das abgefragt wurde. Hat der Streamer inzwischen gewechselt, verfällt das Ergebnis. */
    readonly epicId: string;
    /** null: außerhalb eines Streams, nur Ränge. */
    readonly sessionId: number | null;
    readonly at: number;
    readonly skills: readonly ISkill[];
    /** Playlists, die ab hier neu zählen: erster Abruf der Session oder neue Saison. */
    readonly baseline: readonly ISkill[];
    readonly matches: readonly IMatch[];
}

export interface ITrackerStore {
    streamers(): Promise<readonly IStreamer[]>;
    /** Alle offenen Sessions. */
    sessions(): Promise<readonly IOpenSession[]>;
    openSession(userId: string, streamId: string, startedAt: number, now: number): Promise<number>;
    seen(ids: readonly number[], now: number): Promise<void>;
    closeSession(id: number, endedAt: number): Promise<void>;
    rename(userId: string, login: string, name: string): Promise<void>;
    /** Die zuletzt gespeicherten Werte. */
    known(userIds: readonly string[]): Promise<Map<string, readonly ISkill[]>>;
    /** Welche Playlists in der Session schon eine Grundlinie haben. */
    started(sessionIds: readonly number[]): Promise<Map<number, ReadonlySet<PlaylistKey>>>;
    /** false: verworfen, weil Konto oder Session inzwischen andere sind. */
    save(poll: IPollSave): Promise<boolean>;
    /** Löscht beendete Streams, die vorher begonnen haben. */
    cleanup(before: number): Promise<void>;
}

const isPlaylist = (value: string): value is PlaylistKey => (PLAYLIST_KEYS as readonly string[]).includes(value);

interface IRankRow {
    user_id: string;
    playlist: string;
    mu: number;
    tier: number;
    division: number;
    matches: number;
    placement: number;
    streak: number;
}

export function toSkill(row: IRankRow): ISkill | null {
    return isPlaylist(row.playlist) ? { playlist: row.playlist, value: row.mu, tier: row.tier, division: row.division, matches: row.matches, placement: row.placement, streak: row.streak } : null;
}

export const databaseTracker: ITrackerStore = {
    streamers: listStreamers,

    async sessions() {
        const rows = await query<{ id: number; user_id: string; started_at: number; last_seen_at: number }[]>("SELECT id, user_id, started_at, last_seen_at FROM sessions WHERE ended_at IS NULL ORDER BY id");

        return rows.map((row) => ({ id: row.id, userId: row.user_id, startedAt: row.started_at, lastSeenAt: row.last_seen_at }));
    },

    async openSession(userId, streamId, startedAt, now) {
        const { insertId } = await query<{ insertId: number }>("INSERT INTO sessions (user_id, stream_id, started_at, last_seen_at) VALUES (?, ?, ?, ?)", [userId, streamId, startedAt, now]);

        return insertId;
    },

    async seen(ids, now) {
        if (ids.length > 0) await query("UPDATE sessions SET last_seen_at = ? WHERE id IN (?)", [now, ids]);
    },

    async closeSession(id, endedAt) {
        await query("UPDATE sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL", [endedAt, id]);
    },

    async rename(userId, login, name) {
        await query("UPDATE streamers SET login = ?, name = ? WHERE user_id = ?", [login, name, userId]);
    },

    async known(userIds) {
        const found = new Map<string, ISkill[]>();
        if (userIds.length === 0) return found;

        for (const row of await query<IRankRow[]>("SELECT user_id, playlist, mu, tier, division, matches, placement, streak FROM ranks WHERE user_id IN (?)", [userIds])) {
            const skill = toSkill(row);
            if (!skill) continue;

            const list = found.get(row.user_id);

            if (list) list.push(skill);
            else found.set(row.user_id, [skill]);
        }

        return found;
    },

    async started(sessionIds) {
        const found = new Map<number, Set<PlaylistKey>>();
        if (sessionIds.length === 0) return found;

        for (const row of await query<{ session_id: number; playlist: string }[]>("SELECT session_id, playlist FROM session_start WHERE session_id IN (?)", [sessionIds])) {
            if (!isPlaylist(row.playlist)) continue;

            const set = found.get(row.session_id);

            if (set) set.add(row.playlist);
            else found.set(row.session_id, new Set([row.playlist]));
        }

        return found;
    },

    async save({ userId, epicId, sessionId, at, skills, baseline, matches }) {
        return withTransaction(async (run) => {
            // Gesperrt, damit ein Wechsel des Epic-Kontos entweder ganz davor oder ganz danach passiert.
            const [owner] = await run<{ epic_account_id: string | null }[]>("SELECT epic_account_id FROM streamers WHERE user_id = ? FOR UPDATE", [userId]);
            if (owner?.epic_account_id !== epicId) return false;

            if (sessionId !== null) {
                const [session] = await run<{ ended_at: number | null }[]>("SELECT ended_at FROM sessions WHERE id = ? AND user_id = ?", [sessionId, userId]);
                if (!session || session.ended_at !== null) return false;
            }

            for (const skill of skills) {
                const mmr = toMmr(skill.value);

                await run(
                    `INSERT INTO ranks (user_id, playlist, mu, mmr, tier, division, matches, placement, streak, peak_mmr, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE mu = VALUES(mu), mmr = VALUES(mmr), tier = VALUES(tier), division = VALUES(division), matches = VALUES(matches),
                        placement = VALUES(placement), streak = VALUES(streak), peak_mmr = GREATEST(peak_mmr, VALUES(peak_mmr)), updated_at = VALUES(updated_at)`,
                    // In der Platzierung zeigt das Spiel keinen Wert, dann gibt es auch keinen Höchststand.
                    [userId, skill.playlist, skill.value, mmr, skill.tier, skill.division, skill.matches, skill.placement, skill.streak, ranked(skill) ? mmr : 0, at]
                );
            }

            for (const skill of sessionId === null ? [] : baseline) {
                await run("INSERT INTO session_start (session_id, playlist, mmr, matches) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE mmr = VALUES(mmr), matches = VALUES(matches)", [sessionId, skill.playlist, toMmr(skill.value), skill.matches]);
            }

            for (const match of sessionId === null ? [] : matches) {
                await run("INSERT INTO matches (session_id, user_id, playlist, count, win, mmr_before, mmr_after, tier_before, tier_after, division_after, played_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
                    sessionId,
                    userId,
                    match.playlist,
                    match.count,
                    match.outcome === null ? null : match.outcome === "win" ? 1 : 0,
                    match.mmrBefore,
                    match.mmrAfter,
                    match.tierBefore,
                    match.tierAfter,
                    match.divisionAfter,
                    at,
                ]);
            }

            return true;
        });
    },

    async cleanup(before) {
        await query("DELETE FROM sessions WHERE ended_at IS NOT NULL AND started_at < ?", [before]);
    },
};

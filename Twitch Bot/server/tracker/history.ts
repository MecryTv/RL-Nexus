import type { IOverview, IPlaylistOverview, IStreamRow } from "../../shared/api.ts";
import { rankView, type IPlayed } from "../../shared/cards.ts";
import { PLAYLIST_KEYS, type ISkill, type PlaylistKey } from "../../shared/ranks.ts";
import { query } from "../db.ts";
import type { ILive } from "../twitch/helix.ts";
import type { IMatch } from "./compare.ts";
import { sessionStats, shownPlaylist } from "./stats.ts";
import { toSkill } from "./store.ts";

/** Was war: für Übersicht, Aktivität, Streams und die Karten. */

export interface ISessionRow {
    readonly id: number;
    readonly startedAt: number;
    readonly endedAt: number | null;
    readonly lastSeenAt: number;
}

export interface IMatchRow extends IMatch {
    readonly id: number;
    readonly sessionId: number;
    readonly at: number;
}

export interface IRankRow {
    readonly skill: ISkill;
    readonly peak: number | null;
    readonly updatedAt: number;
}

export type Starts = Partial<Record<PlaylistKey, number>>;

export interface IHistory {
    ranks(userId: string): Promise<readonly IRankRow[]>;
    /** Die offene, sonst die letzte mit Rocket League. */
    lastSession(userId: string): Promise<ISessionRow | null>;
    /** Neueste zuerst. */
    sessionsSince(userId: string, since: number): Promise<readonly ISessionRow[]>;
    starts(sessionIds: readonly number[]): Promise<Map<number, Starts>>;
    /** Älteste zuerst. */
    matches(sessionIds: readonly number[]): Promise<readonly IMatchRow[]>;
    /** Die letzten, älteste zuerst. */
    recentMatches(userId: string, limit: number): Promise<readonly IMatchRow[]>;
}

export interface IOverviewInput {
    readonly ranks: readonly IRankRow[];
    readonly session: ISessionRow | null;
    readonly starts: Starts;
    readonly matches: readonly IMatchRow[];
    readonly live: ILive | null;
    readonly gameId: string;
    readonly epic: boolean;
    readonly now: number;
    readonly commands?: IOverview["commands"];
}

/** So lange darf Prime schweigen, bis die Übersicht es sagt. */
const STALE = 5 * 60_000;

export const toPlayed = (match: IMatchRow): IPlayed => ({ outcome: match.outcome, count: match.count, delta: match.mmrAfter - match.mmrBefore, at: match.at });

export function overview({ ranks, session, starts, matches, live, gameId, epic, now, commands = [] }: IOverviewInput): IOverview {
    const updatedAt = ranks.length > 0 ? Math.max(...ranks.map((row) => row.updatedAt)) : null;
    const rocketLeague = live?.gameId === gameId;

    const one = (key: PlaylistKey): IPlaylistOverview => {
        const row = ranks.find((entry) => entry.skill.playlist === key);
        const view = rankView(row?.skill ?? null);
        const start = starts[key] ?? null;
        const own = matches.filter((match) => match.playlist === key);
        const now = view?.mmr ?? null;
        // Nach dem Stream zählt sein Ende. Der Rang kann sich danach ändern, oder das Epic-Konto.
        const end = now === null || session === null || session.endedAt === null ? now : (own.at(-1)?.mmrAfter ?? start);

        return { view, stats: sessionStats(own.map(toPlayed), start, end), start, end, peak: row?.peak ?? null };
    };

    return {
        live: live && { since: live.startedAt, game: live.gameName, rocketLeague },
        session: session && { startedAt: session.startedAt, endedAt: session.endedAt },
        shown: shownPlaylist("auto", matches.at(-1)?.playlist ?? null, Object.fromEntries(ranks.map((row) => [row.skill.playlist, row.skill]))),
        playlists: { "1v1": one("1v1"), "2v2": one("2v2"), "3v3": one("3v3") },
        updatedAt,
        commands,
        // Werte von gestern zählen erst als veraltet, wenn der Stream selbst lange genug läuft.
        stale: live !== null && rocketLeague && epic && now - Math.max(updatedAt ?? 0, live.startedAt) >= STALE,
    };
}

/** Streams ohne Grundlinie hatten kein Rocket League und fehlen. */
export function streamList(sessions: readonly ISessionRow[], starts: ReadonlyMap<number, Starts>, matches: readonly IMatchRow[]): IStreamRow[] {
    return sessions
        .filter((session) => starts.has(session.id))
        .map((session) => {
            const own = matches.filter((match) => match.sessionId === session.id);
            const of = (key: PlaylistKey): readonly IMatchRow[] => own.filter((match) => match.playlist === key);

            const column = (key: PlaylistKey): IStreamRow["playlists"][PlaylistKey] => {
                const list = of(key);
                const first = list.at(0);
                const last = list.at(-1);
                if (!first || !last) return null;

                const { wins, losses } = sessionStats(list.map(toPlayed), null, null);

                return { wins, losses, games: list.reduce((sum, match) => sum + match.count, 0), delta: last.mmrAfter - (starts.get(session.id)?.[key] ?? first.mmrBefore), end: last.mmrAfter };
            };

            const [most] = PLAYLIST_KEYS.toSorted((a, b) => of(b).length - of(a).length);
            const line = of(most);

            return {
                id: session.id,
                startedAt: session.startedAt,
                endedAt: session.endedAt,
                trend: line.length > 0 ? [line[0].mmrBefore, ...line.map((match) => match.mmrAfter)] : [],
                trendPlaylist: line.length > 0 ? most : null,
                playlists: { "1v1": column("1v1"), "2v2": column("2v2"), "3v3": column("3v3") },
            };
        });
}

interface ISessionDb {
    id: number;
    started_at: number;
    ended_at: number | null;
    last_seen_at: number;
}

interface IMatchDb {
    id: number;
    session_id: number;
    playlist: PlaylistKey;
    count: number;
    win: number | null;
    mmr_before: number;
    mmr_after: number;
    tier_before: number;
    tier_after: number;
    division_after: number;
    played_at: number;
}

const toSession = (row: ISessionDb): ISessionRow => ({ id: row.id, startedAt: row.started_at, endedAt: row.ended_at, lastSeenAt: row.last_seen_at });

const toMatch = (row: IMatchDb): IMatchRow => ({
    id: row.id,
    sessionId: row.session_id,
    playlist: row.playlist,
    count: row.count,
    outcome: row.win === null ? null : row.win === 1 ? "win" : "loss",
    mmrBefore: row.mmr_before,
    mmrAfter: row.mmr_after,
    tierBefore: row.tier_before,
    tierAfter: row.tier_after,
    divisionAfter: row.division_after,
    at: row.played_at,
});

const SESSION = "id, started_at, ended_at, last_seen_at";
const MATCH = "id, session_id, playlist, count, win, mmr_before, mmr_after, tier_before, tier_after, division_after, played_at";

export const databaseHistory: IHistory = {
    async ranks(userId) {
        const rows = await query<(Parameters<typeof toSkill>[0] & { peak_mmr: number; updated_at: number })[]>("SELECT user_id, playlist, mu, tier, division, matches, placement, streak, peak_mmr, updated_at FROM ranks WHERE user_id = ?", [userId]);

        return rows.flatMap((row) => {
            const skill = toSkill(row);

            // 0 heißt: in der Platzierung, noch nie ein Wert.
            return skill ? [{ skill, peak: row.peak_mmr > 0 ? row.peak_mmr : null, updatedAt: row.updated_at }] : [];
        });
    },

    async lastSession(userId) {
        const [row] = await query<ISessionDb[]>(
            `SELECT ${SESSION} FROM sessions s WHERE user_id = ? AND (ended_at IS NULL OR EXISTS (SELECT 1 FROM session_start WHERE session_id = s.id)) ORDER BY ended_at IS NULL DESC, started_at DESC, id DESC LIMIT 1`,
            [userId]
        );

        return row ? toSession(row) : null;
    },

    async sessionsSince(userId, since) {
        return (await query<ISessionDb[]>(`SELECT ${SESSION} FROM sessions WHERE user_id = ? AND started_at > ? ORDER BY started_at DESC, id DESC`, [userId, since])).map(toSession);
    },

    async starts(sessionIds) {
        const found = new Map<number, Starts>();
        if (sessionIds.length === 0) return found;

        for (const row of await query<{ session_id: number; playlist: PlaylistKey; mmr: number | null }[]>("SELECT session_id, playlist, mmr FROM session_start WHERE session_id IN (?)", [sessionIds])) {
            found.set(row.session_id, { ...found.get(row.session_id), ...(row.mmr === null ? {} : { [row.playlist]: row.mmr }) });
        }

        return found;
    },

    async matches(sessionIds) {
        if (sessionIds.length === 0) return [];

        return (await query<IMatchDb[]>(`SELECT ${MATCH} FROM matches WHERE session_id IN (?) ORDER BY id`, [sessionIds])).map(toMatch);
    },

    async recentMatches(userId, limit) {
        return (await query<IMatchDb[]>(`SELECT ${MATCH} FROM matches WHERE user_id = ? ORDER BY id DESC LIMIT ?`, [userId, limit])).map(toMatch).toReversed();
    },
};

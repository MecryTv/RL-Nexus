import { query, withTransaction } from "../db.ts";
import type { IEpicAccount } from "../epic/login.ts";
import type { ITwitchAccount } from "./twitch.ts";

/** Die Streamer in der Datenbank. */

export interface IStreamer {
    readonly userId: string;
    readonly login: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly chatOn: boolean;
    readonly discordId: string | null;
    readonly discordName: string | null;
    /** Versiegelt (session.ts). */
    readonly discordRefresh: string | null;
    readonly accessOk: boolean;
    /** Rolle, über die der Zugang kam, oder „von Hand“. */
    readonly accessRole: string | null;
    readonly accessCheckedAt: number | null;
    readonly pausedAt: number | null;
    /** Im Admin Dashboard angehalten. */
    readonly heldAt: number | null;
    readonly epicId: string | null;
    readonly epicName: string | null;
    readonly epicLinkedAt: number | null;
}

/** Was vom Discord-Schritt gespeichert wird. */
export interface IPassInfo {
    readonly id: string;
    readonly name: string;
    /** Versiegelter Refresh-Token. */
    readonly refresh: string;
    readonly role: string | null;
}

/** Was Seitenleiste und Kopfzeile zeigen. */
export interface ISummary {
    readonly ranksAt: number | null;
    /** Beginn des laufenden Streams. */
    readonly live: number | null;
    readonly hadStream: boolean;
    readonly overlays: number;
    readonly timers: number;
}

export interface IStreamerStore {
    find(userId: string): Promise<IStreamer | null>;
    byDiscord(discordId: string): Promise<IStreamer | null>;
    /** pass ist null, wenn die Beta offen ist. */
    saveLogin(user: ITwitchAccount, pass: IPassInfo | null, now: number, seats: number): Promise<"ok" | "taken" | "full">;
    /** Löscht alles, was zum Streamer gehört, und gibt die alte Zeile zurück. */
    remove(userId: string): Promise<IStreamer | null>;
    summary(userId: string): Promise<ISummary>;
    setChat(userId: string, on: boolean): Promise<void>;
    /** Ein Epic-Konto gehört genau einem Kanal. */
    linkEpic(userId: string, account: IEpicAccount, now: number): Promise<"ok" | "taken">;
}

interface IRow {
    user_id: string;
    login: string;
    name: string;
    avatar: string | null;
    chat_on: number;
    discord_id: string | null;
    discord_name: string | null;
    discord_refresh: string | null;
    access_ok: number;
    access_role: string | null;
    access_checked_at: number | null;
    paused_at: number | null;
    held_at: number | null;
    epic_account_id: string | null;
    epic_name: string | null;
    epic_linked_at: number | null;
}

export function toStreamer(row: IRow): IStreamer {
    return {
        userId: row.user_id,
        login: row.login,
        name: row.name,
        avatar: row.avatar,
        chatOn: row.chat_on === 1,
        discordId: row.discord_id,
        discordName: row.discord_name,
        discordRefresh: row.discord_refresh,
        accessOk: row.access_ok === 1,
        accessRole: row.access_role,
        accessCheckedAt: row.access_checked_at,
        pausedAt: row.paused_at,
        heldAt: row.held_at,
        epicId: row.epic_account_id,
        epicName: row.epic_name,
        epicLinkedAt: row.epic_linked_at,
    };
}

export async function findStreamer(userId: string): Promise<IStreamer | null> {
    const [row] = await query<IRow[]>("SELECT * FROM streamers WHERE user_id = ?", [userId]);

    return row ? toStreamer(row) : null;
}

export async function listStreamers(): Promise<IStreamer[]> {
    return (await query<IRow[]>("SELECT * FROM streamers ORDER BY created_at")).map(toStreamer);
}

/** Der eindeutige Schlüssel hat entschieden. */
const duplicate = (error: unknown): boolean => (error as { code?: unknown }).code === "ER_DUP_ENTRY";

export const databaseStreamers: IStreamerStore = {
    find: findStreamer,

    async byDiscord(discordId) {
        const [row] = await query<IRow[]>("SELECT * FROM streamers WHERE discord_id = ?", [discordId]);

        return row ? toStreamer(row) : null;
    },

    async saveLogin(user, pass, now, seats) {
        try {
            return await withTransaction(async (run) => {
                const [old] = await run<{ user_id: string }[]>("SELECT user_id FROM streamers WHERE user_id = ? FOR UPDATE", [user.id]);

                if (pass) {
                    const taken = await run<unknown[]>("SELECT 1 FROM streamers WHERE discord_id = ? AND user_id <> ?", [pass.id, user.id]);
                    if (taken.length > 0) return "taken";
                }

                if (!old) {
                    // Sperrt die gezählten Zeilen, damit zwei gleichzeitige Anmeldungen nicht beide den letzten Platz bekommen.
                    const [{ count }] = await run<{ count: number }[]>(
                        `SELECT COUNT(*) AS count FROM streamers s WHERE s.paused_at IS NULL AND s.held_at IS NULL
                            AND NOT EXISTS (SELECT 1 FROM beta_people p WHERE p.kind = 'blocked' AND (p.twitch_id = s.user_id OR p.discord_id = s.discord_id)) FOR UPDATE`
                    );
                    if (count >= seats) return "full";
                }

                if (old) await run("UPDATE streamers SET login = ?, name = ?, avatar = ?, last_login_at = ? WHERE user_id = ?", [user.login, user.name, user.avatar, now, user.id]);
                else await run("INSERT INTO streamers (user_id, login, name, avatar, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)", [user.id, user.login, user.name, user.avatar, now, now]);

                // Ohne Discord geht es nur bei offener Beta oder für Konten, die Zugang haben: Eine alte Pause gilt dann nicht mehr.
                if (!pass && old) await run("UPDATE streamers SET access_ok = 1, paused_at = NULL WHERE user_id = ?", [user.id]);

                if (pass) {
                    await run("UPDATE streamers SET discord_id = ?, discord_name = ?, discord_refresh = ?, access_ok = 1, access_role = ?, access_checked_at = ?, paused_at = NULL WHERE user_id = ?", [pass.id, pass.name, pass.refresh, pass.role, now, user.id]);
                }

                return "ok";
            });
        } catch (error) {
            // Zwei Kanäle mit demselben Discord-Konto im selben Augenblick: der eindeutige Schlüssel entscheidet.
            if (duplicate(error)) return "taken";
            throw error;
        }
    },

    async remove(userId) {
        const old = await findStreamer(userId);
        await query("DELETE FROM streamers WHERE user_id = ?", [userId]);

        return old;
    },

    async summary(userId) {
        const [row] = await query<{ ranks_at: number | null; live: number | null; had_stream: number; overlays: number; timers: number }[]>(
            `SELECT
                (SELECT MAX(updated_at) FROM ranks WHERE user_id = s.user_id) AS ranks_at,
                (SELECT MAX(started_at) FROM sessions WHERE user_id = s.user_id AND ended_at IS NULL) AS live,
                EXISTS (SELECT 1 FROM sessions WHERE user_id = s.user_id) AS had_stream,
                (SELECT COUNT(*) FROM overlays WHERE user_id = s.user_id) AS overlays,
                (SELECT COUNT(*) FROM timers WHERE user_id = s.user_id) AS timers
            FROM streamers s WHERE s.user_id = ?`,
            [userId]
        );

        return { ranksAt: row?.ranks_at ?? null, live: row?.live ?? null, hadStream: row?.had_stream === 1, overlays: row?.overlays ?? 0, timers: row?.timers ?? 0 };
    },

    async linkEpic(userId, account, now) {
        try {
            return await withTransaction<"ok">(async (run) => {
                const [old] = await run<{ epic_account_id: string | null }[]>("SELECT epic_account_id FROM streamers WHERE user_id = ? FOR UPDATE", [userId]);

                if (old?.epic_account_id === account.accountId) {
                    await run("UPDATE streamers SET epic_name = ? WHERE user_id = ?", [account.displayName, userId]);

                    return "ok";
                }

                await run("UPDATE streamers SET epic_account_id = ?, epic_name = ?, epic_linked_at = ? WHERE user_id = ?", [account.accountId, account.displayName, now, userId]);
                // Anderes Konto, andere Ränge. Beendete Streams bleiben, der laufende beginnt neu.
                await run("DELETE FROM ranks WHERE user_id = ?", [userId]);
                await run("UPDATE sessions SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL", [now, userId]);

                return "ok";
            });
        } catch (error) {
            if (duplicate(error)) return "taken";
            throw error;
        }
    },

    async setChat(userId, on) {
        await query("UPDATE streamers SET chat_on = ? WHERE user_id = ?", [on ? 1 : 0, userId]);
    },
};

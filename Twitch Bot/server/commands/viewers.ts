import { query } from "../db.ts";
import { LIMITS } from "../limits.ts";
import type { IChatter } from "../twitch/botapi.ts";
import type { ICommandStore } from "./store.ts";

/**
 * Zuschauzeit: Wer während des Streams im Chat verbunden ist, bekommt alle fünf
 * Minuten fünf Minuten. Gezählt wird nur, wenn der Streamer !watchtime oder
 * !top eingeschaltet hat.
 */

export const WATCH_EVERY = 5 * 60_000;
const DAY = 24 * 60 * 60_000;
const BATCH = 500;

/** Bots, die überall mitlesen. Sonst führen sie !top an. */
const BOTS = new Set([
    "nightbot",
    "streamelements",
    "streamlabs",
    "moobot",
    "fossabot",
    "wizebot",
    "sery_bot",
    "soundalerts",
    "kofistreambot",
    "tangiabot",
    "pokemoncommunitygame",
    "commanderroot",
    "botrixoficial",
    "streamstickers",
    "creatisbot",
    "own3d",
    "frostytoolsdotcom",
]);

export interface IViewerStore {
    addMinutes(userId: string, chatters: readonly IChatter[], minutes: number, now: number): Promise<void>;
    /** null: nie gezählt oder will es nicht. */
    minutes(userId: string, viewerId: string): Promise<number | null>;
    top(userId: string, limit: number): Promise<readonly { readonly name: string; readonly minutes: number }[]>;
    /** Löscht und zählt diese Person hier nie wieder. */
    forget(userId: string, viewerId: string, now: number): Promise<void>;
    /** Löscht, wer seitdem nicht da war. */
    cleanup(before: number): Promise<void>;
}

interface IWatchDeps {
    botId(): string | null;
    /** Wo der Bot gerade zuhört. */
    channels(): readonly string[];
    live(channelId: string): boolean;
    modIn(channelId: string): boolean;
    readonly commands: Pick<ICommandStore, "list">;
    chatters(channelId: string): Promise<readonly IChatter[]>;
    readonly store: Pick<IViewerStore, "addMinutes" | "cleanup">;
    now(): number;
    log(line: string): void;
}

export interface IWatch {
    round(): Promise<void>;
    cleanup(): Promise<void>;
}

export function createWatch(deps: IWatchDeps): IWatch {
    async function count(channelId: string): Promise<void> {
        if (!deps.live(channelId) || !deps.modIn(channelId)) return;

        const wanted = (await deps.commands.list(channelId)).some((command) => command.builtin && command.enabled && (command.name === "watchtime" || command.name === "top"));
        if (!wanted) return;

        const people = (await deps.chatters(channelId)).filter(({ id, login }) => id !== channelId && id !== deps.botId() && !BOTS.has(login));
        if (people.length > 0) await deps.store.addMinutes(channelId, people, WATCH_EVERY / 60_000, deps.now());
    }

    const guarded = (job: Promise<void>): Promise<void> => job.catch((error: unknown) => deps.log(`Zuschauzeit: ${error instanceof Error ? error.message : String(error)}`));

    return {
        async round() {
            for (const channelId of deps.channels()) await guarded(count(channelId));
        },

        cleanup: () => guarded(deps.store.cleanup(deps.now() - LIMITS.keepDays * DAY)),
    };
}

export const databaseViewers: IViewerStore = {
    async addMinutes(userId, chatters, minutes, now) {
        for (let index = 0; index < chatters.length; index += BATCH) {
            const batch = chatters.slice(index, index + BATCH);

            await query(
                `INSERT INTO viewers (user_id, viewer_id, name, minutes, first_seen, last_seen) VALUES ${batch.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}
                 ON DUPLICATE KEY UPDATE
                    name = IF(opt_out, name, VALUES(name)),
                    minutes = IF(opt_out, minutes, minutes + VALUES(minutes)),
                    last_seen = IF(opt_out, last_seen, VALUES(last_seen))`,
                batch.flatMap(({ id, name }) => [userId, id, name, minutes, now, now]),
            );
        }
    },

    async minutes(userId, viewerId) {
        const [row] = await query<{ minutes: number }[]>("SELECT minutes FROM viewers WHERE user_id = ? AND viewer_id = ? AND opt_out = 0", [userId, viewerId]);

        return row?.minutes ?? null;
    },

    async top(userId, limit) {
        return query<{ name: string; minutes: number }[]>("SELECT name, minutes FROM viewers WHERE user_id = ? AND opt_out = 0 ORDER BY minutes DESC, viewer_id LIMIT ?", [userId, limit]);
    },

    async forget(userId, viewerId, now) {
        // Übrig bleibt nur die ID, sonst zählte die nächste Runde wieder von vorn.
        await query(
            `INSERT INTO viewers (user_id, viewer_id, name, minutes, first_seen, last_seen, opt_out) VALUES (?, ?, '', 0, ?, ?, 1)
             ON DUPLICATE KEY UPDATE name = '', minutes = 0, first_seen = VALUES(first_seen), last_seen = VALUES(last_seen), opt_out = 1`,
            [userId, viewerId, now, now],
        );
    },

    async cleanup(before) {
        await query("DELETE FROM viewers WHERE last_seen < ? AND opt_out = 0", [before]);
    },
};

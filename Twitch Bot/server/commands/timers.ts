import type { IActivity, ITimer, ITimerChange } from "../../shared/api.ts";
import type { IStreamer } from "../auth/store.ts";
import { query, withTransaction } from "../db.ts";
import { LIMITS } from "../limits.ts";
import type { SendResult } from "./run.ts";

/** Timer: schreiben von allein, aber nur live und wenn im Chat genug los ist. */

const MINUTE = 60_000;

export type ITimerData = Required<ITimerChange>;

export interface ITimerRow extends ITimerData {
    readonly id: number;
    /** Zuletzt geschrieben, oder seit wann er läuft. */
    readonly lastAt: number | null;
}

export interface ITimerStore {
    list(userId: string): Promise<readonly ITimerRow[]>;
    create(userId: string, data: ITimerData, now: number): Promise<ITimerRow | "full">;
    /** Wieder eingeschaltet beginnt er von vorn. */
    update(userId: string, id: number, change: ITimerChange, now: number): Promise<ITimerRow | null>;
    remove(userId: string, id: number): Promise<boolean>;
    fired(userId: string, id: number, at: number): Promise<void>;
}

/** Der Abstand zählt ab dem letzten Mal, frühestens ab Beginn des Streams. */
const dueAt = ({ lastAt, everyMin }: ITimerRow, liveSince: number): number => Math.max(lastAt ?? 0, liveSince) + everyMin * MINUTE;

/** Wer jetzt dran ist: der am längsten fällige, höchstens einer je Minute. */
export function dueTimer(timers: readonly ITimerRow[], chat: { messagesSince(id: number): number }, liveSince: number | null, now: number): ITimerRow | null {
    if (liveSince === null || timers.some(({ lastAt }) => lastAt !== null && now - lastAt < MINUTE)) return null;

    const [first] = timers
        .filter((timer) => timer.enabled && dueAt(timer, liveSince) <= now && chat.messagesSince(timer.id) >= timer.minMessages)
        .toSorted((a, b) => dueAt(a, liveSince) - dueAt(b, liveSince));

    return first ?? null;
}

export function timerView(row: ITimerRow, messages: number, liveSince: number | null): ITimer {
    const { id, name, text, everyMin, minMessages, enabled } = row;

    return { id, name, text, everyMin, minMessages, enabled, dueAt: enabled && liveSince !== null ? dueAt(row, liveSince) : null, missing: Math.max(0, minMessages - messages) };
}

interface ITimerDeps {
    readonly store: Pick<ITimerStore, "list" | "fired">;
    botId(): string | null;
    /** Wo der Bot gerade zuhört. */
    channels(): readonly string[];
    liveSince(channelId: string): number | null;
    streamer(channelId: string): Promise<IStreamer | null>;
    /** Füllt die Platzhalter. null: nichts zu senden. */
    render(streamer: IStreamer, text: string): Promise<string | null>;
    send(channelId: string, text: string): Promise<SendResult>;
    note(channelId: string, entry: IActivity): void;
    changed(channelId: string): void;
    now(): number;
    log(line: string): void;
}

export interface ITimers {
    /** Eine Nachricht im Chat, zum Zählen. */
    message(message: { readonly channelId: string; readonly userId: string }): void;
    /** Nachrichten seit dem letzten Mal. */
    messages(timerId: number): number;
    tick(): Promise<void>;
    /** Die gemerkte Liste verwerfen, nach jeder Änderung. */
    forget(channelId: string): void;
}

export function createTimers(deps: ITimerDeps): ITimers {
    const lists = new Map<string, Promise<readonly ITimerRow[]>>();
    /** Nachrichten je Kanal. */
    const totals = new Map<string, number>();
    /** Der Stand beim letzten Mal, je Timer. */
    const marks = new Map<number, { readonly channelId: string; readonly total: number }>();
    let running = false;

    const total = (channelId: string): number => totals.get(channelId) ?? 0;
    const mark = (channelId: string, id: number): unknown => marks.set(id, { channelId, total: total(channelId) });

    function messages(id: number): number {
        const at = marks.get(id);

        return at ? total(at.channelId) - at.total : 0;
    }

    async function load(channelId: string): Promise<readonly ITimerRow[]> {
        const rows = await deps.store.list(channelId);
        // Ein neuer Timer zählt erst ab jetzt.
        for (const { id } of rows) if (!marks.has(id)) mark(channelId, id);

        return rows;
    }

    function list(channelId: string): Promise<readonly ITimerRow[]> {
        const known = lists.get(channelId);
        if (known) return known;

        const loading = load(channelId);
        lists.set(channelId, loading);
        loading.catch(() => lists.delete(channelId));

        return loading;
    }

    async function run(channelId: string): Promise<void> {
        const liveSince = deps.liveSince(channelId);
        if (liveSince === null) return;

        const now = deps.now();
        const listed = list(channelId);
        const rows = await listed;
        const timer = dueTimer(rows, { messagesSince: messages }, liveSince, now);
        if (!timer) return;

        // Erst merken, dann schreiben: Lieber einmal zu wenig als jede Runde noch einmal.
        await deps.store.fired(channelId, timer.id, now);
        // Wurde inzwischen etwas geändert, liest die nächste Runde neu.
        if (lists.get(channelId) === listed) lists.set(channelId, Promise.resolve(rows.map((row) => (row === timer ? { ...row, lastAt: now } : row))));
        mark(channelId, timer.id);
        deps.changed(channelId);

        const streamer = await deps.streamer(channelId);
        const text = streamer && (await deps.render(streamer, timer.text));

        if (text && (await deps.send(channelId, text)) === "sent") deps.note(channelId, { kind: "timer", title: `Timer ${timer.name}`, sub: "in den Chat geschrieben", delta: null, at: now });
    }

    return {
        message({ channelId, userId }) {
            if (userId !== deps.botId()) totals.set(channelId, total(channelId) + 1);
        },

        messages,

        async tick() {
            if (running) return;
            running = true;

            for (const channelId of deps.channels()) await run(channelId).catch((error: unknown) => deps.log(`Timer: ${error instanceof Error ? error.message : String(error)}`));
            running = false;
        },

        forget: (channelId) => void lists.delete(channelId),
    };
}

interface IDb {
    id: number;
    name: string;
    text: string;
    every_min: number;
    min_messages: number;
    enabled: number;
    last_at: number | null;
}

const COLUMNS = "id, name, text, every_min, min_messages, enabled, last_at";

const toRow = (row: IDb): ITimerRow => ({ id: row.id, name: row.name, text: row.text, everyMin: row.every_min, minMessages: row.min_messages, enabled: row.enabled === 1, lastAt: row.last_at });

export const databaseTimers: ITimerStore = {
    async list(userId) {
        return (await query<IDb[]>(`SELECT ${COLUMNS} FROM timers WHERE user_id = ? ORDER BY id`, [userId])).map(toRow);
    },

    async create(userId, data, now) {
        return withTransaction<ITimerRow | "full">(async (run) => {
            // Sperrt den Streamer, damit zwei Anfragen zugleich nicht über die Grenze kommen.
            await run("SELECT 1 FROM streamers WHERE user_id = ? FOR UPDATE", [userId]);

            const [{ count }] = await run<{ count: number }[]>("SELECT COUNT(*) AS count FROM timers WHERE user_id = ?", [userId]);
            if (count >= LIMITS.timers) return "full";

            const { insertId } = await run<{ insertId: number }>("INSERT INTO timers (user_id, name, text, every_min, min_messages, enabled, last_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
                userId,
                data.name,
                data.text,
                data.everyMin,
                data.minMessages,
                data.enabled ? 1 : 0,
                now,
            ]);

            return { ...data, id: insertId, lastAt: now };
        });
    },

    async update(userId, id, change, now) {
        return withTransaction<ITimerRow | null>(async (run) => {
            const [old] = await run<IDb[]>(`SELECT ${COLUMNS} FROM timers WHERE id = ? AND user_id = ? FOR UPDATE`, [id, userId]);
            if (!old) return null;

            const before = toRow(old);
            const next = { ...before, ...change, lastAt: change.enabled === true && !before.enabled ? now : before.lastAt };
            await run("UPDATE timers SET name = ?, text = ?, every_min = ?, min_messages = ?, enabled = ?, last_at = ? WHERE id = ?", [
                next.name,
                next.text,
                next.everyMin,
                next.minMessages,
                next.enabled ? 1 : 0,
                next.lastAt,
                id,
            ]);

            return next;
        });
    },

    async remove(userId, id) {
        return (await query<{ affectedRows: number }>("DELETE FROM timers WHERE id = ? AND user_id = ?", [id, userId])).affectedRows > 0;
    },

    async fired(userId, id, at) {
        await query("UPDATE timers SET last_at = ? WHERE id = ? AND user_id = ?", [at, id, userId]);
    },
};

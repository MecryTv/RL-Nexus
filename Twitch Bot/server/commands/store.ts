import { STANDARD, USER_COOLDOWN, type ICommand, type ICommandChange, type IOwnPlaceholder, type IQuote, type IStandard, type Level, type When } from "../../shared/commands.ts";
import { query, withTransaction, type TransactionQuery } from "../db.ts";
import { LIMITS } from "../limits.ts";

/** Befehle, eigene Platzhalter und Zitate in der Datenbank. */

export interface ICommandRow {
    readonly id: number;
    readonly name: string;
    readonly aliases: readonly string[];
    readonly builtin: boolean;
    readonly answer: string;
    readonly level: Level;
    readonly cooldown: number;
    readonly cooldownUser: number;
    readonly when: When;
    readonly uses: number;
    readonly enabled: boolean;
}

export type ICommandData = Omit<ICommandRow, "id" | "builtin" | "uses">;

export interface ICommandStore {
    /** Legt fehlende Standard-Befehle an. */
    list(userId: string): Promise<readonly ICommandRow[]>;
    create(userId: string, data: ICommandData): Promise<ICommandRow | "full" | "taken">;
    update(userId: string, id: number, change: ICommandChange): Promise<ICommandRow | "taken" | "missing">;
    /** Nur eigene. */
    remove(userId: string, id: number): Promise<boolean>;
    /** Zählt einen Aufruf, auch für den laufenden Stream. */
    used(userId: string, id: number, sessionId: number | null): Promise<void>;
    /** Die meistbenutzten Befehle eines Streams. */
    usedInSession(sessionId: number): Promise<readonly { readonly name: string; readonly count: number }[]>;

    placeholders(userId: string): Promise<readonly IOwnPlaceholder[]>;
    savePlaceholder(userId: string, placeholder: IOwnPlaceholder): Promise<"ok" | "full">;
    removePlaceholder(userId: string, name: string): Promise<boolean>;
    /** Verändert einen Zähler, null wenn es ihn nicht gibt. */
    count(userId: string, name: string, change: { readonly add: number } | { readonly set: number }): Promise<number | null>;

    quotes(userId: string): Promise<readonly IQuote[]>;
    /** Die Nummer des neuen Zitats. */
    addQuote(userId: string, text: string, now: number): Promise<number | "full">;
    removeQuote(userId: string, id: number): Promise<boolean>;
}

function toDefault(one: IStandard): ICommandData {
    return { name: one.name, aliases: one.aliases, answer: one.answer, level: one.level, cooldown: one.cooldown, cooldownUser: USER_COOLDOWN, when: "always", enabled: one.enabled };
}

/** Was jeder Kanal am Anfang hat. */
export const createDefaults = (): readonly ICommandData[] => STANDARD.map(toDefault);

/** Auf Werk zurück, an oder aus bleibt. */
export function defaultsOf(name: string): ICommandChange | null {
    const one = STANDARD.find((entry) => entry.name === name);
    if (!one) return null;

    const { aliases, answer, level, cooldown, cooldownUser, when } = toDefault(one);

    return { aliases, answer, level, cooldown, cooldownUser, when };
}

/** Standard-Befehle, die noch fehlen. Hat ein eigener Befehl den Namen schon, bleibt der. */
export function missingDefaults(rows: readonly Pick<ICommandRow, "name" | "aliases" | "builtin">[]): readonly ICommandData[] {
    const have = new Set(rows.filter((row) => row.builtin).map((row) => row.name));
    const taken = new Set(rows.flatMap((row) => [row.name, ...row.aliases]));

    return createDefaults()
        .filter((one) => !have.has(one.name) && !taken.has(one.name))
        .map((one) => ({ ...one, aliases: one.aliases.filter((alias) => !taken.has(alias)) }));
}

/** Ist einer der Namen schon vergeben? Die eigene Zeile stört nicht. */
export function clashes(rows: readonly Pick<ICommandRow, "id" | "name" | "aliases">[], id: number | null, names: readonly string[]): boolean {
    const taken = new Set(rows.filter((row) => row.id !== id).flatMap((row) => [row.name, ...row.aliases]));

    return names.some((name) => taken.has(name));
}

export function toCommand(row: ICommandRow): ICommand {
    const standard = row.builtin ? STANDARD.find((one) => one.name === row.name) : undefined;

    return { ...row, group: standard?.group ?? null, needs: standard?.needs ?? null, info: standard?.info ?? "" };
}

interface IDb {
    id: number;
    name: string;
    aliases: string;
    builtin: number;
    answer: string;
    level: Level;
    cooldown_s: number;
    cooldown_user_s: number;
    when_live: When;
    uses: number;
    enabled: number;
}

const COLUMNS = "id, name, aliases, builtin, answer, level, cooldown_s, cooldown_user_s, when_live, uses, enabled";

const toRow = (row: IDb): ICommandRow => ({
    id: row.id,
    name: row.name,
    aliases: row.aliases === "" ? [] : row.aliases.split(","),
    builtin: row.builtin === 1,
    answer: row.answer,
    level: row.level,
    cooldown: row.cooldown_s,
    cooldownUser: row.cooldown_user_s,
    when: row.when_live,
    uses: row.uses,
    enabled: row.enabled === 1,
});

async function read(run: TransactionQuery, userId: string): Promise<ICommandRow[]> {
    return (await run<IDb[]>(`SELECT ${COLUMNS} FROM commands WHERE user_id = ? ORDER BY id`, [userId])).map(toRow);
}

async function insert(run: TransactionQuery, userId: string, data: ICommandData, builtin: boolean): Promise<number> {
    const { insertId } = await run<{ insertId: number }>("INSERT INTO commands (user_id, name, aliases, builtin, answer, level, cooldown_s, cooldown_user_s, when_live, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        userId,
        data.name,
        data.aliases.join(","),
        builtin ? 1 : 0,
        data.answer,
        data.level,
        data.cooldown,
        data.cooldownUser,
        data.when,
        data.enabled ? 1 : 0,
    ]);

    return insertId;
}

/** Sperrt den Streamer, damit zwei Änderungen zugleich weder Namen noch Grenzen doppelt vergeben. false: gibt es nicht. */
async function lock(run: TransactionQuery, userId: string): Promise<boolean> {
    return (await run<unknown[]>("SELECT 1 FROM streamers WHERE user_id = ? FOR UPDATE", [userId])).length > 0;
}

const FIELDS: Readonly<Record<keyof ICommandChange, string>> = { name: "name", aliases: "aliases", answer: "answer", level: "level", cooldown: "cooldown_s", cooldownUser: "cooldown_user_s", when: "when_live", enabled: "enabled" };

export const databaseCommands: ICommandStore = {
    async list(userId) {
        const rows = await read(query, userId);
        if (missingDefaults(rows).length === 0) return rows;

        return withTransaction(async (run) => {
            if (!(await lock(run, userId))) return [];

            for (const one of missingDefaults(await read(run, userId))) await insert(run, userId, one, true);

            return read(run, userId);
        });
    },

    async create(userId, data) {
        await this.list(userId);

        return withTransaction<ICommandRow | "full" | "taken">(async (run) => {
            if (!(await lock(run, userId))) return "full";

            const rows = await read(run, userId);
            if (clashes(rows, null, [data.name, ...data.aliases])) return "taken";
            if (rows.filter((row) => !row.builtin).length >= LIMITS.commands) return "full";

            return { ...data, id: await insert(run, userId, data, false), builtin: false, uses: 0 };
        });
    },

    async update(userId, id, change) {
        return withTransaction<ICommandRow | "taken" | "missing">(async (run) => {
            await lock(run, userId);

            const rows = await read(run, userId);
            const old = rows.find((row) => row.id === id);
            if (!old) return "missing";

            const next = { ...old, ...change };
            if (clashes(rows, id, [next.name, ...next.aliases])) return "taken";

            const fields = (Object.keys(FIELDS) as (keyof ICommandChange)[]).filter((key) => change[key] !== undefined);

            if (fields.length > 0) {
                const values = fields.map((key) => (key === "aliases" ? next.aliases.join(",") : key === "enabled" ? Number(next.enabled) : next[key]));
                await run(`UPDATE commands SET ${fields.map((key) => `${FIELDS[key]} = ?`).join(", ")} WHERE id = ? AND user_id = ?`, [...values, id, userId]);
            }

            return next;
        });
    },

    async remove(userId, id) {
        return (await query<{ affectedRows: number }>("DELETE FROM commands WHERE id = ? AND user_id = ? AND builtin = 0", [id, userId])).affectedRows > 0;
    },

    async used(userId, id, sessionId) {
        await query("UPDATE commands SET uses = uses + 1 WHERE id = ? AND user_id = ?", [id, userId]);
        if (sessionId !== null) await query("INSERT INTO command_uses (session_id, command_id, count) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE count = count + 1", [sessionId, id]);
    },

    async usedInSession(sessionId) {
        return query<{ name: string; count: number }[]>("SELECT c.name, u.count FROM command_uses u JOIN commands c ON c.id = u.command_id WHERE u.session_id = ? ORDER BY u.count DESC, c.name LIMIT 5", [sessionId]);
    },

    async placeholders(userId) {
        return query<IOwnPlaceholder[]>("SELECT name, kind, value FROM placeholders WHERE user_id = ? ORDER BY name", [userId]);
    },

    async savePlaceholder(userId, { name, kind, value }) {
        return withTransaction<"ok" | "full">(async (run) => {
            await lock(run, userId);

            const rows = await run<{ name: string }[]>("SELECT name FROM placeholders WHERE user_id = ?", [userId]);
            if (rows.length >= LIMITS.placeholders && !rows.some((row) => row.name === name)) return "full";

            await run("INSERT INTO placeholders (user_id, name, kind, value) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE kind = VALUES(kind), value = VALUES(value)", [userId, name, kind, value]);

            return "ok";
        });
    },

    async removePlaceholder(userId, name) {
        return (await query<{ affectedRows: number }>("DELETE FROM placeholders WHERE user_id = ? AND name = ?", [userId, name])).affectedRows > 0;
    },

    async count(userId, name, change) {
        return withTransaction(async (run) => {
            const [row] = await run<{ value: string }[]>("SELECT value FROM placeholders WHERE user_id = ? AND name = ? AND kind = 'count' FOR UPDATE", [userId, name]);
            if (!row) return null;

            const next = "set" in change ? change.set : (Number(row.value) || 0) + change.add;
            await run("UPDATE placeholders SET value = ? WHERE user_id = ? AND name = ?", [String(next), userId, name]);

            return next;
        });
    },

    async quotes(userId) {
        return query<IQuote[]>("SELECT id, text, added_at AS addedAt FROM quotes WHERE user_id = ? ORDER BY id", [userId]);
    },

    async addQuote(userId, text, now) {
        return withTransaction<number | "full">(async (run) => {
            await lock(run, userId);

            const [{ count }] = await run<{ count: number }[]>("SELECT COUNT(*) AS count FROM quotes WHERE user_id = ?", [userId]);
            if (count >= LIMITS.quotes) return "full";

            await run("INSERT INTO quotes (user_id, text, added_at) VALUES (?, ?, ?)", [userId, text, now]);

            return count + 1;
        });
    },

    async removeQuote(userId, id) {
        return (await query<{ affectedRows: number }>("DELETE FROM quotes WHERE id = ? AND user_id = ?", [id, userId])).affectedRows > 0;
    },
};

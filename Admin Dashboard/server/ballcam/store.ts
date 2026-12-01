import { BALLCAM_KEEP_MS, BALLCAM_LIMITS, BALLCAM_LIMIT_KEYS, BALLCAM_MODES, BALLCAM_SEATS, entryOf, stateOf, type BallcamKind, type BallcamLimits, type IBallcamPerson, type IBallcamPulse, type IBallcamRole, type IBallcamSettings, type IBallcamStreamer } from "../../shared/ballcam.ts";
import type { IConfig } from "../config.ts";
import { DatabaseUnavailable, databaseReady, query, withTransaction, type TransactionQuery } from "../db.ts";
import { PublicError } from "../errors.ts";

/**
 * Die Datenbank von Ballcam (TWITCH_DATABASE_NAME), auf demselben
 * MariaDB-Server mit denselben Zugangsdaten. Tabellen mit vollem Namen, ein
 * zweiter Pool ist nicht nötig. Gelesen werden nie Tokens, Schlüssel oder
 * Daten von Zuschauern. Angelegt werden die Tabellen von Ballcam selbst.
 */

const MISSING = new Set(["ER_NO_SUCH_TABLE", "ER_BAD_DB_ERROR", "ER_BAD_FIELD_ERROR", "ER_TABLEACCESS_DENIED_ERROR", "ER_DBACCESS_DENIED_ERROR"]);

/** Die Datenbank von Ballcam ist nicht da, zu alt oder nicht lesbar. Der Rest des Admin Dashboards läuft weiter. */
export class BallcamUnavailable extends PublicError {
    constructor(database: string) {
        super(503, `Ballcam ist hier noch nicht eingerichtet: Die Datenbank ${database} fehlt, ist älter oder das Admin Dashboard darf sie nicht lesen. Starte Ballcam einmal in der neuen Fassung. Sonst hilft das README unter „Ballcam“.`);
    }
}

export interface IBallcamData {
    readonly pulse: IBallcamPulse | null;
    readonly settings: IBallcamSettings | null;
    /** Auf diesem Server prüft Ballcam die Rollen. */
    readonly guildId: string | null;
    readonly saved: { readonly by: string | null; readonly at: number } | null;
    readonly streamers: readonly IBallcamStreamer[];
    readonly people: readonly Omit<IBallcamPerson, "avatar">[];
    readonly seatsUsed: number;
}

type Table = "streamers" | "sessions" | "beta_settings" | "beta_people" | "heartbeat";

function parse(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

const object = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

function toRoles(value: unknown): readonly IBallcamRole[] {
    return Array.isArray(value) ? value.map(object).flatMap(({ id, name }) => (typeof id === "string" && typeof name === "string" ? [{ id, name }] : [])) : [];
}

/** Fehlt eine Grenze, gilt die aus base. */
function toLimits(value: unknown, base: BallcamLimits | null): BallcamLimits {
    const given = object(value);

    return Object.fromEntries(
        BALLCAM_LIMIT_KEYS.map((key) => {
            const { min, max } = BALLCAM_LIMITS[key];
            const wanted = given[key];

            return [key, typeof wanted === "number" && Number.isInteger(wanted) && wanted >= min && wanted <= max ? wanted : (base?.[key] ?? min)];
        })
    ) as BallcamLimits;
}

interface IStreamerRow {
    readonly user_id: string;
    readonly login: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly chat_on: number;
    readonly discord_id: string | null;
    readonly discord_name: string | null;
    readonly access_ok: number;
    readonly access_role: string | null;
    readonly paused_at: number | null;
    readonly held_at: number | null;
    readonly held_by: string | null;
    readonly epic_linked_at: number | null;
    readonly epic_name: string | null;
    readonly created_at: number;
    readonly last_login_at: number;
    readonly live: number;
    readonly seen_at: number | null;
}

interface IPersonRow {
    readonly id: number;
    readonly kind: BallcamKind;
    readonly discord_id: string | null;
    readonly twitch_id: string | null;
    readonly name: string;
    readonly note: string;
    readonly by_name: string;
    readonly at: number;
}

interface IPulseRow {
    readonly at: number;
    readonly started_at: number;
    readonly version: string;
    readonly settings: string;
    readonly bot_login: string | null;
    readonly twitch_ok: number;
    readonly prime_ok: number | null;
    readonly mods: string;
}

interface ISettingsRow {
    readonly mode: string;
    readonly seats: number;
    readonly roles: string;
    readonly limits: string;
    readonly updated_by: string | null;
    readonly updated_at: number;
}

const toSettings = (row: ISettingsRow, base: IBallcamSettings | null): IBallcamSettings => ({
    mode: BALLCAM_MODES.find((one) => one === row.mode) ?? "closed",
    seats: row.seats,
    roles: toRoles(parse(row.roles)),
    limits: toLimits(parse(row.limits), base?.limits ?? null),
});

const toPerson = (row: IPersonRow): Omit<IBallcamPerson, "avatar"> => ({ id: row.id, kind: row.kind, discordId: row.discord_id, twitchId: row.twitch_id, name: row.name, note: row.note, byName: row.by_name, at: row.at });

export function createBallcam(config: Pick<IConfig, "database">) {
    const database = config.database?.twitchName ?? "rlnexus_twitch";
    const table = (name: Table): string => `\`${database}\`.${name}`;

    /** Übersetzt, was heißt: Diese Datenbank ist so nicht zu gebrauchen. */
    async function guarded<T>(run: () => Promise<T>): Promise<T> {
        if (!databaseReady()) throw new DatabaseUnavailable();

        try {
            return await run();
        } catch (error) {
            const code = String((error as { code?: unknown }).code);

            if (MISSING.has(code)) throw new BallcamUnavailable(database);
            if (code === "ER_LOCK_DEADLOCK") throw new PublicError(409, "Gerade hat jemand anderes gespeichert. Versuch es noch einmal.");
            throw error;
        }
    }

    /** Eine Änderung nach der anderen: Die Zeile des Herzschlags gibt es, sobald Ballcam einmal lief, sie dient als Schloss. */
    const alone = <T>(work: (run: TransactionQuery) => Promise<T>): Promise<T> =>
        guarded(() =>
            withTransaction(async (run) => {
                await run(`SELECT 1 FROM ${table("heartbeat")} WHERE id = 1 FOR UPDATE`);

                return work(run);
            })
        );

    /** Solange jemand gesperrt ist, ruhen die 90 Tage. Danach fangen sie von vorn an, sonst löschte Ballcam das Konto gleich. */
    const restart = (run: TransactionQuery, block: Pick<IPersonRow, "discord_id" | "twitch_id">, now: number): Promise<unknown> =>
        run(`UPDATE ${table("streamers")} SET paused_at = IF(paused_at IS NULL, NULL, ?), held_at = IF(held_at IS NULL, NULL, ?) WHERE user_id = ? OR discord_id = ?`, [now, now, block.twitch_id, block.discord_id]);

    const changed = async (sql: string, values: readonly unknown[]): Promise<boolean> => guarded(async () => (await query<{ affectedRows: number }>(sql, values)).affectedRows > 0);

    return {
        async read(): Promise<IBallcamData> {
            return guarded(async () => {
                const [pulses, settings, people, streamers] = await Promise.all([
                    query<IPulseRow[]>(`SELECT at, started_at, version, settings, bot_login, twitch_ok, prime_ok, mods FROM ${table("heartbeat")} WHERE id = 1`),
                    query<ISettingsRow[]>(`SELECT mode, seats, roles, limits, updated_by, updated_at FROM ${table("beta_settings")} WHERE id = 1`),
                    query<IPersonRow[]>(`SELECT id, kind, discord_id, twitch_id, name, note, by_name, at FROM ${table("beta_people")} ORDER BY at DESC, id DESC`),
                    // „0“ ist der Streamer der Demo.
                    query<IStreamerRow[]>(
                        `SELECT s.user_id, s.login, s.name, s.avatar, s.chat_on, s.discord_id, s.discord_name, s.access_ok, s.access_role, s.paused_at, s.held_at, s.held_by, s.epic_linked_at, s.epic_name, s.created_at, s.last_login_at,
                            EXISTS (SELECT 1 FROM ${table("sessions")} o WHERE o.user_id = s.user_id AND o.ended_at IS NULL) AS live,
                            (SELECT MAX(o.last_seen_at) FROM ${table("sessions")} o WHERE o.user_id = s.user_id) AS seen_at
                         FROM ${table("streamers")} s WHERE s.user_id <> '0' ORDER BY s.name`
                    ),
                ]);
                const [pulse] = pulses;
                const [row] = settings;
                // Was Ballcam zuletzt als gültig gemeldet hat. Ohne eigene Zeile ist das, was in seiner .env steht.
                const reported = pulse ? object(parse(pulse.settings)) : null;
                const base = reported ? { mode: BALLCAM_MODES.find((one) => one === reported.mode) ?? "closed", seats: Math.min(BALLCAM_SEATS, Number(reported.seats) || 1), roles: toRoles(reported.roles), limits: toLimits(reported.limits, null) } : null;
                const current: IBallcamSettings | null = row ? toSettings(row, base) : base;
                const mods = pulse ? parse(pulse.mods) : [];
                const all = people.map(toPerson);

                const list = streamers.map((one): IBallcamStreamer => {
                    const standing = { id: one.user_id, discordId: one.discord_id, accessOk: one.access_ok === 1, pausedAt: one.paused_at, heldAt: one.held_at };
                    const state = stateOf(standing, all, current?.mode ?? "closed");
                    const entry = entryOf(standing, all);
                    const since = state === "held" ? one.held_at : state === "paused" ? one.paused_at : null;

                    return {
                        id: one.user_id,
                        login: one.login,
                        name: one.name,
                        avatar: one.avatar,
                        discordId: one.discord_id,
                        discordName: one.discord_name,
                        state,
                        access: entry?.kind === "allowed" ? "von Hand" : one.access_role,
                        note: entry && entry.note !== "" ? entry.note : null,
                        since,
                        heldBy: state === "held" ? one.held_by : null,
                        deleteAt: since === null ? null : since + BALLCAM_KEEP_MS,
                        epic: one.epic_linked_at === null ? null : (one.epic_name ?? "verbunden"),
                        bot: one.chat_on !== 1 ? "off" : Array.isArray(mods) && mods.includes(one.user_id) ? "mod" : "on",
                        live: one.live === 1,
                        lastAt: Math.max(one.last_login_at, one.seen_at ?? 0),
                        createdAt: one.created_at,
                    };
                });

                return {
                    pulse: pulse ? { at: pulse.at, startedAt: pulse.started_at, version: pulse.version, botLogin: pulse.bot_login, twitchOk: pulse.twitch_ok === 1, primeOk: pulse.prime_ok === null ? null : pulse.prime_ok === 1 } : null,
                    settings: current,
                    guildId: typeof reported?.guildId === "string" ? reported.guildId : null,
                    saved: row ? { by: row.updated_by, at: row.updated_at } : null,
                    streamers: list,
                    people: all,
                    // Wie Ballcam zählt: Pausierte, Angehaltene und Gesperrte belegen keinen Platz.
                    seatsUsed: streamers.filter((one, index) => one.paused_at === null && one.held_at === null && list[index].state !== "blocked").length,
                };
            });
        },

        /**
         * Ändert die Einstellungen und gibt den Stand davor und danach zurück. base gilt, solange hier noch nie
         * gespeichert wurde. Ändert sich nichts, bleibt auch das so.
         */
        async changeSettings(base: IBallcamSettings, merge: (current: IBallcamSettings) => IBallcamSettings, by: string, now: number): Promise<{ readonly before: IBallcamSettings; readonly after: IBallcamSettings }> {
            return alone(async (run) => {
                const [row] = await run<ISettingsRow[]>(`SELECT mode, seats, roles, limits, updated_by, updated_at FROM ${table("beta_settings")} WHERE id = 1 FOR UPDATE`);
                const before = row ? toSettings(row, base) : base;
                const after = merge(before);
                const { mode, seats, roles, limits } = after;

                if (JSON.stringify(after) === JSON.stringify(before)) return { before, after };

                await run(
                    `INSERT INTO ${table("beta_settings")} (id, mode, seats, roles, limits, updated_by, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE mode = VALUES(mode), seats = VALUES(seats), roles = VALUES(roles), limits = VALUES(limits), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
                    [mode, seats, JSON.stringify(roles), JSON.stringify(limits), by.slice(0, 100), now]
                );
                // Bei „Offen“ war die Pause außer Kraft. Ihre 90 Tage fangen jetzt erst an.
                if (before.mode === "open" && mode !== "open") await run(`UPDATE ${table("streamers")} SET paused_at = ? WHERE paused_at IS NOT NULL`, [now]);

                return { before, after };
            });
        },

        /** Freigeben oder sperren. Was es zu dieser Person schon gab, geht darin auf. Zurück kommt, ob dabei eine Sperre fiel. */
        async savePerson(person: { readonly kind: BallcamKind; readonly discordId: string | null; readonly twitchId: string | null; readonly name: string; readonly note: string }, by: string, now: number): Promise<{ readonly unblocked: boolean }> {
            const { kind, discordId, name, note } = person;

            return alone(async (run) => {
                const match = "(discord_id IS NOT NULL AND discord_id = ?) OR (twitch_id IS NOT NULL AND twitch_id = ?)";
                const old = await run<IPersonRow[]>(`SELECT id, kind, discord_id, twitch_id, name, note, by_name, at FROM ${table("beta_people")} WHERE ${match}`, [discordId, person.twitchId]);
                const blocks = old.filter((one) => one.kind === "blocked");
                // Das Konto kann schon gelöscht sein, der gesperrte Kanal soll es trotzdem bleiben.
                const twitchId = kind === "blocked" ? (person.twitchId ?? blocks.find((one) => one.twitch_id !== null)?.twitch_id ?? null) : null;

                if (kind === "allowed") for (const block of blocks) await restart(run, block, now);

                await run(`DELETE FROM ${table("beta_people")} WHERE ${match}`, [discordId, twitchId ?? person.twitchId]);
                await run(`INSERT INTO ${table("beta_people")} (kind, discord_id, twitch_id, name, note, by_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [kind, discordId, twitchId, name.slice(0, 64), note, by.slice(0, 100), now]);

                return { unblocked: kind === "allowed" && blocks.length > 0 };
            });
        },

        async person(id: number): Promise<Omit<IBallcamPerson, "avatar"> | null> {
            const [row] = await guarded(() => query<IPersonRow[]>(`SELECT id, kind, discord_id, twitch_id, name, note, by_name, at FROM ${table("beta_people")} WHERE id = ?`, [id]));

            return row ? toPerson(row) : null;
        },

        async removePerson(id: number, now: number): Promise<boolean> {
            return alone(async (run) => {
                const [row] = await run<IPersonRow[]>(`SELECT id, kind, discord_id, twitch_id, name, note, by_name, at FROM ${table("beta_people")} WHERE id = ?`, [id]);
                if (!row) return false;

                if (row.kind === "blocked") await restart(run, row, now);
                await run(`DELETE FROM ${table("beta_people")} WHERE id = ?`, [id]);

                return true;
            });
        },

        /** Nur wer noch nicht angehalten ist. */
        hold: (userId: string, by: string, now: number): Promise<boolean> => changed(`UPDATE ${table("streamers")} SET held_at = ?, held_by = ? WHERE user_id = ? AND held_at IS NULL`, [now, by.slice(0, 100), userId]),

        resume: (userId: string): Promise<boolean> => changed(`UPDATE ${table("streamers")} SET held_at = NULL, held_by = NULL WHERE user_id = ? AND held_at IS NOT NULL`, [userId]),

        /** Das Konto mit allem, was daran hängt. Ballcam merkt es spätestens nach 15 Sekunden. */
        removeStreamer: (userId: string): Promise<boolean> => changed(`DELETE FROM ${table("streamers")} WHERE user_id = ?`, [userId]),
    };
}

export type Ballcam = ReturnType<typeof createBallcam>;

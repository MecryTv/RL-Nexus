import { readFileSync } from "node:fs";
import type { ILimits } from "../shared/api.ts";
import { forget } from "./activity.ts";
import { BETA_MODES, accessMark, type BetaMode, type IBetaPerson } from "./auth/access.ts";
import type { IBetaRole, IConfig } from "./config.ts";
import { query } from "./db.ts";
import { publish } from "./events.ts";
import { ADJUSTABLE, LIMITS, limits, type LimitKey } from "./limits.ts";

/**
 * Was das Admin Dashboard zur Beta einstellt. Alle 15 Sekunden nachsehen und
 * übernehmen: Art, Plätze, Rollen, Grenzen, Leute von Hand, angehaltene
 * Streamer. Dabei schreibt Ballcam auf, dass es läuft und was gilt.
 */

const EVERY = 15_000;
const LOG_EVERY = 60 * 60_000;
const SEATS_MAX = 500;
const SNOWFLAKE = /^\d{17,20}$/;

export interface IRawSettings {
    readonly mode: string;
    readonly seats: number;
    /** JSON. */
    readonly roles: string;
    /** JSON. */
    readonly limits: string;
}

export interface ISettings {
    readonly mode: BetaMode;
    readonly seats: number;
    readonly roles: readonly IBetaRole[];
    readonly limits: Partial<ILimits>;
}

export interface IBetaLoad {
    readonly settings: IRawSettings | null;
    readonly people: readonly IBetaPerson[];
    /** Alle Streamer und seit wann sie angehalten sind. */
    readonly held: ReadonlyMap<string, number | null>;
    /** Der Fingerabdruck aus dem letzten Herzschlag, null vor dem ersten. */
    readonly mark?: string | null;
}

export interface IBeat {
    readonly at: number;
    readonly startedAt: number;
    readonly version: string;
    /** Was gerade gilt. */
    readonly settings: { readonly mode: BetaMode; readonly seats: number; readonly roles: readonly IBetaRole[]; readonly limits: ILimits; readonly guildId: string; readonly mark: string };
    readonly botLogin: string | null;
    readonly twitchOk: boolean;
    readonly primeOk: boolean | null;
    /** Kanäle, in denen der Bot Moderator ist. */
    readonly mods: readonly string[];
}

export interface IBetaDeps {
    now(): number;
    load(): Promise<IBetaLoad>;
    beat(beat: IBeat): Promise<void>;
    info(): Pick<IBeat, "botLogin" | "twitchOk" | "primeOk" | "mods">;
    /** Alle gleich nachprüfen, weil sich geändert hat, wer darf. */
    recheck(): void;
    log(line: string): void;
}

function parse(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

const isRole = (value: unknown): value is IBetaRole => {
    const { id, name } = (value ?? {}) as { id?: unknown; name?: unknown };

    return typeof id === "string" && SNOWFLAKE.test(id) && typeof name === "string";
};

/** null: so nicht zu gebrauchen, dann bleibt der alte Stand. */
export function readSettings(raw: IRawSettings): ISettings | null {
    const roles = parse(raw.roles);
    const wanted = parse(raw.limits);
    const mode = BETA_MODES.find((one) => one === raw.mode);

    if (!mode || !Number.isInteger(raw.seats) || raw.seats < 1 || raw.seats > SEATS_MAX) return null;
    if (!Array.isArray(roles) || !roles.every(isRole) || typeof wanted !== "object" || wanted === null) return null;

    const valid = Object.entries(wanted).filter(([key, value]) => {
        if (!Object.hasOwn(ADJUSTABLE, key)) return false;
        const [min, max] = ADJUSTABLE[key as LimitKey];

        return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
    });

    return { mode, seats: raw.seats, roles: roles.map(({ id, name }) => ({ id, name })), limits: Object.fromEntries(valid) as Partial<ILimits> };
}

interface IStart {
    readonly mode: BetaMode;
    readonly seats: number;
    readonly roles: readonly IBetaRole[];
    readonly limits: ILimits;
}

/** Übernimmt die Einstellungen, ohne Zeile gilt der Anfang. Zurück kommt, ob sich geändert hat, wer darf. */
export function applySettings({ beta }: Pick<IConfig, "beta">, start: IStart, settings: ISettings | null): boolean {
    const { mode, seats, roles } = settings ?? start;
    const changed = beta.mode !== mode || JSON.stringify(beta.roles) !== JSON.stringify(roles);

    Object.assign(beta, { mode, seats, roles });
    Object.assign(LIMITS, start.limits, settings?.limits);

    return changed;
}

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

export function createBeta(config: Pick<IConfig, "beta">, deps: IBetaDeps): { start(): Promise<void>; tick(): Promise<void> } {
    const { beta } = config;
    const start: IStart = { mode: beta.mode, seats: beta.seats, roles: beta.roles, limits: limits() };
    const startedAt = deps.now();

    let held: ReadonlyMap<string, number | null> | null = null;
    let logged = -Infinity;

    function apply(load: IBetaLoad): void {
        const settings = load.settings === null ? null : readSettings(load.settings);
        const before = { limits: JSON.stringify(limits()), people: JSON.stringify(beta.people) };

        // Unlesbar: Der alte Stand bleibt.
        const access = load.settings !== null && settings === null ? false : applySettings(config, start, settings);
        const people = JSON.stringify(load.people) !== before.people;

        beta.people = load.people;

        const known = held;
        held = load.held;

        // Beim ersten Mal ist noch niemand verbunden. Hat sich, während Ballcam aus war, geändert, wer darf, wird nachgeprüft.
        if (known === null) {
            if (load.mark && load.mark !== accessMark(beta)) deps.recheck();
            return;
        }

        const all = access || people || JSON.stringify(limits()) !== before.limits;

        for (const [userId, at] of known) {
            if (!load.held.has(userId)) forget(userId);
            else if (all || load.held.get(userId) !== at) publish(userId, "me");
        }

        if (access || people) deps.recheck();
    }

    const beat = (): Promise<void> => deps.beat({ at: deps.now(), startedAt, version, settings: { mode: beta.mode, seats: beta.seats, roles: beta.roles, limits: limits(), guildId: beta.guildId, mark: accessMark(beta) }, ...deps.info() });

    return {
        /** Beim Start: Lässt sich nichts lesen, startet Ballcam nicht, sonst gälte keine Sperre. */
        async start() {
            apply(await deps.load());
            await beat().catch((error: unknown) => deps.log(`Herzschlag: ${error instanceof Error ? error.message : String(error)}`));
        },

        async tick() {
            try {
                apply(await deps.load());
                await beat();
            } catch (error) {
                if (deps.now() - logged < LOG_EVERY) return;

                logged = deps.now();
                deps.log(`Beta-Einstellungen: ${error instanceof Error ? error.message : String(error)}`);
            }
        },
    };
}

export const databaseBeta: Pick<IBetaDeps, "load" | "beat"> = {
    async load() {
        const [settings, people, streamers, pulse] = await Promise.all([
            query<IRawSettings[]>("SELECT mode, seats, roles, limits FROM beta_settings WHERE id = 1"),
            query<{ kind: IBetaPerson["kind"]; discord_id: string | null; twitch_id: string | null }[]>("SELECT kind, discord_id, twitch_id FROM beta_people ORDER BY id"),
            query<{ user_id: string; held_at: number | null }[]>("SELECT user_id, held_at FROM streamers"),
            query<{ settings: string }[]>("SELECT settings FROM heartbeat WHERE id = 1"),
        ]);
        const mark = (parse(pulse[0]?.settings ?? "null") as { mark?: unknown } | null)?.mark;

        return {
            settings: settings[0] ?? null,
            people: people.map((one) => ({ kind: one.kind, discordId: one.discord_id, twitchId: one.twitch_id })),
            held: new Map(streamers.map((one) => [one.user_id, one.held_at])),
            mark: typeof mark === "string" ? mark : null,
        };
    },

    async beat({ at, startedAt, version: running, settings, botLogin, twitchOk, primeOk, mods }) {
        await query(
            `INSERT INTO heartbeat (id, at, started_at, version, settings, bot_login, twitch_ok, prime_ok, mods) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE at = VALUES(at), started_at = VALUES(started_at), version = VALUES(version), settings = VALUES(settings),
                bot_login = VALUES(bot_login), twitch_ok = VALUES(twitch_ok), prime_ok = VALUES(prime_ok), mods = VALUES(mods)`,
            [at, startedAt, running, JSON.stringify(settings), botLogin, twitchOk ? 1 : 0, primeOk === null ? null : primeOk ? 1 : 0, JSON.stringify(mods)]
        );
    },
};

/** Zurück kommt, womit es endet. */
export function runBeta(beta: { tick(): Promise<void> }): () => void {
    const timer = setInterval(() => void beta.tick(), EVERY);

    return () => clearInterval(timer);
}

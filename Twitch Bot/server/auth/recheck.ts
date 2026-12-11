import { forget } from "../activity.ts";
import type { IConfig } from "../config.ts";
import { query } from "../db.ts";
import { publish } from "../events.ts";
import { open, seal } from "../session.ts";
import { isAllowed, isBlocked, judge, stillCounts, type Verdict } from "./access.ts";
import type { IDiscordApi } from "./discord.ts";
import { listStreamers, type IStreamer } from "./store.ts";

/**
 * Damit eine weggenommene Rolle wirkt: alle sechs Stunden nachsehen. Fehlt sie,
 * pausieren Zugang, Tracking, Chat und Overlay sofort, die Daten bleiben 90 Tage.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const EVERY = 6 * HOUR;
/** So lange darf Discord unerreichbar oder die Verbindung getrennt sein. */
const GRACE = 7 * DAY;
const KEEP = 90 * DAY;
/** Zwischen zwei Streamern, damit Discord nicht bremst. */
const GAP = 1_000;
const ROUND = 10 * 60_000;

export interface INextStep {
    readonly accessOk: boolean;
    readonly pausedAt: number | null;
    readonly remove: boolean;
}

/** revoked: bei Discord getrennt, das lässt sich nicht von „hat nie“ unterscheiden, zählt also wie nicht erreichbar. */
export function nextStep(streamer: IStreamer, result: Verdict | "unreachable" | "revoked", now: number): INextStep {
    if (typeof result === "object" && result.ok) return { accessOk: true, pausedAt: null, remove: false };

    const pausedAt = streamer.pausedAt ?? (typeof result === "object" || now - (streamer.accessCheckedAt ?? 0) >= GRACE ? now : null);

    if (pausedAt === null) return { accessOk: streamer.accessOk, pausedAt: null, remove: false };

    return { accessOk: false, pausedAt, remove: now - pausedAt >= KEEP };
}

export interface ISavedAccess {
    readonly accessOk: boolean;
    readonly pausedAt: number | null;
    /** null: den alten Zeitpunkt behalten. */
    readonly checkedAt: number | null;
    /** Versiegelt, null: den alten behalten. */
    readonly refresh: string | null;
    /** Worüber der Zugang kommt, null: den alten behalten. */
    readonly role: string | null;
}

export interface IRecheckDeps {
    now(): number;
    wait(ms: number): Promise<void>;
    list(): Promise<readonly IStreamer[]>;
    readonly discord: Pick<IDiscordApi, "refresh" | "member">;
    /** was: der versiegelte Schlüssel beim Lesen. Hat sich jemand währenddessen neu angemeldet, gilt seine Anmeldung. */
    save(userId: string, state: ISavedAccess, was: string | null): Promise<void>;
    /** Löscht nur, wenn sich seit dem Lesen nichts geändert hat und niemand von Hand eingetragen ist. */
    remove(streamer: IStreamer): Promise<void>;
}

async function recheck(config: IConfig, deps: IRecheckDeps, streamer: IStreamer): Promise<void> {
    // Gesperrte bleiben, wie sie sind, bis jemand sie löscht. Angehaltene behalten ihre Daten 90 Tage.
    if (isBlocked(config.beta, streamer.discordId, streamer.userId)) return;

    if (streamer.heldAt !== null) {
        if (deps.now() - streamer.heldAt < KEEP) return;

        await deps.remove(streamer);
        forget(streamer.userId);
        return;
    }

    // Offen: Eine Pause gilt nicht, also läuft auch ihre Frist nicht. Kommt Closed zurück, beginnt sie neu.
    if (config.beta.mode === "open") {
        if (streamer.accessOk && streamer.pausedAt === null) return;

        await deps.save(streamer.userId, { accessOk: true, pausedAt: null, checkedAt: null, refresh: null, role: null }, streamer.discordRefresh);
        publish(streamer.userId, "me");
        return;
    }

    // Geschlossen: Wer ohne Discord dazukam, bleibt. Prüfen ließe er sich ohnehin nicht.
    if (config.beta.mode === "locked" && streamer.discordId === null) return;

    const token = streamer.discordRefresh ? open<string>(streamer.discordRefresh, config.sessionSecret) : null;

    let result: Verdict | "unreachable" | "revoked" = "revoked";
    let refresh: string | null = null;

    if (token) {
        try {
            const tokens = await deps.discord.refresh(token);

            if (tokens) {
                // Ab hier gilt der alte Schlüssel nicht mehr. Scheitert member, muss der neue trotzdem bleiben.
                refresh = seal(tokens.refresh, config.sessionSecret);
                result = judge(await deps.discord.member(tokens.access), config.beta);
            }
        } catch {
            result = "unreachable";
        }
    }

    // Die Freigabe oder Rolle, über die der Zugang kam, gibt es nicht mehr: Dafür braucht es Discord nicht.
    if (typeof result !== "object" && stillCounts(streamer, config.beta) === false) result = { ok: false, reason: "role" };

    // Von Hand freigegeben heißt: drin, auch wenn Discord schweigt.
    const next = isAllowed(config.beta, streamer.discordId) ? { accessOk: true, pausedAt: null, remove: false } : nextStep(streamer, result, deps.now());

    if (next.remove) {
        await deps.remove(streamer);
        forget(streamer.userId);
        return;
    }

    const checkedAt = typeof result === "object" ? deps.now() : null;
    const changed = refresh !== null || checkedAt !== null || next.accessOk !== streamer.accessOk || next.pausedAt !== streamer.pausedAt;

    if (changed) await deps.save(streamer.userId, { accessOk: next.accessOk, pausedAt: next.pausedAt, checkedAt, refresh, role: typeof result === "object" && result.ok ? result.role : null }, streamer.discordRefresh);
    // Das offene Dashboard geht zur Anmeldung, das Overlay blendet aus.
    if (next.pausedAt !== streamer.pausedAt) publish(streamer.userId, "me");
}

/** all: auch wer gerade erst dran war, weil sich geändert hat, wer darf. */
export async function recheckRound(config: IConfig, deps: IRecheckDeps, all = false): Promise<void> {
    const due = (await deps.list()).filter((streamer) => all || deps.now() - (streamer.accessCheckedAt ?? 0) >= EVERY);

    for (const [index, streamer] of due.entries()) {
        if (index > 0) await deps.wait(GAP);

        try {
            await recheck(config, deps, streamer);
        } catch (error) {
            console.error(`❌ Zugang nachprüfen: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

export function databaseRecheck(discord: Pick<IDiscordApi, "refresh" | "member">): IRecheckDeps {
    return {
        now: Date.now,
        wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        list: listStreamers,
        discord,
        async save(userId, state, was) {
            await query(
                `UPDATE streamers SET access_ok = ?, access_role = COALESCE(?, access_role), paused_at = ?, access_checked_at = COALESCE(?, access_checked_at), discord_refresh = COALESCE(?, discord_refresh)
                 WHERE user_id = ? AND discord_refresh <=> ?`,
                [state.accessOk ? 1 : 0, state.role, state.pausedAt, state.checkedAt, state.refresh, userId, was]
            );
        },
        async remove({ userId, discordRefresh, pausedAt, heldAt }) {
            // Neu angemeldet, fortgesetzt, entsperrt oder von Hand eingetragen: Dann gilt der neue Stand.
            await query(
                `DELETE FROM streamers WHERE user_id = ? AND discord_refresh <=> ? AND paused_at <=> ? AND held_at <=> ?
                    AND NOT EXISTS (SELECT 1 FROM beta_people p WHERE p.twitch_id = streamers.user_id OR p.discord_id = streamers.discord_id)`,
                [userId, discordRefresh, pausedAt, heldAt]
            );
        },
    };
}

/** Alle zehn Minuten schauen, wer dran ist. all prüft sofort alle. */
export function startRecheck(config: IConfig, deps: IRecheckDeps): { all(): void; stop(): void } {
    let running = false;
    /** Kam während einer Runde noch „alle“? */
    let again = false;

    const round = async (all: boolean): Promise<void> => {
        if (running) {
            again ||= all;

            return;
        }

        running = true;

        try {
            await recheckRound(config, deps, all);
        } catch (error) {
            console.error(`❌ Zugang nachprüfen: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            running = false;
        }

        if (!again) return;
        again = false;
        await round(true);
    };

    const timer = setInterval(() => void round(false), ROUND);
    void round(false);

    return { all: () => void round(true), stop: () => clearInterval(timer) };
}

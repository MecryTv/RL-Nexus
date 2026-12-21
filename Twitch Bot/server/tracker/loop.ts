import type { ISkill, PlaylistKey } from "../../shared/ranks.ts";
import type { IStreamer } from "../auth/store.ts";
import { PrimeError, type IPrime } from "../prime/client.ts";
import type { ILive } from "../twitch/helix.ts";
import { compare, type IMatch } from "./compare.ts";
import { sessionStep } from "./session.ts";
import type { IOpenSession, ITrackerStore } from "./store.ts";

/**
 * Der Minutentakt: wer ist live, welche Session läuft, was hat Prime Neues.
 * Alles, was vergleicht und speichert, läuft nacheinander (lock), damit ein
 * Abruf auf Wunsch dasselbe Spiel nicht ein zweites Mal zählt.
 */

/** Die Kategorie Rocket League, falls Twitch sie beim Start nicht nennt. */
export const RL_GAME_ID = "30921";

/** So viele Takte Pause, wenn Prime überlastet ist. */
const BUSY_TICKS = 2;
const REFRESH_EVERY = 10 * 60_000;
const LOG_EVERY = 60 * 60_000;

export type TrackerEvent =
    | { readonly kind: "win" | "loss" | "up" | "down"; readonly playlist: PlaylistKey; readonly before: ISkill; readonly after: ISkill; readonly at: number }
    | { readonly kind: "start" | "end" | "state" };

export interface ITrackerDeps {
    readonly prime: Pick<IPrime, "skills">;
    /** Nur wer live ist, Schlüssel ist die Twitch-ID. */
    live(ids: readonly string[]): Promise<Map<string, ILive>>;
    readonly gameId: string;
    /** So lange darf ein Stream weg sein. Nur die Demo ändert das. */
    readonly gap?: number;
    readonly store: ITrackerStore;
    allowed(streamer: IStreamer): boolean;
    now(): number;
    emit(userId: string, event: TrackerEvent): void;
    log(line: string): void;
}

export interface ITracker {
    tick(): Promise<void>;
    /** Ränge sofort holen, höchstens alle 10 Minuten je Epic-Konto. */
    refresh(userId: string): Promise<void>;
    live(userId: string): ILive | null;
    /** Hat Twitch im letzten Takt geantwortet? */
    twitchOk(): boolean;
    /** Hat Prime zuletzt geantwortet? null: noch nicht gefragt. */
    primeOk(): boolean | null;
    /** Die Kategorie, die als Rocket League zählt. */
    readonly gameId: string;
}

export function createTracker(deps: ITrackerDeps): ITracker {
    let streams = new Map<string, ILive>();
    let twitchOk = true;
    let primeOk: boolean | null = null;
    let ticking = false;
    let skip = 0;
    let queue: Promise<unknown> = Promise.resolve();

    const logged = new Map<string, number>();
    const refreshed = new Map<string, number>();

    function lock<T>(run: () => Promise<T>): Promise<T> {
        const next = queue.then(run);
        queue = next.catch(() => undefined);

        return next;
    }

    /** Dieselbe Störung höchstens einmal je Stunde. */
    function log(key: string, error: unknown): void {
        const now = deps.now();
        if (now - (logged.get(key) ?? -Infinity) < LOG_EVERY) return;

        logged.set(key, now);
        deps.log(`${key}: ${error instanceof Error ? error.message : String(error)}`);
    }

    async function ask(epicIds: readonly string[]): Promise<Map<string, readonly ISkill[]>> {
        const skills = await deps.prime.skills(epicIds);
        primeOk = true;

        return skills;
    }

    function primeFailed(error: unknown): void {
        primeOk = false;
        if (error instanceof PrimeError && error.type === "Busy") skip = BUSY_TICKS;

        log(error instanceof PrimeError ? `Rangabfrage (${error.type})` : "Rangabfrage", error);
    }

    /** Öffnet, verlängert und schließt die Sessions. Zurück kommen die, die danach offen sind. */
    async function updateSessions(people: readonly IStreamer[], before: ReadonlyMap<string, ILive>, now: number): Promise<Map<string, IOpenSession>> {
        const open = new Map((await deps.store.sessions()).map((session) => [session.userId, session]));
        const seen: number[] = [];

        // Auch Sessions von Leuten, die nicht mehr beobachtet werden: Sie laufen nach der Frist aus.
        const one = async (userId: string): Promise<void> => {
            const session = open.get(userId) ?? null;
            const live = streams.get(userId) ?? null;
            const step = sessionStep(session, live, now, deps.gap);

            if (step.kind === "seen" && session) seen.push(session.id);

            // Andere Kategorie, kurz weg oder wieder da: Das Overlay blendet danach ein oder aus.
            if ((step.kind === "seen" || step.kind === "none") && before.get(userId)?.gameId !== live?.gameId) deps.emit(userId, { kind: "state" });

            if ((step.kind === "close" || step.kind === "restart") && session) {
                await deps.store.closeSession(session.id, step.endedAt);
                open.delete(userId);
                deps.emit(userId, { kind: "end" });
            }

            if ((step.kind === "open" || step.kind === "restart") && live) {
                const id = await deps.store.openSession(userId, live.streamId, step.startedAt, now);

                open.set(userId, { id, userId, startedAt: step.startedAt, lastSeenAt: now });
                deps.emit(userId, { kind: "start" });
            }
        };

        for (const userId of new Set([...people.map((person) => person.userId), ...open.keys()])) {
            try {
                await one(userId);
            } catch (error) {
                // Für diesen Streamer gilt der alte Stand, der nächste Takt versucht es noch einmal.
                const old = before.get(userId);

                if (old) streams.set(userId, old);
                else streams.delete(userId);
                log("Session", error);
            }
        }

        await deps.store.seen(seen, now);

        return open;
    }

    /** Vergleicht mit dem letzten Stand und speichert. Ohne Session nur die Ränge. */
    async function apply(streamer: IStreamer & { readonly epicId: string }, session: IOpenSession | null, skills: readonly ISkill[], known: readonly ISkill[], started: ReadonlySet<PlaylistKey>): Promise<void> {
        const at = deps.now();
        const baseline: ISkill[] = [];
        const matches: IMatch[] = [];
        const events: TrackerEvent[] = [];

        for (const after of session ? skills : []) {
            const before = known.find((one) => one.playlist === after.playlist);

            if (!before || !started.has(after.playlist)) {
                baseline.push(after);
                continue;
            }

            const diff = compare(before, after);

            if (diff.reset) baseline.push(after);
            if (diff.match) matches.push(diff.match);
            if (diff.match?.outcome) events.push({ kind: diff.match.outcome, playlist: after.playlist, before, after, at });
            if (diff.change) events.push({ kind: diff.change, playlist: after.playlist, before, after, at });
        }

        const saved = await deps.store.save({ userId: streamer.userId, epicId: streamer.epicId, sessionId: session?.id ?? null, at, skills, baseline, matches });
        if (!saved) return;

        for (const event of [...events, { kind: "state" } as const]) deps.emit(streamer.userId, event);
    }

    async function poll(people: readonly IStreamer[], open: ReadonlyMap<string, IOpenSession>): Promise<void> {
        const playing = people.filter((one): one is IStreamer & { epicId: string } => one.epicId !== null && streams.get(one.userId)?.gameId === deps.gameId && open.has(one.userId));
        if (playing.length === 0) return;

        let skills: Map<string, readonly ISkill[]>;

        try {
            skills = await ask(playing.map((one) => one.epicId));
        } catch (error) {
            primeFailed(error);

            return;
        }

        const known = await deps.store.known(playing.map((one) => one.userId));
        const started = await deps.store.started(playing.map((one) => open.get(one.userId)!.id));

        for (const one of playing) {
            const own = skills.get(one.epicId);
            const session = open.get(one.userId)!;
            if (!own) continue;

            // Ein Fehler bei einem hält die anderen nicht auf.
            await apply(one, session, own, known.get(one.userId) ?? [], started.get(session.id) ?? new Set()).catch((error: unknown) => log("Ränge speichern", error));
        }
    }

    async function run(): Promise<void> {
        const people = (await deps.store.streamers()).filter((one) => deps.allowed(one));

        const before = streams;

        try {
            streams = people.length > 0 ? await deps.live(people.map((one) => one.userId)) : new Map();
            twitchOk = true;
        } catch (error) {
            // Ohne Antwort weiß niemand, wer live ist: lieber alles stehen lassen.
            twitchOk = false;
            log("Twitch", error);

            return;
        }

        for (const one of people) {
            const live = streams.get(one.userId);
            if (live && live.login && (live.login !== one.login || live.name !== one.name)) await deps.store.rename(one.userId, live.login, live.name).catch((error: unknown) => log("Name", error));
        }

        const open = await updateSessions(people, before, deps.now()).catch((error: unknown) => {
            // Sonst ginge verloren, dass sich etwas geändert hat.
            streams = before;
            throw error;
        });

        if (skip > 0) skip -= 1;
        else await poll(people, open);
    }

    return {
        async tick() {
            if (ticking) return;
            ticking = true;

            try {
                await lock(run);
            } catch (error) {
                log("Minutentakt", error);
            } finally {
                ticking = false;
            }
        },

        async refresh(userId) {
            try {
                await lock(async () => {
                    const streamer = (await deps.store.streamers()).find((one) => one.userId === userId);
                    if (!streamer || streamer.epicId === null || !deps.allowed(streamer)) return;

                    const { epicId } = streamer;
                    if (deps.now() - (refreshed.get(epicId) ?? -Infinity) < REFRESH_EVERY) return;
                    refreshed.set(epicId, deps.now());

                    const own = (await ask([epicId])).get(epicId);
                    if (!own) return;

                    const session = (await deps.store.sessions()).find((one) => one.userId === userId) ?? null;
                    const known = (await deps.store.known([userId])).get(userId) ?? [];
                    const started = session ? ((await deps.store.started([session.id])).get(session.id) ?? new Set<PlaylistKey>()) : new Set<PlaylistKey>();

                    await apply({ ...streamer, epicId }, session, own, known, started);
                });
            } catch (error) {
                primeFailed(error);
            }
        },

        live: (userId) => streams.get(userId) ?? null,
        twitchOk: () => twitchOk,
        primeOk: () => primeOk,
        gameId: deps.gameId,
    };
}

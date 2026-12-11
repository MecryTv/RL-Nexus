import { hasAccess } from "../auth/access.ts";
import type { IStreamer } from "../auth/store.ts";
import type { IConfig } from "../config.ts";
import { emitEvent, publish, type Topic } from "../events.ts";
import { LIMITS } from "../limits.ts";
import { PrimeError, createPrime } from "../prime/client.ts";
import { createHelix } from "../twitch/helix.ts";
import { DEMO_GAP, DEMO_TICK, createDemo, onlyDemo } from "./demo.ts";
import { RL_GAME_ID, createTracker, type ITracker, type TrackerEvent } from "./loop.ts";
import { databaseTracker } from "./store.ts";

/** Verdrahtet den Minutentakt mit Twitch, Prime, Datenbank und den offenen Dashboards. */

const EVERY = 60_000;
const DAY = 24 * 60 * 60_000;

const TOPICS: Readonly<Record<TrackerEvent["kind"], readonly Topic[]>> = {
    win: ["activity"],
    loss: ["activity"],
    up: ["activity"],
    down: ["activity"],
    start: ["me", "overview", "streams"],
    end: ["me", "overview", "streams"],
    state: ["me", "overview"],
};

export function relay(userId: string, event: TrackerEvent): void {
    // Erst das Ereignis, dann der neue Stand: So beginnt der Aufstieg mit dem alten Rang auf der Karte.
    emitEvent(userId, event);
    for (const topic of TOPICS[event.kind]) publish(userId, topic);
}

export async function buildTracker(config: IConfig): Promise<ITracker | null> {
    const shared = { allowed: (streamer: IStreamer) => hasAccess(streamer, config), now: Date.now, emit: relay, log: (line: string) => console.error(`❌ ${line}`) };

    if (config.demo) return createTracker({ ...createDemo(Date.now), ...shared, gameId: RL_GAME_ID, gap: DEMO_GAP, store: onlyDemo(databaseTracker) });
    if (!config.twitch) return null;

    const helix = createHelix(config.twitch, fetch);
    const prime = config.primeToken ? createPrime(config.primeToken) : { skills: () => Promise.reject(new PrimeError("PRIME_API_TOKEN fehlt", "Access")) };

    return createTracker({
        prime,
        live: (ids) => helix.streams(ids),
        gameId: (await helix.gameId("Rocket League").catch(() => null)) ?? RL_GAME_ID,
        store: databaseTracker,
        ...shared,
    });
}

/** Startet den Takt der Demo. */
export function runDemo(tracker: ITracker): () => void {
    const ticks = setInterval(() => void tracker.tick(), DEMO_TICK);
    void tracker.tick();

    return () => clearInterval(ticks);
}

/** Startet den Takt und räumt einmal am Tag alte Streams weg. Zurück kommt, womit er endet. */
export function runTracker(tracker: ITracker): () => void {
    const cleanup = (): void => void databaseTracker.cleanup(Date.now() - LIMITS.keepDays * DAY).catch((error: unknown) => console.error(`❌ Alte Streams löschen: ${error instanceof Error ? error.message : String(error)}`));

    const ticks = setInterval(() => void tracker.tick(), EVERY);
    const days = setInterval(cleanup, DAY);

    void tracker.tick();
    cleanup();

    return () => {
        clearInterval(ticks);
        clearInterval(days);
    };
}

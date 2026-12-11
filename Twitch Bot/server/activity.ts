import type { ActivityFilter, IActivity } from "../shared/api.ts";
import { TIER_DIVISIONS, tierName } from "../shared/ranks.ts";
import { publish } from "./events.ts";
import type { IMatchRow, ISessionRow } from "./tracker/history.ts";

/**
 * Was im Kanal passiert. Spiele und Streams stehen in der Datenbank. Befehle,
 * Timer und Störungen nur hier im Speicher: Namen von Zuschauern sollen nirgends
 * liegen bleiben.
 */

const LIMIT = 200;

const rings = new Map<string, IActivity[]>();

export function note(userId: string, entry: IActivity): void {
    const ring = rings.get(userId) ?? [];

    ring.push(entry);
    if (ring.length > LIMIT) ring.shift();
    rings.set(userId, ring);
    publish(userId, "activity");
}

/** Älteste zuerst. */
export function recent(userId: string): readonly IActivity[] {
    return rings.get(userId) ?? [];
}

/** Das Konto ist gelöscht: Auch Befehle, Timer und Dashboard sollen nichts davon behalten. */
export function forget(userId: string): void {
    rings.delete(userId);
    for (const topic of ["commands", "timers", "me"] as const) publish(userId, topic);
}

const GROUPS: Readonly<Record<ActivityFilter, readonly IActivity["kind"][]>> = {
    games: ["win", "loss", "games", "up", "down"],
    chat: ["command", "timer"],
    system: ["overlay", "system"],
};

function title({ outcome, count, playlist }: IMatchRow): string {
    if (outcome === null) return `${count === 1 ? "Spiel" : `${count} Spiele`} im ${playlist}`;
    if (outcome === "win") return `${count === 1 ? "Sieg" : `${count} Siege`} im ${playlist}`;

    return `${count === 1 ? "Niederlage" : `${count} Niederlagen`} im ${playlist}`;
}

/** Ein Spiel und was es ausgelöst hat, in der Reihenfolge des Geschehens. */
function fromMatch(match: IMatchRow, before: IMatchRow | undefined): readonly IActivity[] {
    const entries: IActivity[] = [{ kind: match.outcome ?? "games", title: title(match), sub: `jetzt ${match.mmrAfter} MMR`, delta: match.mmrAfter - match.mmrBefore, at: match.at }];
    const rank = `${tierName(match.tierAfter)} im ${match.playlist}`;

    if (match.tierBefore > 0 && match.tierAfter > 0 && match.tierAfter !== match.tierBefore) {
        const up = match.tierAfter > match.tierBefore;

        entries.push({ kind: up ? "up" : "down", title: up ? "Aufstieg" : "Abstieg", sub: rank, delta: null, at: match.at });
    } else if (before && before.tierAfter === match.tierAfter && match.divisionAfter > before.divisionAfter) {
        entries.push({ kind: "up", title: `Division ${TIER_DIVISIONS[match.divisionAfter]} erreicht`, sub: rank, delta: null, at: match.at });
    }

    return entries;
}

function duration(ms: number): string {
    const minutes = Math.floor(ms / 60_000);

    return minutes < 60 ? `${minutes} Min.` : `${Math.floor(minutes / 60)} Std. ${String(minutes % 60).padStart(2, "0")} Min.`;
}

function fromSession({ startedAt, endedAt }: ISessionRow): readonly IActivity[] {
    const start: IActivity = { kind: "system", title: "Stream gestartet", sub: "", delta: null, at: startedAt };

    return endedAt === null ? [start] : [start, { kind: "system", title: "Stream beendet", sub: duration(endedAt - startedAt), delta: null, at: endedAt }];
}

/** Alles gemischt, neueste zuerst. */
export function mixActivity(matches: readonly IMatchRow[], sessions: readonly ISessionRow[], ring: readonly IActivity[], filter: ActivityFilter | null): IActivity[] {
    // Das Spiel davor in derselben Session und Playlist, für die Division.
    const last = new Map<string, IMatchRow>();
    const games = matches.flatMap((match) => {
        const key = `${match.sessionId} ${match.playlist}`;
        const entries = fromMatch(match, last.get(key));

        last.set(key, match);

        return entries;
    });

    // Umgedreht, damit bei gleichem Zeitpunkt der Aufstieg über seinem Spiel steht. Sortieren ist stabil.
    return [...sessions.flatMap(fromSession), ...games, ...ring]
        .filter((entry) => filter === null || GROUPS[filter].includes(entry.kind))
        .toReversed()
        .toSorted((a, b) => b.at - a.at)
        .slice(0, LIMIT);
}

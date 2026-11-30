import type { FastifyInstance } from "fastify";
import { ACTIVITY_FILTERS, type IActivity, type IOverview, type IStreamRow } from "../../shared/api.ts";
import { mixActivity, recent } from "../activity.ts";
import type { IDeps } from "../deps.ts";
import { LIMITS } from "../limits.ts";
import { overview, streamList } from "../tracker/history.ts";
import { oneOf } from "../validate.ts";

/** Was auf Übersicht, Aktivität und Streams steht. Liegt hinter requireStreamer. */

const DAY = 24 * 60 * 60_000;
const MATCHES = 200;

/** Alle Streams der letzten Tage mit ihren Zahlen. Auch für die Suche. */
export async function readStreams({ history, now }: Pick<IDeps, "history" | "now">, userId: string, days: number): Promise<IStreamRow[]> {
    const sessions = await history.sessionsSince(userId, now() - days * DAY);
    const ids = sessions.map((session) => session.id);
    const [starts, matches] = await Promise.all([history.starts(ids), history.matches(ids)]);

    return streamList(sessions, starts, matches);
}

export async function readActivity({ history, now }: Pick<IDeps, "history" | "now">, userId: string, filter: Parameters<typeof mixActivity>[3]): Promise<IActivity[]> {
    const [matches, sessions] = await Promise.all([history.recentMatches(userId, MATCHES), history.sessionsSince(userId, now() - LIMITS.keepDays * DAY)]);

    return mixActivity(matches, sessions.toReversed(), recent(userId), filter);
}

export async function overviewRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    app.get("/api/overview", async (request): Promise<IOverview> => {
        const { userId, epicId } = request.streamer;
        const [ranks, session] = await Promise.all([deps.history.ranks(userId), deps.history.lastSession(userId)]);
        const ids = session ? [session.id] : [];
        const [starts, matches] = await Promise.all([deps.history.starts(ids), deps.history.matches(ids)]);

        return overview({ ranks, session, starts: (session && starts.get(session.id)) ?? {}, matches, live: deps.tracker.live(userId), gameId: deps.tracker.gameId, epic: epicId !== null, now: deps.now() });
    });

    app.get("/api/activity", async (request): Promise<IActivity[]> => {
        const { filter } = request.query as { filter?: unknown };

        return readActivity(deps, request.streamer.userId, filter === undefined ? null : oneOf(filter, ACTIVITY_FILTERS, "Der Filter"));
    });

    app.get("/api/streams", async (request): Promise<IStreamRow[]> => {
        const days = oneOf((request.query as { days?: unknown }).days ?? "30", ["30", "180"], "Der Zeitraum");

        return readStreams(deps, request.streamer.userId, Number(days));
    });
}

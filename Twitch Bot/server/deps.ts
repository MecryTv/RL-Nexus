import type { Fetch } from "./auth/oauth.ts";
import { databaseStreamers, type IStreamerStore } from "./auth/store.ts";
import type { ITracker } from "./tracker/loop.ts";

/** Was der Server von außen braucht. Die Prüfungen stellen es nach. */
export interface IDeps {
    readonly fetch: Fetch;
    readonly streamers: IStreamerStore;
    readonly now: () => number;
    readonly tracker: Pick<ITracker, "refresh" | "live" | "twitchOk">;
}

export const realDeps: IDeps = {
    fetch: (input, init) => fetch(input, init),
    streamers: databaseStreamers,
    now: Date.now,
    // index.ts setzt den echten ein.
    tracker: { refresh: async () => undefined, live: () => null, twitchOk: () => true },
};

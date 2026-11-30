import type { Fetch } from "./auth/oauth.ts";
import { databaseStreamers, type IStreamerStore } from "./auth/store.ts";

/** Was der Server von außen braucht. Die Prüfungen stellen es nach. */
export interface IDeps {
    readonly fetch: Fetch;
    readonly streamers: IStreamerStore;
    readonly now: () => number;
}

export const realDeps: IDeps = {
    fetch: (input, init) => fetch(input, init),
    streamers: databaseStreamers,
    now: Date.now,
};

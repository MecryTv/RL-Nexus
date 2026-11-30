import type { Fetch } from "./auth/oauth.ts";
import { databaseStreamers, type IStreamerStore } from "./auth/store.ts";
import type { SendResult } from "./commands/run.ts";
import { databaseCommands, type ICommandStore } from "./commands/store.ts";
import { databaseOverlays, type IOverlayStore } from "./overlay/store.ts";
import { databaseHistory, type IHistory } from "./tracker/history.ts";
import { RL_GAME_ID, type ITracker } from "./tracker/loop.ts";

/** Der Bot im Chat, so weit ihn das Dashboard braucht. */
export interface ITalk {
    signedIn(): boolean;
    login(): string | null;
    modIn(channelId: string): boolean;
    say(channelId: string, text: string): Promise<SendResult>;
    /** Eine Antwort mit den Werten des Streamers in den Chat. invalid: Es bliebe nichts zu senden. */
    test(channelId: string, answer: string): Promise<SendResult | "invalid">;
}

/** Was der Server von außen braucht. Die Prüfungen stellen es nach. */
export interface IDeps {
    readonly fetch: Fetch;
    readonly streamers: IStreamerStore;
    readonly now: () => number;
    readonly history: IHistory;
    readonly overlays: IOverlayStore;
    readonly commands: ICommandStore;
    readonly tracker: Pick<ITracker, "refresh" | "live" | "twitchOk" | "gameId">;
    readonly talk: ITalk;
}

export const realDeps: IDeps = {
    fetch: (input, init) => fetch(input, init),
    streamers: databaseStreamers,
    now: Date.now,
    history: databaseHistory,
    overlays: databaseOverlays,
    commands: databaseCommands,
    // index.ts setzt die echten ein.
    tracker: { refresh: async () => undefined, live: () => null, twitchOk: () => true, gameId: RL_GAME_ID },
    talk: { signedIn: () => false, login: () => null, modIn: () => false, say: async () => "offline", test: async () => "offline" },
};

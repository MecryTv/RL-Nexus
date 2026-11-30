import { note } from "../activity.ts";
import { hasAccess } from "../auth/access.ts";
import { findStreamer, listStreamers, type IStreamer } from "../auth/store.ts";
import { createRunner, type IViewerInfo } from "../commands/run.ts";
import type { IConfig } from "../config.ts";
import type { IDeps, ITalk } from "../deps.ts";
import { onTopic, publish } from "../events.ts";
import { createPrime } from "../prime/client.ts";
import { readOverview } from "../routes/overview.ts";
import { createBotApi } from "./botapi.ts";
import { createChat } from "./chat.ts";
import { createHelix } from "./helix.ts";
import { createBotToken, databaseBot } from "./token.ts";

/** Verdrahtet den Bot im Chat mit Twitch, Datenbank und Befehlen. */

const EVERY = 60_000;
const HOUR = 60 * 60_000;

export interface IBot extends ITalk {
    /** Zurück kommt, womit es endet. */
    run(): () => void;
}

/** Wo der Bot zuhört: eingeschaltet, mit Zugang und nicht pausiert. */
export const chatChannels = (streamers: readonly IStreamer[], config: Pick<IConfig, "beta">): readonly string[] => streamers.filter((streamer) => streamer.chatOn && hasAccess(streamer, config)).map((streamer) => streamer.userId);

const log = (line: string): void => console.error(`❌ ${line}`);

/** Die Verbindung von Node. Nach einem Fehler meldet sie auch ihr Ende. */
function connect(url: string, on: { message(data: string): void; close(): void }): { close(): void } {
    const socket = new WebSocket(url);

    socket.addEventListener("message", (event) => on.message(String(event.data)));
    socket.addEventListener("close", () => on.close());
    socket.addEventListener("error", () => undefined);

    return { close: () => socket.close() };
}

function later(ms: number, run: () => void): () => void {
    const timer = setTimeout(run, ms);

    return () => clearTimeout(timer);
}

const noViewers: IViewerInfo = { minutes: async () => null, top: async () => [], forget: async () => undefined };

/** null ohne Twitch-Zugang. */
export function buildBot(config: IConfig, deps: Pick<IDeps, "history" | "commands" | "tracker" | "now">): IBot | null {
    if (!config.twitch || config.demo) return null;

    const { clientId } = config.twitch;
    const helix = createHelix(config.twitch, fetch);
    const prime = config.primeToken ? createPrime(config.primeToken) : null;
    const token = createBotToken({ client: config.twitch, store: databaseBot(config.sessionSecret), fetch, log });
    const api = createBotApi({ clientId, token, fetch });

    const chat = createChat({ api, signedIn: token.signedIn, connect, later, now: deps.now, note, onMessage: (message) => runner.handle(message), changed: (channelId) => publish(channelId, "me"), log });

    const runner = createRunner({
        botId: token.userId,
        streamer: findStreamer,
        allowed: (streamer) => hasAccess(streamer, config),
        store: deps.commands,
        live: (channelId) => deps.tracker.live(channelId),
        modIn: chat.modIn,
        overview: (streamer) => readOverview(deps, streamer),
        async session(channelId) {
            const last = await deps.history.lastSession(channelId);

            return last && last.endedAt === null ? last.id : null;
        },
        refresh: (channelId) => deps.tracker.refresh(channelId),
        twitch: {
            channel: helix.channel,
            followers: api.followers,
            chatters: api.chatterCount,
            followedAt: api.followedAt,
            createdAt: async (userId) => (await helix.users([userId]))[0]?.createdAt ?? null,
            async shoutout(channelId, login) {
                const [target] = await helix.usersByLogin([login]);

                return target ? api.shoutout(channelId, target.id) : false;
            },
            clip: api.clip,
        },
        prime: { profile: async (epicId) => prime?.profile(epicId) ?? null, online: async () => prime?.online() ?? null },
        viewers: noViewers,
        send: chat.send,
        note,
        now: deps.now,
        random: Math.random,
    });

    /** Was die Dashboards zuletzt wussten. */
    let shown = false;

    async function sync(): Promise<void> {
        try {
            await token.load();
            const channels = chatChannels(await listStreamers(), config);

            await chat.sync(channels);
            if (token.signedIn() === shown) return;

            shown = token.signedIn();
            for (const channelId of channels) publish(channelId, "me");
        } catch (error) {
            log(`Chat: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    return {
        signedIn: token.signedIn,
        login: token.login,
        modIn: chat.modIn,
        say: (channelId, text) => chat.send(channelId, text),
        test: runner.test,

        run() {
            const rounds = setInterval(() => void sync(), EVERY);
            const hours = setInterval(() => void token.validate(), HOUR);
            const quiet = onTopic((userId, topic) => {
                if (topic === "commands") runner.forget(userId);
                // Ein- und Ausschalten wirkt sofort, nicht erst zur nächsten Minute.
                else if (topic === "me") void sync();
            });

            void sync().then(() => token.validate());

            return () => {
                clearInterval(rounds);
                clearInterval(hours);
                quiet();
                chat.stop();
            };
        },
    };
}

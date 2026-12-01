import { note } from "../activity.ts";
import { hasAccess } from "../auth/access.ts";
import { findStreamer, listStreamers, type IStreamer } from "../auth/store.ts";
import type { IChatMessage } from "../commands/parse.ts";
import { createRunner } from "../commands/run.ts";
import { createTimers } from "../commands/timers.ts";
import { WATCH_EVERY, createWatch, databaseViewers } from "../commands/viewers.ts";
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
const TICK = 10_000;
/** So lange sammeln sich Meldungen, bevor abgeglichen wird. */
const SOON = 300;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** So viele nennt !top. */
const TOP = 5;

export interface IBot extends ITalk {
    /** Kanäle, in denen der Bot Moderator ist. */
    mods(): readonly string[];
    /** Zurück kommt, womit es endet. */
    run(): () => void;
}

/** Wo der Bot zuhört: eingeschaltet, mit Zugang und nicht pausiert. */
export const chatChannels = (streamers: readonly IStreamer[], config: Pick<IConfig, "beta">): readonly string[] =>
    streamers.filter((streamer) => streamer.chatOn && hasAccess(streamer, config)).map((streamer) => streamer.userId);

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

/** Mehrere Aufrufe kurz hintereinander werden einer. */
export function bundle(run: () => void, wait: typeof later): () => void {
    let waiting = false;

    return () => {
        if (waiting) return;
        waiting = true;

        wait(SOON, () => {
            waiting = false;
            run();
        });
    };
}

/** null ohne Twitch-Zugang. */
export function buildBot(config: IConfig, deps: Pick<IDeps, "history" | "commands" | "timers" | "tracker" | "now">): IBot | null {
    if (!config.twitch || config.demo) return null;

    const { clientId } = config.twitch;
    const helix = createHelix(config.twitch, fetch);
    const prime = config.primeToken ? createPrime(config.primeToken) : null;
    const token = createBotToken({ client: config.twitch, store: databaseBot(config.sessionSecret), fetch, log });
    const api = createBotApi({ clientId, token, fetch });

    /** Wo der Bot zuhört, nach dem letzten Abgleich. */
    let channels: readonly string[] = [];

    async function onMessage(message: IChatMessage): Promise<void> {
        timers.message(message);
        await runner.handle(message);
    }

    const chat = createChat({ api, signedIn: token.signedIn, connect, later, now: deps.now, note, onMessage, changed: (channelId) => publish(channelId, "me"), log });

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

                return target ? api.shoutout(channelId, target.id) : "unknown";
            },
            clip: api.clip,
        },
        prime: { profile: async (epicId) => prime?.profile(epicId) ?? null, online: async () => prime?.online() ?? null },
        viewers: {
            minutes: databaseViewers.minutes,
            top: (channelId) => databaseViewers.top(channelId, TOP),
            forget: (channelId, viewerId) => databaseViewers.forget(channelId, viewerId, deps.now()),
        },
        send: chat.send,
        note,
        now: deps.now,
        random: Math.random,
    });

    const listening = (): readonly string[] => (token.signedIn() ? channels.filter(chat.listens) : []);

    const timers = createTimers({
        store: deps.timers,
        botId: token.userId,
        channels: listening,
        liveSince: (channelId) => deps.tracker.live(channelId)?.startedAt ?? null,
        streamer: findStreamer,
        render: runner.render,
        send: (channelId, text) => chat.send(channelId, text),
        note,
        changed: (channelId) => publish(channelId, "timers"),
        now: deps.now,
        log,
    });

    const watch = createWatch({
        botId: token.userId,
        channels: listening,
        live: (channelId) => deps.tracker.live(channelId) !== null,
        modIn: chat.modIn,
        commands: deps.commands,
        chatters: api.chatters,
        store: databaseViewers,
        now: deps.now,
        log,
    });

    /** Was die Dashboards zuletzt wussten. */
    let shown: string | null = null;
    /** Mit diesem Konto hört er gerade zu. */
    let account: string | null = null;

    async function sync(): Promise<void> {
        try {
            await token.load();
            channels = chatChannels(await listStreamers(), config);

            // Nach bot:login mit einem anderen Konto: alte Abos weg, dann mit dem neuen von vorn.
            if (account !== null && account !== token.userId()) await chat.sync([]);
            account = token.userId();

            await chat.sync(channels);
            if (token.userId() === shown) return;

            shown = token.userId();
            for (const channelId of channels) publish(channelId, "me");
        } catch (error) {
            log(`Chat: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    const soon = bundle(() => void sync(), later);

    return {
        signedIn: token.signedIn,
        login: token.login,
        modIn: chat.modIn,
        messages: timers.messages,
        say: (channelId, text) => chat.send(channelId, text),
        test: runner.test,

        mods: () => channels.filter(chat.modIn),

        run() {
            const rounds = setInterval(() => void sync(), EVERY);
            const ticks = setInterval(() => void timers.tick(), TICK);
            const watches = setInterval(() => void watch.round(), WATCH_EVERY);
            const hours = setInterval(() => void token.validate(), HOUR);
            const days = setInterval(() => void watch.cleanup(), DAY);
            const quiet = onTopic((userId, topic) => {
                if (topic === "commands") runner.forget(userId);
                else if (topic === "timers") timers.forget(userId);
                // Ein- und Ausschalten wirkt gleich, nicht erst zur nächsten Minute.
                else if (topic === "me") soon();
            });

            void sync().then(() => token.validate());
            void watch.cleanup();

            return () => {
                for (const timer of [rounds, ticks, watches, hours, days]) clearInterval(timer);
                quiet();
                chat.stop();
            };
        },
    };
}

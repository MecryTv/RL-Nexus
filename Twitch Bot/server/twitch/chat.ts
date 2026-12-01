import type { IActivity } from "../../shared/api.ts";
import { SendBudget } from "../commands/cooldown.ts";
import type { IChatMessage } from "../commands/parse.ts";
import type { SendResult } from "../commands/run.ts";
import type { IBotApi } from "./botapi.ts";
import { EVENTSUB_URL, backoff, newSocket, onFrame, onSilence, silenceIn, type ISocketState } from "./eventsub.ts";

/** Hält die Leitungen zu Twitch, abonniert den Chat der Kanäle und schreibt hinein. */

/** Mehr Abos nimmt Twitch je Verbindung nicht. ponytail: Es gehen drei Verbindungen, also 900 Kanäle. Danach Conduits. */
export const CHANNELS_PER_LINE = 300;
/** Etwas unter dem Takt von einer Minute, sonst fällt jede zweite Runde aus. */
const MODS_EVERY = 50_000;

export interface IChat {
    send(channelId: string, text: string, replyTo?: string): Promise<SendResult>;
    modIn(channelId: string): boolean;
    /** Hier ist er im Chat, also nicht gebannt. */
    listens(channelId: string): boolean;
    /** Genau in diesen Kanälen zuhören. */
    sync(channelIds: readonly string[]): Promise<void>;
    stop(): void;
}

interface IChatDeps {
    readonly api: Pick<IBotApi, "subscribe" | "unsubscribe" | "send" | "moderated">;
    signedIn(): boolean;
    connect(url: string, on: { message(data: string): void; close(): void }): { close(): void };
    /** Zurück kommt, womit der Zeitgeber endet. */
    later(ms: number, run: () => void): () => void;
    now(): number;
    note(channelId: string, entry: IActivity): void;
    onMessage(message: IChatMessage): Promise<void>;
    /** Der Bot ist in diesem Kanal Moderator geworden oder nicht mehr. */
    changed(channelId: string): void;
    log(line: string): void;
}

interface ILink {
    state: ISocketState;
    socket: { close(): void };
}

/** Eine Verbindung mit ihren Kanälen. Beim Umzug hat sie kurz zwei. */
interface ILine {
    readonly channels: Set<string>;
    /** Kanal und sein Abo auf der laufenden Sitzung. */
    readonly subs: Map<string, string>;
    link: ILink | null;
    old: ILink | null;
    attempt: number;
    cancelWatch(): void;
    cancelRetry(): void;
}

const DROPPED: Readonly<Record<string, string>> = {
    too_long: "Die Nachricht ist zu lang für Twitch.",
    msg_duplicate: "Dieselbe Nachricht stand gerade schon da.",
    slow_mode: "Der Chat ist im langsamen Modus.",
    automod_held: "AutoMod hält die Nachricht zurück.",
    followers_only_mode: "Im Chat dürfen gerade nur Follower schreiben.",
    subs_only_mode: "Im Chat dürfen gerade nur Abonnenten schreiben.",
    emote_only_mode: "Im Chat sind gerade nur Emotes erlaubt.",
    user_banned: "Der Bot darf in deinem Chat nicht schreiben.",
    user_timed_out: "Der Bot hat gerade einen Timeout.",
};

const REVOKED: Readonly<Record<string, string>> = {
    chat_user_banned: "Er ist dort gebannt.",
    user_removed: "Twitch kennt eines der Konten nicht mehr.",
    authorization_revoked: "Ihm wurden die Rechte entzogen.",
};

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function createChat(deps: IChatDeps): IChat {
    const budget = new SendBudget();
    const lines = new Set<ILine>();
    /** Hier geht es nicht mehr, bis der Streamer den Bot aus- und wieder einschaltet. */
    const denied = new Set<string>();
    let wanted: ReadonlySet<string> = new Set();
    let mods: ReadonlySet<string> = new Set();
    let modsAt = -Infinity;
    let queue = Promise.resolve();

    /** Eins nach dem anderen, sonst abonnieren zwei zugleich dasselbe. */
    function inTurn(job: () => Promise<void>): Promise<void> {
        queue = queue.then(job).catch((error: unknown) => deps.log(`Chat: ${reasonOf(error)}`));

        return queue;
    }

    const system = (channelId: string, title: string, sub: string): void => deps.note(channelId, { kind: "system", title, sub, delta: null, at: deps.now() });

    /** Beide Verbindungen zu, samt ihren Abos. Erst lösen, dann schließen: Ihr Ende soll nichts mehr auslösen. */
    function hangUp(line: ILine): void {
        const links = [line.link, line.old];

        line.link = null;
        line.old = null;
        line.subs.clear();
        line.cancelWatch();
        line.cancelRetry();
        for (const link of links) link?.socket.close();
    }

    function remove(line: ILine): void {
        lines.delete(line);
        hangUp(line);
    }

    function deny(line: ILine, channelId: string, reason: string): void {
        denied.add(channelId);
        line.channels.delete(channelId);
        line.subs.delete(channelId);
        system(channelId, "Bot liest deinen Chat nicht mehr", `${REVOKED[reason] ?? "Twitch hat es beendet."} Schalte ihn danach aus und wieder ein.`);
        if (line.channels.size === 0) remove(line);
    }

    async function subscribeMissing(line: ILine): Promise<void> {
        const sessionId = line.link?.state.sessionId;
        if (!sessionId) return;

        for (const channelId of [...line.channels]) {
            if (line.subs.has(channelId)) continue;

            const result = await deps.api.subscribe(channelId, sessionId).catch(() => "failed" as const);
            // Inzwischen eine andere Sitzung: Die abonniert selbst.
            if (line.link?.state.sessionId !== sessionId) return;

            if (result === "forbidden") deny(line, channelId, "chat_user_banned");
            else if (result !== "failed") {
                line.subs.set(channelId, result.id);
                line.attempt = 0;
            }
        }
    }

    function watch(line: ILine, link: ILink): void {
        line.cancelWatch();
        line.cancelWatch = deps.later(silenceIn(link.state, deps.now()), () => {
            if (line.link !== link) return;

            if (onSilence(link.state, deps.now()).length === 0) watch(line, link);
            else restart(line);
        });
    }

    function open(line: ILine, state: ISocketState, url: string): void {
        const link: ILink = { state, socket: { close: () => undefined } };

        line.link = link;
        link.socket = deps.connect(url, { message: (data) => receive(line, link, data), close: () => lost(line, link) });
        watch(line, link);
    }

    function restart(line: ILine): void {
        hangUp(line);
        open(line, newSocket(deps.now()), EVENTSUB_URL);
    }

    function lost(line: ILine, link: ILink): void {
        if (line.old === link) line.old = null;
        if (line.link !== link) return;

        hangUp(line);
        line.cancelRetry = deps.later(backoff(line.attempt++), () => restart(line));
    }

    function receive(line: ILine, link: ILink, data: string): void {
        if (line.link !== link && line.old !== link) return;

        let frame: unknown;

        try {
            frame = JSON.parse(data);
        } catch {
            return;
        }

        const { state, actions } = onFrame(link.state, frame, deps.now());
        link.state = state;

        for (const action of actions) {
            if (action.do === "message") {
                if (wanted.has(action.message.channelId)) void deps.onMessage(action.message);
            } else if (action.do === "revoked") {
                if (line.channels.has(action.channelId)) deny(line, action.channelId, action.reason);
            } else if (line.link !== link) {
                // Die alte Leitung hat sonst nichts mehr zu sagen.
            } else if (action.do === "subscribe") {
                void inTurn(() => subscribeMissing(line));
            } else if (action.do === "close") {
                const { old } = line;

                line.old = null;
                line.attempt = 0;
                old?.socket.close();
            } else if (action.url === EVENTSUB_URL) {
                restart(line);
            } else {
                line.old = link;
                open(line, newSocket(deps.now(), true, state.seen), action.url);
            }
        }
    }

    async function refreshMods(): Promise<void> {
        if (deps.now() - modsAt < MODS_EVERY) return;

        const before = mods;

        modsAt = deps.now();
        mods = await deps.api.moderated().catch(() => before);
        for (const channelId of wanted) if (mods.has(channelId) !== before.has(channelId)) deps.changed(channelId);
    }

    async function apply(channelIds: readonly string[]): Promise<void> {
        wanted = new Set(deps.signedIn() ? channelIds : []);
        for (const channelId of denied) if (!wanted.has(channelId)) denied.delete(channelId);

        // Ganz von vorn: Mit der Leitung enden alle ihre Abos, einzeln dauerte das.
        if (wanted.size === 0) {
            for (const line of [...lines]) remove(line);
            mods = new Set();
            modsAt = -Infinity;
        }

        for (const line of [...lines]) {
            for (const [channelId, sub] of [...line.channels].map((one) => [one, line.subs.get(one)] as const)) {
                if (wanted.has(channelId)) continue;

                line.channels.delete(channelId);
                line.subs.delete(channelId);
                // Scheitert es, kommen die Nachrichten weiter und werden überlesen. Ohne Kanäle geht gleich die Leitung zu.
                if (sub !== undefined && line.channels.size > 0) await deps.api.unsubscribe(sub).catch(() => undefined);
            }

            if (line.channels.size === 0) remove(line);
        }

        for (const channelId of wanted) {
            if (denied.has(channelId) || [...lines].some((line) => line.channels.has(channelId))) continue;

            let line = [...lines].find((one) => one.channels.size < CHANNELS_PER_LINE);

            if (!line) {
                line = { channels: new Set(), subs: new Map(), link: null, old: null, attempt: 0, cancelWatch: () => undefined, cancelRetry: () => undefined };
                lines.add(line);
                open(line, newSocket(deps.now()), EVENTSUB_URL);
            }

            line.channels.add(channelId);
        }

        if (wanted.size > 0) await refreshMods();
        for (const line of [...lines]) await subscribeMissing(line);
    }

    return {
        async send(channelId, text, replyTo) {
            if (!deps.signedIn()) return "offline";
            if (!budget.take(channelId, mods.has(channelId), deps.now())) return "limited";

            try {
                const { sent, reason } = await deps.api.send(channelId, text, replyTo);
                if (sent) return "sent";
                if (reason === "rate_limited") return "limited";

                system(channelId, "Nachricht nicht gesendet", DROPPED[reason ?? ""] ?? "Twitch hat sie nicht angenommen.");

                return "dropped";
            } catch (error) {
                deps.log(`Nachricht senden: ${reasonOf(error)}`);

                return "offline";
            }
        },

        modIn: (channelId) => mods.has(channelId),
        listens: (channelId) => [...lines].some((line) => line.channels.has(channelId)),
        sync: (channelIds) => inTurn(() => apply(channelIds)),

        stop() {
            wanted = new Set();
            for (const line of [...lines]) remove(line);
        },
    };
}

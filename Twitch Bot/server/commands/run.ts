import type { IActivity, IOverview } from "../../shared/api.ts";
import { COMMAND_NAME, FORGET, FORGET_ANSWER, USER_COOLDOWN, findTemplate, takenError, tracksTime } from "../../shared/commands.ts";
import type { IStreamer } from "../auth/store.ts";
import { publish } from "../events.ts";
import { LIMITS } from "../limits.ts";
import type { IPrimeProfile } from "../prime/client.ts";
import type { ILive } from "../twitch/helix.ts";
import { Cooldowns } from "./cooldown.ts";
import { levelOf, mayUse, parse, type IChatMessage } from "./parse.ts";
import { cleanReply, createValues, fill, type IValueContext } from "./placeholders.ts";
import type { ICommandRow, ICommandStore } from "./store.ts";

/** Beantwortet Befehle im Chat. Scheitert etwas, bleibt der Bot still. */

const PROFILE_FOR = 10 * 60_000;
const ONLINE_FOR = 5 * 60_000;
/** Ältere Werte holt ein Rang-Befehl neu. */
const FRESH_FOR = 10 * 60_000;

export type SendResult = "sent" | "dropped" | "limited" | "offline";

/** offline: Twitch schickt ihn nur während eines Streams. unknown: Den Kanal gibt es nicht. */
export type Shoutout = "sent" | "offline" | "limited" | "unknown" | "failed";

const NO_SHOUTOUT: Readonly<Record<Exclude<Shoutout, "sent">, string>> = {
    offline: "Den gibt es nur, während du live bist.",
    limited: "Erlaubt ist einer alle zwei Minuten, für denselben Kanal einer je Stunde.",
    unknown: "Diesen Kanal gibt es nicht.",
    failed: "Twitch hat ihn abgelehnt.",
};

/** Was Twitch zu einem Kanal oder Zuschauer weiß. null: nicht zu bekommen. */
export interface ITwitchInfo {
    channel(channelId: string): Promise<{ readonly title: string; readonly game: string } | null>;
    followers(channelId: string): Promise<number | null>;
    chatters(channelId: string): Promise<number | null>;
    followedAt(channelId: string, userId: string): Promise<number | null>;
    createdAt(userId: string): Promise<number | null>;
    shoutout(channelId: string, login: string): Promise<Shoutout>;
    /** Der Link ohne https, null wenn es nicht ging. */
    clip(channelId: string): Promise<string | null>;
}

export interface IViewerInfo {
    minutes(channelId: string, viewerId: string): Promise<number | null>;
    top(channelId: string): Promise<readonly { readonly name: string; readonly minutes: number }[]>;
    forget(channelId: string, viewerId: string): Promise<void>;
}

export interface IRunnerDeps {
    /** Die Twitch-ID des Bots, null wenn er nicht angemeldet ist. */
    botId(): string | null;
    streamer(channelId: string): Promise<IStreamer | null>;
    allowed(streamer: IStreamer): boolean;
    readonly store: ICommandStore;
    live(channelId: string): ILive | null;
    modIn(channelId: string): boolean;
    overview(streamer: IStreamer): Promise<IOverview>;
    /** Die laufende Session, null ohne Stream. */
    session(channelId: string): Promise<number | null>;
    refresh(channelId: string): Promise<void>;
    readonly twitch: ITwitchInfo;
    readonly prime: { profile(epicId: string): Promise<IPrimeProfile | null>; online(): Promise<number | null> };
    readonly viewers: IViewerInfo;
    send(channelId: string, text: string, replyTo?: string): Promise<SendResult>;
    note(userId: string, entry: IActivity): void;
    now(): number;
    random(): number;
}

export interface IRunner {
    handle(message: IChatMessage): Promise<void>;
    /** „Im Chat testen“: mit den Werten des Streamers, ohne Pausen und ohne zu zählen. */
    test(channelId: string, answer: string): Promise<SendResult | "invalid">;
    /** Füllt einen Text für einen Kanal, für die Timer. null: nichts zu senden. */
    render(streamer: IStreamer, answer: string): Promise<string | null>;
    /** Die gemerkten Befehle eines Kanals verwerfen, nach jeder Änderung. */
    forget(channelId: string): void;
}

/** Holt einen Wert und merkt ihn sich eine Weile, auch gescheiterte. */
function remembered<T>(now: () => number, ms: number): (key: string, load: () => Promise<T | null>) => Promise<T | null> {
    const known = new Map<string, { readonly value: Promise<T | null>; readonly until: number }>();

    return (key, load) => {
        const found = known.get(key);
        if (found && found.until > now()) return found.value;

        const value = load().catch(() => null);
        known.set(key, { value, until: now() + ms });

        return value;
    };
}

/** Einmal je Antwort, auch wenn der Text es dreimal braucht. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
    let value: Promise<T> | null = null;

    return () => (value ??= load());
}

const TARGET = /^@?([A-Za-z0-9_]{3,25})$/;
const needsRanks = (text: string): boolean => /\{rl\.(?!online)/i.test(text);

export function createRunner(deps: IRunnerDeps): IRunner {
    const pauses = new Cooldowns();
    const commands = new Map<string, Promise<readonly ICommandRow[]>>();
    const profiles = remembered<IPrimeProfile>(deps.now, PROFILE_FOR);
    const players = remembered<number>(deps.now, ONLINE_FOR);

    function list(channelId: string): Promise<readonly ICommandRow[]> {
        const known = commands.get(channelId);
        if (known) return known;

        const loading = deps.store.list(channelId);
        commands.set(channelId, loading);
        loading.catch(() => commands.delete(channelId));

        return loading;
    }

    function context(streamer: IStreamer, author: { readonly id: string; readonly name: string }, args: string, extra: { readonly count?: number; readonly clip?: string | null } = {}): IValueContext {
        const channelId = streamer.userId;
        const { epicId } = streamer;

        return {
            user: author.name,
            args,
            streamer: { name: streamer.name, login: streamer.login },
            count: extra.count ?? 0,
            clip: extra.clip ?? null,
            now: deps.now(),
            live: deps.live(channelId),
            rl: once(async () => (epicId === null ? null : deps.overview(streamer))),
            channel: once(() => deps.twitch.channel(channelId)),
            followers: once(() => deps.twitch.followers(channelId)),
            chatters: once(() => deps.twitch.chatters(channelId)),
            followedAt: once(() => deps.twitch.followedAt(channelId, author.id)),
            createdAt: once(() => deps.twitch.createdAt(author.id)),
            watchMinutes: once(() => deps.viewers.minutes(channelId, author.id)),
            topViewers: once(() => deps.viewers.top(channelId)),
            profile: once(async () => (epicId === null ? null : profiles(epicId, () => deps.prime.profile(epicId)))),
            online: once(() => players("", () => deps.prime.online())),
            quote: async () => {
                const quotes = await deps.store.quotes(channelId);

                return quotes[Math.floor(deps.random() * quotes.length)]?.text ?? null;
            },
            commands: async () => (await list(channelId)).filter((command) => command.enabled && command.level === "all").map((command) => command.name),
        };
    }

    async function text(answer: string, values: IValueContext, channelId: string): Promise<string | null> {
        const own = /\{my\./i.test(answer) ? Object.fromEntries((await deps.store.placeholders(channelId)).map((one) => [one.name, one.value])) : {};

        return cleanReply(await fill(answer, createValues(values), own, deps.random));
    }

    /** Sind die Ränge alt, holt sie der erste Befehl neu. refresh bremst selbst. */
    async function freshen(streamer: IStreamer): Promise<void> {
        if (streamer.epicId === null) return;

        const { updatedAt } = await deps.overview(streamer);
        if (updatedAt === null || deps.now() - updatedAt >= FRESH_FOR) await deps.refresh(streamer.userId);
    }

    /** !cmd add|edit|del. null: nur der Hilfetext. */
    async function manage(channelId: string, args: string): Promise<string | null> {
        const match = /^(add|edit|del)\s+!?(\S+)(?:\s+(.+))?$/su.exec(args);
        if (!match) return null;

        const action = match[1];
        const name = match[2].toLowerCase();
        const answer = match[3]?.trim() ?? "";
        if (action !== "del" && answer === "") return null;

        const old = (await list(channelId)).find((command) => command.name === name);
        const changed = (): void => {
            commands.delete(channelId);
            publish(channelId, "commands");
        };

        if (action === "add") {
            if (!COMMAND_NAME.test(name)) return "So kann ein Befehl nicht heißen: 2 bis 25 Buchstaben, Ziffern oder _.";
            if (cleanReply(answer) === null) return "Die Antwort darf nicht mit / oder . beginnen.";

            const result = await deps.store.create(channelId, { name, aliases: [], template: null, category: null, answer: answer.slice(0, LIMITS.answerMax), level: "all", cooldown: LIMITS.cooldown, cooldownUser: 30, when: "always", enabled: true });
            if (result === "taken" || result === "twice") return takenError(name);
            if (result === "full") return `Mehr als ${LIMITS.commands} eigene Befehle gehen nicht.`;

            changed();

            return `!${name} ist angelegt.`;
        }

        if (!old) return `!${name} gibt es nicht.`;
        if (old.builtin) return `!${name} ist ein Standard-Befehl. Den änderst du im Dashboard.`;

        if (action === "del") {
            await deps.store.remove(channelId, old.id);
            changed();

            return `!${name} ist gelöscht.`;
        }

        if (cleanReply(answer) === null) return "Die Antwort darf nicht mit / oder . beginnen.";
        await deps.store.update(channelId, old.id, { answer: answer.slice(0, LIMITS.answerMax) });
        changed();

        return `!${name} ist geändert.`;
    }

    /** !counter <name> +|-|+3|-3|5. null: nur der Hilfetext. */
    async function counter(channelId: string, args: string): Promise<string | null> {
        const match = /^(\S+)\s+([+-]?)(\d{0,6})$/u.exec(args);
        if (!match || (match[2] === "" && match[3] === "")) return null;

        const name = match[1].toLowerCase();
        const amount = match[3] === "" ? 1 : Number(match[3]);
        const value = await deps.store.count(channelId, name, match[2] === "" ? { set: amount } : { add: match[2] === "+" ? amount : -amount });
        if (value === null) return `Den Zähler „${name}“ gibt es nicht.`;

        publish(channelId, "commands");

        return `${name}: ${value}`;
    }

    async function addQuote(channelId: string, quote: string): Promise<string> {
        const result = await deps.store.addQuote(channelId, quote.slice(0, 300), deps.now());

        return result === "full" ? `Mehr als ${LIMITS.quotes} Zitate gehen nicht.` : `Zitat ${result} ist gespeichert.`;
    }

    /** Die fertige Antwort, null: still bleiben. */
    async function answer(command: ICommandRow, streamer: IStreamer, message: IChatMessage, args: string): Promise<string | null> {
        const channelId = streamer.userId;
        const special = command.template;
        let clip: string | null = null;

        if (findTemplate(special)?.needs === "epic" && streamer.epicId === null) return `${streamer.name} hat noch kein Epic-Konto verbunden.`;
        if (special === "session" && (await deps.session(channelId)) === null) return "Gerade läuft kein Stream.";
        if (special === "cmd") return (await manage(channelId, args)) ?? cleanReply(command.answer);
        if (special === "counter") return (await counter(channelId, args)) ?? cleanReply(command.answer);
        if (special === "quote") {
            const quote = /^add\s+(.+)$/su.exec(args)?.[1].trim();
            if (quote && mayUse(levelOf(message.badges), "mod")) return addQuote(channelId, quote);
        }

        if (special === "so") {
            const target = TARGET.exec(args.split(/\s+/)[0] ?? "")?.[1];
            if (!target) return null;

            // Darf scheitern, der Text geht trotzdem raus.
            void shoutout(channelId, target.toLowerCase());
        }

        if (special === "clip") {
            clip = deps.live(channelId) ? await deps.twitch.clip(channelId).catch(() => null) : null;
            if (clip === null) return "Der Clip hat nicht geklappt.";
        }

        if (needsRanks(command.answer)) await freshen(streamer);

        return text(command.answer, context(streamer, { id: message.userId, name: message.name }, args, { count: command.uses + 1, clip }), channelId);
    }

    /** Schickt Twitch keinen, steht der Grund in der Aktivität. */
    async function shoutout(channelId: string, login: string): Promise<void> {
        const result = await deps.twitch.shoutout(channelId, login).catch((): Shoutout => "failed");
        if (result !== "sent") deps.note(channelId, { kind: "system", title: "Kein Shoutout von Twitch", sub: NO_SHOUTOUT[result], delta: null, at: deps.now() });
    }

    /** !vergissmich löscht jeden, der es schreibt: ohne Stufe, Pause oder Zeit. Gebremst wird nur die Antwort. */
    async function forgetViewer(message: IChatMessage, all: readonly ICommandRow[]): Promise<void> {
        const { channelId, userId } = message;
        // Auch wenn nicht mehr gezählt wird, solange etwas gespeichert ist.
        if (!all.some((command) => command.enabled && tracksTime(command)) && (await deps.viewers.minutes(channelId, userId)) === null) return;

        await deps.viewers.forget(channelId, userId);
        if (pauses.take(channelId, 0, userId, deps.now(), LIMITS.cooldown, USER_COOLDOWN)) await deps.send(channelId, FORGET_ANSWER, message.messageId);
    }

    async function handle(message: IChatMessage): Promise<void> {
        const call = parse(message.text);
        if (!call || message.userId === deps.botId()) return;

        const streamer = await deps.streamer(message.channelId);
        if (!streamer || !streamer.chatOn || !deps.allowed(streamer)) return;

        const { channelId } = message;
        const all = await list(channelId);
        if (call.name === FORGET) return forgetViewer(message, all);

        const command = all.find((one) => one.name === call.name || one.aliases.includes(call.name));
        if (!command?.enabled) return;

        const live = deps.live(channelId) !== null;
        if ((command.when === "live" && !live) || (command.when === "offline" && live)) return;

        const template = findTemplate(command.template);
        const level = message.userId === channelId ? "mod" : levelOf(message.badges);
        if (!mayUse(level, template?.modOnly ? "mod" : command.level)) return;
        if (template?.needs === "mod" && !deps.modIn(channelId)) return;

        if (!pauses.take(channelId, command.id, message.userId, deps.now(), command.cooldown, mayUse(level, "mod") ? 0 : command.cooldownUser)) return;

        const reply = await answer(command, streamer, message, call.args);
        if (reply === null || (await deps.send(channelId, reply, message.messageId)) !== "sent") return;

        // Gleich in der gemerkten Liste, damit {count} auch beim nächsten Mal stimmt.
        const known = await list(channelId);
        commands.set(channelId, Promise.resolve(known.map((one) => (one.id === command.id ? { ...one, uses: one.uses + 1 } : one))));

        deps.note(channelId, { kind: "command", title: `!${command.name}`, sub: `von ${message.name}`, delta: null, at: deps.now() });
        await deps.store.used(channelId, command.id, await deps.session(channelId));
    }

    return {
        async handle(message) {
            try {
                await handle(message);
            } catch (error) {
                // Ohne Namen und Text: Was jemand geschrieben hat, gehört nicht ins Log.
                console.error(`❌ Befehl: ${error instanceof Error ? error.message : String(error)}`);
            }
        },

        async test(channelId, template) {
            const streamer = await deps.streamer(channelId);
            const reply = streamer && (await text(template, context(streamer, { id: channelId, name: streamer.name }, ""), channelId));

            return reply ? deps.send(channelId, reply) : "invalid";
        },

        render: async (streamer, template) => {
            if (needsRanks(template)) await freshen(streamer);

            return text(template, context(streamer, { id: streamer.userId, name: streamer.name }, ""), streamer.userId);
        },

        forget: (channelId) => void commands.delete(channelId),
    };
}

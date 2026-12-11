import type { IOverview } from "../../shared/api.ts";
import type { IPlayed, ISessionStats } from "../../shared/cards.ts";
import { OWN_PREFIX, TOKEN, ownValue, pickOne, roll, smooth } from "../../shared/placeholders.ts";
import { PLACEMENT_MATCHES, REWARD_LEVELS, REWARD_WINS, TIER_DIVISIONS, type PlaylistKey } from "../../shared/ranks.ts";
import type { IPrimeProfile } from "../prime/client.ts";
import type { ILive } from "../twitch/helix.ts";

/**
 * Setzt Platzhalter ein. Ein Durchlauf: Was jemand im Chat schreibt, wird nie
 * selbst noch einmal aufgelöst. Geholt wird nur, was im Text vorkommt.
 */

export type Values = Readonly<Record<string, () => string | null | Promise<string | null>>>;

/** Die mit Werten dahinter rechnet fill selbst. */
export const BUILT_IN = ["random", "pick"] as const;

/** Fehlt ein Wert, steht ein Strich, nie eine 0. */
const MISSING = "–";

const MAX = 400;

export interface IValueContext {
    /** Wer schreibt. */
    readonly user: string;
    /** Alles hinter dem Befehl. */
    readonly args: string;
    readonly streamer: { readonly name: string; readonly login: string };
    readonly count: number;
    /** Nur bei !clip. */
    readonly clip: string | null;
    readonly now: number;
    readonly live: ILive | null;
    /** Der Stand wie auf der Übersicht, null ohne Epic-Konto. */
    rl(): Promise<IOverview | null>;
    channel(): Promise<{ readonly title: string; readonly game: string } | null>;
    followers(): Promise<number | null>;
    chatters(): Promise<number | null>;
    /** Wann der Schreiber gefolgt ist. */
    followedAt(): Promise<number | null>;
    /** Wann sein Konto entstand. */
    createdAt(): Promise<number | null>;
    watchMinutes(): Promise<number | null>;
    topViewers(): Promise<readonly { readonly name: string; readonly minutes: number }[]>;
    profile(): Promise<IPrimeProfile | null>;
    online(): Promise<number | null>;
    /** Ohne Anführungszeichen. */
    quote(): Promise<string | null>;
    /** Namen ohne Ausrufezeichen. */
    commands(): Promise<readonly string[]>;
}

const number = new Intl.NumberFormat("de-DE");
const clock = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
const calendar = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });

const signed = (value: number): string => (value > 0 ? "+" : value < 0 ? "−" : "±") + Math.abs(value);
const count = (value: number, one: string, many: string): string => `${value} ${value === 1 ? one : many}`;
const format = (value: number | null): string | null => (value === null ? null : number.format(value));

/** Namen, wie Twitch sie erlaubt. */
const LOGIN = /^@?([A-Za-z0-9_]{3,25})$/;

function hours(minutes: number): string {
    return minutes < 60 ? `${minutes} Min.` : `${Math.floor(minutes / 60)} Std.`;
}

function uptime(ms: number): string {
    const minutes = Math.max(0, Math.floor(ms / 60_000));

    return minutes < 60 ? `${minutes} Min.` : `${Math.floor(minutes / 60)} Std. ${minutes % 60} Min.`;
}

/** „1 Jahr 3 Monaten“: die zwei größten Einheiten im Dativ, für „seit …“. */
export function since(from: number, now: number): string {
    const start = new Date(from);
    const end = new Date(now);

    let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
    if (end.getUTCDate() < start.getUTCDate()) months -= 1;

    // Der letzte volle Monat. Wer am 31. anfing, hat in kürzeren Monaten am letzten Tag Jahrestag.
    const year = start.getUTCFullYear();
    const month = start.getUTCMonth() + months;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const mark = Date.UTC(year, month, Math.min(start.getUTCDate(), lastDay));
    const days = Math.round((Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) - mark) / 86_400_000);

    const years = Math.floor(months / 12);
    const inYears = years > 0 ? count(years, "Jahr", "Jahren") : "";
    const inMonths = months % 12 > 0 ? count(months % 12, "Monat", "Monaten") : "";
    const inDays = days > 0 ? count(days, "Tag", "Tagen") : "";
    const parts = months < 0 ? [] : years > 0 ? [inYears, inMonths] : [inMonths, inDays];

    return parts.filter(Boolean).join(" ") || "heute";
}

function lastGame(game: IPlayed | undefined): string | null {
    if (!game) return null;

    const words = game.outcome === "win" ? ["Sieg", "Siege"] : game.outcome === "loss" ? ["Niederlage", "Niederlagen"] : ["Spiel", "Spiele"];

    return `${game.count === 1 ? words[0] : `${game.count} ${words[1]}`}, ${signed(game.delta)}`;
}

function streakText(streak: number): string | null {
    if (streak === 0) return null;

    return streak > 0 ? count(streak, "Sieg", "Siege") : count(-streak, "Niederlage", "Niederlagen");
}

export function createValues(context: IValueContext): Values {
    const { user, args, streamer, live, now } = context;
    const firstWord = args.trim().split(/\s+/)[0] ?? "";

    const shown = async () => {
        const state = await context.rl();

        return state && state.playlists[state.shown];
    };
    /** Zahlen des laufenden Streams. Danach sind sie von gestern. */
    const stats = async (): Promise<ISessionStats | null> => {
        const state = await context.rl();

        return state?.session && state.session.endedAt === null ? state.playlists[state.shown].stats : null;
    };
    const mmr = (key: PlaylistKey) => async (): Promise<string | null> => (await context.rl())?.playlists[key].view?.mmr?.toString() ?? null;

    return {
        user: () => user,
        "user.follow": async () => {
            const at = await context.followedAt();

            return at === null ? null : since(at, now);
        },
        "user.watchtime": async () => {
            const minutes = await context.watchMinutes();

            return minutes === null ? null : hours(minutes);
        },
        "user.age": async () => {
            const at = await context.createdAt();

            return at === null ? null : since(at, now);
        },
        target: () => LOGIN.exec(firstWord)?.[1] ?? user,
        args: () => args,
        "args.1": () => firstWord,

        streamer: () => streamer.name,
        "streamer.followers": async () => format(await context.followers()),
        "stream.title": async () => live?.title || (await context.channel())?.title || null,
        "stream.game": async () => live?.gameName || (await context.channel())?.game || null,
        "stream.uptime": () => live && uptime(now - live.startedAt),
        "stream.viewers": () => format(live?.viewers ?? null),
        "stream.chatters": async () => format(await context.chatters()),
        "stream.url": () => `twitch.tv/${streamer.login}`,

        "rl.playlist": async () => (await context.rl())?.shown ?? null,
        "rl.rank": async () => {
            const view = (await shown())?.view;
            if (!view) return null;

            return view.placement === null ? view.name : `${view.name} (Platzierung ${view.placement}/${PLACEMENT_MATCHES})`;
        },
        // Leer statt Strich: Unranked und Supersonic Legend haben keine.
        "rl.division": async () => {
            const division = (await shown())?.view?.division ?? null;

            return division === null ? "" : `Div ${TIER_DIVISIONS[division]}`;
        },
        "rl.mmr": async () => (await shown())?.view?.mmr?.toString() ?? null,
        "rl.mmr.1v1": mmr("1v1"),
        "rl.mmr.2v2": mmr("2v2"),
        "rl.mmr.3v3": mmr("3v3"),
        "rl.today": async () => {
            const today = (await stats())?.today ?? null;

            return today === null ? null : signed(today);
        },
        "rl.wins": async () => (await stats())?.wins.toString() ?? null,
        "rl.losses": async () => (await stats())?.losses.toString() ?? null,
        "rl.winrate": async () => {
            const own = await stats();
            const games = own ? own.wins + own.losses : 0;

            return own && games > 0 ? `${Math.round((own.wins / games) * 100)} %` : null;
        },
        "rl.streak": async () => streakText((await stats())?.streak ?? 0),
        "rl.last": async () => lastGame((await stats())?.games.at(-1)),
        "rl.peak": async () => (await shown())?.peak?.toString() ?? null,
        "rl.reward": async () => {
            const reward = (await context.profile())?.reward;

            return reward ? `${REWARD_LEVELS[reward.level] ?? REWARD_LEVELS[0]}, ${Math.min(reward.wins, REWARD_WINS)} von ${REWARD_WINS} Siegen` : null;
        },
        "rl.goals": async () => format((await context.profile())?.career?.goals ?? null),
        "rl.saves": async () => format((await context.profile())?.career?.saves ?? null),
        "rl.online": async () => format(await context.online()),

        commands: async () => (await context.commands()).map((name) => `!${name}`).join(" ") || null,
        quote: async () => {
            const quote = await context.quote();

            return quote && `„${quote}“`;
        },
        "watchtime.top": async () => (await context.topViewers()).map(({ name, minutes }) => `${name} ${hours(minutes)}`).join(", ") || null,
        "clip.url": () => context.clip,
        count: () => number.format(context.count),
        time: () => clock.format(now),
        date: () => calendar.format(now),
    };
}

export async function fill(text: string, values: Values, own: Readonly<Record<string, string>>, random: () => number = Math.random): Promise<string> {
    const keys = new Set([...text.matchAll(TOKEN)].map((match) => match[1].toLowerCase()).filter((key) => Object.hasOwn(values, key)));
    const found = new Map<string, string>();

    await Promise.all(
        [...keys].map(async (key) => {
            try {
                found.set(key, (await values[key]()) ?? MISSING);
            } catch {
                found.set(key, MISSING);
            }
        })
    );

    return smooth(
        text.replace(TOKEN, (whole: string, name: string, after?: string) => {
            const key = name.toLowerCase();

            if (key === "random") return roll(after ?? "", random) ?? MISSING;
            if (key === "pick") return pickOne(after ?? "", random) ?? MISSING;
            if (key.startsWith(OWN_PREFIX)) return ownValue(own, key) ?? whole;

            return after === undefined ? (found.get(key) ?? whole) : whole;
        })
    );
}

const graphemes = new Intl.Segmenter("de", { granularity: "grapheme" });

/** Kürzt, ohne ein Zeichen zu zerschneiden. */
export function cut(text: string, max: number): string {
    if (text.length <= max) return text;

    let short = "";

    for (const { segment } of graphemes.segment(text)) {
        if (short.length + segment.length > max) break;
        short += segment;
    }

    return short.trimEnd();
}

/** Fertig zum Senden, oder null. Mit / oder . am Anfang wäre es ein Befehl an Twitch. */
export function cleanReply(text: string): string | null {
    const clean = smooth(
        text
            .replace(/[\r\n\t\v\f]+/g, " ")
            .replace(/\p{Cc}/gu, "")
            // Unsichtbares vor dem Schrägstrich soll ihn nicht verstecken.
            .replace(/^[\s\p{Cf}]+/u, "")
    );

    return clean === "" || clean.startsWith("/") || clean.startsWith(".") ? null : cut(clean, MAX);
}

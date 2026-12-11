/** Die Chatbefehle: Stufen, Grenzen, was jeder Kanal von Anfang an hat und was er sich als Vorlage nehmen kann. */

/** mod: Moderatoren und der Streamer selbst. */
export const LEVELS = ["all", "mod"] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_NAMES: Readonly<Record<Level, string>> = { all: "User", mod: "Nur Mods" };

export const WHENS = ["always", "live", "offline"] as const;
export type When = (typeof WHENS)[number];

/** Ordnet Standard-Befehle und Vorlagen. Jeder Kanal beginnt mit gleichnamigen Kategorien. */
export const COMMAND_GROUPS = [
    { name: "Rocket League", hint: "aus deinem Epic-Konto" },
    { name: "Zuschauer", hint: "über die Leute im Chat" },
    { name: "Stream", hint: "über deinen Kanal" },
    { name: "Moderation", hint: "für dein Team" },
    { name: "Chat", hint: "Kleinigkeiten" },
] as const;
export type CommandGroup = (typeof COMMAND_GROUPS)[number]["name"];

/** Löscht die eigene Zuschauzeit. Läuft immer mit, darum kann kein Befehl so heißen. */
export const FORGET = "vergissmich";
export const FORGET_ANSWER = "Deine Zuschauzeit ist gelöscht und wird nicht mehr gezählt.";

/** Kleinbuchstaben, Ziffern und Unterstrich, auch Umlaute. */
export const COMMAND_NAME = /^[\p{Ll}\p{N}_]{2,25}$/u;

/** „!Rang, elo“ wird rang und elo. */
export const splitNames = (text: string): readonly string[] => [
    ...new Set(
        text
            .split(/[\s,;]+/)
            .map(commandName)
            .filter(Boolean)
    ),
];

/** Ohne Ausrufezeichen und klein, so wie man ihn auch tippen darf. */
export function commandName(text: string): string {
    return text.trim().replace(/^!/, "").toLowerCase();
}

const MAX_ALIASES = 5;
const PAUSE = { min: 5, max: 600 };

/** Eingaben im Seitenblatt, noch als Text. */
export interface ICommandInput {
    readonly name: string;
    readonly aliases: string;
    readonly answer: string;
    readonly cooldown: string;
    readonly cooldownUser: string;
}

/** Namen, die ein Befehl nicht mehr nehmen kann. Seine eigenen (id) stören nicht. */
export const takenNames = (commands: readonly { readonly id: number; readonly name: string; readonly aliases: readonly string[] }[], id: number | null): ReadonlySet<string> =>
    new Set([FORGET, ...commands.filter((one) => one.id !== id).flatMap((one) => [one.name, ...one.aliases])]);

export const takenError = (name: string): string => `!${name} gibt es schon.`;

/** Was nicht passt, je Feld. Der Server prüft noch einmal. */
export function commandErrors({ name, aliases, answer, cooldown, cooldownUser }: ICommandInput, taken: ReadonlySet<string> = new Set()): Partial<Record<keyof ICommandInput, string>> {
    const more = splitNames(aliases);
    const pause = (text: string): string | undefined => (/^\d{1,3}$/.test(text.trim()) && Number(text) >= PAUSE.min && Number(text) <= PAUSE.max ? undefined : `${PAUSE.min} bis ${PAUSE.max} Sekunden.`);
    const wanted = commandName(name);
    const clash = more.find((one) => taken.has(one));
    const aliasError = (): string | undefined => {
        if (more.length > MAX_ALIASES) return `Höchstens ${MAX_ALIASES}.`;
        if (more.includes(wanted)) return "So heißt der Befehl schon.";
        if (!more.every((one) => COMMAND_NAME.test(one))) return "Je 2 bis 25 Buchstaben, Ziffern oder _.";

        return clash === undefined ? undefined : takenError(clash);
    };
    const errors = {
        name: !COMMAND_NAME.test(wanted) ? "2 bis 25 Buchstaben, Ziffern oder _." : taken.has(wanted) ? takenError(wanted) : undefined,
        aliases: aliasError(),
        answer: answerError(answer),
        cooldown: pause(cooldown),
        cooldownUser: pause(cooldownUser),
    };

    return Object.fromEntries(Object.entries(errors).filter(([, error]) => error !== undefined));
}

/** Für Antworten, Timer und Nachrichten gleich. */
export function answerError(text: string): string | undefined {
    if (text.trim() === "") return "Der Text fehlt.";

    return /^[/.]/.test(text.trim()) ? "Der Text darf nicht mit / oder . beginnen." : undefined;
}

export interface IStandard {
    readonly name: string;
    readonly group: CommandGroup;
    readonly aliases: readonly string[];
    readonly answer: string;
    readonly level: Level;
    /** Pause für alle in Sekunden. */
    readonly cooldown: number;
    readonly enabled: boolean;
    /** mod: Der Bot muss Moderator sein. epic: braucht ein Epic-Konto. */
    readonly needs: "mod" | "epic" | null;
    /** Nie für alle: Damit ließe sich der Kanal umbauen. */
    readonly modOnly: boolean;
    readonly info: string;
}

/** Pause je Person in Sekunden, für alle Standard-Befehle gleich. */
export const USER_COOLDOWN = 30;

function standard(name: string, group: CommandGroup, answer: string, rest: Partial<Omit<IStandard, "name" | "group" | "answer">> = {}): IStandard {
    return { name, group, answer, aliases: [], level: "all", cooldown: 10, enabled: true, needs: null, modOnly: false, info: "", ...rest };
}

const epic = { needs: "epic" } as const;
const mods = { level: "mod" } as const;

/** Hat jeder Kanal, löschen geht nicht. */
export const STANDARD: readonly IStandard[] = [
    standard("watchtime", "Zuschauer", "{user} hat schon {user.watchtime} zugeschaut", {
        aliases: ["zeit"],
        cooldown: 30,
        needs: "mod",
        // Speichert etwas über die Zuschauer, das schaltet der Streamer selbst ein.
        enabled: false,
        info: "Zählt, wer im Chat verbunden ist, alle fünf Minuten. Dafür speichern wir Twitch-ID, Name und Minuten deiner Zuschauer. Mit !vergissmich löscht sich jeder selbst.",
    }),
    standard("followage", "Zuschauer", "{user} folgt seit {user.follow}", { aliases: ["follow"], cooldown: 30, needs: "mod" }),
    standard("accountage", "Zuschauer", "Das Konto von {user} gibt es seit {user.age}", { cooldown: 30 }),
    standard("uptime", "Stream", "Live seit {stream.uptime}"),
    standard("commands", "Chat", "{commands}", { aliases: ["befehle"], cooldown: 30 }),
];

/** Richtet sich der Streamer selbst ein. Name, Text und für wen kann er ändern, was sie können, bleibt. */
export const TEMPLATES: readonly IStandard[] = [
    standard("rank", "Rocket League", "{streamer} {rl.playlist}: {rl.rank} {rl.division}, {rl.mmr} MMR", { ...epic, aliases: ["rang", "elo"] }),
    standard("mmr", "Rocket League", "1v1 {rl.mmr.1v1} | 2v2 {rl.mmr.2v2} | 3v3 {rl.mmr.3v3}", epic),
    standard("session", "Rocket League", "Seit {stream.uptime}: {rl.wins} Siege, {rl.losses} Niederlagen ({rl.winrate}), {rl.today} MMR", { ...epic, aliases: ["stand", "wl"] }),
    standard("last", "Rocket League", "Letztes Spiel: {rl.last}", { ...epic, aliases: ["letztes"] }),
    standard("peak", "Rocket League", "Höchststand im {rl.playlist}, seit du Ballcam benutzt: {rl.peak} MMR", { ...epic, cooldown: 30 }),
    standard("reward", "Rocket League", "Season Reward: {rl.reward}", { ...epic, cooldown: 30 }),
    standard("stats", "Rocket League", "Karriere: {rl.goals} Tore, {rl.saves} Paraden", { ...epic, cooldown: 30 }),
    standard("online", "Rocket League", "Gerade spielen {rl.online} Leute Rocket League", { cooldown: 60 }),

    standard("top", "Zuschauer", "Am längsten dabei: {watchtime.top}", {
        cooldown: 60,
        needs: "mod",
        info: "Zählt wie !watchtime, wer im Chat verbunden ist. Dafür speichern wir Twitch-ID, Name und Minuten deiner Zuschauer. Mit !vergissmich löscht sich jeder selbst.",
    }),

    standard("title", "Stream", "{stream.title}", { aliases: ["titel"] }),
    standard("game", "Stream", "{stream.game}", { aliases: ["spiel"] }),
    standard("followers", "Stream", "{streamer} hat {streamer.followers} Follower", { cooldown: 30 }),

    standard("so", "Moderation", "Schaut bei {target} vorbei: twitch.tv/{target}", {
        ...mods,
        aliases: ["shoutout"],
        cooldown: 30,
        needs: "mod",
        info: "Schickt dazu den Shoutout von Twitch. Den gibt es nur, während du live bist, und höchstens alle zwei Minuten.",
    }),
    standard("clip", "Moderation", "Clip ist da: {clip.url}", { ...mods, cooldown: 30, needs: "mod" }),
    standard("cmd", "Moderation", "!cmd add, edit, del: eigene Befehle direkt im Chat", { ...mods, cooldown: 5, modOnly: true }),
    standard("counter", "Moderation", "Stellt eigene Zähler, zum Beispiel !counter tode +", { ...mods, aliases: ["zähler"], cooldown: 5, modOnly: true }),

    standard("lurk", "Chat", "{user} schaut still zu. Viel Spaß!"),
    standard("quote", "Chat", "{quote}", { aliases: ["zitat"], cooldown: 15, info: "Mods fügen mit !quote add ein neues hinzu." }),
    standard("roll", "Chat", "{user} würfelt eine {random:1-100}", { aliases: ["würfel"] }),
];

const BY_NAME = new Map([...STANDARD, ...TEMPLATES].map((one) => [one.name, one]));

/** Standard-Befehl oder Vorlage zu einem Schlüssel. */
export const findTemplate = (key: string | null): IStandard | undefined => (key === null ? undefined : BY_NAME.get(key));

/** Zählt dieser Befehl die Zuschauzeit mit? */
export const tracksTime = (command: { readonly template: string | null }): boolean => command.template === "watchtime" || command.template === "top";

export interface ICategory {
    readonly id: number;
    readonly name: string;
}

export interface ICommand {
    readonly id: number;
    /** Ohne Ausrufezeichen. */
    readonly name: string;
    readonly aliases: readonly string[];
    readonly builtin: boolean;
    /** Woraus er entstanden ist. Daran hängt, was er kann, nicht am Namen. null: leer angelegt. */
    readonly template: string | null;
    /** Nur bei Standard-Befehlen. */
    readonly group: CommandGroup | null;
    /** Nur bei eigenen. null: ohne Kategorie. */
    readonly category: number | null;
    readonly answer: string;
    readonly level: Level;
    readonly cooldown: number;
    readonly cooldownUser: number;
    readonly when: When;
    readonly uses: number;
    readonly enabled: boolean;
    readonly needs: "mod" | "epic" | null;
    readonly modOnly: boolean;
    readonly info: string;
}

/** Was sich einstellen lässt. Name und Kategorie nur bei eigenen. */
export type ICommandChange = Partial<Pick<ICommand, "name" | "aliases" | "answer" | "level" | "cooldown" | "cooldownUser" | "when" | "enabled" | "category">>;

export interface IOwnPlaceholder {
    readonly name: string;
    readonly kind: "text" | "count";
    readonly value: string;
}

export interface IQuote {
    readonly id: number;
    readonly text: string;
    readonly addedAt: number;
}

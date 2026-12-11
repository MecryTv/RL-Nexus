/**
 * Alle Platzhalter an einer Stelle: für die Auflösung im Server, die Info-Seite,
 * die Auswahl im Seitenblatt, die Vorschau und die Suche. Namen wie im Discord Bot.
 */

export interface IPlaceholder {
    /** Ohne Klammern. Mit Doppelpunkt: ein Beispiel für die Werte dahinter. */
    readonly key: string;
    readonly label: string;
    readonly sample: string;
    /** mod: Der Bot muss Moderator sein. epic: braucht ein Epic-Konto. */
    readonly needs?: "mod" | "epic";
}

export interface IPlaceholderGroup {
    readonly name: string;
    readonly hint: string;
    readonly items: readonly IPlaceholder[];
}

export const PLACEHOLDER_GROUPS: readonly IPlaceholderGroup[] = [
    {
        name: "Zuschauer",
        hint: "Von Twitch, über die Person, die schreibt",
        items: [
            { key: "user", label: "Wer den Befehl schreibt", sample: "zuschauer_1" },
            { key: "user.follow", label: "Folgt dir seit", sample: "1 Jahr 3 Monaten", needs: "mod" },
            { key: "user.watchtime", label: "Zuschauzeit bei dir", sample: "38 Std.", needs: "mod" },
            { key: "user.age", label: "Twitch-Konto seit", sample: "4 Jahren" },
            { key: "target", label: "Genannter Name, sonst der Schreiber", sample: "zuschauer_2" },
            { key: "args", label: "Alles hinter dem Befehl", sample: "gg wp" },
            { key: "args.1", label: "Erstes Wort dahinter", sample: "gg" },
        ],
    },
    {
        name: "Kanal und Stream",
        hint: "Von Twitch, über deinen Kanal",
        items: [
            { key: "streamer", label: "Dein Name", sample: "MecryTv" },
            { key: "streamer.followers", label: "Follower", sample: "1.204" },
            { key: "stream.title", label: "Titel", sample: "Ranked 2v2 bis GC" },
            { key: "stream.game", label: "Kategorie", sample: "Rocket League" },
            { key: "stream.uptime", label: "Live seit", sample: "2 Std. 14 Min." },
            { key: "stream.viewers", label: "Zuschauer", sample: "128" },
            { key: "stream.chatters", label: "Leute im Chat", sample: "96", needs: "mod" },
            { key: "stream.url", label: "Link zu deinem Kanal", sample: "twitch.tv/mecrytv" },
        ],
    },
    {
        name: "Rocket League",
        hint: "Von Ballcam, über dein Epic-Konto",
        items: [
            { key: "rl.playlist", label: "Angezeigte Playlist", sample: "2v2", needs: "epic" },
            { key: "rl.rank", label: "Rang", sample: "Champion II", needs: "epic" },
            { key: "rl.division", label: "Division", sample: "Div IV", needs: "epic" },
            { key: "rl.mmr", label: "MMR", sample: "1315", needs: "epic" },
            { key: "rl.mmr.1v1", label: "MMR im 1v1", sample: "1012", needs: "epic" },
            { key: "rl.mmr.2v2", label: "MMR im 2v2", sample: "1315", needs: "epic" },
            { key: "rl.mmr.3v3", label: "MMR im 3v3", sample: "1174", needs: "epic" },
            { key: "rl.today", label: "MMR seit Streamstart", sample: "+27", needs: "epic" },
            { key: "rl.wins", label: "Siege in diesem Stream", sample: "7", needs: "epic" },
            { key: "rl.losses", label: "Niederlagen in diesem Stream", sample: "4", needs: "epic" },
            { key: "rl.winrate", label: "Siegquote in diesem Stream", sample: "64 %", needs: "epic" },
            { key: "rl.streak", label: "Serie", sample: "3 Siege", needs: "epic" },
            { key: "rl.last", label: "Letztes Spiel", sample: "Sieg, +8", needs: "epic" },
            { key: "rl.peak", label: "Höchststand seit Ballcam", sample: "1331", needs: "epic" },
            { key: "rl.reward", label: "Season Reward", sample: "Champion, 7 von 10 Siegen", needs: "epic" },
            { key: "rl.goals", label: "Tore insgesamt", sample: "6.118", needs: "epic" },
            { key: "rl.saves", label: "Paraden insgesamt", sample: "4.399", needs: "epic" },
            { key: "rl.online", label: "Spieler gerade online", sample: "142.380" },
        ],
    },
    {
        name: "Allgemein",
        hint: "Für alles andere",
        items: [
            { key: "commands", label: "Alle Befehle, die gerade an sind", sample: "!followage !uptime !rank !session" },
            { key: "quote", label: "Ein zufälliges Zitat", sample: "„Der Pfosten war schuld“" },
            { key: "watchtime.top", label: "Die ersten fünf nach Zuschauzeit", sample: "zuschauer_2 61 Std., zuschauer_1 38 Std.", needs: "mod" },
            { key: "clip.url", label: "Link zum Clip, nur in !clip", sample: "clips.twitch.tv/beispiel", needs: "mod" },
            { key: "count", label: "Wie oft der Befehl benutzt wurde", sample: "42" },
            { key: "random:1-100", label: "Zufallszahl", sample: "57" },
            { key: "pick:a|b|c", label: "Eins davon", sample: "b" },
            { key: "time", label: "Uhrzeit", sample: "18:26" },
            { key: "date", label: "Datum", sample: "30.11.2026" },
        ],
    },
];

/** „random:1-100“ wird „random“. */
export const baseKey = (key: string): string => key.split(":")[0];

/** {name} oder {name:werte}. Eigene heißen {my.name}, mit Umlauten. */
export const TOKEN = /\{(\p{L}[\p{L}\p{N}_.]*)(?::([^{}]*))?\}/gu;

/** Macht aus „Rang , 1315  MMR“ wieder einen Satz, wenn ein Wert leer war. */
export function smooth(text: string): string {
    return text
        .replace(/\s+/g, " ")
        .replace(/ ([,;])/g, "$1")
        .trim();
}

export const OWN_PREFIX = "my.";

/** Der Wert zu „my.name“, null wenn es ihn nicht gibt. */
export function ownValue(own: Readonly<Record<string, string>>, key: string): string | null {
    const name = key.slice(OWN_PREFIX.length);

    return Object.hasOwn(own, name) ? own[name] : null;
}

/** Zufallszahl im Bereich „von-bis“, null wenn der Bereich nicht stimmt. */
export function roll(range: string, random: () => number): string | null {
    const match = /^(\d{1,9})-(\d{1,9})$/.exec(range.trim());
    if (!match) return null;

    const from = Number(match[1]);
    const to = Number(match[2]);

    return from <= to ? String(from + Math.floor(random() * (to - from + 1))) : null;
}

export function pickOne(list: string, random: () => number): string | null {
    const options = list
        .split("|")
        .map((option) => option.trim())
        .filter(Boolean);

    return options[Math.floor(random() * options.length)] ?? null;
}

const SAMPLES = new Map(PLACEHOLDER_GROUPS.flatMap((group) => group.items).map((item) => [item.key, item.sample]));

/** So sähe die Antwort mit Beispielwerten aus. known: was vom Streamer schon bekannt ist, etwa sein Name. */
export function preview(text: string, own: Readonly<Record<string, string>>, known: Readonly<Record<string, string>> = {}): string {
    return smooth(
        text.replace(TOKEN, (whole: string, name: string, values?: string) => {
            const key = name.toLowerCase();

            if (key.startsWith(OWN_PREFIX)) return ownValue(own, key) ?? whole;

            const sample = Object.hasOwn(known, key) ? known[key] : SAMPLES.get(values === undefined ? key : `${key}:${values}`);
            if (sample !== undefined) return sample;

            // Andere Werte als im Beispiel: das obere Ende und die erste Möglichkeit.
            if (key === "random") return roll(values ?? "", () => 0.999_999_999) ?? "–";
            if (key === "pick") return pickOne(values ?? "", () => 0) ?? "–";

            return whole;
        })
    );
}

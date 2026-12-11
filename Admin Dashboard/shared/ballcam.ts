/**
 * Ballcam, der Twitch Bot (W-0160): was das Admin Dashboard zeigt und
 * einstellt. Entschieden wird in Ballcam (Twitch Bot/server/auth/access.ts),
 * hier steht dieselbe Reihenfolge, um den Stand anzuzeigen.
 */

export const BALLCAM_MODES = ["closed", "locked", "open"] as const;
export type BallcamMode = (typeof BALLCAM_MODES)[number];

export const BALLCAM_MODE_NAMES: Readonly<Record<BallcamMode, string>> = { closed: "Closed Beta", locked: "Geschlossen", open: "Offen" };

export const BALLCAM_SEATS = 500;
export const BALLCAM_ROLES = 20;
export const BALLCAM_NOTE = 100;

export const BALLCAM_LIMIT_KEYS = ["overlays", "cards", "images", "commands", "timers", "categories", "placeholders", "quotes"] as const;
export type BallcamLimit = (typeof BALLCAM_LIMIT_KEYS)[number];
export type BallcamLimits = Readonly<Record<BallcamLimit, number>>;

/** Dieselben Zahlen stehen in Twitch Bot/server/limits.ts. */
export const BALLCAM_LIMITS: Readonly<Record<BallcamLimit, { readonly name: string; readonly min: number; readonly max: number; readonly group: "streamer" | "chat" }>> = {
    overlays: { name: "Overlays", min: 1, max: 20, group: "streamer" },
    cards: { name: "Eigene Karten", min: 1, max: 20, group: "streamer" },
    images: { name: "Bilder für Karten", min: 1, max: 50, group: "streamer" },
    commands: { name: "Eigene Befehle", min: 1, max: 200, group: "streamer" },
    timers: { name: "Timer", min: 1, max: 50, group: "chat" },
    categories: { name: "Kategorien", min: 1, max: 50, group: "chat" },
    placeholders: { name: "Eigene Platzhalter", min: 1, max: 100, group: "chat" },
    quotes: { name: "Zitate", min: 1, max: 1000, group: "chat" },
};

export interface IBallcamRole {
    readonly id: string;
    readonly name: string;
}

export interface IBallcamSettings {
    readonly mode: BallcamMode;
    readonly seats: number;
    readonly roles: readonly IBallcamRole[];
    readonly limits: BallcamLimits;
}

/** Was sich auf einmal ändern lässt. Rollen als IDs, die Namen kennt der Server. */
export interface IBallcamChange {
    readonly mode?: BallcamMode;
    readonly seats?: number;
    readonly roles?: readonly string[];
    readonly limits?: Partial<BallcamLimits>;
}

export type BallcamKind = "allowed" | "blocked";

/** Von Hand freigegeben oder gesperrt. */
export interface IBallcamPerson {
    readonly id: number;
    readonly kind: BallcamKind;
    readonly discordId: string | null;
    readonly twitchId: string | null;
    readonly name: string;
    readonly avatar: string | null;
    readonly note: string;
    readonly byName: string;
    readonly at: number;
}

/** held: hier angehalten. paused: Ballcam hat pausiert, weil die Rolle fehlt. */
export type BallcamState = "active" | "held" | "paused" | "blocked";

export interface IBallcamStreamer {
    readonly id: string;
    readonly login: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly discordId: string | null;
    readonly discordName: string | null;
    readonly state: BallcamState;
    /** Worüber der Zugang kommt, etwa „Beta Tester“ oder „von Hand“. */
    readonly access: string | null;
    /** Notiz zur Freigabe oder Sperre. */
    readonly note: string | null;
    /** Seit wann angehalten oder pausiert. */
    readonly since: number | null;
    /** Wer angehalten hat. */
    readonly heldBy: string | null;
    /** Dann löscht Ballcam die Daten. */
    readonly deleteAt: number | null;
    readonly epic: string | null;
    readonly bot: "mod" | "on" | "off";
    readonly live: boolean;
    readonly lastAt: number;
    readonly createdAt: number;
}

/** Der letzte Herzschlag von Ballcam. */
export interface IBallcamPulse {
    readonly at: number;
    readonly startedAt: number;
    readonly version: string;
    readonly botLogin: string | null;
    readonly twitchOk: boolean;
    /** null: noch nicht gefragt. */
    readonly primeOk: boolean | null;
}

export interface IBallcamView {
    /** Warum es gerade nichts zu zeigen gibt, sonst null. */
    readonly reason: string | null;
    readonly now: number;
    readonly pulse: IBallcamPulse | null;
    /** null: Ballcam lief noch nie, dann gibt es auch nichts einzustellen. */
    readonly settings: IBallcamSettings | null;
    /** Wer zuletzt etwas eingestellt hat. null: Es gilt, was in der .env von Ballcam steht. */
    readonly saved: { readonly by: string | null; readonly at: number } | null;
    readonly seatsUsed: number;
    readonly streamers: readonly IBallcamStreamer[];
    readonly people: readonly IBallcamPerson[];
    /** Die Rolle, die jeder mit einem Beta-Code für den Discord Bot bekommt, und wie viele das sind. */
    readonly testers: { readonly roleId: string; readonly count: number } | null;
}

/** So lange nach dem letzten Herzschlag gilt Ballcam als aus. Er kommt alle 15 Sekunden. */
export const BALLCAM_SILENT_MS = 60_000;

/** So lange bleiben die Daten, wenn jemand pausiert oder angehalten ist. */
export const BALLCAM_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

interface IStanding {
    readonly id: string;
    readonly discordId: string | null;
    readonly accessOk: boolean;
    readonly pausedAt: number | null;
    readonly heldAt: number | null;
}

type Entry = Pick<IBallcamPerson, "kind" | "discordId" | "twitchId" | "note">;

const meets = (streamer: Pick<IStanding, "id" | "discordId">, one: Entry): boolean => one.twitchId === streamer.id || (one.discordId !== null && one.discordId === streamer.discordId);

/** Der Eintrag von Hand, der für diesen Streamer gilt. Gesperrt geht vor. */
export function entryOf<T extends Entry>(streamer: Pick<IStanding, "id" | "discordId">, people: readonly T[]): T | null {
    const own = people.filter((one) => meets(streamer, one));

    return own.find((one) => one.kind === "blocked") ?? own.find((one) => one.kind === "allowed" && one.discordId !== null) ?? null;
}

export function stateOf(streamer: IStanding, people: readonly Entry[], mode: BallcamMode): BallcamState {
    const entry = entryOf(streamer, people);

    if (entry?.kind === "blocked") return "blocked";
    if (streamer.heldAt !== null) return "held";
    if (mode === "open" || entry?.kind === "allowed" || (streamer.accessOk && streamer.pausedAt === null)) return "active";

    return "paused";
}

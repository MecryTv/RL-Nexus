/** Was zwischen Server und Oberfläche hin und her geht. */

import type { CardId, IRankView, ISessionStats } from "./cards.ts";
import type { PlaylistKey } from "./ranks.ts";
import type { ICardDoc } from "./studio.ts";

/** Wie sich die Grenzen verteilen, siehe server/limits.ts. */
export type ILimits = Readonly<Record<"overlays" | "cards" | "images" | "commands" | "categories" | "placeholders" | "quotes" | "timers", number>>;

export type AuthProblem = "guild" | "role" | "blocked" | "held" | "paused" | "closed" | "full" | "taken" | "cancelled" | "unavailable";

/** Hinweise, die nach einer Rückkehr in der Adresse stehen dürfen (/?hinweis=…). */
export const AUTH_HINTS: readonly AuthProblem[] = ["blocked", "held", "closed", "full", "taken", "cancelled", "unavailable"];

/** Wie das Verbinden mit Epic ausging (/einstellungen?epic=…). */
export type EpicHint = "ok" | "taken" | "cancelled" | "unavailable";

export interface IAuthState {
    readonly beta: boolean;
    readonly step: "discord" | "twitch" | "in";
    readonly discord: { readonly name: string; readonly avatar: string | null; readonly role: string | null } | null;
    readonly problem: AuthProblem | null;
    readonly inviteUrl: string | null;
    /** Der Name des eigenen Kanals, wenn es ihn gibt, er aber gerade keinen Zugang hat. Dann lässt sich das Konto hier löschen. */
    readonly account: string | null;
    /** „Geschlossen“: Wer ohne Discord dabei ist, meldet sich direkt mit Twitch an. */
    readonly locked: boolean;
    readonly demo: boolean;
}

/** Was für den ersten Stream noch fehlt. */
export interface ISetup {
    readonly epic: boolean;
    readonly botOn: boolean;
    /** null: nicht bekannt, etwa weil der Bot nicht angemeldet ist. */
    readonly botMod: boolean | null;
    readonly botSignedIn: boolean;
    /** Wie der Bot bei Twitch heißt, null solange er nicht angemeldet ist. */
    readonly botLogin: string | null;
    readonly obs: boolean;
}

export interface IMe {
    readonly id: string;
    readonly login: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly beta: boolean;
    readonly discordName: string | null;
    readonly epic: { readonly name: string | null; readonly linkedAt: number } | null;
    readonly setup: ISetup;
    /** Gab es schon einen Stream mit Ballcam? Vorher zeigt die Übersicht die vier Schritte. */
    readonly hadStream: boolean;
    /** Live seit, null wenn offline. */
    readonly live: number | null;
    /** Wann die Rocket League API zuletzt Ränge geliefert hat. */
    readonly ranksAt: number | null;
    readonly twitchOk: boolean;
    readonly limits: ILimits;
    readonly counts: { readonly overlays: number; readonly commands: number; readonly timers: number };
}

export interface IPlaylistOverview {
    readonly view: IRankView | null;
    readonly stats: ISessionStats;
    /** MMR beim Start der Session. */
    readonly start: number | null;
    /** MMR jetzt, nach einem Stream der Stand an seinem Ende. */
    readonly end: number | null;
    readonly peak: number | null;
}

export interface IOverview {
    readonly live: { readonly since: number; readonly game: string; readonly rocketLeague: boolean } | null;
    /** Der laufende Stream, offline der letzte mit Rocket League. */
    readonly session: { readonly startedAt: number; readonly endedAt: number | null } | null;
    /** Die zuletzt gespielte Playlist. */
    readonly shown: PlaylistKey;
    readonly playlists: Readonly<Record<PlaylistKey, IPlaylistOverview>>;
    readonly updatedAt: number | null;
    /** Die meistbenutzten Befehle dieses Streams. */
    readonly commands: readonly { readonly name: string; readonly count: number }[];
    /** Es läuft Rocket League, aber seit fünf Minuten kam nichts von der Rocket League API. */
    readonly stale: boolean;
}

export const ACTIVITY_FILTERS = ["games", "chat", "system"] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

export interface IActivity {
    /** games: mehrere Spiele auf einmal, Ergebnis unbekannt. */
    readonly kind: "win" | "loss" | "games" | "up" | "down" | "command" | "timer" | "overlay" | "system";
    readonly title: string;
    readonly sub: string;
    readonly delta: number | null;
    readonly at: number;
}

export interface ITimer {
    readonly id: number;
    readonly name: string;
    readonly text: string;
    readonly everyMin: number;
    /** So viele Nachrichten müssen seit dem letzten Mal im Chat stehen. */
    readonly minMessages: number;
    readonly enabled: boolean;
    /** Wann er frühestens schreibt, null wenn aus oder offline. */
    readonly dueAt: number | null;
    /** So viele Nachrichten fehlen noch. */
    readonly missing: number;
}

export type ITimerChange = Partial<Pick<ITimer, "name" | "text" | "everyMin" | "minMessages" | "enabled">>;

export interface IStreamRow {
    readonly id: number;
    readonly startedAt: number;
    readonly endedAt: number | null;
    /** MMR von Spiel zu Spiel in der meistgespielten Playlist, leer ohne Spiel. */
    readonly trend: readonly number[];
    readonly trendPlaylist: PlaylistKey | null;
    readonly playlists: Readonly<Record<PlaylistKey, { readonly wins: number; readonly losses: number; readonly games: number; readonly delta: number; readonly end: number } | null>>;
}

export type PlaylistChoice = "auto" | PlaylistKey;

export interface IOverlay {
    readonly id: number;
    readonly name: string;
    readonly card: CardId;
    /** Eine eigene Karte, sie geht vor. */
    readonly cardId: number | null;
    readonly playlist: PlaylistChoice;
    readonly fxUp: boolean;
    readonly fxDown: boolean;
    /** Nur zeigen, wenn live in Rocket League oder offline. */
    readonly onlyRl: boolean;
    readonly visible: boolean;
    /** Die Adresse für OBS. Geheim. */
    readonly link: string;
    /** In OBS offen. */
    readonly connected: boolean;
}

/** Was sich an einem Overlay ändern lässt. */
export type IOverlayChange = Partial<Pick<IOverlay, "name" | "card" | "cardId" | "playlist" | "fxUp" | "fxDown" | "onlyRl" | "visible">>;

/** Eine eigene Karte aus dem Studio. */
export interface ICard {
    readonly id: number;
    readonly name: string;
    readonly doc: ICardDoc;
    /** Steigt mit jedem Speichern. */
    readonly rev: number;
    readonly updatedAt: number;
}

export interface ICardImage {
    readonly key: string;
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly size: number;
}

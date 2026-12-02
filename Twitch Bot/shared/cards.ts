import { PLACEMENT_MATCHES, TOP_TIER, family, ranked, tierName, toMmr, type Family, type ISkill, type PlaylistKey } from "./ranks.ts";
import type { ICardDoc } from "./studio.ts";

/** Die Karten fürs Overlay und was sie anzeigen. */

/** Ein Spiel der Session. count > 1: so viele auf einmal, dann ist das Ergebnis oft unbekannt. */
export interface IPlayed {
    readonly outcome: "win" | "loss" | null;
    readonly count: number;
    readonly delta: number;
    readonly at: number;
}

/** Werte einer Playlist im laufenden Stream. */
export interface ISessionStats {
    readonly wins: number;
    readonly losses: number;
    /** Über 0 Siege, unter 0 Niederlagen in Folge. */
    readonly streak: number;
    /** MMR seit Streamstart, null ohne Grundlinie. */
    readonly today: number | null;
    readonly games: readonly IPlayed[];
}

export const EMPTY_STATS: ISessionStats = { wins: 0, losses: 0, streak: 0, today: null, games: [] };

/** Mit echtem Minuszeichen. */
export function signed(value: number): string {
    return (value > 0 ? "+" : value < 0 ? "−" : "±") + Math.abs(value);
}

export interface IRankView {
    readonly tier: number;
    readonly name: string;
    /** 0 bis 3, null ohne Division. */
    readonly division: number | null;
    /** null: noch kein Wert. Nie 0. */
    readonly mmr: number | null;
    /** Platzierungsspiele, null wenn sie durch sind. */
    readonly placement: number | null;
    readonly family: Family;
}

/** Vor der zehnten Platzierung zeigt das Spiel weder Rang noch Zahl, also auch hier nicht. */
export function rankView(skill: ISkill | null): IRankView | null {
    if (!skill) return null;
    if (!ranked(skill)) return { tier: 0, name: tierName(0), division: null, mmr: null, placement: skill.placement < PLACEMENT_MATCHES ? skill.placement : null, family: "unranked" };

    return { tier: skill.tier, name: tierName(skill.tier), division: skill.tier === TOP_TIER ? null : skill.division, mmr: toMmr(skill.value), placement: null, family: family(skill.tier) };
}

export const CARD_IDS = ["band", "frame", "tiles", "badge", "ring", "cam", "flag", "plain"] as const;
export type CardId = (typeof CARD_IDS)[number];

export interface ICardInfo {
    readonly name: string;
    readonly hint: string;
    readonly w: number;
    readonly h: number;
    /** Linke obere Ecke auf der Bühne 1920 × 1080. */
    readonly left: number;
    readonly top: number;
}

export const CARDS: Readonly<Record<CardId, ICardInfo>> = {
    band: { name: "Band", hint: "Band am Bildrand", w: 1080, h: 272, left: 0, top: 792 },
    frame: { name: "Rahmen", hint: "Neonrahmen wie die Rangkarte", w: 1010, h: 208, left: 44, top: 828 },
    tiles: { name: "Kacheln", hint: "alle drei Playlists", w: 860, h: 356, left: 44, top: 680 },
    badge: { name: "Spielerkarte", hint: "hochkant, Sammelkarte", w: 350, h: 570, left: 54, top: 255 },
    ring: { name: "Ring", hint: "Division als Ring", w: 620, h: 260, left: 44, top: 776 },
    cam: { name: "Kamerarahmen", hint: "um deine Webcam", w: 660, h: 500, left: 34, top: 34 },
    flag: { name: "Fahne", hint: "schmal am Rand", w: 196, h: 680, left: 0, top: 200 },
    plain: { name: "Schlicht", hint: "nur Text, ohne Fläche", w: 1000, h: 104, left: 44, top: 932 },
};

/** Was das Overlay über die Leitung bekommt. */
export interface IOverlayState {
    readonly visible: boolean;
    readonly card: CardId;
    /** Eine Karte aus dem Studio, sie geht vor. */
    readonly own: ICardDoc | null;
    readonly shown: PlaylistKey;
    /** Fest gewählte Playlist statt „Automatisch“. */
    readonly fixed: boolean;
    readonly ranks: Readonly<Record<PlaylistKey, IRankView | null>>;
    /** Höchste MMR, die Ballcam gesehen hat. */
    readonly peaks: Readonly<Record<PlaylistKey, number | null>>;
    readonly session: Readonly<Record<PlaylistKey, ISessionStats>>;
    readonly fx: { readonly up: boolean; readonly down: boolean };
}

export const EVENT_KINDS = ["win", "loss", "up", "down"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface IOverlayEvent {
    readonly kind: EventKind;
    readonly playlist: PlaylistKey;
    readonly from: IRankView | null;
    readonly to: IRankView;
    readonly at: number;
}

/** closed: in OBS nicht offen. hidden: dort gerade ausgeblendet. Das Ereignis ist für die Vorschau. */
export interface ITested {
    readonly obs: "played" | "closed" | "hidden";
    readonly event: IOverlayEvent;
}

const plainRank = (tier: number): IRankView => ({ tier, name: tierName(tier), division: null, mmr: null, placement: null, family: family(tier) });

/** Champion I, wenn es noch keinen Rang gibt oder keinen darunter. */
const SAMPLE = 16;

/** Zum Ausprobieren: so, als wäre es gerade mit dem eigenen Rang passiert. Ohne Playlist die im Overlay. */
export function testEvent(kind: EventKind, state: IOverlayState, at: number, shown: PlaylistKey = state.shown): IOverlayEvent {
    const view = state.ranks[shown];
    const own = view && view.tier > 1 ? view : plainRank(SAMPLE);
    const below = plainRank(own.tier - 1);

    if (kind === "up") return { kind, playlist: shown, from: below, to: own, at };
    if (kind === "down") return { kind, playlist: shown, from: own, to: below, at };

    return { kind, playlist: shown, from: own, to: own, at };
}

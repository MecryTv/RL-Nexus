import { EMPTY_STATS, rankView, type IOverlayState, type IRankView, type ISessionStats } from "../../shared/cards.ts";
import type { PlaylistKey } from "../../shared/ranks.ts";
import type { ICardDoc } from "../../shared/studio.ts";
import type { IMatchRow, IRankRow, ISessionRow, Starts } from "../tracker/history.ts";
import { toPlayed } from "../tracker/history.ts";
import { sessionStats, shownPlaylist } from "../tracker/stats.ts";
import type { ILive } from "../twitch/helix.ts";
import type { IOverlayRow } from "./store.ts";

/** Was ein Overlay zeigt. Reine Logik, ohne Leitung und Datenbank. */

export interface IVisibility {
    /** Der Zugang zur Beta gilt. */
    readonly access: boolean;
    readonly epic: boolean;
    /** Auf der Übersicht eingeschaltet. */
    readonly shown: boolean;
    readonly live: boolean;
    readonly inRocketLeague: boolean;
    readonly onlyRl: boolean;
}

/** Offline ist es sichtbar, damit man es in OBS einrichten kann. */
export function overlayVisible({ access, epic, shown, live, inRocketLeague, onlyRl }: IVisibility): boolean {
    return access && epic && shown && (!live || inRocketLeague || !onlyRl);
}

export interface IOverlayInput {
    readonly access: boolean;
    readonly epic: boolean;
    readonly ranks: readonly IRankRow[];
    readonly session: ISessionRow | null;
    readonly starts: Starts;
    readonly matches: readonly IMatchRow[];
    readonly live: ILive | null;
    readonly gameId: string;
    /** Die eigenen Karten des Streamers. */
    readonly cards: ReadonlyMap<number, ICardDoc>;
}

const each = <T>(value: (key: PlaylistKey) => T): Record<PlaylistKey, T> => ({ "1v1": value("1v1"), "2v2": value("2v2"), "3v3": value("3v3") });

export function overlayState(row: IOverlayRow, input: IOverlayInput): IOverlayState {
    const own = input.access && input.epic;
    const ranks = own ? input.ranks : [];
    // Nur der laufende Stream zählt. Beendet heißt: Die Karte zeigt den Rang ohne Zahlen von gestern.
    const running = own && input.session !== null && input.session.endedAt === null;
    const matches = running ? input.matches : [];

    const views = each<IRankView | null>((key) => rankView(ranks.find((one) => one.skill.playlist === key)?.skill ?? null));
    const session = each<ISessionStats>((key) => (running ? sessionStats(matches.filter((match) => match.playlist === key).map(toPlayed), input.starts[key] ?? null, views[key]?.mmr ?? null) : EMPTY_STATS));

    return {
        visible: overlayVisible({ access: input.access, epic: input.epic, shown: row.visible, live: input.live !== null, inRocketLeague: input.live?.gameId === input.gameId, onlyRl: row.onlyRl }),
        card: row.card,
        own: (row.cardId !== null && input.cards.get(row.cardId)) || null,
        shown: shownPlaylist(row.playlist, matches.at(-1)?.playlist ?? null, Object.fromEntries(ranks.map((one) => [one.skill.playlist, one.skill]))),
        fixed: row.playlist !== "auto",
        ranks: views,
        peaks: each((key) => ranks.find((one) => one.skill.playlist === key)?.peak ?? null),
        session,
        fx: { up: row.fxUp, down: row.fxDown },
    };
}

import type { ICard, IOverview, PlaylistChoice } from "../../../shared/api";
import type { CardId, IOverlayState } from "../../../shared/cards";
import type { ICardDoc } from "../../../shared/studio";

/** Die eigene Karte eines Overlays, null bei einer fertigen. */
export const ownDoc = (cards: readonly ICard[] | null, cardId: number | null | undefined): ICardDoc | null => cards?.find((card) => card.id === cardId)?.doc ?? null;

/** So sähe das Overlay mit den Werten der Übersicht aus. */
export function previewState(data: IOverview, card: CardId, playlist: PlaylistChoice, own: ICardDoc | null = null): IOverlayState {
    const { playlists } = data;

    return {
        visible: true,
        card,
        own,
        shown: playlist === "auto" ? data.shown : playlist,
        fixed: playlist !== "auto",
        ranks: { "1v1": playlists["1v1"].view, "2v2": playlists["2v2"].view, "3v3": playlists["3v3"].view },
        peaks: { "1v1": playlists["1v1"].peak, "2v2": playlists["2v2"].peak, "3v3": playlists["3v3"].peak },
        session: { "1v1": playlists["1v1"].stats, "2v2": playlists["2v2"].stats, "3v3": playlists["3v3"].stats },
        fx: { up: true, down: true },
    };
}

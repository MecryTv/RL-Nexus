import type { IOverview, PlaylistChoice } from "../../../shared/api";
import type { CardId, IOverlayState } from "../../../shared/cards";

/** So sähe das Overlay mit den Werten der Übersicht aus. */
export function previewState(data: IOverview, card: CardId, playlist: PlaylistChoice): IOverlayState {
    const { playlists } = data;

    return {
        visible: true,
        card,
        shown: playlist === "auto" ? data.shown : playlist,
        fixed: playlist !== "auto",
        ranks: { "1v1": playlists["1v1"].view, "2v2": playlists["2v2"].view, "3v3": playlists["3v3"].view },
        session: { "1v1": playlists["1v1"].stats, "2v2": playlists["2v2"].stats, "3v3": playlists["3v3"].stats },
        fx: { up: true, down: true },
    };
}

import type { JSX } from "react";
import type { IOverview } from "../../../shared/api";
import { CARDS, type CardId, type IOverlayState } from "../../../shared/cards";
import type { PlaylistKey } from "../../../shared/ranks";
import { Card } from "../../cards/Card";
import { Panel } from "../../components/Panel";
import { Stage } from "../../components/Stage";
import { useMedia } from "../../components/useMedia";
import styles from "./OverviewPage.module.scss";

/** So sähe das Overlay mit diesen Werten aus. */
// oxlint-disable-next-line react/only-export-components
export function previewState(data: IOverview, card: CardId, playlist: PlaylistKey | "auto"): IOverlayState {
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

/** Eine Karte an ihrem Platz auf der Bühne. */
export function PlacedCard({ state }: { readonly state: IOverlayState }): JSX.Element {
    const motion = useMedia("(prefers-reduced-motion: no-preference)");
    const { left, top } = CARDS[state.card];

    return (
        <div style={{ position: "absolute", left, top }}>
            <Card state={state} still={!motion} />
        </div>
    );
}

export function OverlayPreview({ data }: { readonly data: IOverview }): JSX.Element {
    return (
        <Panel as="section" className={styles.panel}>
            <div className={styles.head}>
                <h2>Dein Overlay gerade</h2>
            </div>
            <Stage label="Vorschau des Overlays über einem Standbild aus dem Spiel">
                <PlacedCard state={previewState(data, "band", "auto")} />
            </Stage>
        </Panel>
    );
}

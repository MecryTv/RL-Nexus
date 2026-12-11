import type { JSX } from "react";
import type { ICard, IOverlay, IOverview } from "../../../shared/api";
import type { IOverlayState } from "../../../shared/cards";
import { cardCorner } from "../../../shared/studio";
import { ApiError, api } from "../../api/client";
import { useLive } from "../../api/useEvents";
import { Card } from "../../cards/Card";
import { LinkButton } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import { Stage } from "../../components/Stage";
import { Switch } from "../../components/Switch";
import { useMedia } from "../../components/useMedia";
import { useToast } from "../../components/Toast";
import { ownDoc, previewState } from "./preview";
import styles from "./OverviewPage.module.scss";

/** Eine Karte an ihrem Platz auf der Bühne. */
export function PlacedCard({ state, hidden = false }: { readonly state: IOverlayState; readonly hidden?: boolean }): JSX.Element {
    const motion = useMedia("(prefers-reduced-motion: no-preference)");

    return (
        <div className={hidden ? `${styles.placed} ${styles.gone}` : styles.placed} style={cardCorner(state)}>
            <Card state={state} still={!motion} />
        </div>
    );
}

/** Das Overlay, das gerade läuft: das in OBS geöffnete, sonst das erste. */
export function OverlayPreview({ data, epic }: { readonly data: IOverview; readonly epic: boolean }): JSX.Element {
    const overlays = useLive<readonly IOverlay[]>("/api/overlays", "overlays");
    const cards = useLive<readonly ICard[]>("/api/cards", "cards");
    const toast = useToast();
    const overlay = overlays.data?.find((one) => one.connected) ?? overlays.data?.[0];
    // Live in einer anderen Kategorie blendet das Overlay von selbst aus.
    const away = overlay?.onlyRl === true && data.live !== null && !data.live.rocketLeague;

    const show = (visible: boolean): void => {
        if (!overlay) return;

        api(`/api/overlays/${overlay.id}`, { method: "PATCH", body: { visible } })
            .then(() => {
                overlays.reload();
                toast(visible ? "Overlay wird gezeigt" : "Overlay ausgeblendet");
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"));
    };

    return (
        <section id="overlay">
            <Panel className={styles.panel}>
                <div className={styles.head}>
                    <h2>Dein Overlay gerade</h2>
                    {!epic ? <Chip>Wartet auf Epic</Chip> : overlay?.connected ? <Chip tone="green">In OBS</Chip> : overlay && <Chip>Nicht in OBS</Chip>}
                    {overlay && (
                        <label className={styles.show}>
                            Zeigen
                            <Switch bare label="Overlay zeigen" checked={overlay.visible} onChange={show} />
                        </label>
                    )}
                </div>
                <Stage label="Vorschau des Overlays über einem Standbild aus dem Spiel">{epic && <PlacedCard state={previewState(data, overlay?.card ?? "band", overlay?.playlist ?? "auto", ownDoc(cards.data, overlay?.cardId))} hidden={overlay !== undefined && (!overlay.visible || away)} />}</Stage>
                {overlays.data?.length === 0 && (
                    <div className={styles.none}>
                        <p>Du hast noch kein Overlay angelegt.</p>
                        <LinkButton size="sm" href="/overlays">
                            Karte aussuchen
                        </LinkButton>
                    </div>
                )}
            </Panel>
        </section>
    );
}

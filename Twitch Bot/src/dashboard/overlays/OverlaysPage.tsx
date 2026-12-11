import { useState, type JSX } from "react";
import { useSearchParams } from "react-router-dom";
import type { ICard, IOverlay, IOverview } from "../../../shared/api";
import { CARDS, CARD_IDS, type CardId } from "../../../shared/cards";
import { ApiError, api } from "../../api/client";
import { useLive } from "../../api/useEvents";
import { CardThumb } from "../../cards/CardThumb";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { CopyText } from "../../components/CopyText";
import { Panel } from "../../components/Panel";
import { useToast } from "../../components/Toast";
import { Loading } from "../Loading";
import { useLimit } from "../me";
import { PageHead } from "../PageHead";
import { ownDoc, previewState } from "../overview/preview";
import { OverlayPanel } from "./OverlayPanel";
import { OwnCards } from "./OwnCards";
import styles from "./OverlaysPage.module.scss";

/** Die Overlays für OBS und darunter die Karten zum Aussuchen. */
export function OverlaysPage(): JSX.Element {
    const overlays = useLive<readonly IOverlay[]>("/api/overlays", "overlays");
    const cards = useLive<readonly ICard[]>("/api/cards", "cards");
    const overview = useLive<IOverview>("/api/overview", "overview");
    const toast = useToast();
    const [params, setParams] = useSearchParams();
    const [busy, setBusy] = useState(false);

    const list = overlays.data ?? [];
    const limit = useLimit("overlays");
    const full = list.length >= limit;
    const editing = list.find((overlay) => String(overlay.id) === params.get("bearbeiten")) ?? null;

    const edit = (id: number | null): void => setParams(id === null ? {} : { bearbeiten: String(id) }, { replace: true });

    const create = (card: CardId): void => {
        if (full) {
            toast(`Mehr als ${limit} Overlays gehen nicht. Lösch erst eins.`, "error");

            return;
        }

        setBusy(true);
        api<IOverlay>("/api/overlays", { method: "POST", body: { card } })
            .then((overlay) => {
                overlays.reload();
                toast(`Overlay „${overlay.name}“ angelegt`);
                edit(overlay.id);
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    return (
        <>
            <PageHead title="Overlays" text={overlays.data ? `${list.length} von ${limit} benutzt` : undefined}>
                <Button variant="primary" busy={busy} disabled={full} onClick={() => create("band")}>
                    Neues Overlay
                </Button>
            </PageHead>

            <Loading state={overlays}>
                {() =>
                    list.length === 0 ? (
                        <Panel className={styles.empty}>
                            <h2>Noch kein Overlay</h2>
                            <p>Such dir unten eine Karte aus. Du bekommst einen Link, den du in OBS als Browserquelle einfügst.</p>
                        </Panel>
                    ) : (
                        <ul className={styles.list}>
                            {list.map((overlay) => (
                                <li key={overlay.id}>
                                    <Panel className={styles.overlay}>
                                        {overview.data && <CardThumb state={previewState(overview.data, overlay.card, overlay.playlist, ownDoc(cards.data, overlay.cardId))} height={190} dim={!overlay.visible} />}
                                        <div className={styles.body}>
                                            <div className={styles.name}>
                                                <h2>{overlay.name}</h2>
                                                {!overlay.visible && <Chip>Ausgeblendet</Chip>}
                                                {overlay.connected ? <Chip tone="green">In OBS</Chip> : <Chip>Nicht verbunden</Chip>}
                                            </div>
                                            <div className={styles.actions}>
                                                <CopyText variant="primary" text={overlay.link} label="Link kopieren" done="Link kopiert" />
                                                <Button size="sm" onClick={() => edit(overlay.id)}>
                                                    Bearbeiten
                                                </Button>
                                            </div>
                                        </div>
                                    </Panel>
                                </li>
                            ))}
                        </ul>
                    )
                }
            </Loading>

            <OwnCards cards={cards} overlays={list} overview={overview.data} />

            <section id="karten" className={styles.cards}>
                <h2>Fertige Karten</h2>
                <ul className={styles.shelf}>
                    {CARD_IDS.map((card) => (
                        <li key={card}>
                            <button type="button" className={styles.pick} disabled={busy} onClick={() => create(card)}>
                                {overview.data ? <CardThumb state={previewState(overview.data, card, "auto")} height={130} /> : <span className={styles.blank} />}
                                <span className={styles.label}>
                                    <b>{CARDS[card].name}</b>
                                    <small>{CARDS[card].hint}</small>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            </section>

            <OverlayPanel overlay={editing} cards={cards.data} overview={overview.data} onClose={() => edit(null)} onChanged={overlays.reload} />
        </>
    );
}

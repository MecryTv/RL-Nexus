import { useState, type JSX } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { ICard, IOverlay, IOverview } from "../../../shared/api";
import { CARD_TEMPLATES, fromTemplate, type TemplateId } from "../../../shared/studio";
import { ApiError, api } from "../../api/client";
import type { IApiState } from "../../api/useApi";
import { CardThumb } from "../../cards/CardThumb";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { useToast } from "../../components/Toast";
import { useLimit, useMe } from "../me";
import { previewState } from "../overview/preview";
import styles from "./OverlaysPage.module.scss";

const TEMPLATES: readonly TemplateId[] = ["bar", "box", "tall", "text"];

const bricks = (count: number): string => (count === 1 ? "1 Baustein" : `${count} Bausteine`);

/** Die Karten aus dem Studio und die Vorlagen für neue. */
export function OwnCards({ cards, overlays, overview }: { readonly cards: IApiState<readonly ICard[]>; readonly overlays: readonly IOverlay[]; readonly overview: IOverview | null }): JSX.Element | null {
    const toast = useToast();
    const navigate = useNavigate();
    const { me } = useMe();
    const limit = useLimit("cards");
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState<ICard | null>(null);

    if (cards.data === null) return null;

    const list = cards.data;
    const full = list.length >= limit;

    const run = (work: Promise<unknown>): void => {
        setBusy(true);
        work.catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error")).finally(() => setBusy(false));
    };

    const create = (template: TemplateId): void => run(api<ICard>("/api/cards", { method: "POST", body: { template } }).then((card) => navigate(`/karten/${card.id}`)));

    const copy = (card: ICard): void =>
        run(
            api<ICard>(`/api/cards/${card.id}/copy`, { method: "POST", body: {} }).then((made) => {
                cards.reload();
                toast(`„${made.name}“ angelegt`);
            }),
        );

    const remove = (card: ICard): void =>
        run(
            api(`/api/cards/${card.id}`, { method: "DELETE" }).then(() => {
                setAsking(null);
                cards.reload();
                toast("Karte gelöscht");
            }),
        );

    const usedBy = (card: ICard): readonly IOverlay[] => overlays.filter((overlay) => overlay.cardId === card.id);

    const use = (card: ICard): string => {
        const used = usedBy(card);

        return used.some((overlay) => overlay.connected) ? "in OBS" : used.length > 0 ? "in einem Overlay" : "nicht benutzt";
    };

    return (
        <section id="eigene" className={styles.own}>
            <header>
                <h2>Eigene Karten</h2>
                <span>{`${list.length} von ${limit} benutzt`}</span>
                <Button size="sm" busy={busy} disabled={full} onClick={() => create("empty")}>
                    Neue Karte
                </Button>
            </header>
            <ul className={styles.shelf}>
                {list.map((card) => (
                    <li key={card.id} className={styles.card}>
                        <Link to={`/karten/${card.id}`} aria-label={`${card.name} im Studio bearbeiten`}>
                            {overview ? <CardThumb state={previewState(overview, "band", "auto", card.doc)} height={150} /> : <span className={styles.blank} />}
                            <span className={styles.label}>
                                <b>{card.name}</b>
                                <small>{`${use(card)}, ${bricks(card.doc.elements.length)}`}</small>
                            </span>
                        </Link>
                        <div>
                            <button type="button" aria-label={`${card.name} kopieren`} title="Kopieren" disabled={busy || full} onClick={() => copy(card)}>
                                <Icon name="copy" size={17} />
                            </button>
                            <button type="button" aria-label={`${card.name} löschen`} title="Löschen" disabled={busy} onClick={() => setAsking(card)}>
                                <Icon name="trash" size={17} />
                            </button>
                        </div>
                    </li>
                ))}
                {!full && (
                    <>
                        <li>
                            <button type="button" className={`${styles.pick} ${styles.new}`} disabled={busy} onClick={() => create("empty")}>
                                <Icon name="plus" size={28} />
                                <b>Leere Karte</b>
                            </button>
                        </li>
                        {TEMPLATES.map((id) => (
                            <li key={id}>
                                <button type="button" className={styles.pick} disabled={busy} onClick={() => create(id)}>
                                    {overview ? <CardThumb state={previewState(overview, "band", "auto", fromTemplate(id, me?.name ?? ""))} height={150} /> : <span className={styles.blank} />}
                                    <span className={styles.label}>
                                        <b>{`Vorlage: ${CARD_TEMPLATES[id].name}`}</b>
                                        <small>{CARD_TEMPLATES[id].hint}</small>
                                    </span>
                                </button>
                            </li>
                        ))}
                    </>
                )}
            </ul>

            <ConfirmDialog open={asking !== null} title={`„${asking?.name ?? ""}“ löschen?`} confirmLabel="Löschen" tone="danger" busy={busy} onCancel={() => setAsking(null)} onConfirm={() => asking && remove(asking)}>
                <p>{asking && usedBy(asking).length > 0 ? `${usedBy(asking).map((overlay) => `„${overlay.name}“`).join(", ")} zeigt danach wieder die fertige Karte.` : "Das lässt sich nicht zurücknehmen."}</p>
            </ConfirmDialog>
        </section>
    );
}

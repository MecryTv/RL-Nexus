import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import type { ICard, IOverlay, IOverlayChange, IOverview, PlaylistChoice } from "../../../shared/api";
import { CARDS, CARD_IDS, type CardId, type IOverlayEvent } from "../../../shared/cards";
import { PLAYLIST_KEYS, type PlaylistKey } from "../../../shared/ranks";
import { ApiError, api } from "../../api/client";
import { CardThumb } from "../../cards/CardThumb";
import { PlayingCard } from "../../cards/PlayingCard";
import { Button, LinkButton } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { CopyText } from "../../components/CopyText";
import { Field } from "../../components/Field";
import { Note } from "../../components/Note";
import { Segmented } from "../../components/Segmented";
import { SidePanel } from "../../components/SidePanel";
import { Stage } from "../../components/Stage";
import { Switch } from "../../components/Switch";
import { useMedia } from "../../components/useMedia";
import { useToast } from "../../components/Toast";
import { ownDoc, previewState } from "../overview/preview";
import { TryOut } from "./TryOut";
import styles from "./OverlayPanel.module.scss";

const PLAYLISTS: readonly { readonly value: PlaylistChoice; readonly label: string }[] = [{ value: "auto", label: "Automatisch" }, ...PLAYLIST_KEYS.map((value) => ({ value, label: value }))];

function Form({ overlay, cards, overview, onClose, onChanged }: { readonly overlay: IOverlay; readonly cards: readonly ICard[] | null; readonly overview: IOverview | null; readonly onClose: () => void; readonly onChanged: () => void }): JSX.Element {
    const toast = useToast();
    const [name, setName] = useState(overlay.name);
    const [asking, setAsking] = useState<"link" | "delete" | null>(null);
    const [busy, setBusy] = useState(false);
    const [rank, setRank] = useState<IOverlayEvent | null>(null);
    const [game, setGame] = useState<IOverlayEvent | null>(null);
    /** Bei „Automatisch“ die Playlist, die OBS zeigt. Sagt erst der Test. */
    const [tested, setTested] = useState<PlaylistKey | null>(null);
    /** Wie das Overlay heißt, so weit dieses Blatt es weiß. */
    const known = useRef(overlay.name);
    const stage = useRef<HTMLDivElement>(null);
    const motion = useMedia("(prefers-reduced-motion: no-preference)");
    const done = useCallback(() => setRank(null), []);

    const failed = (error: unknown): void => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error");

    /** Speichert sofort, in OBS ist es im selben Augenblick zu sehen. */
    const save = (change: IOverlayChange, undo?: () => void): void => {
        api(`/api/overlays/${overlay.id}`, { method: "PATCH", body: change })
            .then(() => {
                onChanged();
                toast("Gespeichert");
            })
            .catch((error: unknown) => {
                undo?.();
                failed(error);
            });
    };

    // Verglichen mit dem Namen beim Öffnen: Wurde woanders umbenannt, überschreibt dieses Blatt das nicht.
    const saveName = (): void => {
        const before = known.current;
        if (name.trim() === "" || name.trim() === before) return;

        known.current = name.trim();
        save({ name }, () => (known.current = before));
    };

    // Escape schließt das Blatt, ohne dass das Feld den Fokus verliert.
    const leave = useRef(saveName);
    useEffect(() => {
        leave.current = saveName;
    });
    useEffect(() => () => leave.current(), []);

    const act = (path: string, method: "POST" | "DELETE", done: string): void => {
        setBusy(true);
        api(path, { method, body: method === "POST" ? {} : undefined })
            .then(() => {
                setAsking(null);
                onChanged();
                toast(done);
                if (method !== "DELETE") return;

                leave.current = () => undefined;
                onClose();
            })
            .catch(failed)
            .finally(() => setBusy(false));
    };

    const play = (event: IOverlayEvent, missed: boolean): void => {
        // Erst hin, dann los: Ein Sieg ist nach einer Sekunde vorbei.
        if (missed) stage.current?.scrollIntoView({ block: "nearest" });

        setTested(event.playlist);
        if (event.kind === "up" || event.kind === "down") setRank(event);
        else setGame(event);
    };

    const preview = overview && previewState(overview, overlay.card, overlay.playlist, ownDoc(cards, overlay.cardId));

    return (
        <>
            {preview && (
                <div ref={stage}>
                    <Stage label="Vorschau auf der Bühne von OBS">
                        <PlayingCard state={overlay.playlist === "auto" && tested ? { ...preview, shown: tested } : preview} rank={rank} game={game} still={!motion} onDone={done} />
                    </Stage>
                </div>
            )}

            <Field id="overlay-name" label="Name" counter={{ value: name.length, max: 40 }} error={name.trim() === "" ? "Der Name fehlt." : undefined}>
                <input id="overlay-name" type="text" value={name} maxLength={40} autoComplete="off" onChange={(event) => setName(event.target.value)} onBlur={saveName} onKeyDown={(event) => event.key === "Enter" && saveName()} />
            </Field>

            <fieldset className={styles.cards}>
                <legend>Karte</legend>
                <div>
                    {cards?.map((card) => (
                        <label key={card.id}>
                            <input type="radio" name="karte" checked={overlay.cardId === card.id} onChange={() => save({ cardId: card.id })} />
                            <span>
                                {overview && <CardThumb state={previewState(overview, overlay.card, overlay.playlist, card.doc)} height={74} />}
                                <b>{card.name}</b>
                            </span>
                        </label>
                    ))}
                    {CARD_IDS.map((card: CardId) => (
                        <label key={card}>
                            <input type="radio" name="karte" checked={overlay.cardId === null && overlay.card === card} onChange={() => save({ card })} />
                            <span>
                                {overview && <CardThumb state={previewState(overview, card, overlay.playlist)} height={74} />}
                                <b>{CARDS[card].name}</b>
                            </span>
                        </label>
                    ))}
                </div>
            </fieldset>

            {overlay.cardId !== null && (
                <div className={styles.studio}>
                    <LinkButton size="sm" href={`/karten/${overlay.cardId}`}>
                        Im Studio bearbeiten
                    </LinkButton>
                </div>
            )}

            <Segmented name="overlay-playlist" legend="Playlist" options={PLAYLISTS} value={overlay.playlist} onChange={(playlist) => save({ playlist })} />

            <div className={styles.switches}>
                <Switch label="Zeigen" checked={overlay.visible} onChange={(visible) => save({ visible })} />
                <Switch label="Aufstieg abspielen" checked={overlay.fxUp} onChange={(fxUp) => save({ fxUp })} />
                <Switch label="Abstieg abspielen" checked={overlay.fxDown} onChange={(fxDown) => save({ fxDown })} />
                <Switch label="Nur bei Rocket League zeigen" checked={overlay.onlyRl} onChange={(onlyRl) => save({ onlyRl })} />
            </div>

            {overview && <TryOut overlay={overlay} overview={overview} running={rank !== null} onPlay={play} />}

            <div className={styles.link}>
                <b>Link für OBS</b>
                <p>Füg ihn in OBS als Browserquelle ein, Breite 1920 und Höhe 1080. Passt das nicht auf deine Leinwand, wähl die Quelle aus und drück Strg+F. Wer den Link hat, sieht das Overlay, also zeig ihn nicht im Stream.</p>
                <div>
                    <CopyText variant="primary" text={overlay.link} label="Link kopieren" done="Link kopiert" />
                    <Button size="sm" onClick={() => setAsking("link")}>
                        Neuer Link
                    </Button>
                </div>
            </div>

            {overlay.connected && <Note>Dieses Overlay ist gerade in OBS geöffnet. Änderungen sind sofort zu sehen.</Note>}

            <Button variant="danger" size="sm" className={styles.remove} onClick={() => setAsking("delete")}>
                Overlay löschen
            </Button>

            <ConfirmDialog open={asking === "link"} title="Neuen Link machen?" confirmLabel="Neuer Link" busy={busy} onCancel={() => setAsking(null)} onConfirm={() => act(`/api/overlays/${overlay.id}/token`, "POST", "Neuer Link ist da")}>
                <p>Der alte Link geht sofort nicht mehr. Danach musst du den neuen in OBS einfügen.</p>
            </ConfirmDialog>
            <ConfirmDialog open={asking === "delete"} title={`„${overlay.name}“ löschen?`} confirmLabel="Löschen" tone="danger" busy={busy} onCancel={() => setAsking(null)} onConfirm={() => act(`/api/overlays/${overlay.id}`, "DELETE", "Overlay gelöscht")}>
                <p>Der Link geht danach nicht mehr, und die Karte verschwindet in OBS.</p>
            </ConfirmDialog>
        </>
    );
}

/** Ein Overlay einstellen, im Seitenblatt neben der Liste. */
export function OverlayPanel({
    overlay,
    cards,
    overview,
    onClose,
    onChanged,
}: {
    readonly overlay: IOverlay | null;
    readonly cards: readonly ICard[] | null;
    readonly overview: IOverview | null;
    readonly onClose: () => void;
    readonly onChanged: () => void;
}): JSX.Element {
    return (
        <SidePanel open={overlay !== null} title={overlay?.name ?? "Overlay"} onClose={onClose}>
            {overlay && <Form key={overlay.id} overlay={overlay} cards={cards} overview={overview} onClose={onClose} onChanged={onChanged} />}
        </SidePanel>
    );
}

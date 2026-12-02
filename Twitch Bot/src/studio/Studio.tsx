import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { useNavigate } from "react-router-dom";
import type { ICard, IOverlay, IOverview } from "../../shared/api";
import { testEvent, type IOverlayEvent } from "../../shared/cards";
import { addElement, commit, duplicate, inside, moveLayer, patchElement, redo, removeElement, startHistory, undo, type IAdded } from "../../shared/editor";
import type { PlaylistKey } from "../../shared/ranks";
import { CARD_NAME_MAX, MAX_ELEMENTS, dropImage, parseCard, playlistOf, type ElementKind, type ICardDoc, type IElement } from "../../shared/studio";
import { ApiError, api } from "../api/client";
import { useLive } from "../api/useEvents";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon, type IconName } from "../components/Icon";
import { useToast } from "../components/Toast";
import { useMedia } from "../components/useMedia";
import { useNow } from "../components/useNow";
import { formatAgo } from "../format";
import { Board } from "./Board";
import { Dock } from "./Dock";
import { CardInspector, Inspector } from "./Inspector";
import { hitId } from "./kinds";
import { SAMPLE_OPTIONS, firstSample, sampleState, type SampleId } from "./samples";
import styles from "./Studio.module.scss";

interface IDraft {
    readonly name: string;
    readonly doc: ICardDoc;
}

/** Ungespeichertes im Browser: Es übersteht Neuladen, Absturz und eine abgelaufene Sitzung. */
interface IStored extends IDraft {
    readonly rev: number;
    readonly at: number;
}

const draftKey = (id: number): string => `ballcam:karte:${id}`;

function readDraft(card: ICard): IStored | null {
    try {
        const raw = JSON.parse(localStorage.getItem(draftKey(card.id)) ?? "null") as Partial<IStored> | null;
        const doc = raw && parseCard(raw.doc);
        if (!raw || !doc || typeof raw.name !== "string" || typeof raw.rev !== "number" || typeof raw.at !== "number") return null;
        if (raw.name === card.name && JSON.stringify(doc) === JSON.stringify(card.doc)) return null;

        return { name: raw.name.slice(0, CARD_NAME_MAX), doc, rev: raw.rev, at: raw.at };
    } catch {
        return null;
    }
}

/** Ohne Speicher im Browser (privates Fenster, voll) gibt es eben keinen Entwurf. */
function writeDraft(id: number, draft: IStored | null): void {
    try {
        if (draft) localStorage.setItem(draftKey(id), JSON.stringify(draft));
        else localStorage.removeItem(draftKey(id));
    } catch {
        // siehe oben
    }
}

const ARROWS: Readonly<Record<string, readonly [x: number, y: number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Beim Tippen gehören alle Tasten dem Feld, auch Strg Z. */
const typing = (target: EventTarget | null): boolean => target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && ["text", "number", "search"].includes(target.type));
/** Regler, Auswahl, Schalter: Pfeile und Entf gehören dem Feld, Strg Z der Bühne. */
const inField = (target: EventTarget | null): boolean => target instanceof Element && target.closest("input, textarea, select") !== null;

/** Das Karten-Studio für eine Karte. */
export function Studio({ card, overview, streamer }: { readonly card: ICard; readonly overview: IOverview; readonly streamer: string }): JSX.Element {
    const toast = useToast();
    const navigate = useNavigate();
    const motion = useMedia("(prefers-reduced-motion: no-preference)");
    const now = useNow(30_000);
    const overlays = useLive<readonly IOverlay[]>("/api/overlays", "overlays");

    const [history, setHistory] = useState(() => startHistory<IDraft>({ name: card.name, doc: card.doc }));
    const [saved, setSaved] = useState({ draft: history.now, rev: card.rev, at: card.updatedAt });
    /** Beim Ziehen, noch kein Schritt. */
    const [live, setLive] = useState<ICardDoc | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    const [sample, setSample] = useState<SampleId>(() => firstSample(overview));
    const [rank, setRank] = useState<IOverlayEvent | null>(null);
    const [game, setGame] = useState<IOverlayEvent | null>(null);
    const [asking, setAsking] = useState<"leave" | "stale" | null>(null);
    const [busy, setBusy] = useState(false);
    const [offer, setOffer] = useState(() => readDraft(card));

    const { name, doc } = history.now;
    const shown = live ?? doc;
    const state = sampleState(sample, overview, shown);
    const element = shown.elements.find((one) => one.id === selected) ?? null;
    const dirty = history.now !== saved.draft;
    const done = useCallback(() => setRank(null), []);

    useEffect(() => {
        document.title = `${name || "Karte"} · Karten-Studio · Ballcam`;
    }, [name]);

    const failed = (error: unknown): void => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error");

    /* ------------------------------------------------------------- Ändern */

    /** Als Funktion geht es vom neuesten Stand aus, auch in Rückrufen, die erst nach einer Weile kommen (Hochladen). */
    const change = (next: ICardDoc | ((now: ICardDoc) => ICardDoc), key = ""): void => {
        setLive(null);
        setHistory((old) => {
            const to = typeof next === "function" ? next(old.now.doc) : next;

            return commit(old, to === old.now.doc ? old.now : { ...old.now, doc: to }, key, Date.now());
        });
    };

    /** Für Einfügen, das die neue ID braucht. */
    const current = useRef(doc);
    useEffect(() => {
        current.current = doc;
    });

    const patch = (id: string, part: Partial<IElement>, key: string): void => change((now) => patchElement(now, id, part), key);

    /** Auswählen und hinspringen, damit gleich die Pfeiltasten gehen. */
    const focus = (id: string): void => {
        setSelected(id);
        requestAnimationFrame(() => document.getElementById(hitId(id))?.focus());
    };

    const insert = (added: IAdded | null): void => {
        if (!added) {
            toast(`Mehr als ${MAX_ELEMENTS} Bausteine gehen nicht.`, "error");

            return;
        }

        change(added.doc);
        focus(added.id);
    };

    const add = (kind: ElementKind, part?: Partial<IElement>): void => insert(addElement(current.current, kind, part));

    const remove = (id: string): void => {
        setSelected(null);
        change((now) => removeElement(now, id));
        // Der Fokus lag auf dem, was weg ist.
        requestAnimationFrame(() => document.getElementById("studio")?.focus());
    };

    /** Ein gelöschtes Bild fällt auch hier heraus, auf dem Server ist es schon weg. */
    const imageGone = (key: string): void => change((now) => dropImage(now, key));

    const step = (to: typeof undo): void => {
        setLive(null);
        setHistory((old) => to(old));
    };

    /* ----------------------------------------------------------- Speichern */

    const write = async (draft: IDraft, rev: number): Promise<void> => {
        const next = await api<ICard>(`/api/cards/${card.id}`, { method: "PATCH", body: { rev, ...draft } });

        setSaved({ draft, rev: next.rev, at: next.updatedAt });
        toast("Gespeichert");
    };

    const save = (): void => {
        if (busy) return;
        if (name.trim() === "") {
            toast("Der Name fehlt.", "error");

            return;
        }

        setBusy(true);
        write(history.now, saved.rev)
            .catch((error: unknown) => (error instanceof ApiError && error.code === "stale" ? setAsking("stale") : failed(error)))
            .finally(() => setBusy(false));
    };

    const overwrite = (): void => {
        setBusy(true);
        api<readonly ICard[]>("/api/cards")
            .then((cards) => write(history.now, cards.find((one) => one.id === card.id)?.rev ?? saved.rev))
            .catch(failed)
            .finally(() => {
                setBusy(false);
                setAsking(null);
            });
    };

    const use = (): void => {
        setBusy(true);
        api<IOverlay>("/api/overlays", { method: "POST", body: { cardId: card.id } })
            .then((overlay) => {
                overlays.reload();
                toast(`Overlay „${overlay.name}“ angelegt. Den Link für OBS findest du unter Overlays.`);
            })
            .catch(failed)
            .finally(() => setBusy(false));
    };

    /* ----------------------------------------------------------- Entwurf */

    useEffect(() => {
        // Erst entscheiden, sonst wäre der alte Entwurf schon überschrieben.
        if (!offer) writeDraft(card.id, dirty ? { ...history.now, rev: saved.rev, at: Date.now() } : null);
    }, [card.id, history.now, dirty, saved.rev, offer]);

    const restore = (): void => {
        if (!offer) return;

        setHistory((old) => commit(old, { name: offer.name, doc: offer.doc }, "", Date.now()));
        // Ist die Karte seitdem woanders gespeichert worden, fragt das Speichern nach.
        setSaved((old) => ({ ...old, rev: offer.rev }));
        setOffer(null);
    };

    /* ----------------------------------------------------------- Verlassen */

    const leave = (): void => {
        if (dirty) setAsking("leave");
        else navigate("/overlays");
    };

    const discard = (): void => {
        writeDraft(card.id, null);
        navigate("/overlays", { replace: true });
    };

    useEffect(() => {
        if (!dirty) return;

        const warn = (event: BeforeUnloadEvent): void => event.preventDefault();

        window.addEventListener("beforeunload", warn);

        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty]);

    /** Ein zweiter Eintrag für dieselbe Seite, einmal: Zurück landet erst dort und fragt, solange etwas ungespeichert ist. */
    const extra = useRef(false);
    const unsaved = useRef(dirty);
    useEffect(() => {
        unsaved.current = dirty;
        if (!dirty || extra.current) return;

        extra.current = true;
        window.history.pushState(window.history.state, "", window.location.href);
    }, [dirty]);

    useEffect(() => {
        const here = window.location.pathname;
        const back = (): void => {
            if (!extra.current || window.location.pathname !== here) return;

            if (unsaved.current) {
                window.history.pushState(window.history.state, "", window.location.href);
                setAsking("leave");
            } else {
                // Alles gespeichert: ein Klick auf Zurück soll auch gehen.
                extra.current = false;
                window.history.back();
            }
        };

        window.addEventListener("popstate", back);

        return () => window.removeEventListener("popstate", back);
    }, []);

    /* -------------------------------------------------------------- Tasten */

    const keys = (event: KeyboardEvent): void => {
        if (document.querySelector("dialog[open]")) return;

        const command = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        const run = (action: () => void): void => {
            event.preventDefault();
            action();
        };

        if (command && key === "s") return run(() => dirty && save());
        // Sonst legt der Browser ein Lesezeichen an.
        if (command && key === "d") return run(() => element && !typing(event.target) && insert(duplicate(doc, element.id)));
        if (typing(event.target)) return;
        if (command && key === "z") return run(() => step(event.shiftKey ? redo : undo));
        if (command && key === "y") return run(() => step(redo));
        if (!element || inField(event.target)) return;
        if (event.key === "Escape") return run(() => setSelected(null));
        if (element.locked) return;
        if (event.key === "Delete" || event.key === "Backspace") return run(() => remove(element.id));

        const arrow = ARROWS[event.key];
        if (!arrow || command || event.altKey) return;

        const far = event.shiftKey ? 10 : 1;
        run(() => patch(element.id, inside({ ...element, x: element.x + arrow[0] * far, y: element.y + arrow[1] * far }), `${element.id} pfeil`));
    };

    const latest = useRef(keys);
    useEffect(() => {
        latest.current = keys;
    });
    useEffect(() => {
        const listener = (event: KeyboardEvent): void => latest.current(event);

        window.addEventListener("keydown", listener);

        return () => window.removeEventListener("keydown", listener);
    }, []);

    /* ------------------------------------------------------------ Anzeigen */

    const play = (kind: "up" | "win", playlist?: PlaylistKey): void => {
        const event = testEvent(kind, state, Date.now(), playlist);

        if (kind === "up") setRank(event);
        else setGame(event);
    };

    const tool = (icon: IconName, label: string, action: () => void, disabled = false): JSX.Element => (
        <button type="button" aria-label={label} title={label} disabled={disabled} onClick={action}>
            <Icon name={icon} size={18} />
        </button>
    );

    return (
        <main id="studio" className={styles.studio} tabIndex={-1}>
            <header className={styles.top}>
                <button type="button" className={styles.icon} aria-label="Zurück zu den Overlays" onClick={leave}>
                    <Icon name="back" />
                </button>
                <label className={styles.name}>
                    <span className="u-sr">Name der Karte</span>
                    <input type="text" value={name} maxLength={CARD_NAME_MAX} autoComplete="off" aria-invalid={name.trim() === ""} onChange={(event) => setHistory((old) => commit(old, { ...old.now, name: event.target.value }, "name", Date.now()))} />
                </label>
                <small className={styles.state} role="status">
                    {dirty ? "Nicht gespeichert" : `Gespeichert ${formatAgo(now - saved.at)}`}
                </small>

                <div className={styles.steps}>
                    <button type="button" className={styles.icon} aria-label="Rückgängig" title="Rückgängig (Strg Z)" disabled={history.past.length === 0} onClick={() => step(undo)}>
                        <Icon name="undo" />
                    </button>
                    <button type="button" className={styles.icon} aria-label="Wiederholen" title="Wiederholen (Strg Y)" disabled={history.future.length === 0} onClick={() => step(redo)}>
                        <Icon name="redo" />
                    </button>
                </div>

                <label className={styles.sample}>
                    <span className="u-sr">Vorschau mit</span>
                    <select value={sample} onChange={(event) => setSample(event.target.value as SampleId)}>
                        {SAMPLE_OPTIONS.map((option) => (
                            <option key={option.id} value={option.id}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                </label>
                <Button size="sm" className={styles.test} aria-disabled={rank !== null || undefined} onClick={() => rank === null && play("up")}>
                    Aufstieg testen
                </Button>
                <Button variant="primary" busy={busy} disabled={!dirty} onClick={save}>
                    Speichern
                </Button>
            </header>

            <div className={styles.body}>
                <Board
                    doc={doc}
                    live={shown}
                    state={state}
                    selected={selected}
                    rank={rank}
                    game={game}
                    still={!motion}
                    onSelect={setSelected}
                    onLive={setLive}
                    onCommit={change}
                    onDone={done}
                    bar={
                        element && (
                            <>
                                {tool("up", "Weiter nach vorn", () => change(moveLayer(doc, element.id, 1)), doc.elements.at(-1)?.id === element.id)}
                                {tool("down", "Weiter nach hinten", () => change(moveLayer(doc, element.id, -1)), doc.elements[0]?.id === element.id)}
                                {tool("copy", "Duplizieren", () => insert(duplicate(doc, element.id)))}
                                {tool(element.locked ? "lock" : "unlock", element.locked ? "Entsperren" : "Sperren", () => patch(element.id, { locked: !element.locked }, ""))}
                                {tool("trash", "Löschen", () => remove(element.id), element.locked)}
                            </>
                        )
                    }
                />
                {element ? (
                    <Inspector key={element.id} element={element} state={state} onPatch={(part, key) => patch(element.id, part, key)} onClose={() => setSelected(null)} onTry={() => play("win", playlistOf(element, state))} onImageGone={imageGone} />
                ) : (
                    <CardInspector doc={doc} usedIn={overlays.data?.filter((one) => one.cardId === card.id).map((one) => one.name) ?? null} busy={busy} onEnter={(enter) => change({ ...doc, enter })} onUse={use} />
                )}
                <Dock
                    doc={doc}
                    state={state}
                    streamer={streamer}
                    selected={selected}
                    onAdd={add}
                    onImageGone={imageGone}
                    onChange={change}
                    onSelect={focus}
                    onTemplate={(next, told) => {
                        setSelected(null);
                        change(next);
                        toast(told);
                    }}
                />
            </div>

            <ConfirmDialog open={offer !== null} title="Nicht gespeicherter Stand" confirmLabel="Wiederherstellen" cancelLabel="Verwerfen" onCancel={() => setOffer(null)} onConfirm={restore}>
                {offer && <p>{`Hier liegt noch ein Stand von „${offer.name}“, der ${formatAgo(now - offer.at)} nicht gespeichert wurde. Wiederherstellen?`}</p>}
            </ConfirmDialog>
            <ConfirmDialog open={asking === "leave"} title="Ohne Speichern gehen?" confirmLabel="Verwerfen" tone="danger" onCancel={() => setAsking(null)} onConfirm={discard}>
                <p>Deine Änderungen an „{saved.draft.name}“ gehen dabei verloren.</p>
            </ConfirmDialog>
            <ConfirmDialog open={asking === "stale"} title="Woanders gespeichert" confirmLabel="Überschreiben" tone="danger" busy={busy} onCancel={() => setAsking(null)} onConfirm={overwrite}>
                <p>Diese Karte wurde inzwischen in einem anderen Tab gespeichert. Überschreiben ersetzt den Stand von dort.</p>
            </ConfirmDialog>
        </main>
    );
}

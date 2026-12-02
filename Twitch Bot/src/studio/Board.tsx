import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type JSX, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { IOverlayEvent, IOverlayState } from "../../shared/cards";
import { HANDLES, inside, patchElement, resize, rotation, snap, type Handle, type IGuide } from "../../shared/editor";
import { STAGE, elementName, elementText, type ICardDoc, type IElement } from "../../shared/studio";
import { PlayingCard } from "../cards/PlayingCard";
import { hitId } from "./kinds";
import styles from "./Board.module.scss";

/** So viele Bildpunkte auf dem Schirm rastet ein Baustein, und so weit muss man ziehen, bis er sich bewegt. */
const SNAP_PX = 7;
const START_PX = 3;
/** So viel Platz braucht die Leiste über der Auswahl. */
const BAR_PX = 48;
/** Darunter sitzen die Griffe außen, sonst deckten sie den Baustein zu und er ließe sich nicht mehr greifen. */
const SMALL_PX = 60;
/** Darunter fehlen die Griffe an den Seiten, die Ecken reichen. */
const SIDE_PX = 48;
const MODIFIERS = ["Shift", "Alt", "Control", "Meta"];

interface IDrag {
    readonly kind: "move" | "rotate" | Handle;
    readonly start: IElement;
    readonly x: number;
    readonly y: number;
    /** War schon ausgewählt. Ein Klick ohne Ziehen nimmt dann, was darunter liegt. */
    readonly again: boolean;
    /** Wer zieht. Ein zweiter Finger stört den Zug nicht. */
    readonly pointer: number;
    readonly target: HTMLElement;
    /** Wohin es bisher geht, null solange noch nichts bewegt ist. */
    to: ICardDoc | null;
}

/** Wie groß die Bühne in die freie Fläche passt. */
function useScale(): readonly [RefObject<HTMLDivElement | null>, number] {
    const ref = useRef<HTMLDivElement>(null);
    const [scale, setScale] = useState(0);

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;

        const measure = (): void => setScale(Math.max(0.05, Math.min(element.clientWidth / STAGE.w, element.clientHeight / STAGE.h)));

        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);

        return () => observer.disconnect();
    }, []);

    return [ref, scale];
}

/** Die Bühne: die Karte, darüber unsichtbare Flächen zum Anfassen und die Auswahl. */
export function Board({
    doc,
    live,
    state,
    selected,
    rank,
    game,
    still,
    bar,
    onSelect,
    onLive,
    onCommit,
    onDone,
}: {
    /** Der letzte feste Stand, von ihm aus wird gezogen. */
    readonly doc: ICardDoc;
    /** Was gerade zu sehen ist. */
    readonly live: ICardDoc;
    readonly state: IOverlayState;
    readonly selected: string | null;
    readonly rank: IOverlayEvent | null;
    readonly game: IOverlayEvent | null;
    readonly still: boolean;
    /** Die kleine Leiste an der Auswahl. */
    readonly bar: ReactNode;
    readonly onSelect: (id: string | null) => void;
    readonly onLive: (doc: ICardDoc | null) => void;
    readonly onCommit: (doc: ICardDoc) => void;
    readonly onDone: () => void;
}): JSX.Element {
    const [ref, scale] = useScale();
    const stage = useRef<HTMLDivElement>(null);
    const drag = useRef<IDrag | null>(null);
    /** Meldet die Zeiger und Tasten des laufenden Zugs wieder ab. */
    const unwatch = useRef<(() => void) | null>(null);
    const [guides, setGuides] = useState<readonly IGuide[]>([]);
    const [image, setImage] = useState(true);
    const element = live.elements.find((one) => one.id === selected && !one.hidden) ?? null;

    const stop = (): void => {
        unwatch.current?.();
        unwatch.current = null;
        drag.current = null;
        setGuides([]);
    };

    /** Escape, ein abgebrochener Zeiger oder eine andere Auswahl: Es bleibt, wie es vor dem Zug war. */
    const cancel = (): void => {
        if (!drag.current) return;

        stop();
        onLive(null);
    };

    const move = (event: globalThis.PointerEvent): void => {
        const now = drag.current;
        if (!now) return;

        const [dx, dy] = [event.clientX - now.x, event.clientY - now.y];
        if (now.to === null && Math.hypot(dx, dy) < START_PX) return;

        const { start, kind } = now;
        let change: Partial<IElement>;

        if (kind === "move") {
            const box = { x: start.x + dx / scale, y: start.y + dy / scale, w: start.w, h: start.h };
            const others = doc.elements.filter((one) => one.id !== start.id && !one.hidden);
            // Mit Alt ohne Rasten.
            const to = event.altKey ? { ...box, guides: [] } : snap(box, others, SNAP_PX / scale);

            setGuides(to.guides);
            change = inside({ ...box, x: to.x, y: to.y });
        } else if (kind === "rotate") {
            const rect = stage.current!.getBoundingClientRect();

            change = { rotate: rotation(event.clientX - rect.left - (start.x + start.w / 2) * scale, event.clientY - rect.top - (start.y + start.h / 2) * scale, event.shiftKey) };
        } else {
            // Abzeichen und Bilder behalten ihr Seitenverhältnis, Umschalt dreht das um.
            const ratio = start.kind === "crest" || start.kind === "image";

            change = resize(start, start.rotate, kind, dx / scale, dy / scale, ratio !== event.shiftKey);
        }

        now.to = patchElement(doc, start.id, change);
        onLive(now.to);
    };

    const end = (event: globalThis.PointerEvent): void => {
        const now = drag.current;

        stop();
        if (now?.to) return onCommit(now.to);
        if (!now?.again) return;

        const under = document.elementsFromPoint(event.clientX, event.clientY).filter((one): one is HTMLElement => one instanceof HTMLElement && one.classList.contains(styles.hit));

        under[(under.indexOf(now.target) + 1) % under.length]?.focus();
    };

    /** Der Zug hört am ganzen Fenster zu: Griffe verschwinden mitten im Zug, und Escape soll ihn abbrechen. */
    const begin = (event: PointerEvent<HTMLElement>, kind: IDrag["kind"], start: IElement): void => {
        event.stopPropagation();
        if (event.button !== 0 || start.locked || drag.current) return;

        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { kind, start, x: event.clientX, y: event.clientY, again: kind === "move" && start.id === selected, pointer: event.pointerId, target: event.currentTarget, to: null };

        const mine =
            (handler: (event: globalThis.PointerEvent) => void) =>
            (event: globalThis.PointerEvent): void => {
                if (event.pointerId === drag.current?.pointer) handler(event);
            };
        const pointer = { pointermove: mine(move), pointerup: mine(end), pointercancel: mine(cancel) };
        // Während des Zugs gehören die Tasten ihm: kein Entf, kein Strg Z mitten drin.
        const key = (event: KeyboardEvent): void => {
            if (MODIFIERS.includes(event.key)) return;

            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.key === "Escape") cancel();
        };

        for (const [type, handler] of Object.entries(pointer)) window.addEventListener(type as "pointermove", handler);
        window.addEventListener("keydown", key, true);
        unwatch.current = () => {
            for (const [type, handler] of Object.entries(pointer)) window.removeEventListener(type as "pointermove", handler);
            window.removeEventListener("keydown", key, true);
        };
    };

    // Eine andere Auswahl beendet den Zug, und beim Verlassen hört niemand mehr zu.
    useEffect(() => {
        if (drag.current && drag.current.start.id !== selected) cancel();
    });
    useEffect(() => () => unwatch.current?.(), []);

    // Gedreht ist der Baustein höher, die Leiste sitzt über seiner höchsten Ecke.
    const angle = ((element?.rotate ?? 0) * Math.PI) / 180;
    const half = element ? (Math.abs(element.h * Math.cos(angle)) + Math.abs(element.w * Math.sin(angle))) / 2 : 0;
    const middle = element ? element.y + element.h / 2 : 0;
    const top = (middle - half) * scale - BAR_PX;
    const below = Math.min((middle + half) * scale + 36, STAGE.h * scale - BAR_PX);

    return (
        <div className={styles.area} onPointerDown={() => !drag.current && onSelect(null)}>
            <div ref={ref} className={styles.fit}>
                {scale > 0 && (
                    <div ref={stage} className={styles.frame} style={{ width: STAGE.w * scale, height: STAGE.h * scale }}>
                        <div className={styles.clip}>
                            {image && <img className={styles.game} src="/login/stage.webp" alt="" draggable={false} onError={() => setImage(false)} />}
                            <div className={styles.stage} style={{ transform: `scale(${scale})` }} aria-hidden="true">
                                <PlayingCard state={state} rank={rank} game={game} still={still} editing onDone={onDone} />
                            </div>
                        </div>

                        <div className={styles.hits} style={{ transform: `scale(${scale})`, "--unscale": 1 / scale } as CSSProperties} role="group" aria-label="Bausteine auf der Bühne">
                            {live.elements.map(
                                (one) =>
                                    !one.hidden && (
                                        <button
                                            key={one.id}
                                            id={hitId(one.id)}
                                            type="button"
                                            className={one.locked ? `${styles.hit} ${styles.locked}` : styles.hit}
                                            aria-pressed={one.id === selected}
                                            aria-label={[elementName(one), ["shape", "image", "text"].includes(one.kind) ? "" : (elementText(one, state) ?? "ohne Wert"), one.locked ? "gesperrt" : ""].filter(Boolean).join(", ")}
                                            style={{ left: one.x, top: one.y, width: one.w, height: one.h, transform: one.rotate === 0 ? undefined : `rotate(${one.rotate}deg)` }}
                                            onFocus={() => onSelect(one.id)}
                                            onPointerDown={(event) => {
                                                // Ein zweiter Finger wählt nichts anderes, solange der erste zieht.
                                                if (drag.current) return event.stopPropagation();
                                                onSelect(one.id);
                                                begin(event, "move", one);
                                            }}
                                        />
                                    ),
                            )}
                        </div>

                        {guides.map((guide) => (
                            <i key={guide.axis} className={styles.guide} style={guide.axis === "x" ? { left: guide.at * scale, top: 0, bottom: 0, width: 1 } : { top: guide.at * scale, left: 0, right: 0, height: 1 }} />
                        ))}

                        {element && (
                            <>
                                <div
                                    className={[styles.pick, element.locked && styles.still, Math.min(element.w, element.h) * scale < SMALL_PX && styles.small].filter(Boolean).join(" ")}
                                    style={{ left: element.x * scale, top: element.y * scale, width: element.w * scale, height: element.h * scale, transform: `rotate(${element.rotate}deg)` }}
                                >
                                    {!element.locked && (
                                        <>
                                            {HANDLES.filter((handle) => handle.length === 2 || (handle === "n" || handle === "s" ? element.w : element.h) * scale >= SIDE_PX).map((handle) => (
                                                <i key={handle} className={styles.handle} data-handle={handle} onPointerDown={(event) => begin(event, handle, element)} />
                                            ))}
                                            <i className={styles.turn} onPointerDown={(event) => begin(event, "rotate", element)} />
                                        </>
                                    )}
                                </div>
                                <div className={styles.bar} style={{ left: Math.max(0, Math.min(element.x * scale, STAGE.w * scale - 200)), top: top < -BAR_PX ? below : Math.max(top, -BAR_PX + 4) }} onPointerDown={(event) => event.stopPropagation()}>
                                    {bar}
                                </div>
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

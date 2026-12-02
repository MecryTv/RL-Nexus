import { useEffect, useState, type CSSProperties, type JSX } from "react";
import { EMPTY_STATS, type IOverlayState } from "../../shared/cards";
import { TIER_DIVISIONS, family } from "../../shared/ranks";
import { TONES, elementSign, elementText, playlistOf, type ICardDoc, type IElement } from "../../shared/studio";
import { Icon } from "../components/Icon";
import { crest } from "./crests";
import { fitText } from "./measure";
import { Games } from "./parts";
import { useCount } from "./useCount";
import styles from "./OwnCard.module.scss";

/** Eine Karte aus dem Studio auf der Bühne 1920 × 1080. In OBS, in der Vorschau und im Studio dieselbe. */

const tone = (color: string): string => ((TONES as readonly string[]).includes(color) ? `var(--${color})` : color);

function ink(element: IElement, state: IOverlayState): string {
    if (element.color !== "auto") return tone(element.color);

    const sign = elementSign(element, state);

    return sign > 0 ? "var(--win)" : sign < 0 ? "var(--loss)" : "var(--ink)";
}

function corners(cut: number, radius: number): CSSProperties {
    if (cut <= 0) return { borderRadius: radius };

    return {
        clipPath: `polygon(${cut}px 0, calc(100% - ${cut}px) 0, 100% ${cut}px, 100% calc(100% - ${cut}px), calc(100% - ${cut}px) 100%, ${cut}px 100%, 0 calc(100% - ${cut}px), 0 ${cut}px)`,
    };
}

function Shape({ element }: { readonly element: IElement }): JSX.Element {
    const { fill, fill2, angle, radius, cut, skew, border, borderColor } = element;
    const background = fill2 === "" ? tone(fill) : `linear-gradient(${angle}deg, ${tone(fill)}, ${tone(fill2)})`;

    return (
        <div className={styles.full} style={skew === 0 ? undefined : { transform: `skewX(${-skew}deg)` }}>
            {border > 0 && <div className={styles.full} style={{ background: tone(borderColor), ...corners(cut, radius) }} />}
            {/* Innen etwas weniger abgeschrägt, damit der Rand überall gleich breit ist. */}
            <div className={styles.full} style={{ inset: border, background, ...corners(cut - border * 0.6, Math.max(0, radius - border)) }} />
        </div>
    );
}

/** Nach einem Fehler neu versuchen: Antwortet der Server wieder, soll das Bild im Stream zurückkommen. */
const RETRY_MS = 15_000;

function Picture({ element, editing }: { readonly element: IElement; readonly editing: boolean }): JSX.Element | null {
    const [failed, setFailed] = useState({ key: "", tries: 0 });
    const broken = failed.key !== "" && failed.key === element.image;

    useEffect(() => {
        if (!broken) return;

        const timer = setTimeout(() => setFailed((old) => ({ key: "", tries: old.tries + 1 })), RETRY_MS);

        return () => clearTimeout(timer);
    }, [broken]);

    if (element.image === "" || broken) return editing ? <div className={styles.blank}>Bild</div> : null;

    // Eine neue Adresse je Versuch, sonst nähme der Browser den Fehler aus dem Speicher.
    const src = `/api/images/${element.image}${failed.tries > 0 ? `?neu=${failed.tries}` : ""}`;

    return <img className={styles.image} style={{ objectFit: element.fit }} src={src} alt="" draggable={false} onError={() => setFailed((old) => ({ ...old, key: element.image }))} />;
}

/** Sobald die Schriften da sind, passen die Breiten. */
function useFonts(): void {
    const [, setReady] = useState(false);

    useEffect(() => {
        let gone = false;

        Promise.all(["700 20px Oxanium", "700 20px Rajdhani"].map((font) => document.fonts.load(font)))
            .catch(() => undefined)
            .finally(() => !gone && setReady(true));

        return () => {
            gone = true;
        };
    }, []);
}

function Words({ element, text, flame }: { readonly element: IElement; readonly text: string; readonly flame: boolean }): JSX.Element {
    const { font, size, w, align, upper, shadow } = element;
    const shown = upper ? text.toUpperCase() : text;

    return (
        <div
            className={styles.words}
            style={{
                fontFamily: `var(--f-${font})`,
                // Die Flamme ist 0.9em breit, dazu 0.2em Abstand: Sie wächst und schrumpft mit der Schrift.
                fontSize: fitText(shown, font, size, w, flame ? 1.1 : 0),
                justifyContent: align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center",
                textShadow: shadow ? "0 2px 4px rgb(0 0 0 / 70%), 0 4px 18px rgb(0 0 0 / 70%)" : undefined,
            }}
        >
            {flame && <Icon name="flame" size="0.9em" strokeWidth={2.4} />}
            <span>{shown}</span>
        </div>
    );
}

/** Die Zahl zählt zur neuen hoch. */
function Mmr({ element, value }: { readonly element: IElement; readonly value: number | null }): JSX.Element {
    const shown = useCount(value);

    return <Words element={element} text={shown === null ? "–" : `${element.before}${shown}${element.after}`} flame={false} />;
}

function Bars({ division }: { readonly division: number | null }): JSX.Element {
    return (
        <div className={styles.bars}>
            {TIER_DIVISIONS.map((name, index) => (
                <i key={name} className={division !== null && index <= division ? styles.on : undefined} />
            ))}
        </div>
    );
}

function Content({ element, state, text, editing }: { readonly element: IElement; readonly state: IOverlayState; readonly text: string | null; readonly editing: boolean }): JSX.Element | null {
    const playlist = playlistOf(element, state);
    const view = state.ranks[playlist];

    switch (element.kind) {
        case "crest":
            return <img className={styles.image} src={crest(view?.tier ?? 0)} alt="" draggable={false} />;
        case "shape":
            return <Shape element={element} />;
        case "image":
            return <Picture element={element} editing={editing} />;
        case "games":
            return <Games games={(state.session[playlist] ?? EMPTY_STATS).games} width={element.w} height={element.h} count={9} vertical={element.h > element.w} />;
        case "division":
            if (element.look === "bars") return <Bars division={view?.division ?? null} />;
            break;
        case "mmr":
            // Andere Playlist, andere Zahl: nicht von einer zur anderen zählen.
            return <Mmr key={playlist} element={element} value={view?.mmr ?? null} />;
        case "text":
            if (text === null) return editing ? <div className={styles.blank}>Text</div> : null;
            break;
    }

    return <Words element={element} text={text ?? "–"} flame={element.kind === "streak" && state.session[playlist].streak > 1} />;
}

function Piece({ element, state, editing }: { readonly element: IElement; readonly state: IOverlayState; readonly editing: boolean }): JSX.Element | null {
    const text = elementText(element, state);
    const empty = text === null && element.hideEmpty;
    if (element.hidden || (empty && !editing)) return null;

    const playlist = playlistOf(element, state);
    const { x, y, w, h, rotate, opacity, shadow, motion, kind } = element;
    const picture = kind === "crest" || kind === "image" || kind === "shape";

    return (
        <div className={styles.piece} data-family={state.ranks[playlist]?.family ?? family(0)} data-playlist={playlist} style={{ left: x, top: y, width: w, height: h, opacity: (opacity / 100) * (empty ? 0.35 : 1), transform: rotate === 0 ? undefined : `rotate(${rotate}deg)` }}>
            <div
                className={styles.full}
                data-motion={motion === "bounce" ? (picture ? "nod" : "bounce") : undefined}
                style={{ color: picture ? undefined : ink(element, state), filter: shadow && picture ? "drop-shadow(0 8px 18px rgb(0 0 0 / 55%))" : undefined }}
            >
                <Content element={element} state={state} text={text} editing={editing} />
            </div>
        </div>
    );
}

export function OwnCard({ doc, state, editing = false }: { readonly doc: ICardDoc; readonly state: IOverlayState; /** Im Studio ist auch zu sehen, was gerade keinen Wert hat. */ readonly editing?: boolean }): JSX.Element {
    useFonts();

    return (
        <div className={styles.card}>
            {doc.elements.map((element) => (
                <Piece key={element.id} element={element} state={state} editing={editing} />
            ))}
        </div>
    );
}

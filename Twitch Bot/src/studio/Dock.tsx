import { useEffect, useRef, useState, type JSX } from "react";
import type { IOverlayState } from "../../shared/cards";
import { moveLayer, patchElement } from "../../shared/editor";
import { CARD_TEMPLATES, ELEMENTS, ELEMENT_KINDS, MAX_ELEMENTS, TEMPLATE_IDS, createElement, elementName, elementText, fromTemplate, type ElementKind, type ICardDoc, type IElement, type TemplateId } from "../../shared/studio";
import { CardThumb } from "../cards/CardThumb";
import { crest } from "../cards/crests";
import { Icon, type IconName } from "../components/Icon";
import { ImagePicker } from "./ImagePicker";
import { kindIcon } from "./kinds";
import styles from "./Dock.module.scss";

type PanelId = "rank" | "stream" | "shape" | "image" | "layers" | "templates";

const SHAPES: readonly { readonly name: string; readonly change: Partial<IElement> }[] = [
    { name: "Band", change: { w: 900, h: 150, fill: "deep", fill2: "rank", skew: 15 } },
    { name: "Kasten", change: { w: 560, h: 240, fill: "#0a0f15", cut: 24, border: 3, borderColor: "rank" } },
    { name: "Rundes Feld", change: { w: 420, h: 110, fill: "#0a0f15", opacity: 85, radius: 24 } },
    { name: "Linie", change: { w: 420, h: 6, fill: "rank", fill2: "hi" } },
];

/** Unten am Rand: was sich einfügen lässt, die Ebenen und die Vorlagen. */
export function Dock({
    doc,
    state,
    streamer,
    selected,
    onAdd,
    onImageGone,
    onChange,
    onSelect,
    onTemplate,
}: {
    readonly doc: ICardDoc;
    readonly state: IOverlayState;
    readonly streamer: string;
    readonly selected: string | null;
    readonly onAdd: (kind: ElementKind, change?: Partial<IElement>) => void;
    readonly onImageGone: (key: string) => void;
    readonly onChange: (doc: ICardDoc) => void;
    readonly onSelect: (id: string) => void;
    readonly onTemplate: (doc: ICardDoc, told: string) => void;
}): JSX.Element {
    const [open, setOpen] = useState<PanelId | null>(null);
    const root = useRef<HTMLDivElement>(null);
    const opener = useRef<HTMLElement | null>(null);
    const full = doc.elements.length >= MAX_ELEMENTS;

    useEffect(() => {
        if (open === null) return;

        const outside = (event: PointerEvent): void => {
            if (event.target instanceof Element && !root.current?.contains(event.target)) setOpen(null);
        };
        const escape = (event: KeyboardEvent): void => {
            if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;

            event.stopImmediatePropagation();
            setOpen(null);
            opener.current?.focus();
        };

        document.addEventListener("pointerdown", outside);
        // Vor dem Studio, sonst verlöre Escape auch die Auswahl.
        window.addEventListener("keydown", escape, true);

        return () => {
            document.removeEventListener("pointerdown", outside);
            window.removeEventListener("keydown", escape, true);
        };
    }, [open]);

    const add = (kind: ElementKind, change?: Partial<IElement>): void => {
        setOpen(null);
        onAdd(kind, change);
    };

    const use = (id: TemplateId): void => {
        setOpen(null);
        opener.current?.focus();
        onTemplate(fromTemplate(id, streamer), id === "empty" ? "Bühne geleert" : `Vorlage „${CARD_TEMPLATES[id].name}“ eingesetzt`);
    };

    const tab = (id: PanelId, icon: IconName, label: string): JSX.Element => (
        <button
            type="button"
            className={styles.tab}
            aria-expanded={open === id}
            onClick={(event) => {
                opener.current = event.currentTarget;
                setOpen(open === id ? null : id);
            }}
        >
            <Icon name={icon} />
            {label}
        </button>
    );

    const sample = (kind: ElementKind): JSX.Element => {
        if (kind === "crest") return <img src={crest(state.ranks[state.shown]?.tier ?? 0)} alt="" />;
        if (kind === "games") return <Icon name="stats" size={24} />;

        return <em>{elementText(createElement(kind, "a", { before: "", after: "" }), state) ?? "–"}</em>;
    };

    const tiles = (group: "rank" | "stream"): JSX.Element => (
        <div className={styles.tiles}>
            {ELEMENT_KINDS.filter((kind) => ELEMENTS[kind].group === group).map((kind) => (
                <button key={kind} type="button" disabled={full} onClick={() => add(kind)}>
                    {sample(kind)}
                    <span>{ELEMENTS[kind].name}</span>
                </button>
            ))}
        </div>
    );

    const layers = (
        <ol className={styles.layers}>
            {doc.elements.toReversed().map((element, index, all) => (
                <li key={element.id} className={element.id === selected ? styles.on : undefined}>
                    <button type="button" className={styles.layer} onClick={() => onSelect(element.id)}>
                        <Icon name={kindIcon(element.kind)} size={17} />
                        <span className={element.hidden ? styles.dim : undefined}>{elementName(element)}</span>
                    </button>
                    <button type="button" aria-label={`${elementName(element)} nach vorn`} disabled={index === 0} onClick={() => onChange(moveLayer(doc, element.id, 1))}>
                        <Icon name="up" size={16} />
                    </button>
                    <button type="button" aria-label={`${elementName(element)} nach hinten`} disabled={index === all.length - 1} onClick={() => onChange(moveLayer(doc, element.id, -1))}>
                        <Icon name="down" size={16} />
                    </button>
                    <button type="button" aria-label={`${elementName(element)} sperren`} aria-pressed={element.locked} onClick={() => onChange(patchElement(doc, element.id, { locked: !element.locked }))}>
                        <Icon name={element.locked ? "lock" : "unlock"} size={16} />
                    </button>
                    <button type="button" aria-label={`${elementName(element)} ausblenden`} aria-pressed={element.hidden} onClick={() => onChange(patchElement(doc, element.id, { hidden: !element.hidden }))}>
                        <Icon name={element.hidden ? "eyeOff" : "eye"} size={16} />
                    </button>
                </li>
            ))}
        </ol>
    );

    return (
        <div ref={root} className={styles.root}>
            {open !== null && (
                <section className={styles.pop} aria-label="Fach">
                    {open === "rank" && <h2>Rang</h2>}
                    {open === "stream" && <h2>Dieser Stream</h2>}
                    {(open === "rank" || open === "stream") && tiles(open)}

                    {open === "shape" && (
                        <>
                            <h2>Fläche</h2>
                            <div className={styles.tiles}>
                                {SHAPES.map(({ name, change }) => (
                                    <button key={name} type="button" disabled={full} onClick={() => add("shape", { name, ...change })}>
                                        <Icon name="shape" size={24} />
                                        <span>{name}</span>
                                    </button>
                                ))}
                            </div>
                        </>
                    )}

                    {open === "image" && (
                        <>
                            <h2>Bild</h2>
                            <ImagePicker
                                onRemoved={onImageGone}
                                onPick={(image) => {
                                    const scale = Math.min(1, 600 / Math.max(image.width, image.height));

                                    add("image", { name: image.name.slice(0, 40), image: image.key, w: Math.max(8, Math.round(image.width * scale)), h: Math.max(4, Math.round(image.height * scale)) });
                                }}
                            />
                        </>
                    )}

                    {open === "layers" && (
                        <>
                            <h2>
                                Ebenen <small>{`${doc.elements.length} von ${MAX_ELEMENTS}`}</small>
                            </h2>
                            {doc.elements.length === 0 ? <p>Noch nichts auf der Bühne.</p> : layers}
                        </>
                    )}

                    {open === "templates" && (
                        <>
                            <h2>Vorlagen</h2>
                            <div className={styles.templates}>
                                {TEMPLATE_IDS.map((id) => (
                                    <button key={id} type="button" onClick={() => use(id)}>
                                        {id === "empty" ? (
                                            <span className={styles.empty}>
                                                <Icon name="plus" size={26} />
                                            </span>
                                        ) : (
                                            <CardThumb state={{ ...state, own: fromTemplate(id, streamer) }} height={84} />
                                        )}
                                        <b>{id === "empty" ? "Leer anfangen" : CARD_TEMPLATES[id].name}</b>
                                    </button>
                                ))}
                            </div>
                            <p>Ersetzt, was auf der Bühne ist. Mit Rückgängig kommt es wieder.</p>
                        </>
                    )}

                    {full && open !== "layers" && open !== "templates" && <p>{`Mehr als ${MAX_ELEMENTS} Bausteine gehen nicht.`}</p>}
                </section>
            )}

            <div className={styles.dock} role="group" aria-label="Einfügen und ordnen">
                {tab("rank", "rank", "Rang")}
                {tab("stream", "stats", "Stream")}
                <button type="button" className={styles.tab} disabled={full} onClick={() => add("text")}>
                    <Icon name="text" />
                    Text
                </button>
                {tab("shape", "shape", "Fläche")}
                {tab("image", "image", "Bild")}
                <hr />
                {tab("layers", "layers", "Ebenen")}
                {tab("templates", "template", "Vorlagen")}
            </div>
        </div>
    );
}

import type { JSX } from "react";
import type { IOverlayState } from "../../shared/cards";
import { family } from "../../shared/ranks";
import { CARD_NAME_MAX, ELEMENTS, MAX_ELEMENTS, RANGES, playlistOf, type ElementKind, type ICardDoc, type IElement } from "../../shared/studio";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Segmented } from "../components/Segmented";
import { Switch } from "../components/Switch";
import { ColorField, NumberField, RangeField, SelectField, TextField } from "./fields";
import { ImagePicker } from "./ImagePicker";
import { kindIcon } from "./kinds";
import styles from "./Inspector.module.scss";

const PLAYLISTS = [
    ["shown", "wie im Overlay"],
    ["1v1", "immer 1v1"],
    ["2v2", "immer 2v2"],
    ["3v3", "immer 3v3"],
] as const;

const FONTS = [
    ["display", "Oxanium"],
    ["label", "Rajdhani"],
] as const;

const ENTERS = [
    ["fade", "blendet über"],
    ["left", "von links"],
    ["right", "von rechts"],
    ["up", "von oben"],
    ["down", "von unten"],
] as const;

const FITS = [
    ["contain", "ganz zeigen"],
    ["cover", "Kasten füllen"],
] as const;

const LOOKS = [
    ["text", "Text"],
    ["bars", "vier Balken"],
] as const;

/** Haben immer einen Wert, notfalls 0. Ausblenden ohne Wert hätte hier nichts zu tun. */
const ALWAYS: readonly ElementKind[] = ["wins", "losses", "playlist"];

const MOTIONS = [
    ["none", "nichts"],
    ["bounce", "hüpft"],
] as const;

const ALIGNS = [
    { value: "left", label: "Links" },
    { value: "center", label: "Mitte" },
    { value: "right", label: "Rechts" },
] as const;

/** Ohne Auswahl: die Karte selbst. */
export function CardInspector({
    doc,
    usedIn,
    busy,
    onEnter,
    onUse,
}: {
    readonly doc: ICardDoc;
    /** Die Overlays mit dieser Karte, null solange unbekannt. */
    readonly usedIn: readonly string[] | null;
    readonly busy: boolean;
    readonly onEnter: (enter: ICardDoc["enter"]) => void;
    /** Legt ein Overlay mit dieser Karte an. */
    readonly onUse: () => void;
}): JSX.Element {
    return (
        <aside className={styles.panel} aria-label="Karte">
            <header>
                <Icon name="card" />
                <b>Karte</b>
                <small>{`${doc.elements.length} von ${MAX_ELEMENTS} Bausteinen`}</small>
            </header>
            <section>
                <SelectField label="So kommt und geht sie" value={doc.enter} options={ENTERS} onChange={onEnter} />
            </section>
            <section>
                <h3>In OBS</h3>
                {usedIn !== null && usedIn.length > 0 ? (
                    <p>{`Zu sehen in ${usedIn.map((name) => `„${name}“`).join(", ")}. Was du speicherst, ist dort sofort da.`}</p>
                ) : (
                    <>
                        <p>Noch in keinem Overlay.</p>
                        <Button size="sm" busy={busy} disabled={usedIn === null} onClick={onUse}>
                            Overlay anlegen
                        </Button>
                    </>
                )}
            </section>
            <section className={styles.keys}>
                <h3>Tasten</h3>
                <dl>
                    <dt>Pfeile</dt>
                    <dd>schieben, mit Umschalt weiter</dd>
                    <dt>Entf</dt>
                    <dd>löschen</dd>
                    <dt>Strg D</dt>
                    <dd>duplizieren</dd>
                    <dt>Strg Z, Y</dt>
                    <dd>zurück, vor</dd>
                    <dt>Strg S</dt>
                    <dd>speichern</dd>
                    <dt>Alt</dt>
                    <dd>beim Ziehen nicht rasten</dd>
                </dl>
            </section>
        </aside>
    );
}

/** Rechts neben der Bühne: was am ausgewählten Baustein einstellbar ist. */
export function Inspector({
    element,
    state,
    onPatch,
    onClose,
    onTry,
    onImageGone,
}: {
    readonly element: IElement;
    readonly state: IOverlayState;
    readonly onPatch: (change: Partial<IElement>, key: string) => void;
    readonly onClose: () => void;
    /** Spielt einen Sieg. */
    readonly onTry: () => void;
    readonly onImageGone: (key: string) => void;
}): JSX.Element {
    const { kind } = element;
    const picture = kind === "shape" || kind === "image" || kind === "crest";
    const text = !picture && kind !== "games" && !(kind === "division" && element.look === "bars");
    const look = state.ranks[playlistOf(element, state)]?.family ?? family(0);

    /** Ein Feld für sich ist ein Schritt, solange man daran dreht. */
    const set =
        <K extends keyof IElement>(field: K) =>
        (value: IElement[K]): void =>
            onPatch({ [field]: value }, `${element.id} ${field}`);

    return (
        <aside className={styles.panel} aria-label={`Baustein ${ELEMENTS[kind].name}`}>
            <header>
                <Icon name={kindIcon(kind)} />
                <b>{ELEMENTS[kind].name}</b>
                <button type="button" aria-label="Auswahl aufheben" onClick={onClose}>
                    <Icon name="close" size={18} />
                </button>
            </header>

            {kind === "text" && (
                <section>
                    <TextField label="Text" value={element.text} max={120} onChange={set("text")} />
                </section>
            )}

            {kind === "image" && (
                <section>
                    <h3>Bild</h3>
                    <ImagePicker value={element.image} onPick={(image) => set("image")(image.key)} onRemoved={onImageGone} />
                    <SelectField label="Einpassen" value={element.fit} options={FITS} onChange={set("fit")} />
                </section>
            )}

            <section>
                <h3>Position und Größe</h3>
                <div className={styles.four}>
                    <NumberField label="X" value={element.x} range={RANGES.x} onChange={set("x")} />
                    <NumberField label="Y" value={element.y} range={RANGES.y} onChange={set("y")} />
                    <NumberField label="B" value={element.w} range={RANGES.w} onChange={set("w")} />
                    <NumberField label="H" value={element.h} range={RANGES.h} onChange={set("h")} />
                </div>
                <RangeField label="Drehung" unit="°" value={element.rotate} range={RANGES.rotate} onChange={set("rotate")} />
                <RangeField label="Deckkraft" unit=" %" value={element.opacity} range={RANGES.opacity} onChange={set("opacity")} />
            </section>

            {text && (
                <section>
                    <h3>Schrift</h3>
                    <div className={styles.two}>
                        <SelectField label="Schrift" value={element.font} options={FONTS} onChange={set("font")} />
                        <NumberField label="Größe" value={element.size} range={RANGES.size} onChange={set("size")} />
                    </div>
                    <Segmented name="studio-align" legend="Ausrichtung" hideLegend options={ALIGNS} value={element.align} onChange={set("align")} />
                    {kind !== "text" && (
                        <div className={styles.two}>
                            <TextField label="Davor" value={element.before} max={30} onChange={set("before")} />
                            <TextField label="Danach" value={element.after} max={30} onChange={set("after")} />
                        </div>
                    )}
                    <Switch label="Großbuchstaben" checked={element.upper} onChange={set("upper")} />
                    <Switch label="Schatten" checked={element.shadow} onChange={set("shadow")} />
                    <ColorField name="studio-color" label="Farbe" value={element.color} auto={kind === "today" || kind === "streak"} family={look} onChange={set("color")} />
                </section>
            )}

            {kind === "shape" && (
                <>
                    <section>
                        <ColorField name="studio-fill" label="Farbe" value={element.fill} family={look} onChange={set("fill")} />
                        <Switch label="Verlauf" checked={element.fill2 !== ""} onChange={(on) => set("fill2")(on ? "deep" : "")} />
                        {element.fill2 !== "" && (
                            <>
                                <ColorField name="studio-fill2" label="Zweite Farbe" value={element.fill2} family={look} onChange={set("fill2")} />
                                <RangeField label="Richtung" unit="°" value={element.angle} range={RANGES.angle} onChange={set("angle")} />
                            </>
                        )}
                    </section>
                    <section>
                        <h3>Form</h3>
                        <RangeField label="Rund" value={element.radius} range={[0, 120]} onChange={(radius) => onPatch({ radius, cut: 0 }, `${element.id} radius`)} />
                        <RangeField label="Abgeschrägt" value={element.cut} range={[0, 120]} onChange={(cut) => onPatch({ cut, radius: 0 }, `${element.id} cut`)} />
                        <RangeField label="Schräg" unit="°" value={element.skew} range={RANGES.skew} onChange={set("skew")} />
                        <RangeField label="Rand" unit=" px" value={element.border} range={[0, 24]} onChange={set("border")} />
                        {element.border > 0 && <ColorField name="studio-border" label="Randfarbe" value={element.borderColor} family={look} onChange={set("borderColor")} />}
                    </section>
                </>
            )}

            {picture && (
                <section>
                    <Switch label="Schatten" checked={element.shadow} onChange={set("shadow")} />
                </section>
            )}

            {ELEMENTS[kind].group !== "free" && (
                <section>
                    <h3>Daten</h3>
                    <SelectField label="Playlist" value={element.playlist} options={PLAYLISTS} onChange={set("playlist")} />
                    {kind === "division" && <SelectField label="Aussehen" value={element.look} options={LOOKS} onChange={set("look")} />}
                    {!ALWAYS.includes(kind) && <Switch label="Ohne Wert ausblenden" checked={element.hideEmpty} onChange={set("hideEmpty")} />}
                </section>
            )}

            <section>
                <h3>Bewegung</h3>
                <SelectField label="Bei Sieg und Niederlage" value={element.motion} options={MOTIONS} onChange={set("motion")} />
                {element.motion === "bounce" && (
                    <Button size="sm" onClick={onTry}>
                        Ausprobieren
                    </Button>
                )}
            </section>

            <section>
                <TextField label="Name in den Ebenen" value={element.name} max={CARD_NAME_MAX} placeholder={ELEMENTS[kind].name} onChange={set("name")} />
            </section>
        </aside>
    );
}

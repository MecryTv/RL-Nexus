import type { IRankView } from "../../shared/cards";
import { PLACEMENT_MATCHES, type PlaylistKey } from "../../shared/ranks";

/** Texte und Schriftgrößen der Karten. */

export const DIVISIONS = ["I", "II", "III", "IV"] as const;

/** Breite eines Zeichens im Verhältnis zur Schriftgröße, für lange Rangnamen. */
const GLYPH = { display: 0.6, label: 0.5 } as const;

/** Schriftgröße, mit der der Text in die Breite passt. „Grand Champion III“ ist dreimal so lang wie „Gold I“. */
export function fit(text: string, size: number, width: number, font: keyof typeof GLYPH = "display"): number {
    return Math.min(size, Math.floor(width / (text.length * GLYPH[font])));
}

export function signed(value: number): string {
    return (value > 0 ? "+" : value < 0 ? "−" : "±") + Math.abs(value);
}

export function divisionText(view: IRankView): string {
    return view.division === null ? "" : `Div ${DIVISIONS[view.division]}`;
}

/** Was unter der Zahl steht. In der Platzierung gibt es noch keine Zahl. */
export function unitText(view: IRankView, playlist: PlaylistKey): string {
    if (view.placement !== null) return `Platzierung ${view.placement}/${PLACEMENT_MATCHES}`;

    return view.mmr === null ? playlist : `MMR im ${playlist}`;
}

import { MAX_ELEMENTS, STAGE, createElement, type ElementKind, type IBox, type ICardDoc, type IElement } from "./studio.ts";

/** Was das Studio mit einer Karte macht: einfügen, verschieben, rasten, rückgängig. Reine Rechnung, ohne Oberfläche. */

/* -------------------------------------------------------------- Bausteine */

const OFFSET = 24;

export interface IAdded {
    readonly doc: ICardDoc;
    readonly id: string;
}

function freshId(doc: ICardDoc): string {
    let number = doc.elements.length + 1;
    while (doc.elements.some((element) => element.id === `e${number}`)) number++;

    return `e${number}`;
}

const insert = (doc: ICardDoc, element: IElement, at: number): IAdded => ({ doc: { ...doc, elements: doc.elements.toSpliced(at, 0, element) }, id: element.id });

/** Ganz nach vorn, in die Mitte der Bühne. null: kein Platz mehr. */
export function addElement(doc: ICardDoc, kind: ElementKind, change: Partial<IElement> = {}): IAdded | null {
    if (doc.elements.length >= MAX_ELEMENTS) return null;

    const element = createElement(kind, freshId(doc), change);
    const x = Math.round((STAGE.w - element.w) / 2);
    const y = Math.round((STAGE.h - element.h) / 2);
    // Schräg versetzt, nach zehn von vorn, sonst liefe die Reihe von der Bühne.
    let step = 0;
    while (step < 9 && doc.elements.some((one) => one.x === x + step * OFFSET && one.y === y + step * OFFSET)) step++;

    return insert(doc, { ...element, x: x + step * OFFSET, y: y + step * OFFSET }, doc.elements.length);
}

export function duplicate(doc: ICardDoc, id: string): IAdded | null {
    const index = doc.elements.findIndex((element) => element.id === id);
    if (index < 0 || doc.elements.length >= MAX_ELEMENTS) return null;

    const element = doc.elements[index];

    return insert(doc, { ...element, ...inside({ ...element, x: element.x + OFFSET, y: element.y + OFFSET }), id: freshId(doc), locked: false }, index + 1);
}

export function removeElement(doc: ICardDoc, id: string): ICardDoc {
    return { ...doc, elements: doc.elements.filter((element) => element.id !== id) };
}

export function patchElement(doc: ICardDoc, id: string, change: Partial<IElement>): ICardDoc {
    return { ...doc, elements: doc.elements.map((element) => (element.id === id ? { ...element, ...change } : element)) };
}

/** 1 heißt weiter nach vorn. */
export function moveLayer(doc: ICardDoc, id: string, by: 1 | -1): ICardDoc {
    const from = doc.elements.findIndex((element) => element.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= doc.elements.length) return doc;

    return { ...doc, elements: doc.elements.with(from, doc.elements[to]).with(to, doc.elements[from]) };
}

/* ---------------------------------------------------- Verschieben, Rasten */

/** So viel bleibt immer auf der Bühne, sonst findet man den Baustein nicht wieder. */
const KEEP = 8;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function inside({ x, y, w, h }: IBox): IBox {
    const width = Math.round(w);
    const height = Math.round(h);

    return { x: Math.round(clamp(x, KEEP - width, STAGE.w - KEEP)), y: Math.round(clamp(y, KEEP - height, STAGE.h - KEEP)), w: width, h: height };
}

export interface IGuide {
    readonly axis: "x" | "y";
    readonly at: number;
}

function nearest(start: number, length: number, lines: readonly number[], limit: number): { readonly move: number; readonly at: number } | null {
    let best: { move: number; at: number } | null = null;

    for (const edge of [start, start + length / 2, start + length]) {
        for (const at of lines) {
            const move = at - edge;
            if (Math.abs(move) <= limit && (best === null || Math.abs(move) < Math.abs(best.move))) best = { move, at };
        }
    }

    return best;
}

/** Rastet an Rand und Mitte der Bühne und an den anderen Bausteinen. */
export function snap(box: IBox, others: readonly IBox[], limit: number): { readonly x: number; readonly y: number; readonly guides: readonly IGuide[] } {
    const x = nearest(box.x, box.w, [0, STAGE.w / 2, STAGE.w, ...others.flatMap((one) => [one.x, one.x + one.w / 2, one.x + one.w])], limit);
    const y = nearest(box.y, box.h, [0, STAGE.h / 2, STAGE.h, ...others.flatMap((one) => [one.y, one.y + one.h / 2, one.y + one.h])], limit);

    return {
        x: Math.round(box.x + (x?.move ?? 0)),
        y: Math.round(box.y + (y?.move ?? 0)),
        guides: [...(x ? [{ axis: "x" as const, at: x.at }] : []), ...(y ? [{ axis: "y" as const, at: y.at }] : [])],
    };
}

/* ----------------------------------------------------- Größe und Drehung */

export const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type Handle = (typeof HANDLES)[number];

/** Zieht an einem Griff. dx und dy sind der Weg auf der Bühne, die gegenüberliegende Seite bleibt liegen, auch gedreht. */
export function resize({ x, y, w, h }: IBox, rotate: number, handle: Handle, dx: number, dy: number, keepRatio: boolean): IBox {
    const angle = (rotate * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const right = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
    const down = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;

    // Der Weg in der Richtung des Bausteins.
    let width = w + right * (dx * cos + dy * sin);
    let height = h + down * (dy * cos - dx * sin);

    if (keepRatio && right !== 0 && down !== 0) {
        const factor = Math.max(width / w, height / h);
        width = w * factor;
        height = h * factor;
    }

    width = Math.round(clamp(width, 8, STAGE.w));
    height = Math.round(clamp(height, 4, STAGE.h));

    // Die Mitte wandert um die Hälfte des Zuwachses.
    const shiftX = (right * (width - w)) / 2;
    const shiftY = (down * (height - h)) / 2;
    const centerX = x + w / 2 + shiftX * cos - shiftY * sin;
    const centerY = y + h / 2 + shiftX * sin + shiftY * cos;

    return inside({ x: centerX - width / 2, y: centerY - height / 2, w: width, h: height });
}

/** Der Winkel zum Griff unter dem Baustein. dx und dy zeigen von der Mitte zum Zeiger. */
export function rotation(dx: number, dy: number, steps: boolean): number {
    const raw = (Math.atan2(dy, dx) * 180) / Math.PI - 90;
    const turned = ((((raw + 180) % 360) + 360) % 360) - 180;
    const step = steps ? 15 : 45;
    const near = Math.round(turned / step) * step;
    const angle = Math.round(steps || Math.abs(turned - near) <= 3 ? near : turned);

    // −180 und 180 sind dasselbe.
    return angle === -180 ? 180 : angle + 0;
}

/* ------------------------------------------------------------ Rückgängig */

const STEPS = 100;
const SAME_MS = 800;

export interface IHistory<T> {
    readonly past: readonly T[];
    readonly now: T;
    readonly future: readonly T[];
    /** Was zuletzt geändert wurde und wann. Dasselbe gleich danach ist kein neuer Schritt. */
    readonly key: string;
    readonly at: number;
}

export const startHistory = <T>(now: T): IHistory<T> => ({ past: [], now, future: [], key: "", at: 0 });

export function commit<T>(history: IHistory<T>, now: T, key: string, at: number): IHistory<T> {
    if (now === history.now) return history;
    if (key !== "" && key === history.key && at - history.at < SAME_MS) return { ...history, now, at };

    return { past: [...history.past, history.now].slice(-STEPS), now, future: [], key, at };
}

export function undo<T>(history: IHistory<T>): IHistory<T> {
    const before = history.past.at(-1);
    if (history.past.length === 0) return history;

    return { past: history.past.slice(0, -1), now: before as T, future: [history.now, ...history.future], key: "", at: 0 };
}

export function redo<T>(history: IHistory<T>): IHistory<T> {
    if (history.future.length === 0) return history;

    return { past: [...history.past, history.now], now: history.future[0], future: history.future.slice(1), key: "", at: 0 };
}

import type { ILimits } from "../shared/api.ts";

/**
 * Die Grenzen von Ballcam. Was in ADJUSTABLE steht, stellt das Admin Dashboard
 * ein, server/beta.ts trägt es hier ein.
 */
export const LIMITS = {
    overlays: 5,
    /** Eigene Karten aus dem Studio. */
    cards: 5,
    images: 10,
    imageBytes: 1024 * 1024,
    imageSide: 4096,
    /** Eigene Befehle, eingerichtete Vorlagen zählen mit. */
    commands: 50,
    categories: 15,
    categoryMax: 30,
    placeholders: 20,
    quotes: 200,
    timers: 10,
    nameMin: 2,
    nameMax: 25,
    answerMax: 400,
    aliases: 5,
    cooldownMin: 5,
    cooldownMax: 600,
    cooldown: 10,
    timerMin: 5,
    timerMax: 120,
    timerMessagesMax: 100,
    overlayConnections: 5,
    requestsPerMinute: 120,
    keepDays: 180,
};

export type LimitKey = keyof ILimits;

/** Kleinster und größter Wert. Dieselben Zahlen stehen in Admin Dashboard/shared/ballcam.ts. */
export const ADJUSTABLE: Readonly<Record<LimitKey, readonly [min: number, max: number]>> = {
    overlays: [1, 20],
    cards: [1, 20],
    images: [1, 50],
    commands: [1, 200],
    categories: [1, 50],
    placeholders: [1, 100],
    quotes: [1, 1000],
    timers: [1, 50],
};

/** Was gerade gilt, für Dashboard und Herzschlag. */
export function limits(): ILimits {
    return Object.fromEntries(Object.keys(ADJUSTABLE).map((key) => [key, LIMITS[key as LimitKey]])) as ILimits;
}

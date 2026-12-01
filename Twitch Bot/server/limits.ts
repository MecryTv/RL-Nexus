/** Die Grenzen von Ballcam. Später stellt sie das Admin Dashboard (W-0160). */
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
} as const;

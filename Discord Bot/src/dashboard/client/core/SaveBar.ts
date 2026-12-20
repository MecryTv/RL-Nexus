/**
 * J-0064: was die feste Speicherleiste über eine Seite wissen muss, ohne DOM
 * (npm run check:dashboard prüft es). Die Seiten speichern selbst: ihr
 * Speichern-Knopf ist gesperrt, solange nichts zu speichern ist. Die Leiste
 * liest nur diesen Zustand und drückt am Ende denselben Knopf.
 */

/** Ein Knopf, der „Speichern“ heißt: „Speichern“, „Einstellungen speichern“. Nicht „Speichern und veröffentlichen“. */
export function isSaveLabel(text: string): boolean {
    return /^\s*(?:[\p{L}-]+\s+)?speichern\s*$/iu.test(text);
}

/**
 * Ungespeichert heißt: der Knopf ist frei. Knöpfe, die nie gesperrt waren,
 * haben keinen Ruhezustand (immer frei) und zeigen nie die Leiste: armed
 * wird erst wahr, wenn auf der Seite einmal ein gesperrter Speichern-Knopf zu
 * sehen war.
 */
export function isDirty(buttons: readonly { disabled: boolean; busy: boolean }[], armed: boolean): { dirty: boolean; armed: boolean } {
    const seenIdle = buttons.some((button) => button.disabled && !button.busy);
    const nowArmed = armed || seenIdle;

    return { armed: nowArmed, dirty: nowArmed && buttons.some((button) => !button.disabled && !button.busy) };
}

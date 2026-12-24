/**
 * Die Teamliste holt sich den neuen Stand von selbst, solange jemand „ausstehend“ im Kader steht (J-0075). Das darf nie
 * ungespeicherte Eingaben verwerfen: Die Entscheidung steht hier als reine Funktion, damit sie sich prüfen lässt.
 */
export interface IPollState {
    /** Der Tab ist im Hintergrund. */
    hidden: boolean;
    /** Die Ansicht („teams“ ist die Teamliste mit den Karten). */
    view: string;
    /** Die Daten sind schon geladen. */
    loaded: boolean;
    /** Ein Team ist zum Bearbeiten offen oder eine Karte hat einen ungespeicherten Entwurf. */
    unsaved: boolean;
    /** Im Kader steht mindestens ein Ausstehender. */
    pending: boolean;
    /** Der Fokus liegt in einem Eingabefeld, Textfeld oder Menü der Seite. */
    typing: boolean;
}

/** Soll jetzt neu geladen werden? Nur wenn nichts verloren gehen kann. */
export function ShouldPoll(state: IPollState): boolean {
    return !state.hidden && state.view === "teams" && state.loaded && state.pending && !state.unsaved && !state.typing;
}

/** Liegt der Fokus in einem Eingabefeld, Textfeld oder Menü innerhalb von host? */
export function IsTyping(host: { contains(node: unknown): boolean }, active: { tagName?: string } | null): boolean {
    if (!active || !host.contains(active)) return false;

    const tag = (active.tagName ?? "").toUpperCase();

    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

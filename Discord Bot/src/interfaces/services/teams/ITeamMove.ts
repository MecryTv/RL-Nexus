/**
 * Team Move: wer den Warte-Voice betritt, wählt ein Team und wird in dessen Voice
 * verschoben. Eigene Datei ohne Importe, weil auch das Dashboard sie liest.
 */
/** Eine bearbeitbare Nachricht: Text mit Platzhaltern und die Fußzeile (leer: keine). */
export interface IMoveText {
    text: string;
    footer: string;
}

export interface ITeamMoveSettings {
    enabled: boolean;
    waitChannelId: string | null;
    /** "auto": sofort verschieben. "accept": erst muss jemand aus dem Zielteam annehmen. */
    mode: "auto" | "accept";
    /** Nach so vielen Sekunden verfällt eine Anfrage: 60, 120, 300 oder 600. */
    timeoutSeconds: number;
    /** Wo die Teamauswahl erscheint: "voice" im Chat des Warte-Voice, "dm" als Direktnachricht (Rückfall: Warte-Voice). */
    delivery: "dm" | "voice";
    /** Das Bild (HUD-Karte) über der Teamauswahl und der Team-Anfrage. */
    image: boolean;
    /** choose: die Teamauswahl. ask: die Anfrage im Chat des Team-Voice. */
    messages: { choose: IMoveText; ask: IMoveText };
}

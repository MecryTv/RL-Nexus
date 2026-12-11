/**
 * Team Move: wer den Warte-Voice betritt, wählt ein Team und wird in dessen Voice
 * verschoben. Eigene Datei ohne Importe, weil auch das Dashboard sie liest.
 */
export interface ITeamMoveSettings {
    enabled: boolean;
    waitChannelId: string | null;
    /** "auto": sofort verschieben. "accept": erst muss jemand aus dem Zielteam annehmen. */
    mode: "auto" | "accept";
    /** Nach so vielen Sekunden verfällt eine Anfrage: 60, 120, 300 oder 600. */
    timeoutSeconds: number;
}

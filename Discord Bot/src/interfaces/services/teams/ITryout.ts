/**
 * Tryouts (J-0044): Probetraining im Text-Kanal „tryouts“ des Teams, je Tryout ein privater Thread. Eigene
 * Datei ohne Importe, weil auch das Dashboard sie liest. Siehe docs/Teams.md.
 */

/** Eine bearbeitbare Nachricht: Titel, Text mit Platzhaltern und Fußzeile (leer: keine). */
export interface ITryoutText {
    title: string;
    text: string;
    footer: string;
}

/** channel: die Info-Nachricht des Bots im Kanal „tryouts“. welcome: die Begrüßung im Thread. closing: der Abschluss, wenn das Tryout endet. */
export type TryoutMessageKind = "channel" | "welcome" | "closing";

/** Wer wen pingt: "role" die Team-Rolle, "leaders" Captain, Co-Captain und Manager einzeln, "none" niemanden außer dem Tryout-User. */
export type TryoutPing = "role" | "leaders" | "none";

/** Wer /tryout nutzen darf (zusätzlich immer: wer „Server verwalten“ hat). "leaders": Captain, Co-Captain, Manager des Teams. "squad": jeder im Kader des Teams. "admins": nur Server-Verwalter. */
export type TryoutAccess = "leaders" | "squad" | "admins";

/** Was beim Beenden mit dem Thread geschieht. */
export type TryoutEnding = "archive_lock" | "archive" | "delete";

export interface ITryoutSettings {
    enabled: boolean;
    ping: TryoutPing;
    access: TryoutAccess;
    /** Discord schließt den Thread nach so vielen Minuten Ruhe: 1440, 4320 oder 10080. */
    archiveMinutes: number;
    onEnd: TryoutEnding;
    messages: Record<TryoutMessageKind, ITryoutText>;
}

/** Ein Tryout, wie Bot und Dashboard es kennen. */
export interface ITryout {
    id: number;
    guildId: string;
    teamId: number;
    userId: string;
    channelId: string;
    threadId: string;
    /** Wer es eingetragen hat. */
    staffId: string;
    createdAt: number;
    /** null: läuft noch. */
    endedAt: number | null;
}

/** Eine Zeile der Liste im Dashboard: das Tryout samt Namen. */
export interface ITryoutEntry extends ITryout {
    teamName: string;
    userName: string;
    userAvatar: string | null;
    staffName: string;
    /** Link zum Thread in Discord. */
    threadUrl: string;
}

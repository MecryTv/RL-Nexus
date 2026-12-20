/**
 * Tryouts (J-0044): Probetraining im Text-Kanal „tryouts“ des Teams, je Tryout ein privater Thread. Eigene
 * Datei ohne Importe, weil auch das Dashboard sie liest. Siehe docs/Teams.md.
 */

import type { IMessageDoc } from "../../builder/IMessageDoc.js";

/**
 * Eine Nachricht, wie das Studio sie baut (Format wie IMatchupBody): Art, Inhalt und Dokument.
 * Tryout-Nachrichten sind immer Karten ("v2"); das Banner-Bild und der Knopf kommen fest vom Bot dazu.
 */
export interface ITryoutBody {
    kind: "v2";
    content: string;
    embed: null;
    /** Bausteine und Akzentfarbe (accent fehlt: Standardfarbe der Nachricht). */
    doc: IMessageDoc;
}

/** Der Abschluss im Thread: das Studio-Dokument (Titel, Text, Fußzeile sind Bausteine darin). */
export interface ITryoutText extends ITryoutBody {
    /**
     * Zeigt {reason} den Grund? Aus (Standard): {reason} bleibt leer, denn die Person im Thread liest mit (J-0055).
     * Gilt nur für den Abschluss; bei den anderen Nachrichten fehlt das Feld.
     */
    showReason?: boolean;
    /**
     * Der Text je Ergebnis (J-0059): eigenes Dokument mit eigener Akzentfarbe (Übernommen grün, Abgelehnt rot, Abgebrochen grau).
     * Fehlt ein Ergebnis hier (oder das Tryout hat keins), gilt `doc` als grauer Standard. Nur beim Abschluss.
     */
    results?: Partial<Record<TryoutResult, IMessageDoc>>;
}

/** Die Kanal-Nachricht: Banner-Bild (Titel, Untertitel, Zahl der aktiven) plus Container aus dem Studio. */
export interface ITryoutChannelText extends ITryoutBody {
    imageTitle: string;
    imageSubtitle: string;
    /** Die Zahl der aktiven Tryouts im Bild. */
    showCount: boolean;
}

/** Die Thread-Nachricht: Banner-Bild (Titel, Untertitel, Avatar) plus Container aus dem Studio, darunter fest „Tryout beenden“. */
export interface ITryoutThreadText extends ITryoutBody {
    imageTitle: string;
    imageSubtitle: string;
    /** Der Avatar der Person im Bild. */
    showAvatar: boolean;
}

/** channel: Kanal-Nachricht. thread: Begrüßung im Thread. closing: der Abschluss, wenn das Tryout endet (nur im Dashboard). */
export type TryoutMessageKind = "channel" | "thread" | "closing";

/** Wen das Team-Ping erwähnt: niemand, die Team-Rolle, Captain, Co-Captain und Stamm einzeln, oder nur Captain und Co-Captain einzeln. */
export type TryoutTeamPing = "none" | "role" | "captainCore" | "captain";

/** Wer beim Anlegen des Threads erwähnt wird. Die Erwähnungen stehen über dem Container; höchstens 25 je Thread. */
export interface ITryoutPings {
    /** Die Person im Tryout. */
    person: boolean;
    team: TryoutTeamPing;
    /** Eine zusätzliche Rolle (etwa „Scouts“), null: keine. */
    extraRole: string | null;
}

/** Was beim Beenden mit dem Thread geschieht. */
export type TryoutEnding = "archive_lock" | "archive" | "delete";

/** Welche Vorlage: Kanal mit Teamnamen, Kanal allein in der Kategorie, Thread. */
export type TryoutNameKind = "channel" | "channelSolo" | "thread";

/** Namensvorlagen mit Platzhaltern ({team}, {server}, {user}); den endgültigen Namen baut TryoutName (J-0049). */
export interface ITryoutNames {
    /** Tryout-Kanal, wenn mehrere Teams sich eine Kategorie teilen oder keine haben. */
    channel: string;
    /** Tryout-Kanal in der eigenen Kategorie des Teams. */
    channelSolo: string;
    thread: string;
}

export interface ITryoutSettings {
    enabled: boolean;
    pings: ITryoutPings;
    /**
     * Server-Team (J-0053): Rollen, deren Mitglieder wie Besitzer und „Server verwalten“ für alle Teams
     * Tryouts anlegen, beenden, einsehen und Leute einladen dürfen. Discord-Rollen-IDs, höchstens 25.
     */
    staffRoles: string[];
    /** Discord schließt den Thread nach so vielen Minuten Ruhe: 1440, 4320 oder 10080. */
    archiveMinutes: number;
    onEnd: TryoutEnding;
    names: ITryoutNames;
    messages: { channel: ITryoutChannelText; thread: ITryoutThreadText; closing: ITryoutText };
    /** Stand der Standard-Nachrichten (J-0059: 2 = Entwurf C2); siehe MigrateTryoutMessages. */
    messagesVersion: number;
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
    /** Wie es ausging (J-0055); null: läuft noch oder endete vor Migration 066 / durch einen gelöschten Kanal. */
    result: TryoutResult | null;
    /** Der freie Grund, höchstens 500 Zeichen. */
    reason: string | null;
    /** Wer beendet hat; null: automatisch (Kanal weg) oder vor 066. */
    endedBy: string | null;
}

/** Wie ein Tryout ausging: übernommen, abgelehnt oder abgebrochen. */
export type TryoutResult = "accepted" | "rejected" | "cancelled";

/** Was beim Beenden festgehalten wird. */
export interface ITryoutOutcome {
    result: TryoutResult;
    reason: string | null;
    endedBy: string | null;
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

/** Der Tryout-Kanal eines Teams fürs Dashboard: gibt es ihn, wie heißt er (Ist) und wie sollte er heißen (Soll, nach den Vorlagen). */
export interface ITryoutChannelState {
    teamId: number;
    teamName: string;
    exists: boolean;
    channelId: string | null;
    actual: string | null;
    wanted: string;
    /** Das Thema des Kanals stimmt. */
    topicOk: boolean;
}

/** Was das Aktualisieren aus einem Team gemacht hat: angelegt, umbenannt, unverändert, Fehler (mit Grund) oder wartet auf Discord (kommt im nächsten Lauf dran). */
export interface ITryoutTeamResult {
    teamId: number;
    teamName: string;
    status: "created" | "renamed" | "unchanged" | "error" | "pending";
    detail: string;
}

/** Das Ergebnis von UpdateChannels. problems: eine Zeile je Team mit Fehler oder Wartestand. */
export interface ITryoutUpdate {
    created: number;
    updated: number;
    renamed: number;
    problems: string[];
    teams: ITryoutTeamResult[];
}

/** Das Ergebnis des Umbenennens (intern): je Team, was klappte und was an Discords Grenze hängt. */
export interface ITryoutRenames {
    renamed: number;
    problems: string[];
    byTeam: Map<number, { renamed: number; problems: string[]; late: boolean }>;
}

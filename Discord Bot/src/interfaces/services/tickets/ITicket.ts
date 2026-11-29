import { IMessageDoc } from "../../builder/IMessageDoc";
import {
    PanelStyle,
    TicketAction,
    TicketContact,
    TicketMessageKey,
    TicketPriority,
    TicketStatus,
    TicketSurface,
} from "../../../constants/Tickets";

/** W-0156: Feldarten einer Frage im Modal vor dem Öffnen. */
export type QuestionKind = "short" | "long" | "select" | "radio" | "checkboxes" | "checkbox" | "file" | "info";

/** Ein Eintrag einer Auswahl. Der Name ist zugleich der Wert im Modal. */
export interface ITicketChoice {
    label: string;
    emoji: string | null;
    description: string;
}

/** W-0156: eine Frage, die der Bot vor dem Öffnen im Modal stellt. */
export interface ITicketQuestion {
    /** Stabil und eindeutig im Thema - steht als customId im Modal. */
    id: string;
    kind: QuestionKind;
    /** Bis 45 Zeichen, bei "info" der ganze Hinweistext. */
    label: string;
    description: string;
    placeholder: string;
    required: boolean;
    /** Länge bei Text, Anzahl bei Mehrfachwahl und Dateien. */
    min: number;
    max: number;
    /** Nur "select": mehrere Einträge wählbar. */
    multiple: boolean;
    choices: ITicketChoice[];
    /** Kurzname im Ticket statt der ganzen Frage. Leer: die Frage. */
    short: string;
}

/** W-0156: eine Antwort am Ticket - Beschriftung und Wert zum Zeitpunkt des Öffnens. */
export interface ITicketAnswer {
    id: string;
    label: string;
    value: string | string[] | boolean;
    /** Dateinamen, die der Bot ins Ticket hochgeladen hat. */
    files?: string[];
}

/** Eine Öffnungs-Option: ein Knopf bzw. ein Eintrag im Auswahlmenü des Panels. */
export interface ITicketOption {
    /** Stabil über Umbenennungen hinweg - steht in der customId und am Ticket. */
    id: string;
    name: string;
    /** Kürzel für die Ticket-ID: SUP -> SUP-5. 2 bis 6 Großbuchstaben oder Ziffern. */
    code: string;
    description: string;
    /** Unicode-Emoji oder ein Server-Emoji als <:name:id>. */
    emoji: string | null;
    /** Oberfläche "channel": die Kategorie, in der der Kanal entsteht. */
    categoryId: string | null;
    /** Oberfläche "forum": der Tag der Option. Legt der Bot selbst an. */
    tagId: string | null;
    /** Eigene Support-Rolle statt der allgemeinen. */
    supportRoleId: string | null;
    /** Eigene Eröffnungs-Nachricht statt der allgemeinen. */
    opened: IMessageDoc | null;
    /** W-0156: Fragen vor dem Öffnen, höchstens 5. Leer: das Ticket öffnet sofort. */
    questions: ITicketQuestion[];
    /** Titel des Modals, bis 45 Zeichen. null: der Name des Themas. */
    modalTitle: string | null;
}

/** Die Forum-Tags, die der Bot selbst verwaltet. */
export interface ITicketTags {
    low: string | null;
    normal: string | null;
    high: string | null;
    claimed: string | null;
    closed: string | null;
}

export interface ITicketConfig {
    contact: TicketContact;
    surface: TicketSurface;
    style: PanelStyle;
    supportRoleId: string | null;
    forumId: string | null;
    /** Offene Tickets je User, 0 = ohne Grenze. */
    limit: number;
    /** Stunden nach dem Schließen, bis der Kanal verschwindet. 0 = nie. */
    deleteAfter: number;
    /** Die zuschaltbaren Aktionen; die fünf festen stehen nie hier. */
    actions: TicketAction[];
    options: ITicketOption[];
    messages: Record<TicketMessageKey, IMessageDoc>;
    tags: ITicketTags;
    panel: { channelId: string | null; messageId: string | null };
    transcripts: ITicketTranscriptSettings;
    moderators: ITicketModerators;
}

/**
 * W-0156: ein Ticket-System eines Servers. Die Felder von ITicketConfig gelten
 * nur für dieses System; die Moderatoren kommen wie bisher aus guild_settings.
 */
export interface ITicketSystem extends ITicketConfig {
    id: number;
    guildId: string;
    /** Bis 40 Zeichen, nur im Dashboard und in /ticket setup zu sehen. */
    name: string;
    emoji: string | null;
    position: number;
    /** Gelöscht, aber noch mit offenen Tickets. */
    deletedAt: Date | null;
}

/**
 * Moderatoren: einzelne User oder ganze Rollen. Sie zählen für jedes Ticket zum
 * Team - in Discord wie im Dashboard (Live Tickets, Transcriptions).
 */
export interface ITicketModerators {
    users: string[];
    roles: string[];
}

/** Was nach dem Schließen mit dem Verlauf passiert. */
export interface ITicketTranscriptSettings {
    /** Aus: kein Transcript, weder im Dashboard noch im Log-Kanal. */
    enabled: boolean;
    /** Hierhin schickt der Bot Karte, Link und Datei. null = nirgends. */
    channelId: string | null;
    /** Kopie an den Ersteller - nur bei Klassisch, bei ModMail steht alles in seinen DMs. */
    dm: boolean;
}

export interface ITicketNote {
    by: string;
    at: number;
    text: string;
}

/** Eine Zeile aus tickets, ausgepackt. */
export interface ITicket {
    id: number;
    guildId: string;
    /** W-0156: das System des Tickets. */
    systemId: number;
    number: number;
    /** Das Kürzel des Themas beim Öffnen - SUP-5 bleibt SUP-5. Ältere Tickets: null. */
    code: string | null;
    optionId: string;
    openerId: string;
    /** Die feste User-ID des Erstellers (ohne "U-"), siehe UserCodes. Ältere Tickets: null. */
    openerCode: string | null;
    contact: TicketContact;
    channelId: string | null;
    messageId: string | null;
    claimedBy: string | null;
    status: TicketStatus;
    priority: TicketPriority | null;
    slowmode: number;
    members: string[];
    notes: ITicketNote[];
    /** W-0156: was im Modal vor dem Öffnen stand. */
    answers: ITicketAnswer[];
    /** Wer vom Team gerade unter dem Team-Alias schreibt. */
    anonymous: string[];
    messages: number;
    reminderAt: number | null;
    deleteAt: number | null;
    createdAt: Date;
    closedAt: Date | null;
    closedBy: string | null;
    closeReason: string | null;
}

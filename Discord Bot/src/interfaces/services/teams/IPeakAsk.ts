import { PlaylistSlot } from "./ITeams";

/** Wo die Willkommenskarte eines Teams steht, damit der Bot sie nach der Eingabe bearbeiten kann. */
export interface IPeakWelcome {
    channelId: string;
    messageId: string;
}

/** Eine Peak-Frage: je Person und Server eine (Migration 069). */
export interface IPeakAsk {
    id: number;
    guildId: string;
    userId: string;
    /** Die Teams, in denen die Person per Rolle eingetragen wurde - eine DM nennt sie alle. */
    teamIds: number[];
    /** Willkommenskarte je Team (Schlüssel: Team-ID als Text). */
    welcomes: Record<string, IPeakWelcome>;
    channelId: string | null;
    messageId: string | null;
    createdAt: number;
    dmAt: number | null;
    dmFailed: boolean;
    remindedAt: number | null;
    doneAt: number | null;
    closedAt: number | null;
}

/** Eingaben aus dem Fenster nach der Prüfung: Zahl oder Fehlertext je Modus. */
export interface IPeakParsed {
    values: Partial<Record<PlaylistSlot, number>>;
    errors: { slot: PlaylistSlot; text: string }[];
    /** true: alle Felder leer. */
    empty: boolean;
}

/**
 * Was die Willkommenskarte braucht (Teil B: RenderTeamWelcomeCard, TeamWelcomeAlt,
 * TeamWelcomeText in builder/TeamWelcomeCard.ts). Die Ränge rechnet die Karte selbst
 * (RankFromMMR) - hier stehen nur die Rohwerte.
 */
export interface ITeamWelcomeData {
    teamName: string;
    /** "#rrggbb" oder null. */
    teamColor: string | null;
    teamLogo: string | null;
    teamBackground: string | null;
    /** Anzeigename, nie die ID. */
    playerName: string;
    serverName: string;
    /** Peak je Modus; null: nicht eingetragen. */
    peaks: Record<PlaylistSlot, number | null>;
    /** Die Modi, nach denen gefragt wurde. Ein Modus ohne Wert, der hier fehlt, steht als „nicht gefragt“ da. */
    asked: PlaylistSlot[];
    /** true: die Peaks fehlen noch („Peaks ausstehend“). */
    pending: boolean;
    /** Zeitpunkt für das Datum in der Fußzeile. */
    at: number;
}

/** Die Schnittstelle zu Teil B. */
export interface IWelcomeRenderer {
    RenderTeamWelcomeCard(data: ITeamWelcomeData): Promise<Buffer>;
    TeamWelcomeAlt(data: ITeamWelcomeData): string;
    TeamWelcomeText(data: ITeamWelcomeData): string;
}

/** Schalter und Kanal für Team-Rolle → Kader. */
export interface ITeamJoinSettings {
    /** „Team-Rolle trägt in den Kader ein“. Standard: aus. */
    enabled: boolean;
    /** „Kanal für Willkommenskarten“: gilt, wenn ein Team keinen eigenen Textkanal hat. */
    channelId: string | null;
}

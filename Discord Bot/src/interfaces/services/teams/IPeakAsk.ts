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
    /** false: für diese Frage kommt keine Willkommenskarte (Migration 070). */
    cards: boolean;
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

/** Schalter und Kanal für Team-Rolle → Kader. */
export interface ITeamJoinSettings {
    /** J-0075: „Austragen bei Rollenentzug“ (vorher „Team-Rolle trägt in den Kader ein“). Das Kontextmenü hängt NICHT daran, nur am Modul Teams. Standard: aus. */
    enabled: boolean;
    /** „Kanal für Willkommenskarten“: gilt, wenn ein Team keinen eigenen Textkanal hat. */
    channelId: string | null;
}

/** Kanalzuordnung der Teams eines Servers (J-0049), nur für Developer. Gleich aufgebaut wie die Antwort des Bots. */

export type TeamChannelType = "category" | "text" | "voice";

export interface ITeamChannelChoice {
    readonly id: string;
    readonly name: string;
    readonly type: TeamChannelType;
    /** Ankündigungskanal (zählt als „text“, ist aber als Tryout-Kanal nicht erlaubt). */
    readonly announcement: boolean;
    readonly categoryId: string | null;
    /** Was dem Bot dort fehlt (Klartext), leer wenn alles da ist. */
    readonly botMissing: readonly string[];
}

export interface ITeamChannelTeam {
    readonly id: number;
    readonly name: string;
    readonly members: number;
    readonly kind: "category" | "channels";
    readonly categoryId: string | null;
    readonly textIds: readonly string[];
    readonly voiceIds: readonly string[];
    readonly tryoutChannelId: string | null;
}

export interface ITeamChannelsView {
    readonly max: number;
    readonly teams: readonly ITeamChannelTeam[];
    readonly channels: readonly ITeamChannelChoice[];
}

/** Was die Oberfläche je Team speichert. */
export interface ITeamChannelsInput {
    readonly teamId: number;
    readonly categoryId: string | null;
    readonly textIds: readonly string[];
    readonly voiceIds: readonly string[];
    readonly tryoutChannelId: string | null;
}

export interface ITeamChannelsSaved {
    readonly ok: true;
    readonly teamId: number;
    readonly infoPosted: boolean | null;
    readonly notes: readonly string[];
}

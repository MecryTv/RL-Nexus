import path from "path";

export const MIGRATIONS_ROOT = path.join(process.cwd(), "src", "database", "migrations");

// Führt Buch darüber, welche Datei schon gelaufen ist. Legt der Migrationslauf
// selbst an, bevor er das erste Mal nachsieht.
export const MIGRATIONS_TABLE = "schema_migrations";

export const TABLES = {
    groups: "dashboard_groups",
    notifications: "notifications",
    ranks: "player_ranks",
    profiles: "player_profiles",
    clubs: "clubs",
    clubMembers: "club_members",
    settings: "guild_settings",
    teams: "teams",
    members: "team_members",
    accounts: "player_accounts",
    matches: "matches",
    activity: "guild_activity",
    channelActivity: "channel_activity",
    memberActivity: "member_activity",
    ticketSettings: "ticket_settings",
    ticketSystems: "ticket_systems",
    tickets: "tickets",
    ticketBlacklist: "ticket_blacklist",
    ticketTranscripts: "ticket_transcripts",
    userCodes: "user_codes",
    modSettings: "mod_settings",
    modCases: "mod_cases",
    moduleSettings: "module_settings",
    streamNotifiers: "stream_notifiers",
    polls: "polls",
    pollVotes: "poll_votes",
    giveaways: "giveaways",
    giveawayEntries: "giveaway_entries",
    userConnections: "user_connections",
    voiceHubs: "voice_hubs",
    tempVoices: "temp_voices",
    voicePresets: "voice_presets",
    levels: "levels",
    levelDays: "level_days",
    levelBackfill: "level_backfill",
    levelLog: "level_log",
    levelTop: "level_top",
    levelBoardPosts: "level_board_posts",
    staffGrants: "staff_grants",
    staffGrantLog: "staff_grant_log",
    customMessages: "custom_messages",
    autoResponses: "auto_responses",
    selfRolePanels: "self_role_panels",
    applyForms: "apply_forms",
    applySubmissions: "apply_submissions",
    // J-0067: Transcripts der Bewerbungskanäle, je Bewerbung eine Zeile.
    applyTranscripts: "apply_transcripts",
    teamGroups: "team_groups",
    lftRequests: "lft_requests",
    matchups: "matchups",
    roleLists: "role_lists",
    sixmansPlayers: "sixmans_players",
    sixmansRounds: "sixmans_rounds",
    rouletteEvenings: "roulette_evenings",
    rouletteRounds: "roulette_rounds",
    supportWaits: "support_waits",
    clipRounds: "clip_rounds",
    clipEntries: "clip_entries",
    clipVotes: "clip_votes",
    avCases: "av_cases",
    avTrust: "av_trust",
    avReports: "av_reports",
    avIncidents: "av_incidents",
    avEvents: "av_events",
    // Plan 32: Backups für den Discord-Server.
    serverIdMap: "server_id_map",
    serverRestores: "server_restores",
    epicNameCases: "epic_name_cases",
    // W-0095: Abmeldungen im Modul RL Team-Übersicht.
    teamAbsences: "team_absences",
    // J-0044: Tryouts im Modul RL Team-Übersicht.
    teamTryouts: "team_tryouts",
    // J-0072: Team-Rolle → Kader-Eintrag und Peak-DM.
    teamPeakAsks: "team_peak_asks",
    avDebris: "av_debris",
    // W-0104: abgemeldete Sitzungen des Bot-Dashboards.
    revokedSessions: "dashboard_revoked_sessions",
    // W-0150: letzter Rang-Stand je verknüpftem Konto, für /rank bei Prime-Ausfall.
    primeSnapshots: "prime_snapshots",
} as const;

export type TableName = (typeof TABLES)[keyof typeof TABLES];

// Der Cache ist eine Abkürzung, kein Speicher: er darf jederzeit leer sein, und
// nichts darf davon abhängen, dass ein Eintrag noch da ist.
export const CACHE_MAX = 5000;
export const CACHE_TTL = 60 * 1000;

// Wie lange ein Verbindungsversuch dauern darf, bevor der Bot ohne Datenbank
// weiterläuft. Ohne Grenze hinge der Start an einem falsch gesetzten Host.
export const CONNECT_TIMEOUT = 8000;

// Discord-IDs stehen als VARCHAR(20) in der Datenbank, nicht als BIGINT: sie
// werden nie gerechnet, aber ständig in JSON gereicht - und dort verliert eine
// 64-Bit-Zahl in JavaScript die letzten Stellen.
export const ID_LENGTH = 20;

// Spielmodi, die der Bot kennt. Passt zu den Playlists in Rocket League.
export const PLAYLISTS = ["1v1", "2v2", "3v3"] as const;

export type Playlist = (typeof PLAYLISTS)[number];

// Plattformen für verknüpfte Spielerkonten - dieselben, die das Dashboard unter
// "Konten verknüpfen" anbietet.
export const PLATFORMS = ["epic", "steam", "xbox", "psn", "switch"] as const;

export type Platform = (typeof PLATFORMS)[number];

/**
 * Wie lange eine Konto-Verknüpfung stehen bleiben muss, bevor sie gewechselt
 * werden darf.
 *
 * Die Zahl steht hier und nur hier - jeder Text, der sie nennt, holt sie sich
 * von hier. Sonst steht sie nach der nächsten Änderung an sechs Stellen
 * verschieden im Code.
 *
 * Im Entwicklungsmodus zehn Sekunden, damit sich das überhaupt testen lässt.
 */
export const LINK_COOLDOWN_DAYS = 3;
export const LINK_COOLDOWN = LINK_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
export const LINK_COOLDOWN_DEV = 10 * 1000;
/**
 * W-0125: So lange nach dem Verbinden lässt sich das Epic-Konto ohne Sperrfrist
 * wechseln - für den Fall, dass man bei Epic mit dem falschen Konto angemeldet
 * war. Ein Wechsel darin setzt die Frist nicht neu. Trennen bleibt gesperrt,
 * sonst holte Trennen und neu Verbinden immer wieder ein frisches Fenster.
 */
export const LINK_FIX_MINUTES = 60;
export const LINK_FIX = LINK_FIX_MINUTES * 60 * 1000;

export const TEAM_ROLES = ["captain", "player", "substitute", "coach"] as const;

export type TeamRole = (typeof TEAM_ROLES)[number];

export const MATCH_STATES = ["scheduled", "live", "finished", "cancelled"] as const;

export type MatchState = (typeof MATCH_STATES)[number];

// Ein fehlender Wert soll nicht als leerer Text in der Datenbank landen.
export function OrNull(value: string | null | undefined): string | null {
    const text = value?.trim();

    return text ? text : null;
}

// MariaDB gibt JSON-Spalten je nach Version als Text oder schon ausgepackt
// zurück. Beides wird hier auf dieselbe Form gebracht.
export function Unpack<T>(value: unknown, fallback: T): T {
    if (value === null || value === undefined) return fallback;
    if (typeof value !== "string") return value as T;

    try {
        return JSON.parse(value) as T;
    } catch {
        return fallback;
    }
}

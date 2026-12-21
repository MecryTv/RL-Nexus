/**
 * J-0067: Der Vertrag der Bewerbungs-Routen für die Oberfläche. Nur Typen, keine
 * Importe außer IApply - die Oberfläche darf diese Datei lesen.
 *
 *   GET /dashboard/api/guild/:id/apply                  Liste (IApplyListResponse)
 *   GET /dashboard/api/guild/:id/apply/:sub             Detail (IApplyDetailResponse)
 *   GET /dashboard/api/guild/:id/apply/:sub/rank        Rang-Karte (IApplyRankResponse)
 *   GET /dashboard/api/guild/:id/apply/:sub/transcript  Transcript als HTML, /<datei> ein Anhang
 *
 * Alle brauchen die Prüfer-Rechte der bestehenden Apply-Route (Prüferliste oder "Server verwalten").
 */
import { ApplyStatus, IApplyForm, IApplySettings, IApplySubmission } from "./IApply";

/** Was die Liste filtern kann. status "all" und die Aliase denied/pending gelten wie in ParseStatus. */
export type ApplyListStatus = ApplyStatus | "all";

/** Sortierung. Ohne Angabe: "open" (offene zuerst, dann neueste) wie bisher. */
export type ApplySort = "open" | "urgency" | "new" | "old" | "decided";

/** Hinweise der Filterleiste. Mehrere gehen als Komma-Liste und gelten zusammen (UND). */
export type ApplyHint = "open_case" | "new_account" | "declined_before" | "team_member";

/** Die Query-Parameter von GET .../apply. Alles ist optional; Zahlen kommen als Text an. */
export interface IApplyListQuery {
    /** Suche über Name, Discord-ID, U-Code (U-7QK2), #Nummer, Antworten und Epic-Name. Höchstens 100 Zeichen. */
    q?: string;
    /** open | accepted | declined | all (auch denied und pending). Ohne Angabe: alle. */
    status?: string;
    /** Formular-ID. */
    form?: string;
    /** Eingang ab/bis: Millisekunden oder YYYY-MM-DD (UTC). */
    from?: string;
    to?: string;
    /** Kurzform für "ab vor N Tagen" (1 bis 3650). from hat Vorrang. */
    days?: string;
    /** Discord-ID des Prüfers, der entschieden hat. "none": noch niemand (offene). */
    reviewer?: string;
    hint?: string;
    sort?: ApplySort;
    page?: string;
    /** 1 bis 100, Vorgabe 25. */
    limit?: string;
}

/** Ein Rang, wie ihn die Zeile zeigt (aus den gespeicherten Rängen, nicht live von Prime). */
export interface IApplyRowRank {
    /** "1v1" | "2v2" | "3v3" */
    playlist: string;
    tier: number;
    tierName: string;
    /** "I" bis "IV" oder null. */
    division: string | null;
    mmr: number;
}

export interface IApplyRowTeam {
    id: number;
    name: string;
    tag: string;
}

/** Die Kurzinfos einer Zeile - ein gebündelter Abruf für die ganze Seite. */
export interface IApplyRowInfo {
    /** null: kein Rang gespeichert (Konto nicht verknüpft). */
    rank: IApplyRowRank | null;
    teams: IApplyRowTeam[];
    /** Noch geltende, nicht ausgeblendete Mod-Fälle. */
    openCases: number;
    /** Frühere abgelehnte Bewerbungen auf diesem Server (ohne diese Zeile). */
    declinedBefore: number;
    /** Aus der Discord-ID gelesen, in Millisekunden. */
    accountCreatedAt: number;
    newAccount: boolean;
    /** Offen und (Mod-Fall oder älter als urgentDays): gehört in "Dringend". */
    urgent: boolean;
}

export interface IApplyListRow extends IApplySubmission {
    /** Wie bisher: bleibt die Rolle bei Entfernen erhalten. */
    keepsRole: boolean;
    info: IApplyRowInfo;
}

export interface IApplyCounts {
    /** Je Status, unter allen Filtern außer dem Status selbst (Statusreiter). */
    status: Record<ApplyListStatus, number>;
    /** Je Formular, Zeitraum, Prüfer und Hinweis - unter Status und Suche, ohne die anderen Filter. */
    forms: Record<string, number>;
    ranges: { all: number; days30: number; days7: number; today: number };
    reviewers: Record<string, number>;
    /** Namen zu den IDs in reviewers, wie sie bei der Entscheidung standen (für die Filterleiste). Fehlt ein Name, zeigt die Oberfläche nur die ID. */
    reviewerNames?: Record<string, string>;
    /** Offene ohne Prüfer. */
    noReviewer: number;
    hints: Record<ApplyHint, number>;
}

export interface IApplyStats {
    open: number;
    oldestOpenAt: number | null;
    decidedToday: number;
    /** Annahmequote der letzten 30 Tage in Prozent, null ohne Entscheidungen. */
    acceptRate30d: number | null;
    /** Verschiedene Prüfer, die in den letzten 7 Tagen entschieden haben. */
    activeReviewers7d: number;
}

/** Die Antwort der Liste: die bisherigen Felder bleiben, neu sind counts, stats, filter, sort, urgentDays. */
export interface IApplyListResponse {
    manage: boolean;
    settings: IApplySettings;
    forms: IApplyForm[];
    submissions: IApplyListRow[];
    total: number;
    page: number;
    pageSize: number;
    /** Offene Bewerbungen insgesamt (Zahl oben). */
    open: number;
    counts: IApplyCounts;
    stats: IApplyStats;
    /** Was der Server aus den Parametern gemacht hat (Status normalisiert, Datum als Millisekunden). */
    filter: { q: string; status: ApplyListStatus; form: number | null; from: number | null; to: number | null; reviewer: string | null; hints: ApplyHint[]; sort: ApplySort };
    urgentDays: number;
    newAccountDays: number;
    // ... dazu wie bisher: targets, link, defaults, kinds, statuses, limits, guild.
}

/* ----------------------------------------------------------
   Detail
   ---------------------------------------------------------- */
export interface IApplyDetailAnswer {
    id: string;
    /** Die Frage, wie sie heute im Formular steht; bei einer gelöschten Frage die ID. Leerer value: nicht beantwortet. */
    label: string;
    kind: "short" | "long" | "choice" | "unknown";
    value: string;
}

export interface IApplyHistoryEntry {
    kind: "submitted" | "channel" | "decided" | "note" | "transcript";
    at: number;
    /** Wer es getan hat: Name oder "System". */
    by: string;
    text: string;
}

export interface IApplyDiscordProfile {
    id: string;
    /** false: nicht (mehr) auf dem Server; Name und Avatar kommen dann von Discord oder fehlen. */
    inGuild: boolean;
    username: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    bot: boolean;
    accountCreatedAt: number;
    joinedAt: number | null;
    roles: { id: string; name: string; color: string | null }[];
    /** "U-7QK2", falls schon vergeben (wird hier nie neu vergeben). */
    userCode: string | null;
}

export interface IApplyLevelProfile {
    level: number;
    xp: number;
    messages: number;
    voiceMinutes: number;
    /** Platz auf dem Server, null ohne Eintrag. */
    rank: number | null;
}

export interface IApplyStoredRank {
    playlist: string;
    tierName: string;
    division: string | null;
    mmr: number;
    matches: number;
}

export interface IApplyAccountLink {
    platform: string;
    name: string | null;
    verified: boolean;
}

export interface IApplyModCase {
    number: number;
    action: string;
    reason: string | null;
    active: boolean;
    moderatorName: string;
    createdAt: number;
}

export interface IApplyTeamEntry {
    id: number;
    name: string;
    tag: string;
    role: string;
}

export interface IApplyTryoutEntry {
    id: number;
    teamId: number;
    teamName: string;
    createdAt: number;
    endedAt: number | null;
    /** Das Ergebnis, wie es das Modul führt (z. B. accepted/declined), null solange es läuft. */
    result: string | null;
}

export interface IApplyEarlier {
    id: number;
    formName: string;
    status: ApplyStatus;
    createdAt: number;
    decidedAt: number | null;
    decidedName: string | null;
}

export interface IApplyTicketEntry {
    id: number;
    /** Mit Kürzel, z. B. "SUP-42" oder "#42". */
    label: string;
    status: string;
    createdAt: number;
    closedAt: number | null;
    /** Link auf die vorhandene HTML-Ansicht, null ohne Transcript. */
    transcriptUrl: string | null;
}

export interface IApplyUserProfile {
    discord: IApplyDiscordProfile;
    level: IApplyLevelProfile | null;
    /** Nachrichten der letzten 30 Tage auf diesem Server. */
    activity: { messages30d: number };
    accounts: IApplyAccountLink[];
    ranks: IApplyStoredRank[];
    teams: IApplyTeamEntry[];
    tryouts: IApplyTryoutEntry[];
    /** restricted: kein Recht auf Moderation - nur die Zahlen, latest ist leer. */
    modCases: { open: number; total: number; latest: IApplyModCase[]; restricted: boolean };
    earlier: { total: number; accepted: number; declined: number; open: number; list: IApplyEarlier[] };
    /** restricted: kein Recht auf Tickets - nur die Anzahl, list ist leer. */
    tickets: { total: number; list: IApplyTicketEntry[]; restricted: boolean };
}

export interface IApplyTranscriptInfo {
    /** stored: in der Datenbank. live: der Kanal besteht noch. none: nichts da (Kanal gelöscht ohne Transcript, oder gemeinsamer Kanal). */
    state: "stored" | "live" | "none";
    channelId: string | null;
    channelName: string | null;
    messages: number;
    files: number;
    closedAt: number | null;
    /** Ansicht als HTML-Seite (iframe/Link), null ohne gespeichertes Transcript. */
    pageUrl: string | null;
    embedUrl: string | null;
    downloadUrl: string | null;
    /** Das Transcript als Daten für eine eigene Darstellung/Filter: GET jsonUrl liefert ITranscript. */
    jsonUrl: string | null;
}

/**
 * J-0069: Der Kanal-Block der Detailseite.
 * live: eigener Kanal besteht, der Verlauf kommt aus Discord (offen: mit Strom und Schreibfeld, entschieden: nur lesen).
 * stored: der Kanal ist zu, der Verlauf kommt aus dem gespeicherten Transcript.
 * shared: die Bewerbung hat keinen eigenen Kanal, ihre Karte liegt im Sammelkanal.
 * none: nichts zu zeigen (Kanal weg, kein Transcript).
 */
export type ApplyChannelKind = "live" | "stored" | "shared" | "none";

export interface IApplyChannelInfo {
    kind: ApplyChannelKind;
    /** Offene Bewerbung mit bestehendem eigenem Kanal: nur dann Strom und Schreibfeld. */
    writable: boolean;
    /** Der eigene Kanal (live) bzw. der Sammelkanal (shared). */
    channelId: string | null;
    channelName: string | null;
    /** So lang darf eine Nachricht sein. */
    maxLength: number;
    /** Name, unter dem im Kanal geschrieben wird ("Antwort als ..."). */
    me: string;
}

/** J-0069: Eine Nachricht im Kanal-Verlauf, fertig gerendert (RenderLive) - nur den HTML-Teil setzt die Seite in ein Shadow DOM. */
export interface IApplyChatMessage {
    id: string;
    at: number;
    author: string;
    reply: boolean;
    html: string;
    compact: string;
    /** Das Team schrieb - Bots zählen nicht (für "Nur Staff"). */
    staff: boolean;
    bot: boolean;
    /** Anhänge und Sticker (für "Nur Anhänge"). */
    files: number;
}

export interface IApplyChatHistory {
    kind: ApplyChannelKind;
    messages: IApplyChatMessage[];
    /** Es gibt ältere Nachrichten (mit before nachladen). */
    more: boolean;
    /** Nur im Stored-Fall: das Transcript ist gekürzt, die ältesten Nachrichten fehlen. */
    truncated: boolean;
    /** Das Aussehen für das Shadow DOM (LIVE_CSS) - nur bei der ersten Abfrage ohne before/only. */
    css?: string;
}

export interface IApplyNeighbors {
    prev: number | null;
    next: number | null;
    /** 1-basiert; null, wenn die Bewerbung nicht zur Liste gehört. */
    index: number | null;
    total: number;
}

export interface IApplyWarning {
    kind: "open_cases" | "new_account" | "declined_before" | "not_in_guild";
    /** Anzahl bzw. Tage, je nach Art. */
    value: number;
}

export type ApplyRankState = "loading" | "ok" | "not_found" | "prime_down" | "denied" | "no_link";

/** Was im Text erkannt wurde. Nie die ganze Adresse eines fremden Hosts. */
export interface IApplyRankSource {
    kind: "tracker" | "label" | "inline" | "manual";
    /** Frage-ID, in der es stand; null bei manuell. */
    answerId: string | null;
    platform: string;
    /** Epic-Name oder 32-stellige Konto-ID. */
    name: string;
    /** Nur bei kind "tracker": die Adresse (https, erlaubter Host). */
    url: string | null;
}

export interface IApplyDetailResponse {
    manage: boolean;
    submission: IApplySubmission;
    form: { id: number; name: string; emoji: string | null } | null;
    answers: IApplyDetailAnswer[];
    decision: { status: ApplyStatus; by: string | null; byName: string | null; at: number | null; note: string | null };
    /** J-0069: Das Formular erlaubt Annehmen und Ablehnen. Aus: die Seite zeigt keine Knöpfe. */
    decisions: boolean;
    history: IApplyHistoryEntry[];
    warnings: IApplyWarning[];
    /** Wartezeit in Millisekunden, nur bei offenen. */
    waitingMs: number | null;
    neighbors: IApplyNeighbors;
    profile: IApplyUserProfile;
    transcript: IApplyTranscriptInfo;
    /** J-0069: Was der Kanal-Block zeigen und tun darf - die Seite muss nichts raten. */
    channel: IApplyChannelInfo;
    /** Was für die Rang-Karte erkannt wurde; die Daten kommen getrennt aus .../rank. null: nichts erkannt. */
    rankSource: IApplyRankSource | null;
    /** Fremde Hosts, die in den Antworten standen und bewusst nicht benutzt wurden. */
    ignoredHosts: string[];
}

/* ----------------------------------------------------------
   Rang-Karte
   ---------------------------------------------------------- */
export interface IApplyRankEntry {
    key: string;
    label: string;
    mmr: number;
    tier: number;
    tierName: string;
    division: number;
    divisionName: string | null;
    matches: number;
    streak: number;
    placement: boolean;
    placementMatches: number;
}

export interface IApplyRankCard {
    name: string;
    platform: string;
    accountId: string;
    seasonLevel: number;
    /** 1v1, 2v2, 3v3 */
    ranks: IApplyRankEntry[];
    /** Heatseeker, Rumble, Hoops, Snow Day, Dropshot */
    extras: IApplyRankEntry[];
    tournament: IApplyRankEntry | null;
    stats: { key: string; label: string; value: number }[];
    club: { name: string; tag: string; members: number; averageMMR: number | null; verified: boolean; playerIsMember: boolean } | null;
    /** Verknüpfte Konten auf anderen Plattformen (Name und Plattform; ohne Konto-ID). */
    linked: { platform: string; name: string }[];
    fetchedAt: string;
}

export interface IApplyRankClaim {
    /** Der Satz aus der Antwort. */
    text: string;
    answerId: string;
    /** Stufe wie bei Prime (1 Bronze I ... 22 Supersonic Legend), null ohne Rang. */
    tier: number | null;
    /** 1 bis 3 wie genannt, null wenn die Antwort keine Ziffer nennt („Champion“). */
    level: number | null;
    tierName: string | null;
    /** 0 bis 3 (Division I bis IV), null wenn keine genannt. */
    division: number | null;
    playlist: "1v1" | "2v2" | "3v3" | null;
}

export interface IApplyRankComparison {
    result: "match" | "higher" | "lower" | "unknown";
    claim: IApplyRankClaim | null;
    /** Der Prime-Rang, gegen den verglichen wurde (die genannte Playlist, sonst 3v3). */
    actual: { playlist: string; tierName: string; division: string | null } | null;
    /** Stufen Unterschied (Angabe minus Prime), null bei unknown. */
    tierDiff: number | null;
}

export interface IApplyRankResponse {
    state: ApplyRankState;
    source: IApplyRankSource | null;
    /** Bei ok, und bei prime_down/denied, wenn ein alter Stand vorliegt (dann stale true und storedAt). */
    card: IApplyRankCard | null;
    stale: boolean;
    /** Wann der angezeigte Stand geholt wurde (ms), nur wenn card gesetzt ist. */
    storedAt: number | null;
    comparison: IApplyRankComparison | null;
    /** Bei loading: so lange (ms) warten, dann erneut GET. */
    retryAfterMs: number | null;
    /** Kurzer Text zum Zustand. Bei denied nur für Developer mit Hinweis zur Konfiguration, sonst allgemein. Nie ein Token. */
    message: string | null;
    /** Tracker-Adresse zum Öffnen, falls erkannt (nur erlaubter Host). */
    trackerUrl: string | null;
}

/** Query für .../rank: name = Epic-Name, 32-stellige Konto-ID oder Tracker-Link von Hand; refresh=1 holt neu (höchstens alle 60 s je Spieler). */
export interface IApplyRankQuery {
    name?: string;
    refresh?: string;
    /** 0: nicht warten, sofort loading oder Cache. Vorgabe: bis zu 4000 ms (höchstens 8000). */
    wait?: string;
}

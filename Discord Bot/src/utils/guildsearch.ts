/**
 * Die globale Suche im Dashboard (J-0067), Serverseite: welche Arten der
 * Nutzer sehen darf, die Abfragen je Art und das Gruppieren. Der Endpunkt
 * steht in routes/DashboardApiSearch.ts, die Eingabe versteht
 * dashboard/client/core/SearchQuery.ts. Reine Teile (AllowedKinds, LikeAll,
 * Group, SearchUrl) sind ohne Datenbank prüfbar: npm run check:search.
 */

import BotClient from "../client/BotClient";
import { APPLY_MODULE, STATUS_LABELS } from "../constants/Apply";
import { TABLES } from "../constants/Database";
import { ACTION_INFO } from "../constants/Moderation";
import { TEAMS_MODULE } from "../constants/Teams";
import { escapeLike, IParsedSearch, SEARCH_KINDS, searchWords, SearchKind } from "../dashboard/client/core/SearchQuery";
import IDashboardGuild from "../interfaces/services/dashboard/IDashboardGuild";
import { ITranscriptFilter } from "../models/TicketTranscripts";
import { ModAction } from "../interfaces/services/moderation/IModeration";
import { PersonOf, SearchMembers } from "./dashboard";
import { UserRef } from "../models/UserCodes";

/** Die Arten, die der Server liefert (die Seiten findet der Client selbst). */
export type ServerKind = Exclude<SearchKind, "page">;

export const SERVER_KINDS: readonly ServerKind[] = SEARCH_KINDS.filter((kind): kind is ServerKind => kind !== "page");

/** Treffer je Gruppe in „Alles“, im eigenen Reiter und das, was für den Zähler gelesen wird. */
export const PER_GROUP = 5;
export const PER_TAB = 25;
export const COUNT_CAP = 50;

export interface ISearchHit {
    id: string;
    title: string;
    sub?: string;
    /** Rechts klein: Datum, Status, U-Code, Mitgliederzahl. */
    small?: string;
    status?: string;
    /** Millisekunden, für das Datum. */
    at?: number;
    /** Pfad im Dashboard ohne Wurzel (der Client setzt BASE davor). */
    url: string;
    avatar?: string;
}

export interface ISearchGroup {
    type: ServerKind;
    /** Höchstens COUNT_CAP; more sagt, dass es mehr gibt („50+“). */
    count: number;
    more: boolean;
    items: ISearchHit[];
    /** Die Liste der Art ganz (ohne Suchbegriff - der steht nie in der Adresse). */
    all: string;
}

/** Was die Karte der Sitzung über den Server weiß (IDashboardGuild), ohne den Rest. */
export type SearchCard = Pick<IDashboardGuild, "role" | "canManage" | "canSupport" | "canModerate" | "canReview" | "staff">;

/**
 * Welche Arten dieser Nutzer sehen darf - dieselben Regeln wie die Seiten:
 * Bewerbungen Verwalter und Prüfer (Modul an), Tickets Verwalter und Support,
 * Fälle die Moderatoren (Modul an), Teams nur Verwalter (Modul an). Staff ohne
 * Freigabe sieht nichts, Staff ohne das extra Ja keine privaten Bereiche
 * (Bewerbungen, Transcripts, Fälle). Nutzer erscheinen, wo die Moderation offen
 * ist - sie führen dorthin.
 */
export function AllowedKinds(card: SearchCard, modules: readonly string[]): Record<ServerKind, boolean> {
    const none = card.role === "Staff" && !card.staff;
    const locked = Boolean(card.staff) && !card.staff?.private;
    const open = (value: boolean): boolean => value && !none;
    const apply = open((card.canManage || card.canReview) && modules.includes(APPLY_MODULE) && !locked);
    const ticket = open((card.canManage || card.canSupport) && !locked);
    const entry = open(card.canModerate && modules.includes("moderation") && !locked);
    const team = open(card.canManage && modules.includes(TEAMS_MODULE));

    return { apply, user: entry, ticket, team, case: entry };
}

/** Die Gruppen, die der Staff mit Freigabe nur mit dem extra Ja sieht - fürs Protokoll. */
export const PRIVATE_KINDS: readonly ServerKind[] = ["apply", "ticket", "case", "user"];

/** Das Ziel eines Treffers im Dashboard. Bewerbungen: ?bewerbung=<Nummer> auf der Seite „applications“. */
export function SearchUrl(kind: ServerKind, guildId: string, id: string | number): string {
    switch (kind) {
        case "apply":
            return `/guild/${guildId}/applications?bewerbung=${id}`;
        case "user":
            return `/guild/${guildId}/moderation?user=${id}`;
        case "ticket":
            return `/transcript/${id}`;
        case "team":
            return `/guild/${guildId}/teams`;
        case "case":
            return `/guild/${guildId}/moderation?fall=${id}`;
    }
}

/** Die Liste hinter „Alle N anzeigen“. */
export function SearchAllUrl(kind: ServerKind, guildId: string): string {
    switch (kind) {
        case "apply":
            return `/guild/${guildId}/applications`;
        case "user":
        case "case":
            return `/guild/${guildId}/moderation`;
        case "ticket":
            return `/guild/${guildId}/transcriptions`;
        case "team":
            return `/guild/${guildId}/teams`;
    }
}

/**
 * Jedes Wort muss in einer der Spalten vorkommen: (a LIKE ? OR b LIKE ?) AND …
 * Die Wörter gehen nur als Werte in die Abfrage, LIKE-Zeichen sind maskiert.
 */
export function LikeAll(columns: readonly string[], text: string): { sql: string; values: string[] } {
    const words = searchWords(text);

    if (!words.length) return { sql: "1 = 1", values: [] };

    const values: string[] = [];
    const parts = words.map((word) => {
        for (const _ of columns) values.push(`%${escapeLike(word)}%`);

        return `(${columns.map((column) => `${column} LIKE ?`).join(" OR ")})`;
    });

    return { sql: parts.join(" AND "), values };
}

/**
 * Aus den gelesenen Zeilen je Art die Gruppen: nur erlaubte, Reihenfolge nach
 * der Eingabe (lead zuerst), Treffer begrenzt. tab: der gewählte Reiter - er
 * zeigt mehr Treffer, die anderen nur ihren Zähler.
 */
export function Group(
    found: Partial<Record<ServerKind, ISearchHit[]>>,
    allowed: Record<ServerKind, boolean>,
    options: { guildId: string; lead: readonly SearchKind[]; tab: ServerKind | null }
): ISearchGroup[] {
    const order = [...options.lead.filter((kind): kind is ServerKind => kind !== "page"), ...SERVER_KINDS].filter((kind, index, all) => all.indexOf(kind) === index);

    return order
        .filter((kind) => allowed[kind] && found[kind] !== undefined)
        .map((kind) => {
            const rows = found[kind] ?? [];
            const limit = options.tab === null ? PER_GROUP : options.tab === kind ? PER_TAB : 0;

            return {
                type: kind,
                count: Math.min(rows.length, COUNT_CAP),
                more: rows.length > COUNT_CAP,
                items: rows.slice(0, limit),
                all: SearchAllUrl(kind, options.guildId),
            };
        });
}

/* ----------------------------------------------------------
   Abfragen je Art - jede liefert höchstens COUNT_CAP + 1 Zeilen
   ---------------------------------------------------------- */

const LIMIT = COUNT_CAP + 1;
const NO_USER = "0".repeat(17);

export interface ISearchContext {
    client: BotClient;
    guildId: string;
    parsed: IParsedSearch;
    /** Aus ID oder U-Code: genau dieser Nutzer. U-Code ohne Treffer: NO_USER. */
    userId: string | null;
    manage: boolean;
    visible: ITranscriptFilter;
}

interface IApplyRow {
    id: number;
    user_id: string;
    user_name: string;
    status: keyof typeof STATUS_LABELS;
    created_at: number | string;
    form_name: string | null;
}

function DateOf(value: number | string): number {
    return Number(value);
}

export async function FindApply(context: ISearchContext): Promise<ISearchHit[]> {
    const { client, guildId, parsed, userId } = context;
    const where = ["s.guild_id = ?"];
    const values: unknown[] = [guildId];

    if (parsed.status) {
        where.push("s.status = ?");
        values.push(parsed.status);
    }

    if (parsed.number !== null) {
        where.push("s.id = ?");
        values.push(parsed.number);
    } else if (userId) {
        where.push("s.user_id = ?");
        values.push(userId);
    } else if (parsed.text) {
        const like = LikeAll(["s.user_name", "s.user_id"], parsed.text);

        where.push(like.sql);
        values.push(...like.values);
    } else if (!parsed.status) {
        return [];
    }

    const rows = await client.databaseService.Query<IApplyRow>(
        `SELECT s.id, s.user_id, s.user_name, s.status, s.created_at, f.name AS form_name FROM \`${TABLES.applySubmissions}\` s ` +
            `LEFT JOIN \`${TABLES.applyForms}\` f ON f.id = s.form_id WHERE ${where.join(" AND ")} ORDER BY s.id DESC LIMIT ${LIMIT}`,
        values
    );

    return rows.map((row) => ({
        id: String(row.id),
        title: `#${row.id} ${row.user_name}`,
        sub: row.form_name ?? undefined,
        status: STATUS_LABELS[row.status] ?? row.status,
        at: DateOf(row.created_at),
        url: SearchUrl("apply", guildId, row.id),
    }));
}

interface ICaseRow {
    number: number;
    action: ModAction;
    target_id: string | null;
    target_name: string | null;
    created_at: number | string;
    active: number;
}

export async function FindCases(context: ISearchContext): Promise<ISearchHit[]> {
    const { client, guildId, parsed, userId, manage } = context;
    const where = ["guild_id = ?"];
    const values: unknown[] = [guildId];

    // W-0071: ausgeblendete Fälle sehen nur die, die den Server verwalten.
    if (!manage) where.push("hidden_at IS NULL");

    if (parsed.number !== null) {
        where.push("number = ?");
        values.push(parsed.number);
    } else if (userId) {
        where.push("(target_id = ? OR moderator_id = ?)");
        values.push(userId, userId);
    } else if (parsed.text) {
        const like = LikeAll(["target_name", "moderator_name", "target_id", "reason"], parsed.text);

        where.push(like.sql);
        values.push(...like.values);
    } else {
        return [];
    }

    const rows = await client.databaseService.Query<ICaseRow>(
        `SELECT number, action, target_id, target_name, created_at, active FROM \`${TABLES.modCases}\` WHERE ${where.join(" AND ")} ORDER BY number DESC LIMIT ${LIMIT}`,
        values
    );

    return rows.map((row) => ({
        id: String(row.number),
        title: `Fall ${row.number} · ${ACTION_INFO[row.action]?.label ?? row.action}`,
        sub: row.target_name ?? row.target_id ?? undefined,
        at: DateOf(row.created_at),
        url: SearchUrl("case", guildId, row.number),
    }));
}

interface ITeamRow {
    id: number;
    name: string;
    tag: string | null;
    active: number;
    members: number | string;
}

export async function FindTeams(context: ISearchContext): Promise<ISearchHit[]> {
    const { client, guildId, parsed, userId } = context;
    const where = ["t.guild_id = ?"];
    const values: unknown[] = [guildId];

    // Eine Nummer meint keine Teams.
    if (parsed.number !== null) return [];

    if (userId) {
        where.push(`EXISTS (SELECT 1 FROM \`${TABLES.members}\` m WHERE m.team_id = t.id AND m.user_id = ?)`);
        values.push(userId);
    } else if (parsed.text) {
        const like = LikeAll(["t.name", "t.tag"], parsed.text);

        where.push(like.sql);
        values.push(...like.values);
    } else {
        return [];
    }

    const rows = await client.databaseService.Query<ITeamRow>(
        `SELECT t.id, t.name, t.tag, t.active, (SELECT COUNT(*) FROM \`${TABLES.members}\` m WHERE m.team_id = t.id) AS members ` +
            `FROM \`${TABLES.teams}\` t WHERE ${where.join(" AND ")} ORDER BY t.active DESC, t.name ASC LIMIT ${LIMIT}`,
        values
    );

    return rows.map((row) => {
        const members = Number(row.members);

        return {
            id: String(row.id),
            title: row.name,
            sub: row.tag ? `[${row.tag}]` : undefined,
            small: `${members} ${members === 1 ? "Mitglied" : "Mitglieder"}`,
            status: row.active ? undefined : "Inaktiv",
            url: SearchUrl("team", guildId, row.id),
        };
    });
}

export async function FindTickets(context: ISearchContext): Promise<ISearchHit[]> {
    const { client, guildId, parsed, userId, visible } = context;
    // Dieselbe Suche wie die Seite Transcriptions: #42, SUP-42, Discord-ID oder Name.
    const text = parsed.number !== null ? `#${parsed.number}` : (userId ?? parsed.text);

    if (!text) return [];

    const rows = await client.ticketTranscripts.List(guildId, text, null, LIMIT, visible, null);
    const systems = await client.ticketSystems.List(guildId);

    return rows.map((row) => ({
        id: String(row.ticketId),
        title: `${row.code ? `${row.code}-` : "#"}${row.number} ${row.meta.option}`,
        sub: row.meta.opener?.name,
        status: "Geschlossen",
        small: systems.find((entry) => entry.id === row.meta.systemId)?.name ?? row.meta.systemName,
        at: row.meta.closedAt,
        url: SearchUrl("ticket", guildId, row.ticketId),
    }));
}

export async function FindUsers(context: ISearchContext): Promise<ISearchHit[]> {
    const { client, guildId, parsed, userId } = context;
    const guild = client.guilds.cache.get(guildId);
    const query = userId ?? parsed.text;

    if (!guild || !query || userId === NO_USER || parsed.number !== null) return [];

    const members = await SearchMembers(guild, query);
    const codes = await client.userCodes.Many(members.map((member) => member.id));

    return members.map((member) => ({
        id: member.id,
        title: PersonOf(member).name,
        sub: `@${member.user.username}`,
        small: UserRef(codes.get(member.id)) ?? member.id,
        avatar: PersonOf(member).avatar,
        url: SearchUrl("user", guildId, member.id),
    }));
}

/** Alle erlaubten Arten abfragen. Eine, die scheitert, steht in failed - die anderen bleiben. */
export async function SearchGuild(
    context: ISearchContext,
    allowed: Record<ServerKind, boolean>
): Promise<{ found: Partial<Record<ServerKind, ISearchHit[]>>; failed: ServerKind[] }> {
    const finders: Record<ServerKind, (context: ISearchContext) => Promise<ISearchHit[]>> = {
        apply: FindApply,
        user: FindUsers,
        ticket: FindTickets,
        team: FindTeams,
        case: FindCases,
    };
    // Ein Präfix wählt nur den Reiter (im Client) - die Zähler der anderen bleiben.
    const wanted = SERVER_KINDS.filter((kind) => allowed[kind]);
    const found: Partial<Record<ServerKind, ISearchHit[]>> = {};
    const failed: ServerKind[] = [];

    await Promise.all(
        wanted.map(async (kind) => {
            try {
                found[kind] = await finders[kind](context);
            } catch {
                failed.push(kind);
            }
        })
    );

    return { found, failed };
}

/** Eine U-Code-Eingabe wird zur Discord-ID; gibt es den Code nicht, bleibt eine ID, die niemand hat. */
export async function ResolveUser(client: BotClient, parsed: IParsedSearch): Promise<string | null> {
    if (parsed.id) return parsed.id;
    if (parsed.userCode) return (await client.userCodes.UserOf(parsed.userCode)) ?? NO_USER;

    return null;
}

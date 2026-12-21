import Model from "../structures/Model";
import { TABLES, TableName } from "../constants/Database";
import { NEW_ACCOUNT_DAYS, SnowflakeTime, URGENT_DAYS } from "../constants/Apply";
import { DivisionName, TierName, TRACKED_PLAYLISTS } from "../constants/Prime";
import { ReadTryoutResult } from "../constants/Tryout";
import { TicketNumber } from "../constants/Tickets";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { ITranscriptFilter } from "./TicketTranscripts";
import { IApplySubmission } from "../interfaces/services/apply/IApply";
import { IApplyEarlier, IApplyModCase, IApplyRowInfo, IApplyRowRank, IApplyRowTeam, IApplyTeamEntry, IApplyTicketEntry, IApplyTryoutEntry } from "../interfaces/services/apply/IApplyApi";
import { IApplySubmissionRow } from "./ApplySubmissions";
import { IPlayerRankRow } from "./PlayerRanks";

const DAY = 86_400_000;

/** In (?, ?, ?) - aber nie leer, sonst wäre das SQL ungültig. */
function Marks(count: number): string {
    return Array.from({ length: Math.max(1, count) }, () => "?").join(", ");
}

/** Der Rang für die Zeile: 3v3, sonst der höchste gespeicherte. */
export function RowRank(rows: readonly IPlayerRankRow[]): IApplyRowRank | null {
    const tracked = rows.filter((row) => TRACKED_PLAYLISTS.some((entry) => entry.id === Number(row.playlist)) && Number(row.tier) > 0);

    if (tracked.length === 0) return null;

    const threes = TRACKED_PLAYLISTS.find((entry) => entry.key === "3v3")!;
    const pick = tracked.find((row) => Number(row.playlist) === threes.id) ?? [...tracked].sort((a, b) => Number(b.mmr) - Number(a.mmr))[0];
    const key = TRACKED_PLAYLISTS.find((entry) => entry.id === Number(pick.playlist))!.key;

    return { playlist: key, tier: Number(pick.tier), tierName: TierName(Number(pick.tier)), division: DivisionName(Number(pick.division)), mmr: Number(pick.mmr) };
}

/**
 * J-0067: Was die Bewerbungen aus anderen Tabellen brauchen - Kurzinfos für die
 * Liste (je Seite eine Abfrage je Tabelle, nie je Zeile) und die Teile des
 * Nutzerprofils im Detail. Liest nur; geschrieben wird hier nichts.
 */
export default class ApplyInsights extends Model<IApplySubmissionRow> {
    readonly Table: TableName = TABLES.applySubmissions;
    readonly Key = ["id"] as const;

    /**
     * Die Kurzinfos für alle Zeilen einer Seite: Rang, Teams, offene Mod-Fälle,
     * frühere Ablehnungen. Vier Abfragen, egal wie viele Zeilen.
     */
    async Rows(guildId: string, rows: readonly IApplySubmission[], now = Date.now()): Promise<Map<number, IApplyRowInfo>> {
        const info = new Map<number, IApplyRowInfo>();
        const users = [...new Set(rows.map((row) => row.userId))];

        if (users.length === 0) return info;

        const marks = Marks(users.length);
        const [ranks, teams, cases, declined] = await Promise.all([
            this.client.ranks.OfMany(users),
            this.db.Query<{ user_id: string; id: number; name: string; tag: string | null }>(
                `SELECT tm.user_id, t.id, t.name, t.tag FROM \`${TABLES.members}\` tm JOIN \`${TABLES.teams}\` t ON t.id = tm.team_id
                 WHERE t.guild_id = ? AND t.active = 1 AND tm.user_id IN (${marks}) ORDER BY t.name ASC`,
                [guildId, ...users]
            ),
            this.db.Query<{ target_id: string; total: number | string }>(
                `SELECT target_id, COUNT(*) AS total FROM \`${TABLES.modCases}\`
                 WHERE guild_id = ? AND active = 1 AND hidden_at IS NULL AND target_id IN (${marks}) GROUP BY target_id`,
                [guildId, ...users]
            ),
            this.db.Query<{ id: number; user_id: string }>(
                `SELECT id, user_id FROM \`${this.Table}\` WHERE guild_id = ? AND status = 'declined' AND user_id IN (${marks})`,
                [guildId, ...users]
            ),
        ]);
        const teamsOf = new Map<string, IApplyRowTeam[]>();

        for (const row of teams) teamsOf.set(row.user_id, [...(teamsOf.get(row.user_id) ?? []), { id: Number(row.id), name: row.name, tag: row.tag ?? "" }]);

        const casesOf = new Map(cases.map((row) => [row.target_id, Number(row.total)]));

        for (const row of rows) {
            const openCases = casesOf.get(row.userId) ?? 0;
            const created = SnowflakeTime(row.userId);

            info.set(row.id, {
                rank: RowRank(ranks.get(row.userId) ?? []),
                teams: teamsOf.get(row.userId) ?? [],
                openCases,
                declinedBefore: declined.filter((entry) => entry.user_id === row.userId && Number(entry.id) < row.id).length,
                accountCreatedAt: created,
                newAccount: created > 0 && now - created < NEW_ACCOUNT_DAYS * DAY,
                urgent: row.status === "open" && (openCases > 0 || now - row.createdAt > URGENT_DAYS * DAY),
            });
        }

        return info;
    }

    /**
     * Die Mod-Fälle einer Person: Zahlen und die letzten (ohne ausgeblendete).
     * Ohne details (kein Recht auf Moderation) nur die Zahlen - Grund und Moderator verlassen die Datenbank nicht.
     */
    async CasesOf(guildId: string, userId: string, limit = 10, details = false): Promise<{ open: number; total: number; latest: IApplyModCase[]; restricted: boolean }> {
        const [counts, latest] = await Promise.all([
            this.db.One<{ total: number | string; open: number | string | null }>(
                `SELECT COUNT(*) AS total, SUM(active = 1) AS open FROM \`${TABLES.modCases}\` WHERE guild_id = ? AND target_id = ? AND hidden_at IS NULL`,
                [guildId, userId]
            ),
            details
                ? this.db.Query<{ number: number; action: string; reason: string | null; active: number; moderator_name: string; created_at: number | string }>(
                      `SELECT number, action, reason, active, moderator_name, created_at FROM \`${TABLES.modCases}\`
                 WHERE guild_id = ? AND target_id = ? AND hidden_at IS NULL ORDER BY number DESC LIMIT ?`,
                      [guildId, userId, limit]
                  )
                : Promise.resolve([]),
        ]);

        return {
            open: Number(counts?.open ?? 0),
            total: Number(counts?.total ?? 0),
            restricted: !details,
            latest: latest.map((row) => ({
                number: Number(row.number),
                action: row.action,
                reason: row.reason,
                active: Number(row.active) === 1,
                moderatorName: row.moderator_name,
                createdAt: Number(row.created_at),
            })),
        };
    }

    /** Die aktiven Teams einer Person auf dem Server. */
    async TeamsOf(guildId: string, userId: string): Promise<IApplyTeamEntry[]> {
        const rows = await this.db.Query<{ id: number; name: string; tag: string | null; role: string }>(
            `SELECT t.id, t.name, t.tag, tm.role FROM \`${TABLES.members}\` tm JOIN \`${TABLES.teams}\` t ON t.id = tm.team_id
             WHERE t.guild_id = ? AND t.active = 1 AND tm.user_id = ? ORDER BY t.name ASC`,
            [guildId, userId]
        );

        return rows.map((row) => ({ id: Number(row.id), name: row.name, tag: row.tag ?? "", role: row.role }));
    }

    /** Alle Tryouts einer Person auf dem Server, neueste zuerst. */
    async TryoutsOf(guildId: string, userId: string, limit = 10): Promise<IApplyTryoutEntry[]> {
        const rows = await this.db.Query<{ id: number; team_id: number; name: string; created_at: number | string; ended_at: number | string | null; result: string | null }>(
            `SELECT y.id, y.team_id, t.name, y.created_at, y.ended_at, y.result FROM \`${TABLES.teamTryouts}\` y JOIN \`${TABLES.teams}\` t ON t.id = y.team_id
             WHERE y.guild_id = ? AND y.user_id = ? ORDER BY y.id DESC LIMIT ?`,
            [guildId, userId, limit]
        );

        return rows.map((row) => ({
            id: Number(row.id),
            teamId: Number(row.team_id),
            teamName: row.name,
            createdAt: Number(row.created_at),
            endedAt: row.ended_at === null ? null : Number(row.ended_at),
            result: ReadTryoutResult(row.result),
        }));
    }

    /** Die anderen Bewerbungen derselben Person auf dem Server, neueste zuerst (mit dem Namen des Formulars). */
    async EarlierOf(guildId: string, userId: string, exceptId: number, limit = 20): Promise<{ total: number; accepted: number; declined: number; open: number; list: IApplyEarlier[] }> {
        const rows = await this.db.Query<{ id: number; status: IApplyEarlier["status"]; created_at: number | string; decided_at: number | string | null; decided_name: string | null; name: string | null }>(
            `SELECT s.id, s.status, s.created_at, s.decided_at, s.decided_name, f.name FROM \`${this.Table}\` s LEFT JOIN \`${TABLES.applyForms}\` f ON f.id = s.form_id
             WHERE s.guild_id = ? AND s.user_id = ? AND s.id <> ? ORDER BY s.id DESC`,
            [guildId, userId, exceptId]
        );
        const count = (status: string): number => rows.filter((row) => row.status === status).length;

        return {
            total: rows.length,
            accepted: count("accepted"),
            declined: count("declined"),
            open: count("open"),
            list: rows.slice(0, limit).map((row) => ({
                id: Number(row.id),
                formName: row.name ?? "Formular gelöscht",
                status: row.status,
                createdAt: Number(row.created_at),
                decidedAt: row.decided_at === null ? null : Number(row.decided_at),
                decidedName: row.decided_name,
            })),
        };
    }

    /**
     * Die Tickets einer Person (als Ersteller). Ohne visible (kein Recht auf Tickets) nur die Anzahl.
     * Mit visible nur Tickets mit Transcript in den Themen, die dieser Nutzer sehen darf (wie die Liste der Transcripts);
     * die Links gibt es nur dort.
     */
    async TicketsOf(guildId: string, userId: string, visible: ITranscriptFilter | null = null, limit = 10): Promise<{ total: number; list: IApplyTicketEntry[]; restricted: boolean }> {
        if (visible === null) {
            const count = await this.db.One<{ total: number | string }>(`SELECT COUNT(*) AS total FROM \`${TABLES.tickets}\` WHERE guild_id = ? AND opener_id = ?`, [guildId, userId]);

            return { total: Number(count?.total ?? 0), list: [], restricted: true };
        }

        const values: unknown[] = [guildId, userId];
        let scope = "";

        if (!visible.all) {
            const option = "JSON_UNQUOTE(JSON_EXTRACT(tt.meta, '$.optionId'))";
            const system = "JSON_UNQUOTE(JSON_EXTRACT(tt.meta, '$.systemId'))";
            const parts: string[] = [];

            for (const entry of visible.systems) {
                if (entry.include?.length === 0) continue;

                const part = [`${system} = ?`];

                values.push(String(entry.systemId));

                if (entry.include) {
                    part.push(`${option} IN (${Marks(entry.include.length)})`);
                    values.push(...entry.include);
                }

                if (entry.exclude?.length) {
                    part.push(`${option} NOT IN (${Marks(entry.exclude.length)})`);
                    values.push(...entry.exclude);
                }

                parts.push(`(${part.join(" AND ")})`);
            }

            if (parts.length === 0) return { total: 0, list: [], restricted: false };

            scope = ` AND tt.ticket_id IS NOT NULL AND (${parts.join(" OR ")})`;
        }

        const from = `FROM \`${TABLES.tickets}\` t LEFT JOIN \`${TABLES.ticketTranscripts}\` tt ON tt.ticket_id = t.id WHERE t.guild_id = ? AND t.opener_id = ?${scope}`;
        const [count, rows] = await Promise.all([
            this.db.One<{ total: number | string }>(`SELECT COUNT(*) AS total ${from}`, values),
            this.db.Query<{ id: number; number: number; code: string | null; status: string; created_at: Date | string; closed_at: Date | string | null; has_transcript: number | string }>(
                `SELECT t.id, t.number, t.code, t.status, t.created_at, t.closed_at, (tt.ticket_id IS NOT NULL) AS has_transcript ${from} ORDER BY t.id DESC LIMIT ?`,
                [...values, limit]
            ),
        ]);

        return {
            total: Number(count?.total ?? 0),
            restricted: false,
            list: rows.map((row) => ({
                id: Number(row.id),
                label: TicketNumber(Number(row.number), row.code),
                status: row.status,
                createdAt: new Date(row.created_at).getTime(),
                closedAt: row.closed_at ? new Date(row.closed_at).getTime() : null,
                transcriptUrl: Number(row.has_transcript) === 1 ? `${DASHBOARD_PATH}/transcript/${Number(row.id)}` : null,
            })),
        };
    }

    /** Der schon vergebene U-Code - vergibt nie einen neuen (Ansehen darf nichts anlegen). */
    async CodeOf(userId: string): Promise<string | null> {
        const row = await this.db.One<{ code: string }>(`SELECT code FROM \`${TABLES.userCodes}\` WHERE user_id = ? LIMIT 1`, [userId]);

        return row ? `U-${row.code}` : null;
    }

    /** Wie viele Nachrichten jemand in den letzten 30 Tagen auf dem Server geschrieben hat. */
    async Messages30d(guildId: string, userId: string, now = Date.now()): Promise<number> {
        const row = await this.db.One<{ total: number | string | null }>(
            `SELECT SUM(messages) AS total FROM \`${TABLES.levelDays}\` WHERE guild_id = ? AND user_id = ? AND day >= ?`,
            [guildId, userId, Math.floor((now - 30 * DAY) / DAY)]
        );

        return Number(row?.total ?? 0);
    }
}

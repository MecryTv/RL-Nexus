import Model from "../structures/Model";
import { TABLES, TableName } from "../constants/Database";
import { ITryout, ITryoutOutcome } from "../interfaces/services/teams/ITryout";
import { ReadTryoutResult } from "../constants/Tryout";

export interface ITeamTryoutRow {
    id: number;
    guild_id: string;
    team_id: number;
    user_id: string;
    channel_id: string;
    thread_id: string;
    staff_id: string;
    created_at: number | string;
    ended_at: number | string | null;
    result?: string | null;
    reason?: string | null;
    ended_by?: string | null;
}

function ToTryout(row: ITeamTryoutRow): ITryout {
    return {
        id: Number(row.id),
        guildId: row.guild_id,
        teamId: Number(row.team_id),
        userId: row.user_id,
        channelId: row.channel_id,
        threadId: row.thread_id,
        staffId: row.staff_id,
        createdAt: Number(row.created_at),
        endedAt: row.ended_at === null || row.ended_at === undefined ? null : Number(row.ended_at),
        result: ReadTryoutResult(row.result),
        reason: row.reason ? String(row.reason) : null,
        endedBy: row.ended_by ? String(row.ended_by) : null,
    };
}

/**
 * Tryouts je Person und Team (J-0044, Migration 064). Gelesen wird ohne Cache:
 * Ein gelöschtes Team nimmt seine Tryouts per ON DELETE CASCADE mit.
 */
export default class TeamTryouts extends Model<ITeamTryoutRow> {
    readonly Table: TableName = TABLES.teamTryouts;
    readonly Key = ["id"] as const;

    async Create(input: Pick<ITryout, "guildId" | "teamId" | "userId" | "channelId" | "threadId" | "staffId">): Promise<ITryout> {
        const result = await this.Insert({
            guild_id: input.guildId,
            team_id: input.teamId,
            user_id: input.userId,
            channel_id: input.channelId,
            thread_id: input.threadId,
            staff_id: input.staffId,
            created_at: Date.now(),
            ended_at: null,
        });

        return (await this.Get(Number(result.insertId)))!;
    }

    async Get(id: number): Promise<ITryout | null> {
        const row = await this.db.One<ITeamTryoutRow>(`SELECT * FROM \`${this.Table}\` WHERE id = ? LIMIT 1`, [id]);

        return row ? ToTryout(row) : null;
    }

    /** Das laufende Tryout dieser Person bei diesem Team. */
    async Active(guildId: string, teamId: number, userId: string): Promise<ITryout | null> {
        const row = await this.db.One<ITeamTryoutRow>(
            `SELECT * FROM \`${this.Table}\` WHERE guild_id = ? AND team_id = ? AND user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1`,
            [guildId, teamId, userId]
        );

        return row ? ToTryout(row) : null;
    }

    /** Alle laufenden Tryouts des Servers, das älteste zuerst. */
    async OfGuild(guildId: string): Promise<ITryout[]> {
        const rows = await this.db.Query<ITeamTryoutRow>(`SELECT * FROM \`${this.Table}\` WHERE guild_id = ? AND ended_at IS NULL ORDER BY created_at ASC, id ASC`, [guildId]);

        return rows.map(ToTryout);
    }

    async OfTeam(teamId: number): Promise<ITryout[]> {
        const rows = await this.db.Query<ITeamTryoutRow>(`SELECT * FROM \`${this.Table}\` WHERE team_id = ? AND ended_at IS NULL ORDER BY created_at ASC, id ASC`, [teamId]);

        return rows.map(ToTryout);
    }

    /**
     * Markiert als beendet, mit Ergebnis, Grund und wer beendet hat (J-0055; ohne Angabe bleiben sie NULL, etwa wenn der
     * Kanal gelöscht wurde). true: es lief noch (wer zuerst kommt, beendet).
     */
    async End(id: number, outcome: Partial<ITryoutOutcome> = {}): Promise<boolean> {
        const result = await this.db.Write(`UPDATE \`${this.Table}\` SET ended_at = ?, result = ?, reason = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL`, [
            Date.now(),
            outcome.result ?? null,
            outcome.reason ?? null,
            outcome.endedBy ?? null,
            id,
        ]);

        return Number(result.affectedRows ?? 0) > 0;
    }

    /**
     * Beendete Tryouts, das jüngste Ende zuerst (J-0055, /tryout history und die Warnung beim Anlegen). userId und
     * teamIds schränken ein (teamIds: nur diese Teams; leer: keins); limit/offset für die Seiten.
     */
    async Ended(guildId: string, filter: { userId?: string; teamIds?: number[]; limit?: number; offset?: number } = {}): Promise<ITryout[]> {
        if (filter.teamIds && !filter.teamIds.length) return [];

        const where = ["guild_id = ?", "ended_at IS NOT NULL"];
        const values: (string | number)[] = [guildId];

        if (filter.userId) {
            where.push("user_id = ?");
            values.push(filter.userId);
        }

        if (filter.teamIds) {
            where.push(`team_id IN (${filter.teamIds.map(() => "?").join(", ")})`);
            values.push(...filter.teamIds);
        }

        const rows = await this.db.Query<ITeamTryoutRow>(`SELECT * FROM \`${this.Table}\` WHERE ${where.join(" AND ")} ORDER BY ended_at DESC, id DESC LIMIT ? OFFSET ?`, [...values, Math.max(1, filter.limit ?? 10), Math.max(0, filter.offset ?? 0)]);

        return rows.map(ToTryout);
    }

    /** Wie viele beendete Tryouts es unter demselben Filter gibt (für die Seitenzahl). */
    async CountEnded(guildId: string, filter: { userId?: string; teamIds?: number[] } = {}): Promise<number> {
        if (filter.teamIds && !filter.teamIds.length) return 0;

        const where = ["guild_id = ?", "ended_at IS NOT NULL"];
        const values: (string | number)[] = [guildId];

        if (filter.userId) {
            where.push("user_id = ?");
            values.push(filter.userId);
        }

        if (filter.teamIds) {
            where.push(`team_id IN (${filter.teamIds.map(() => "?").join(", ")})`);
            values.push(...filter.teamIds);
        }

        const row = await this.db.One<{ total: number | string | bigint }>(`SELECT COUNT(*) AS total FROM \`${this.Table}\` WHERE ${where.join(" AND ")}`, values);

        return Number(row?.total ?? 0);
    }

    /** Das Team ist weg, der Eintrag geht per Cascade; hier nur für den Rückweg, falls das Anlegen scheitert. */
    async Remove(id: number): Promise<void> {
        await this.Delete(id);
    }
}

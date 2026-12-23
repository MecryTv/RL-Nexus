import Model from "../structures/Model";
import { TABLES, TableName, Unpack } from "../constants/Database";
import { IPeakAsk, IPeakWelcome } from "../interfaces/services/teams/IPeakAsk";

export interface ITeamPeakAskRow {
    id: number;
    guild_id: string;
    user_id: string;
    team_ids: number[] | string;
    welcomes: Record<string, IPeakWelcome> | string;
    channel_id: string | null;
    message_id: string | null;
    created_at: number | string;
    dm_at: number | string | null;
    dm_failed: number;
    cards?: number | null;
    reminded_at: number | string | null;
    done_at: number | string | null;
    closed_at: number | string | null;
}

function Time(value: number | string | null): number | null {
    return value === null || value === undefined ? null : Number(value);
}

function ToAsk(row: ITeamPeakAskRow): IPeakAsk {
    return {
        id: Number(row.id),
        guildId: row.guild_id,
        userId: row.user_id,
        teamIds: Unpack<number[]>(row.team_ids ?? "[]", []).map(Number),
        welcomes: Unpack<Record<string, IPeakWelcome>>(row.welcomes ?? "{}", {}),
        channelId: row.channel_id,
        messageId: row.message_id,
        createdAt: Number(row.created_at),
        dmAt: Time(row.dm_at),
        dmFailed: Number(row.dm_failed) === 1,
        cards: row.cards === undefined || row.cards === null ? true : Number(row.cards) === 1,
        remindedAt: Time(row.reminded_at),
        doneAt: Time(row.done_at),
        closedAt: Time(row.closed_at),
    };
}

export type PeakAskPatch = Partial<Pick<IPeakAsk, "teamIds" | "welcomes" | "channelId" | "messageId" | "dmAt" | "dmFailed" | "cards" | "remindedAt" | "doneAt" | "closedAt">>;

/** J-0072: eine Peak-Frage je Person und Server, damit nach einem Neustart nichts doppelt kommt. */
export default class TeamPeakAsks extends Model<ITeamPeakAskRow> {
    readonly Table: TableName = TABLES.teamPeakAsks;
    readonly Key = ["id"] as const;

    async Get(id: number): Promise<IPeakAsk | null> {
        const row = await this.Find(id);

        return row ? ToAsk(row) : null;
    }

    async Of(guildId: string, userId: string): Promise<IPeakAsk | null> {
        const rows = await this.db.Query<ITeamPeakAskRow>(`SELECT * FROM \`${this.Table}\` WHERE guild_id = ? AND user_id = ? LIMIT 1`, [guildId, userId]);

        return rows[0] ? ToAsk(rows[0]) : null;
    }

    /** Alle Fragen eines Servers - fürs Dashboard (DM-Status je Spieler). */
    async OfGuild(guildId: string): Promise<IPeakAsk[]> {
        return (await this.db.Query<ITeamPeakAskRow>(`SELECT * FROM \`${this.Table}\` WHERE guild_id = ?`, [guildId])).map(ToAsk);
    }

    /** Legt die Frage an. Gibt es sie schon (zwei Rollen gleichzeitig), kommt die vorhandene zurück. */
    async Add(guildId: string, userId: string, teamId: number, now: number): Promise<{ ask: IPeakAsk; created: boolean }> {
        try {
            const result = await this.Insert({ guild_id: guildId, user_id: userId, team_ids: JSON.stringify([teamId]), welcomes: "{}", created_at: now, dm_failed: 0 });

            return { ask: (await this.Get(Number(result.insertId)))!, created: true };
        } catch (error) {
            if ((error as { code?: unknown } | null)?.code !== "ER_DUP_ENTRY") throw error;

            return { ask: (await this.Of(guildId, userId))!, created: false };
        }
    }

    async Save(id: number, patch: PeakAskPatch): Promise<void> {
        const row: Partial<ITeamPeakAskRow> = {};

        if (patch.teamIds !== undefined) row.team_ids = JSON.stringify(patch.teamIds);
        if (patch.welcomes !== undefined) row.welcomes = JSON.stringify(patch.welcomes);
        if (patch.channelId !== undefined) row.channel_id = patch.channelId;
        if (patch.messageId !== undefined) row.message_id = patch.messageId;
        if (patch.dmAt !== undefined) row.dm_at = patch.dmAt;
        if (patch.dmFailed !== undefined) row.dm_failed = patch.dmFailed ? 1 : 0;
        if (patch.cards !== undefined) row.cards = patch.cards ? 1 : 0;
        if (patch.remindedAt !== undefined) row.reminded_at = patch.remindedAt;
        if (patch.doneAt !== undefined) row.done_at = patch.doneAt;
        if (patch.closedAt !== undefined) row.closed_at = patch.closedAt;

        if (Object.keys(row).length) await this.Update([id], row);
    }

    /** Offene Fragen: DM ging, Erinnerung noch nicht, nichts eingetragen, nicht geschlossen und die DM kam an. */
    async RemindDue(before: number): Promise<IPeakAsk[]> {
        const rows = await this.db.Query<ITeamPeakAskRow>(
            `SELECT * FROM \`${this.Table}\` WHERE done_at IS NULL AND closed_at IS NULL AND reminded_at IS NULL AND dm_failed = 0 AND dm_at IS NOT NULL AND dm_at <= ? ORDER BY id`,
            [before]
        );

        return rows.map(ToAsk);
    }

    /** Erledigte oder geschlossene Fragen, die vor before abgeschlossen wurden. */
    async Prune(before: number): Promise<number> {
        const result = await this.db.Write(`DELETE FROM \`${this.Table}\` WHERE (done_at IS NOT NULL AND done_at < ?) OR (closed_at IS NOT NULL AND closed_at < ?)`, [before, before]);

        this.db.Bump(this.Table);

        return result.affectedRows;
    }
}

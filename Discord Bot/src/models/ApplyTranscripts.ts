import { deflateSync, inflateSync } from "node:zlib";
import Model from "../structures/Model";
import { TABLES, TableName, Unpack } from "../constants/Database";
import { ITranscript, ITranscriptMeta } from "../interfaces/services/tickets/ITranscript";

export interface IApplyTranscriptRow {
    submission_id: number;
    guild_id: string;
    channel_name: string;
    opener_id: string;
    opener_name: string;
    meta: ITranscriptMeta | string;
    data: Buffer;
    closed_at: number | string;
    created_at: Date;
}

/** Kopf eines gespeicherten Transcripts - ohne den Verlauf. */
export interface IApplyTranscriptHead {
    submissionId: number;
    guildId: string;
    channelName: string;
    meta: ITranscriptMeta;
    closedAt: number;
}

/**
 * J-0067: Transcripts der Bewerbungskanäle, eine Zeile je Bewerbung. Gepackt
 * wie bei Tickets (TicketTranscripts) und ebenso nie zwischengespeichert.
 * Mit der Bewerbung verschwindet auch das Transcript (Fremdschlüssel).
 */
export default class ApplyTranscripts extends Model<IApplyTranscriptRow> {
    readonly Table: TableName = TABLES.applyTranscripts;
    readonly Key = ["submission_id"] as const;

    /** Legt das Transcript an oder ersetzt es - ein zweiter Lauf für dieselbe Bewerbung schadet nicht. */
    async Save(submissionId: number, transcript: ITranscript): Promise<void> {
        await this.Upsert(
            {
                submission_id: submissionId,
                guild_id: transcript.guild.id,
                channel_name: transcript.channel.name.slice(0, 100),
                opener_id: transcript.meta.opener.id,
                opener_name: transcript.meta.opener.name.slice(0, 100),
                meta: JSON.stringify(transcript.meta),
                data: deflateSync(Buffer.from(JSON.stringify(transcript), "utf8")),
                closed_at: transcript.meta.closedAt,
            },
            ["channel_name", "opener_name", "meta", "data", "closed_at"]
        );
    }

    async Has(submissionId: number): Promise<boolean> {
        return (await this.Count({ submission_id: submissionId })) > 0;
    }

    async Head(submissionId: number): Promise<IApplyTranscriptHead | null> {
        const row = await this.db.One<Omit<IApplyTranscriptRow, "data">>(
            `SELECT submission_id, guild_id, channel_name, meta, closed_at FROM \`${this.Table}\` WHERE submission_id = ? LIMIT 1`,
            [submissionId]
        );

        return row
            ? {
                  submissionId: Number(row.submission_id),
                  guildId: row.guild_id,
                  channelName: row.channel_name,
                  meta: Unpack<ITranscriptMeta>(row.meta, {} as ITranscriptMeta),
                  closedAt: Number(row.closed_at),
              }
            : null;
    }

    async Read(submissionId: number): Promise<ITranscript | null> {
        const row = await this.db.One<{ data: Buffer }>(`SELECT data FROM \`${this.Table}\` WHERE submission_id = ? LIMIT 1`, [submissionId]);

        return row ? (JSON.parse(inflateSync(row.data).toString("utf8")) as ITranscript) : null;
    }
}

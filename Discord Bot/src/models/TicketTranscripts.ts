import { deflateSync, inflateSync } from "node:zlib";
import Model from "../structures/Model";
import { TABLES, TableName, Unpack } from "../constants/Database";
import { ITranscript, ITranscriptMeta } from "../interfaces/services/tickets/ITranscript";

export interface ITicketTranscriptRow {
    ticket_id: number;
    guild_id: string;
    number: number;
    code: string | null;
    opener_id: string;
    opener_name: string;
    meta: ITranscriptMeta | string;
    data: Buffer;
    closed_at: number;
    created_at: Date;
}

/** Eine Zeile der Liste - ohne den Verlauf selbst. */
/**
 * W-0156: was jemand in der Liste sieht - alles, oder je System die Themen:
 * include nur diese, exclude alle außer diesen.
 */
export type ITranscriptFilter = { all: true } | { all: false; systems: { systemId: number; include?: string[]; exclude?: string[] }[] };

export interface ITranscriptEntry {
    ticketId: number;
    guildId: string;
    number: number;
    code: string | null;
    meta: ITranscriptMeta;
}

/**
 * Transcripts geschlossener Tickets. Der Verlauf ist gepackt und wird nie
 * zwischengespeichert: er kann einige hundert KB groß sein und wird selten gelesen.
 */
export default class TicketTranscripts extends Model<ITicketTranscriptRow> {
    readonly Table: TableName = TABLES.ticketTranscripts;
    readonly Key = ["ticket_id"] as const;

    async Save(transcript: ITranscript): Promise<void> {
        await this.Upsert(
            {
                ticket_id: transcript.ticketId,
                guild_id: transcript.guild.id,
                number: transcript.number,
                code: transcript.code ?? null,
                opener_id: transcript.meta.opener.id,
                opener_name: transcript.meta.opener.name.slice(0, 100),
                meta: JSON.stringify(transcript.meta),
                data: deflateSync(Buffer.from(JSON.stringify(transcript), "utf8")),
                closed_at: transcript.meta.closedAt,
            },
            ["opener_name", "meta", "data", "closed_at"]
        );
    }

    async Has(ticketId: number): Promise<boolean> {
        return (await this.Count({ ticket_id: ticketId })) > 0;
    }

    /** Kopf und Zahlen eines Transcripts - für die Rechteprüfung, ohne den Verlauf auszupacken. */
    async Entry(ticketId: number): Promise<ITranscriptEntry | null> {
        const row = await this.db.One<Omit<ITicketTranscriptRow, "data">>(
            `SELECT ticket_id, guild_id, number, code, meta FROM \`${this.Table}\` WHERE ticket_id = ? LIMIT 1`,
            [ticketId]
        );

        return row ? ToEntry(row) : null;
    }

    async Read(ticketId: number): Promise<ITranscript | null> {
        const row = await this.db.One<{ data: Buffer }>(`SELECT data FROM \`${this.Table}\` WHERE ticket_id = ? LIMIT 1`, [
            ticketId,
        ]);

        return row ? (JSON.parse(inflateSync(row.data).toString("utf8")) as ITranscript) : null;
    }

    /**
     * Die Liste im Dashboard, neueste zuerst, seitenweise über before. Gesucht
     * wird nach Nummer (#42), User-ID oder Name des Erstellers.
     */
    async List(
        guildId: string,
        search: string,
        before: number | null,
        limit: number,
        filter: ITranscriptFilter = { all: true },
        systemId: number | null = null
    ): Promise<ITranscriptEntry[]> {
        const where = ["guild_id = ?"];
        const values: unknown[] = [guildId];
        const text = search.trim();
        const option = "JSON_UNQUOTE(JSON_EXTRACT(meta, '$.optionId'))";
        const system = "JSON_UNQUOTE(JSON_EXTRACT(meta, '$.systemId'))";

        // Supporter sehen nur die Systeme und Themen ihrer Rollen (TranscriptService.Visible).
        if (!filter.all) {
            const parts: string[] = [];

            for (const entry of filter.systems) {
                if (entry.include?.length === 0) continue;

                const part = [`${system} = ?`];

                values.push(String(entry.systemId));

                if (entry.include) {
                    part.push(`${option} IN (${entry.include.map(() => "?").join(", ")})`);
                    values.push(...entry.include);
                }

                if (entry.exclude?.length) {
                    part.push(`${option} NOT IN (${entry.exclude.map(() => "?").join(", ")})`);
                    values.push(...entry.exclude);
                }

                parts.push(`(${part.join(" AND ")})`);
            }

            if (parts.length === 0) return [];

            where.push(`(${parts.join(" OR ")})`);
        }

        // W-0156: die Auswahl „nur dieses System“ in der Liste.
        if (systemId !== null) {
            where.push(`${system} = ?`);
            values.push(String(systemId));
        }

        if (before !== null) {
            where.push("ticket_id < ?");
            values.push(before);
        }

        // Die Ticket-ID mit Kürzel (SUP-42) oder nur die Nummer (#42, 42).
        // Transcripts von vor den Kürzeln passen zu jedem Kürzel.
        const id = /^(?:#|([A-Z0-9]{2,6})-)?(\d{1,7})$/i.exec(text);

        if (id) {
            where.push("number = ?");
            values.push(Number(id[2]));

            if (id[1]) {
                where.push("(code = ? OR code IS NULL)");
                values.push(id[1].toUpperCase());
            }
        } else if (/^\d{17,20}$/.test(text)) {
            where.push("opener_id = ?");
            values.push(text);
        } else if (text) {
            where.push("opener_name LIKE ?");
            values.push(`%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`);
        }

        const rows = await this.db.Query<Omit<ITicketTranscriptRow, "data">>(
            `SELECT ticket_id, guild_id, number, code, meta FROM \`${this.Table}\` WHERE ${where.join(" AND ")}` +
                ` ORDER BY ticket_id DESC LIMIT ?`,
            [...values, limit]
        );

        return rows.map(ToEntry);
    }

    /**
     * W-0156: ein System wird gelöscht - seine Transcripts merken sich ID und
     * Namen im meta, damit die Liste ihn weiter zeigen kann.
     */
    async MarkSystem(systemId: number, name: string): Promise<void> {
        await this.db.Write(
            `UPDATE \`${this.Table}\` tt JOIN \`${TABLES.tickets}\` t ON t.id = tt.ticket_id SET tt.meta = JSON_SET(tt.meta, '$.systemId', ?, '$.systemName', ?) WHERE t.system_id = ?`,
            [systemId, name, systemId]
        );
        this.db.Bump(this.Table);
    }
}

function ToEntry(row: Pick<ITicketTranscriptRow, "ticket_id" | "guild_id" | "number" | "code" | "meta">): ITranscriptEntry {
    return {
        ticketId: Number(row.ticket_id),
        guildId: row.guild_id,
        number: Number(row.number),
        code: row.code ?? null,
        meta: Unpack<ITranscriptMeta>(row.meta, {} as ITranscriptMeta),
    };

}

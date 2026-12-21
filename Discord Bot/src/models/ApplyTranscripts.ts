import { deflateSync, inflateSync } from "node:zlib";
import Model from "../structures/Model";
import { TABLES, TableName, Unpack } from "../constants/Database";
import { APPLY_TRANSCRIPT_MAX_BYTES } from "../constants/Transcripts";
import { ITranscript, ITranscriptMeta, ITranscriptMessage } from "../interfaces/services/tickets/ITranscript";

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

function Pack(transcript: ITranscript): Buffer {
    return deflateSync(Buffer.from(JSON.stringify(transcript), "utf8"));
}

/** Der Vermerk als erste Nachricht: so steht die Kürzung in Dashboard und HTML-Datei, ohne dass ein Ansichtscode es kennen muss. */
function Notice(transcript: ITranscript, text: string): ITranscriptMessage {
    return {
        id: "0",
        type: 0,
        author: { id: "0", name: "Hinweis", avatar: null, bot: true, color: null },
        at: transcript.messages[0]?.at ?? transcript.meta.openedAt,
        edited: null,
        content: text,
        reply: null,
        embeds: [],
        components: [],
        files: [],
        stickers: [],
        reactions: [],
    };
}

/**
 * Packt den Verlauf und hält ihn unter max Bytes. Passt er schon, bleibt er unberührt.
 * Sonst stufenweise: Embeds, Komponenten, Sticker, Reaktionen und Dateiangaben weg, Texte
 * auf 2000 Zeichen, dann die ältesten Nachrichten. Am Anfang steht ein Vermerk, truncated ist gesetzt.
 */
export function PackTranscript(transcript: ITranscript, max = APPLY_TRANSCRIPT_MAX_BYTES): { data: Buffer; transcript: ITranscript; shrunk: boolean } {
    const whole = Pack(transcript);

    if (whole.length <= max) return { data: whole, transcript, shrunk: false };

    const lean: ITranscriptMessage[] = transcript.messages.map((message) => ({
        ...message,
        content: message.content.length > 2000 ? `${message.content.slice(0, 2000)}…` : message.content,
        embeds: [],
        components: [],
        files: [],
        stickers: [],
        reactions: [],
    }));
    const build = (from: number): ITranscript => {
        const dropped = from;
        const text = dropped > 0
            ? `Gekürzt: Das Transcript war zu groß für die Datenbank. Anhang-Angaben, Embeds und Komponenten wurden entfernt, die ältesten ${dropped} Nachrichten fehlen.`
            : "Gekürzt: Das Transcript war zu groß für die Datenbank. Anhang-Angaben, Embeds und Komponenten wurden entfernt.";
        const kept = lean.slice(from);

        return { ...transcript, messages: [Notice({ ...transcript, messages: kept }, text), ...kept], truncated: true };
    };

    // Erst nur abspecken, dann die ältesten Nachrichten abwerfen (Bisektion auf die kleinste Zahl, die passt).
    let low = 0;
    let high = lean.length;
    let best = build(high);

    if (Pack(build(0)).length <= max) {
        best = build(0);
    } else {
        while (low < high) {
            const mid = Math.floor((low + high) / 2);

            if (Pack(build(mid)).length <= max) high = mid;
            else low = mid + 1;
        }

        best = build(low);
    }

    return { data: Pack(best), transcript: best, shrunk: true };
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
    async Save(submissionId: number, full: ITranscript): Promise<void> {
        // Zu große Verläufe werden gekürzt gespeichert statt gar nicht (Limit unter MEDIUMBLOB und max_allowed_packet).
        const { data, transcript } = PackTranscript(full);

        await this.Upsert(
            {
                submission_id: submissionId,
                guild_id: transcript.guild.id,
                channel_name: transcript.channel.name.slice(0, 100),
                opener_id: transcript.meta.opener.id,
                opener_name: transcript.meta.opener.name.slice(0, 100),
                meta: JSON.stringify(transcript.meta),
                data,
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

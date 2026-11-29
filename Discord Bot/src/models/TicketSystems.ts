import Model from "../structures/Model";
import { TABLES, TableName, Unpack } from "../constants/Database";
import { AssignCodes, DefaultConfig, LEGACY_MODMAIL_PANEL } from "../constants/Tickets";
import { ITicketConfig, ITicketOption, ITicketSystem } from "../interfaces/services/tickets/ITicket";

export interface ITicketSystemRow {
    id: number;
    guild_id: string;
    position: number;
    config: Partial<ITicketSystem> | string;
    deleted_at: Date | null;
    created_at: Date;
    updated_at: Date;
}

/** Was ein neues System mitbringen muss: die Config und wie es heißt. */
export type NewTicketSystem = ITicketConfig & { name: string; emoji: string | null };

const DEFAULT_NAME = "Support";
const DEFAULT_EMOJI = "🎫";

/**
 * W-0156: die Ticket-Systeme eines Servers - eine Zeile je System, die Config
 * als JSON. Dashboard, Discord-Assistent und Bot lesen und schreiben hier.
 */
export default class TicketSystems extends Model<ITicketSystemRow> {
    readonly Table: TableName = TABLES.ticketSystems;
    readonly Key = ["id"] as const;

    private creating = new Map<string, Promise<ITicketSystem>>();

    /** Die Systeme eines Servers ohne gelöschte, in der Reihenfolge der Karten. */
    async List(guildId: string): Promise<ITicketSystem[]> {
        const rows = await this.db.Cached(this.Table, `list:${guildId}`, () =>
            this.db.Query<ITicketSystemRow>(`SELECT * FROM \`${this.Table}\` WHERE guild_id = ? AND deleted_at IS NULL ORDER BY position, id`, [guildId])
        );

        return Promise.all(rows.map((row) => this.ToSystem(row)));
    }

    /** W-0157: die gelöschten Systeme eines Servers - es gibt sie nur, solange noch Tickets offen sind. */
    async Deleted(guildId: string): Promise<ITicketSystem[]> {
        const rows = await this.db.Cached(this.Table, `deleted:${guildId}`, () =>
            this.db.Query<ITicketSystemRow>(`SELECT * FROM \`${this.Table}\` WHERE guild_id = ? AND deleted_at IS NOT NULL ORDER BY position, id`, [guildId])
        );

        return Promise.all(rows.map((row) => this.ToSystem(row)));
    }

    /** Ein System an seiner ID, auch ein gelöschtes. */
    async Get(id: number): Promise<ITicketSystem | null> {
        if (!Number.isInteger(id) || id <= 0) return null;

        const row = await this.Find(id);

        return row ? this.ToSystem(row) : null;
    }

    /**
     * Das erste System eines Servers - dorthin gehören alte Panels ohne System-ID.
     * Ein Server ohne System bekommt hier sein erstes, damit es immer eine
     * vollständige Antwort gibt (wie früher TicketSettings.Of).
     */
    async First(guildId: string): Promise<ITicketSystem> {
        const [first] = await this.List(guildId);

        if (first) return first;

        // W-0157: Lesen zwei Wege einen leeren Server gleichzeitig, legt nur einer an.
        // ponytail: gilt innerhalb eines Bot-Prozesses - mit mehreren Prozessen bräuchte es eine Sperre in der Datenbank.
        const running = this.creating.get(guildId);

        if (running) return running;

        const created = this.Add(guildId, { ...DefaultConfig(), name: DEFAULT_NAME, emoji: DEFAULT_EMOJI }).finally(() => this.creating.delete(guildId));

        this.creating.set(guildId, created);

        return created;
    }

    /** Das System eines Servers, das per ModMail läuft - es gibt höchstens eins. */
    async ModMailOf(guildId: string): Promise<ITicketSystem | null> {
        return (await this.List(guildId)).find((system) => system.contact === "modmail") ?? null;
    }

    async Add(guildId: string, system: NewTicketSystem): Promise<ITicketSystem> {
        const row = await this.db.One<{ next: number }>(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM \`${this.Table}\` WHERE guild_id = ?`, [guildId]);
        const result = await this.Insert({ guild_id: guildId, position: Number(row?.next ?? 0), config: this.Stored(system) });

        return (await this.Get(result.insertId))!;
    }

    async Save(system: ITicketSystem): Promise<void> {
        await this.Update([system.id], { config: this.Stored(system) });
    }

    /** Gelöscht, aber die Zeile bleibt, solange noch Tickets offen sind. */
    async MarkDeleted(id: number): Promise<void> {
        await this.db.Write(`UPDATE \`${this.Table}\` SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?`, [id]);
        this.db.Bump(this.Table);
    }

    async Purge(id: number): Promise<void> {
        await this.Delete(id);
    }

    /** Die Server mit einem ModMail-System - für eine DM ohne offenes Ticket. */
    async ModMailGuilds(): Promise<string[]> {
        const rows = await this.db.Cached(this.Table, "modmail", () =>
            this.db.Query<{ guild_id: string }>(
                `SELECT DISTINCT guild_id FROM \`${this.Table}\` WHERE deleted_at IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(config, '$.contact')) = 'modmail'`
            )
        );

        return rows.map((row) => row.guild_id);
    }

    /** Was in config steht: alles außer den Spalten und den Moderatoren (die gehören dem Server). */
    private Stored(system: Partial<ITicketSystem>): string {
        const stored: Partial<ITicketSystem> = { ...system };

        delete stored.id;
        delete stored.guildId;
        delete stored.position;
        delete stored.deletedAt;
        delete stored.moderators;

        return JSON.stringify(stored);
    }

    /**
     * Immer eine vollständige Antwort: Felder, die eine ältere Zeile noch nicht
     * kennt, kommen aus den Standardwerten. Eine Kopie, weil der Cache dasselbe
     * Objekt sonst an jeden Aufrufer reichen würde.
     */
    private async ToSystem(row: ITicketSystemRow): Promise<ITicketSystem> {
        const stored = structuredClone(Unpack<Partial<ITicketSystem>>(row.config, {}));
        const base = DefaultConfig();
        const messages = { ...base.messages, ...stored.messages };
        const [first] = messages.modmailPanel.blocks;

        // Der alte Standardtext versprach Themen unter dem Panel - siehe LEGACY_MODMAIL_PANEL.
        if (messages.modmailPanel.blocks.length === 1 && first.type === "text" && first.body === LEGACY_MODMAIL_PANEL) {
            messages.modmailPanel = base.messages.modmailPanel;
        }

        const options = (stored.options ?? base.options).map((option): ITicketOption => ({ ...option, questions: option.questions ?? [], modalTitle: option.modalTitle ?? null }));

        return {
            ...base,
            ...stored,
            id: Number(row.id),
            guildId: row.guild_id,
            name: typeof stored.name === "string" && stored.name ? stored.name : DEFAULT_NAME,
            emoji: stored.emoji === undefined ? DEFAULT_EMOJI : stored.emoji,
            position: Number(row.position),
            deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
            // Ältere Themen haben noch kein Kürzel - dann kommt es aus dem Namen.
            options: AssignCodes(options),
            messages,
            tags: { ...base.tags, ...stored.tags },
            panel: { ...base.panel, ...stored.panel },
            transcripts: { ...base.transcripts, ...stored.transcripts },
            // Moderatoren gelten für den ganzen Server und stehen in guild_settings.
            moderators: (await this.client.settings.Of(row.guild_id)).moderators,
        };
    }
}

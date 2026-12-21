import Model from "../structures/Model";
import { TABLES, TableName, Unpack } from "../constants/Database";
import { EscapeLike, MAX_PAGE_SIZE, MAX_SEARCH, NEW_ACCOUNT_DAYS, PAGE_SIZE, URGENT_DAYS, USER_CODE } from "../constants/Apply";
import { SNOWFLAKE } from "../constants/Discord";
import { ApplyStatus, IApplyAnswer, IApplySubmission } from "../interfaces/services/apply/IApply";
import { ApplyHint, ApplyListStatus, ApplySort, IApplyCounts, IApplyStats } from "../interfaces/services/apply/IApplyApi";

const DAY = 86_400_000;
const LIKE = "ESCAPE '\\\\'";

/** Was die Liste filtert (J-0067). Alles optional; nichts davon ist schon geprüft, WhereOf prüft. */
export interface IApplyFilter {
    status?: ApplyListStatus;
    formId?: number | null;
    q?: string;
    from?: number | null;
    to?: number | null;
    /** Discord-ID des Prüfers, oder "none": noch niemand (offen). */
    reviewer?: string | null;
    hints?: readonly ApplyHint[];
    sort?: ApplySort;
    page?: number;
    limit?: number;
}

/** Welche Teile eines Filters für die Zähler wegfallen. */
export interface IApplySkip {
    status?: boolean;
    form?: boolean;
    range?: boolean;
    reviewer?: boolean;
    hints?: boolean;
}

/** Offene Mod-Fälle: gelten noch und sind nicht ausgeblendet. */
const OPEN_CASE = `EXISTS (SELECT 1 FROM \`${TABLES.modCases}\` mc WHERE mc.guild_id = s.guild_id AND mc.target_id = s.user_id AND mc.active = 1 AND mc.hidden_at IS NULL)`;
const DECLINED_BEFORE = `EXISTS (SELECT 1 FROM \`${TABLES.applySubmissions}\` p WHERE p.guild_id = s.guild_id AND p.user_id = s.user_id AND p.status = 'declined' AND p.id < s.id)`;
const TEAM_MEMBER = `EXISTS (SELECT 1 FROM \`${TABLES.members}\` tm JOIN \`${TABLES.teams}\` tt ON tt.id = tm.team_id WHERE tt.guild_id = s.guild_id AND tt.active = 1 AND tm.user_id = s.user_id)`;
/** Das Alter des Kontos steckt in der ID (Discord-Epoche 2015, 22 Bits Zählung). */
const ACCOUNT_TIME = "((CAST(s.user_id AS UNSIGNED) >> 22) + 1420070400000)";

/**
 * Die WHERE-Klausel der Liste - nur Platzhalter, nie ein Wert im Text. Die
 * Suche kennt: #Nummer, Discord-ID, U-Code, sonst Text in Name, Antworten und
 * dem Namen des verknüpften Epic-Kontos. Öffentlich, damit die Prüfung das SQL
 * ansehen kann.
 */
export function WhereOf(guildId: string, filter: IApplyFilter, now = Date.now(), skip: IApplySkip = {}): { clause: string; values: unknown[] } {
    const where: string[] = ["s.guild_id = ?"];
    const values: unknown[] = [guildId];

    if (!skip.status && filter.status && filter.status !== "all") {
        where.push("s.status = ?");
        values.push(filter.status);
    }

    if (!skip.form && filter.formId) {
        where.push("s.form_id = ?");
        values.push(filter.formId);
    }

    if (!skip.range) {
        if (filter.from !== null && filter.from !== undefined) {
            where.push("s.created_at >= ?");
            values.push(filter.from);
        }

        if (filter.to !== null && filter.to !== undefined) {
            where.push("s.created_at <= ?");
            values.push(filter.to);
        }
    }

    if (!skip.reviewer && filter.reviewer) {
        if (filter.reviewer === "none") {
            where.push("s.decided_by IS NULL");
        } else {
            where.push("s.decided_by = ?");
            values.push(filter.reviewer);
        }
    }

    if (!skip.hints) {
        for (const hint of new Set(filter.hints ?? [])) {
            if (hint === "open_case") where.push(OPEN_CASE);
            else if (hint === "declined_before") where.push(DECLINED_BEFORE);
            else if (hint === "team_member") where.push(TEAM_MEMBER);
            else if (hint === "new_account") {
                where.push(`${ACCOUNT_TIME} > ?`);
                values.push(now - NEW_ACCOUNT_DAYS * DAY);
            }
        }
    }

    const search = SearchOf(filter.q ?? "");

    if (search) {
        where.push(search.clause);
        values.push(...search.values);
    }

    return { clause: where.join(" AND "), values };
}

/** Die Suche als eine Klammer mit ODER, oder null ohne Suchtext. */
export function SearchOf(raw: string): { clause: string; values: unknown[] } | null {
    const text = raw.trim().slice(0, MAX_SEARCH);

    if (!text) return null;

    // „#14“ meint genau die Nummer - nichts sonst.
    const number = /^#\s*(\d{1,9})$/.exec(text);

    if (number) return { clause: "s.id = ?", values: [Number(number[1])] };

    const parts: string[] = [];
    const values: unknown[] = [];

    if (SNOWFLAKE.test(text)) {
        parts.push("s.user_id = ?");
        values.push(text);
    }

    const code = USER_CODE.exec(text);

    if (code) {
        parts.push(`s.user_id IN (SELECT uc.user_id FROM \`${TABLES.userCodes}\` uc WHERE uc.code = ?)`);
        values.push(code[1].toUpperCase());
    }

    const like = `%${EscapeLike(text)}%`;

    parts.push(`s.user_name LIKE ? ${LIKE}`);
    // Nur die Werte der Antworten, nicht ihre Schlüssel ("id", "value"), und je Antwort der echte Text:
    // JSON_EXTRACT lieferte ihn maskiert (\", \\, \n), die Suche nach so einem Zeichen fände nichts.
    parts.push(`EXISTS (SELECT 1 FROM JSON_TABLE(s.answers, '$[*]' COLUMNS (v LONGTEXT PATH '$.value' NULL ON EMPTY NULL ON ERROR)) jt WHERE jt.v LIKE ? ${LIKE})`);
    parts.push(`EXISTS (SELECT 1 FROM \`${TABLES.accounts}\` pa WHERE pa.user_id = s.user_id AND pa.display_name LIKE ? ${LIKE})`);
    values.push(like, like, like);

    return { clause: `(${parts.join(" OR ")})`, values };
}

/** Die Reihenfolge. Die Werte (nur bei "urgency") hängen hinter denen der WHERE-Klausel. */
export function OrderOf(sort: ApplySort | undefined, now = Date.now()): { sql: string; values: unknown[] } {
    switch (sort) {
        case "urgency":
            return {
                sql: `(s.status = 'open') DESC, (s.status = 'open' AND (s.created_at < ? OR ${OPEN_CASE})) DESC, CASE WHEN s.status = 'open' THEN s.created_at END ASC, COALESCE(s.decided_at, s.created_at) DESC, s.id DESC`,
                values: [now - URGENT_DAYS * DAY],
            };
        case "new":
            return { sql: "s.created_at DESC, s.id DESC", values: [] };
        case "old":
            return { sql: "s.created_at ASC, s.id ASC", values: [] };
        case "decided":
            return { sql: "(s.decided_at IS NULL) ASC, s.decided_at DESC, s.id DESC", values: [] };
        default:
            return { sql: "(s.status = 'open') DESC, s.id DESC", values: [] };
    }
}

/** Mitternacht in Berlin, in Millisekunden - wie „Heute“ im Dashboard gemeint ist. */
export function BerlinMidnight(now = Date.now()): number {
    const clock = new Date(now).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).split(/[ :-]/).map(Number);

    return now - (clock[3] * 3600 + clock[4] * 60 + clock[5]) * 1000 - (now % 1000);
}

export interface IApplySubmissionRow {
    id: number;
    form_id: number;
    guild_id: string;
    user_id: string;
    user_name: string;
    answers: IApplyAnswer[] | string;
    status: ApplyStatus;
    note: string | null;
    decided_by: string | null;
    decided_name: string | null;
    decided_at: number | string | null;
    message_id: string | null;
    channel_id?: string | null;
    created_at: number | string;
}

function ToSubmission(row: IApplySubmissionRow): IApplySubmission {
    return {
        id: Number(row.id),
        formId: Number(row.form_id),
        guildId: row.guild_id,
        userId: row.user_id,
        userName: row.user_name,
        answers: Unpack<IApplyAnswer[]>(row.answers, []),
        status: row.status ?? "open",
        note: row.note,
        decidedBy: row.decided_by,
        decidedName: row.decided_name,
        decidedAt: row.decided_at === null ? null : Number(row.decided_at),
        messageId: row.message_id,
        channelId: row.channel_id ?? null,
        createdAt: Number(row.created_at),
    };
}

/** Die abgeschickten Bewerbungen. */
export default class ApplySubmissions extends Model<IApplySubmissionRow> {
    readonly Table: TableName = TABLES.applySubmissions;
    readonly Key = ["id"] as const;

    async Create(input: Pick<IApplySubmission, "formId" | "guildId" | "userId" | "userName" | "answers">): Promise<IApplySubmission> {
        const result = await this.Insert({
            form_id: input.formId,
            guild_id: input.guildId,
            user_id: input.userId,
            user_name: input.userName,
            answers: JSON.stringify(input.answers),
            status: "open",
            created_at: Date.now(),
        });

        return (await this.Get(Number(result.insertId)))!;
    }

    async Get(id: number): Promise<IApplySubmission | null> {
        const row = await this.Find(id);

        return row ? ToSubmission(row) : null;
    }

    /** Eine Seite der Liste, nach filter gefiltert und sortiert. Ohne Angaben: offene zuerst, dann neueste. */
    async Page(guildId: string, filter: IApplyFilter, now = Date.now()): Promise<{ rows: IApplySubmission[]; total: number }> {
        const { clause, values } = WhereOf(guildId, filter, now);
        const order = OrderOf(filter.sort, now);
        const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(filter.limit ?? PAGE_SIZE)));
        const page = Math.max(1, Math.floor(filter.page ?? 1));
        const rows = await this.db.Query<IApplySubmissionRow>(
            `SELECT s.* FROM \`${this.Table}\` s WHERE ${clause} ORDER BY ${order.sql} LIMIT ? OFFSET ?`,
            [...values, ...order.values, size, (page - 1) * size]
        );
        const count = await this.db.One<{ total: number | string }>(`SELECT COUNT(*) AS total FROM \`${this.Table}\` s WHERE ${clause}`, values);

        return { rows: rows.map(ToSubmission), total: Number(count?.total ?? 0) };
    }

    /** Die IDs der ganzen Liste in ihrer Reihenfolge (höchstens max) - für „vorherige/nächste“ im Detail. */
    async Ids(guildId: string, filter: IApplyFilter, max = 2000, now = Date.now()): Promise<number[]> {
        const { clause, values } = WhereOf(guildId, filter, now);
        const order = OrderOf(filter.sort, now);
        const rows = await this.db.Query<{ id: number }>(`SELECT s.id FROM \`${this.Table}\` s WHERE ${clause} ORDER BY ${order.sql} LIMIT ?`, [...values, ...order.values, max]);

        return rows.map((row) => Number(row.id));
    }

    /**
     * Die Zähler der Liste. Statusreiter: unter allen Filtern außer dem Status.
     * Formular, Zeitraum, Prüfer und Hinweise: unter Status und Suche, aber
     * ohne die anderen Filter - sonst wäre jede Zahl 0, sobald man einmal filtert.
     */
    async Counts(guildId: string, filter: IApplyFilter, now = Date.now()): Promise<IApplyCounts> {
        const byStatus = WhereOf(guildId, filter, now, { status: true });
        const base = WhereOf(guildId, filter, now, { form: true, range: true, reviewer: true, hints: true });
        const midnight = BerlinMidnight(now);
        const [statuses, forms, reviewers, facets] = await Promise.all([
            this.db.Query<{ status: ApplyStatus; total: number | string }>(`SELECT s.status, COUNT(*) AS total FROM \`${this.Table}\` s WHERE ${byStatus.clause} GROUP BY s.status`, byStatus.values),
            this.db.Query<{ form_id: number; total: number | string }>(`SELECT s.form_id, COUNT(*) AS total FROM \`${this.Table}\` s WHERE ${base.clause} GROUP BY s.form_id`, base.values),
            this.db.Query<{ decided_by: string | null; total: number | string; name?: string | null }>(`SELECT s.decided_by, COUNT(*) AS total, MAX(s.decided_name) AS name FROM \`${this.Table}\` s WHERE ${base.clause} GROUP BY s.decided_by`, base.values),
            this.db.One<Record<string, number | string | null>>(
                `SELECT COUNT(*) AS everything, SUM(s.created_at >= ?) AS days30, SUM(s.created_at >= ?) AS days7, SUM(s.created_at >= ?) AS today,
                        SUM(${OPEN_CASE}) AS open_case, SUM(${ACCOUNT_TIME} > ?) AS new_account, SUM(${DECLINED_BEFORE}) AS declined_before, SUM(${TEAM_MEMBER}) AS team_member
                 FROM \`${this.Table}\` s WHERE ${base.clause}`,
                [now - 30 * DAY, now - 7 * DAY, midnight, now - NEW_ACCOUNT_DAYS * DAY, ...base.values]
            ),
        ]);
        const status = { all: 0, open: 0, accepted: 0, declined: 0 };

        for (const row of statuses) {
            status[row.status] = Number(row.total);
            status.all += Number(row.total);
        }

        const number = (key: string): number => Number(facets?.[key] ?? 0);

        return {
            status,
            forms: Object.fromEntries(forms.map((row) => [String(row.form_id), Number(row.total)])),
            ranges: { all: number("everything"), days30: number("days30"), days7: number("days7"), today: number("today") },
            reviewers: Object.fromEntries(reviewers.filter((row) => row.decided_by !== null).map((row) => [row.decided_by as string, Number(row.total)])),
            reviewerNames: Object.fromEntries(reviewers.filter((row) => row.decided_by !== null && row.name).map((row) => [row.decided_by as string, String(row.name)])),
            noReviewer: Number(reviewers.find((row) => row.decided_by === null)?.total ?? 0),
            hints: { open_case: number("open_case"), new_account: number("new_account"), declined_before: number("declined_before"), team_member: number("team_member") },
        };
    }

    /** Die Zahlen über der Liste, für den ganzen Server - unabhängig von Filtern. */
    async Stats(guildId: string, now = Date.now()): Promise<IApplyStats> {
        const midnight = BerlinMidnight(now);
        const row = await this.db.One<Record<string, number | string | null>>(
            `SELECT SUM(status = 'open') AS open, MIN(CASE WHEN status = 'open' THEN created_at END) AS oldest,
                    SUM(decided_at >= ?) AS today,
                    SUM(status = 'accepted' AND decided_at >= ?) AS accepted30, SUM(status IN ('accepted', 'declined') AND decided_at >= ?) AS decided30,
                    COUNT(DISTINCT CASE WHEN decided_at >= ? THEN decided_by END) AS reviewers7
             FROM \`${this.Table}\` WHERE guild_id = ?`,
            [midnight, now - 30 * DAY, now - 30 * DAY, now - 7 * DAY, guildId]
        );
        const decided = Number(row?.decided30 ?? 0);

        return {
            open: Number(row?.open ?? 0),
            oldestOpenAt: row?.oldest === null || row?.oldest === undefined ? null : Number(row.oldest),
            decidedToday: Number(row?.today ?? 0),
            acceptRate30d: decided > 0 ? Math.round((Number(row?.accepted30 ?? 0) / decided) * 100) : null,
            activeReviewers7d: Number(row?.reviewers7 ?? 0),
        };
    }

    /** Wie viele offene Bewerbungen es gibt - für die Zahl oben. */
    async Open(guildId: string): Promise<number> {
        const row = await this.db.One<{ total: number | string }>(
            `SELECT COUNT(*) AS total FROM \`${this.Table}\` WHERE guild_id = ? AND status = 'open'`,
            [guildId]
        );

        return Number(row?.total ?? 0);
    }

    /** Die letzte Bewerbung eines Users auf ein Formular - für die Pause nach einer Absage. */
    async Last(formId: number, userId: string): Promise<IApplySubmission | null> {
        const row = await this.db.One<IApplySubmissionRow>(
            `SELECT * FROM \`${this.Table}\` WHERE form_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1`,
            [formId, userId]
        );

        return row ? ToSubmission(row) : null;
    }

    /**
     * Entscheiden, aber nur, solange die Bewerbung offen ist (J-0071): ein einziges bedingtes Update.
     * false heißt, dass jemand anderes schneller war - dann darf nichts weiter passieren.
     */
    async Decide(id: number, patch: Pick<IApplySubmission, "status" | "note" | "decidedBy" | "decidedName">): Promise<boolean> {
        const result = await this.db.Write(
            `UPDATE \`${this.Table}\` SET status = ?, note = ?, decided_by = ?, decided_name = ?, decided_at = ? WHERE id = ? AND status = 'open'`,
            [patch.status, patch.note, patch.decidedBy, patch.decidedName, Date.now(), id]
        );

        this.db.Bump(this.Table);

        return result.affectedRows === 1;
    }

    async SetMessage(id: number, messageId: string | null): Promise<void> {
        await this.Update([id], { message_id: messageId });
    }

    async SetChannel(id: number, channelId: string | null): Promise<void> {
        await this.Update([id], { channel_id: channelId });
    }

    /** J-0069: Die Bewerbung zu einem eigenen Kanal (für den Live-Verlauf); null, wenn der Kanal zu keiner gehört. */
    async ByChannel(channelId: string): Promise<IApplySubmission | null> {
        const row = await this.db.One<IApplySubmissionRow>(`SELECT * FROM \`${this.Table}\` WHERE channel_id = ? LIMIT 1`, [channelId]);

        return row ? ToSubmission(row) : null;
    }

    /** Die Kanäle einzelner Bewerbungen eines Servers - ein Server-Backup lässt sie aus (Plan 32). */
    async ChannelsOf(guildId: string): Promise<string[]> {
        const rows = await this.db.Query<{ channel_id: string }>(`SELECT channel_id FROM \`${this.Table}\` WHERE guild_id = ? AND channel_id IS NOT NULL`, [guildId]);

        return rows.map((row) => row.channel_id);
    }

    /**
     * Steht die Bewerbung in der Datenbank? Direkt gefragt, nie aus dem Cache: Das Admin Dashboard löscht Zeilen
     * am Bot vorbei, ein Treffer von vor 60 Sekunden wäre dann falsch. Fehlt sie, wird der Cache der Tabelle
     * verworfen (Bump), damit auch Get/Find sie nicht mehr aus dem Gedächtnis liefern.
     */
    async Exists(id: number, guildId: string): Promise<boolean> {
        const row = await this.db.One<{ present: number }>(`SELECT 1 AS present FROM \`${this.Table}\` WHERE id = ? AND guild_id = ? LIMIT 1`, [id, guildId]);

        if (!row) this.db.Bump(this.Table);

        return Boolean(row);
    }

    /** Eine Bewerbung ganz weg - „Entfernen“ im Dashboard (Plan 30). */
    async Remove(id: number): Promise<void> {
        await this.db.Write(`DELETE FROM \`${this.Table}\` WHERE id = ?`, [id]);

        this.db.Bump(this.Table);
    }

    /** Die IDs aller Bewerbungen eines Formulars - für das Aufräumen der Anhänge. */
    async IdsOfForm(formId: number): Promise<number[]> {
        const rows = await this.db.Query<{ id: number }>(`SELECT id FROM \`${this.Table}\` WHERE form_id = ?`, [formId]);

        return rows.map((row) => Number(row.id));
    }

    async RemoveOfForm(formId: number): Promise<void> {
        await this.db.Write(`DELETE FROM \`${this.Table}\` WHERE form_id = ?`, [formId]);

        this.db.Bump(this.Table);
    }
}

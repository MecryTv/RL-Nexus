import { USERDATA_ALWAYS_KEPT, USERDATA_AREAS, USERDATA_DEFAULTS, type IDeletionResult, type IUserdataRule, type IUserdataSource, type UserdataArea } from "../../shared/userdata.ts";
import { audit } from "../audit.ts";
import { syncBetaRole } from "../beta/role.ts";
import { botDeleteApplyFiles, botForgetUser, type IApplyFolder } from "../bot.ts";
import type { IConfig } from "../config.ts";
import { query, withTransaction, type TransactionQuery } from "../db.ts";
import { forgetUser } from "../users.ts";
import { scrubBackups } from "./backups.ts";
import { claimDeletion, deletionOf } from "./deletions.ts";
import { forgetIndex, matchSql, matchValue, userdataRules } from "./find.ts";

/**
 * Löschung ausführen (W-0051, Teil 3b, Spec-Entscheidung 38): eigene Zeilen
 * weg, wo die Person für andere gehandelt hat nur ihre ID und ihr Name, IDs
 * in JSON und Listen ersetzt. Bereiche auf „behalten“ bleiben ganz.
 */

/** Tabelle (1146) oder Spalte (1054) fehlt: Modul nie gelaufen oder ältere Datenbank, dort gibt es nichts zu löschen. */
const MISSING = new Set([1146, 1054]);
const GONE = "Gelöschte Person";
/** Im Protokoll: Die Uhr führt aus, geplant hat jemand aus dem Team (steht in der Löschung). */
const CLOCK = { id: "0", name: "Löschung zur Frist" };

export function eraseSql(source: IUserdataSource, nullable: boolean): string {
    const { table, column } = source;

    switch (source.role) {
        case "person":
            return `DELETE FROM ${table} WHERE ${column} = ?`;
        case "team":
            // IGNORE: Kollidiert die '0' mit einem eindeutigen Schlüssel (dieselbe Zeile gibt es schon anonym), bleibt die Zeile
            // stehen und fällt danach mit eraseLeftovers weg. Sonst hielte eine Kollision jede Löschung an.
            return `UPDATE IGNORE ${table} SET ${column} = ${nullable ? "NULL" : "'0'"}${source.name ? `, ${source.name} = '${GONE}'` : ""} WHERE ${column} = ?`;
        case "json":
            return `UPDATE ${table} SET ${column} = REPLACE(${column}, ?, '"0"') WHERE ${column} LIKE ?`;
        case "list":
            return `UPDATE ${table} SET ${column} = TRIM(BOTH ',' FROM REPLACE(CONCAT(',', ${column}, ','), CONCAT(',', ?, ','), ',')) WHERE FIND_IN_SET(?, ${column}) > 0`;
    }
}

/** Nach dem Entfernen der ID aus Team-Spalten: was wegen eines Schlüssels nicht anonymisiert werden konnte, ist doppelt und fällt weg. */
export function eraseLeftovers(source: IUserdataSource): string | null {
    return source.role === "team" ? `DELETE FROM ${source.table} WHERE ${source.column} = ?` : null;
}

export function eraseValues(source: IUserdataSource, id: string): string[] {
    if (source.role === "json") return [`"${id}"`, `%"${id}"%`];
    if (source.role === "list") return [id, id];

    return [id];
}

/** Ein Schritt im Löschen: fehlt Tabelle oder Spalte, zählt er 0. */
async function tolerant<T>(run: TransactionQuery, sql: string, values: readonly unknown[], fallback: T): Promise<T> {
    try {
        return await run<T>(sql, values);
    } catch (error) {
        if (MISSING.has((error as { errno?: number }).errno ?? 0)) return fallback;

        throw error;
    }
}

let nullable: Map<string, boolean> | null = null;

/** Welche Spalten NULL erlauben. Ändert sich nur mit einer Migration, deshalb einmal je Prozess. */
async function nullableColumns(): Promise<Map<string, boolean>> {
    nullable ??= new Map(
        (await query<{ t: string; c: string; n: string }[]>("SELECT TABLE_NAME AS t, COLUMN_NAME AS c, IS_NULLABLE AS n FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()")).map((row) => [
            `${row.t}.${row.c}`,
            row.n === "YES",
        ])
    );

    return nullable;
}

/** Alle Bereiche der Liste, in der Transaktion des Aufrufers. Regeln und Spalten kommen vorher, damit die Transaktion keine zweite Verbindung braucht. */
export async function erasePerson(id: string, run: TransactionQuery, rules: readonly IUserdataRule[], columns: ReadonlyMap<string, boolean>): Promise<IDeletionResult> {
    const deleted: Partial<Record<UserdataArea, number>> = {};
    const anonymized: Partial<Record<UserdataArea, number>> = {};
    const kept: IDeletionResult["kept"][number][] = [];
    const guilds = new Set<string>();

    for (const area of USERDATA_AREAS) {
        const saved = rules.find((entry) => entry.area === area.id);
        // W-0119: Was immer bleibt, bleibt auch, wenn die übergebenen Regeln „löschen“ sagen. Sonst verschwände das Protokoll des Teams.
        const rule = saved?.keep || !USERDATA_ALWAYS_KEPT.includes(area.id) ? saved : { note: "", basis: null, law: null, years: null, ...USERDATA_DEFAULTS[area.id], keep: true };

        if (rule?.keep) {
            let rows = 0;

            for (const source of area.sources) {
                const [counted] = await tolerant<{ n: number }[]>(run, `SELECT COUNT(*) AS n FROM ${source.table} WHERE ${matchSql(source)}`, [matchValue(source, id)], []);
                rows += Number(counted?.n ?? 0);
            }

            if (rows > 0) kept.push({ area: area.id, label: area.label, rows, note: rule.note ?? "", basis: rule.basis, law: rule.law, years: rule.years });
            continue;
        }

        for (const source of area.sources) {
            if (source.role === "person" && source.guild) {
                const found = await tolerant<{ g: string }[]>(run, `SELECT DISTINCT ${source.guild} AS g FROM ${source.table} WHERE ${matchSql(source)}`, [matchValue(source, id)], []);
                for (const row of found) guilds.add(row.g);
            }

            const changed = await tolerant<{ affectedRows: number }>(run, eraseSql(source, columns.get(`${source.table}.${source.column}`) ?? false), eraseValues(source, id), { affectedRows: 0 });
            const leftovers = eraseLeftovers(source);
            const doubled = leftovers ? await tolerant<{ affectedRows: number }>(run, leftovers, [id], { affectedRows: 0 }) : { affectedRows: 0 };
            const rows = Number(changed.affectedRows ?? 0) + Number(doubled.affectedRows ?? 0);
            if (rows === 0) continue;

            const bucket = source.role === "person" ? deleted : anonymized;
            bucket[area.id] = (bucket[area.id] ?? 0) + rows;
        }
    }

    return { deleted, anonymized, kept, servers: guilds.size };
}

/**
 * J-0067: Die Anhang-Ordner der Bewerbungen einer Person (Server und Nummer), vor dem Löschen der Zeilen gelesen -
 * danach wüsste niemand mehr, welche Ordner ihr gehören. Auch Bewerbungen ohne gespeichertes Transcript zählen
 * (die Anhänge liegen schon, wenn nur das Speichern scheiterte). Fehlt eine Tabelle, ist die Liste leer.
 */
export async function applyFolders(id: string, run: TransactionQuery): Promise<IApplyFolder[]> {
    const rows = [
        ...(await tolerant<{ g: string; s: number | string }[]>(run, "SELECT guild_id AS g, id AS s FROM apply_submissions WHERE user_id = ?", [id], [])),
        ...(await tolerant<{ g: string; s: number | string }[]>(run, "SELECT guild_id AS g, submission_id AS s FROM apply_transcripts WHERE opener_id = ?", [id], [])),
    ];
    const seen = new Set<string>();

    return rows.flatMap((row) => {
        const key = `${row.g}/${row.s}`;
        if (seen.has(key)) return [];

        seen.add(key);

        return [{ guildId: String(row.g), submissionId: Number(row.s) }];
    });
}

/** Der Bereich Bewerbungen wird gelöscht, nicht behalten - nur dann gehen auch die Anhänge. */
export function dropsApplyFiles(rules: readonly IUserdataRule[]): boolean {
    return !rules.find((entry) => entry.area === "bewerbungen")?.keep;
}

const total = (counts: Partial<Record<UserdataArea, number>>): number => Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0);

/** Der Satz fürs Protokoll. */
function summary(result: IDeletionResult): string {
    const kept = result.kept.length > 0 ? ` · bleibt: ${result.kept.map((entry) => entry.label).join(", ")}` : "";

    return `${total(result.deleted)} gelöscht, ${total(result.anonymized)} aus Zeilen anderer entfernt, ${result.servers} Server${kept}`;
}

/**
 * Eine fällige Löschung ausführen. Wer sie zuerst übernimmt, löscht; jeder
 * weitere bekommt null. Danach vergisst der Bot die Person; ist er nicht
 * erreichbar, holt die Uhr das nach (`retryForget`).
 */
export async function executeDeletion(config: IConfig, id: number): Promise<IDeletionResult | null> {
    const record = await deletionOf(id);
    if (!record || record.state !== "geplant") return null;

    const [rules, columns] = await Promise.all([userdataRules(), nullableColumns()]);
    // W-0119: Der Bot vergisst die Person schon vor der Transaktion, sonst schreibt sein Speichern alle 60 Sekunden gepufferte
    // Aktivität in die Lücke (dazu merkt sich der Bot die ID eine Weile, Bot-Teil von W-0119). Nach dem Commit noch einmal, nur das zählt.
    await botForgetUser(config, record.userId, record.plannedBy);
    const result = await withTransaction(async (run) => {
        if (!(await claimDeletion(id, run))) return null;

        // J-0067: Die Liste der Anhang-Ordner steht vor dem Löschen der Zeilen fest und bleibt im Datensatz, bis der Bot sie gelöscht hat.
        const folders = dropsApplyFiles(rules) ? await applyFolders(record.userId, run) : [];
        const done = await erasePerson(record.userId, run, rules, columns);

        if (folders.length > 0) await tolerant(run, "UPDATE userdata_deletions SET apply_files = ? WHERE id = ?", [JSON.stringify(folders), id], null);
        // Der Name geht mit; die ID bleibt als Nachweis für den Beleg.
        await run("UPDATE userdata_deletions SET result = ? WHERE id = ?", [JSON.stringify(done), id]);
        // Auch frühere, abgebrochene Löschungen und ersetzte („Neu planen“) behalten sonst den Namen.
        await run("UPDATE userdata_deletions SET user_name = NULL WHERE user_id = ?", [record.userId]);

        return done;
    });

    if (!result) return null;

    forgetIndex();
    forgetUser(record.userId);

    const forgot = await botForgetUser(config, record.userId, record.plannedBy);
    if (!forgot) await query("UPDATE userdata_deletions SET forget_pending = 1 WHERE id = ?", [id]);

    // J-0067: Die Anhänge der Bewerbungen beim Bot; ist er nicht erreichbar, bleibt die Liste im Datensatz und die Uhr holt es nach.
    const filesGone = await dropApplyFiles(config, id, record.plannedBy);

    // Auch aus den Backups einzelner Server; ist die Backup-Datenbank nicht bereit, holt die Uhr das nach.
    const scrubbed = await scrubBackups(config, id, record.userId).catch((error: unknown) => {
        console.error(`🗑️  Backups für Löschung ${id} nicht bereinigt: ${error instanceof Error ? error.message : String(error)}`);

        return null;
    });
    if (scrubbed === null) await query("UPDATE userdata_deletions SET backup_pending = 1 WHERE id = ?", [id]);

    // W-0161: Mit dem Beta-Zugang geht die Rolle @Beta Tester. Nach allem anderen: Discord darf das Vergessen nicht aufhalten.
    const betaRole = result.deleted.beta ? await syncBetaRole(config, record.userId, { mayRemove: true, actor: CLOCK }) : null;

    const notes = [filesGone ? null : "Anhänge der Bewerbungen folgen", betaRole?.state === "removing" ? "Rolle @Beta Tester noch dran, wird weiter versucht" : null, forgot ? null : "Bot nicht erreichbar, vergisst später", scrubbed === null ? "Backups folgen" : scrubbed > 0 ? `${scrubbed} Zeilen aus Backups genommen` : null].filter(Boolean);
    await audit(CLOCK, "userdata.delete", record.userId, `${summary(result)}${notes.map((note) => ` · ${note}`).join("")}`);

    return result;
}

/**
 * Die gemerkte Liste aus der Spalte apply_files. broken: Der Text ist kein JSON oder keine Liste, dann ist nichts zu retten.
 * Einzelne Einträge, die der Bot mit 400 ablehnen würde (und mit ihnen das ganze Stück), werden fallengelassen.
 */
export function readApplyFolders(raw: string): { folders: IApplyFolder[]; broken: boolean; dropped: number } {
    let parsed: unknown;

    try {
        parsed = JSON.parse(raw);
    } catch {
        return { folders: [], broken: true, dropped: 0 };
    }

    if (!Array.isArray(parsed)) return { folders: [], broken: true, dropped: 0 };

    const folders = (parsed as Partial<IApplyFolder>[]).filter((entry): entry is IApplyFolder => typeof entry?.guildId === "string" && /^\d{17,20}$/.test(entry.guildId) && Number.isSafeInteger(entry.submissionId) && (entry.submissionId as number) >= 1);

    return { folders, broken: false, dropped: parsed.length - folders.length };
}

/**
 * Die gemerkte Liste der Anhang-Ordner einer Löschung beim Bot abarbeiten. true: nichts offen (mehr).
 * Die Spalte wird nur bei vollständigem Erfolg geleert; was der Bot übersprungen oder nicht geschafft hat, bleibt für die nächste Runde stehen.
 * Unlesbares JSON leert die Spalte (es hinge sonst für immer) und kommt ins Protokoll.
 */
export async function dropApplyFiles(config: IConfig, id: number, byId: string): Promise<boolean> {
    const [row] = await query<{ apply_files: string | null }[]>("SELECT apply_files FROM userdata_deletions WHERE id = ?", [id]).catch(() => [] as { apply_files: string | null }[]);
    if (!row?.apply_files) return true;

    const { folders, broken, dropped } = readApplyFolders(row.apply_files);

    if (broken) {
        console.warn(`🗑️  Löschung ${id}: Liste der Anhang-Ordner unlesbar, Spalte geleert.`);
        await query("UPDATE userdata_deletions SET apply_files = NULL WHERE id = ?", [id]);

        return true;
    }

    if (dropped > 0) console.warn(`🗑️  Löschung ${id}: ${dropped} ungültige Einträge in der Liste der Anhang-Ordner verworfen.`);

    const left = await botDeleteApplyFiles(config, byId, folders);

    if (left.length === 0) {
        await query("UPDATE userdata_deletions SET apply_files = NULL WHERE id = ?", [id]);

        return true;
    }

    // Nur den Rest behalten, damit die nächste Runde nicht alles noch einmal schickt.
    if (left.length < folders.length || dropped > 0) await query("UPDATE userdata_deletions SET apply_files = ? WHERE id = ?", [JSON.stringify(left), id]);

    return false;
}

/** Was der Bot an Anhängen beim Löschen nicht mitbekam, noch einmal schicken. */
export async function retryApplyFiles(config: IConfig): Promise<void> {
    const open = await query<{ id: number; planned_by: string }[]>("SELECT id, planned_by FROM userdata_deletions WHERE apply_files IS NOT NULL LIMIT 20").catch(() => [] as { id: number; planned_by: string }[]);

    for (const row of open) {
        // Eine fehlerhafte Zeile hält die anderen nicht auf (J-0067): weiter mit der nächsten, sie kommt in der nächsten Runde wieder dran.
        try {
            await dropApplyFiles(config, row.id, row.planned_by);
        } catch (error) {
            console.warn(`🗑️  Löschung ${row.id}: Anhang-Ordner nicht abgearbeitet: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

/** Was beim Löschen nicht aus den Server-Backups kam, noch einmal versuchen. */
export async function retryBackups(config: IConfig): Promise<void> {
    const open = await query<{ id: number; user_id: string }[]>("SELECT id, user_id FROM userdata_deletions WHERE backup_pending = 1 LIMIT 5");

    for (const row of open) {
        if ((await scrubBackups(config, row.id, row.user_id)) !== null) await query("UPDATE userdata_deletions SET backup_pending = 0 WHERE id = ?", [row.id]);
    }
}

/** Was der Bot beim Löschen nicht mitbekam, noch einmal schicken. */
export async function retryForget(config: IConfig): Promise<void> {
    const open = await query<{ id: number; user_id: string; planned_by: string }[]>("SELECT id, user_id, planned_by FROM userdata_deletions WHERE forget_pending = 1 LIMIT 20");

    for (const row of open) {
        // Antwortet der Bot nicht, bei der nächsten Runde weiter, statt sie für jede Zeile bis zum Timeout aufzuhalten (Review W-0051, Punkt 16).
        if (!(await botForgetUser(config, row.user_id, row.planned_by))) break;

        await query("UPDATE userdata_deletions SET forget_pending = 0 WHERE id = ?", [row.id]);
    }
}

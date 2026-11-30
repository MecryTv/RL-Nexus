import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { createConnection, createPool, type Pool } from "mariadb";
import type { IDatabaseConfig } from "./config.ts";
import { PublicError } from "./errors.ts";

/**
 * Die eigene Datenbank rlnexus_twitch, auf derselben MariaDB wie der Discord
 * Bot. Nach Admin Dashboard/server/db.ts, mit einem Unterschied: Ohne
 * Datenbank startet der Server nicht.
 */

export class DatabaseUnavailable extends PublicError {
    constructor() {
        super(503, "Die Datenbank ist gerade nicht erreichbar.");
    }
}

const MIGRATIONS = path.join(import.meta.dirname, "migrations");
const POOL_LIMIT = 5;

let pool: Pool | null = null;

export function databaseReady(): boolean {
    return pool !== null;
}

export async function connectDatabase(config: IDatabaseConfig): Promise<void> {
    await migrate(config);

    pool = createPool({
        host: config.host,
        port: config.port,
        database: config.name,
        user: config.user,
        password: config.password,
        connectionLimit: POOL_LIMIT,
        // BIGINT und COUNT() als Zahl statt BigInt: JSON kennt kein BigInt.
        bigIntAsNumber: true,
        insertIdAsNumber: true,
        timezone: "auto",
        // Sonst stünden Overlay-Tokens und Namen aus dem Chat in Fehlermeldungen und damit im Log.
        logParam: false,
    });
}

/** Migrationen über eine eigene Verbindung mit multipleStatements. Der Pool bleibt ohne die Option. */
async function migrate(config: IDatabaseConfig): Promise<void> {
    const connection = await createConnection({ host: config.host, port: config.port, database: config.name, user: config.user, password: config.password, multipleStatements: true });

    try {
        await connection.query(
            `CREATE TABLE IF NOT EXISTS migrations (
                name       VARCHAR(128) NOT NULL,
                applied_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (name)
            ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci`
        );

        const rows = (await connection.query("SELECT name FROM migrations")) as { name: string }[];
        const done = new Set(rows.map((row) => row.name));
        const files = (await readdir(MIGRATIONS)).filter((file) => file.endsWith(".sql")).sort();

        for (const file of files) {
            if (done.has(file)) continue;

            await connection.query(await readFile(path.join(MIGRATIONS, file), "utf8"));
            await connection.query("INSERT INTO migrations (name) VALUES (?)", [file]);

            console.log(`🗄️  Migration ausgeführt: ${file}`);
        }
    } finally {
        await connection.end();
    }
}

export async function query<T>(sql: string, values: readonly unknown[] = []): Promise<T> {
    if (!pool) throw new DatabaseUnavailable();

    return (await pool.query(sql, values)) as T;
}

/** Eine Abfrage innerhalb einer Transaktion. */
export type TransactionQuery = <R>(sql: string, values?: readonly unknown[]) => Promise<R>;

/** Alles in run gilt zusammen oder gar nicht: bei einem Fehler zurückgerollt und weitergeworfen. */
export async function withTransaction<T>(run: (query: TransactionQuery) => Promise<T>): Promise<T> {
    if (!pool) throw new DatabaseUnavailable();

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();
        const result = await run(async <R>(sql: string, values: readonly unknown[] = []) => (await connection.query(sql, values)) as R);
        await connection.commit();

        return result;
    } catch (error) {
        await connection.rollback().catch(() => undefined);
        throw error;
    } finally {
        await connection.release();
    }
}

export async function closeDatabase(): Promise<void> {
    await pool?.end();
    pool = null;
}

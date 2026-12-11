import { EMPTY_CARD, dropImage, parseCard, type ICardDoc } from "../../shared/studio.ts";
import { query, withTransaction } from "../db.ts";
import type { ImageType } from "../image.ts";
import { LIMITS } from "../limits.ts";

/** Eigene Karten und ihre Bilder in der Datenbank. Jede Änderung nennt den Besitzer. */

export interface ICardRow {
    readonly id: number;
    readonly name: string;
    readonly doc: ICardDoc;
    readonly rev: number;
    readonly updatedAt: number;
}

export interface IImageRow {
    readonly key: string;
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly size: number;
}

export interface IImageData {
    readonly key: string;
    readonly name: string;
    readonly type: ImageType;
    readonly width: number;
    readonly height: number;
    readonly bytes: Buffer;
}

export interface ICardStore {
    list(userId: string): Promise<readonly ICardRow[]>;
    create(userId: string, name: string, doc: ICardDoc, now: number): Promise<ICardRow | "full">;
    /** stale: Die Karte hat inzwischen eine andere Nummer. */
    update(userId: string, id: number, rev: number, change: { readonly name?: string; readonly doc?: ICardDoc }, now: number): Promise<ICardRow | "missing" | "stale">;
    remove(userId: string, id: number): Promise<boolean>;

    images(userId: string): Promise<readonly IImageRow[]>;
    addImage(userId: string, image: IImageData, now: number): Promise<"ok" | "full">;
    /** Für OBS, ohne Sitzung. Der Schlüssel ist nicht zu erraten. */
    image(key: string): Promise<{ readonly type: ImageType; readonly bytes: Buffer } | null>;
    /** Nimmt das Bild auch aus den eigenen Karten. Deren Stand bleibt: Beim nächsten Speichern fiele es ohnehin heraus. */
    removeImage(userId: string, key: string): Promise<boolean>;
}

interface IDb {
    id: number;
    name: string;
    doc: string;
    rev: number;
    updated_at: number;
}

const COLUMNS = "id, name, doc, rev, updated_at";

/** Geprüft wird beim Speichern. Hier nur, damit ein unlesbares Dokument keine Seite umwirft. */
function readDoc(text: string): ICardDoc {
    try {
        return parseCard(JSON.parse(text)) ?? EMPTY_CARD;
    } catch {
        return EMPTY_CARD;
    }
}

const toRow = (row: IDb): ICardRow => ({ id: row.id, name: row.name, doc: readDoc(row.doc), rev: row.rev, updatedAt: row.updated_at });

async function one(userId: string, id: number): Promise<ICardRow | null> {
    const [row] = await query<IDb[]>(`SELECT ${COLUMNS} FROM cards WHERE id = ? AND user_id = ?`, [id, userId]);

    return row ? toRow(row) : null;
}

/** Fügt nur ein, solange Platz ist. Der Streamer ist gesperrt, damit zwei Anfragen nicht beide den letzten Platz nehmen. */
async function insertIfRoom(userId: string, table: "cards" | "card_images", max: number, sql: string, values: readonly unknown[]): Promise<number | "full"> {
    return withTransaction(async (run) => {
        await run("SELECT 1 FROM streamers WHERE user_id = ? FOR UPDATE", [userId]);
        const [{ count }] = await run<{ count: number }[]>(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, [userId]);
        if (count >= max) return "full";

        return (await run<{ insertId: number }>(sql, values)).insertId;
    });
}

export const databaseCards: ICardStore = {
    async list(userId) {
        return (await query<IDb[]>(`SELECT ${COLUMNS} FROM cards WHERE user_id = ? ORDER BY id`, [userId])).map(toRow);
    },

    async create(userId, name, doc, now) {
        const id = await insertIfRoom(userId, "cards", LIMITS.cards, "INSERT INTO cards (user_id, name, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", [userId, name, JSON.stringify(doc), now, now]);

        return id === "full" ? "full" : ((await one(userId, id)) ?? "full");
    },

    async update(userId, id, rev, change, now) {
        const { affectedRows } = await query<{ affectedRows: number }>("UPDATE cards SET name = COALESCE(?, name), doc = COALESCE(?, doc), rev = rev + 1, updated_at = ? WHERE id = ? AND user_id = ? AND rev = ?", [
            change.name ?? null,
            change.doc ? JSON.stringify(change.doc) : null,
            now,
            id,
            userId,
            rev,
        ]);
        const row = await one(userId, id);

        return row === null ? "missing" : affectedRows === 0 ? "stale" : row;
    },

    async remove(userId, id) {
        return (await query<{ affectedRows: number }>("DELETE FROM cards WHERE id = ? AND user_id = ?", [id, userId])).affectedRows > 0;
    },

    async images(userId) {
        return query<IImageRow[]>("SELECT image_key AS `key`, name, width, height, OCTET_LENGTH(bytes) AS size FROM card_images WHERE user_id = ? ORDER BY created_at, image_key", [userId]);
    },

    async addImage(userId, { key, name, type, width, height, bytes }, now) {
        const sql = "INSERT INTO card_images (image_key, user_id, name, type, width, height, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)";

        return (await insertIfRoom(userId, "card_images", LIMITS.images, sql, [key, userId, name, type, width, height, bytes, now])) === "full" ? "full" : "ok";
    },

    async image(key) {
        const [row] = await query<{ type: ImageType; bytes: Buffer }[]>("SELECT type, bytes FROM card_images WHERE image_key = ?", [key]);

        return row ?? null;
    },

    async removeImage(userId, key) {
        return withTransaction(async (run) => {
            const { affectedRows } = await run<{ affectedRows: number }>("DELETE FROM card_images WHERE image_key = ? AND user_id = ?", [key, userId]);
            if (affectedRows === 0) return false;

            // Der Schlüssel ist Hex, im LIKE also ohne Platzhalter.
            for (const row of await run<{ id: number; doc: string }[]>("SELECT id, doc FROM cards WHERE user_id = ? AND doc LIKE ? FOR UPDATE", [userId, `%${key}%`])) {
                await run("UPDATE cards SET doc = ? WHERE id = ?", [JSON.stringify(dropImage(readDoc(row.doc), key)), row.id]);
            }

            return true;
        });
    },
};

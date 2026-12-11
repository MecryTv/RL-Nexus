import type { IOverlayChange, PlaylistChoice } from "../../shared/api.ts";
import { CARDS, type CardId } from "../../shared/cards.ts";
import { query, withTransaction } from "../db.ts";
import { LIMITS } from "../limits.ts";

/** Die Overlays in der Datenbank. Jede Änderung nennt den Besitzer, ein fremdes Overlay gibt es also nicht. */

export interface IOverlayRow {
    readonly id: number;
    readonly userId: string;
    readonly token: string;
    readonly name: string;
    readonly card: CardId;
    /** Eine eigene Karte, sie geht vor. */
    readonly cardId: number | null;
    readonly playlist: PlaylistChoice;
    readonly fxUp: boolean;
    readonly fxDown: boolean;
    readonly onlyRl: boolean;
    readonly visible: boolean;
}

export interface IOverlayStore {
    list(userId: string): Promise<readonly IOverlayRow[]>;
    byToken(token: string): Promise<IOverlayRow | null>;
    create(userId: string, card: CardId, token: string, now: number): Promise<IOverlayRow | "full">;
    /** null: gibt es bei diesem Streamer nicht. */
    update(userId: string, id: number, change: IOverlayChange, now: number): Promise<IOverlayRow | null>;
    renew(userId: string, id: number, token: string, now: number): Promise<IOverlayRow | null>;
    remove(userId: string, id: number): Promise<boolean>;
}

interface IDb {
    id: number;
    user_id: string;
    token: string;
    name: string;
    card: CardId;
    card_id: number | null;
    playlist: PlaylistChoice;
    fx_up: number;
    fx_down: number;
    only_rl: number;
    visible: number;
}

const COLUMNS = "id, user_id, token, name, card, card_id, playlist, fx_up, fx_down, only_rl, visible";

/** Welche Spalte zu welchem Feld gehört. Nur diese lassen sich ändern. */
const FIELDS: Readonly<Record<keyof IOverlayChange, string>> = { name: "name", card: "card", cardId: "card_id", playlist: "playlist", fxUp: "fx_up", fxDown: "fx_down", onlyRl: "only_rl", visible: "visible" };

const toRow = (row: IDb): IOverlayRow => ({
    id: row.id,
    userId: row.user_id,
    token: row.token,
    name: row.name,
    card: row.card,
    cardId: row.card_id,
    playlist: row.playlist,
    fxUp: row.fx_up === 1,
    fxDown: row.fx_down === 1,
    onlyRl: row.only_rl === 1,
    visible: row.visible === 1,
});

async function one(userId: string, id: number): Promise<IOverlayRow | null> {
    const [row] = await query<IDb[]>(`SELECT ${COLUMNS} FROM overlays WHERE id = ? AND user_id = ?`, [id, userId]);

    return row ? toRow(row) : null;
}

export const databaseOverlays: IOverlayStore = {
    async list(userId) {
        return (await query<IDb[]>(`SELECT ${COLUMNS} FROM overlays WHERE user_id = ? ORDER BY id`, [userId])).map(toRow);
    },

    async byToken(token) {
        const [row] = await query<IDb[]>(`SELECT ${COLUMNS} FROM overlays WHERE token = ?`, [token]);

        return row ? toRow(row) : null;
    },

    async create(userId, card, token, now) {
        const id = await withTransaction(async (run) => {
            // Der Streamer ist gesperrt, damit zwei Anfragen zugleich nicht beide den letzten Platz nehmen.
            await run("SELECT 1 FROM streamers WHERE user_id = ? FOR UPDATE", [userId]);
            const [{ count }] = await run<{ count: number }[]>("SELECT COUNT(*) AS count FROM overlays WHERE user_id = ?", [userId]);
            if (count >= LIMITS.overlays) return null;

            const { insertId } = await run<{ insertId: number }>("INSERT INTO overlays (user_id, token, name, card, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", [userId, token, CARDS[card].name, card, now, now]);

            return insertId;
        });

        return id === null ? "full" : ((await one(userId, id)) ?? "full");
    },

    async update(userId, id, change, now) {
        const fields = (Object.keys(FIELDS) as (keyof IOverlayChange)[]).filter((key) => change[key] !== undefined);

        if (fields.length > 0) {
            const values = fields.map((key) => (typeof change[key] === "boolean" ? Number(change[key]) : change[key]));

            await query(`UPDATE overlays SET ${fields.map((key) => `${FIELDS[key]} = ?`).join(", ")}, updated_at = ? WHERE id = ? AND user_id = ?`, [...values, now, id, userId]);
        }

        return one(userId, id);
    },

    async renew(userId, id, token, now) {
        await query("UPDATE overlays SET token = ?, updated_at = ? WHERE id = ? AND user_id = ?", [token, now, id, userId]);

        return one(userId, id);
    },

    async remove(userId, id) {
        const { affectedRows } = await query<{ affectedRows: number }>("DELETE FROM overlays WHERE id = ? AND user_id = ?", [id, userId]);

        return affectedRows > 0;
    },
};

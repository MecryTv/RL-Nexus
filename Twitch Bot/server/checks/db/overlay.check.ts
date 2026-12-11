import assert from "node:assert/strict";
import { databaseStreamers } from "../../auth/store.ts";
import { query } from "../../db.ts";
import { LIMITS } from "../../limits.ts";
import { databaseOverlays, type IOverlayRow } from "../../overlay/store.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const token = (letter: string): string => letter.repeat(43);

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

async function create(letter: string, userId = TEST_ID): Promise<IOverlayRow> {
    const row = await databaseOverlays.create(userId, "band", token(letter), 1000);
    if (row === "full") throw new Error("voll");

    return row;
}

export async function checkOverlayDb(): Promise<void> {
    section("Overlays in der Datenbank");
    await clean();
    for (const [index, id] of [TEST_ID, OTHER].entries()) await databaseStreamers.saveLogin({ id, login: "checkdb", name: "CheckDb", avatar: null }, { id: `2000000000000000000${index + 1}`, name: "Mecry", refresh: "x", role: null }, 1000, 1_000_000);

    await check("Anlegen, finden, auflisten", async () => {
        const row = await create("a");

        assert.deepEqual(row, { id: row.id, userId: TEST_ID, token: token("a"), name: "Band", card: "band", cardId: null, playlist: "auto", fxUp: true, fxDown: true, onlyRl: true, visible: true });
        assert.deepEqual(await databaseOverlays.byToken(token("a")), row);
        assert.deepEqual(await databaseOverlays.list(TEST_ID), [row]);
        assert.equal(await databaseOverlays.byToken(token("A")), null, "Groß und klein ist nicht dasselbe");
    });

    await check("Ändern nur beim Besitzer, nur die genannten Werte", async () => {
        const [row] = await databaseOverlays.list(TEST_ID);

        assert.equal(await databaseOverlays.update(OTHER, row.id, { visible: false }, 2000), null);
        const changed = await databaseOverlays.update(TEST_ID, row.id, { name: "Im Spiel", card: "ring", playlist: "3v3", fxUp: false, visible: false }, 2000);
        assert.deepEqual(changed, { ...row, name: "Im Spiel", card: "ring", playlist: "3v3", fxUp: false, visible: false });
        assert.deepEqual(await databaseOverlays.update(TEST_ID, row.id, {}, 2000), changed);
    });

    await check("Neuer Token, der alte gilt nicht mehr", async () => {
        const [row] = await databaseOverlays.list(TEST_ID);

        assert.equal(await databaseOverlays.renew(OTHER, row.id, token("z"), 3000), null);
        assert.equal((await databaseOverlays.renew(TEST_ID, row.id, token("b"), 3000))?.token, token("b"));
        assert.equal(await databaseOverlays.byToken(token("a")), null);
    });

    await check("Grenze je Streamer, auch bei gleichzeitigen Anfragen", async () => {
        const results = await Promise.all(["c", "d", "e", "f", "g", "h", "i"].map((letter) => databaseOverlays.create(TEST_ID, "band", token(letter), 1000)));

        assert.equal(results.filter((one) => one !== "full").length, LIMITS.overlays - 1);
        assert.equal((await databaseOverlays.list(TEST_ID)).length, LIMITS.overlays);
        await create("j", OTHER);
    });

    await check("Löschen nur beim Besitzer, mit dem Streamer geht alles", async () => {
        const [row] = await databaseOverlays.list(TEST_ID);

        assert.equal(await databaseOverlays.remove(OTHER, row.id), false);
        assert.equal(await databaseOverlays.remove(TEST_ID, row.id), true);
        assert.equal(await databaseOverlays.remove(TEST_ID, row.id), false);
        await databaseStreamers.remove(TEST_ID);
        assert.deepEqual(await databaseOverlays.list(TEST_ID), []);
        assert.equal((await databaseOverlays.list(OTHER)).length, 1);
    });

    await clean();
}

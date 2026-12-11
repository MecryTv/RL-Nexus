import assert from "node:assert/strict";
import { EMPTY_CARD, createElement, fromTemplate, type ICardDoc } from "../../../shared/studio.ts";
import { databaseStreamers } from "../../auth/store.ts";
import { query } from "../../db.ts";
import { LIMITS } from "../../limits.ts";
import { databaseCards, type ICardRow } from "../../overlay/cards.ts";
import { databaseOverlays } from "../../overlay/store.ts";
import { PNG } from "../fakes.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const key = (letter: string): string => letter.repeat(32);
const image = (letter: string) => ({ key: key(letter), name: "bild.png", type: "image/png" as const, width: 2, height: 3, bytes: PNG });

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

async function create(doc: ICardDoc = EMPTY_CARD, userId = TEST_ID): Promise<ICardRow> {
    const row = await databaseCards.create(userId, "Karte", doc, 1000);
    if (row === "full") throw new Error("voll");

    return row;
}

export async function checkStudioDb(): Promise<void> {
    section("Eigene Karten in der Datenbank");
    await clean();
    for (const [index, id] of [TEST_ID, OTHER].entries()) await databaseStreamers.saveLogin({ id, login: "checkdb", name: "CheckDb", avatar: null }, { id: `2000000000000000000${index + 1}`, name: "Mecry", refresh: "x", role: null }, 1000, 1_000_000);

    await check("Anlegen und auflisten, Umlaute und Emojis bleiben", async () => {
        const doc = { ...EMPTY_CARD, elements: [createElement("text", "a", { text: "Grüße 🚀 'x' \\ \"y\"" })] };
        const row = await create(doc);

        assert.deepEqual(row, { id: row.id, name: "Karte", doc, rev: 1, updatedAt: 1000 });
        assert.deepEqual(await databaseCards.list(TEST_ID), [row]);
        assert.deepEqual(await databaseCards.list(OTHER), []);
    });

    await check("Die größte Vorlage passt hinein", async () => {
        const [row] = await databaseCards.list(TEST_ID);
        const saved = await databaseCards.update(TEST_ID, row.id, 1, { doc: fromTemplate("bar", "x".repeat(120)) }, 2000);

        assert.ok(typeof saved === "object" && saved.doc.elements.length > 5 && saved.rev === 2 && saved.name === "Karte" && saved.updatedAt === 2000);
    });

    await check("Nur beim Besitzer und nur mit der richtigen Nummer", async () => {
        const [row] = await databaseCards.list(TEST_ID);

        assert.equal(await databaseCards.update(OTHER, row.id, row.rev, { name: "x" }, 3000), "missing");
        assert.equal(await databaseCards.update(TEST_ID, row.id, row.rev - 1, { name: "x" }, 3000), "stale");
        const twice = await Promise.all([databaseCards.update(TEST_ID, row.id, row.rev, { name: "eins" }, 3000), databaseCards.update(TEST_ID, row.id, row.rev, { name: "zwei" }, 3000)]);
        assert.equal(twice.filter((one) => one === "stale").length, 1, "nur einer gewinnt");
        assert.equal(await databaseCards.remove(OTHER, row.id), false);
    });

    await check("Grenze je Streamer, auch bei gleichzeitigen Anfragen", async () => {
        const results = await Promise.all(Array.from({ length: LIMITS.cards + 2 }, () => databaseCards.create(TEST_ID, "x", EMPTY_CARD, 1000)));

        assert.equal(results.filter((one) => one !== "full").length, LIMITS.cards - 1);
        await create(EMPTY_CARD, OTHER);
    });

    await check("Ein unlesbares Dokument wirft keine Seite um", async () => {
        const [row] = await databaseCards.list(TEST_ID);
        for (const text of ["{", "null", '{"version":9}']) {
            await query("UPDATE cards SET doc = ? WHERE id = ?", [text, row.id]);
            assert.deepEqual((await databaseCards.list(TEST_ID))[0].doc, EMPTY_CARD, text);
        }
    });

    await check("Karte löschen: Das Overlay nimmt wieder die fertige", async () => {
        const [row] = await databaseCards.list(TEST_ID);
        const overlay = await databaseOverlays.create(TEST_ID, "ring", "k".repeat(43), 1000);
        if (overlay === "full") throw new Error("voll");
        assert.equal((await databaseOverlays.update(TEST_ID, overlay.id, { cardId: row.id }, 1000))?.cardId, row.id);

        assert.equal(await databaseCards.remove(TEST_ID, row.id), true);
        const [after] = await databaseOverlays.list(TEST_ID);
        assert.deepEqual([after.card, after.cardId], ["ring", null]);
    });

    section("Eigene Bilder in der Datenbank");

    await check("Speichern und laden, Byte für Byte", async () => {
        const big = { ...image("a"), bytes: Buffer.concat([PNG, Buffer.alloc(LIMITS.imageBytes - PNG.length, 0xa7)]) };
        assert.equal(await databaseCards.addImage(TEST_ID, big, 1000), "ok");

        assert.deepEqual(await databaseCards.images(TEST_ID), [{ key: key("a"), name: "bild.png", width: 2, height: 3, size: LIMITS.imageBytes }]);
        const file = await databaseCards.image(key("a"));
        assert.equal(file?.type, "image/png");
        assert.ok(file?.bytes.equals(big.bytes));
        assert.equal(await databaseCards.image(key("b")), null);
    });

    await check("Grenze je Streamer, löschen nur das eigene", async () => {
        const results = await Promise.all("bcdef0123456".split("").map((letter) => databaseCards.addImage(TEST_ID, image(letter), 1000)));

        assert.equal(results.filter((one) => one === "ok").length, LIMITS.images - 1);
        assert.equal(await databaseCards.removeImage(OTHER, key("a")), false);
        assert.equal(await databaseCards.removeImage(TEST_ID, key("a")), true);
        assert.equal(await databaseCards.image(key("a")), null);
    });

    await check("Ein gelöschtes Bild verschwindet aus den eigenen Karten, der Stand bleibt", async () => {
        const [{ key: gone }] = await databaseCards.images(TEST_ID);
        const mine = await create({ ...EMPTY_CARD, elements: [{ ...createElement("image", "a"), image: gone }, createElement("text", "b")] });
        const theirs = await create({ ...EMPTY_CARD, elements: [{ ...createElement("image", "a"), image: gone }] }, OTHER);

        assert.equal(await databaseCards.removeImage(TEST_ID, gone), true);
        const [after] = (await databaseCards.list(TEST_ID)).filter((one) => one.id === mine.id);
        assert.deepEqual([after.doc.elements.map((one) => one.image), after.rev], [["", ""], mine.rev]);
        assert.equal((await databaseCards.list(OTHER)).find((one) => one.id === theirs.id)?.doc.elements[0].image, gone, "nur die eigenen Karten");
    });

    await check("Konto weg: Karten und Bilder auch", async () => {
        await databaseStreamers.remove(TEST_ID);

        assert.deepEqual(await databaseCards.list(TEST_ID), []);
        assert.deepEqual(await databaseCards.images(TEST_ID), []);
    });

    await clean();
}

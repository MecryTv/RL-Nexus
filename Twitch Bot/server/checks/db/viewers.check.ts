import assert from "node:assert/strict";
import { databaseStreamers } from "../../auth/store.ts";
import { databaseTimers } from "../../commands/timers.ts";
import { databaseViewers } from "../../commands/viewers.ts";
import { query } from "../../db.ts";
import { LIMITS } from "../../limits.ts";
import type { IChatter } from "../../twitch/botapi.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const DAY = 24 * 60 * 60_000;
const person = (id: string, name = `Z${id}`): IChatter => ({ id, login: name.toLowerCase(), name });

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

export async function checkViewersDb(): Promise<void> {
    section("Zuschauzeit in der Datenbank");
    await clean();
    for (const [index, id] of [TEST_ID, OTHER].entries())
        await databaseStreamers.saveLogin({ id, login: "checkdb", name: "CheckDb", avatar: null }, { id: `2000000000000000000${index + 1}`, name: "Mecry", refresh: "x", role: null }, 1000, 1_000_000);

    const { addMinutes, minutes, top, forget, cleanup } = databaseViewers;

    await check("Sammelt je Kanal, mit dem neuesten Namen", async () => {
        await addMinutes(TEST_ID, [person("1"), person("2")], 5, 1000);
        await addMinutes(TEST_ID, [person("1", "Neu")], 5, 2000);
        await addMinutes(OTHER, [person("1")], 5, 2000);

        assert.deepEqual([await minutes(TEST_ID, "1"), await minutes(TEST_ID, "2"), await minutes(OTHER, "1"), await minutes(TEST_ID, "9")], [10, 5, 5, null]);
        assert.deepEqual(await top(TEST_ID, 5), [
            { name: "Neu", minutes: 10 },
            { name: "Z2", minutes: 5 },
        ]);
    });

    await check("Höchstens so viele wie gefragt, meiste zuerst", async () => {
        await addMinutes(TEST_ID, [person("3"), person("4"), person("5"), person("6")], 60, 2000);
        assert.deepEqual(
            (await top(TEST_ID, 5)).map((one) => one.minutes),
            [60, 60, 60, 60, 10],
        );
    });

    await check("Viele auf einmal", async () => {
        await addMinutes(
            OTHER,
            Array.from({ length: 2500 }, (_, index) => person(`m${index}`)),
            5,
            3000,
        );
        assert.equal((await query<{ count: number }[]>("SELECT COUNT(*) AS count FROM viewers WHERE user_id = ?", [OTHER]))[0].count, 2501);
    });

    await check("!vergissmich: Minuten und Name sind weg, gezählt wird nicht mehr, nur in diesem Kanal", async () => {
        await forget(TEST_ID, "1", 4000);
        await addMinutes(TEST_ID, [person("1")], 5, 5000);

        assert.equal(await minutes(TEST_ID, "1"), null);
        assert.ok(!(await top(TEST_ID, 100)).some((one) => one.name === "Neu" || one.name === "Z1" || one.name === ""));
        const [row] = await query<object[]>("SELECT name, minutes, first_seen, last_seen FROM viewers WHERE user_id = ? AND viewer_id = '1'", [TEST_ID]);
        assert.deepEqual(row, { name: "", minutes: 0, first_seen: 4000, last_seen: 4000 });
        assert.equal(await minutes(OTHER, "1"), 5);
    });

    await check("!vergissmich geht auch, wenn noch nichts gezählt war", async () => {
        await forget(TEST_ID, "neu", 4000);
        await addMinutes(TEST_ID, [person("neu")], 5, 5000);
        assert.equal(await minutes(TEST_ID, "neu"), null);
    });

    await check("Lange weg: gelöscht. Wer nicht gezählt werden will, bleibt vermerkt", async () => {
        await addMinutes(TEST_ID, [person("alt")], 5, 1000);
        await addMinutes(TEST_ID, [person("da")], 5, 200 * DAY);
        await cleanup(100 * DAY);

        assert.deepEqual([await minutes(TEST_ID, "alt"), await minutes(TEST_ID, "da")], [null, 5]);
        await addMinutes(TEST_ID, [person("1")], 5, 200 * DAY);
        assert.equal(await minutes(TEST_ID, "1"), null);
    });

    section("Timer in der Datenbank");

    const data = { name: "Discord", text: "Komm vorbei", everyMin: 30, minMessages: 10, enabled: true };

    await check("Anlegen, lesen, ändern, löschen, nur beim Besitzer", async () => {
        const row = await databaseTimers.create(TEST_ID, data, 1000);
        if (row === "full") throw new Error("voll");

        assert.deepEqual(row, { ...data, id: row.id, lastAt: 1000 });
        assert.deepEqual(await databaseTimers.list(TEST_ID), [row]);
        assert.equal(await databaseTimers.update(OTHER, row.id, { text: "x" }, 2000), null);
        assert.deepEqual(await databaseTimers.update(TEST_ID, row.id, { text: "Neu", everyMin: 45, enabled: false }, 2000), { ...row, text: "Neu", everyMin: 45, enabled: false });
        assert.equal((await databaseTimers.update(TEST_ID, row.id, { enabled: true }, 3000))?.lastAt, 3000);
        assert.equal((await databaseTimers.update(TEST_ID, row.id, { enabled: true }, 4000))?.lastAt, 3000, "war schon an");
        assert.equal(await databaseTimers.update(TEST_ID, row.id, {}, 4000).then((one) => one?.text), "Neu");
        await databaseTimers.fired(OTHER, row.id, 9000);
        assert.equal((await databaseTimers.list(TEST_ID))[0].lastAt, 3000);
        await databaseTimers.fired(TEST_ID, row.id, 9000);
        assert.equal((await databaseTimers.list(TEST_ID))[0].lastAt, 9000);
        assert.equal(await databaseTimers.remove(OTHER, row.id), false);
        assert.equal(await databaseTimers.remove(TEST_ID, row.id), true);
        assert.deepEqual(await databaseTimers.list(TEST_ID), []);
    });

    await check("Die Grenze gilt auch bei gleichzeitigen Anfragen", async () => {
        for (let index = 1; index < LIMITS.timers; index++) await databaseTimers.create(TEST_ID, data, 1000);
        const all = await Promise.all(Array.from({ length: 8 }, () => databaseTimers.create(TEST_ID, data, 1000)));

        assert.equal(all.filter((one) => one === "full").length, 7);
        assert.equal((await databaseTimers.list(TEST_ID)).length, LIMITS.timers);
    });

    await check("Mit dem Streamer geht alles", async () => {
        await databaseStreamers.remove(TEST_ID);
        for (const table of ["viewers", "timers"]) assert.equal((await query<{ count: number }[]>(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, [TEST_ID]))[0].count, 0, table);
    });

    await clean();
}

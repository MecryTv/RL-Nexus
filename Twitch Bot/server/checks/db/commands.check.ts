import assert from "node:assert/strict";
import { STANDARD } from "../../../shared/commands.ts";
import { databaseStreamers } from "../../auth/store.ts";
import { databaseCommands, type ICommandData } from "../../commands/store.ts";
import { query } from "../../db.ts";
import { LIMITS } from "../../limits.ts";
import { databaseTracker } from "../../tracker/store.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const data = (name: string, change: Partial<ICommandData> = {}): ICommandData => ({ name, aliases: [], answer: "Hallo", level: "all", cooldown: 10, cooldownUser: 30, when: "always", enabled: true, ...change });

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

export async function checkCommandsDb(): Promise<void> {
    section("Befehle in der Datenbank");
    await clean();
    for (const [index, id] of [TEST_ID, OTHER].entries()) await databaseStreamers.saveLogin({ id, login: "checkdb", name: "CheckDb", avatar: null }, { id: `2000000000000000000${index + 1}`, name: "Mecry", refresh: "x" }, 1000, 1_000_000);

    await check("Beim ersten Lesen entstehen alle Standard-Befehle, auch bei gleichzeitigen Anfragen nur einmal", async () => {
        const lists = await Promise.all([databaseCommands.list(TEST_ID), databaseCommands.list(TEST_ID), databaseCommands.list(TEST_ID)]);

        for (const list of lists) assert.equal(list.length, STANDARD.length);
        assert.deepEqual(lists[0].map((row) => [row.name, row.aliases, row.answer, row.level, row.cooldown, row.enabled, row.builtin]), STANDARD.map((one) => [one.name, one.aliases, one.answer, one.level, one.cooldown, one.enabled, true]));
        assert.deepEqual(await databaseCommands.list("gibt-es-nicht"), []);
    });

    await check("Eigenen Befehl anlegen, ändern, löschen", async () => {
        const made = await databaseCommands.create(TEST_ID, data("dc", { aliases: ["discord", "server"], answer: "Grüße 👋" }));
        if (typeof made === "string") throw new Error(made);
        const changed = await databaseCommands.update(TEST_ID, made.id, { answer: "Neu", aliases: [], enabled: false, cooldownUser: 60, when: "live", level: "vip" });

        assert.deepEqual(changed, { ...made, answer: "Neu", aliases: [], enabled: false, cooldownUser: 60, when: "live", level: "vip" });
        assert.deepEqual((await databaseCommands.list(TEST_ID)).find((row) => row.id === made.id), changed);
        assert.equal(await databaseCommands.update(OTHER, made.id, { answer: "x" }), "missing");
        assert.equal(await databaseCommands.remove(OTHER, made.id), false);
        assert.equal(await databaseCommands.remove(TEST_ID, made.id), true);
    });

    await check("Umlaute sind eigene Buchstaben, bei Befehlen und Platzhaltern", async () => {
        const made = [];
        for (const name of ["schon", "schön", "strasse", "straße"]) made.push(await databaseCommands.create(TEST_ID, data(name)));
        assert.ok(made.every((one) => typeof one === "object"), JSON.stringify(made));

        await databaseCommands.savePlaceholder(TEST_ID, { name: "tur", kind: "text", value: "eins" });
        await databaseCommands.savePlaceholder(TEST_ID, { name: "tür", kind: "text", value: "zwei" });
        const values = (await databaseCommands.placeholders(TEST_ID)).filter((one) => one.name.startsWith("t")).map((one) => [one.name, one.value]);
        assert.deepEqual(values, [
            ["tur", "eins"],
            ["tür", "zwei"],
        ]);
        for (const name of ["tur", "tür"]) await databaseCommands.removePlaceholder(TEST_ID, name);
        for (const one of made) if (typeof one === "object") await databaseCommands.remove(TEST_ID, one.id);
    });

    await check("Standard-Befehle lassen sich nicht löschen", async () => {
        const [rank] = await databaseCommands.list(TEST_ID);

        assert.equal(await databaseCommands.remove(TEST_ID, rank.id), false);
    });

    await check("Vergebene Namen, auch als weiterer Name und nur im eigenen Kanal", async () => {
        assert.equal(await databaseCommands.create(TEST_ID, data("rank")), "taken");
        assert.equal(await databaseCommands.create(TEST_ID, data("neu", { aliases: ["elo"] })), "taken");
        const mine = await databaseCommands.create(TEST_ID, data("gruss"));
        if (typeof mine === "string") throw new Error(mine);
        assert.equal(await databaseCommands.update(TEST_ID, mine.id, { name: "mmr" }), "taken");
        assert.notEqual(await databaseCommands.create(OTHER, data("gruss")), "taken");
        await databaseCommands.remove(TEST_ID, mine.id);
    });

    await check("Die Grenze gilt auch bei gleichzeitigen Anfragen", async () => {
        const results = await Promise.all(Array.from({ length: LIMITS.commands + 5 }, (_, index) => databaseCommands.create(TEST_ID, data(`eigen${index}`))));

        assert.equal(results.filter((one) => typeof one !== "string").length, LIMITS.commands);
    });

    await check("Benutzung zählen, auch je Stream", async () => {
        const [rank, mmr] = await databaseCommands.list(TEST_ID);
        const session = await databaseTracker.openSession(TEST_ID, "s", 1, 1);
        await databaseCommands.used(TEST_ID, rank.id, session);
        await databaseCommands.used(TEST_ID, rank.id, session);
        await databaseCommands.used(TEST_ID, mmr.id, session);
        await databaseCommands.used(TEST_ID, mmr.id, null);

        const after = await databaseCommands.list(TEST_ID);
        assert.deepEqual([after[0].uses, after[1].uses], [2, 2]);
        assert.deepEqual((await databaseCommands.usedInSession(session)).map((row) => [row.name, row.count]), [["rank", 2], ["mmr", 1]]);
    });

    await check("Eigene Platzhalter und Zähler", async () => {
        assert.equal(await databaseCommands.savePlaceholder(TEST_ID, { name: "zähler", kind: "count", value: "17" }), "ok");
        assert.equal(await databaseCommands.savePlaceholder(TEST_ID, { name: "discord", kind: "text", value: "a" }), "ok");
        assert.deepEqual(await Promise.all([databaseCommands.count(TEST_ID, "zähler", { add: 1 }), databaseCommands.count(TEST_ID, "zähler", { add: 1 })]).then((values) => values.toSorted()), [18, 19]);
        assert.equal(await databaseCommands.count(TEST_ID, "zähler", { set: 5 }), 5);
        assert.equal(await databaseCommands.count(TEST_ID, "discord", { add: 1 }), null);
        assert.equal(await databaseCommands.count(OTHER, "zähler", { add: 1 }), null);
        assert.deepEqual(await databaseCommands.placeholders(TEST_ID), [
            { name: "discord", kind: "text", value: "a" },
            { name: "zähler", kind: "count", value: "5" },
        ]);
        for (let index = 0; index < LIMITS.placeholders - 2; index++) await databaseCommands.savePlaceholder(TEST_ID, { name: `p${index}x`, kind: "text", value: "" });
        assert.equal(await databaseCommands.savePlaceholder(TEST_ID, { name: "zuviel", kind: "text", value: "" }), "full");
        assert.equal(await databaseCommands.savePlaceholder(TEST_ID, { name: "discord", kind: "text", value: "neu" }), "ok");
        assert.equal(await databaseCommands.removePlaceholder(OTHER, "discord"), false);
        assert.equal(await databaseCommands.removePlaceholder(TEST_ID, "discord"), true);
    });

    await check("Zitate mit Nummer und Grenze", async () => {
        assert.equal(await databaseCommands.addQuote(TEST_ID, "Der Pfosten war schuld 🥅", 5), 1);
        assert.equal(await databaseCommands.addQuote(TEST_ID, "zwei", 6), 2);
        const quotes = await databaseCommands.quotes(TEST_ID);
        assert.deepEqual(quotes.map((one) => [one.text, one.addedAt]), [["Der Pfosten war schuld 🥅", 5], ["zwei", 6]]);
        assert.equal(await databaseCommands.removeQuote(OTHER, quotes[0].id), false);
        assert.equal(await databaseCommands.removeQuote(TEST_ID, quotes[0].id), true);
        await query(`INSERT INTO quotes (user_id, text, added_at) VALUES ${Array.from({ length: LIMITS.quotes - 1 }, () => "(?, 'x', 1)").join(", ")}`, Array.from({ length: LIMITS.quotes - 1 }, () => TEST_ID));
        assert.equal(await databaseCommands.addQuote(TEST_ID, "zu viel", 7), "full");
    });

    await clean();
}

import assert from "node:assert/strict";
import { STANDARD } from "../../../shared/commands.ts";
import { databaseStreamers } from "../../auth/store.ts";
import { DEFAULT_CATEGORIES, databaseCommands, type ICommandData, type ICommandRow } from "../../commands/store.ts";
import { query } from "../../db.ts";
import { LIMITS } from "../../limits.ts";
import { databaseTracker } from "../../tracker/store.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const data = (name: string, change: Partial<ICommandData> = {}): ICommandData => ({ name, aliases: [], template: null, category: null, answer: "Hallo", level: "all", cooldown: 10, cooldownUser: 30, when: "always", enabled: true, ...change });

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

export async function checkCommandsDb(): Promise<void> {
    section("Befehle in der Datenbank");
    await clean();
    for (const [index, id] of [TEST_ID, OTHER].entries()) await databaseStreamers.saveLogin({ id, login: "checkdb", name: "CheckDb", avatar: null }, { id: `2000000000000000000${index + 1}`, name: "Mecry", refresh: "x", role: null }, 1000, 1_000_000);

    await check("Beim ersten Lesen entstehen alle Standard-Befehle, auch bei gleichzeitigen Anfragen nur einmal", async () => {
        const lists = await Promise.all([databaseCommands.list(TEST_ID), databaseCommands.list(TEST_ID), databaseCommands.list(TEST_ID)]);

        for (const list of lists) assert.equal(list.length, STANDARD.length);
        assert.deepEqual(lists[0].map((row) => [row.name, row.aliases, row.answer, row.level, row.cooldown, row.enabled, row.builtin]), STANDARD.map((one) => [one.name, one.aliases, one.answer, one.level, one.cooldown, one.enabled, true]));
        assert.deepEqual(await databaseCommands.list("gibt-es-nicht"), []);
    });

    await check("Eigenen Befehl anlegen, ändern, löschen", async () => {
        const made = await databaseCommands.create(TEST_ID, data("dc", { aliases: ["discord", "server"], answer: "Grüße 👋" }));
        if (typeof made === "string") throw new Error(made);
        const changed = await databaseCommands.update(TEST_ID, made.id, { answer: "Neu", aliases: [], enabled: false, cooldownUser: 60, when: "live", level: "mod" });

        assert.deepEqual(changed, { ...made, answer: "Neu", aliases: [], enabled: false, cooldownUser: 60, when: "live", level: "mod" });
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
        const [first] = await databaseCommands.list(TEST_ID);

        assert.equal(await databaseCommands.remove(TEST_ID, first.id), false);
    });

    await check("Vorlage einrichten, jede nur einmal", async () => {
        const made = await databaseCommands.create(TEST_ID, data("rank", { template: "rank" }));
        if (typeof made === "string") throw new Error(made);

        assert.equal((await databaseCommands.list(TEST_ID)).find((row) => row.id === made.id)?.template, "rank");
        assert.equal(await databaseCommands.create(TEST_ID, data("rang", { template: "rank" })), "twice");
        assert.notEqual(await databaseCommands.create(OTHER, data("rank", { template: "rank" })), "twice");
        await databaseCommands.remove(TEST_ID, made.id);
    });

    await check("Kategorien: ab Werk einmal, anlegen, umbenennen, nur beim Besitzer", async () => {
        const first = await databaseCommands.categories(TEST_ID);
        assert.deepEqual(first.map((one) => one.name), DEFAULT_CATEGORIES);

        const links = await databaseCommands.createCategory(TEST_ID, "Links");
        if (typeof links === "string") throw new Error(links);
        assert.equal(await databaseCommands.createCategory(TEST_ID, "LINKS"), "taken");
        assert.notEqual(await databaseCommands.createCategory(OTHER, "Links"), "taken");
        assert.notEqual(await databaseCommands.createCategory(TEST_ID, "Linkß"), "taken");
        assert.deepEqual(await databaseCommands.renameCategory(TEST_ID, links.id, "Mehr"), { id: links.id, name: "Mehr" });
        assert.equal(await databaseCommands.renameCategory(TEST_ID, links.id, "Chat"), "taken");
        assert.deepEqual(await databaseCommands.renameCategory(TEST_ID, links.id, "MEHR"), { id: links.id, name: "MEHR" });
        assert.equal(await databaseCommands.renameCategory(OTHER, links.id, "x"), "missing");
        assert.equal(await databaseCommands.removeCategory(OTHER, links.id), false);

        const made = await databaseCommands.create(TEST_ID, data("dc", { category: links.id }));
        if (typeof made === "string") throw new Error(made);
        assert.equal(made.category, links.id);
        assert.equal((await databaseCommands.update(TEST_ID, made.id, { category: first[0].id }) as ICommandRow).category, first[0].id);
        assert.equal((await databaseCommands.update(TEST_ID, made.id, { answer: "Neu" }) as ICommandRow).category, first[0].id);
        assert.equal(await databaseCommands.removeCategory(TEST_ID, first[0].id), true);
        assert.equal((await databaseCommands.list(TEST_ID)).find((row) => row.id === made.id)?.category, null);
        assert.equal((await databaseCommands.categories(TEST_ID)).some((one) => one.name === "Rocket League"), false, "kommt nicht zurück");
        await databaseCommands.remove(TEST_ID, made.id);
    });

    await check("Eine gerade gelöschte oder fremde Kategorie kostet nur die Kategorie, nicht den Befehl", async () => {
        const gone = await databaseCommands.createCategory(TEST_ID, "Kurz da");
        const [foreign] = await databaseCommands.categories(OTHER);
        if (typeof gone === "string") throw new Error(gone);
        await databaseCommands.removeCategory(TEST_ID, gone.id);

        const made = await databaseCommands.create(TEST_ID, data("kurz", { category: gone.id }));
        if (typeof made === "string") throw new Error(made);
        assert.equal(made.category, null);
        assert.equal((await databaseCommands.update(TEST_ID, made.id, { category: gone.id, answer: "Neu" }) as ICommandRow).category, null);
        assert.equal((await databaseCommands.update(TEST_ID, made.id, { category: foreign.id }) as ICommandRow).category, null);

        const [mine] = await databaseCommands.categories(TEST_ID);
        const all = await Promise.all([databaseCommands.update(TEST_ID, made.id, { category: mine.id }), ...["a", "b", "c"].map((name) => databaseCommands.create(TEST_ID, data(`zu${name}`, { category: mine.id }))), databaseCommands.removeCategory(TEST_ID, mine.id)]);
        assert.ok(all.every((one) => typeof one !== "string"), JSON.stringify(all));
        for (const row of await databaseCommands.list(TEST_ID)) if (!row.builtin) await databaseCommands.remove(TEST_ID, row.id);
    });

    await check("Hat ein Kanal schon Kategorien, aber noch keine Befehle, werden sie nicht doppelt", async () => {
        const before = await databaseCommands.categories(OTHER);
        await query("DELETE FROM commands WHERE user_id = ?", [OTHER]);
        await databaseCommands.list(OTHER);

        assert.deepEqual(await databaseCommands.categories(OTHER), before);
    });

    await check("Kommt ein Standard-Befehl dazu, kommen gelöschte Kategorien nicht zurück", async () => {
        for (const one of await databaseCommands.categories(OTHER)) await databaseCommands.removeCategory(OTHER, one.id);
        await query("DELETE FROM commands WHERE user_id = ? AND name = 'uptime'", [OTHER]);

        assert.ok((await databaseCommands.list(OTHER)).some((row) => row.name === "uptime"));
        assert.deepEqual(await databaseCommands.categories(OTHER), []);
    });

    await check("Die Grenze der Kategorien gilt auch bei gleichzeitigen Anfragen", async () => {
        const have = (await databaseCommands.categories(OTHER)).length;
        for (let index = have; index < LIMITS.categories - 1; index++) await databaseCommands.createCategory(OTHER, `K${index}`);
        const all = await Promise.all(Array.from({ length: 6 }, (_, index) => databaseCommands.createCategory(OTHER, `Viele ${index}`)));

        assert.equal(all.filter((one) => one === "full").length, 5);
    });

    await check("Vergebene Namen, auch als weiterer Name und nur im eigenen Kanal", async () => {
        assert.equal(await databaseCommands.create(TEST_ID, data("uptime")), "taken");
        assert.equal(await databaseCommands.create(TEST_ID, data("neu", { aliases: ["zeit"] })), "taken");
        const mine = await databaseCommands.create(TEST_ID, data("gruss"));
        if (typeof mine === "string") throw new Error(mine);
        assert.equal(await databaseCommands.update(TEST_ID, mine.id, { name: "commands" }), "taken");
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

        // Löscht ein Mod mit !cmd gerade !cmd selbst, gibt es nichts mehr zu zählen.
        await databaseCommands.used(TEST_ID, 4_000_000_000, session);

        const after = await databaseCommands.list(TEST_ID);
        assert.deepEqual([after[0].uses, after[1].uses], [2, 2]);
        assert.deepEqual((await databaseCommands.usedInSession(session)).map((row) => [row.name, row.count]), [["watchtime", 2], ["followage", 1]]);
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

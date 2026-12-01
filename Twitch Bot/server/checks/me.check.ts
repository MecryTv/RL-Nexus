import assert from "node:assert/strict";
import type { IMe } from "../../shared/api.ts";
import { onTopic } from "../events.ts";
import { browser } from "./fakes.ts";
import { check, section } from "./harness.ts";

async function signedIn() {
    const b = await browser();

    await b.through("discord");
    await b.through("twitch");

    return b;
}

export async function checkMe(): Promise<void> {
    section("Eigenes Konto");

    await check("Frisch angemeldet: kein Epic, Bot aus, nichts verbunden", async () => {
        const b = await signedIn();
        const me = (await b.get("/api/me")).json() as IMe;

        assert.deepEqual(me, {
            id: "1001",
            login: "mecrytv",
            name: "MecryTv",
            avatar: "https://static-cdn.jtvnw.net/x.png",
            beta: true,
            discordName: "Mecry",
            epic: null,
            setup: { epic: false, botOn: false, botMod: null, botSignedIn: false, botLogin: null, obs: false },
            hadStream: false,
            live: null,
            ranksAt: null,
            twitchOk: true,
            limits: { overlays: 5, cards: 5, images: 10, commands: 50, categories: 15, placeholders: 20, quotes: 200, timers: 10 },
            counts: { overlays: 0, commands: 4, timers: 0 },
        });
    });

    await check("Mit Epic und laufendem Stream steht beides drin, die Epic-ID nicht", async () => {
        const b = await signedIn();
        const row = b.store.rows.get("1001")!;

        b.store.rows.set("1001", { ...row, epicId: "a".repeat(32), epicName: "Mecry", epicLinkedAt: 5 });
        b.tracked.twitchOk = false;
        b.store.sum = { ranksAt: 10, live: 7, hadStream: true, overlays: 2, timers: 1 };
        const response = await b.get("/api/me");
        const me = response.json() as IMe;

        assert.deepEqual(me.epic, { name: "Mecry", linkedAt: 5 });
        assert.equal(me.setup.epic, true);
        assert.equal(me.twitchOk, false);
        assert.deepEqual([me.live, me.hadStream, me.ranksAt, me.counts], [7, true, 10, { overlays: 2, commands: 4, timers: 1 }]);
        assert.ok(!response.body.includes("a".repeat(32)));
        assert.ok(!response.body.includes("refresh"));
    });

    await check("Bot an und aus, nur mit gültigem Wert und von der eigenen Seite", async () => {
        const b = await signedIn();

        assert.equal((await b.send("PATCH", "/api/me", undefined, { chatOn: true })).statusCode, 200);
        assert.equal(b.store.rows.get("1001")?.chatOn, true);
        assert.equal((await b.send("PATCH", "/api/me", undefined, { chatOn: "ja" })).statusCode, 400);
        assert.equal((await b.send("PATCH", "/api/me", "https://boese.test", { chatOn: false })).statusCode, 403);
        assert.equal(b.store.rows.get("1001")?.chatOn, true);
    });

    await check("Konto löschen meldet dem Bot, dass Befehle, Timer und Kanal weg sind", async () => {
        const b = await signedIn();
        const topics: string[] = [];
        const stop = onTopic((userId, topic) => void topics.push(`${userId} ${topic}`));
        await b.send("DELETE", "/api/me");
        stop();

        for (const topic of ["commands", "timers", "me"]) assert.ok(topics.includes(`1001 ${topic}`), topic);
    });

    await check("Ereignisse und Suche gibt es nur mit Sitzung", async () => {
        const b = await browser();

        assert.equal((await b.get("/api/me/events")).statusCode, 401);
        assert.equal((await b.get("/api/search")).statusCode, 401);
        assert.equal((await b.send("PATCH", "/api/me", undefined, { chatOn: true })).statusCode, 401);
    });
}

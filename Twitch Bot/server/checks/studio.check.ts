import assert from "node:assert/strict";
import type { ICard, ICardImage, IOverlay } from "../../shared/api.ts";
import { EMPTY_STATS, rankView, type IOverlayState, type ISessionStats } from "../../shared/cards.ts";
import type { ISkill } from "../../shared/ranks.ts";
import type { ISearchEntry } from "../../shared/search.ts";
import { ELEMENT_KINDS, EMPTY_CARD, MAX_ELEMENTS, TEMPLATE_IDS, bounds, copyName, createElement, elementText, fromTemplate, keepImages, parseCard, type ICardDoc, type IElement } from "../../shared/studio.ts";
import { imageInfo } from "../image.ts";
import { LIMITS } from "../limits.ts";
import { CookieJar, PNG, browser, sessionRow, sse } from "./fakes.ts";
import { check, section } from "./harness.ts";

const skill = (change: Partial<ISkill> = {}): ISkill => ({ playlist: "2v2", value: 60, tier: 17, division: 3, matches: 80, placement: 10, streak: 2, ...change });

const stats = (change: Partial<ISessionStats> = {}): ISessionStats => ({ ...EMPTY_STATS, ...change });

function state(own: ISkill | null, session: ISessionStats = EMPTY_STATS): IOverlayState {
    return {
        visible: true,
        card: "band",
        own: null,
        shown: "2v2",
        fixed: false,
        ranks: { "1v1": null, "2v2": rankView(own), "3v3": null },
        peaks: { "1v1": null, "2v2": 1331, "3v3": null },
        session: { "1v1": EMPTY_STATS, "2v2": session, "3v3": EMPTY_STATS },
        fx: { up: true, down: true },
    };
}

const element = (kind: IElement["kind"], change: Partial<IElement> = {}): IElement => ({ ...createElement(kind, "a"), ...change });
const doc = (...elements: readonly IElement[]): ICardDoc => ({ version: 1, enter: "fade", elements });

async function signedIn() {
    const b = await browser();

    await b.through("discord");
    await b.through("twitch");
    b.store.rows.set("1001", { ...b.store.rows.get("1001")!, epicId: "a".repeat(32), epicName: "Mecry" });
    b.history.add("1001", { ranks: [{ skill: skill(), peak: 1331, updatedAt: 5 }], sessions: [sessionRow({ id: 1, startedAt: 1 })], starts: {}, matches: [] });

    const create = async (template = "bar") => (await b.send("POST", "/api/cards", undefined, { template })).json() as ICard;
    const list = async () => (await b.get("/api/cards")).json() as ICard[];
    const save = async (card: ICard, change: object) => b.send("PATCH", `/api/cards/${card.id}`, undefined, { rev: card.rev, ...change });
    const upload = async (data: Buffer = PNG, name = "bild.png") => b.send("POST", "/api/card-images", undefined, { name, data: data.toString("base64") });
    const overlay = async (body: object = { card: "band" }) => (await b.send("POST", "/api/overlays", undefined, body)).json() as IOverlay;

    return { ...b, create, list, save, upload, overlay };
}

async function until(ready: () => boolean): Promise<void> {
    for (let index = 0; index < 100 && !ready(); index++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(ready(), "nichts angekommen");
}

export async function checkStudio(): Promise<void> {
    section("Eine eigene Karte prüfen");

    await check("Jeder Baustein kommt unverändert zurück, Vorlagen auch", () => {
        for (const kind of ELEMENT_KINDS) assert.deepEqual(parseCard(doc(element(kind))), doc(element(kind)), kind);
        for (const id of TEMPLATE_IDS) {
            const card = fromTemplate(id, "MecryTv");

            assert.deepEqual(parseCard(JSON.parse(JSON.stringify(card))), card, id);
        }
        assert.deepEqual(parseCard(EMPTY_CARD), EMPTY_CARD);
        assert.equal(fromTemplate("empty", "x").elements.length, 0);
    });

    await check("Was fehlt, bekommt seinen Vorgabewert", () => {
        const card = parseCard({ version: 1, elements: [{ id: "a", kind: "mmr", x: 10 }] });

        assert.deepEqual(card, { version: 1, enter: "fade", elements: [{ ...createElement("mmr", "a"), x: 10 }] });
    });

    await check("Erfundenes und Unmögliches wird abgelehnt", () => {
        const one = element("text");
        const bad: readonly unknown[] = [
            null,
            [],
            "x",
            {},
            { version: 2, elements: [] },
            { version: 1, elements: {} },
            { version: 1, elements: [], html: "<b>" },
            { version: 1, elements: [], enter: "spin" },
            ...[
                { ...one, kind: "html" },
                { ...one, onclick: "alert(1)" },
                { ...one, id: "" },
                { ...one, id: "A-B" },
                { ...one, x: 1e9 },
                { ...one, x: 1.5 },
                { ...one, x: "10" },
                { ...one, y: Number.NaN },
                { ...one, w: 0 },
                { ...one, h: 5000 },
                { ...one, rotate: 181 },
                { ...one, opacity: 101 },
                { ...one, size: 2 },
                { ...one, text: "x".repeat(121) },
                { ...one, text: "a\nb" },
                { ...one, text: "a\u0000b" },
                { ...one, before: "x".repeat(31) },
                { ...one, color: "red" },
                { ...one, color: "#fff" },
                { ...one, color: "url(x)" },
                { ...one, color: "#ffffff;}" },
                { ...one, fill: "" },
                { ...one, font: "Comic" },
                { ...one, align: "justify" },
                { ...one, playlist: "4v4" },
                { ...one, hidden: 1 },
                { ...one, image: "https://example.com/x.png" },
                { ...one, image: "../x" },
                { ...one, motion: "spin" },
                null,
                "text",
            ].map((bad) => ({ version: 1, elements: [bad] })),
            doc(one, one),
            doc(...Array.from({ length: MAX_ELEMENTS + 1 }, (_, index) => createElement("text", `e${index}`))),
        ];

        for (const [index, value] of bad.entries()) assert.equal(parseCard(value), null, `${index}: ${JSON.stringify(value)}`);
        assert.notEqual(parseCard(doc(...Array.from({ length: MAX_ELEMENTS }, (_, index) => createElement("text", `e${index}`)))), null);
        assert.equal(parseCard(JSON.parse('{"version":1,"elements":[{"id":"a","kind":"text","__proto__":{"x":1}}]}')), null);
        assert.equal(parseCard(JSON.parse('{"version":1,"elements":[{"id":"a","kind":"constructor"}]}')), null);
    });

    await check("Fremde und gelöschte Bilder bleiben leer", () => {
        const own = "a".repeat(32);
        const card = doc(element("image", { id: "a", image: own }), element("image", { id: "b", image: "b".repeat(32) }));

        assert.deepEqual(keepImages(card, [own]).elements.map((one) => one.image), [own, ""]);
    });

    await check("Der Platz auf der Bühne: alles Sichtbare zusammen, nie daneben", () => {
        assert.deepEqual(bounds(doc()), { x: 0, y: 0, w: 1920, h: 1080 });
        assert.deepEqual(bounds(doc(element("text", { x: 100, y: 50, w: 200, h: 40 }), element("shape", { id: "b", x: 250, y: 60, w: 100, h: 100 }))), { x: 100, y: 50, w: 250, h: 110 });
        assert.deepEqual(bounds(doc(element("text", { x: -100, y: 1000, w: 200, h: 200 }))), { x: 0, y: 1000, w: 100, h: 80 });
        assert.deepEqual(bounds(doc(element("text", { x: 1900, y: 0, w: 100, h: 40, hidden: true }))), { x: 0, y: 0, w: 1920, h: 1080 });
        assert.deepEqual(bounds(doc(element("text", { x: 1921 - 1, y: 1080, w: 100, h: 40 }))), { x: 0, y: 0, w: 1920, h: 1080 }, "liegt ganz daneben");
    });

    await check("Kopien heißen anders und bleiben unter 40 Zeichen", () => {
        assert.equal(copyName("Mein Band"), "Mein Band (Kopie)");
        assert.equal(copyName("x".repeat(40)).length, 40);
        assert.ok(copyName("x".repeat(40)).endsWith(" (Kopie)"));
    });

    section("Was ein Baustein zeigt");

    const session = stats({ wins: 7, losses: 4, streak: 3, today: 27, games: [{ outcome: "win", count: 1, delta: 9, at: 1 }] });
    const text = (kind: IElement["kind"], own: ISkill | null = skill(), change: Partial<IElement> = {}, now = session): string | null => elementText(element(kind, { before: "", after: "", ...change }), state(own, now));

    await check("Rang, Zahl, Division, Playlist, Höchststand", () => {
        assert.deepEqual([text("rank"), text("mmr"), text("division"), text("playlist"), text("peak")], ["Champion II", "1300", "Division IV", "2v2", "1331"]);
        assert.equal(text("playlist", null), "2v2");
        assert.equal(text("division", skill({ placement: 6 })), "Platzierung 6/10");
        assert.equal(text("division", skill({ tier: 22 })), null, "Supersonic Legend hat keine");
        assert.equal(text("mmr", skill({ placement: 6 })), null, "in der Platzierung gibt es keine Zahl");
    });

    await check("Siege, Niederlagen, heute, Serie, Siegquote", () => {
        assert.deepEqual([text("wins"), text("losses"), text("today"), text("streak"), text("rate")], ["7", "4", "+27", "3x", "64 %"]);
        assert.equal(text("today", skill(), {}, stats({ today: -8 })), "−8");
        assert.equal(text("streak", skill(), {}, stats({ streak: -4 })), "4x");
        assert.equal(text("streak", skill(), {}, stats({ streak: 1 })), null, "erst ab zwei");
        assert.equal(text("rate", skill(), {}, EMPTY_STATS), null, "ohne Spiel gibt es keine Quote");
        assert.equal(text("today", skill(), {}, EMPTY_STATS), null);
        assert.equal(text("games", skill(), {}, EMPTY_STATS), null);
    });

    await check("Eine feste Playlist, davor und danach, eigener Text", () => {
        assert.equal(text("playlist", skill(), { playlist: "3v3" }), "3v3");
        assert.equal(text("mmr", skill(), { playlist: "3v3" }), null);
        assert.equal(text("wins", skill(), { after: " Siege" }), "7 Siege");
        assert.equal(text("mmr", skill(), { before: "MMR " }), "MMR 1300");
        assert.equal(text("text", null, { text: "Hallo" }), "Hallo");
        assert.equal(text("text", null, { text: "" }), null);
        assert.equal(text("rank", null), null, "noch kein Wert");
    });

    section("Bilder erkennen");

    await check("PNG, JPEG und WebP an den ersten Bytes, sonst nichts", () => {
        const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x40, 0x00, 0x80, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
        const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8X"), Buffer.alloc(8), Buffer.from([0x3f, 0x01, 0x00, 0xb3, 0x00, 0x00])]);

        assert.deepEqual(imageInfo(PNG), { type: "image/png", width: 2, height: 3 });
        assert.deepEqual(imageInfo(jpeg), { type: "image/jpeg", width: 128, height: 64 });
        assert.deepEqual(imageInfo(webp), { type: "image/webp", width: 320, height: 180 });
        for (const bad of [Buffer.alloc(0), Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), Buffer.from("GIF89a......."), PNG.subarray(0, 20), Buffer.concat([PNG.subarray(0, 12), Buffer.from("IDAT"), PNG.subarray(16)]), Buffer.from("<!doctype html><script>")]) assert.equal(imageInfo(bad), null);
    });

    section("Karten anlegen, ändern, kopieren, löschen");

    await check("Anlegen aus einer Vorlage, mit dem eigenen Namen darin", async () => {
        const b = await signedIn();
        const card = await b.create("bar");

        assert.deepEqual([card.name, card.rev, card.doc.version], ["Leiste", 1, 1]);
        assert.ok(card.doc.elements.length > 4);
        assert.ok(card.doc.elements.some((one) => one.kind === "text" && one.text === "MecryTv"), "der Name des Streamers");
        assert.deepEqual(await b.list(), [card]);
        assert.equal((await b.send("POST", "/api/cards", undefined, { template: "nix" })).statusCode, 400);
        assert.equal((await b.create("empty")).name, "Neue Karte");
    });

    await check("Fünf gehen, die sechste nicht, auch nicht als Kopie", async () => {
        const b = await signedIn();
        const first = await b.create();
        for (let index = 1; index < LIMITS.cards; index++) await b.create("empty");

        assert.equal((await b.send("POST", "/api/cards", undefined, { template: "empty" })).statusCode, 409);
        assert.equal((await b.send("POST", `/api/cards/${first.id}/copy`)).statusCode, 409);
        assert.equal((await b.list()).length, 5);
    });

    await check("Speichern: Name und Bausteine, die Nummer steigt", async () => {
        const b = await signedIn();
        const card = await b.create("empty");
        const saved = (await b.save(card, { name: " Mein Band ", doc: doc(element("mmr", { x: 7 })) })).json() as ICard;

        assert.deepEqual([saved.name, saved.rev, saved.doc], ["Mein Band", 2, doc(element("mmr", { x: 7 }))]);
        assert.deepEqual(await b.list(), [saved]);
    });

    await check("Zwei Tabs: Der zweite überschreibt nicht still", async () => {
        const b = await signedIn();
        const card = await b.create("empty");
        await b.save(card, { name: "Erster" });
        const second = await b.save(card, { name: "Zweiter" });

        assert.deepEqual([second.statusCode, second.json().code], [409, "stale"]);
        assert.equal((await b.list())[0].name, "Erster");
        assert.equal((await b.send("PATCH", `/api/cards/${card.id}`, undefined, { name: "ohne Nummer" })).statusCode, 400);
    });

    await check("Kaputte Karten und Namen werden abgelehnt, nichts ändert sich", async () => {
        const b = await signedIn();
        const card = await b.create("bar");

        for (const bad of [{ doc: null }, { doc: { version: 1, elements: [{ kind: "html" }] } }, { doc: { ...card.doc, extra: 1 } }, { name: "" }, { name: "x".repeat(41) }]) assert.equal((await b.save(card, bad)).statusCode, 400, JSON.stringify(bad));
        assert.deepEqual(await b.list(), [card]);
    });

    await check("Kopieren und löschen", async () => {
        const b = await signedIn();
        const card = await b.create("text");
        const copy = (await b.send("POST", `/api/cards/${card.id}/copy`)).json() as ICard;

        assert.deepEqual([copy.name, copy.rev, copy.doc], ["Nur Text (Kopie)", 1, card.doc]);
        assert.equal((await b.send("DELETE", `/api/cards/${card.id}`)).statusCode, 200);
        assert.deepEqual(await b.list(), [copy]);
    });

    await check("Fremde Karte: 404 überall, ohne Sitzung 401", async () => {
        const b = await signedIn();
        const foreign = await b.cards.create("5555", "Fremd", EMPTY_CARD, 1);
        if (foreign === "full") throw new Error("voll");

        assert.equal((await b.send("PATCH", `/api/cards/${foreign.id}`, undefined, { rev: 1, name: "x" })).statusCode, 404);
        assert.equal((await b.send("POST", `/api/cards/${foreign.id}/copy`)).statusCode, 404);
        assert.equal((await b.send("DELETE", `/api/cards/${foreign.id}`)).statusCode, 404);
        assert.deepEqual(await b.list(), []);
        assert.equal((await b.cards.list("5555"))[0].name, "Fremd");

        const out = await browser();
        assert.equal((await out.get("/api/cards")).statusCode, 401);
        assert.equal((await out.get("/api/card-images")).statusCode, 401);
    });

    await check("Die Suche findet eigene Karten", async () => {
        const b = await signedIn();
        const card = await b.create("box");
        const found = ((await b.get("/api/search")).json() as ISearchEntry[]).find((one) => one.kind === "Karte");

        assert.deepEqual(found, { kind: "Karte", name: "Kasten", sub: `Eigene Karte, ${card.doc.elements.length} Bausteine`, words: "studio", to: `/karten/${card.id}` });
    });

    section("Eigene Bilder");

    await check("Hochladen, auflisten, ohne Sitzung laden, löschen", async () => {
        const b = await signedIn();
        const image = (await b.upload()).json() as ICardImage;

        assert.match(image.key, /^[0-9a-f]{32}$/);
        assert.deepEqual({ ...image, key: "" }, { key: "", name: "bild.png", width: 2, height: 3, size: PNG.length });
        assert.deepEqual((await b.get("/api/card-images")).json(), [image]);

        const out = { get: async (url: string) => b.get(url, new CookieJar()) };
        const file = await out.get(`/api/images/${image.key}`);
        assert.deepEqual([file.statusCode, file.headers["content-type"], file.headers["x-content-type-options"], file.headers["content-security-policy"], file.headers["cross-origin-resource-policy"]], [200, "image/png", "nosniff", "default-src 'none'; sandbox", "same-origin"]);
        // Nachfragen muss sein, sonst zeigt OBS ein gelöschtes Bild noch tagelang.
        assert.deepEqual([file.headers["cache-control"], file.headers.etag], ["private, no-cache", `"${image.key}"`]);
        const again = await b.app.inject({ method: "GET", url: `/api/images/${image.key}`, headers: { "if-none-match": `"${image.key}"` } });
        assert.deepEqual([again.statusCode, again.rawPayload.length], [304, 0]);
        assert.deepEqual(file.rawPayload, PNG);
        assert.equal((await out.get(`/api/images/${"0".repeat(32)}`)).statusCode, 404);
        assert.equal((await out.get("/api/images/..%2f..%2fpackage.json")).statusCode, 404);

        assert.equal((await b.send("DELETE", `/api/card-images/${image.key}`)).statusCode, 200);
        assert.equal((await out.get(`/api/images/${image.key}`)).statusCode, 404);
    });

    await check("Ein gelöschtes Bild verschwindet aus den Karten, ohne dass ein offenes Studio „woanders gespeichert“ meldet", async () => {
        const b = await signedIn();
        const image = (await b.upload()).json() as ICardImage;
        const card = await b.create("empty");
        const saved = (await b.save(card, { doc: doc(element("image", { id: "a", image: image.key }), element("text", { id: "b" })) })).json() as ICard;

        assert.equal((await b.send("DELETE", `/api/card-images/${image.key}`)).statusCode, 200);
        const [after] = await b.list();
        assert.deepEqual(after.doc.elements.map((one) => one.image), ["", ""]);
        assert.equal(after.rev, saved.rev, "der Stand bleibt, das Studio darf weiter speichern");
        assert.equal((await b.save(saved, { name: "Neu" })).statusCode, 200);
    });

    await check("Kein SVG, kein Text, nichts Riesiges, kein kaputtes Base64", async () => {
        const b = await signedIn();
        const huge = Buffer.from(PNG);
        huge.writeUInt32BE(5000, 16);

        for (const bad of [Buffer.from("<svg/>"), Buffer.alloc(0), huge, Buffer.concat([PNG, Buffer.alloc(LIMITS.imageBytes)])]) assert.equal((await b.upload(bad)).statusCode, 400);
        assert.equal((await b.send("POST", "/api/card-images", undefined, { name: "x", data: "kein base64!" })).statusCode, 400);
        assert.equal((await b.send("POST", "/api/card-images", undefined, { name: "x" })).statusCode, 400);
        assert.deepEqual((await b.get("/api/card-images")).json(), []);
    });

    await check("Zehn Bilder gehen, das elfte nicht. Fremde sind nicht zu löschen", async () => {
        const b = await signedIn();
        for (let index = 0; index < LIMITS.images; index++) assert.equal((await b.upload()).statusCode, 200);
        assert.equal((await b.upload()).statusCode, 409);

        const key = "f".repeat(32);
        await b.cards.addImage("5555", { key, name: "fremd", type: "image/png", width: 2, height: 3, bytes: PNG }, 1);
        assert.equal((await b.send("DELETE", `/api/card-images/${key}`)).statusCode, 404);
        assert.equal((await b.get(`/api/images/${key}`)).statusCode, 200);
    });

    await check("Ein fremdes Bild kommt nicht in die Karte", async () => {
        const b = await signedIn();
        const { key } = (await b.upload()).json() as ICardImage;
        const card = await b.create("empty");
        const saved = (await b.save(card, { doc: doc(element("image", { id: "a", image: key }), element("image", { id: "b", image: "e".repeat(32) })) })).json() as ICard;

        assert.deepEqual(saved.doc.elements.map((one) => one.image), [key, ""]);
    });

    section("Eigene Karte in OBS");

    await check("Im Overlay wählen: OBS bekommt die Karte und jede Änderung daran", async () => {
        const b = await signedIn();
        const card = await b.create("empty");
        const overlay = await b.overlay();
        const line = await sse(b.app, `/api/overlay/${overlay.link.split("/o/")[1]}/events`);
        await until(() => line.messages.length === 1);
        assert.equal((line.messages[0].data as IOverlayState).own, null);
        assert.equal((line.messages[0].data as IOverlayState).peaks["2v2"], 1331);

        assert.equal(((await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { cardId: card.id })).json() as IOverlay).cardId, card.id);
        await until(() => line.messages.length === 2);
        assert.deepEqual((line.messages[1].data as IOverlayState).own, EMPTY_CARD);

        await b.save(card, { doc: doc(element("mmr")) });
        await until(() => line.messages.length === 3);
        assert.deepEqual((line.messages[2].data as IOverlayState).own, doc(element("mmr")));

        await b.send("DELETE", `/api/cards/${card.id}`);
        await until(() => line.messages.length === 4);
        line.close();
        const last = line.messages[3].data as IOverlayState;
        assert.deepEqual([last.own, last.card, last.visible], [null, "band", true], "die fertige Karte springt ein");
    });

    await check("Eine fertige Karte wählen nimmt die eigene weg", async () => {
        const b = await signedIn();
        const card = await b.create("box");
        const overlay = await b.overlay({ cardId: card.id });

        assert.deepEqual([overlay.name, overlay.cardId], ["Kasten", card.id], "ein Overlay gleich mit der eigenen Karte");
        const back = (await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { card: "ring" })).json() as IOverlay;
        assert.deepEqual([back.card, back.cardId], ["ring", null]);
        assert.equal(((await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { cardId: card.id })).json() as IOverlay).card, "ring");
        assert.equal(((await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { cardId: null })).json() as IOverlay).cardId, null);
    });

    await check("Fremde oder erfundene Karten lassen sich nicht wählen", async () => {
        const b = await signedIn();
        const foreign = await b.cards.create("5555", "Fremd", EMPTY_CARD, 1);
        if (foreign === "full") throw new Error("voll");
        const overlay = await b.overlay();

        for (const cardId of [foreign.id, 999]) assert.equal((await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { cardId })).statusCode, 404);
        for (const cardId of ["1", 1.5, -1, true]) assert.equal((await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { cardId })).statusCode, 400);
        assert.equal((await b.send("POST", "/api/overlays", undefined, { cardId: foreign.id })).statusCode, 404);
        assert.equal(((await b.get("/api/overlays")).json() as IOverlay[]).length, 1);
    });
}

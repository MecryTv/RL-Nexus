import assert from "node:assert/strict";
import { get } from "node:http";
import type { IOverlay } from "../../shared/api.ts";
import { EMPTY_STATS, rankView, testEvent, type IOverlayEvent, type IOverlayState } from "../../shared/cards.ts";
import type { ISkill } from "../../shared/ranks.ts";
import { forget, recent } from "../activity.ts";
import { emitEvent, publish } from "../events.ts";
import { LIMITS } from "../limits.ts";
import { overlayVisible } from "../overlay/state.ts";
import type { ILive } from "../twitch/helix.ts";
import { browser, game, sessionRow, sse } from "./fakes.ts";
import { check, section } from "./harness.ts";

const skill = (change: Partial<ISkill> = {}): ISkill => ({ playlist: "2v2", value: 60, tier: 17, division: 3, matches: 80, placement: 10, streak: 2, ...change });
const live = (change: Partial<ILive> = {}): ILive => ({ login: "a", name: "A", streamId: "s", startedAt: 1, gameId: "30921", gameName: "Rocket League", title: "", viewers: 3, ...change });

async function signedIn() {
    const b = await browser();

    await b.through("discord");
    await b.through("twitch");
    b.store.rows.set("1001", { ...b.store.rows.get("1001")!, epicId: "a".repeat(32), epicName: "Mecry" });
    b.history.add("1001", {
        ranks: [{ skill: skill(), peak: 1331, updatedAt: 5 }],
        sessions: [sessionRow({ id: 1, startedAt: 1 })],
        starts: { 1: { "2v2": 1292 } },
        matches: [game({ sessionId: 1, mmrBefore: 1292, mmrAfter: 1300 })],
    });

    const create = async (body: object = { card: "band" }) => (await b.send("POST", "/api/overlays", undefined, body)).json() as IOverlay;
    const list = async () => (await b.get("/api/overlays")).json() as IOverlay[];
    const token = (overlay: IOverlay): string => overlay.link.split("/o/")[1];

    return { ...b, create, list, token };
}

/** Wartet, bis die Nachricht da ist, höchstens eine Sekunde. */
async function until(ready: () => boolean): Promise<void> {
    for (let index = 0; index < 100 && !ready(); index++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(ready(), "nichts angekommen");
}

export async function checkOverlay(): Promise<void> {
    section("Wann ein Overlay zu sehen ist");

    const base = { access: true, epic: true, shown: true, live: false, inRocketLeague: false, onlyRl: true };

    await check("Offline zum Einrichten sichtbar, live in Rocket League sichtbar", () => {
        assert.equal(overlayVisible(base), true);
        assert.equal(overlayVisible({ ...base, live: true, inRocketLeague: true }), true);
    });

    await check("Andere Kategorie: weg, außer die Option ist aus", () => {
        assert.equal(overlayVisible({ ...base, live: true }), false);
        assert.equal(overlayVisible({ ...base, live: true, onlyRl: false }), true);
    });

    await check("Ohne Epic, pausiert oder ausgeblendet nie", () => {
        for (const change of [{ epic: false }, { access: false }, { shown: false }]) {
            assert.equal(overlayVisible({ ...base, ...change }), false);
            assert.equal(overlayVisible({ ...base, ...change, live: true, inRocketLeague: true, onlyRl: false }), false);
        }
    });

    section("Overlays anlegen und ändern");

    await check("Anlegen mit Karte: Standardwerte, Link mit 43 Zeichen", async () => {
        const b = await signedIn();
        const overlay = await b.create({ card: "ring" });

        assert.deepEqual({ ...overlay, link: "", id: 0 }, { id: 0, name: "Ring", card: "ring", cardId: null, playlist: "auto", fxUp: true, fxDown: true, onlyRl: true, visible: true, link: "", connected: false });
        assert.match(overlay.link, /^http:\/\/localhost:5178\/o\/[A-Za-z0-9_-]{43}$/);
        assert.equal((await b.list()).length, 1);
    });

    await check("Fünf gehen, das sechste nicht", async () => {
        const b = await signedIn();
        for (let index = 0; index < LIMITS.overlays; index++) await b.create();
        const sixth = await b.send("POST", "/api/overlays", undefined, { card: "band" });

        assert.equal(sixth.statusCode, 409);
        assert.equal((await b.list()).length, 5);
    });

    await check("Ändern: nur bekannte Werte, Unbekanntes wird abgelehnt", async () => {
        const b = await signedIn();
        const { id } = await b.create();
        const patch = async (body: object) => (await b.send("PATCH", `/api/overlays/${id}`, undefined, body)).statusCode;

        assert.equal(await patch({ name: " Im Spiel ", card: "tiles", playlist: "3v3", fxUp: false, fxDown: false, onlyRl: false, visible: false }), 200);
        const [row] = await b.list();
        assert.deepEqual([row.name, row.card, row.playlist, row.fxUp, row.fxDown, row.onlyRl, row.visible], ["Im Spiel", "tiles", "3v3", false, false, false, false]);

        for (const bad of [{ card: "studio" }, { playlist: "4v4" }, { name: "" }, { name: "x".repeat(41) }, { visible: "ja" }, { fxUp: 1 }]) assert.equal(await patch(bad), 400, JSON.stringify(bad));
        assert.equal((await b.send("POST", "/api/overlays", undefined, { card: "nix" })).statusCode, 400);
        assert.equal((await b.list())[0].name, "Im Spiel");
    });

    await check("Nur ein Wert ändern lässt die anderen stehen", async () => {
        const b = await signedIn();
        const { id } = await b.create({ card: "flag" });
        await b.send("PATCH", `/api/overlays/${id}`, undefined, { visible: false });
        const [row] = await b.list();

        assert.deepEqual([row.card, row.visible, row.fxUp], ["flag", false, true]);
    });

    await check("Fremdes Overlay: 404 beim Ändern, Löschen und Erneuern, ohne Sitzung 401", async () => {
        const b = await signedIn();
        const foreign = await b.overlays.create("5555", "band", "t".repeat(43), 1);
        if (foreign === "full") throw new Error("voll");

        assert.equal((await b.send("PATCH", `/api/overlays/${foreign.id}`, undefined, { visible: false })).statusCode, 404);
        assert.equal((await b.send("POST", `/api/overlays/${foreign.id}/token`)).statusCode, 404);
        assert.equal((await b.send("DELETE", `/api/overlays/${foreign.id}`)).statusCode, 404);
        assert.equal((await b.overlays.list("5555")).length, 1);
        assert.equal((await b.overlays.list("5555"))[0].visible, true);

        const out = await browser();
        assert.equal((await out.get("/api/overlays")).statusCode, 401);
    });

    await check("Die Suche findet das eigene Overlay, ohne seinen Link zu verraten", async () => {
        const b = await signedIn();
        const overlay = await b.create({ card: "tiles" });
        await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { name: "Warteschlange" });
        const response = await b.get("/api/search");

        assert.deepEqual((response.json() as { kind: string }[]).find((one) => one.kind === "Overlay"), { kind: "Overlay", name: "Warteschlange", sub: "Karte Kacheln", words: "", to: `/overlays?bearbeiten=${overlay.id}` });
        assert.ok(!response.body.includes(b.token(overlay)));
    });

    await check("Löschen nimmt es weg", async () => {
        const b = await signedIn();
        const { id } = await b.create();

        assert.equal((await b.send("DELETE", `/api/overlays/${id}`)).statusCode, 200);
        assert.deepEqual(await b.list(), []);
    });

    section("Leitung zu OBS");

    await check("Unbekannter Token: 404 ohne Hinweis, wie jede falsche Adresse", async () => {
        const b = await signedIn();
        const wrong = await b.get(`/api/overlay/${"x".repeat(43)}/events`);
        const nowhere = await b.get("/api/gibt-es-nicht");

        assert.deepEqual([wrong.statusCode, wrong.body], [nowhere.statusCode, nowhere.body]);
        assert.equal((await b.get("/api/overlay/kurz/events")).statusCode, 404);
    });

    await check("Nach dem Verbinden kommt genau ein Zustand und kein altes Ereignis", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        emitEvent("1001", { kind: "up", playlist: "2v2", before: skill({ tier: 16 }), after: skill(), at: 1 });
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length > 0);
        await new Promise((resolve) => setTimeout(resolve, 60));
        line.close();

        assert.deepEqual(line.messages.map((one) => one.event), ["state"]);
        const state = line.messages[0].data as IOverlayState;
        assert.deepEqual([state.visible, state.card, state.shown, state.fixed, state.fx], [true, "band", "2v2", false, { up: true, down: true }]);
        assert.deepEqual(state.ranks["2v2"], rankView(skill()));
        assert.deepEqual([state.session["2v2"].wins, state.session["2v2"].today, state.ranks["1v1"]], [1, 8, null]);
        assert.equal(line.headers["cache-control"], "no-store");
        assert.equal(line.headers["access-control-allow-origin"], undefined);
    });

    await check("Karte wechseln kommt sofort an, Gleiches wird nicht noch einmal geschickt", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { card: "ring" });
        await until(() => line.messages.length === 2);
        publish("1001", "overview");
        await new Promise((resolve) => setTimeout(resolve, 60));
        line.close();

        assert.equal(line.messages.length, 2);
        assert.equal((line.messages[1].data as IOverlayState).card, "ring");
    });

    await check("Ausblenden, pausieren, Epic weg: unsichtbar, ohne Epic auch ohne Werte", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        const row = b.store.rows.get("1001")!;
        b.store.rows.set("1001", { ...row, epicId: null });
        publish("1001", "me");
        await until(() => line.messages.length === 2);
        line.close();

        const state = line.messages[1].data as IOverlayState;
        assert.deepEqual([state.visible, state.ranks["2v2"]], [false, null]);
    });

    await check("Offline zählt die alte Session nicht mehr mit", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        b.history.add("1001", { ranks: [{ skill: skill(), peak: 1, updatedAt: 5 }], sessions: [sessionRow({ id: 1, endedAt: 9 })], starts: { 1: { "2v2": 1292 } }, matches: [game({ sessionId: 1 })] });
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        line.close();

        const state = line.messages[0].data as IOverlayState;
        assert.deepEqual([state.visible, state.session["2v2"].wins, state.session["2v2"].today], [true, 0, null]);
    });

    await check("Live in einer anderen Kategorie blendet aus", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        b.tracked.live = live({ gameId: "509658" });
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        line.close();

        assert.equal((line.messages[0].data as IOverlayState).visible, false);
    });

    await check("Ereignisse kommen an, nur für die gezeigte Playlist und nur eingeschaltete", async () => {
        const b = await signedIn();
        const auto = await b.create();
        const fixed = await b.create();
        const quiet = await b.create();
        await b.send("PATCH", `/api/overlays/${fixed.id}`, undefined, { playlist: "1v1" });
        await b.send("PATCH", `/api/overlays/${quiet.id}`, undefined, { fxUp: false });
        const lines = [await sse(b.app, `/api/overlay/${b.token(auto)}/events`), await sse(b.app, `/api/overlay/${b.token(fixed)}/events`), await sse(b.app, `/api/overlay/${b.token(quiet)}/events`)];
        await until(() => lines.every((line) => line.messages.length === 1));

        emitEvent("1001", { kind: "win", playlist: "2v2", before: skill({ tier: 16 }), after: skill(), at: 7 });
        emitEvent("1001", { kind: "up", playlist: "2v2", before: skill({ tier: 16, division: 3, value: 58 }), after: skill({ division: 0 }), at: 7 });
        emitEvent("5555", { kind: "down", playlist: "2v2", before: skill(), after: skill(), at: 8 });
        await until(() => lines[0].messages.length === 3);
        await new Promise((resolve) => setTimeout(resolve, 40));
        for (const line of lines) line.close();

        const kinds = lines.map((line) => line.messages.slice(1).map((one) => (one.data as IOverlayEvent).kind));
        assert.deepEqual(kinds, [["win", "up"], [], ["win"]]);
        const up = lines[0].messages[2].data as IOverlayEvent;
        assert.deepEqual([lines[0].messages[2].event, up.from?.tier, up.to.tier, up.playlist, up.at], ["event", 16, 17, "2v2", 7]);
    });

    section("In OBS ausprobieren");

    const shownState = (own: ISkill | null): IOverlayState => ({
        visible: true,
        card: "band",
        own: null,
        shown: "2v2",
        fixed: false,
        ranks: { "1v1": null, "2v2": rankView(own), "3v3": null },
        peaks: { "1v1": null, "2v2": null, "3v3": null },
        session: { "1v1": EMPTY_STATS, "2v2": EMPTY_STATS, "3v3": EMPTY_STATS },
        fx: { up: true, down: true },
    });
    const brief = (event: IOverlayEvent) => [event.kind, event.playlist, event.from?.name ?? null, event.to.name, event.to.mmr, event.at];

    await check("Aufstieg auf den eigenen Rang, Abstieg auf den darunter, Sieg und Niederlage mit dem eigenen", () => {
        const state = shownState(skill());

        assert.deepEqual(brief(testEvent("up", state, 9)), ["up", "2v2", "Champion I", "Champion II", 1300, 9]);
        assert.deepEqual(brief(testEvent("down", state, 9)), ["down", "2v2", "Champion II", "Champion I", null, 9]);
        assert.deepEqual(brief(testEvent("win", state, 9)), ["win", "2v2", "Champion II", "Champion II", 1300, 9]);
        assert.equal(testEvent("loss", state, 9).kind, "loss");
        assert.deepEqual(brief(testEvent("win", state, 9, "1v1")), ["win", "1v1", "Champion I", "Champion I", null, 9], "ein Baustein mit fester Playlist probiert seine aus");
        assert.deepEqual([testEvent("down", state, 9).to.family, testEvent("up", shownState(skill({ tier: 16 })), 9).from?.family], ["champion", "diamond"]);
    });

    await check("Ohne Rang, in der Platzierung und ganz unten: ein Beispiel", () => {
        for (const own of [null, skill({ placement: 5 }), skill({ tier: 1 })]) {
            assert.deepEqual(brief(testEvent("up", shownState(own), 1)).slice(2, 5), ["Diamant III", "Champion I", null]);
            assert.deepEqual(brief(testEvent("down", shownState(own), 1)).slice(2, 5), ["Champion I", "Diamant III", null]);
        }
        assert.equal(testEvent("down", shownState(skill({ tier: 2 })), 1).to.name, "Bronze I");
        assert.equal(testEvent("up", shownState(skill({ tier: 22 })), 1).to.name, "Supersonic Legend");
    });

    await check("Nur das getestete Overlay spielt, auch mit ausgeschalteten Schaltern, und nichts bleibt", async () => {
        const b = await signedIn();
        const [one, other] = [await b.create(), await b.create()];
        await b.send("PATCH", `/api/overlays/${one.id}`, undefined, { fxUp: false });
        const test = async (id: number, kind: unknown) => b.send("POST", `/api/overlays/${id}/test`, undefined, { kind });
        const closed = (await test(one.id, "up")).json() as { obs: string; event: IOverlayEvent };
        assert.deepEqual([closed.obs, closed.event.kind, closed.event.playlist, closed.event.to.name], ["closed", "up", "2v2", "Champion II"], "mit dem Ereignis für die Vorschau");

        const lines = [await sse(b.app, `/api/overlay/${b.token(one)}/events`), await sse(b.app, `/api/overlay/${b.token(other)}/events`)];
        await until(() => lines.every((line) => line.messages.length === 1));
        forget("1001");
        for (const kind of ["up", "down", "win", "loss"]) assert.equal((await test(one.id, kind)).json().obs, "played");
        await until(() => lines[0].messages.length === 5);
        await new Promise((resolve) => setTimeout(resolve, 40));
        for (const line of lines) line.close();

        assert.deepEqual(lines[0].messages.slice(1).map((one) => [one.event, (one.data as IOverlayEvent).kind]), [["event", "up"], ["event", "down"], ["event", "win"], ["event", "loss"]]);
        assert.equal(lines[1].messages.length, 1);
        assert.deepEqual(recent("1001"), [], "nicht in der Aktivität");
    });

    await check("Offline nimmt der Test die Playlist, die auch OBS zeigt, nicht die letzte gespielte", async () => {
        const b = await signedIn();
        b.history.add("1001", {
            ranks: [
                { skill: skill({ playlist: "1v1", matches: 3 }), peak: 1331, updatedAt: 5 },
                { skill: skill({ matches: 80 }), peak: 1331, updatedAt: 5 },
            ],
            sessions: [sessionRow({ id: 1, startedAt: 1, endedAt: 2 })],
            starts: {},
            matches: [game({ sessionId: 1, playlist: "1v1" })],
        });
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        const { event } = (await b.send("POST", `/api/overlays/${overlay.id}/test`, undefined, { kind: "up" })).json() as { event: IOverlayEvent };
        await until(() => line.messages.length === 2);
        line.close();

        assert.equal((line.messages[0].data as IOverlayState).shown, "2v2");
        assert.deepEqual([event.playlist, (line.messages[1].data as IOverlayEvent).playlist], ["2v2", "2v2"]);
    });

    await check("Ausgeblendet: gesagt statt gespielt", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { visible: false });
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        assert.equal((await b.send("POST", `/api/overlays/${overlay.id}/test`, undefined, { kind: "up" })).json().obs, "hidden");
        await new Promise((resolve) => setTimeout(resolve, 40));
        line.close();
        assert.equal(line.messages.length, 1);
    });

    await check("Unbekannte Art 400, fremdes Overlay 404, ohne Sitzung 401", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const test = async (id: number, kind: unknown) => (await b.send("POST", `/api/overlays/${id}/test`, undefined, { kind })).statusCode;

        assert.deepEqual([await test(overlay.id, "tanz"), await test(overlay.id, undefined), await test(999, "up")], [400, 400, 404]);
        assert.equal((await (await browser()).send("POST", `/api/overlays/${overlay.id}/test`, undefined, { kind: "up" })).statusCode, 401);
    });

    await check("Sechste Verbindung: 429, nach dem Schließen geht es wieder", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const path = `/api/overlay/${b.token(overlay)}/events`;
        const lines = [];
        for (let index = 0; index < LIMITS.overlayConnections; index++) lines.push(await sse(b.app, path));

        assert.equal((await b.get(path)).statusCode, 429);
        lines[0].close();
        await until(() => b.app.overlays.count(overlay.id) === LIMITS.overlayConnections - 1);
        const again = await sse(b.app, path);
        assert.equal(again.status, 200);
        for (const line of [...lines, again]) line.close();
    });

    await check("Trennt OBS, während die Datenbank noch sucht, bleibt keine tote Leitung", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const path = `/api/overlay/${b.token(overlay)}/events`;
        // Öffnet die Pipe.
        (await sse(b.app, path)).close();
        await until(() => b.app.overlays.count(overlay.id) === 0);

        let go = (): void => undefined;
        b.history.hold = new Promise((resolve) => (go = resolve));
        const requests = Array.from({ length: LIMITS.overlayConnections }, () => {
            const request = get({ socketPath: b.app.server.address() as string, path, agent: false });
            request.on("error", () => undefined);

            return request;
        });
        await new Promise((resolve) => setTimeout(resolve, 60));
        for (const request of requests) request.destroy();
        await new Promise((resolve) => setTimeout(resolve, 60));
        go();
        b.history.hold = null;
        await new Promise((resolve) => setTimeout(resolve, 60));

        assert.equal(b.app.overlays.count(overlay.id), 0);
        const line = await sse(b.app, path);
        assert.equal(line.status, 200);
        line.close();
    });

    await check("Jede Nachricht trägt die Uhrzeit des Servers, damit das Overlay Altes erkennt", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        b.clock.now += 5000;
        emitEvent("1001", { kind: "win", playlist: "2v2", before: skill(), after: skill({ value: 61 }), at: b.clock.now });
        await until(() => line.messages.length === 2);

        assert.deepEqual(line.ids, [b.clock.now - 5000, b.clock.now]);
        line.close();
    });

    await check("In OBS: verbunden steht in der Liste, im Konto und einmal in der Aktivität", async () => {
        forget("1001");
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);

        assert.equal((await b.list())[0].connected, true);
        assert.equal((await b.get("/api/me")).json().setup.obs, true);
        assert.deepEqual(recent("1001").map((one) => [one.kind, one.title]), [["overlay", "Overlay „Band“ verbunden"]]);

        line.close();
        await until(() => b.app.overlays.count(overlay.id) === 0);
        assert.equal((await b.list())[0].connected, false);
        assert.equal((await b.get("/api/me")).json().setup.obs, false);

        // Neu verbinden (Szenenwechsel in OBS) füllt die Aktivität nicht.
        const again = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => again.messages.length === 1);
        again.close();
        assert.equal(recent("1001").length, 1);
        forget("1001");
    });

    await check("Neuer Link trennt alte Verbindungen, der alte Token gilt nicht mehr", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        const fresh = (await b.send("POST", `/api/overlays/${overlay.id}/token`)).json() as IOverlay;
        await until(() => line.ended);

        assert.notEqual(fresh.link, overlay.link);
        assert.equal((await b.get(`/api/overlay/${b.token(overlay)}/events`)).statusCode, 404);
        assert.equal((await b.list())[0].link, fresh.link);
    });

    await check("Löschen trennt die Verbindung", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        await b.send("DELETE", `/api/overlays/${overlay.id}`);
        await until(() => line.ended);
    });

    await check("Konto löschen trennt alle Overlays", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);
        await b.send("DELETE", "/api/me");
        // Gleich danach kommt noch etwas: Auf der beendeten Leitung darf das den Server nicht beenden.
        publish("1001", "overview");
        emitEvent("1001", { kind: "win", playlist: "2v2", before: skill(), after: skill({ value: 61 }), at: 1 });
        await until(() => line.ended);
    });

    await check("Fällt die Datenbank weg, bleibt die Leitung offen und die Karte stehen, kein Token im Log", async () => {
        const b = await signedIn();
        const overlay = await b.create();
        const line = await sse(b.app, `/api/overlay/${b.token(overlay)}/events`);
        await until(() => line.messages.length === 1);

        const logs: string[] = [];
        const original = console.error;
        console.error = (...parts: unknown[]) => void logs.push(parts.join(" "));
        b.overlays.broken = true;

        try {
            publish("1001", "overview");
            await new Promise((resolve) => setTimeout(resolve, 60));
            assert.equal(line.ended, false);
            assert.equal(line.messages.length, 1);
            assert.equal((await b.get(`/api/overlay/${b.token(overlay)}/events`)).statusCode, 503);
        } finally {
            console.error = original;
            b.overlays.broken = false;
        }

        assert.ok(!logs.join("\n").includes(b.token(overlay)), logs.join("\n"));

        publish("1001", "overview");
        await b.send("PATCH", `/api/overlays/${overlay.id}`, undefined, { card: "plain" });
        await until(() => line.messages.length === 2);
        line.close();
    });
}

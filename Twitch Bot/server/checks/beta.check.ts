import assert from "node:assert/strict";
import type { IAuthState, IMe } from "../../shared/api.ts";
import { enter, hasAccess, isAllowed, isBlocked, judge, type IMember } from "../auth/access.ts";
import { applySettings, createBeta, readSettings, type IBeat, type IBetaLoad, type IRawSettings } from "../beta.ts";
import { onTopic } from "../events.ts";
import { ADJUSTABLE, LIMITS, limits } from "../limits.ts";
import { BETA_TESTER, CookieJar, browser, makeConfig, streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

const ME = "222222222222222222";
const member = (roles: readonly string[] | null): IMember => ({ id: ME, name: "Mecry", avatar: null, roles });
const allowed = { kind: "allowed", discordId: ME, twitchId: null } as const;
const blocked = { kind: "blocked", discordId: ME, twitchId: null } as const;

const raw = (change: Partial<IRawSettings> = {}): IRawSettings => ({ mode: "closed", seats: 30, roles: JSON.stringify([{ id: BETA_TESTER, name: "Beta Tester" }]), limits: JSON.stringify({ overlays: 3 }), ...change });

/** Grenzen sind für alle dieselben, deshalb danach zurück. */
async function keepLimits(run: () => void | Promise<void>): Promise<void> {
    const before = { ...LIMITS };

    try {
        await run();
    } finally {
        Object.assign(LIMITS, before);
    }
}

export async function checkBeta(): Promise<void> {
    section("Wer darf hinein");

    const { beta } = makeConfig();

    await check("Von Hand freigegeben: auch ohne Rolle und ohne Server", () => {
        const open = { ...beta, people: [allowed] };

        assert.deepEqual(judge(member([]), open), { ok: true, role: "von Hand" });
        assert.deepEqual(judge(member(null), open), { ok: true, role: "von Hand" });
        assert.deepEqual(judge(member([BETA_TESTER]), open), { ok: true, role: "Beta Tester" }, "die Rolle wird genannt, wenn sie da ist");
        assert.deepEqual(judge({ ...member([]), id: "3" }, open), { ok: false, reason: "role" });
    });

    await check("Gesperrt schlägt Rolle und Freigabe", () => {
        assert.deepEqual(judge(member([BETA_TESTER]), { ...beta, people: [blocked] }), { ok: false, reason: "blocked" });
        assert.deepEqual(judge(member([BETA_TESTER]), { ...beta, people: [allowed, blocked] }), { ok: false, reason: "blocked" });
        assert.deepEqual(judge({ ...member([BETA_TESTER]), id: "3" }, { ...beta, people: [blocked] }), { ok: true, role: "Beta Tester" }, "nur diese Person");
        assert.equal(hasAccess(streamer(), { beta: { ...beta, people: [blocked] } }), false);
        assert.equal(hasAccess(streamer(), { beta: { ...beta, mode: "open", people: [blocked] } }), false, "auch wenn alle dürfen");
        assert.equal(hasAccess(streamer(), { beta: { ...beta, people: [{ kind: "blocked", discordId: null, twitchId: "1001" }] } }), false, "über den Kanal");
        assert.equal(hasAccess(streamer({ discordId: null }), { beta: { ...beta, people: [blocked] } }), true, "ohne Kennung trifft die Sperre niemanden zufällig");
        assert.equal(isBlocked({ ...beta, people: [{ kind: "blocked", discordId: null, twitchId: null }] }, null, "1001"), false);
    });

    await check("Angehalten schlägt Freigabe und offene Beta", () => {
        for (const change of [{}, { people: [allowed] }, { mode: "open" as const }]) assert.equal(hasAccess(streamer({ heldAt: 5 }), { beta: { ...beta, ...change } }), false);
    });

    await check("Von Hand freigegeben bleibt drin, auch wenn die Rolle fehlt und das Nachprüfen schon pausiert hat", () => {
        assert.equal(hasAccess(streamer({ accessOk: false, pausedAt: 5 }), { beta: { ...beta, people: [allowed] } }), true);
        assert.equal(isAllowed({ ...beta, people: [allowed] }, ME), true);
        assert.equal(isAllowed({ ...beta, people: [allowed] }, null), false);
        assert.equal(isAllowed({ ...beta, people: [{ kind: "allowed", discordId: null, twitchId: null }] }, null), false);
    });

    await check("Keine Rolle eingestellt lässt niemanden hinein", () => {
        assert.deepEqual(judge(member([BETA_TESTER]), { ...beta, roles: [] }), { ok: false, reason: "role" });
        assert.deepEqual(judge(member([""]), { ...beta, roles: [] }), { ok: false, reason: "role" });
    });

    await check("Geschlossen: Wer drin ist, bleibt, sonst niemand, auch nicht von Hand", () => {
        const locked = { ...beta, mode: "locked" as const };

        assert.equal(hasAccess(streamer(), { beta: locked }), true);
        assert.deepEqual(enter(member([BETA_TESTER]), null, locked), { ok: false, reason: "closed" });
        assert.deepEqual(enter(member([]), null, { ...locked, people: [allowed] }), { ok: false, reason: "closed" });
        assert.deepEqual(enter(member([BETA_TESTER]), streamer(), locked), { ok: true, role: "Beta Tester" });
        assert.deepEqual(enter(member([]), streamer(), locked), { ok: false, reason: "role" });
    });

    await check("Der erste Grund zählt: gesperrt, angehalten, dann der Rest", () => {
        assert.deepEqual(enter(member(null), streamer({ heldAt: 5 }), { ...beta, people: [blocked] }), { ok: false, reason: "blocked" });
        assert.deepEqual(enter(member(null), streamer({ heldAt: 5 }), beta), { ok: false, reason: "held" });
        assert.deepEqual(enter(member(null), streamer(), beta), { ok: false, reason: "guild" });
    });

    section("Einstellungen aus dem Admin Dashboard");

    await check("Gelesen wird nur, was passt, Unlesbares lässt den alten Stand", () => {
        assert.deepEqual(readSettings(raw()), { mode: "closed", seats: 30, roles: [{ id: BETA_TESTER, name: "Beta Tester" }], limits: { overlays: 3 } });
        assert.deepEqual(readSettings(raw({ roles: "[]" }))?.roles, []);
        for (const bad of [raw({ mode: "offen" }), raw({ seats: 0 }), raw({ seats: 501 }), raw({ roles: "{" }), raw({ roles: "{}" }), raw({ roles: '[{"id":"1","name":"x"}]' }), raw({ limits: "[" }), raw({ limits: "null" })]) assert.equal(readSettings(bad), null, JSON.stringify(bad));
    });

    await check("Grenzen außerhalb des Erlaubten und unbekannte zählen nicht", () => {
        assert.deepEqual(readSettings(raw({ limits: JSON.stringify({ overlays: 0, timers: 9999, cards: 2.5, commands: 80, requestsPerMinute: 1, __proto__: 1 }) }))?.limits, { commands: 80 });
        for (const [key, [min, max]] of Object.entries(ADJUSTABLE)) assert.ok(min <= LIMITS[key as keyof typeof ADJUSTABLE] && LIMITS[key as keyof typeof ADJUSTABLE] <= max, key);
    });

    await check("Anwenden: Art, Plätze, Rollen, Grenzen. Fehlt die Zeile wieder, gilt der Anfang", () =>
        keepLimits(() => {
            const config = makeConfig();
            const start = { ...config.beta, limits: limits() };

            assert.equal(applySettings(config, start, readSettings(raw({ mode: "locked" }))), true);
            assert.deepEqual([config.beta.mode, config.beta.seats, config.beta.roles.length, LIMITS.overlays, LIMITS.timers], ["locked", 30, 1, 3, start.limits.timers]);
            assert.equal(applySettings(config, start, readSettings(raw({ mode: "locked" }))), false, "nichts Neues");
            assert.equal(applySettings(config, start, readSettings(raw({ mode: "locked", limits: "{}" }))), false, "Grenzen ändern keinen Zugang");
            assert.equal(LIMITS.overlays, start.limits.overlays);
            assert.equal(applySettings(config, start, null), true);
            assert.deepEqual([config.beta.mode, config.beta.seats, config.beta.roles.length], ["closed", 20, 3]);
        }));

    section("Alle 15 Sekunden nachsehen");

    function ticking() {
        const config = makeConfig();
        const state = { load: { settings: null, people: [], held: new Map() } as IBetaLoad, broken: false, rechecks: 0, beats: [] as IBeat[], now: 1000 };
        const heard: string[] = [];
        const stop = onTopic((userId, topic) => void heard.push(`${userId} ${topic}`));
        const beta = createBeta(config, {
            now: () => state.now,
            load: async () => {
                if (state.broken) throw new Error("weg");

                return state.load;
            },
            beat: async (beat) => void state.beats.push(beat),
            info: () => ({ botLogin: "ballcambot", twitchOk: true, primeOk: null, mods: ["1001"] }),
            recheck: () => void state.rechecks++,
            log: () => undefined,
        });

        return { config, state, heard, beta, stop };
    }

    await check("Der Start scheitert, wenn sich die Einstellungen nicht lesen lassen, sonst gälte keine Sperre", async () => {
        const t = ticking();
        t.state.broken = true;
        await assert.rejects(t.beta.start(), /weg/);
        t.state.broken = false;
        t.state.load = { ...t.state.load, people: [blocked] };
        await t.beta.start();
        t.stop();
        assert.deepEqual(t.config.beta.people, [blocked]);
    });

    await check("Hat sich, während Ballcam aus war, geändert, wer darf, prüft es beim Start alle nach", async () => {
        const first = ticking();
        first.state.load = { ...first.state.load, people: [allowed] };
        await first.beta.start();
        const mark = first.state.beats[0].settings.mark;
        first.stop();
        assert.match(mark, /^[0-9a-f]{16}$/);

        for (const [people, rechecks] of [[[allowed], 0], [[], 1], [[blocked], 1]] as const) {
            const t = ticking();
            t.state.load = { ...t.state.load, people, mark };
            await t.beta.start();
            t.stop();
            assert.equal(t.state.rechecks, rechecks, JSON.stringify(people));
        }

        const fresh = ticking();
        await fresh.beta.start();
        fresh.stop();
        assert.equal(fresh.state.rechecks, 0, "beim allerersten Start gibt es nichts zu vergleichen");
    });

    await check("Der erste Blick meldet nichts, danach jede Änderung", async () => {
        const t = ticking();
        t.state.load = { settings: null, people: [], held: new Map([["1", null], ["2", null]]) };
        await t.beta.tick();
        await t.beta.tick();
        assert.deepEqual([t.heard, t.state.rechecks], [[], 0]);

        t.state.load = { ...t.state.load, people: [blocked] };
        await t.beta.tick();
        t.stop();
        assert.deepEqual(t.heard, ["1 me", "2 me"]);
        assert.deepEqual([t.config.beta.people, t.state.rechecks], [[blocked], 1], "wer die Freigabe verliert, wird gleich nachgeprüft");
    });

    await check("Angehalten, fortgesetzt, gelöscht: nur die eine Person", async () => {
        const t = ticking();
        const hold = (at: number | null) => ({ ...t.state.load, held: new Map([["1", null], ["2", at]]) });
        t.state.load = hold(null);
        await t.beta.tick();
        t.state.load = hold(5);
        await t.beta.tick();
        t.state.load = hold(null);
        await t.beta.tick();
        assert.deepEqual([t.heard, t.state.rechecks], [["2 me", "2 me"], 0]);

        t.state.load = { ...t.state.load, held: new Map([["1", null]]) };
        await t.beta.tick();
        t.stop();
        assert.deepEqual(t.heard.slice(2).sort(), ["2 commands", "2 me", "2 timers"], "gelöscht im Admin Dashboard");
    });

    await check("Neue Grenzen melden sich bei allen, ohne nachzuprüfen", () =>
        keepLimits(async () => {
            const t = ticking();
            t.state.load = { settings: raw(), people: [], held: new Map([["1", null]]) };
            await t.beta.tick();
            t.state.load = { ...t.state.load, settings: raw({ limits: JSON.stringify({ overlays: 9 }) }) };
            await t.beta.tick();
            t.stop();
            assert.deepEqual([t.heard, t.state.rechecks, LIMITS.overlays], [["1 me"], 0, 9]);
        }));

    await check("Ist die Datenbank weg, gilt der letzte Stand", async () => {
        const t = ticking();
        t.state.load = { settings: raw({ mode: "locked" }), people: [blocked], held: new Map([["1", null]]) };
        await keepLimits(async () => {
            await t.beta.tick();
            t.state.broken = true;
            await t.beta.tick();
        });
        t.stop();
        assert.deepEqual([t.config.beta.mode, t.config.beta.people], ["locked", [blocked]]);
    });

    await check("Der Herzschlag nennt, was gerade gilt, und keine Geheimnisse", async () => {
        const t = ticking();
        await t.beta.tick();
        t.state.now = 16_000;
        await t.beta.tick();
        t.stop();
        const [first, second] = t.state.beats;

        assert.deepEqual([first.at, first.startedAt, second.at, second.startedAt], [1000, 1000, 16_000, 1000]);
        assert.deepEqual([first.botLogin, first.twitchOk, first.primeOk, first.mods], ["ballcambot", true, null, ["1001"]]);
        assert.deepEqual(Object.keys(first.settings).sort(), ["guildId", "limits", "mark", "mode", "roles", "seats"]);
        assert.match(first.version, /^\d+\.\d+\.\d+$/);
        assert.ok(!JSON.stringify(first).includes("secret"));
    });

    section("Anmelden mit Sperre, Pause und geschlossener Beta");

    const signIn = async (b: Awaited<ReturnType<typeof browser>>): Promise<void> => {
        await b.through("discord");
        await b.through("twitch");
    };

    await check("Gesperrt: Auskunft schon nach Discord, Twitch geht nicht", async () => {
        const b = await browser();
        b.config.beta.people = [blocked];
        await b.through("discord");

        assert.deepEqual([(await b.state()).step, (await b.state()).problem], ["discord", "blocked"]);
        assert.equal((await b.get("/api/auth/twitch")).headers.location, "/");
        assert.equal(b.store.rows.size, 0);
    });

    await check("Gesperrter Kanal mit anderem Discord-Konto kommt nicht hinein", async () => {
        const b = await browser();
        b.config.beta.people = [{ kind: "blocked", discordId: null, twitchId: "1001" }];
        await b.through("discord");

        assert.equal((await b.through("twitch")).headers.location, "/?hinweis=blocked");
        assert.equal(b.store.rows.size, 0);
        assert.equal((await b.get("/api/me")).statusCode, 401);
    });

    await check("Gesperrt während der Sitzung: sofort draußen", async () => {
        const b = await browser();
        await signIn(b);
        assert.equal((await b.get("/api/me")).statusCode, 200);
        b.config.beta.people = [blocked];

        assert.deepEqual([(await b.get("/api/me")).statusCode, (await b.get("/api/overlays")).json().code], [403, "paused"]);
    });

    await check("Angehalten: Auskunft nach Discord, der Schlüssel von Discord bleibt gültig", async () => {
        const b = await browser();
        b.store.rows.set("1001", streamer({ heldAt: 5 }));
        await b.through("discord");

        assert.equal((await b.state()).problem, "held");
        assert.ok(!b.web.calls.includes("POST https://discord.com/api/v10/oauth2/token/revoke"), "sonst scheitert das Nachprüfen nach dem Fortsetzen");
        assert.equal(b.store.rows.get("1001")?.heldAt, 5);
    });

    await check("Von Hand freigegeben: hinein ohne Rolle, mit „von Hand“ als Zugang", async () => {
        const b = await browser();
        b.web.discord.roles = [];
        b.config.beta.people = [allowed];
        await signIn(b);

        assert.equal((await b.get("/api/me")).statusCode, 200);
        assert.equal(b.store.rows.get("1001")?.accessRole, "von Hand");
    });

    await check("Geschlossen: Neue nicht, Vorhandene schon", async () => {
        const b = await browser();
        b.config.beta.mode = "locked";
        await b.through("discord");
        assert.equal((await b.state()).problem, "closed");

        b.store.rows.set("1001", streamer());
        await signIn(b);
        assert.equal((await b.get("/api/me")).statusCode, 200);
    });

    await check("Geschlossen zwischen Discord und Twitch: trotzdem nicht hinein", async () => {
        const b = await browser();
        await b.through("discord");
        b.config.beta.mode = "locked";

        assert.equal((await b.through("twitch")).headers.location, "/?hinweis=closed");
        assert.equal(b.store.rows.size, 0);
    });

    await check("Offen: ohne Discord, aber nicht für Gesperrte, und die Plätze zählen", async () => {
        const b = await browser();
        b.config.beta.mode = "open";
        assert.deepEqual([(await b.state()).beta, (await b.state()).step], [false, "twitch"]);
        await b.through("twitch");
        assert.equal((await b.get("/api/me")).statusCode, 200);

        const c = await browser();
        c.config.beta.mode = "open";
        c.config.beta.people = [{ kind: "blocked", discordId: null, twitchId: "1001" }];
        assert.equal((await c.through("twitch")).headers.location, "/?hinweis=blocked");

        const d = await browser();
        d.config.beta.mode = "open";
        d.config.beta.seats = 1;
        d.store.rows.set("5", streamer({ userId: "5" }));
        assert.equal((await d.through("twitch")).headers.location, "/?hinweis=full");
    });

    await check("Ändert sich zwischen Discord und Twitch, wer darf, beginnt die Anmeldung von vorn", async () => {
        const b = await browser();
        await b.through("discord");
        const there = await b.get("/api/auth/twitch");
        const state = new URL(String(there.headers.location)).searchParams.get("state");
        b.config.beta.roles = b.config.beta.roles.filter((one) => one.id !== BETA_TESTER);

        assert.equal((await b.state()).step, "discord");
        assert.equal((await b.get(`/api/auth/twitch/callback?code=abc&state=${state}`)).headers.location, "/?hinweis=cancelled");
        assert.equal((await b.get("/api/auth/twitch")).headers.location, "/");
        assert.equal(b.store.rows.size, 0);
    });

    await check("Wer aus einer offenen Sitzung fliegt, sieht den Grund, auch bei offener Beta", async () => {
        for (const [change, problem] of [["blocked", "blocked"], ["held", "held"], ["paused", "paused"], ["open", "held"]] as const) {
            const b = await browser();
            await signIn(b);
            if (change === "blocked") b.config.beta.people = [blocked];
            else if (change === "paused") b.store.rows.set("1001", { ...b.store.rows.get("1001")!, accessOk: false, pausedAt: 5 });
            else b.store.rows.set("1001", { ...b.store.rows.get("1001")!, heldAt: 5 });
            if (change === "open") b.config.beta.mode = "open";

            assert.deepEqual([(await b.state()).step === "in", (await b.state()).problem], [false, problem], change);
        }
    });

    await check("Geschlossen: Wer ohne Discord dabei ist, meldet sich mit Twitch an, sonst niemand", async () => {
        const b = await browser();
        b.config.beta.mode = "locked";
        b.store.rows.set("1001", streamer({ discordId: null }));
        assert.equal((await b.state()).locked, true);
        assert.match(String((await b.get("/api/auth/twitch")).headers.location), /^https:\/\/id\.twitch\.tv\//);
        assert.equal((await b.through("twitch")).headers.location, "/");
        assert.equal((await b.get("/api/me")).statusCode, 200);

        for (const known of [null, streamer(), streamer({ discordId: null, accessOk: false, pausedAt: 5 })]) {
            const c = await browser();
            c.config.beta.mode = "locked";
            if (known) c.store.rows.set("1001", known);
            assert.equal((await c.through("twitch")).headers.location, "/?hinweis=closed", JSON.stringify(known));
            assert.equal((await c.get("/api/me")).statusCode === 200, false);
        }

        const d = await browser();
        assert.equal((await d.get("/api/auth/twitch")).headers.location, "/", "bei Closed Beta nur nach Discord");
        assert.equal((await d.state()).locked, false);
    });

    await check("Grenzen stehen in /api/me und gelten sofort", () =>
        keepLimits(async () => {
            const b = await browser();
            await signIn(b);
            assert.deepEqual(((await b.get("/api/me")).json() as IMe).limits, limits());
            await b.send("POST", "/api/overlays", undefined, { card: "band" });
            await b.send("POST", "/api/overlays", undefined, { card: "band" });
            LIMITS.overlays = 1;

            assert.equal((await b.send("POST", "/api/overlays", undefined, { card: "band" })).statusCode, 409);
            assert.equal(((await b.get("/api/overlays")).json() as unknown[]).length, 2, "was schon da ist, bleibt");
        }));

    section("Das eigene Konto löschen, auch ohne Zugang");

    const account = async (b: Awaited<ReturnType<typeof browser>>): Promise<string | null> => ((await b.state()) as IAuthState).account;

    await check("Ohne Rolle: nach Discord steht das Konto da und lässt sich löschen", async () => {
        const b = await browser();
        b.store.rows.set("1001", streamer({ accessOk: false, pausedAt: 5 }));
        b.web.discord.roles = [];
        await b.through("discord");
        assert.equal(await account(b), "MecryTv");

        assert.equal((await b.send("DELETE", "/api/auth/account", null)).statusCode, 403, "nur von der eigenen Seite");
        assert.equal((await b.send("DELETE", "/api/auth/account")).statusCode, 200);
        assert.equal(b.store.rows.size, 0);
        assert.equal(await account(b), null);
        assert.deepEqual([(await b.state()).problem, (await b.state()).discord], [null, null], "kein Hinweis auf ein Konto, das es nicht mehr gibt");
        assert.equal((await b.send("DELETE", "/api/auth/account")).statusCode, 404);
    });

    await check("Gesperrt, angehalten und pausiert mit offener Sitzung: auch", async () => {
        for (const change of ["blocked", "held", "paused"]) {
            const b = await browser();
            await signIn(b);
            if (change === "blocked") b.config.beta.people = [blocked];
            else b.store.rows.set("1001", { ...b.store.rows.get("1001")!, ...(change === "held" ? { heldAt: 5 } : { accessOk: false, pausedAt: 5 }) });

            assert.equal(await account(b), "MecryTv", change);
            assert.equal((await b.send("DELETE", "/api/auth/account")).statusCode, 200, change);
            assert.equal(b.store.rows.size, 0, change);
        }
    });

    await check("Angehalten bei offener Beta: Twitch reicht, um das Konto zu löschen, und öffnet sonst nichts", async () => {
        const b = await browser();
        b.config.beta.mode = "open";
        b.store.rows.set("1001", streamer({ heldAt: 5, discordId: null }));

        assert.equal((await b.through("twitch")).headers.location, "/?hinweis=held");
        assert.equal((await b.get("/api/me")).statusCode, 403);
        assert.equal(await account(b), "MecryTv");
        assert.equal((await b.send("DELETE", "/api/auth/account")).statusCode, 200);
        assert.equal(b.store.rows.size, 0);
    });

    await check("Wer Zugang hat, löscht in den Einstellungen. Wer niemand ist, gar nicht", async () => {
        const b = await browser();
        await signIn(b);
        assert.equal(await account(b), null);
        assert.equal((await b.send("DELETE", "/api/auth/account")).statusCode, 404);
        assert.equal(b.store.rows.size, 1);

        const out = await browser();
        out.store.rows.set("1001", streamer());
        assert.equal((await out.send("DELETE", "/api/auth/account")).statusCode, 404);
        assert.equal(out.store.rows.size, 1);
    });

    await check("Ein fremdes Discord-Konto löscht nichts", async () => {
        const b = await browser();
        b.store.rows.set("1001", streamer({ accessOk: false, pausedAt: 5 }));
        b.web.discord.id = "333333333333333333";
        b.web.discord.roles = [];
        await b.through("discord");

        assert.equal(await account(b), null);
        assert.equal((await b.send("DELETE", "/api/auth/account")).statusCode, 404);
        assert.equal(b.store.rows.size, 1);
    });

    await check("Ist die Rolle wieder da, geht es mit Twitch weiter statt ans Löschen", async () => {
        const b = await browser();
        b.store.rows.set("1001", streamer({ accessOk: false, pausedAt: 5 }));
        await b.through("discord");

        assert.deepEqual([(await b.state()).step, await account(b)], ["twitch", null]);
    });

    await check("Mit gültiger Rolle, aber vor Twitch, wird nichts gelöscht", async () => {
        const b = await browser();
        b.store.rows.set("1001", streamer());
        await b.through("discord");

        assert.equal((await b.state()).step, "twitch");
        assert.equal((await b.send("DELETE", "/api/auth/account")).statusCode, 404);
        assert.equal((await b.get("/api/me", new CookieJar())).statusCode, 401);
        assert.equal(b.store.rows.size, 1);
    });
}

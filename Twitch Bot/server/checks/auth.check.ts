import assert from "node:assert/strict";
import type { IAuthState, IMe } from "../../shared/api.ts";
import { buildApp } from "../app.ts";
import type { IConfig } from "../config.ts";
import { CookieJar, MemoryStore, fakeWeb, makeConfig, streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

/** Ein Browser gegen den Server, mit nachgestelltem Discord und Twitch. */
async function browser(config: IConfig = makeConfig()) {
    const web = fakeWeb();
    const store = new MemoryStore();
    const clock = { now: 1_800_000_000_000 };
    const app = await buildApp(config, { fetch: web.fetch, streamers: store, now: () => clock.now });
    const jar = new CookieJar();

    const get = async (url: string, cookies = jar) => {
        const response = await app.inject({ url, headers: { cookie: cookies.header } });
        cookies.take(response.headers["set-cookie"]);

        return response;
    };
    const send = async (method: "POST" | "DELETE", url: string, origin: string | null = config.publicUrl) => {
        const response = await app.inject({ method, url, headers: { cookie: jar.header, ...(origin ? { origin } : {}) } });
        jar.take(response.headers["set-cookie"]);

        return response;
    };
    /** Zum Anbieter und mit Code zurück. */
    const through = async (provider: "discord" | "twitch", query = "") => {
        const there = await get(`/api/auth/${provider}${query}`);
        const state = new URL(String(there.headers.location)).searchParams.get("state");

        return get(`/api/auth/${provider}/callback?code=abc&state=${state}`);
    };
    const state = async () => (await get("/api/auth/state")).json() as IAuthState;

    return { web, store, clock, app, jar, get, send, through, state, config };
}

export async function checkAuth(): Promise<void> {
    section("Anmeldung");

    await check("Ohne alles: Schritt Discord, /api/me ist 401", async () => {
        const b = await browser();

        assert.deepEqual(await b.state(), { beta: true, step: "discord", discord: null, problem: null, inviteUrl: null, demo: false });
        assert.equal((await b.get("/api/me")).statusCode, 401);
    });

    await check("Zu Discord geht es mit identify und guilds.members.read, sonst nichts", async () => {
        const b = await browser();
        const url = new URL(String((await b.get("/api/auth/discord")).headers.location));

        assert.equal(url.origin + url.pathname, "https://discord.com/oauth2/authorize");
        assert.equal(url.searchParams.get("scope"), "identify guilds.members.read");
        assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:5178/api/auth/discord/callback");
    });

    await check("Zu Twitch geht es ohne Scopes, und erst nach Discord", async () => {
        const b = await browser();

        assert.equal((await b.get("/api/auth/twitch")).headers.location, "/");

        await b.through("discord");
        const url = new URL(String((await b.get("/api/auth/twitch")).headers.location));

        assert.equal(url.origin + url.pathname, "https://id.twitch.tv/oauth2/authorize");
        assert.equal(url.searchParams.get("scope"), "");
    });

    await check("Der ganze Weg: Discord, Twitch, angemeldet", async () => {
        const b = await browser();
        await b.through("discord");

        assert.deepEqual(await b.state(), { beta: true, step: "twitch", discord: { name: "Mecry", avatar: null, role: "Beta Tester" }, problem: null, inviteUrl: null, demo: false });
        assert.equal(b.store.rows.size, 0, "vor Twitch ist nichts gespeichert");

        const back = await b.through("twitch");
        const me = await b.get("/api/me");

        assert.equal(back.headers.location, "/");
        assert.equal(me.statusCode, 200);
        assert.equal((me.json() as IMe).name, "MecryTv");
        assert.equal((await b.state()).step, "in");
        assert.equal(b.store.rows.get("1001")?.discordId, "222222222222222222");
    });

    await check("Nach der Anmeldung geht es dorthin, wo man hinwollte, nie auf fremde Seiten", async () => {
        const b = await browser();
        await b.through("discord");
        assert.equal((await b.through("twitch", "?to=%2Fbefehle")).headers.location, "/befehle");

        const c = await browser();
        await c.through("discord");
        assert.equal((await c.through("twitch", "?to=%2F%2Fboese.test")).headers.location, "/");
    });

    await check("Das Twitch-Token wird widerrufen, der Discord-Schlüssel nur versiegelt gespeichert", async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");

        assert.ok(b.web.calls.includes("POST https://id.twitch.tv/oauth2/revoke"));
        const refresh = b.store.rows.get("1001")?.discordRefresh ?? "";
        assert.ok(refresh.length > 20 && !refresh.includes("discord-refresh"));
        assert.ok(!b.jar.header.includes("discord-refresh") && !b.jar.header.includes("twitch-access"));
    });

    await check("Nicht auf dem Server, keine Rolle, Discord weg: passende Auskunft, nichts gespeichert", async () => {
        const guild = await browser();
        guild.web.discord.roles = null;
        await guild.through("discord");
        assert.equal((await guild.state()).problem, "guild");
        assert.equal((await guild.state()).step, "discord");
        assert.equal((await guild.get("/api/auth/twitch")).headers.location, "/");

        const role = await browser();
        role.web.discord.roles = ["1"];
        await role.through("discord");
        assert.deepEqual([(await role.state()).problem, (await role.state()).discord?.name], ["role", "Mecry"]);

        const down = await browser();
        down.web.discord.status = 500;
        assert.equal((await down.through("discord")).headers.location, "/?hinweis=unavailable");

        for (const b of [guild, role, down]) assert.equal(b.store.rows.size, 0);
    });

    await check("Beim Anbieter abgebrochen", async () => {
        const b = await browser();
        const there = await b.get("/api/auth/discord");
        const state = new URL(String(there.headers.location)).searchParams.get("state");

        assert.equal((await b.get(`/api/auth/discord/callback?error=access_denied&state=${state}`)).headers.location, "/?hinweis=cancelled");
    });

    await check("Falscher, fremder oder schon benutzter state wird abgelehnt", async () => {
        const b = await browser();
        await b.get("/api/auth/discord");
        assert.equal((await b.get("/api/auth/discord/callback?code=abc&state=falsch")).headers.location, "/?hinweis=cancelled");

        const c = await browser();
        const there = await c.get("/api/auth/discord");
        const state = new URL(String(there.headers.location)).searchParams.get("state");
        const before = c.jar.copy();

        await c.get(`/api/auth/discord/callback?code=abc&state=${state}`);
        assert.equal((await c.get(`/api/auth/discord/callback?code=abc&state=${state}`, before)).headers.location, "/?hinweis=cancelled");

        const d = await browser();
        const discord = await d.get("/api/auth/discord");
        const cross = new URL(String(discord.headers.location)).searchParams.get("state");
        assert.equal((await d.get(`/api/auth/twitch/callback?code=abc&state=${cross}`)).headers.location, "/?hinweis=cancelled");
    });

    await check("Der Discord-Schritt gilt zehn Minuten, die Sitzung zwölf Stunden", async () => {
        const b = await browser();
        await b.through("discord");
        b.clock.now += 11 * 60_000;
        assert.equal((await b.state()).step, "discord");

        await b.through("discord");
        await b.through("twitch");
        b.clock.now += 12 * 3_600_000 + 1_000;
        assert.equal((await b.get("/api/me")).statusCode, 401);
    });

    await check("Ein Discord-Konto schaltet genau einen Kanal frei", async () => {
        const b = await browser();
        b.store.rows.set("5555", streamer({ userId: "5555", login: "anderer" }));
        await b.through("discord");

        assert.equal((await b.through("twitch")).headers.location, "/?hinweis=taken");
        assert.equal(b.store.rows.has("1001"), false);
        assert.equal((await b.get("/api/me")).statusCode, 401);
    });

    await check("Der 21. Streamer kommt nicht rein, ein vorhandener schon", async () => {
        const b = await browser();
        for (let index = 0; index < 20; index++) b.store.rows.set(`9${index}`, streamer({ userId: `9${index}`, discordId: `3${index}` }));
        await b.through("discord");
        assert.equal((await b.through("twitch")).headers.location, "/?hinweis=full");

        b.store.rows.delete("90");
        b.store.rows.set("1001", streamer());
        await b.through("discord");
        assert.equal((await b.through("twitch")).headers.location, "/");
    });

    await check("Umbenannt auf Twitch: dieselbe Zeile, neuer Name", async () => {
        const b = await browser();
        b.store.rows.set("1001", streamer({ epicId: "e".repeat(32) }));
        b.web.twitch = { id: "1001", login: "neuername", name: "NeuerName" };
        await b.through("discord");
        await b.through("twitch");

        assert.equal(b.store.rows.size, 1);
        assert.deepEqual([b.store.rows.get("1001")?.login, b.store.rows.get("1001")?.epicId], ["neuername", "e".repeat(32)]);
    });

    await check("Wieder freigegeben: die Pause endet mit der Anmeldung", async () => {
        const b = await browser();
        b.store.rows.set("1001", streamer({ accessOk: false, pausedAt: 5 }));
        await b.through("discord");
        await b.through("twitch");

        assert.deepEqual([b.store.rows.get("1001")?.accessOk, b.store.rows.get("1001")?.pausedAt], [true, null]);
    });

    await check("Pausiert während der Sitzung: 403 statt Daten", async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");
        b.store.rows.set("1001", streamer({ accessOk: false, pausedAt: 5 }));

        const me = await b.get("/api/me");
        assert.equal(me.statusCode, 403);
        assert.equal(me.json().code, "paused");
        assert.equal((await b.state()).step, "discord");
    });

    await check("Ohne Beta reicht Twitch", async () => {
        const b = await browser(makeConfig({ BETA: "0" }));
        assert.equal((await b.state()).step, "twitch");
        await b.through("twitch");
        assert.equal((await b.get("/api/me")).statusCode, 200);
        assert.equal(b.store.rows.get("1001")?.discordId, null);
    });

    await check("Abmelden beendet die Sitzung, auch für eine Kopie des Cookies", async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");
        const copy = b.jar.copy();

        assert.equal((await b.send("POST", "/api/auth/logout")).statusCode, 200);
        assert.equal((await b.get("/api/me")).statusCode, 401);
        assert.equal((await b.get("/api/me", copy)).statusCode, 401);
    });

    await check("Anderes Discord-Konto: der erste Schritt beginnt neu", async () => {
        const b = await browser();
        await b.through("discord");
        await b.send("POST", "/api/auth/forget");
        assert.equal((await b.state()).step, "discord");
    });

    await check("Konto löschen: nur von der eigenen Seite, Zeile weg, Discord widerrufen, abgemeldet", async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");

        assert.equal((await b.send("DELETE", "/api/me", null)).statusCode, 403);
        assert.equal(b.store.rows.size, 1);
        assert.equal((await b.send("DELETE", "/api/me")).statusCode, 200);
        assert.equal(b.store.rows.size, 0);
        assert.ok(b.web.calls.includes("POST https://discord.com/api/v10/oauth2/token/revoke"));
        assert.equal((await b.get("/api/me")).statusCode, 401);
    });

    await check("Twitch antwortet nicht: Hinweis statt Absturz", async () => {
        const b = await browser();
        await b.through("discord");
        b.web.twitchStatus = 503;
        assert.equal((await b.through("twitch")).headers.location, "/?hinweis=unavailable");
    });
}

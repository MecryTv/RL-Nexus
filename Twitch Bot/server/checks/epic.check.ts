import assert from "node:assert/strict";
import { authorizeUrl } from "../epic/login.ts";
import { browser, makeConfig, streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

async function signedIn() {
    const b = await browser();

    await b.through("discord");
    await b.through("twitch");

    return b;
}

const ID = "0123456789abcdef0123456789abcdef";

export async function checkEpic(): Promise<void> {
    section("Epic-Konto");

    await check("Zu Epic geht es mit basic_profile, sonst nichts, beim Wechsel mit neuer Anmeldung", () => {
        const config = makeConfig();
        const url = new URL(authorizeUrl(config, "nonce", false));

        assert.equal(url.origin + url.pathname, "https://www.epicgames.com/id/authorize");
        assert.equal(url.searchParams.get("client_id"), "check-epic-id");
        assert.equal(url.searchParams.get("scope"), "basic_profile");
        assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:5178/api/link/epic/callback");
        assert.equal(url.searchParams.get("prompt"), null);
        assert.equal(new URL(authorizeUrl(config, "nonce", true)).searchParams.get("prompt"), "login");
    });

    await check("Ohne Sitzung geht es zur Anmeldung, nicht zu Epic", async () => {
        const b = await browser();

        assert.equal((await b.get("/api/link/epic")).headers.location, "/?to=%2Feinstellungen");
        assert.equal((await b.get("/api/link/epic/callback?code=abc&state=x")).headers.location, "/?to=%2Feinstellungen");
        assert.ok(!b.web.calls.some((call) => call.includes("epicgames")));
    });

    await check("Ganzer Weg: Konto-ID klein geschrieben und Name gespeichert, der Zugang nicht", async () => {
        const b = await signedIn();
        b.web.epic = { id: ID.toUpperCase(), name: "  Mecry  ", status: 200 };
        const back = await b.through("epic");
        const row = b.store.rows.get("1001");

        assert.equal(back.headers.location, "/einstellungen?epic=ok");
        assert.deepEqual([row?.epicId, row?.epicName, row?.epicLinkedAt], [ID, "Mecry", b.clock.now]);
        assert.ok(!JSON.stringify(row).includes("epic-access"));
        assert.deepEqual(b.tracked.refreshed, ["1001"], "Ränge kommen sofort");
    });

    await check("Schon verbunden: Epic fragt neu nach der Anmeldung", async () => {
        const b = await signedIn();
        await b.through("epic");
        const again = new URL(String((await b.get("/api/link/epic")).headers.location));

        assert.equal(again.searchParams.get("prompt"), "login");
    });

    await check("state gilt einmal und nur für die Sitzung, die losgegangen ist", async () => {
        const b = await signedIn();
        const there = new URL(String((await b.get("/api/link/epic")).headers.location)).searchParams.get("state");
        const stolen = b.jar.copy();

        assert.equal((await b.get("/api/link/epic/callback?code=abc&state=falsch")).headers.location, "/einstellungen?epic=cancelled");
        assert.equal(b.store.rows.get("1001")?.epicId, null);

        // Derselbe state in einer anderen Sitzung desselben Browsers: neu angemeldet, also andere Kennung.
        await b.send("POST", "/api/auth/logout");
        await b.through("discord");
        await b.through("twitch");
        const mixed = b.jar.copy();
        for (const [name, value] of stolen.entries()) if (name === "bc_state") mixed.set(name, value);
        assert.equal((await b.get(`/api/link/epic/callback?code=abc&state=${there}`, mixed)).headers.location, "/einstellungen?epic=cancelled");
        assert.equal(b.store.rows.get("1001")?.epicId, null);

        const state = new URL(String((await b.get("/api/link/epic")).headers.location)).searchParams.get("state");
        const copy = b.jar.copy();
        assert.equal((await b.get(`/api/link/epic/callback?code=abc&state=${state}`)).headers.location, "/einstellungen?epic=ok");
        assert.equal((await b.get(`/api/link/epic/callback?code=abc&state=${state}`, copy)).headers.location, "/einstellungen?epic=cancelled");
    });

    await check("Ein state von Twitch gilt nicht für Epic", async () => {
        const b = await signedIn();
        await b.through("discord");
        const state = new URL(String((await b.get("/api/auth/twitch")).headers.location)).searchParams.get("state");

        assert.equal((await b.get(`/api/link/epic/callback?code=abc&state=${state}`)).headers.location, "/einstellungen?epic=cancelled");
        assert.equal(b.store.rows.get("1001")?.epicId, null);
    });

    await check("Sitzung auf dem Rückweg abgelaufen: Anmeldung, nichts verbunden", async () => {
        const b = await signedIn();
        const state = new URL(String((await b.get("/api/link/epic")).headers.location)).searchParams.get("state");
        b.clock.now += 13 * 60 * 60 * 1000;

        assert.equal((await b.get(`/api/link/epic/callback?code=abc&state=${state}`)).headers.location, "/?to=%2Feinstellungen");
        assert.equal(b.store.rows.get("1001")?.epicId, null);
    });

    await check("Zugang pausiert: nichts verbunden", async () => {
        const b = await signedIn();
        b.store.rows.set("1001", { ...b.store.rows.get("1001")!, accessOk: false, pausedAt: 1 });

        assert.equal((await b.get("/api/link/epic")).headers.location, "/?to=%2Feinstellungen");
    });

    await check("Gehört das Epic-Konto schon zu einem anderen Kanal, bleibt alles, wie es war", async () => {
        const b = await signedIn();
        b.store.rows.set("5555", streamer({ userId: "5555", login: "anderer", discordId: "3", epicId: ID }));

        assert.equal((await b.through("epic")).headers.location, "/einstellungen?epic=taken");
        assert.deepEqual(b.tracked.refreshed, []);
        assert.equal(b.store.rows.get("1001")?.epicId, null);
    });

    await check("Keine Konto-ID aus 32 Hex-Zeichen: nichts verbunden", async () => {
        const b = await signedIn();
        b.web.epic = { id: "nicht-hex", name: "Mecry", status: 200 };

        assert.equal((await b.through("epic")).headers.location, "/einstellungen?epic=unavailable");
        assert.equal(b.store.rows.get("1001")?.epicId, null);
    });

    await check("Epic antwortet nicht oder man bricht ab: Hinweis statt Absturz", async () => {
        const b = await signedIn();
        b.web.epic = { id: ID, name: "Mecry", status: 503 };
        assert.equal((await b.through("epic")).headers.location, "/einstellungen?epic=unavailable");

        const state = new URL(String((await b.get("/api/link/epic")).headers.location)).searchParams.get("state");
        assert.equal((await b.get(`/api/link/epic/callback?error=access_denied&state=${state}`)).headers.location, "/einstellungen?epic=cancelled");
    });

    await check("Ohne Epic-Client in der .env: Hinweis statt Absturz", async () => {
        const b = await browser(makeConfig({ EPIC_CLIENT_ID: "", EPIC_CLIENT_SECRET: "" }));
        await b.through("discord");
        await b.through("twitch");

        assert.equal((await b.get("/api/link/epic")).headers.location, "/einstellungen?epic=unavailable");
    });

    await check("Verrät Epic den Namen nicht, wird trotzdem verbunden", async () => {
        const b = await signedIn();
        b.web.epic = { id: ID, name: null, status: 200 };

        assert.equal((await b.through("epic")).headers.location, "/einstellungen?epic=ok");
        assert.deepEqual([b.store.rows.get("1001")?.epicId, b.store.rows.get("1001")?.epicName], [ID, null]);
    });
}

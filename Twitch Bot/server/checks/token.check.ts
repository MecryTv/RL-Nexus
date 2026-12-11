import assert from "node:assert/strict";
import { BOT_SCOPES, createBotToken, deviceLogin, type IBotRow } from "../twitch/token.ts";
import { check, section } from "./harness.ts";

const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const ROW: IBotRow = { userId: "777", login: "ballcam", access: "a1", refresh: "r1", scopes: BOT_SCOPES };

function world(row: IBotRow | null = ROW) {
    const state = {
        row,
        saved: [] as IBotRow[],
        refresh: "ok" as "ok" | "bad" | "down",
        valid: 200,
        saveFails: false,
        hold: null as Promise<void> | null,
        calls: [] as string[],
        bodies: [] as string[],
        next: 2,
        logs: [] as string[],
    };
    const token = createBotToken({
        client: { clientId: "cid", clientSecret: "geheim" },
        store: {
            load: async () => {
                const { row: found, hold } = state;
                await hold;

                return found;
            },
            save: async (next) => {
                if (state.saveFails) throw new Error("Datenbank weg");
                state.row = next;
                state.saved.push(next);
            },
        },
        fetch: (async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input);
            state.calls.push(url);
            state.bodies.push(String(init?.body ?? ""));

            if (url.endsWith("/oauth2/validate"))
                return state.valid === 200 ? json({ client_id: "cid", login: "ballcam", user_id: "777", scopes: BOT_SCOPES.split(" "), expires_in: 5000 }) : json({}, state.valid);
            if (state.refresh === "down") throw new TypeError("fetch failed");
            if (state.refresh === "bad") return json({ status: 400, message: "Invalid refresh token" }, 400);

            const n = state.next++;

            return json({ access_token: `a${n}`, refresh_token: `r${n}`, scope: BOT_SCOPES.split(" ") });
        }) as typeof fetch,
        log: (line) => state.logs.push(line),
    });

    return { state, token };
}

export async function checkToken(): Promise<void> {
    section("Bot-Konto");

    await check("Nie angemeldet: kein Token, niemand angemeldet", async () => {
        const { token } = world(null);
        await token.load();

        assert.deepEqual([token.signedIn(), token.userId(), token.login()], [false, null, null]);
        await assert.rejects(token.get());
    });

    await check("Angemeldet: Token aus der Datenbank, ohne Anfrage", async () => {
        const { token, state } = world();
        await token.load();

        assert.equal(await token.get(), "a1");
        assert.deepEqual([token.signedIn(), token.userId(), token.login(), state.calls], [true, "777", "ballcam", []]);
    });

    await check("Abgelaufen: einmal erneuern, neue Schlüssel gespeichert", async () => {
        const { token, state } = world();
        await token.load();

        assert.equal(await token.renew("a1"), "a2");
        assert.deepEqual([state.saved.at(-1)?.access, state.saved.at(-1)?.refresh, state.saved.at(-1)?.userId], ["a2", "r2", "777"]);
        assert.match(state.bodies[0], /grant_type=refresh_token/);
        assert.match(state.bodies[0], /refresh_token=r1/);
        assert.equal(await token.get(), "a2");
    });

    await check("Mehrere merken es zugleich: nur eine Erneuerung", async () => {
        const { token, state } = world();
        await token.load();
        const all = await Promise.all([token.renew("a1"), token.renew("a1"), token.renew("a1")]);

        assert.deepEqual(all, ["a2", "a2", "a2"]);
        assert.equal(state.saved.length, 1);
        assert.equal(await token.renew("a1"), "a2", "der alte ist längst ersetzt");
        assert.equal(state.saved.length, 1);
    });

    await check("Schlüssel ungültig: Bot nicht angemeldet, eine Zeile im Log, kein Dauerversuch", async () => {
        const { token, state } = world();
        await token.load();
        state.refresh = "bad";

        await assert.rejects(token.renew("a1"));
        await assert.rejects(token.renew("a1"));
        await assert.rejects(token.get());
        assert.deepEqual([token.signedIn(), state.calls.length, state.logs.length], [false, 1, 1]);
        assert.ok(!state.logs[0].includes("r1") && !state.logs[0].includes("geheim"));
    });

    await check("Neu angemeldet (bot:login): der neue Schlüssel gilt ohne Neustart", async () => {
        const { token, state } = world();
        await token.load();
        state.refresh = "bad";
        await assert.rejects(token.renew("a1"));
        state.row = { ...ROW, access: "neu", refresh: "neu-r" };
        await token.load();

        assert.equal(await token.get(), "neu");
        assert.equal(token.signedIn(), true);
    });

    await check("Derselbe ungültige Schlüssel aus der Datenbank belebt nichts", async () => {
        const { token, state } = world();
        await token.load();
        state.refresh = "bad";
        await assert.rejects(token.renew("a1"));
        await token.load();

        assert.equal(token.signedIn(), false);
    });

    await check("Ließ sich der neue Schlüssel nicht speichern, gilt er trotzdem und wird nachgetragen", async () => {
        const { token, state } = world();
        await token.load();
        state.saveFails = true;
        assert.equal(await token.renew("a1"), "a2");
        await token.load().catch(() => undefined);
        assert.equal(await token.get(), "a2", "der alte aus der Datenbank kommt nicht zurück");
        state.saveFails = false;
        await token.load();
        assert.equal(state.row?.refresh, "r2");
    });

    await check("Wird beim Lesen gerade erneuert, überschreibt der alte Stand den neuen nicht", async () => {
        const { token, state } = world();
        await token.load();
        let go = (): void => undefined;
        state.hold = new Promise((resolve) => (go = resolve));
        const slow = token.load();
        await token.renew("a1");
        go();
        await slow;

        assert.equal(await token.get(), "a2");
    });

    await check("Ein anderes Konto angemeldet: gilt beim nächsten Lesen", async () => {
        const { token, state } = world();
        await token.load();
        state.row = { ...ROW, userId: "888", login: "anderer", access: "b1", refresh: "s1" };
        await token.load();

        assert.deepEqual([token.userId(), token.login(), await token.get()], ["888", "anderer", "b1"]);
    });

    await check("Twitch nicht erreichbar: bleibt angemeldet, später geht es weiter", async () => {
        const { token, state } = world();
        await token.load();
        state.refresh = "down";
        await assert.rejects(token.renew("a1"));
        assert.equal(token.signedIn(), true);

        state.refresh = "ok";
        assert.equal(await token.renew("a1"), "a2");
    });

    await check("Stündliche Prüfung: gültig nichts, 401 erneuert, Ausfall ändert nichts", async () => {
        const { token, state } = world();
        await token.load();
        await token.validate();
        assert.equal(state.saved.length, 0);

        state.valid = 401;
        await token.validate();
        assert.equal(await token.get(), "a2");

        state.valid = 500;
        await token.validate();
        assert.equal(token.signedIn(), true);
    });

    section("Bot anmelden (Device Code)");

    const login = async (answers: readonly (() => Response)[]) => {
        const calls: { url: string; body: string }[] = [];
        const shown: string[] = [];
        let at = 0;
        const row = deviceLogin({
            clientId: "cid",
            fetch: (async (input: string | URL | Request, init?: RequestInit) => {
                calls.push({ url: String(input), body: String(init?.body ?? "") });

                return answers[at++]();
            }) as typeof fetch,
            wait: async () => undefined,
            show: (line) => shown.push(line),
        });

        return { row, calls, shown };
    };
    const start = () => json({ device_code: "dev", user_code: "ABCD-EFGH", verification_uri: "https://www.twitch.tv/activate?device-code=ABCD", expires_in: 1800, interval: 5 });
    const pending = () => json({ status: 400, message: "authorization_pending" }, 400);
    const done = () => json({ access_token: "a9", refresh_token: "r9", scope: BOT_SCOPES.split(" ") });
    const who =
        (scopes = BOT_SCOPES) =>
        () =>
            json({ client_id: "cid", login: "ballcam", user_id: "777", scopes: scopes.split(" "), expires_in: 5000 });

    await check("Zeigt Adresse und Code, wartet auf die Bestätigung und nennt das Konto", async () => {
        const { row, calls, shown } = await login([start, pending, pending, done, who()]);

        assert.deepEqual(await row, { userId: "777", login: "ballcam", access: "a9", refresh: "r9", scopes: BOT_SCOPES });
        assert.match(shown.join("\n"), /ABCD-EFGH/);
        assert.match(decodeURIComponent(calls[0].body.replaceAll("+", " ")), /user:read:chat user:write:chat/);
        assert.ok(!shown.join("\n").includes("a9"));
    });

    await check("Ein kurzer Ausfall bricht die Anmeldung nicht ab", async () => {
        const down = () => json({}, 503);

        assert.equal((await (await login([start, down, pending, done, who()])).row).login, "ballcam");
    });

    await check("Abgelehnt, abgelaufen oder fehlende Rechte: Fehler statt halber Anmeldung", async () => {
        await assert.rejects((await login([start, () => json({ message: "access_denied" }, 400)])).row, /abgelehnt/);
        await assert.rejects((await login([start, () => json({ message: "invalid device code" }, 400)])).row, /abgelaufen/);
        await assert.rejects((await login([start, done, who("user:read:chat")])).row, /Rechte/);
    });
}

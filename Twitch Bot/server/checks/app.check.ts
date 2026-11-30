import assert from "node:assert/strict";
import path from "node:path";
import { buildApp, cacheControl } from "../app.ts";
import { loadConfig } from "../config.ts";
import { InvalidInput, errorResponse } from "../errors.ts";
import { ENV, check, section } from "./harness.ts";

export async function checkApp(): Promise<void> {
    section("Server");

    const config = loadConfig(ENV, []);
    const app = await buildApp(config);

    await check("/healthz antwortet", async () => {
        const response = await app.inject("/healthz");

        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.json(), { ok: true });
    });

    await check("Ist der Browser schon weg, steht kein Fehler im Log", async () => {
        const lines: unknown[] = [];
        const { error } = console;
        console.error = (line: unknown) => void lines.push(line);

        try {
            // Nach einem Abbruch hat die Verbindung keine Adresse mehr.
            const gone = await buildApp(config);
            gone.addHook("onRequest", async (request) => void Object.defineProperty(request.raw.socket, "remoteAddress", { value: undefined }));
            await gone.inject("/api/gibtesnicht");
        } finally {
            console.error = error;
        }

        assert.deepEqual(lines, []);
    });

    await check("Schreiben nur von der eigenen Adresse", async () => {
        const post = (headers: Record<string, string>) => app.inject({ method: "POST", url: "/api/gibtesnicht", headers: { "content-type": "application/json", ...headers }, payload: "{}" });

        assert.equal((await post({ origin: "https://boese.test" })).statusCode, 403);
        assert.equal((await post({})).statusCode, 403);
        assert.equal((await post({ origin: config.publicUrl })).statusCode, 404);
    });

    await check("Schreiben nur als JSON", async () => {
        const response = await app.inject({ method: "POST", url: "/api/gibtesnicht", headers: { origin: config.publicUrl, "content-type": "text/plain" }, payload: "x" });

        assert.equal(response.statusCode, 415);
    });

    await check("Unbekannte API-Adressen sind JSON mit 404", async () => {
        const response = await app.inject("/api/gibtesnicht");

        assert.equal(response.statusCode, 404);
        assert.equal(typeof response.json().error, "string");
    });

    await check("Sicherheitskopfzeilen stehen an jeder Antwort", async () => {
        const response = await app.inject("/healthz");

        assert.match(String(response.headers["content-security-policy"]), /default-src 'self'/);
        assert.equal(response.headers["x-content-type-options"], "nosniff");
        assert.equal(response.headers["referrer-policy"], "same-origin");
    });

    await check("Die 121. Anfrage je Minute wird gebremst", async () => {
        const fresh = await buildApp(config);
        let last = 0;

        for (let index = 0; index < 121; index++) last = (await fresh.inject("/api/gibtesnicht")).statusCode;

        assert.equal(last, 429);
        await fresh.close();
    });

    await check("Verschlüsselt geschrieben zählt dieselbe Adresse genauso", async () => {
        for (const url of ["/%61pi/gibtesnicht", "/%61pi/auth/state", "/api/auth/%73tate"]) {
            const fresh = await buildApp(config);
            let last = 0;

            for (let index = 0; index < 121; index++) last = (await fresh.inject(url)).statusCode;

            assert.equal(last, 429, url);
            await fresh.close();
        }
    });

    await check("Dateien der Oberfläche zählen nicht, kaputte Adressen schon", async () => {
        const fresh = await buildApp(config);
        let last = 0;

        for (let index = 0; index < 140; index++) last = (await fresh.inject("/irgendwo/api/")).statusCode;
        assert.notEqual(last, 429);
        for (let index = 0; index < 121; index++) last = (await fresh.inject("/%zz")).statusCode;
        assert.ok(last === 429 || last === 400, String(last));
        await fresh.close();
    });

    await check("Fehler: deutscher Satz, nichts Internes", () => {
        assert.deepEqual(errorResponse(new InvalidInput("Der Name fehlt.")), { status: 400, message: "Der Name fehlt.", log: false });

        const inner = errorResponse(new Error("SELECT geheim FROM bot_token"));

        assert.equal(inner.status, 500);
        assert.ok(!inner.message.includes("geheim"));
        assert.equal(inner.log, true);

        assert.equal(errorResponse({ code: "ECONNREFUSED" }).status, 503);
    });

    await app.close();

    await check("Die Overlay-Seite wird nie zwischengespeichert, Dateien mit Prüfsumme immer", () => {
        assert.equal(cacheControl(path.join("dist", "overlay.html")), "no-store");
        assert.equal(cacheControl(path.join("dist", "index.html")), "no-cache");
        assert.equal(cacheControl(path.join("dist", "assets", "index-abc.js")), "public, max-age=31536000, immutable");
    });
}

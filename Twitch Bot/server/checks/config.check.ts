import assert from "node:assert/strict";
import { loadConfig } from "../config.ts";
import { ENV, check, section } from "./harness.ts";

export async function checkConfig(): Promise<void> {
    section("Konfiguration");

    await check("Ohne SESSION_SECRET startet nichts", () => {
        assert.throws(() => loadConfig({ ...ENV, SESSION_SECRET: "" }, []), /SESSION_SECRET/);
    });

    await check("SESSION_SECRET hat mindestens 32 Zeichen", () => {
        assert.throws(() => loadConfig({ ...ENV, SESSION_SECRET: "kurz" }, []), /32/);
    });

    await check("Vorgaben der Beta", () => {
        const config = loadConfig(ENV, []);

        assert.equal(config.beta.on, true);
        assert.equal(config.beta.guildId, "1547258700480253982");
        assert.deepEqual(
            config.beta.roles.map((role) => role.id),
            ["1548701400031297619", "1548701516418912370", "1576886628688072755"]
        );
        assert.deepEqual(
            config.beta.roles.map((role) => role.name),
            ["Admin", "Developer", "Beta Tester"]
        );
        assert.equal(config.beta.seats, 20);
    });

    await check("BETA_ROLE_IDS ersetzt die Rollen, Müll wird abgelehnt", () => {
        const config = loadConfig({ ...ENV, BETA_ROLE_IDS: "123456789012345678, 1576886628688072755" }, []);

        assert.deepEqual(config.beta.roles, [
            { id: "123456789012345678", name: "Freigabe" },
            { id: "1576886628688072755", name: "Beta Tester" },
        ]);
        assert.throws(() => loadConfig({ ...ENV, BETA_ROLE_IDS: "abc" }, []), /BETA_ROLE_IDS/);
    });

    await check("Port: 5178, mit --dev 3002, PORT gewinnt", () => {
        assert.equal(loadConfig(ENV, []).port, 5178);
        assert.equal(loadConfig(ENV, ["--dev"]).port, 3002);
        assert.equal(loadConfig({ ...ENV, PORT: "4000" }, ["--dev"]).port, 4000);
    });

    await check("PUBLIC_URL: Standard localhost, Schrägstrich fällt weg, https macht sichere Cookies", () => {
        assert.equal(loadConfig(ENV, []).publicUrl, "http://localhost:5178");
        assert.equal(loadConfig(ENV, []).secureCookies, false);

        const live = loadConfig({ ...ENV, PUBLIC_URL: "https://twitch.nexus-emb.de/" }, []);

        assert.equal(live.publicUrl, "https://twitch.nexus-emb.de");
        assert.equal(live.secureCookies, true);
    });

    await check("--demo nur auf localhost", () => {
        assert.throws(() => loadConfig({ ...ENV, PUBLIC_URL: "https://twitch.nexus-emb.de" }, ["--demo"]), /localhost/);
        assert.equal(loadConfig(ENV, ["--demo"]).demo, true);
    });

    await check("Die Datenbank ist nie rlnexus", () => {
        assert.equal(loadConfig(ENV, []).database.name, "rlnexus_twitch");
        assert.throws(() => loadConfig({ ...ENV, DATABASE_NAME: "rlnexus" }, []), /rlnexus_twitch/);
    });

    await check("Ohne Twitch startet nichts, ohne Discord nur mit abgeschalteter Beta", () => {
        assert.throws(() => loadConfig({ ...ENV, TWITCH_CLIENT_ID: "" }, []), /TWITCH_CLIENT_ID/);
        assert.throws(() => loadConfig({ ...ENV, DISCORD_CLIENT_SECRET: "" }, []), /DISCORD_CLIENT_SECRET/);
        assert.equal(loadConfig({ ...ENV, DISCORD_CLIENT_SECRET: "", BETA: "0" }, []).discord, null);
    });

    await check("Epic und Prime sind freiwillig", () => {
        const config = loadConfig({ ...ENV, EPIC_CLIENT_ID: "", PRIME_API_TOKEN: "" }, []);

        assert.equal(config.epic, null);
        assert.equal(config.primeToken, null);
    });

    await check("In der Demo braucht es nur SESSION_SECRET und Datenbank", () => {
        const config = loadConfig({ SESSION_SECRET: ENV.SESSION_SECRET, DATABASE_PASSWORD: "x" }, ["--demo"]);

        assert.equal(config.twitch, null);
        assert.equal(config.discord, null);
    });
}

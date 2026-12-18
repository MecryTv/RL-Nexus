/**
 * Prüft die beiden Routen für das Admin Dashboard ohne Discord-Login:
 * startet nur den Fastify-Server und klopft sie mit und ohne Token ab.
 *
 *   npm run check:admin
 *
 * Wie die übrigen Checks ohne Test-Framework. Exit-Code 1, sobald etwas nicht stimmt.
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { createHmac } from "node:crypto";
import { glob } from "node:fs/promises";
import { ChannelType } from "discord.js";
import path from "path";
import { pathToFileURL } from "node:url";
import BotClient from "../client/BotClient";
import { ADMIN_ENV_KEYS, ADMIN_SCOPE, RESTART_DELAY } from "../constants/Admin";
import { MODULE_IDS } from "../constants/Modules";
import { MAX_TEAM_CHANNELS } from "../constants/Teams";
import { ChannelChoiceKind, CheckTeamChannelsInput } from "../routes/AdminGuildTeamChannels";
import Command from "../structures/Command";
import { ApplyPanelRef, FetchState, PanelDiff } from "../utils/guildpanels";
import { CreateToken } from "../utils/jwt";
import { AcquireTimed, ForgetSlow, NoteQuery, NoteRequest, SLOW_REQUEST_MS, SLOW_SQL_MS, SlowReport } from "../utils/slow";

const PORT = 3998;
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

async function main(): Promise<void> {
    const client = new BotClient();

    client.server.Port = PORT;
    await client.server.Start();

    const secret = client.config.SERVER_JWT_SECRET;
    const admin = CreateToken(secret, "admin-dashboard:123456789012345678", 60_000, [ADMIN_SCOPE]);
    const plugin = CreateToken(secret, "minecraft-plugin", 60_000);
    const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

    console.log("\n  — /dcapi/admin/overview —");

    const none = await fetch(`${BASE}/dcapi/admin/overview`);
    check("Ohne Token 401", none.status === 401, `${none.status}`);

    const foreign = await fetch(`${BASE}/dcapi/admin/overview`, { headers: bearer(plugin) });
    check("Token ohne Scope admin 403", foreign.status === 403, `${foreign.status}`);

    // W-0113: scope als Zeichenkette statt Liste, von Hand signiert - "admin".includes("admin") wäre wahr.
    const data = [{ alg: "HS256", typ: "JWT" }, { sub: "admin-dashboard:1", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60, scope: ADMIN_SCOPE }]
        .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
        .join(".");
    const stringScope = await fetch(`${BASE}/dcapi/admin/overview`, { headers: bearer(`${data}.${createHmac("sha256", secret).update(data).digest("base64url")}`) });
    check("Scope als Zeichenkette \"admin\" 401", stringScope.status === 401, `${stringScope.status}`);

    const ok = await fetch(`${BASE}/dcapi/admin/overview`, { headers: bearer(admin) });
    const body = (await ok.json()) as Record<string, any>;

    check("Mit Scope 200", ok.status === 200, `${ok.status}`);
    check(
        "Bereitschaft, Laufzeit und Versionen sind da",
        typeof body.ready === "boolean" && typeof body.uptime === "number" && typeof body.versions?.discordjs === "string",
        JSON.stringify(body).slice(0, 200)
    );
    check("Server kommen als Liste", Array.isArray(body.guilds));
    check(
        "Umgebung nur als true/false und genau die Schlüssel aus .env.example",
        Object.keys(body.env ?? {}).length === ADMIN_ENV_KEYS.length && Object.values(body.env ?? {}).every((value) => typeof value === "boolean")
    );
    check("Kein Wert aus der .env in der Antwort", !JSON.stringify(body).includes(secret));

    console.log("\n  — /dcapi/admin/restart —");

    const realExit = process.exit;
    let exited: number | undefined;

    // Der Neustart ruft process.exit(0). Für den Check wird nur mitgeschrieben.
    process.exit = ((code?: number) => {
        exited = code ?? 0;
    }) as unknown as typeof process.exit;

    try {
        const unauth = await fetch(`${BASE}/dcapi/admin/restart`, { method: "POST" });
        check("Ohne Token 401", unauth.status === 401, `${unauth.status}`);

        const scopeless = await fetch(`${BASE}/dcapi/admin/restart`, { method: "POST", headers: bearer(plugin) });
        check("Token ohne Scope admin 403", scopeless.status === 403, `${scopeless.status}`);
        check("Nach 403 beendet sich nichts", exited === undefined, String(exited));

        const accepted = await fetch(`${BASE}/dcapi/admin/restart`, { method: "POST", headers: bearer(admin) });
        check("Mit Scope 202", accepted.status === 202, `${accepted.status}`);

        await new Promise((resolve) => setTimeout(resolve, RESTART_DELAY + 300));
        check("Danach beendet sich der Prozess mit 0", exited === 0, String(exited));
    } finally {
        process.exit = realExit;
    }

    console.log("\n  — Partner-Server für die Webseite (W-0062) —");

    const showcaseUrl = `${BASE}/dcapi/admin/servers/300000000000000001/showcase`;
    check("Showcase ohne Token 401", (await fetch(showcaseUrl)).status === 401);
    check("Showcase ohne Scope admin 403", (await fetch(showcaseUrl, { headers: bearer(plugin) })).status === 403);
    check("Showcase: Bot nicht auf dem Server 404", (await fetch(showcaseUrl, { headers: bearer(admin) })).status === 404);

    console.log("\n  — Backups: Panels eines Servers —");

    const ref = (messageId: string, label: string) => ({ kind: "selfrole" as const, key: messageId, channelId: "1", messageId, label });
    const diff = PanelDiff([ref("m1", "A"), ref("m2", "B")], [ref("m1", "A")]);
    check(
        "PanelDiff: neu angelegtes Panel fällt weg, gleiches bleibt",
        diff.remove.map((panel) => panel.label).join() === "B" && diff.keep.map((panel) => panel.label).join() === "A",
        JSON.stringify(diff)
    );

    const apply = ApplyPanelRef({ channelId: "1", messageId: "2" });
    check(
        "Bewerbungs-Panel zählt mit, wenn es liegt",
        apply?.kind === "apply" && apply.key === "apply" && apply.messageId === "2" && ApplyPanelRef({ channelId: "1", messageId: null }) === null,
        JSON.stringify(apply)
    );

    check(
        "Panel fehlt nur bei Unknown Message (10008), sonst nicht prüfbar",
        FetchState({ code: 10008 }) === "missing" && FetchState({ code: 50001 }) === "unknown" && FetchState(new Error("503")) === "unknown"
    );

    const panelsUrl = `${BASE}/dcapi/admin/guilds/300000000000000001/panels`;
    const restoredUrl = `${BASE}/dcapi/admin/guilds/300000000000000001/restored`;
    const restoredBody = { method: "POST", body: JSON.stringify({ tables: ["levels"], before: null }) };

    check("Panels ohne Token 401", (await fetch(panelsUrl)).status === 401);
    check("Panels ohne Scope admin 403", (await fetch(panelsUrl, { headers: bearer(plugin) })).status === 403);
    check("Panels: Bot nicht auf dem Server 404", (await fetch(panelsUrl, { headers: bearer(admin) })).status === 404);
    check(
        "Nach dem Zurückladen ohne Scope admin 403",
        (await fetch(restoredUrl, { ...restoredBody, headers: { ...bearer(plugin), "Content-Type": "application/json" } })).status === 403
    );
    check(
        "Nach dem Zurückladen: Bot nicht auf dem Server 404",
        (await fetch(restoredUrl, { ...restoredBody, headers: { ...bearer(admin), "Content-Type": "application/json" } })).status === 404
    );
    check(
        "Nach dem Zurückladen: ungültige Tabellen 400",
        (
            await fetch(restoredUrl, {
                method: "POST",
                body: JSON.stringify({ tables: ["levels; DROP"], before: null }),
                headers: { ...bearer(admin), "Content-Type": "application/json" },
            })
        ).status === 400
    );

    console.log("\n  — J-0049: Kanäle der Teams —");

    const teamUrl = `${BASE}/dcapi/admin/guilds/300000000000000001/team-channels`;
    const post = (token: string, payload: unknown) => fetch(teamUrl, { method: "POST", body: JSON.stringify(payload), headers: { ...bearer(token), "Content-Type": "application/json" } });

    check("Team-Kanäle ohne Token 401", (await fetch(teamUrl)).status === 401);
    check("Team-Kanäle ohne Scope admin 403 (GET und POST)", (await fetch(teamUrl, { headers: bearer(plugin) })).status === 403 && (await post(plugin, {})).status === 403);
    check("Team-Kanäle: Bot nicht auf dem Server 404 (GET und POST)", (await fetch(teamUrl, { headers: bearer(admin) })).status === 404 && (await post(admin, {})).status === 404);

    // Attrappen: 11111 Kategorie, 2222x Text, 33331 Voice, 33332 Stage, 44441 Ankündigungen, 55551 Forum; 99999 gibt es nur auf einem anderen Server.
    const KINDS: Record<string, ChannelType> = {
        "11111": ChannelType.GuildCategory,
        "22221": ChannelType.GuildText,
        "22222": ChannelType.GuildText,
        "33331": ChannelType.GuildVoice,
        "44441": ChannelType.GuildAnnouncement,
        "33332": ChannelType.GuildStageVoice,
        "55551": ChannelType.GuildForum,
    };
    const kindOf = (id: string) => KINDS[id];
    const channels = (tryoutChannelId: string | null) => ({ kind: "channels" as const, categoryId: null, textIds: [], voiceIds: [], tryoutChannelId });
    const teams = [
        { id: 1, name: "Apex A", channels: channels("22221") },
        { id: 2, name: "Apex B", channels: channels(null) },
    ];
    const verdict = (change: Record<string, unknown>): string => {
        const result = CheckTeamChannelsInput({ teamId: 2, categoryId: null, textIds: [], voiceIds: [], tryoutChannelId: null, ...change }, kindOf, teams);

        return result.ok ? "ok" : `${result.status}`;
    };
    const many = (count: number, prefix: string): string[] => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

    check("Stage und Ankündigungskanal sind als Sprach- und Text-Kanal gültig (wie CleanChannels)", verdict({ textIds: ["44441", "22222"], voiceIds: ["33332", "33331"] }) === "ok");
    check("Als Tryout-Kanal nur GuildText: Ankündigungen und Forum 400", verdict({ tryoutChannelId: "44441" }) === "400" && verdict({ tryoutChannelId: "55551" }) === "400");
    check(
        "Kanalliste: Ankündigung ist text mit announcement, GuildText nicht, Forum fehlt",
        JSON.stringify([ChannelChoiceKind(ChannelType.GuildAnnouncement), ChannelChoiceKind(ChannelType.GuildText), ChannelChoiceKind(ChannelType.GuildStageVoice), ChannelChoiceKind(ChannelType.GuildForum)]) ===
            JSON.stringify([{ type: "text", announcement: true }, { type: "text", announcement: false }, { type: "voice", announcement: false }, undefined])
    );
    check("Gültige Zuordnung geht durch, null (entfernen) auch", verdict({ categoryId: "11111", textIds: ["22222"], voiceIds: ["33331"], tryoutChannelId: "22222" }) === "ok" && verdict({}) === "ok");
    check(
        "Falscher Typ 400: Text als Kategorie, Voice als Text, Text als Voice, Forum als Text, Kategorie als Tryout",
        [verdict({ categoryId: "22221" }), verdict({ textIds: ["33331"] }), verdict({ voiceIds: ["22221"] }), verdict({ textIds: ["55551"] }), verdict({ tryoutChannelId: "11111" })].every((code) => code === "400")
    );
    check("Kanal von einem anderen Server 400 (Kategorie, Text, Tryout)", verdict({ textIds: ["99999"] }) === "400" && verdict({ tryoutChannelId: "99999" }) === "400" && verdict({ categoryId: "99999" }) === "400");
    check("Tryout-Kanal bei einem anderen Team 409, beim selben Team nicht", verdict({ tryoutChannelId: "22221" }) === "409" && verdict({ teamId: 1, tryoutChannelId: "22221" }) === "ok");
    check("Team von einem anderen Server 404, kaputte Eingaben 400", verdict({ teamId: 3 }) === "404" && verdict({ teamId: "2" }) === "400" && verdict({ textIds: "22222" }) === "400" && verdict({ voiceIds: [5] }) === "400" && verdict({ tryoutChannelId: "kanal" }) === "400");

    // Das Limit gilt je Liste (wie CleanChannels): zehn Text und zehn Sprachkanäle gehen, elf in einer Liste nicht.
    const ids = (count: number, first: string): string[] => Array.from({ length: count }, (_, index) => String(Number(first) + index));

    for (let index = 0; index < MAX_TEAM_CHANNELS + 1; index++) {
        KINDS[String(70000 + index)] = ChannelType.GuildText;
        KINDS[String(80000 + index)] = ChannelType.GuildVoice;
    }

    const tooMany = CheckTeamChannelsInput({ teamId: 2, textIds: ids(MAX_TEAM_CHANNELS + 1, "70000") }, kindOf, teams);

    check("Je Liste höchstens 10: 10 Text und 10 Voice gehen", verdict({ textIds: ids(MAX_TEAM_CHANNELS, "70000"), voiceIds: ids(MAX_TEAM_CHANNELS, "80000") }) === "ok");
    check(`Elf Text- oder elf Sprachkanäle 400 mit der Grenze im Text`, !tooMany.ok && tooMany.status === 400 && tooMany.error.includes(String(MAX_TEAM_CHANNELS)) && verdict({ voiceIds: ids(MAX_TEAM_CHANNELS + 1, "80000") }) === "400");


    console.log("\n  — /dcapi/admin/commands —");

    // Nachgestellt: ein Command mit Unterbefehl, Gruppe und einfacher Option, einer ganz ohne Unterbefehle.
    const fake = (name: string, module: string | null, json: unknown): Command =>
        ({ name, description: `${name} kurz`, module, data: { toJSON: () => json } }) as unknown as Command;

    client.commands.set(
        "probe",
        fake("probe", "moderation", {
            name: "probe",
            description: "probe kurz",
            options: [
                { type: 1, name: "zeigen", description: "Zeigt etwas" },
                { type: 2, name: "notiz", description: "Gruppe", options: [{ type: 1, name: "neu", description: "Neue Notiz" }] },
            ],
        })
    );
    client.commands.set("solo", fake("solo", "dashboard", { name: "solo", description: "solo kurz", options: [{ type: 3, name: "wert", description: "Ein Wert" }] }));
    client.commands.set("intern", fake("intern", null, { name: "intern", description: "intern kurz" }));

    const commandsNone = await fetch(`${BASE}/dcapi/admin/commands`);
    check("Ohne Token 401", commandsNone.status === 401, `${commandsNone.status}`);

    const commandsForeign = await fetch(`${BASE}/dcapi/admin/commands`, { headers: bearer(plugin) });
    check("Token ohne Scope admin 403", commandsForeign.status === 403, `${commandsForeign.status}`);

    const listed = await fetch(`${BASE}/dcapi/admin/commands`, { headers: bearer(admin) });
    const commandsBody = (await listed.json()) as { commands?: { name: string; module: string | null; paths: unknown }[] };
    const byName = (name: string) => commandsBody.commands?.find((entry) => entry.name === name);

    check("Mit Scope 200", listed.status === 200, `${listed.status}`);
    check(
        "Unterbefehle und Gruppen werden zu Pfaden",
        JSON.stringify(byName("probe")?.paths) === JSON.stringify([
            { path: "probe zeigen", description: "Zeigt etwas" },
            { path: "probe notiz neu", description: "Neue Notiz" },
        ]),
        JSON.stringify(byName("probe"))
    );
    check(
        "Ohne Unterbefehle zählt der Name, das Modul steht dabei",
        JSON.stringify(byName("solo")?.paths) === JSON.stringify([{ path: "solo", description: "solo kurz" }]) && byName("solo")?.module === "dashboard",
        JSON.stringify(byName("solo"))
    );
    check("Commands ohne Modul kommen mit module null", byName("intern")?.module === null, JSON.stringify(byName("intern")));

    console.log("\n  — W-0141: langsame Anfragen —");

    ForgetSlow();
    NoteRequest("GET", "/dashboard/api/guilds/:id/levels", 200, 40);
    NoteRequest("GET", "/dashboard/api/guilds/:id/levels", 200, 640);
    NoteQuery("SELECT * FROM levels\n   WHERE guild_id = '123456789012345678' AND xp > 0", 260);
    NoteQuery("SELECT 1", 2);

    const noted = SlowReport();

    check("Schnelles nur gezählt, Langsames gemerkt", [noted.requests, noted.slowRequests, noted.queries, noted.slowQueries].join() === "2,1,2,1", JSON.stringify(noted));
    check(
        "Muster statt Adresse, SQL ohne Werte, neueste zuerst",
        noted.entries.map((entry) => `${entry.kind}|${entry.what}|${entry.status}`).join(" / ") === "sql|SELECT * FROM levels WHERE guild_id = ? AND xp > 0|null / request|GET /dashboard/api/guilds/:id/levels|200",
        JSON.stringify(noted.entries)
    );

    // Nachreview W-0141: Warten auf eine freie Verbindung ist kein langsames SQL. Es steht als eigene Art „pool“
    // mit eigener Zählung da; ein Fehler beim Holen der Verbindung mit ms 0 und der verstrichenen Zeit.
    NoteQuery("SELECT 3", 20, 450);
    check(
        "Warten auf den Pool als eigene Art, nicht als langsames SQL gezählt",
        SlowReport().entries[0].kind === "pool" && SlowReport().entries[0].ms === 20 && SlowReport().entries[0].waitMs === 450 && SlowReport().slowQueries === 1 && SlowReport().poolWaits === 1,
        JSON.stringify({ entry: SlowReport().entries[0], slowQueries: SlowReport().slowQueries, poolWaits: SlowReport().poolWaits })
    );

    const acquireFailed = await AcquireTimed("SELECT 9", () => new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("pool timeout")), SLOW_SQL_MS + 20))).then(
        () => null,
        (error: Error) => error.message
    );
    const failedEntry = SlowReport().entries[0];

    check(
        "Fehler beim Holen der Verbindung: gemerkt mit ms 0 und der verstrichenen Zeit",
        acquireFailed === "pool timeout" && failedEntry.kind === "pool" && failedEntry.what === "SELECT 9" && failedEntry.ms === 0 && (failedEntry.waitMs ?? 0) >= SLOW_SQL_MS && SlowReport().poolWaits === 2,
        JSON.stringify({ acquireFailed, failedEntry })
    );

    for (let index = 0; index < 250; index++) NoteQuery("SELECT 2", 300);
    check("Höchstens 200 gemerkt", SlowReport().entries.length === 200, String(SlowReport().entries.length));

    ForgetSlow();
    await fetch(`${BASE}/dcapi/admin/overview`, { headers: bearer(admin) });

    const slowNone = await fetch(`${BASE}/dcapi/admin/dev/slow`);
    const slowForeign = await fetch(`${BASE}/dcapi/admin/dev/slow`, { headers: bearer(plugin) });
    const slowOk = await fetch(`${BASE}/dcapi/admin/dev/slow`, { headers: bearer(admin) });
    const slowBody = (await slowOk.json()) as { requests?: number; requestMs?: number; entries?: unknown[] };

    check("/admin/dev/slow ohne Token: 401, fremder Token: 403", slowNone.status === 401 && slowForeign.status === 403, `${slowNone.status} ${slowForeign.status}`);
    check("/admin/dev/slow mit Admin-Token: Zählung läuft über den Server-Hook", slowOk.status === 200 && (slowBody.requests ?? 0) >= 1 && slowBody.requestMs === SLOW_REQUEST_MS && Array.isArray(slowBody.entries), JSON.stringify(slowBody));

    console.log("\n  — Jeder Command hat ein Modul —");

    // Nur bauen, nicht bei Discord registrieren: Der Konstruktor legt Name, Modul und data fest.
    const known = new Set<string>([...MODULE_IDS, "rl-tracking", "dashboard"]);
    const dir = path.join(__dirname, "../commands");
    const files: string[] = [];

    for await (const file of glob("**/*.{ts,js}", { cwd: dir })) files.push(path.join(dir, file));

    for (const file of files.sort()) {
        const imported = await import(pathToFileURL(file).href);
        const CommandClass = imported.default?.default ?? imported.default;
        const command = new CommandClass(client) as Command;
        const relative = path.relative(path.join(__dirname, "../commands"), file).replace(/\\/g, "/");

        if (relative.startsWith("dev/")) check(`${relative}: ohne Modul`, command.module === null, String(command.module));
        else check(`${relative}: ${command.module ?? "kein Modul"}`, command.module !== null && known.has(command.module), String(command.module));
    }

    await client.server.Stop();

    console.log(failures === 0 ? "\n  Alles in Ordnung.\n" : `\n  ${failures} Prüfung(en) fehlgeschlagen.\n`);
    process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});

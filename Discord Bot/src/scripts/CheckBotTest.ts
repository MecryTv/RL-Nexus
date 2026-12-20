/**
 * Prüft die Test-Schnittstelle für den Werkhaus-Bot-Tester (W-0186) ohne
 * Discord und ohne Datenbank: Zerlegen, Torwächter, Optionen, Adapter und den
 * Weg durch den echten CommandHandler.
 *
 *   npm run check:bottest
 *
 * Wie die übrigen Checks ohne Test-Framework. Exit-Code 1, sobald etwas nicht stimmt.
 */
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Collection, Events, MessageFlags, PermissionFlagsBits, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import CommandHandler from "../events/client/CommandHandler";
import { SetBans } from "../utils/security";
import {
    Adapter,
    DiscordOnly,
    ForTest,
    GuardFetch,
    HandleTestMessage,
    ITestCall,
    MayUse,
    Outgoing,
    ParseTestCommand,
    ResolveOptions,
    SeedTestGuild,
    StartBotTest,
    TEST_MODULES,
    TestMode,
} from "../utils/botTest";

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;
    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${!passed && detail ? `  → ${detail}` : ""}`);
}

function throws(fn: () => unknown): boolean {
    try {
        fn();

        return false;
    } catch {
        return true;
    }
}

const GUILD = "111111111111111111";
const TESTER = "222222222222222222";
const OTHER = "333333333333333333";
const CHANNEL = "444444444444444444";
const ROLE = "555555555555555555";
const MESSAGE = "666666666666666666";
const CONFIG = { guildId: GUILD, testerId: TESTER };

interface ISent {
    payload: Record<string, unknown>;
    edits: Record<string, unknown>[];
    deleted: boolean;
}

/** Eine Nachricht im Testkanal, wie discord.js sie liefert - nur, was die Schnittstelle anfasst. */
function Fake(content: string, options: { guildId?: string; authorId?: string; permissions?: bigint[] } = {}) {
    const { guildId = GUILD, authorId = TESTER, permissions = [PermissionFlagsBits.ManageGuild] } = options;
    const sent: ISent[] = [];
    const users = new Map<string, { id: string; username: string; bot: boolean }>([
        [TESTER, { id: TESTER, username: "tester", bot: true }],
        [OTHER, { id: OTHER, username: "jemand", bot: false }],
    ]);
    const channel = {
        id: CHANNEL,
        async send(payload: Record<string, unknown>) {
            const entry: ISent = { payload, edits: [], deleted: false };
            sent.push(entry);
            const reply = {
                id: `antwort-${sent.length}`,
                edit: async (edit: Record<string, unknown>) => (entry.edits.push(edit), reply),
                delete: async () => void (entry.deleted = true),
            };

            return reply;
        },
        permissionsFor: () => new PermissionsBitField(permissions),
    };
    const guild = {
        id: guildId,
        name: "Test-Server",
        ownerId: OTHER,
        preferredLocale: "de",
        members: {
            fetch: async (id: string) => {
                if (!users.has(id)) throw new Error("Unknown Member");

                return { id, user: users.get(id) };
            },
        },
        channels: { fetch: async (id: string) => (id === CHANNEL ? channel : Promise.reject(new Error("Unknown Channel"))) },
        roles: { fetch: async (id: string) => (id === ROLE ? { id: ROLE, name: "Testrolle" } : null) },
    };
    const message = {
        id: MESSAGE,
        content,
        guildId,
        guild,
        channel,
        channelId: CHANNEL,
        member: { id: authorId, user: users.get(authorId) },
        author: users.get(authorId) ?? { id: authorId, username: "fremd", bot: false },
        client: {
            users: {
                fetch: async (id: string) => {
                    if (!users.has(id)) throw new Error("Unknown User");

                    return users.get(id);
                },
            },
        },
        createdTimestamp: 0,
        createdAt: new Date(0),
        inGuild: () => true,
    };

    return { message, sent };
}

const PROBE = new SlashCommandBuilder()
    .setName("probe")
    .setDescription("Probe")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
        sub
            .setName("alles")
            .setDescription("Alle Arten")
            .addStringOption((option) => option.setName("text").setDescription("Text").setRequired(true))
            .addStringOption((option) => option.setName("art").setDescription("Auswahl").addChoices({ name: "A", value: "a" }, { name: "B", value: "b" }))
            .addIntegerOption((option) => option.setName("zahl").setDescription("Ganze Zahl"))
            .addNumberOption((option) => option.setName("wert").setDescription("Zahl"))
            .addBooleanOption((option) => option.setName("an").setDescription("Ja oder nein"))
            .addUserOption((option) => option.setName("user").setDescription("Nutzer"))
            .addChannelOption((option) => option.setName("kanal").setDescription("Kanal"))
            .addRoleOption((option) => option.setName("rolle").setDescription("Rolle"))
            .addAttachmentOption((option) => option.setName("bild").setDescription("Anhang"))
    )
    .addSubcommandGroup((group) =>
        group
            .setName("gruppe")
            .setDescription("Gruppe")
            .addSubcommand((sub) => sub.setName("innen").setDescription("Innen").addIntegerOption((option) => option.setName("n").setDescription("n").setRequired(true)))
    );
const DEFS = PROBE.toJSON().options ?? [];

const call = (text: string): ITestCall => {
    const result = ParseTestCommand(text);

    if (typeof result === "string") throw new Error(`nicht lesbar: ${result}`);

    return result;
};
const resolve = async (text: string) => ResolveOptions(call(text), DEFS as never, Fake(text).message as never);

function checkParse(): void {
    console.log("\n  — Zerlegen —");

    const plain = ParseTestCommand("!t /hilfe");
    check("Nur der Befehl", typeof plain !== "string" && plain.name === "hilfe" && plain.subcommand === null && plain.group === null && plain.options.size === 0, JSON.stringify(plain));

    const sub = call(`!t /level punkte aktion:geben user:@tester punkte:5`);
    check("Unterbefehl und Optionen", sub.name === "level" && sub.subcommand === "punkte" && sub.options.get("aktion") === "geben" && sub.options.get("punkte") === "5" && sub.options.get("user") === "@tester");

    const quoted = call(`!t /rank search epicname:"Kein Spieler mit Leerzeichen"   notiz:kurz`);
    check("Wert in Anführungszeichen mit Leerzeichen", quoted.options.get("epicname") === "Kein Spieler mit Leerzeichen" && quoted.options.get("notiz") === "kurz", JSON.stringify([...quoted.options]));

    const group = call("!t /probe gruppe innen n:3");
    check("Gruppe und Unterbefehl", group.group === "gruppe" && group.subcommand === "innen" && group.options.get("n") === "3");

    check("Doppelpunkt im Wert (zeit:20:00)", call("!t /roulette planen zeit:20:00").options.get("zeit") === "20:00");
    check("Leere Anführungszeichen", call(`!t /probe alles text:""`).options.get("text") === "");
    check("Leerzeichen am Ende stören nicht", call("!t /hilfe   ").name === "hilfe");

    const wrong: [string, string][] = [
        ["!t /probe alles text:\"offen", "offene Anführungszeichen"],
        ["!t /probe text:a alles", "Unterbefehl hinter einer Option"],
        ["!t /probe alles text:a text:b", "Option doppelt"],
        ["!t /a b c d", "mehr als Befehl, Gruppe, Unterbefehl"],
        ["!t /", "kein Befehl"],
        ["!t /probe alles text:\"a\"b", "Text direkt hinter dem Anführungszeichen"],
        ["!t hilfe", "ohne Schrägstrich"],
        ["!x /hilfe", "anderer Präfix"],
    ];

    for (const [text, why] of wrong) check(`Nicht lesbar: ${why}`, typeof ParseTestCommand(text) === "string");
}

async function checkResolve(): Promise<void> {
    console.log("\n  — Optionen nach der Definition —");

    const all = await resolve(`!t /probe alles text:"Hallo Welt" art:a zahl:42 wert:2.5 an:true user:@tester kanal:<#${CHANNEL}> rolle:<@&${ROLE}>`);

    if (typeof all === "string") {
        check("Alle Arten lesen", false, all);

        return;
    }

    const by = (name: string) => all.find((option) => option.name === name);
    check("Text", by("text")?.value === "Hallo Welt");
    check("Auswahl", by("art")?.value === "a");
    check("Ganze Zahl als Zahl", by("zahl")?.value === 42);
    check("Kommazahl", by("wert")?.value === 2.5);
    check("Boolean", by("an")?.value === true);
    check("@tester ist der Tester, mit Mitglied", by("user")?.value === TESTER && (by("user")?.user as { id?: string })?.id === TESTER && Boolean(by("user")?.member));
    check("Kanal aus <#…>", by("kanal")?.value === CHANNEL);
    check("Rolle aus <@&…>", by("rolle")?.value === ROLE);

    const mention = await resolve(`!t /probe alles text:x user:<@!${OTHER}>`);
    const id = await resolve(`!t /probe alles text:x user:${OTHER}`);
    check("Nutzer aus <@!…> und als ID", typeof mention !== "string" && mention[1]?.value === OTHER && typeof id !== "string" && id[1]?.value === OTHER);

    const group = await resolve("!t /probe gruppe innen n:3");
    check("Option in Gruppe und Unterbefehl", typeof group !== "string" && group[0]?.value === 3, String(group));

    const wrong: [string, string][] = [
        ["!t /probe alles text:x zahl:4.5", "Kommazahl für ganze Zahl"],
        ["!t /probe alles text:x wert:abc", "Wort für Zahl"],
        ["!t /probe alles text:x an:ja", "Boolean nicht true/false"],
        ["!t /probe alles text:x art:c", "keine der Auswahlen"],
        ["!t /probe alles text:x user:999999999999999999", "unbekannter Nutzer"],
        ["!t /probe alles text:x kanal:999999999999999999", "unbekannter Kanal"],
        ["!t /probe alles text:x rolle:999999999999999999", "unbekannte Rolle"],
        ["!t /probe alles text:x bild:foto.png", "Anhang"],
        ["!t /probe alles text:x nix:1", "unbekannte Option"],
        ["!t /probe alles zahl:1", "Pflicht-Option fehlt"],
        ["!t /probe falsch text:x", "unbekannter Unterbefehl"],
        ["!t /probe", "Unterbefehl fehlt"],
        ["!t /probe weg innen n:1", "unbekannte Gruppe"],
        ["!t /probe gruppe weg n:1", "unbekannter Unterbefehl in der Gruppe"],
    ];

    for (const [text, why] of wrong) {
        const result = await resolve(text);
        check(`Abgelehnt: ${why}`, typeof result === "string", JSON.stringify(result));
    }

    const flat = await ResolveOptions(call("!t /flach eins"), [], Fake("").message as never);
    check("Unterbefehl bei einem Befehl ohne Unterbefehle abgelehnt", typeof flat === "string");
}

async function checkAdapter(): Promise<void> {
    console.log("\n  — Adapter —");

    const text = `!t /probe alles text:"Hallo Welt" zahl:42 an:false user:@tester kanal:${CHANNEL} rolle:${ROLE}`;
    const resolved = await resolve(text);

    if (typeof resolved === "string") return void check("Optionen für den Adapter", false, resolved);

    const fake = () => Fake(text);
    const make = (f = fake()) => ({ ...f, interaction: Adapter(f.message as never, f.message.member as never, new PermissionsBitField([PermissionFlagsBits.ManageGuild]), call(text), resolved) });

    const { interaction: i } = make();
    check("Name, Nutzer, Server, Kanal", i.commandName === "probe" && i.user.id === TESTER && i.guildId === GUILD && i.channelId === CHANNEL);
    check("Wie ein Slash-Befehl", i.isChatInputCommand() && i.isRepliable() && i.inCachedGuild() && !i.isAutocomplete() && !i.isButton() && !i.isContextMenuCommand());
    check("memberPermissions", i.memberPermissions.has(PermissionFlagsBits.ManageGuild));
    check("getString / getInteger / getBoolean", i.options.getString("text") === "Hallo Welt" && i.options.getInteger("zahl") === 42 && i.options.getBoolean("an") === false);
    check("getUser / getMember / getChannel / getRole", i.options.getUser("user")?.id === TESTER && Boolean(i.options.getMember("user")) && i.options.getChannel("kanal")?.id === CHANNEL && i.options.getRole("rolle")?.id === ROLE);
    check("get(…).value wie bei discord.js", i.options.get("user")?.value === TESTER);
    check("getSubcommand / getSubcommandGroup", i.options.getSubcommand() === "alles" && i.options.getSubcommandGroup() === null);
    check("Fehlende Option: null, als Pflicht wirft", i.options.getNumber("wert") === null && throws(() => i.options.getNumber("wert", true)));
    check("Falscher Typ wirft", throws(() => i.options.getString("zahl")));
    check("Anhang: null", i.options.getAttachment("bild") === null);

    // reply: ephemer wird normal gesendet, als Antwort auf den Tester, ohne Erwähnungen.
    const a = make();
    const component = { type: 17, components: [{ type: 10, content: "Hallo" }] };
    await a.interaction.reply({ components: [component], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, ephemeral: true, allowedMentions: { parse: ["everyone"] } } as never);
    const first = a.sent[0]?.payload ?? {};
    check("reply sendet genau eine Nachricht", a.sent.length === 1);
    check("message_reference auf die Nachricht des Testers", (first.reply as { messageReference?: string })?.messageReference === MESSAGE, JSON.stringify(first.reply));
    check("Ephemer wird normal gesendet, Components V2 bleibt", first.flags === MessageFlags.IsComponentsV2 && !("ephemeral" in first), JSON.stringify(first.flags));
    check("Keine Erwähnungen, auch wenn der Befehl andere will", JSON.stringify(first.allowedMentions) === JSON.stringify({ parse: [], repliedUser: false }));
    check("Komponenten unverändert", (first.components as unknown[])?.[0] === component);
    check("replied, nicht deferred", a.interaction.replied && !a.interaction.deferred);
    check("Zweites reply wirft", await a.interaction.reply("noch mal").then(() => false, () => true));
    await a.interaction.editReply({ content: "bearbeitet" });
    check("editReply nach reply bearbeitet die Antwort", a.sent.length === 1 && a.sent[0]?.edits[0]?.content === "bearbeitet");

    const t = make();
    await t.interaction.reply("nur Text");
    check("Text als Antwort wird content", t.sent[0]?.payload.content === "nur Text");

    const w = make();
    const response = (await w.interaction.reply({ content: "x", withResponse: true } as never)) as unknown as { resource?: { message?: { id?: string } } };
    check("withResponse liefert resource.message", response?.resource?.message?.id === "antwort-1" && !("withResponse" in (w.sent[0]?.payload ?? {})));

    // deferReply, editReply, followUp, deleteReply
    const d = make();
    check("editReply vor einer Antwort wirft", await d.interaction.editReply("zu früh").then(() => false, () => true));
    check("followUp vor einer Antwort wirft", await d.interaction.followUp("zu früh").then(() => false, () => true));
    await d.interaction.deferReply({ flags: MessageFlags.Ephemeral });
    check("deferReply schickt noch nichts", d.sent.length === 0 && d.interaction.deferred && !d.interaction.replied);
    check("reply nach deferReply wirft", await d.interaction.reply("x").then(() => false, () => true));
    await d.interaction.editReply({ content: "Ergebnis", flags: MessageFlags.Ephemeral } as never);
    check("Erstes editReply schickt die Antwort", d.sent.length === 1 && d.sent[0]?.payload.content === "Ergebnis" && (d.sent[0]?.payload.reply as { messageReference?: string })?.messageReference === MESSAGE);
    check("… ephemer wird normal", d.sent[0]?.payload.flags === 0);
    await d.interaction.editReply({ content: "Ergebnis 2" });
    check("Weiteres editReply bearbeitet dieselbe Nachricht", d.sent.length === 1 && d.sent[0]?.edits[0]?.content === "Ergebnis 2" && !("reply" in (d.sent[0]?.edits[0] ?? {})));
    await d.interaction.followUp({ content: "Noch etwas", flags: MessageFlags.Ephemeral });
    check("followUp: neue Nachricht, wieder als Antwort auf den Tester", d.sent.length === 2 && (d.sent[1]?.payload.reply as { messageReference?: string })?.messageReference === MESSAGE && d.sent[1]?.payload.flags === 0);
    await d.interaction.deleteReply();
    check("deleteReply löscht die Antwort", d.sent[0]?.deleted === true);

    const m = make();
    await m.interaction.showModal({ toJSON: () => ({ title: "Fehler melden", custom_id: "x" }) } as never);
    check("showModal zeigt den Titel des Formulars", String(m.sent[0]?.payload.content).includes("Fehler melden") && m.interaction.replied);

    check("Outgoing ohne flags setzt keine", !("flags" in Outgoing({ content: "x" })));
}

/** Ein Client, wie CommandHandler und HandleTestMessage ihn brauchen: Free Access, keine Entwickler. */
function Client(commands: Record<string, unknown>[]) {
    const reports: unknown[] = [];
    const client = {
        commands: new Collection(commands.map((command) => [command.name as string, command])),
        cooldowns: new Collection(),
        config: { DEV_USER_IDs: [], SITE_PUBLIC_URL: "https://example.invalid" },
        dashboardService: { BetaMode: async () => false, Paywall: async () => false },
        databaseService: { Ready: true },
        guardian: { ReportError: async (error: Error, interaction: unknown) => void reports.push({ error, interaction }) },
    };

    return { client, reports };
}

function Probe(name = "probe", extra: Record<string, unknown> = {}) {
    const runs: { text: string | null; zahl: number | null }[] = [];
    const command = {
        name,
        data: name === "probe" ? PROBE : new SlashCommandBuilder().setName(name).setDescription(name),
        module: null,
        developerOnly: false,
        cooldown: 1,
        async Execute(interaction: import("discord.js").ChatInputCommandInteraction) {
            runs.push({ text: interaction.options.getString("text"), zahl: interaction.options.getInteger("zahl") });
            await interaction.reply({ content: `Probe: ${interaction.options.getString("text") ?? "-"}`, flags: MessageFlags.Ephemeral });
        },
        ...extra,
    };

    return { command, runs };
}

async function run(text: string, commands: Record<string, unknown>[], options: Parameters<typeof Fake>[1] = {}) {
    const { client, reports } = Client(commands);
    const fake = Fake(text, options);

    await HandleTestMessage(client as never, fake.message as never, CONFIG, new CommandHandler(client as never));

    return { ...fake, reports, json: JSON.stringify(fake.sent.map((entry) => entry.payload)) };
}

async function checkGate(): Promise<void> {
    console.log("\n  — Torwächter —");

    const base = { guildId: GUILD, author: { id: TESTER }, content: "!t /hilfe" };
    check("Tester, Test-Server, „!t /“: ja", ForTest(base, CONFIG));
    check("Falscher Server: nein", !ForTest({ ...base, guildId: OTHER }, CONFIG));
    check("DM (kein Server): nein", !ForTest({ ...base, guildId: null }, CONFIG));
    check("Falscher Autor: nein", !ForTest({ ...base, author: { id: OTHER } }, CONFIG));
    check("Anderer Präfix: nein", !ForTest({ ...base, content: "!x /hilfe" }, CONFIG) && !ForTest({ ...base, content: "!t hilfe" }, CONFIG) && !ForTest({ ...base, content: " !t /hilfe" }, CONFIG));
    check("Ohne Testmodus: nein", !ForTest(base, null));

    for (const [why, options] of [
        ["falscher Server", { guildId: OTHER }],
        ["falscher Autor", { authorId: OTHER }],
    ] as const) {
        const probe = Probe();
        const result = await run("!t /probe alles text:x", [probe.command], options);
        check(`Nachricht vom ${why}: nichts gesendet, nichts ausgeführt`, result.sent.length === 0 && probe.runs.length === 0, result.json);
    }

    const other = Probe();
    const prefix = await run("!x /probe alles text:x", [other.command]);
    check("Anderer Präfix: nichts gesendet, nichts ausgeführt", prefix.sent.length === 0 && other.runs.length === 0);

    console.log("\n  — Ohne Testmodus —");

    const ids = { TEST_GUILD_ID: GUILD, TESTER_BOT_ID: TESTER };
    check("Ohne Variablen: kein Testmodus", TestMode({}) === null);
    check("TESTMODUS=0: kein Testmodus", TestMode({ ...ids, TESTMODUS: "0" }) === null);
    check("TESTMODUS=true statt 1: kein Testmodus", TestMode({ ...ids, TESTMODUS: "true" }) === null);
    check("Ohne Server-ID: kein Testmodus", TestMode({ TESTMODUS: "1", TESTER_BOT_ID: TESTER }) === null);
    check("Ohne Tester-ID: kein Testmodus", TestMode({ TESTMODUS: "1", TEST_GUILD_ID: GUILD }) === null);
    check("Ungültige ID: kein Testmodus", TestMode({ TESTMODUS: "1", TEST_GUILD_ID: "abc", TESTER_BOT_ID: TESTER }) === null);
    const mode = TestMode({ TESTMODUS: " 1 ", TEST_GUILD_ID: ` ${GUILD}`, TESTER_BOT_ID: TESTER });
    check("Alles gesetzt: Testmodus mit beiden IDs", mode?.guildId === GUILD && mode.testerId === TESTER);
    check("Die Umgebung dieses Checks ist kein Testmodus", TestMode() === null);
}

async function checkFlow(): Promise<void> {
    console.log("\n  — Durch den CommandHandler —");

    SetBans([]);

    const ok = Probe();
    const passed = await run(`!t /probe alles text:"Hallo Welt" zahl:7`, [ok.command]);
    check("Befehl läuft mit den Optionen", ok.runs.length === 1 && ok.runs[0]?.text === "Hallo Welt" && ok.runs[0]?.zahl === 7, JSON.stringify(ok.runs));
    check("Antwort auf den Tester, ephemer normal gesendet", passed.sent[0]?.payload.content === "Probe: Hallo Welt" && (passed.sent[0]?.payload.reply as { messageReference?: string })?.messageReference === MESSAGE && passed.sent[0]?.payload.flags === 0, passed.json);

    const denied = Probe();
    const noRights = await run("!t /probe alles text:x", [denied.command], { permissions: [PermissionFlagsBits.SendMessages] });
    check("Ohne default_member_permissions: Hinweis statt Befehl", denied.runs.length === 0 && noRights.json.includes("fehlen die Rechte"), noRights.json);
    check("MayUse: nichts verlangt, Recht da, „0“ nur für Administratoren", MayUse(null, null) && MayUse(new PermissionsBitField([PermissionFlagsBits.ManageGuild]), String(PermissionFlagsBits.ManageGuild)) && !MayUse(new PermissionsBitField([PermissionFlagsBits.ManageGuild]), "0") && MayUse(new PermissionsBitField([PermissionFlagsBits.Administrator]), "0") && !MayUse(null, "8"));

    const dev = Probe("geheim", { developerOnly: true });
    const devRun = await run("!t /geheim", [dev.command]);
    check("Entwickler-Befehl: dieselbe Absage wie im CommandHandler", dev.runs.length === 0 && devRun.json.includes("Nur für Entwickler") && devRun.json.includes(MESSAGE), devRun.json);

    const unknown = await run("!t /gibtsnicht", [Probe().command]);
    check("Unbekannter Befehl: Antwort des CommandHandlers", unknown.json.includes("Unbekannter Befehl"), unknown.json);

    const broken = await run(`!t /probe alles text:"offen`, [Probe().command]);
    check("Nicht lesbar: Hinweis als Antwort auf den Tester", broken.json.includes("Test-Schnittstelle") && broken.json.includes(MESSAGE), broken.json);

    const badOption = await run("!t /probe alles text:x zahl:viele", [Probe().command]);
    check("Ungültige Option: Hinweis statt Befehl", badOption.json.includes("ganze Zahl"), badOption.json);

    const failing = Probe("kaputt", { Execute: async () => { throw new Error("absichtlich"); } });
    const failed = await run("!t /kaputt", [failing.command]);
    check("Fehler im Befehl gehen an guardian.ReportError", failed.reports.length === 1 && (failed.reports[0] as { error: Error }).error.message === "absichtlich");

    SetBans([[TESTER, { scope: ["others"], since: new Date(0), changedAt: null }]]);
    const banned = Probe();
    const bannedRun = await run("!t /probe alles text:x", [banned.command]);
    check("Gesperrter Tester (W-0057): nichts, wie bei echten Interaktionen", banned.runs.length === 0 && bannedRun.sent.length === 0);
    SetBans([]);
}

async function checkStart(): Promise<void> {
    console.log("\n  — Start im Testmodus —");

    const saved: { guildId: string; modules: string[] }[] = [];
    const settings = {
        RawModules: async () => ["welcome", "teams"],
        Of: async (guildId: string) => ({ guildId, modules: ["levels"], rankRoles: {}, matchChannel: null, queueChannel: null, moderators: { users: [], roles: [] } }),
        Save: async (row: { guildId: string; modules: string[] }) => void saved.push(row),
    };

    await SeedTestGuild({ databaseService: { Ready: true }, settings } as never, GUILD);
    check("Nur der Test-Server, Module der Testliste dazu, vorhandene bleiben", saved.length === 1 && saved[0]?.guildId === GUILD && TEST_MODULES.every((module) => saved[0]!.modules.includes(module)) && saved[0]!.modules.includes("welcome") && new Set(saved[0]!.modules).size === saved[0]!.modules.length, JSON.stringify(saved));

    const file = path.join(tmpdir(), `rlnexus-checkbottest-${process.pid}`);
    const client = Object.assign(new EventEmitter(), { isReady: () => false, commands: new Collection(), databaseService: { Ready: true }, settings });

    rmSync(file, { force: true });
    check("Vorher kein Listener", client.listenerCount(Events.MessageCreate) === 0);
    StartBotTest(client as never, CONFIG, Promise.resolve(), file);
    check("StartBotTest: genau ein Listener auf messageCreate", client.listenerCount(Events.MessageCreate) === 1);

    await new Promise((resolve) => setTimeout(resolve, 50));
    check("Vor dem Login nicht bereit", !existsSync(file));
    client.emit(Events.ClientReady);
    await new Promise((resolve) => setTimeout(resolve, 50));
    check("Nach Login, Befehlen und Daten bereit (Healthcheck)", existsSync(file));
    rmSync(file, { force: true });
}

async function checkFetch(): Promise<void> {
    console.log("\n  — Nichts nach außen außer Discord —");

    check("Discord-API, CDN und Medien erlaubt", DiscordOnly("https://discord.com/api/v10/users/@me") && DiscordOnly("https://cdn.discordapp.com/avatars/1/a.png") && DiscordOnly("https://media.discordapp.net/x.png"));
    check("Andere Hosts gesperrt", !DiscordOnly("https://cdn.jsdelivr.net/gh/x.png") && !DiscordOnly("https://prime.rocketplanet.gg/api") && !DiscordOnly("http://localhost:3001/internal/vitals"));
    check("Ähnliche Namen und http gesperrt", !DiscordOnly("https://evil-discord.com/") && !DiscordOnly("https://discord.com.evil.net/") && !DiscordOnly("http://discord.com/") && !DiscordOnly("kein link"));

    const original = globalThis.fetch;
    const reached: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
        reached.push(String(input));

        return new Response("ok");
    }) as typeof fetch;

    try {
        GuardFetch();
        await fetch("https://discord.com/api/v10/gateway");
        const blocked = await fetch("https://cdn.jsdelivr.net/gh/jdecked/twemoji/x.png").then(() => false, () => true);
        check("fetch zu Discord geht durch", reached.length === 1 && reached[0]!.startsWith("https://discord.com/"));
        check("fetch woandershin scheitert, ohne das Netz zu berühren", blocked && reached.length === 1);
    } finally {
        globalThis.fetch = original;
    }
}

/** Jeder Befehl der Testliste lässt sich zerlegen und passt zur Definition des echten Befehls (Unterbefehl, Optionen, Typen). */
async function checkList(): Promise<void> {
    console.log("\n  — Testliste tests/bot-tests.json —");

    const dir = path.join(__dirname, "..", "commands");
    const commands = new Map<string, { data: { toJSON(): { options?: unknown[] } } }>();

    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts"))) {
        const imported = await import(pathToFileURL(path.join(dir, file)).href);
        const CommandClass = imported.default?.default ?? imported.default;
        const command = new CommandClass({});

        commands.set(command.name, command);
    }

    const list = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "tests", "bot-tests.json"), "utf8")) as { befehl: string }[];

    check("10 bis 15 Befehle", list.length >= 10 && list.length <= 15, String(list.length));

    for (const { befehl } of list) {
        const parsed = ParseTestCommand(`!t ${befehl}`);
        const command = typeof parsed === "string" ? undefined : commands.get(parsed.name);
        const result = typeof parsed === "string" ? parsed : command ? await ResolveOptions(parsed, (command.data.toJSON().options ?? []) as never, Fake("").message as never) : "Diesen Befehl gibt es nicht.";

        check(`Passt zum Befehl: ${befehl}`, typeof result !== "string", String(result));
    }
}

async function main(): Promise<void> {
    console.log("Test-Schnittstelle für den Bot-Tester (W-0186)");

    checkParse();
    await checkResolve();
    await checkAdapter();
    await checkGate();
    await checkFlow();
    await checkStart();
    await checkFetch();
    await checkList();

    console.log(failures > 0 ? `\n  ${failures} Prüfung(en) fehlgeschlagen.\n` : "\n  Alles ok.\n");
    process.exit(failures > 0 ? 1 : 0);
}

void main();

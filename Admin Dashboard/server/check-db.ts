/**
 * Prüft die Verwaltung gegen die echte lokale MariaDB: Gruppen, Meldungen,
 * Kontakt-Postfach und das Aufräumen. Discord und Bot bleiben nachgestellt.
 *
 *   npm run check:db
 *
 * Braucht die Datenbank aus der .env und die Tabellen des Bots (den Bot also
 * einmal gestartet). Angelegt werden nur Zeilen mit 20-stelligen Test-IDs,
 * deren Zeitstempel Jahrhunderte in der Zukunft läge (Discord kann sie nicht
 * vergeben haben), und Betreffe mit "check:db". Am Ende ist alles wieder weg.
 */
import { deflateSync } from "node:zlib";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyRequest } from "fastify";
import type { Transporter } from "nodemailer";
import type { Options } from "nodemailer/lib/mailer/index.js";
import type { IAuditPage, IDbRows, IDbTable, IGroupList, IMailAllPage, IMailOverview, IOverview, ITech } from "../shared/api.ts";
import type { ISearchResult } from "../shared/search.ts";
import { PERSON_COLUMN, USERDATA_IGNORED, discordSince, sourcesOf, type IDeletion, type IUserdataList, type IUserdataProfile, type IUserdataRuleView } from "../shared/userdata.ts";
import { forgetIndex, personIndex, rowsOf } from "./userdata/find.ts";
import { cancelDeletion, claimDeletion, deletionCounts, deletionOf, dueDeletions, forgetOldDeletions, listDeletions, markCopy, openDeletionOf, planDeletion, stopDeletion } from "./userdata/deletions.ts";
import { dropApplyFiles, executeDeletion, retryApplyFiles } from "./userdata/erase.ts";
import { purgeQuarantine, quarantineTable } from "./userdata/backups.ts";
import { packBackup, unpackBackup, unpackServer } from "./backups/data.ts";
import { backupDatabaseName, ensureBackupDatabase } from "./backups/store.ts";
import { signToken } from "./bot.ts";
import { forgetAllUsers, forgetUser, namesFilled } from "./users.ts";
import { deletionRound } from "./userdata/clock.ts";
import { CUSTOMER_FILTERS, CUSTOMER_SEARCH_MAX, type ICancelReceipt, type ICheckoutStart, type ICustomerDetail, type ICustomerList, type IShopProduct, type IShopProductList, type IShopSettingsView, type IShopState, type IUnlockProgress, type IWithdrawOrder, type IWithdrawReceipt } from "../shared/shop.ts";
import type { IIncidentList, IPublicStatus, IStatusDetail } from "../shared/status.ts";
import { loadRevoked, readSession, revokeSession } from "./access.ts";
import { buildApp } from "./app.ts";
import { checkActivityDb } from "./checks/activity-db.check.ts";
import { checkBackupsDb } from "./checks/backups-db.check.ts";
import { checkBallcamDb } from "./checks/ballcam-db.check.ts";
import { checkBetaDb } from "./checks/beta-db.check.ts";
import { checkModulesDb } from "./checks/modules-db.check.ts";
import { checkTeamChannelsDb } from "./checks/team-channels-db.check.ts";
import { checkServersDb } from "./checks/servers-db.check.ts";
import { checkSecurityDb } from "./checks/security-db.check.ts";
import { checkChangelogDb } from "./checks/changelog-db.check.ts";
import { checkPartnerRoutesDb, checkPartnersDb } from "./checks/partners-db.check.ts";
import { checkPartnerRoleDb } from "./checks/partner-role.check.ts";
import { checkNewsDb } from "./checks/news-db.check.ts";
import { checkMessagesDb } from "./checks/messages-db.check.ts";
import { checkDatabaseDb } from "./checks/database-db.check.ts";
import { checkDumpsDb } from "./checks/dumps-db.check.ts";
import { cleanup } from "./cleanup.ts";
import { FakeMailStore, fakeImapFactory } from "./checks/fake-imap.ts";
import { FakeStripe } from "./checks/fake-stripe.ts";
import { USERS, fake } from "./checks/fakes.ts";
import { ENV, SECRET, check, finish, section } from "./checks/harness.ts";
import { loadConfig } from "./config.ts";
import { closeDatabase, connectDatabase, databaseReady, query } from "./db.ts";
import { setMailConnections } from "./mail/connect.ts";
import { closeAllMail } from "./mail/pool.ts";
import { SESSION_COOKIE, seal } from "./session.ts";
import { setShopMailer } from "./shop/mail.ts";
import { setLegalDir } from "./shop/legal.ts";
import * as records from "./shop/records.ts";
import { likeOf } from "./search/sources.ts";
import { activeGrant, readSettings as readShopSettings, setAccessMode } from "./shop/store.ts";
import { catchUpFree, catchUpPaid, switchAccess } from "./shop/access.ts";
import { LATEST_END, accessOf as accessOfGrants, isActive } from "./shop/grants.ts";
import { customerStatus } from "./shop/customers.ts";
import type { IAccessPreview } from "../shared/shop.ts";
import { shopSessionCookie } from "./shop/session.ts";
import { setStripeGateway } from "./shop/stripe.ts";
import { STATE_KEYS, lastStatusPost, refreshNow, stateKey, stopStatusPost, updateStatusPost } from "./status-post.ts";
import { STATUS_IMAGES } from "./status/image.ts";
import { historyData, publicStatus, refreshStatus, statusSnapshot } from "./status/snapshot.ts";
import { parseVitals, recordVitals, vitalsReport } from "./vitals.ts";

const CHANNEL = "900000000000000009";

const IDS = ["99999999999999999901", "99999999999999999902", "99999999999999999903", "99999999999999999904"] as const;

/** Die Datenbank aus der .env, der Rest ist nachgestellt. */
const DATABASE_ENV: Readonly<Record<string, string | undefined>> = {
    DATABASE_HOST: process.env.DATABASE_HOST,
    DATABASE_PORT: process.env.DATABASE_PORT,
    DATABASE_NAME: process.env.DATABASE_NAME,
    DATABASE_USER: process.env.DATABASE_USER,
    DATABASE_PASSWORD: process.env.DATABASE_PASSWORD,
};

// Ohne Argumente: Der Check stellt Discord ohnehin nach, --dev auf der
// Kommandozeile soll ihn nicht nach einer Dev-Application fragen.
const config = loadConfig({ ...ENV, ...DATABASE_ENV }, []);

/** Entfernt alles, was dieser Check angelegt haben kann. Läuft vorher und nachher. */
async function tidy(): Promise<void> {
    await query("DELETE FROM dashboard_groups WHERE user_id LIKE '999999999999999999%'");
    await query("DELETE FROM partner_roles WHERE user_id LIKE '999999999999999999%'").catch(() => undefined);
    await query("DELETE FROM notifications WHERE user_id LIKE '999999999999999999%'");
    await query("DELETE FROM contact_messages WHERE subject LIKE 'check:db%'");
    await query("DELETE FROM admin_audit WHERE user_id IN (?, ?) AND user_name IN ('nutzer1', 'nutzer2')", [USERS.admin, USERS.developer]);
    // Die Tabelle für den Maskier-Check. Sie entsteht nur hier und heißt so, dass sie mit nichts kollidiert.
    await query("DROP TABLE IF EXISTS admin_check_secrets");
    await query("DELETE FROM status_incidents WHERE title LIKE 'check:db%'");
    await query("DELETE FROM status_checks WHERE latency_ms IN (987654, 987655)");
    // Nur die eigene Test-ID, nie die echte: Sonst schriebe der laufende
    // Server nach jedem Prüflauf eine zweite Statusmeldung in den Kanal,
    // weil er die alte nicht mehr findet.
    await query("DELETE FROM admin_state WHERE name IN ('status_message_id', 'status_banner_id') AND value LIKE '9000000000000000%'");
    await query("DELETE FROM admin_state WHERE name LIKE 'status_message_id:9000000000000000%'");
    await query("DELETE FROM mail_accounts WHERE address LIKE 'check-db-%@example.test'");
    for (const table of ["shop_grants", "shop_orders", "shop_events", "shop_customers"]) {
        await query(`DELETE FROM ${table} WHERE user_id LIKE '999999999999999999%' OR user_id = 'stripe'`);
    }
    await query("DELETE FROM shop_products WHERE title LIKE 'check:db%'");
    await query("DELETE FROM admin_state WHERE name = 'shop_last_webhook' AND value LIKE 'check:%'");
}

await connectDatabase(config);

if (!databaseReady()) {
    console.error("Die Datenbank aus der .env ist nicht erreichbar. Läuft docker compose up -d im Ordner RL Nexus Bot?");
    process.exit(1);
}

try {
    await query("SELECT 1 FROM dashboard_groups LIMIT 1");
    await query("SELECT 1 FROM notifications LIMIT 1");
} catch {
    console.error("Die Tabellen des Bots fehlen. Starte den Bot einmal, er legt sie an.");
    await closeDatabase();
    process.exit(1);
}

await tidy();

// Der im Admin Dashboard gewählte Statuskanal (W-0052) gilt vor dem aus der
// Konfiguration. Die Checks schreiben in ihre eigenen Test-Kanäle: die Wahl
// des lokalen Dashboards beiseitelegen und am Ende zurückstellen.
const [savedStatusChannel] = await query<{ value: string }[]>("SELECT value FROM admin_state WHERE name = 'status_channel'");
await query("DELETE FROM admin_state WHERE name = 'status_channel'");

// Ab hier geschriebene Statusprüfungen sind nachgestellt (Bot und Webseite sind Fälschungen)
// und kommen am Ende wieder weg. Ein nebenher laufender Server verliert dabei diese eine Minute.
const checkStart = new Date(Date.now() - 1000);

const app = await buildApp(config);
const cookie = `${SESSION_COOKIE}=${seal({ id: USERS.admin, name: "nutzer1", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;

const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });
const write = (method: "PUT" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({
        method,
        url,
        headers: { cookie, origin: config.publicUrl, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
        payload: payload === undefined ? undefined : JSON.stringify(payload),
    });

try {
    section("Gruppen");

    await check("Vergeben, ändern und entziehen", async () => {
        assert.equal((await write("PUT", `/api/groups/${IDS[0]}`, { group: "partner", note: "Check" })).statusCode, 204);

        let list = (await get("/api/groups")).json() as IGroupList;
        const entry = list.entries.find((candidate) => candidate.user.id === IDS[0]);
        assert.deepEqual([entry?.group, entry?.note, entry?.grantedBy?.id, entry?.user.name], ["partner", "Check", USERS.admin, "nutzer1"]);

        assert.equal((await write("PUT", `/api/groups/${IDS[0]}`, { group: "premium" })).statusCode, 204);

        list = (await get("/api/groups")).json() as IGroupList;
        const mine = list.entries.filter((candidate) => candidate.user.id === IDS[0]);
        assert.deepEqual([mine.length, mine[0]?.group, mine[0]?.note], [1, "premium", null]);

        assert.equal((await write("DELETE", `/api/groups/${IDS[0]}`)).statusCode, 204);

        const again = await write("DELETE", `/api/groups/${IDS[0]}`);
        assert.deepEqual([again.statusCode, again.json()], [404, { error: "Diese Person hat keine Gruppe." }]);

        // Der Verlauf zeigt die drei Änderungen, neueste zuerst, mit Namen.
        const history = ((await get("/api/groups")).json() as IGroupList).history.filter((event) => event.user.id === IDS[0]).slice(0, 3);
        assert.deepEqual(
            history.map((event) => [event.kind, event.by, event.detail]),
            [
                ["revoke", "nutzer1", null],
                ["grant", "nutzer1", "premium"],
                ["grant", "nutzer1", "partner: Check"],
            ]
        );
    });

    await check("Jede Änderung steht im Protokoll", async () => {
        const rows = await query<{ action: string }[]>("SELECT action FROM admin_audit WHERE user_id = ? AND target = ? ORDER BY id", [USERS.admin, IDS[0]]);
        // W-0062: Gruppe Partner gibt die Rolle @Partner, der Wechsel zu Premium nimmt sie wieder.
        assert.deepEqual(rows.map((row) => row.action), ["group.grant", "partner.role.give", "group.grant", "partner.role.take", "group.revoke"]);
    });

    await check("Die Übersicht zeigt die letzten Aktionen, neueste zuerst, ohne Details", async () => {
        const recent = ((await get("/api/overview")).json() as IOverview).recent;

        assert.ok(recent.length >= 3 && recent.length <= 5, `${recent.length} Einträge`);
        assert.deepEqual([recent[0].action, recent[0].userName, recent[0].target], ["group.revoke", "nutzer1", IDS[0]]);
        assert.ok(recent.every((entry, index) => index === 0 || entry.id < recent[index - 1].id));
        assert.ok(recent.every((entry) => !("detail" in entry)));
    });

    // W-0154: Dev-Tester sehen Beta-Module. Der Bot lädt sie nur neu, wenn Dev-Tester dazukommt oder wegfällt.
    await check("Dev-Tester: vergeben und entziehen, der Bot lädt die Module neu", async () => {
        const reloads: string[] = [];
        const real = globalThis.fetch;

        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (!url.endsWith("/dcapi/admin/modules/reload")) return real(input, init);

            reloads.push(init?.method ?? "GET");

            return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;

        try {
            assert.equal((await write("PUT", `/api/groups/${IDS[0]}`, { group: "devtester", note: "Check" })).statusCode, 204);

            const entry = ((await get("/api/groups")).json() as IGroupList).entries.find((candidate) => candidate.user.id === IDS[0]);
            assert.equal(entry?.group, "devtester");

            assert.equal((await write("DELETE", `/api/groups/${IDS[0]}`)).statusCode, 204);
            assert.deepEqual(reloads, ["POST", "POST"]);

            // Ein Wechsel ohne Dev-Tester lässt den Bot in Ruhe.
            assert.equal((await write("PUT", `/api/groups/${IDS[0]}`, { group: "premium" })).statusCode, 204);
            assert.equal((await write("DELETE", `/api/groups/${IDS[0]}`)).statusCode, 204);
            assert.deepEqual(reloads, ["POST", "POST"]);
        } finally {
            globalThis.fetch = real;
            await query("DELETE FROM dashboard_groups WHERE user_id = ?", [IDS[0]]);
        }
    });

    section("Meldungen");

    // An eine Gruppe nur, wenn in ihr keine echten Einträge stehen: sonst bekämen echte Leute die Test-Meldung.
    let emptyGroup: string | null = null;

    for (const group of ["premium", "partner", "administrator"]) {
        const [{ count }] = await query<{ count: number }[]>(
            "SELECT COUNT(*) AS count FROM dashboard_groups WHERE group_name = ? AND user_id NOT LIKE '999999999999999999%'",
            [group]
        );

        if (count === 0) {
            emptyGroup = group;
            break;
        }
    }

    if (emptyGroup === null) {
        console.log("  —     Meldungen an eine Gruppe übersprungen: in jeder Gruppe stehen echte Einträge.");
    } else {
        const group = emptyGroup;

        await check("An eine leere Gruppe geht nichts", async () => {
            const sent = await write("POST", "/api/notifications", { recipients: { group }, kind: "info", title: "check:db Leer", body: "Niemand da." });
            assert.deepEqual([sent.statusCode, sent.json()], [400, { error: "In dieser Gruppe ist gerade niemand." }]);
        });

        await check("An eine Gruppe: jedes Mitglied bekommt die Meldung", async () => {
            await write("PUT", `/api/groups/${IDS[1]}`, { group });
            await write("PUT", `/api/groups/${IDS[2]}`, { group });

            const sent = await write("POST", "/api/notifications", { recipients: { group }, kind: "warn", title: "check:db Wartung", body: "Heute Abend kurz offline." });
            assert.deepEqual([sent.statusCode, sent.json()], [200, { count: 2 }]);

            const rows = await query<{ user_id: string }[]>("SELECT user_id FROM notifications WHERE title = 'check:db Wartung' ORDER BY user_id");
            assert.deepEqual(rows.map((row) => row.user_id), [IDS[1], IDS[2]]);
        });
    }

    await check("An IDs: doppelte zählen einmal, der Link bleibt, wie er ist", async () => {
        const sent = await write("POST", "/api/notifications", {
            recipients: { ids: [IDS[3], IDS[3]] },
            kind: "success",
            title: "check:db Einzeln",
            body: "Nur für dich.",
            link: "/guild/1",
        });
        assert.deepEqual([sent.statusCode, sent.json()], [200, { count: 1 }]);

        const rows = await query<{ kind: string; link: string | null }[]>("SELECT kind, link FROM notifications WHERE user_id = ?", [IDS[3]]);
        assert.deepEqual(rows.map((row) => ({ kind: row.kind, link: row.link })), [{ kind: "success", link: "/guild/1" }]);
    });

    await check("Zuletzt verschickt nennt Titel, Empfänger, Art und Anzahl", async () => {
        const recent = (await get("/api/notifications/recent")).json() as { sent: { title: string; to: string; count: number; kind: string; by: string }[] };
        const last = recent.sent[0];
        assert.deepEqual([last?.title, last?.to, last?.count, last?.kind, last?.by], ["check:db Einzeln", "Discord-IDs", 1, "success", "nutzer1"]);
    });

    section("Postfach");

    {
        const store = new FakeMailStore("check-db-passwort");
        const sent: string[] = [];
        // Das Postfach schickt fertige Bytes (raw), das Kontaktformular eine Nachricht aus Feldern.
        const contactSent: Record<string, unknown>[] = [];
        const smtp = {
            sendMail: async (options: { raw?: Buffer } & Record<string, unknown>) => (options.raw ? sent.push(options.raw.toString("utf8")) : contactSent.push(options)),
            verify: async () => true,
            close: () => undefined,
        };
        setMailConnections({ imap: fakeImapFactory(store), smtp: () => smtp as unknown as Transporter });

        // Ohne MAIL_*: Schlüssel und Server kommen trotzdem zustande.
        const mailApp = await buildApp(loadConfig({ ...ENV, ...DATABASE_ENV }, []));
        const devCookie = `${SESSION_COOKIE}=${seal({ id: USERS.developer, name: "nutzer2", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;
        const mailWrite = (method: "POST" | "PATCH" | "DELETE", url: string, payload?: unknown, who = devCookie) =>
            mailApp.inject({
                method,
                url,
                headers: { cookie: who, origin: config.publicUrl, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
                payload: payload === undefined ? undefined : JSON.stringify(payload),
            });
        // Eine Mail über /api/mail/send, wie die Oberfläche sie schickt: als Formular mit Anhängen.
        const sendForm = async (fields: Record<string, string>, files: readonly File[] = []) => {
            const form = new FormData();
            for (const [name, value] of Object.entries(fields)) form.set(name, value);
            for (const file of files) form.append("files", file);
            const request = new Request("http://check.test", { method: "POST", body: form });

            return mailApp.inject({
                method: "POST",
                url: "/api/mail/send",
                headers: { cookie, origin: config.publicUrl, "content-type": request.headers.get("content-type") ?? "" },
                payload: Buffer.from(await request.arrayBuffer()),
            });
        };
        const address = "check-db-support@example.test";
        let accountId = 0;

        try {
            await check("Postfach anlegen: falsches Passwort fällt auf, das richtige wird verschlüsselt gespeichert", async () => {
                const wrong = await mailWrite("POST", "/api/mail/accounts", { address, label: "Support", password: "falsch" });
                assert.deepEqual([wrong.statusCode, wrong.json().error], [400, "IMAP lehnt die Anmeldung ab. Stimmt das Passwort? Bei einem App-Passwort muss in Mailcow IMAP erlaubt sein."]);

                const created = await mailWrite("POST", "/api/mail/accounts", { address, label: "Support", password: "check-db-passwort" });
                assert.equal(created.statusCode, 201);
                accountId = created.json().id;
                assert.deepEqual([created.json().imap, created.json().smtp], [
                    { host: "mail.example.test", port: 993 },
                    { host: "mail.example.test", port: 465 },
                ]);

                const [row] = await query<{ secret: string }[]>("SELECT secret FROM mail_accounts WHERE id = ?", [accountId]);
                assert.ok(!row.secret.includes("check-db-passwort"));

                const again = await mailWrite("POST", "/api/mail/accounts", { address, label: "Doppelt", password: "check-db-passwort" });
                assert.deepEqual([again.statusCode, again.json().error], [400, "Dieses Postfach ist schon eingetragen."]);

                assert.equal((await mailWrite("POST", "/api/mail/accounts", { address: "check-db-x@example.test", label: "X", password: "p" }, cookie)).statusCode, 403);
            });

            await check("Die Übersicht zeigt das Postfach mit Ordnern, nie das Passwort", async () => {
                const overview = (await mailApp.inject({ method: "GET", url: "/api/mail", headers: { cookie } })).json() as IMailOverview;
                const box = overview.boxes.find((entry) => entry.id === accountId);

                assert.deepEqual(box?.folders?.map((entry) => entry.name), ["Posteingang", "Gesendet", "Spam", "Papierkorb"]);
                assert.ok(!JSON.stringify(overview).includes("secret") && !JSON.stringify(overview).includes("passwort"));
            });

            await check("Alle Posteingänge liefert die Mails mit ihrem Postfach", async () => {
                await store.deliver("INBOX", { from: "Kunde <kunde@example.test>", to: address, subject: "check:db alle", text: "Hallo" });
                const all = (await mailApp.inject({ method: "GET", url: "/api/mail/all", headers: { cookie } })).json() as IMailAllPage;
                const found = all.messages.find((entry) => entry.subject === "check:db alle");

                assert.equal(found?.account, accountId);
                // Andere Postfächer in der lokalen Datenbank (mit anderem Schlüssel) dürfen in errors stehen, dieses nicht.
                assert.ok(!all.errors.some((entry) => entry.account === accountId), JSON.stringify(all.errors));
            });

            await check("Vorschau aus einem Postfach: Name im Kopf, Logo eingebettet, Skripte raus", async () => {
                const response = await mailWrite("POST", "/api/mail/preview", { from: accountId, subject: "Hallo", html: "<p>Text</p><script>x()</script>", quote: "", plain: false, reply: false }, cookie);
                const html = (response.json() as { html: string }).html;

                assert.equal(response.statusCode, 200, response.body);
                assert.ok(html.includes(">Support</div>") && html.includes("data:image/png;base64,") && !html.includes("<script"));
            });

            await check("Senden über ein Postfach: verschickt, bereinigt, in „Gesendet“ abgelegt", async () => {
                const response = await sendForm(
                    { from: String(accountId), to: "Kunde <kunde@example.test>", subject: "Re: check:db Postfach", html: "<p>Danke für deine <strong>Nachricht</strong>.</p><script>x()</script>" },
                    [new File(["Inhalt"], "notiz.txt", { type: "text/plain" })]
                );

                assert.equal(response.statusCode, 204, response.body);
                assert.equal(sent.length, 1);
                assert.ok(sent[0].includes("notiz.txt") && !sent[0].includes("<script"));
                assert.equal(store.folder("Sent").messages.length, 1);
            });

            await check("Weiterleiten nimmt gewählte Anhänge mit, das Zitat steht in der Mail", async () => {
                const uid = await store.deliver("INBOX", {
                    from: "Vexa <orga@vexa.gg>",
                    to: address,
                    subject: "check:db weiter",
                    text: "Konzept anbei",
                    attachments: [
                        { filename: "Konzept.pdf", content: Buffer.from("%PDF-1.4 a"), contentType: "application/pdf" },
                        { filename: "Bild.png", content: Buffer.from("png"), contentType: "image/png" },
                    ],
                });
                sent.length = 0;

                const response = await sendForm({
                    from: String(accountId),
                    to: "kollege@example.test",
                    subject: "Fwd: check:db weiter",
                    html: "<p>Schau mal</p>",
                    quote: "<p>Konzept anbei vom Partner</p>",
                    forwardAccount: String(accountId),
                    forwardFolder: "INBOX",
                    forwardUid: String(uid),
                    forwardParts: "0",
                });

                assert.equal(response.statusCode, 204, response.body);
                assert.equal(sent.length, 1);
                assert.ok(sent[0].includes("Konzept.pdf") && !sent[0].includes("Bild.png"), "nur der gewählte Anhang");
                assert.match(sent[0], /Konzept anbei vom Partner/);
            });

            await check("Weiterleiten einer Mail, die es nicht mehr gibt: klarer Satz, nichts geht raus", async () => {
                sent.length = 0;
                const response = await sendForm({
                    from: String(accountId),
                    to: "kollege@example.test",
                    subject: "Fwd: weg",
                    html: "<p>x</p>",
                    forwardAccount: String(accountId),
                    forwardFolder: "INBOX",
                    forwardUid: "999999",
                    forwardParts: "0",
                });

                assert.equal(response.statusCode, 404, response.body);
                assert.equal(sent.length, 0);
            });

            await check("Ein riesiges Zitat wird gekürzt statt die Mail abzulehnen", async () => {
                sent.length = 0;
                const response = await sendForm({ from: String(accountId), to: "kunde@example.test", subject: "Re: Newsletter", html: "<p>Danke</p>", quote: `<p>${"x".repeat(300_000)}</p>` });

                assert.equal(response.statusCode, 204, response.body);
                assert.equal(sent.length, 1);
            });

            await check("Das Kontaktformular geht über das Postfach von CONTACT_MAIL raus, ohne SMTP_*", async () => {
                const contactApp = await buildApp(loadConfig({ ...ENV, ...DATABASE_ENV, CONTACT_MAIL: address }, []));

                try {
                    contactSent.length = 0;
                    sent.length = 0;
                    const form = { topic: "frage", name: "Check", email: "check@example.test", discord: "", subject: "Über das Postfach", message: "Geht diese Nachricht über das Postfach raus?", context: "", website: "" };
                    const response = await contactApp.inject({ method: "POST", url: "/public/contact", headers: { "content-type": "application/json" }, payload: JSON.stringify(form), remoteAddress: "10.4.0.1" });

                    assert.equal(response.statusCode, 204, response.body);
                    assert.equal(contactSent.length, 1);
                    assert.deepEqual([contactSent[0].to, contactSent[0].from, contactSent[0].replyTo], [address, { name: "RL Nexus Kontaktformular", address }, "check@example.test"]);
                    assert.equal(sent.length, 0, "nichts in Gesendet");
                } finally {
                    await contactApp.close();
                }
            });

            await check("Umbenennen und Entfernen, beides im Protokoll", async () => {
                const renamed = await mailWrite("PATCH", `/api/mail/accounts/${accountId}`, { label: "Hilfe" });
                assert.deepEqual([renamed.statusCode, renamed.json().label], [200, "Hilfe"]);

                // Anderer Server ohne neues Passwort: geprüft wird mit dem gespeicherten.
                const moved = await mailWrite("PATCH", `/api/mail/accounts/${accountId}`, { label: "Hilfe", smtpHost: "smtp.example.test", smtpPort: 587 });
                assert.deepEqual([moved.statusCode, moved.json().smtp], [200, { host: "smtp.example.test", port: 587 }], moved.body);

                assert.equal((await mailWrite("DELETE", `/api/mail/accounts/${accountId}`)).statusCode, 204);

                const [{ count }] = await query<{ count: number }[]>("SELECT COUNT(*) AS count FROM mail_accounts WHERE id = ?", [accountId]);
                assert.equal(Number(count), 0);

                const actions = await query<{ action: string }[]>("SELECT action FROM admin_audit WHERE target = ? ORDER BY id", [address]);
                assert.deepEqual(
                    actions.map((entry) => entry.action),
                    ["mail.account.add", "mail.send", "mail.send", "mail.send", "mail.account.update", "mail.account.update", "mail.account.remove"]
                );
            });
        } finally {
            await closeAllMail();
            setMailConnections(null);
            await mailApp.close();
            await query("DELETE FROM admin_audit WHERE target = ?", [address]);
        }
    }

    section("Aufräumen");

    await check("Kontaktnachrichten verschwinden 90 Tage nach dem Eingang, egal welcher Stand", async () => {
        await query(
            `INSERT INTO contact_messages (topic, name, email, subject, message, status, created_at) VALUES
             ('frage', 'Alt', 'alt@example.com', 'check:db alt', 'Eine alte offene Nachricht.', 'neu', NOW() - INTERVAL 100 DAY),
             ('frage', 'Jung', 'jung@example.com', 'check:db jung', 'Eine junge offene Nachricht.', 'neu', NOW() - INTERVAL 10 DAY)`
        );

        await cleanup();

        const rows = await query<{ subject: string }[]>("SELECT subject FROM contact_messages WHERE subject IN ('check:db alt', 'check:db jung')");
        assert.deepEqual(rows.map((row) => row.subject), ["check:db jung"]);
    });

    await check("Protokolleinträge verschwinden nach 3 Jahren (Nachweis, Entscheidung des Nutzers)", async () => {
        await query(
            "INSERT INTO admin_audit (user_id, user_name, action, created_at) VALUES (?, 'nutzer1', 'check.alt', NOW() - INTERVAL 3 YEAR - INTERVAL 1 DAY), (?, 'nutzer1', 'check.jung', NOW() - INTERVAL 2 YEAR)",
            [USERS.admin, USERS.admin]
        );

        await cleanup();

        const rows = await query<{ action: string }[]>("SELECT action FROM admin_audit WHERE action IN ('check.alt', 'check.jung')");
        assert.deepEqual(rows.map((row) => row.action), ["check.jung"]);
    });

    await check("W-0104: Abmeldungen stehen in der Datenbank und gelten nach dem Laden, abgelaufene räumt das Aufräumen weg", async () => {
        const who = "9999999999999999970";
        const now = Math.floor(Date.now() / 1000);
        const sealed = (exp: number) => `${SESSION_COOKIE}=${seal({ id: who, name: "check", avatar: null, exp }, SECRET)}`;

        await query("DELETE FROM admin_revoked_sessions WHERE session_key LIKE ?", [`${who}:%`]);
        await query("INSERT INTO admin_revoked_sessions (session_key, expires_at) VALUES (?, ?), (?, ?)", [`${who}:${now + 700}`, now + 700, `${who}:${now - 10}`, now - 10]);
        await loadRevoked();
        assert.equal(readSession({ headers: { cookie: sealed(now + 700) } } as FastifyRequest, config), null, "wie nach einem Neustart");
        assert.notEqual(readSession({ headers: { cookie: sealed(now + 800) } } as FastifyRequest, config), null, "eine andere Sitzung derselben Person gilt");

        await revokeSession({ id: who, name: "check", avatar: null, exp: now + 600 });
        await cleanup();

        const rows = await query<{ session_key: string }[]>("SELECT session_key FROM admin_revoked_sessions WHERE session_key LIKE ? ORDER BY expires_at", [`${who}:%`]);
        assert.deepEqual(rows.map((row) => row.session_key), [`${who}:${now + 600}`, `${who}:${now + 700}`]);
        await query("DELETE FROM admin_revoked_sessions WHERE session_key LIKE ?", [`${who}:%`]);
    });

    await check("Statusprüfungen verschwinden nach 90 Tagen", async () => {
        // 987654 ms als Erkennungszeichen: So misst kein echter Durchlauf.
        await query(
            `INSERT INTO status_checks (checked_at, service, state, latency_ms) VALUES
             (NOW() - INTERVAL 91 DAY, 'bot', 'ok', 987654), (NOW() - INTERVAL 89 DAY, 'bot', 'ok', 987655)`
        );

        await cleanup();

        const rows = await query<{ latency_ms: number }[]>("SELECT latency_ms FROM status_checks WHERE latency_ms IN (987654, 987655)");
        assert.deepEqual(rows.map((row) => row.latency_ms), [987655]);
    });

    section("Status: Verlauf und Meldungen");

    await check("Jede Prüfung landet mit vier Zeilen in der Datenbank und kommt im Verlauf an", async () => {
        const snapshot = await refreshStatus(config);

        const latest = await query<{ service: string }[]>("SELECT service FROM status_checks WHERE checked_at = ?", [snapshot.measured.at]);
        assert.deepEqual(latest.map((row) => row.service).sort(), ["bot", "dashboard", "database", "website"]);

        // Die Datenbank ist da: Sie läuft, und ihre Stunde ist gezählt.
        const database = snapshot.services.find((service) => service.id === "database");
        assert.equal(database?.state, "ok");
        assert.ok((database?.latency.series.at(-1) ?? null) !== null, "Antwortzeit der letzten Stunde fehlt");
        assert.ok(database?.uptime.day !== null);
        assert.equal(snapshot.measured.database.online, true);
        assert.ok(snapshot.measured.database.tables > 0);
    });

    await check("W-0141: Der gemerkte Verlauf (nur ab der vorletzten Stunde gelesen) gleicht einer vollen Auswertung", async () => {
        await refreshStatus(config);
        const snapshot = await refreshStatus(config);
        const oldest = Math.floor((snapshot.measured.at.getTime() - 90 * 24 * 3_600_000) / 3_600_000) + 1;
        const full = await query<{ service: string; hour: number | string; checks: number | string; down: number | string | null }[]>(
            `SELECT service, FLOOR(UNIX_TIMESTAMP(checked_at) / 3600) AS hour, COUNT(*) AS checks, SUM(state = 'down') AS down
             FROM status_checks WHERE checked_at >= NOW() - INTERVAL 90 DAY GROUP BY service, hour`
        );
        const key = (service: string, hour: number, checks: number, down: number) => `${service}:${hour}:${checks}:${down}`;
        const expected = full.filter((row) => Number(row.hour) > oldest).map((row) => key(row.service, Number(row.hour), Number(row.checks), Number(row.down ?? 0))).sort();
        const kept = (historyData()?.hours ?? []).filter((row) => row.hour > oldest).map((row) => key(row.service, row.hour, row.checks, row.down)).sort();

        assert.ok(expected.length > 0, "keine Stunden in status_checks");
        assert.deepEqual(kept, expected);
    });

    await check("W-0141: Ladezeiten landen als Stundensummen, der Bericht rechnet p75, cleanup räumt nach 90 Tagen", async () => {
        const at = new Date(Date.now() - 3 * 24 * 3_600_000);
        const old = new Date(Date.now() - 100 * 24 * 3_600_000);
        const hour = (date: Date) => `${date.toISOString().slice(0, 13).replace("T", " ")}:00:00`;
        const mine = "DELETE FROM web_vitals_hours WHERE hour IN (?, ?)";

        await query(mine, [hour(at), hour(old)]);

        try {
            await recordVitals("website", parseVitals({ device: "mobile", metrics: { LCP: 1200, CLS: 0.02 } }), at);
            await recordVitals("website", parseVitals({ device: "mobile", metrics: { LCP: 1300 } }), at);
            await recordVitals("dashboard", parseVitals({ device: "desktop", metrics: { INP: 90 } }), at);
            await recordVitals("website", parseVitals({ device: "desktop", metrics: { LCP: 900 } }), old);

            const rows = await query<{ service: string; metric: string; bin: number; samples: number; total: number | string }[]>(
                "SELECT service, metric, bin, samples, total FROM web_vitals_hours WHERE hour = ? ORDER BY service, metric",
                [hour(at)]
            );

            assert.deepEqual(
                rows.map((row) => [row.service, row.metric, row.bin, row.samples, Number(row.total)]),
                [
                    ["website", "LCP", 2, 2, 2500],
                    ["website", "CLS", 1, 1, 20],
                    ["dashboard", "INP", 1, 1, 90],
                ]
            );

            const report = await vitalsReport(7);
            const website = report.services.find((entry) => entry.service === "website");

            assert.ok((website?.all.find((stat) => stat.metric === "LCP")?.samples ?? 0) >= 2);
            // Review: kein Tagesverlauf mehr (19-B verworfen), die Zahlen kommen in SQL zusammengefasst.
            assert.equal(website !== undefined && "days" in website, false);
            // Ein Wert 20 in der Stufe 10 bis 25: p75 liegt bei drei Vierteln der Stufe.
            assert.equal(website?.all.find((stat) => stat.metric === "CLS")?.p75, 21);

            await cleanup();
            assert.equal((await query<unknown[]>("SELECT 1 FROM web_vitals_hours WHERE hour = ?", [hour(old)])).length, 0, "älter als 90 Tage");
            assert.equal((await query<unknown[]>("SELECT 1 FROM web_vitals_hours WHERE hour = ?", [hour(at)])).length, 3, "jünger bleibt");
        } finally {
            await query(mine, [hour(at), hour(old)]);
        }
    });

    await check("Detail aus echten Zeilen und /public/status mit points und series", async () => {
        await refreshStatus(config);

        const response = await get("/api/status/detail?range=24h");
        const detail = response.json() as IStatusDetail;
        assert.equal(response.statusCode, 200, response.body);
        assert.equal(detail.services.length, 4);
        assert.ok(detail.checksDay > 0);
        assert.notEqual(detail.checkedAt, null);
        assert.ok((detail.tech.database?.tables ?? 0) > 0);

        const status = (await app.inject({ method: "GET", url: "/public/status" })).json() as IPublicStatus;
        assert.deepEqual([status.services[0].latency.points.length, status.services[0].latency.series.length], [24, 24]);
    });

    await check("Meldung anlegen, ergänzen, lösen, löschen, alles im Protokoll", async () => {
        const created = await write("POST", "/api/status/incidents", {
            kind: "stoerung",
            title: "check:db Login hakt",
            services: ["dashboard"],
            body: "Wir schauen uns das an.",
        });
        assert.equal(created.statusCode, 201);

        const incident = (created.json() as { id: number }).id;
        let list = (await get("/api/status/incidents")).json() as IIncidentList;
        assert.deepEqual(
            list.open.filter((entry) => entry.id === incident).map((entry) => [entry.state, entry.updates.length, entry.updates[0].by]),
            [["untersucht", 1, "nutzer1"]]
        );

        assert.equal((await write("POST", `/api/status/incidents/${incident}/updates`, { state: "erkannt", body: "Discord antwortet langsam." })).statusCode, 204);
        assert.equal((await write("POST", `/api/status/incidents/${incident}/updates`, { state: "geloest", body: "Läuft wieder." })).statusCode, 204);

        list = (await get("/api/status/incidents")).json() as IIncidentList;
        const solved = list.past.find((entry) => entry.id === incident);
        assert.deepEqual([solved?.state, solved?.updates.map((update) => update.state), solved?.resolvedAt !== null], ["geloest", ["geloest", "erkannt", "untersucht"], true]);
        assert.ok(!list.open.some((entry) => entry.id === incident));

        // Gelöst ist gelöst: Ein weiteres Update gibt 409.
        const late = await write("POST", `/api/status/incidents/${incident}/updates`, { state: "beobachtet", body: "Noch etwas." });
        assert.deepEqual([late.statusCode, late.json()], [409, { error: "Diese Meldung ist schon gelöst." }]);

        // Auf der Statusseite steht sie unter den letzten 14 Tagen, ohne Namen.
        await refreshStatus(config);
        const issue = publicStatus()?.history.find((entry) => entry.title === "check:db Login hakt");
        assert.deepEqual([issue?.kind, issue?.note], ["meldung", "Läuft wieder."]);

        assert.equal((await write("DELETE", `/api/status/incidents/${incident}`)).statusCode, 204);
        assert.equal((await write("DELETE", `/api/status/incidents/${incident}`)).statusCode, 404);

        const rows = await query<{ action: string }[]>("SELECT action FROM admin_audit WHERE user_id = ? AND target = ? ORDER BY id", [USERS.admin, String(incident)]);
        assert.deepEqual(
            rows.map((row) => row.action),
            ["status.create", "status.update", "status.update", "status.delete"]
        );
    });

    await check("Eine geplante Wartung steht auf der Statusseite und färbt nichts, solange sie nicht läuft", async () => {
        const inTwoDays = Date.now() + 2 * 24 * 60 * 60_000;
        const created = await write("POST", "/api/status/incidents", {
            kind: "wartung",
            title: "check:db Umzug",
            services: ["bot", "database"],
            body: "Einstellungen bleiben erhalten.",
            startsAt: new Date(inTwoDays).toISOString(),
            endsAt: new Date(inTwoDays + 30 * 60_000).toISOString(),
        });
        assert.equal(created.statusCode, 201);

        await refreshStatus(config);
        const status = publicStatus();
        const planned = status?.maintenance.find((entry) => entry.title === "check:db Umzug");

        assert.deepEqual([planned?.state, planned?.services, planned?.updates[0].by], ["geplant", ["bot", "database"], null]);

        await write("DELETE", `/api/status/incidents/${(created.json() as { id: number }).id}`);
    });

    section("Protokoll und Technik");

    const developer = `${SESSION_COOKIE}=${seal({ id: USERS.developer, name: "nutzer2", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;
    const asDeveloper = (url: string) => app.inject({ method: "GET", url, headers: { cookie: developer } });

    await check("Das Protokoll filtert nach Aktion und Person und blättert in Seiten zu 50", async () => {
        await query(
            `INSERT INTO admin_audit (user_id, user_name, action) VALUES ${Array.from({ length: 51 }, () => "(?, 'nutzer2', 'check.viele')").join(", ")}`,
            Array.from({ length: 51 }, () => USERS.developer)
        );
        await query("INSERT INTO admin_audit (user_id, user_name, action, target) VALUES (?, 'nutzer1', 'check.eins', 'Ziel')", [USERS.admin]);

        const first = (await asDeveloper("/api/audit?action=check.viele")).json() as IAuditPage;
        const second = (await asDeveloper("/api/audit?action=check.viele&page=2")).json() as IAuditPage;
        assert.deepEqual([first.total, first.entries.length, second.entries.length], [51, 50, 1]);

        const byAdmin = (await asDeveloper(`/api/audit?user=${USERS.admin}`)).json() as IAuditPage;
        assert.ok(byAdmin.entries.every((entry) => entry.userId === USERS.admin));
        assert.ok(byAdmin.entries.some((entry) => entry.action === "check.eins" && entry.target === "Ziel"));

        assert.ok(first.actions.includes("check.viele") && first.actions.includes("check.eins"));
        assert.ok(first.users.some((user) => user.id === USERS.developer && user.name === "nutzer2"));
        assert.equal((await asDeveloper("/api/audit?user=123")).statusCode, 400);
    });

    await check("Die Technik-Ansicht kennt Version, Migrationen und Tabellen der Datenbank", async () => {
        const tech = (await asDeveloper("/api/tech")).json() as ITech;

        assert.equal(tech.database.online, true);
        assert.match(tech.database.version ?? "", /MariaDB/);
        assert.ok(tech.database.migrations.admin.some((migration) => migration.name === "001_admin.sql"));
        assert.ok(tech.database.migrations.bot.length > 0);
        assert.ok(tech.database.tables.some((table) => table.name === "contact_messages" && typeof table.bytes === "number"));
    });

    section("Datenbank ansehen");

    await check("Tabellen und Spalten kommen aus information_schema", async () => {
        const { tables } = (await asDeveloper("/api/db/tables")).json() as { tables: IDbTable[] };
        assert.ok(tables.some((table) => table.name === "contact_messages"));
        assert.ok(tables.every((table) => typeof table.name === "string"));

        const page = (await asDeveloper("/api/db/tables/contact_messages")).json() as IDbRows;
        assert.ok(page.columns.some((column) => column.name === "subject" && column.type.startsWith("varchar")));
        assert.ok(page.columns.some((column) => column.name === "id" && column.key === "PRI"));
        assert.deepEqual([page.page, page.pageSize], [1, 50]);
    });

    await check("Nur Admins draußen, Tabelle muss es geben, Seite muss eine Zahl sein", async () => {
        const admin = `${SESSION_COOKIE}=${seal({ id: USERS.admin, name: "nutzer1", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;
        assert.equal((await app.inject({ method: "GET", url: "/api/db/tables", headers: { cookie: admin } })).statusCode, 403);

        assert.equal((await asDeveloper("/api/db/tables/gibtesnicht")).statusCode, 404);
        assert.equal((await asDeveloper("/api/db/tables/kaputt;DROP")).statusCode, 400);
        assert.equal((await asDeveloper("/api/db/tables/contact_messages?page=0")).statusCode, 400);
    });

    await check("Suchen, sortieren und blättern über echte Zeilen", async () => {
        for (const n of [1, 2, 3]) {
            await query(
                "INSERT INTO contact_messages (topic, name, email, subject, message, status) VALUES ('frage', ?, 'db@example.com', ?, 'Text', 'neu')",
                [`check:db Zeile ${n}`, `check:db sortieren ${n}`]
            );
        }

        const found = (await asDeveloper("/api/db/tables/contact_messages?q=check%3Adb%20sortieren&sort=subject&dir=desc")).json() as IDbRows;
        assert.equal(found.total, 3);
        assert.deepEqual(
            found.rows.map((row) => row.subject),
            ["check:db sortieren 3", "check:db sortieren 2", "check:db sortieren 1"]
        );

        // Eine Spalte, die es nicht gibt, sortiert gar nicht, statt die Abfrage zu zerlegen.
        const unsorted = (await asDeveloper("/api/db/tables/contact_messages?sort=kaputt%60")).json() as IDbRows;
        assert.equal(unsorted.sort, null);
    });

    await check("Zeitstempel und Zahlen kommen als Text, der Download als CSV", async () => {
        const page = (await asDeveloper("/api/db/tables/contact_messages?q=check%3Adb%20sortieren")).json() as IDbRows;
        const row = page.rows[0];

        assert.match(row.created_at ?? "", /^\d{4}-\d{2}-\d{2}T/);
        assert.match(row.id ?? "", /^\d+$/);

        const csv = await asDeveloper("/api/db/tables/contact_messages/download?q=check%3Adb%20sortieren");
        assert.match(csv.headers["content-type"] as string, /text\/csv/);
        assert.match(csv.headers["content-disposition"] as string, /attachment; filename="contact_messages-\d{4}-\d{2}-\d{2}\.csv"/);
        assert.equal(csv.body.split("\r\n").filter(Boolean).length, 4); // Kopfzeile und drei Zeilen
        assert.ok(csv.body.startsWith("﻿"));

        const log = (await asDeveloper("/api/audit?action=db.download")).json() as IAuditPage;
        assert.ok(log.entries.some((entry) => entry.target === "contact_messages"));
    });

    await check("Spalten, die nach einem Geheimnis aussehen, liefern keinen Inhalt", async () => {
        // Eine echte Tabelle: Temporäre stehen nicht in information_schema, und
        // genau von dort holt der Server die Spalten.
        await query("DROP TABLE IF EXISTS admin_check_secrets");
        await query("CREATE TABLE admin_check_secrets (id INT PRIMARY KEY, api_token VARCHAR(40), passwort VARCHAR(40), harmlos VARCHAR(40))");

        try {
            await query("INSERT INTO admin_check_secrets VALUES (1, 'geheim-token', 'geheim-passwort', 'sichtbar')");

            const page = (await asDeveloper("/api/db/tables/admin_check_secrets")).json() as IDbRows;
            const masked = page.columns.filter((column) => column.masked).map((column) => column.name);
            assert.deepEqual(masked.sort(), ["api_token", "passwort"]);

            const body = JSON.stringify(page);
            assert.ok(!body.includes("geheim-token") && !body.includes("geheim-passwort"));
            assert.equal(page.rows[0].harmlos, "sichtbar");

            // Auch über die Suche darf nichts durchsickern.
            const search = (await asDeveloper("/api/db/tables/admin_check_secrets?q=geheim-token")).json() as IDbRows;
            assert.equal(search.total, 0);

            const csv = await asDeveloper("/api/db/tables/admin_check_secrets/download");
            assert.ok(!csv.body.includes("geheim-token") && !csv.body.includes("geheim-passwort"));
        } finally {
            await query("DROP TABLE IF EXISTS admin_check_secrets");
        }
    });

    section("Suche");

    const developerCookie = `${SESSION_COOKIE}=${seal({ id: USERS.developer, name: "nutzer2", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;
    const searchAs = async (who: string, text: string, kind: string): Promise<ISearchResult> => {
        const answer = await app.inject({ method: "GET", url: `/api/search?q=${encodeURIComponent(text)}&art=${kind}`, headers: { cookie: who } });
        assert.equal(answer.statusCode, 200, answer.body);

        return answer.json() as ISearchResult;
    };

    await check("Suche: Person in Gruppe, als Kunde und in Beta ist eine Zeile, Ziel ist die Nutzeransicht", async () => {
        const person = IDS[3];

        await query("INSERT INTO dashboard_groups (user_id, group_name, granted_by, note) VALUES (?, 'partner', ?, NULL)", [person, USERS.admin]);
        await records.upsertCustomer({ id: person, name: "check Suche", email: "check-suche@example.test" });
        await query("INSERT IGNORE INTO beta_members (user_id, code_id) VALUES (?, NULL)", [person]);

        try {
            const result = await searchAs(cookie, person, "personen");
            const hits = result.hits.filter((hit) => hit.place !== "Webseite · Team");

            assert.equal(hits.length, 1, JSON.stringify(result));
            assert.equal(hits[0].title, "check Suche");
            for (const place of ["Gruppe Partner", "Kunde", "Beta"]) assert.ok(hits[0].context.includes(place), hits[0].context);
            // Mit Teil 3 (W-0051) öffnet eine Person ihre Nutzeransicht.
            assert.equal(hits[0].href, `/datenschutz/${person}`);
            assert.ok(!JSON.stringify(result).includes("check-suche@example.test"), "keine volle Mail");
        } finally {
            await query("DELETE FROM beta_members WHERE user_id = ?", [person]);
        }
    });

    await check("Suche: Admin sieht kein Protokoll, Developer schon", async () => {
        await query("INSERT INTO admin_audit (user_id, user_name, action, target, detail) VALUES (?, 'nutzer2', 'group.grant', 'check:suche', NULL)", [USERS.developer]);

        const audit = (result: ISearchResult) => result.hits.filter((hit) => hit.place === "Protokoll" && hit.title.includes("check:suche"));

        assert.deepEqual(audit(await searchAs(cookie, "check:suche", "protokoll")), []);
        const found = audit(await searchAs(developerCookie, "check:suche", "protokoll"));
        assert.equal(found.length, 1);
        assert.equal(found[0].title, "Gruppe vergeben · check:suche");
        // Die Protokoll-Seite filtert nach Discord-ID, ein Name gäbe dort 400.
        assert.equal(found[0].href, `/dev/protokoll?person=${USERS.developer}&aktion=group.grant`);
        assert.equal((await app.inject({ method: "GET", url: `/api/audit?user=${USERS.developer}&action=group.grant`, headers: { cookie: developerCookie } })).statusCode, 200);
    });

    await check("Suche: Prozent und Unterstrich werden wörtlich gesucht", async () => {
        const all = (await searchAs(developerCookie, "%%", "protokoll")).hits;

        assert.deepEqual(all.filter((hit) => hit.title.includes("check:suche")), []);
        assert.deepEqual(all.filter((hit) => hit.place === "Meldung"), []);
    });

    await check("Suche: eine Meldung an viele Personen ist ein Treffer", async () => {
        await query("INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'info', 'check:db Suche Meldung', 'Text', NULL), (?, 'info', 'check:db Suche Meldung', 'Text', NULL)", [IDS[0], IDS[1]]);

        const found = (await searchAs(cookie, "check:db Suche Meldung", "protokoll")).hits.filter((hit) => hit.place === "Meldung");

        assert.equal(found.length, 1);
        assert.match(found[0].context, /^an 2 Personen · /);
        assert.equal(found[0].href, "/meldungen");
    });

    section("Nutzerdaten");

    // Die echte Datenbank: Bot- und Admin-Tabellen liegen zusammen.
    const schema = await query<{ t: string; c: string; type: string }[]>(
        "SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS type FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()"
    );
    const tables = new Set(schema.map((column) => column.t));

    await check("Nutzerdaten: jede Spalte mit Personen-ID steht in der Liste oder ist begründet ausgenommen", () => {
        const known = new Set(sourcesOf().map((source) => `${source.table}.${source.column}`));
        const missing = schema
            .filter((column) => ["varchar", "char", "bigint"].includes(column.type) && PERSON_COLUMN.test(column.c))
            .map((column) => `${column.t}.${column.c}`)
            .filter((key) => !known.has(key) && !(key in USERDATA_IGNORED));

        assert.deepEqual(missing, [], "in shared/userdata.ts eintragen oder in USERDATA_IGNORED begründen");
    });

    await check("Nutzerdaten: jede JSON-, Text- und Blob-Spalte steht in der Liste oder ist begründet ausgenommen", () => {
        const known = new Set(sourcesOf().flatMap((source) => [`${source.table}.${source.column}`, ...(source.packed ?? []).map((column) => `${source.table}.${column}`)]));
        const missing = schema
            .filter((column) => ["longtext", "mediumtext", "text", "json", "blob", "mediumblob", "longblob"].includes(column.type))
            .map((column) => `${column.t}.${column.c}`)
            .filter((key) => !known.has(key) && !(key in USERDATA_IGNORED) && !(`${key.split(".")[0]}.*` in USERDATA_IGNORED));

        assert.deepEqual(missing, [], "in shared/userdata.ts eintragen oder in USERDATA_IGNORED begründen");
    });

    await check("Nutzerdaten: gleichzeitige Anfragen rechnen die Liste nur einmal", async () => {
        forgetIndex();

        const [first, second] = await Promise.all([personIndex(), personIndex()]);
        assert.equal(first, second);
    });

    await check("Nutzerdaten: eine fehlende Spalte (ältere Datenbank) zählt 0 statt Fehler", async () => {
        assert.deepEqual(await rowsOf("SELECT gibt_es_nicht FROM levels LIMIT 1"), []);
    });

    await check("Nutzerdaten: jede Spalte der Liste gibt es (fehlende Tabellen sind erlaubt)", () => {
        const all = new Set(schema.map((column) => `${column.t}.${column.c}`));

        assert.deepEqual(
            sourcesOf()
                .filter((source) => tables.has(source.table) && !all.has(`${source.table}.${source.column}`))
                .map((source) => `${source.table}.${source.column}`),
            []
        );
    });

    await check("Nutzerdaten: jede Quelle lässt sich abfragen", async () => {
        const broken: string[] = [];

        for (const source of sourcesOf().filter((entry) => tables.has(entry.table))) {
            await query(`SELECT ${source.label} AS label, ${source.time ?? "NULL"} AS at, ${source.guild ?? "NULL"} AS guild, ${source.name ?? "NULL"} AS name FROM ${source.table} LIMIT 1`).catch((error: unknown) => {
                broken.push(`${source.table}.${source.column}: ${(error instanceof Error ? error.message : String(error)).split(String.fromCharCode(10))[0]}`);
            });
        }

        assert.deepEqual(broken, []);
    });

    // Eigene IDs in der Zukunft (um 2090): 19 Ziffern, damit eine 20-stellige ID sie als Teilstring enthalten kann.
    const PERSON = "9999999999999999993";
    const DECOY = "99999999999999999931";
    const TEST_GUILD = "9999999999999999990";
    const [{ id: auditBefore }] = await query<{ id: number | null }[]>("SELECT COALESCE(MAX(id), 0) AS id FROM admin_audit");
    // Was bleibt: Die Checks ändern Regeln, hinterher steht wieder genau das da, was vorher gespeichert war.
    const savedRules = await query<Record<string, unknown>[]>("SELECT * FROM userdata_rules").catch(() => []);
    const restoreRules = async (): Promise<void> => {
        await query("DELETE FROM userdata_rules");
        for (const row of savedRules) {
            const columns = Object.keys(row);
            await query(`INSERT INTO userdata_rules (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, columns.map((column) => row[column]));
        }
    };
    const userdataTidy = async (): Promise<void> => {
        for (const table of ["levels", "member_activity", "tickets", "ticket_transcripts", "mod_cases"]) await query(`DELETE FROM ${table} WHERE guild_id = ?`, [TEST_GUILD]);
        for (const table of ["shop_events", "shop_customers"]) await query(`DELETE FROM ${table} WHERE user_id IN (?, ?)`, [PERSON, DECOY]);
        await query("DELETE FROM mail_accounts WHERE address = 'check-db-userdata@example.test'");
        // Nur was dieser Lauf ins Protokoll schrieb.
        await query("DELETE FROM admin_audit WHERE id > ? AND action LIKE 'userdata.%'", [Number(auditBefore)]);
    };
    const profileOf = async (id: string): Promise<IUserdataProfile> => {
        const answer = await get(`/api/userdata/${id}`);
        assert.equal(answer.statusCode, 200, answer.body);

        return answer.json() as IUserdataProfile;
    };
    const rowsIn = (profile: IUserdataProfile, area: string): number => profile.areas.find((entry) => entry.id === area)?.rows ?? 0;

    await userdataTidy();

    try {
        const now = Date.now();
        const transcript = deflateSync(Buffer.from(JSON.stringify({ messages: [{ content: "check:db hallo" }] })));

        await query("INSERT INTO levels (guild_id, user_id, xp, level, updated_at) VALUES (?, ?, 1000, 5, ?), (?, ?, 50, 1, ?)", [TEST_GUILD, PERSON, now, TEST_GUILD, DECOY, now]);
        const ticket = await query<{ insertId: number }>("INSERT INTO tickets (guild_id, number, option_id, opener_id, members, notes, anonymous) VALUES (?, 1, 'check', ?, '[]', '[]', '[]')", [TEST_GUILD, PERSON]);
        await query("INSERT INTO tickets (guild_id, number, option_id, opener_id, members, notes, anonymous) VALUES (?, 2, 'check', ?, ?, '[]', '[]')", [TEST_GUILD, DECOY, JSON.stringify([DECOY])]);
        await query("INSERT INTO ticket_transcripts (ticket_id, guild_id, number, opener_id, opener_name, meta, data, closed_at) VALUES (?, ?, 1, ?, 'check Person', '{}', ?, ?)", [Number(ticket.insertId), TEST_GUILD, PERSON, transcript, now]);
        await query("INSERT INTO mod_cases (guild_id, number, action, target_id, target_name, moderator_id, moderator_name, details, evidence, notes, created_at) VALUES (?, 1, 'warn', ?, 'check Dritter', ?, 'check Person', '{}', '[]', '[]', ?)", [TEST_GUILD, DECOY, PERSON, now]);
        await records.upsertCustomer({ id: PERSON, name: "check Person", email: "check-person@example.test" });

        await check("Nutzerdaten: Liste und Profil zählen je Bereich", async () => {
            // Die Liste ist 5 Minuten gemerkt; die Testdaten sind eben erst angelegt.
            forgetIndex();
            const list = (await get(`/api/userdata?q=${PERSON}`)).json() as IUserdataList;
            const found = list.people.find((entry) => entry.id === PERSON);

            assert.ok(found, JSON.stringify(list));
            assert.ok(found.rows >= 5, `${found.rows} Zeilen`);
            assert.equal(found.shop, true);

            const profile = await profileOf(PERSON);
            assert.deepEqual(
                ["level", "tickets", "team", "shop", "moderation"].map((area) => rowsIn(profile, area)),
                [1, 2, 1, 1, 0]
            );
            assert.ok(profile.servers.some((server) => server.id === TEST_GUILD));
            assert.ok(profile.timeline.some((row) => row.label === "Ticket 1 · offen"), "Status auf Deutsch");
            assert.ok(profile.timeline.some((row) => row.label === "Fall 1 bearbeitet · Verwarnung"), "Aktion auf Deutsch");
        });

        await check("Nutzerdaten: Liste sortiert nach Einträgen, zuletzt aktiv oder Name, mit Zahlen oben", async () => {
            const page = async (sort: string): Promise<IUserdataList["people"]> => ((await get(`/api/userdata?sort=${sort}`)).json() as IUserdataList).people.filter((person) => !person.deletion);
            const byRows = await page("eintraege");
            const byLast = await page("zuletzt");
            const names = (await page("name")).map((person) => person.name).filter((name): name is string => Boolean(name));

            assert.ok(byRows.every((person, index) => index === 0 || byRows[index - 1].rows >= person.rows), "Einträge absteigend");
            assert.ok(byLast.every((person, index) => index === 0 || (byLast[index - 1].lastAt ?? "") >= (person.lastAt ?? "")), "zuletzt aktiv zuerst");
            assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, "de")), "Name A bis Z");
            assert.equal((await get("/api/userdata?sort=falsch")).statusCode, 400);

            const list = (await get(`/api/userdata?q=${PERSON}`)).json() as IUserdataList;
            assert.ok(list.totals.rows >= list.people.reduce((sum, person) => sum + person.rows, 0));
            assert.equal(typeof list.totals.halted, "number");
            assert.equal(list.people.find((person) => person.id === PERSON)?.areas.level, 1);
        });

        await check("Nutzerdaten: Liste wartet nicht auf Discord, fehlende Namen kommen im Hintergrund nach (W-0065)", async () => {
            const real = globalThis.fetch;

            globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
                const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                if (!url.endsWith(`/users/${PERSON}`)) return real(input, init);

                return new Response(JSON.stringify({ id: PERSON, username: "checkperson", global_name: "check Person", avatar: "abc" }), { status: 200, headers: { "Content-Type": "application/json" } });
            }) as typeof fetch;

            try {
                // Nachfragen aus den Fällen davor erst fertig werden lassen, dann alles vergessen.
                await namesFilled();
                forgetAllUsers();
                const first = (await get(`/api/userdata?q=${PERSON}`)).json() as IUserdataList;
                assert.ok(first.namesPending >= 1, `${first.namesPending} ausstehend`);
                assert.equal(first.people.find((person) => person.id === PERSON)?.avatar, null);

                await namesFilled();
                const second = (await get(`/api/userdata?q=${PERSON}`)).json() as IUserdataList;
                assert.equal(second.namesPending, 0);
                assert.match(second.people.find((person) => person.id === PERSON)?.avatar ?? "", new RegExp(`/avatars/${PERSON}/abc\\.`));
            } finally {
                globalThis.fetch = real;
            }
        });

        await check("Nutzerdaten: Profil mit Banner und Profilfarbe aus Discord, Shop, Aktivität, Zeitleiste je Bereich", async () => {
            const real = globalThis.fetch;

            globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
                const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                if (!url.endsWith(`/users/${PERSON}`)) return real(input, init);

                return new Response(JSON.stringify({ id: PERSON, username: "checkperson", global_name: "check Person", avatar: "abc", banner: "a_def", accent_color: 0x1f6f8b }), { status: 200, headers: { "Content-Type": "application/json" } });
            }) as typeof fetch;

            try {
                forgetUser(PERSON);
                const profile = await profileOf(PERSON);

                assert.equal(profile.banner, `https://cdn.discordapp.com/banners/${PERSON}/a_def.gif?size=600`);
                assert.equal(profile.accentColor, "#1f6f8b");
                assert.equal(profile.username, "checkperson");
                assert.equal(profile.shop, true);
                assert.equal(profile.discordSince, discordSince(PERSON));
                assert.equal(profile.activity.length, 13);
                assert.ok((profile.activity.at(-1) ?? 0) >= 1, "heute angelegt");

                const tickets = await get(`/api/userdata/${PERSON}?bereich=tickets`);
                const timeline = (tickets.json() as IUserdataProfile).timeline;
                assert.ok(timeline.length > 0 && timeline.every((row) => row.area === "tickets"), JSON.stringify(timeline.map((row) => row.area)));
            } finally {
                globalThis.fetch = real;
                forgetUser(PERSON);
            }
        });

        await check("Nutzerdaten: Einträge aus dem Protokoll stehen mit deutschem Namen da", async () => {
            await query("INSERT INTO admin_audit (user_id, user_name, action, target, detail) VALUES (?, 'check Person', 'group.grant', ?, NULL)", [PERSON, DECOY]);

            try {
                const profile = await profileOf(PERSON);

                assert.deepEqual(profile.areas.find((area) => area.id === "teamprotokoll")?.first.includes("Gruppe vergeben"), true, JSON.stringify(profile.areas));
            } finally {
                await query("DELETE FROM admin_audit WHERE user_id = ? AND target = ?", [PERSON, DECOY]);
            }
        });

        await check("Nutzerdaten: nur genaue Treffer, keine ID als Teilstring", async () => {
            const profile = await profileOf(PERSON);

            assert.equal(rowsIn(profile, "level"), 1);
            assert.ok(profile.timeline.every((row) => !row.label.includes("Ticket 2")), "Ticket 2 gehört DECOY");
        });

        await check("Nutzerdaten: Auskunft ohne Geheimnisse, Transcript lesbar, steht im Protokoll", async () => {
            // Das OAuth-Token des Shop-Kunden ist geheim (dashboard_credentials gibt es nicht in jeder Datenbank).
            await query("UPDATE shop_customers SET oauth_sealed = 'check-oauth-geheim' WHERE user_id = ?", [PERSON]);

            // Was die Person für andere tat: ein Postfach angelegt, einen Kunden gesperrt, einen Fall bearbeitet.
            await query(
                "INSERT INTO mail_accounts (address, label, secret, position, imap_host, imap_port, smtp_host, smtp_port, created_by) VALUES ('check-db-userdata@example.test', 'check', 'check-secret-geheim', 99, 'imap.example.test', 993, 'smtp.example.test', 465, ?)",
                [PERSON]
            );
            await records.upsertCustomer({ id: DECOY, name: "check Dritter", email: "check-dritter@example.test" });
            await query("UPDATE shop_customers SET oauth_sealed = 'check-oauth-dritter', banned_by = ? WHERE user_id = ?", [PERSON, DECOY]);

            const answer = await get(`/api/userdata/${PERSON}/auskunft`);
            assert.equal(answer.statusCode, 200, answer.body);
            for (const secret of ["check-secret-geheim", "check-oauth-dritter", "check Dritter", "check-dritter@example.test"]) {
                assert.ok(!answer.body.includes(secret), `${secret} gehört nicht in die Auskunft`);
            }

            const team = (answer.json() as { bereiche: Record<string, Record<string, Record<string, unknown>[]>> }).bereiche.team;
            assert.deepEqual(Object.keys(team["mod_cases.moderator_id"][0]).sort(), ["label", "server", "zeit"], "Team-Zeilen nur zusammengefasst");
            assert.match(String(answer.headers["content-disposition"]), /^attachment; filename="rl-nexus-9999999999999999993-\d{4}-\d{2}-\d{2}\.json"$/);
            assert.ok(!answer.body.includes("check-oauth-geheim") && !answer.body.includes("oauth_sealed"), "kein OAuth-Token");
            assert.ok(answer.body.includes("check:db hallo"), "Transcript entpackt");

            const [row] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'userdata.export' AND target = ?", [PERSON]);
            assert.equal(Number(row.n), 1);

            const html = await get(`/api/userdata/${PERSON}/auskunft?format=html`);
            assert.equal(html.statusCode, 200, html.body.slice(0, 200));
            assert.match(String(html.headers["content-type"]), /text\/html/);
            assert.match(String(html.headers["content-disposition"]), /^attachment; filename="rl-nexus-kopie-9999999999999999993-\d{4}-\d{2}-\d{2}\.html"$/);
            assert.ok(html.body.includes("check:db hallo"), "Verlauf als Chat");
            assert.ok(!html.body.includes("check-oauth-geheim") && !html.body.includes("check-secret-geheim"), "keine Geheimnisse");
        });

        await check("Nutzerdaten: 500 Tage Aktivität, die Zeitleiste zeigt die neuesten 100", async () => {
            const values = Array.from({ length: 500 }, (_, day) => [TEST_GUILD, PERSON, 20_000 + day]);
            await query(`INSERT INTO member_activity (guild_id, user_id, day) VALUES ${values.map(() => "(?, ?, ?)").join(", ")}`, values.flat());

            const profile = await profileOf(PERSON);
            assert.equal(profile.timeline.length, 100);
            assert.equal(rowsIn(profile, "level"), 501);

            const copy = (await get(`/api/userdata/${PERSON}/auskunft`)).json() as { bereiche: Record<string, Record<string, unknown[]>> };
            assert.equal(copy.bereiche.level["member_activity.user_id"].length, 500);
        });

        await check("Nutzerdaten: Was bleibt hat Vorgaben aus der Datenschutzerklärung und zählt Personen je Bereich", async () => {
            await query("DELETE FROM userdata_rules");
            const rules = (await get("/api/userdata/regeln")).json() as IUserdataRuleView[];

            assert.deepEqual(
                rules.filter((rule) => rule.keep).map((rule) => [rule.area, rule.basis, rule.years]),
                [
                    ["shop", "ansprueche", 3],
                    // W-0057: Sperren bleiben, ohne feste Dauer.
                    ["sicherheit", "interesse", null],
                    ["protokoll", "pflicht", 3],
                    // W-0119: Was das Team im Admin Dashboard tat, 12 Monate.
                    ["teamprotokoll", "interesse", 1],
                ]
            );
            assert.ok((rules.find((rule) => rule.area === "level")?.people ?? 0) >= 1, "Personen je Bereich");
        });

        await check("Nutzerdaten: Was bleibt speichert mehrere Bereiche auf einmal, mit Rechtsgrundlage und Dauer", async () => {
            const rule = (change: Record<string, unknown>) => ({ area: "level", keep: true, note: "check:db bleibt", basis: "ansprueche", law: "§ 195 BGB", years: 2, ...change });
            const save = (rules: unknown[]) => write("PUT", "/api/userdata/regeln", { rules });

            for (const wrong of [{ note: null }, { basis: "falsch" }, { basis: null }, { years: 0 }, { years: 31 }, { area: "gibtsnicht" }]) {
                assert.equal((await save([rule(wrong)])).statusCode, 400, JSON.stringify(wrong));
            }

            assert.equal((await save([rule({}), { area: "beta", keep: false, note: null, basis: null, law: null, years: null }])).statusCode, 204);

            const level = ((await get("/api/userdata/regeln")).json() as IUserdataRuleView[]).find((entry) => entry.area === "level");
            assert.deepEqual([level?.keep, level?.note, level?.basis, level?.law, level?.years], [true, "check:db bleibt", "ansprueche", "§ 195 BGB", 2]);
            assert.equal((await profileOf(PERSON)).areas.find((area) => area.id === "level")?.keep, "check:db bleibt");

            const [row] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE id > ? AND action = 'userdata.rules' AND target IN ('level', 'beta')", [Number(auditBefore)]);
            assert.equal(Number(row.n), 2, "ein Eintrag je Bereich");
        });

        await check("Suche: eine Person mit ID öffnet ihre Nutzeransicht", async () => {
            const hit = (await searchAs(cookie, PERSON, "personen")).hits.find((entry) => entry.title === "check Person");

            assert.equal(hit?.href, `/datenschutz/${PERSON}`);
        });
    } finally {
        await userdataTidy();
        await restoreRules().catch(() => undefined);
    }


    section("Nutzerdaten: Löschung");

    // Eigene ID in der Zukunft, die Uhr des laufenden Servers fasst sie nicht an (Frist weit weg).
    const DOOMED = "9999999999999999994";
    const OTHER = "9999999999999999995";
    const team = { id: USERS.admin, name: "nutzer1" };
    const deletionTidy = async (): Promise<void> => {
        await query("DELETE FROM userdata_deletions WHERE user_id IN (?, ?)", [DOOMED, OTHER]);
    };
    const inMinutes = (minutes: number, from = Date.now()): Date => new Date(from + minutes * 60_000);

    await deletionTidy();

    try {
        await check("Löschung: planen legt „geplant“ an, eine zweite für dieselbe Person gibt 409", async () => {
            const planned = await planDeletion({ userId: DOOMED, userName: "check Löschung", dueAt: inMinutes(60), reason: "check:db", by: team });

            assert.deepEqual([planned.state, planned.dmState, planned.userId, planned.plannedName], ["geplant", "offen", DOOMED, "nutzer1"]);
            assert.equal((await openDeletionOf(DOOMED))?.id, planned.id);
            await assert.rejects(planDeletion({ userId: DOOMED, userName: null, dueAt: inMinutes(90), reason: "check:db", by: team }), (error: unknown) => (error as { statusCode?: number }).statusCode === 409);
        });

        await check("Löschung: zwei gleichzeitig für dieselbe Person ergeben genau eine", async () => {
            const both = await Promise.allSettled([0, 1].map(() => planDeletion({ userId: OTHER, userName: null, dueAt: inMinutes(60), reason: "check:db", by: team })));

            assert.deepEqual(both.map((entry) => entry.status).sort(), ["fulfilled", "rejected"]);
        });

        await check("Löschung: die Frist liegt zwischen 5 Minuten und 30 Tagen", async () => {
            for (const minutes of [4, 30 * 24 * 60 + 1]) {
                await assert.rejects(planDeletion({ userId: "9999999999999999996", userName: null, dueAt: inMinutes(minutes), reason: "check:db", by: team }), (error: unknown) => (error as { statusCode?: number }).statusCode === 400);
            }
        });

        await check("Löschung: anhalten nur die Person selbst und nur, solange sie geplant ist", async () => {
            const open = await openDeletionOf(DOOMED);
            assert.ok(open);

            await assert.rejects(stopDeletion(open.id, OTHER), (error: unknown) => (error as { statusCode?: number }).statusCode === 403);
            assert.equal((await stopDeletion(open.id, DOOMED)).state, "angehalten");
            await assert.rejects(stopDeletion(open.id, DOOMED), (error: unknown) => (error as { statusCode?: number }).statusCode === 409);
        });

        await check("Löschung: eine Kopie höchstens alle 5 Minuten, nur solange geplant", async () => {
            const open = await openDeletionOf(OTHER);
            assert.ok(open);
            const now = Date.now();

            await markCopy(open.id, OTHER, now);
            await assert.rejects(markCopy(open.id, OTHER, now + 60_000), (error: unknown) => (error as { statusCode?: number }).statusCode === 429);
            await markCopy(open.id, OTHER, now + 5 * 60_000 + 1);
            await assert.rejects(markCopy(open.id, DOOMED, now + 20 * 60_000), (error: unknown) => (error as { statusCode?: number }).statusCode === 403);
        });

        await check("Löschung: abbrechen aus „angehalten“, danach geht wieder eine neue", async () => {
            const halted = await openDeletionOf(DOOMED);
            assert.equal(halted?.state, "angehalten");

            assert.equal((await cancelDeletion(halted.id, team)).state, "abgebrochen");
            await assert.rejects(cancelDeletion(halted.id, team), (error: unknown) => (error as { statusCode?: number }).statusCode === 409);
            assert.equal((await planDeletion({ userId: DOOMED, userName: null, dueAt: inMinutes(60), reason: "check:db", by: team })).state, "geplant");
        });

        await check("Löschung: nur einer kann sie zum Ausführen übernehmen, fällig ist nur, was abgelaufen ist", async () => {
            const open = await openDeletionOf(DOOMED);
            assert.ok(open);

            assert.ok(!(await dueDeletions(Date.now())).some((entry) => entry.id === open.id), "noch nicht fällig");
            assert.ok((await dueDeletions(Date.now() + 2 * 3_600_000)).some((entry) => entry.id === open.id), "in zwei Stunden fällig");
            assert.deepEqual(await Promise.all([claimDeletion(open.id), claimDeletion(open.id)]).then((claims) => claims.sort()), [false, true]);
        });

        await check("Löschung: Zahlen für Seite und Übersicht", async () => {
            const counts = await deletionCounts(Date.now());

            assert.ok(counts.running >= 1, JSON.stringify(counts));
            assert.ok(counts.cancelled >= 1, JSON.stringify(counts));
            assert.ok(counts.deleted >= 1, JSON.stringify(counts));
            assert.ok(counts.nextDueAt !== null);

            const offen = await listDeletions("offen", "");
            assert.ok(offen.some((entry) => entry.userId === OTHER));
            assert.ok(!offen.some((entry) => entry.userId === DOOMED), "die übernommene ist nicht mehr offen");
        });
    } finally {
        await deletionTidy();
    }

    section("Nutzerdaten: Löschung ausführen");

    const ERASED = "9999999999999999997";
    const TWICE = "9999999999999999998";
    const BYSTANDER = "9999999999999999990";
    const ERASE_GUILD = "9999999999999999991";
    const [{ id: eraseAuditBefore }] = await query<{ id: number | null }[]>("SELECT COALESCE(MAX(id), 0) AS id FROM admin_audit");
    const LEADER = "9999999999999999984";
    const CLUBBER = "9999999999999999983";
    const eraseTidy = async (): Promise<void> => {
        for (const table of ["levels", "mod_cases", "tickets", "level_top", "av_reports"]) await query(`DELETE FROM ${table} WHERE guild_id = ?`, [ERASE_GUILD]).catch(() => undefined);
        await query("DELETE FROM club_members WHERE user_id IN (?, ?)", [CLUBBER, BYSTANDER]).catch(() => undefined);
        await query("DELETE FROM clubs WHERE tag = 'CHKDB'").catch(() => undefined);
        await query("DELETE FROM userdata_deletions WHERE user_id IN (?, ?, ?, ?)", [ERASED, TWICE, LEADER, CLUBBER]);
        await query("DELETE FROM admin_audit WHERE id > ? AND action LIKE 'userdata.%'", [Number(eraseAuditBefore)]);
        await restoreRules();
    };
    const later = (): Date => new Date(Date.now() + 10 * 60_000);

    await eraseTidy();

    try {
        const now = Date.now();

        await query("INSERT INTO levels (guild_id, user_id, xp, level, updated_at) VALUES (?, ?, 100, 1, ?), (?, ?, 100, 1, ?)", [ERASE_GUILD, ERASED, now, ERASE_GUILD, TWICE, now]);
        await query(
            "INSERT INTO mod_cases (guild_id, number, action, target_id, target_name, moderator_id, moderator_name, details, evidence, notes, created_at) VALUES (?, 1, 'warn', ?, 'check Ziel', ?, 'check Mod', '{}', '[]', '[]', ?), (?, 2, 'warn', ?, 'check Dritter', ?, 'check Mod', '{}', '[]', '[]', ?)",
            [ERASE_GUILD, ERASED, BYSTANDER, now, ERASE_GUILD, BYSTANDER, ERASED, now]
        );
        await query("INSERT INTO tickets (guild_id, number, option_id, opener_id, members, notes, anonymous) VALUES (?, 7, 'check', ?, ?, '[]', '[]')", [ERASE_GUILD, BYSTANDER, JSON.stringify([ERASED, BYSTANDER])]);
        await query("INSERT INTO level_top (guild_id, kind, period_key, holders, posted_at) VALUES (?, 'week', '2090-01-01', ?, ?)", [ERASE_GUILD, `${BYSTANDER},${ERASED}`, now]);

        await check("Löschung ausführen: Name verschwindet auch aus früheren, abgebrochenen Löschungen der Person", async () => {
            await query(
                "INSERT INTO userdata_deletions (user_id, user_name, state, due_at, reason, planned_by, planned_name, cancelled_at) VALUES (?, 'check Früher', 'abgebrochen', NOW(), 'check:db', '0', 'check', NOW())",
                [ERASED]
            );
        });

        await check("Löschung ausführen: eigene Zeilen weg, für andere nur die ID raus, „behalten“ bleibt mit Grundlage, Nachweis im Protokoll", async () => {
            await query("INSERT INTO userdata_rules (area, keep, note, basis, law, years) VALUES ('moderation', 1, 'check:db bleibt', 'ansprueche', NULL, 1) ON DUPLICATE KEY UPDATE keep = 1, note = VALUES(note), basis = VALUES(basis), law = NULL, years = 1");
            // W-0119: Auch eine gespeicherte Regel „löschen“ hält das Protokoll des Teams nicht auf.
            await query("INSERT INTO userdata_rules (area, keep) VALUES ('teamprotokoll', 0) ON DUPLICATE KEY UPDATE keep = 0");
            await query("DELETE FROM admin_audit WHERE action = 'check.w0119'");
            await query("INSERT INTO admin_audit (user_id, user_name, action) VALUES (?, 'check Weg', 'check.w0119')", [ERASED]);
            const planned = await planDeletion({ userId: ERASED, userName: "check Weg", dueAt: later(), reason: "check:db", by: { id: USERS.admin, name: "nutzer1" } });
            const result = await executeDeletion(config, planned.id);

            assert.ok(result, "ausgeführt");
            assert.equal(result.deleted.level, 1);
            assert.ok((result.anonymized.team ?? 0) >= 1 && (result.anonymized.tickets ?? 0) >= 1 && (result.anonymized.level ?? 0) >= 1, JSON.stringify(result));
            assert.deepEqual(
                result.kept.filter((entry) => entry.area === "moderation").map((entry) => [entry.rows, entry.note, entry.basis, entry.years]),
                [[1, "check:db bleibt", "ansprueche", 1]]
            );

            const [levels] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM levels WHERE user_id = ?", [ERASED]);
            assert.equal(Number(levels.n), 0);
            const cases = await query<{ number: number; target_id: string; moderator_id: string; moderator_name: string }[]>("SELECT number, target_id, moderator_id, moderator_name FROM mod_cases WHERE guild_id = ? ORDER BY number", [ERASE_GUILD]);
            assert.deepEqual(
                cases.map((row) => [Number(row.number), row.target_id, row.moderator_id, row.moderator_name]),
                [
                    [1, ERASED, BYSTANDER, "check Mod"],
                    [2, BYSTANDER, "0", "Gelöschte Person"],
                ]
            );
            // Der Treiber liefert JSON-Spalten schon als Wert.
            const [ticket] = await query<{ members: unknown }[]>("SELECT members FROM tickets WHERE guild_id = ?", [ERASE_GUILD]);
            assert.deepEqual(typeof ticket.members === "string" ? JSON.parse(ticket.members) : ticket.members, ["0", BYSTANDER]);
            const [top] = await query<{ holders: string }[]>("SELECT holders FROM level_top WHERE guild_id = ?", [ERASE_GUILD]);
            assert.equal(top.holders, BYSTANDER);

            const done = await deletionOf(planned.id);
            assert.deepEqual([done?.state, done?.userName, done?.forgetPending], ["geloescht", null, true], "Bot im Check nicht erreichbar: Vergessen steht aus");
            const names = await query<{ user_name: string | null }[]>("SELECT user_name FROM userdata_deletions WHERE user_id = ?", [ERASED]);
            assert.deepEqual(names.map((row) => row.user_name), [null, null], "auch die frühere, abgebrochene Löschung");
            const [audit] = await query<{ detail: string }[]>("SELECT detail FROM admin_audit WHERE id > ? AND action = 'userdata.delete' AND target = ?", [Number(eraseAuditBefore), ERASED]);
            assert.match(audit?.detail ?? "", /Bot nicht erreichbar/);

            // W-0119: Was die Person im Admin Dashboard tat, bleibt zugeordnet, nach Ablauf der Regel (Vorgabe 1 Jahr) nur noch anonym.
            const acted = async (): Promise<string[]> => (await query<{ user_id: string; user_name: string }[]>("SELECT user_id, user_name FROM admin_audit WHERE action = 'check.w0119'")).flatMap((row) => [row.user_id, row.user_name]);
            assert.deepEqual(await acted(), [ERASED, "check Weg"], "bleibt zugeordnet");
            assert.deepEqual(result.kept.filter((entry) => entry.area === "teamprotokoll").map((entry) => [entry.rows, entry.basis, entry.years]), [[1, "interesse", 1]]);

            await query("UPDATE admin_audit SET created_at = NOW() - INTERVAL 12 MONTH WHERE action = 'check.w0119'");
            await query("UPDATE userdata_deletions SET done_at = NOW() - INTERVAL 11 MONTH WHERE id = ?", [planned.id]);
            await cleanup();
            assert.deepEqual(await acted(), [ERASED, "check Weg"], "nach 11 Monaten noch zugeordnet");

            await query("UPDATE admin_audit SET created_at = NOW() - INTERVAL 14 MONTH WHERE action = 'check.w0119'");
            await query("UPDATE userdata_deletions SET done_at = NOW() - INTERVAL 13 MONTH WHERE id = ?", [planned.id]);
            await cleanup();
            assert.deepEqual(await acted(), ["0", "Gelöschte Person"], "nach 13 Monaten anonym");
            await query("DELETE FROM admin_audit WHERE action = 'check.w0119'");
        });

        await check("Löschung ausführen: kollidiert das Entfernen der ID mit einem Schlüssel, fällt die doppelte Zeile weg statt die Löschung zu stoppen", async () => {
            // av_reports: (Server, Ziel, Meldender) ist eindeutig. Eine früher gelöschte Person meldete dasselbe Ziel schon als '0'.
            // Moderation (dort liegen die Meldungen) wird hier gelöscht, nicht behalten wie im Test davor.
            await query("DELETE FROM userdata_rules WHERE area = 'moderation'");
            await query("INSERT INTO av_reports (guild_id, target_id, reporter_id, at) VALUES (?, ?, '0', ?), (?, ?, ?, ?)", [ERASE_GUILD, BYSTANDER, Date.now(), ERASE_GUILD, BYSTANDER, LEADER, Date.now()]);
            await query("INSERT INTO levels (guild_id, user_id, xp, level, updated_at) VALUES (?, ?, 10, 1, ?)", [ERASE_GUILD, LEADER, Date.now()]);

            const planned = await planDeletion({ userId: LEADER, userName: "check Leitung", dueAt: later(), reason: "check:db", by: { id: USERS.admin, name: "nutzer1" } });
            const result = await executeDeletion(config, planned.id);

            assert.ok(result, "ausgeführt");
            const reports = await query<{ reporter_id: string }[]>("SELECT reporter_id FROM av_reports WHERE guild_id = ? AND target_id = ?", [ERASE_GUILD, BYSTANDER]);
            assert.deepEqual(reports.map((row) => row.reporter_id), ["0"]);
        });

        await check("Löschung ausführen: Leitet die Person einen Club, bleibt der Club mit seinen Mitgliedern", async () => {
            const club = await query<{ insertId: number }>("INSERT INTO clubs (name, tag, leader_id) VALUES ('check:db Club', 'CHKDB', ?)", [CLUBBER]);
            await query("INSERT INTO club_members (club_id, user_id, role) VALUES (?, ?, 'leader'), (?, ?, 'member')", [Number(club.insertId), CLUBBER, Number(club.insertId), BYSTANDER]);

            const planned = await planDeletion({ userId: CLUBBER, userName: "check Club", dueAt: later(), reason: "check:db", by: { id: USERS.admin, name: "nutzer1" } });
            assert.ok(await executeDeletion(config, planned.id), "ausgeführt");

            const [row] = await query<{ leader_id: string }[]>("SELECT leader_id FROM clubs WHERE tag = 'CHKDB'");
            assert.equal(row?.leader_id, "0", "Club bleibt, die Leitung ist raus");
            const members = await query<{ user_id: string }[]>("SELECT user_id FROM club_members WHERE club_id = ?", [Number(club.insertId)]);
            assert.deepEqual(members.map((member) => member.user_id), [BYSTANDER]);
        });

        await check("Löschung ausführen: aus Server-Backups heraus, getrennt aufbewahrt, nach 30 Tagen endgültig weg", async () => {
            const BACKUPPER = "9999999999999999982";
            assert.equal(await ensureBackupDatabase(config), null, "Backup-Datenbank bereit");
            const backups = `\`${backupDatabaseName()}\`.guild_backups`;
            const data = packBackup({
                levels: [
                    { guild_id: ERASE_GUILD, user_id: BACKUPPER, xp: 5, level: 1, updated_at: 1 },
                    { guild_id: ERASE_GUILD, user_id: BYSTANDER, xp: 6, level: 1, updated_at: 1 },
                ],
            });
            const made = await query<{ insertId: number }>(`INSERT INTO ${backups} (guild_id, guild_name, kind, bytes, counts, data) VALUES (?, 'check:db', 'hand', ?, '{}', ?)`, [ERASE_GUILD, data.length, data]);
            // W-0119: ein Backup, in dem die Person nur im Discord-Teil steht (Mitglied mit Rolle, Bann mit Grund).
            const server = {
                counts: { roles: 1, channels: 0, members: 2, emojis: 0, stickers: 0, bans: 1 },
                members: [{ id: BACKUPPER, roles: ["500000000000000001"] }, { id: BYSTANDER, roles: [] }],
                bans: [{ id: BACKUPPER, reason: "check:db Grund" }],
                channels: [],
            };
            const serverData = packBackup({}, server);
            const serverOnly = await query<{ insertId: number }>(`INSERT INTO ${backups} (guild_id, guild_name, kind, parts, bytes, counts, server_counts, data) VALUES (?, 'check:db', 'hand', 'server', ?, '{}', ?, ?)`, [
                ERASE_GUILD,
                serverData.length,
                JSON.stringify(server.counts),
                serverData,
            ]);
            await query("INSERT INTO levels (guild_id, user_id, xp, level, updated_at) VALUES (?, ?, 10, 1, ?)", [ERASE_GUILD, BACKUPPER, Date.now()]);

            try {
                const planned = await planDeletion({ userId: BACKUPPER, userName: "check Backup", dueAt: later(), reason: "check:db", by: { id: USERS.admin, name: "nutzer1" } });
                assert.ok(await executeDeletion(config, planned.id), "ausgeführt");

                const [row] = await query<{ data: Buffer }[]>(`SELECT data FROM ${backups} WHERE id = ?`, [Number(made.insertId)]);
                assert.deepEqual(unpackBackup(row.data).levels.map((level) => level.user_id), [BYSTANDER]);
                assert.equal((await deletionOf(planned.id))?.backupPending, false);

                const [scrubbed] = await query<{ data: Buffer; server_counts: unknown }[]>(`SELECT data, server_counts FROM ${backups} WHERE id = ?`, [Number(serverOnly.insertId)]);
                const part = unpackServer(scrubbed.data);
                assert.deepEqual([part?.members, part?.bans], [[{ id: BYSTANDER, roles: [] }], []], "Discord-Teil ohne die Person");
                const counts = typeof scrubbed.server_counts === "string" ? JSON.parse(scrubbed.server_counts) : scrubbed.server_counts;
                assert.deepEqual([counts.members, counts.bans], [1, 0], "Zähler stimmen");

                const kept = await query<{ n: number }[]>(`SELECT COUNT(*) AS n FROM ${quarantineTable()} WHERE user_id = ?`, [BACKUPPER]);
                assert.equal(Number(kept[0].n), 2, "getrennt aufbewahrt, je Backup");

                await purgeQuarantine(Date.now() + 29 * 86_400_000);
                assert.equal(Number((await query<{ n: number }[]>(`SELECT COUNT(*) AS n FROM ${quarantineTable()} WHERE user_id = ?`, [BACKUPPER]))[0].n), 2, "nach 29 Tagen noch da");
                await purgeQuarantine(Date.now() + 31 * 86_400_000);
                assert.equal(Number((await query<{ n: number }[]>(`SELECT COUNT(*) AS n FROM ${quarantineTable()} WHERE user_id = ?`, [BACKUPPER]))[0].n), 0, "nach 31 Tagen weg");
            } finally {
                await query(`DELETE FROM ${backups} WHERE id IN (?, ?)`, [Number(made.insertId), Number(serverOnly.insertId)]);
                await query(`DELETE FROM ${quarantineTable()} WHERE user_id = ?`, [BACKUPPER]).catch(() => undefined);
                await query("DELETE FROM userdata_deletions WHERE user_id = ?", [BACKUPPER]);
            }
        });

        await check("Löschung ausführen: zwei Uhr-Runden zugleich löschen einmal; erreicht der Bot, ist nichts offen", async () => {
            const planned = await planDeletion({ userId: TWICE, userName: null, dueAt: later(), reason: "check:db", by: { id: USERS.admin, name: "nutzer1" } });
            const real = globalThis.fetch;
            const forgotten: string[] = [];

            globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
                const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                if (url.includes("/dcapi/admin/users/") && url.endsWith("/forget")) {
                    forgotten.push(url);

                    return new Response(null, { status: 204 });
                }

                return real(input, init);
            }) as typeof fetch;

            try {
                const results = await Promise.all([executeDeletion(config, planned.id), executeDeletion(config, planned.id)]);

                assert.equal(results.filter((entry) => entry !== null).length, 1);
                // W-0119: Beide Runden sagen dem Bot vor der Transaktion Bescheid, danach nur die, die gelöscht hat.
                assert.equal(forgotten.length, 3);
                assert.equal((await deletionOf(planned.id))?.forgetPending, false);
            } finally {
                globalThis.fetch = real;
            }
        });

        await check("Löschung (J-0067): Spalte userdata_deletions.apply_files aus Migration 033 existiert", async () => {
            const rows = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'userdata_deletions' AND COLUMN_NAME = 'apply_files'");

            assert.equal(Number(rows[0].n), 1, "Spalte apply_files fehlt, Migration 033 nicht eingespielt");
        });

        // Jeder Fall bekommt eine eigene Person (offene Löschung je Person ist einmalig) und räumt selbst auf.
        const APPLY = {
            partial: "9999999999999999960",
            down: "9999999999999999961",
            broken: "9999999999999999962",
            good: "9999999999999999963",
            gone: "9999999999999999964",
            big: "9999999999999999965",
        };
        const applyFolder = (submissionId: number) => ({ guildId: ERASE_GUILD, submissionId });
        const applyColumn = async (id: number): Promise<string | null> => (await query<{ apply_files: string | null }[]>("SELECT apply_files FROM userdata_deletions WHERE id = ?", [id]))[0].apply_files;
        const applyMake = async (userId: string, raw: string): Promise<number> => {
            const planned = await planDeletion({ userId, userName: "check Anhang", dueAt: later(), reason: "check:db", by: { id: USERS.admin, name: "nutzer1" } });

            await query("UPDATE userdata_deletions SET apply_files = ? WHERE id = ?", [raw, planned.id]);

            return planned.id;
        };
        /** Bot nachgestellt: lebende Bewerbungen werden übersprungen, down antwortet 503. Räumt die Löschungen der Personen am Ende weg. */
        const withApplyBot = async (users: string[], run: (bot: { sizes: number[]; warned: string[]; alive: Set<number>; down: boolean }) => Promise<void>): Promise<void> => {
            const real = globalThis.fetch;
            const warn = console.warn;
            const bot = { sizes: [] as number[], warned: [] as string[], alive: new Set<number>(), down: false };

            globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
                const { folders } = JSON.parse(String(init?.body)) as { folders: { guildId: string; submissionId: number }[] };

                bot.sizes.push(folders.length);

                if (bot.down) return new Response("{}", { status: 503 });

                return new Response(JSON.stringify({ removed: folders.filter((entry) => !bot.alive.has(entry.submissionId)).length, skipped: folders.filter((entry) => bot.alive.has(entry.submissionId)) }), { status: 200, headers: { "Content-Type": "application/json" } });
            }) as typeof fetch;
            console.warn = (...args: unknown[]) => void bot.warned.push(args.join(" "));

            try {
                await run(bot);
            } finally {
                globalThis.fetch = real;
                console.warn = warn;
                await query(`DELETE FROM userdata_deletions WHERE user_id IN (${users.map(() => "?").join(", ")})`, users);
            }
        };

        await check("Löschung (J-0067): Teilerfolg lässt nur den übersprungenen Ordner stehen", async () => {
            await withApplyBot([APPLY.partial], async (bot) => {
                bot.alive = new Set([2]);

                const id = await applyMake(APPLY.partial, JSON.stringify([applyFolder(1), applyFolder(2), applyFolder(3)]));

                assert.equal(await dropApplyFiles(config, id, USERS.admin), false);
                assert.deepEqual(JSON.parse((await applyColumn(id)) as string), [applyFolder(2)], "nur der übersprungene Ordner bleibt");
            });
        });

        await check("Löschung (J-0067): Bot nicht erreichbar lässt die Liste unverändert", async () => {
            await withApplyBot([APPLY.down], async (bot) => {
                const list = JSON.stringify([applyFolder(1), applyFolder(2)]);
                const id = await applyMake(APPLY.down, list);

                bot.down = true;
                assert.equal(await dropApplyFiles(config, id, USERS.admin), false);
                assert.deepEqual(JSON.parse((await applyColumn(id)) as string), JSON.parse(list));
            });
        });

        await check("Löschung (J-0067): kaputtes JSON hält die Runde nicht auf, gute Zeile wird erledigt", async () => {
            await withApplyBot([APPLY.broken, APPLY.good], async (bot) => {
                const broken = await applyMake(APPLY.broken, "{das ist kein json");
                const good = await applyMake(APPLY.good, JSON.stringify([applyFolder(5)]));

                await retryApplyFiles(config);
                assert.equal(await applyColumn(broken), null, "kaputte Liste: Spalte geleert");
                assert.ok(bot.warned.some((line) => line.includes(String(broken))), "und im Protokoll");
                assert.equal(await applyColumn(good), null, "gute Zeile in derselben Runde erledigt");
            });
        });

        await check("Löschung (J-0067): retryApplyFiles lässt lebende Bewerbung offen und leert die Spalte, sobald sie weg ist", async () => {
            await withApplyBot([APPLY.gone], async (bot) => {
                bot.alive = new Set([2]);

                const id = await applyMake(APPLY.gone, JSON.stringify([applyFolder(2)]));

                await retryApplyFiles(config);
                assert.deepEqual(JSON.parse((await applyColumn(id)) as string), [applyFolder(2)], "lebende Bewerbung bleibt offen");

                bot.alive = new Set();
                await retryApplyFiles(config);
                assert.equal(await applyColumn(id), null);
            });
        });

        await check("Löschung (J-0067): große Liste wird in Stücken zu höchstens 200 gesendet", async () => {
            await withApplyBot([APPLY.big], async (bot) => {
                const id = await applyMake(APPLY.big, JSON.stringify(Array.from({ length: 450 }, (_, index) => applyFolder(index + 10))));

                assert.equal(await dropApplyFiles(config, id, USERS.admin), true);
                assert.deepEqual(bot.sizes, [200, 200, 50]);
                assert.equal(await applyColumn(id), null);
            });
        });
    } finally {
        await eraseTidy();
    }

    section("Nutzerdaten: Löschung über Routen, Knöpfe und Uhr");

    const P1 = "9999999999999999989";
    const P2 = "9999999999999999988";
    const P3 = "9999999999999999987";
    const ROUTE_GUILD = "9999999999999999986";
    const [{ id: routeAuditBefore }] = await query<{ id: number | null }[]>("SELECT COALESCE(MAX(id), 0) AS id FROM admin_audit");
    const routeTidy = async (): Promise<void> => {
        await query("DELETE FROM levels WHERE guild_id = ?", [ROUTE_GUILD]);
        await query("DELETE FROM userdata_deletions WHERE user_id IN (?, ?, ?)", [P1, P2, P3]);
        await query("DELETE FROM admin_audit WHERE id > ? AND action LIKE 'userdata.%'", [Number(routeAuditBefore)]);
    };
    /** Discord nachgestellt: DM-Kanal, Nachricht, Ändern; Profile unbekannt. refuse: Die Person nimmt keine DMs an. */
    const withDms = async (refuse: boolean, run: (sent: { url: string; body: string }[]) => Promise<void>): Promise<void> => {
        const real = globalThis.fetch;
        const sent: { url: string; body: string }[] = [];
        const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (!url.startsWith("https://discord.com/api")) return real(input, init);

            if (url.endsWith("/users/@me/channels")) return json({ id: "500000000000000011" });
            if (/\/users\/\d+$/.test(url)) return json({ message: "Unknown User" }, 404);
            if (url.endsWith("/channels/500000000000000011/messages") && init?.method === "POST") {
                const payload = init.body instanceof FormData ? String(init.body.get("payload_json")) : String(init.body);
                sent.push({ url, body: payload });

                return refuse ? json({ code: 50007 }, 403) : json({ id: `5000000000000000${20 + sent.length}` });
            }

            return json({ flags: 1 << 15, components: [{ type: 12 }, { type: 1 }] });
        }) as typeof fetch;

        try {
            await run(sent);
        } finally {
            globalThis.fetch = real;
        }
    };
    const plan = (id: string) => write("POST", `/api/userdata/${id}/loeschung`, { dueAt: new Date(Date.now() + 10 * 60_000).toISOString(), reason: "check:db", confirm: id });
    const internal = (deletion: number, action: string, as: string) =>
        app.inject({ method: "POST", url: `/internal/userdata/${deletion}/${action}`, headers: { authorization: `Bearer ${signToken(SECRET, `discord:${as}`, ["userdata"])}` } });

    await routeTidy();

    try {
        const now = Date.now();
        await query("INSERT INTO levels (guild_id, user_id, xp, level, updated_at) VALUES (?, ?, 10, 1, ?), (?, ?, 10, 1, ?), (?, ?, 10, 1, ?)", [ROUTE_GUILD, P1, now, ROUTE_GUILD, P2, now, ROUTE_GUILD, P3, now]);

        await check("Löschung planen per Route: Ankündigung als Bild mit Knöpfen, Stand „zugestellt“, Protokoll", async () => {
            await withDms(false, async (sent) => {
                const answer = await plan(P1);
                assert.equal(answer.statusCode, 200, answer.body);

                const deletion = answer.json() as IDeletion;
                assert.deepEqual([deletion.state, deletion.dmState], ["geplant", "zugestellt"]);
                assert.equal(deletion.userName, null, "ohne bekannten Namen bleibt er leer, nicht der Gruß „du“");
                assert.equal(sent.length, 1);
                assert.match(sent[0].body, new RegExp(`ud:copy:${deletion.id}`));
            });

            const [row] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE id > ? AND action = 'userdata.plan' AND target = ?", [Number(routeAuditBefore), P1]);
            assert.equal(Number(row.n), 1);
        });

        await check("Löschung planen: zwei Klicks gleichzeitig ergeben eine", async () => {
            await withDms(false, async () => {
                const both = await Promise.all([plan(P2), plan(P2)]);

                assert.deepEqual(both.map((answer) => answer.statusCode).sort(), [200, 409], both.map((answer) => answer.body).join(" | "));
            });
        });

        await check("Löschung planen: nimmt die Person keine DMs an, läuft sie trotzdem, Protokoll sagt es", async () => {
            await withDms(true, async () => {
                const deletion = (await plan(P3)).json() as IDeletion;

                assert.deepEqual([deletion.state, deletion.dmState], ["geplant", "nicht_zustellbar"]);
            });

            const [row] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE id > ? AND action = 'userdata.dm' AND target = ?", [Number(routeAuditBefore), P3]);
            assert.equal(Number(row.n), 1);
        });

        await check("Knöpfe: anhalten nur die Person selbst; danach keine Kopie mehr", async () => {
            const deletion = await openDeletionOf(P1);
            assert.ok(deletion);

            await withDms(false, async (sent) => {
                assert.equal((await internal(deletion.id, "stop", P2)).statusCode, 403);

                const stopped = await internal(deletion.id, "stop", P1);
                assert.equal(stopped.statusCode, 200, stopped.body);
                assert.equal((await deletionOf(deletion.id))?.state, "angehalten");
                assert.equal(sent.length, 1, "DM „angehalten“");
                assert.equal((await internal(deletion.id, "copy", P1)).statusCode, 409);
            });
        });

        await check("Knöpfe: kommt die Kopie nicht an, sagt die Antwort das und der nächste Versuch geht sofort", async () => {
            const deletion = await openDeletionOf(P3);
            assert.ok(deletion);

            await withDms(true, async () => {
                const answer = await internal(deletion.id, "copy", P3);
                assert.equal(answer.statusCode, 502, answer.body);
            });
            assert.equal((await deletionOf(deletion.id))?.copyAt, null);
        });

        await check("Knöpfe: Kopie als Datei, höchstens alle 5 Minuten", async () => {
            const deletion = await openDeletionOf(P3);
            assert.ok(deletion);

            await withDms(false, async (sent) => {
                assert.equal((await internal(deletion.id, "copy", P3)).statusCode, 200);
                assert.match(sent[0]?.body ?? "", /"type":13/, "die Kopie hängt als Datei dran");
                assert.match(sent[0]?.body ?? "", new RegExp(`rl-nexus-kopie-${P3}-[0-9-]+\\.html`), "zum Lesen");
                assert.match(sent[0]?.body ?? "", new RegExp(`rl-nexus-kopie-${P3}-[0-9-]+\\.json`), "für Programme");
                assert.equal((await internal(deletion.id, "copy", P3)).statusCode, 429);
            });
        });

        await check("Übersicht zählt angehaltene Löschungen", async () => {
            assert.ok(((await get("/api/overview")).json() as IOverview).halted >= 1);
        });

        await check("Abbrechen per Route: abgebrochen, DM dazu, Protokoll", async () => {
            const deletion = await openDeletionOf(P1);
            assert.ok(deletion);

            await withDms(false, async (sent) => {
                const answer = await write("POST", `/api/userdata/loeschungen/${deletion.id}/abbrechen`, {});
                assert.equal(answer.statusCode, 200, answer.body);
                assert.equal((answer.json() as IDeletion).state, "abgebrochen");
                assert.equal(sent.length, 1);
            });
        });

        await check("Neu planen: eine angehaltene Löschung wird nur mit replace ersetzt, ohne DM „abgebrochen“", async () => {
            await withDms(false, async (sent) => {
                const first = (await plan(P1)).json() as IDeletion;
                assert.equal((await internal(first.id, "stop", P1)).statusCode, 200);
                assert.equal((await plan(P1)).statusCode, 409);

                const before = sent.length;
                const again = await write("POST", `/api/userdata/${P1}/loeschung`, { dueAt: new Date(Date.now() + 20 * 60_000).toISOString(), reason: "check:db neu", confirm: P1, replace: true });
                assert.equal(again.statusCode, 200, again.body);
                assert.equal((await deletionOf(first.id))?.state, "abgebrochen");
                assert.equal(sent.length - before, 1, "nur die neue Ankündigung");
            });
        });

        await check("Uhr: eine fällige Löschung wird ausgeführt, die DM „Erledigt“ hat den Beleg als PDF; der Beleg ist vorher 409", async () => {
            const deletion = await openDeletionOf(P2);
            assert.ok(deletion);
            assert.equal((await get(`/api/userdata/loeschungen/${deletion.id}/beleg`)).statusCode, 409);

            await query("UPDATE userdata_deletions SET due_at = ? WHERE id = ?", [new Date(Date.now() - 1000), deletion.id]);
            await withDms(false, async (sent) => {
                await deletionRound(config);

                const done = sent.find((message) => message.body.includes(`rl-nexus-loeschung-${deletion.id}.pdf`));
                assert.ok(done, sent.map((message) => message.body.slice(0, 120)).join(" | "));
                assert.match(done.body, /"type":13/);
            });
            assert.equal((await deletionOf(deletion.id))?.state, "geloescht");

            const receipt = await get(`/api/userdata/loeschungen/${deletion.id}/beleg`);
            assert.equal(receipt.statusCode, 200);
            assert.match(String(receipt.headers["content-type"]), /application\/pdf/);
            assert.equal(receipt.rawPayload.subarray(0, 4).toString("ascii"), "%PDF");
        });

        await check("Uhr: Nachweise älter als 3 Jahre verschwinden, jüngere bleiben", async () => {
            const daysAgo = (days: number): Date => new Date(Date.now() - days * 86_400_000);

            await query(
                `INSERT INTO userdata_deletions (user_id, state, due_at, reason, planned_by, planned_name, done_at, cancelled_at, created_at) VALUES
                 (?, 'geloescht', ?, 'check:db Nachweis', '0', 'check', ?, NULL, ?),
                 (?, 'abgebrochen', ?, 'check:db Nachweis', '0', 'check', NULL, ?, ?),
                 (?, 'geloescht', ?, 'check:db Nachweis', '0', 'check', ?, NULL, ?)`,
                [P1, daysAgo(1100), daysAgo(1100), daysAgo(1101), P2, daysAgo(1100), daysAgo(1100), daysAgo(1101), P3, daysAgo(700), daysAgo(700), daysAgo(701)]
            );
            await forgetOldDeletions();

            const left = await query<{ user_id: string }[]>("SELECT user_id FROM userdata_deletions WHERE reason = 'check:db Nachweis'");
            assert.deepEqual(left.map((row) => row.user_id), [P3]);
        });

        await check("Liste der Löschungen: offene zuerst, mit Zahlen", async () => {
            const list = (await get("/api/userdata/loeschungen?filter=offen")).json() as { deletions: IDeletion[]; counts: { running: number } };

            assert.ok(list.deletions.some((entry) => entry.userId === P3));
            assert.ok(list.counts.running >= 1);
        });
    } finally {
        await routeTidy();
    }

    section("Statusmeldung in Discord");

    /*
        Die Prüfungen schreiben in dieselbe Zeile wie der Betrieb. Läuft nebenan
        ein echter Server, fände der seine Nachricht danach nicht mehr und
        schriebe eine zweite in den Kanal. Deshalb: vorher merken, hinterher
        zurückschreiben.
    */
    const stateOf = async (name: string): Promise<string | null> =>
        (await query<{ value: string }[]>("SELECT value FROM admin_state WHERE name = ?", [name]))[0]?.value ?? null;
    const setState = async (name: string, value: string | null): Promise<void> => {
        if (value === null) await query("DELETE FROM admin_state WHERE name = ?", [name]);
        else await query("INSERT INTO admin_state (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [name, value]);
    };

    const liveMessage = await stateOf(STATE_KEYS.message);

    // Die Prüfungen fangen bei null an: Der erste Durchlauf soll schreiben, nicht ändern.
    await setState(STATE_KEYS.message, null);

    interface IDiscordCall {
        readonly method: string;
        readonly url: string;
        readonly body: Record<string, unknown> | null;
        /** Was als files[0], files[1], … mitging. */
        readonly files: readonly { readonly name: string; readonly type: string; readonly size: number }[];
    }

    /** Discord nachstellen: Jeder Aufruf an den Kanal wird mitgeschrieben und von `respond` beantwortet. */
    const withDiscord = async (respond: (call: IDiscordCall) => Response, run: (calls: IDiscordCall[]) => Promise<void>): Promise<void> => {
        const calls: IDiscordCall[] = [];
        const real = globalThis.fetch;

        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            // Alle Test-Kanäle fangen mit dieser Ziffernfolge an, echte nie.
            if (!url.includes("/channels/9000000000000000")) return real(input, init);

            let call: IDiscordCall;

            if (init?.body instanceof FormData) {
                const json = init.body.get("payload_json");
                const files = [...init.body.entries()].filter(([key]) => key.startsWith("files[")).map(([, value]) => value as File);

                // Als Blob wäre payload_json eine Datei namens „blob“, und Discord
                // legte die Nachricht als Anhang statt als Inhalt ab.
                assert.equal(typeof json, "string", "payload_json muss ein Textfeld sein, keine Datei");

                call = { method: init.method ?? "GET", url, body: JSON.parse(json as string), files: files.map((file) => ({ name: file.name, type: file.type, size: file.size })) };
            } else {
                call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null, files: [] };
            }

            calls.push(call);

            return respond(call);
        }) as typeof fetch;

        try {
            await run(calls);
        } finally {
            globalThis.fetch = real;
        }
    };

    /** Was Discord ändert: alles außer dem Lesen des Kanals fürs Aufräumen. */
    const writes = (calls: readonly IDiscordCall[]): IDiscordCall[] => calls.filter((call) => call.method !== "GET");

    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

    /**
     * So antwortet Discord auf eine angenommene Nachricht: mit Flag, und das
     * Banner steckt mit seiner attachment_id in der Galerie. `attachments` an
     * der Nachricht bleibt bei Components V2 leer.
     */
    const posted = (id: string): Response =>
        json({ id, flags: 1 << 15, attachments: [], components: [{ type: 17, components: [{ type: 12, items: [{ media: { attachment_id: `${id}9` } }] }] }] });
    const statusConfig = loadConfig({ ...ENV, ...DATABASE_ENV, STATUS_CHANNEL_ID: CHANNEL }, []);

    interface IPart {
        readonly type: number;
        readonly content?: string;
        readonly accent_color?: number;
        readonly items?: readonly { readonly media: { readonly url: string } }[];
        readonly components?: readonly IPart[];
        readonly accessory?: IPart;
    }

    const textsOf = (parts: readonly IPart[]): string[] => parts.flatMap((part) => [...(part.content === undefined ? [] : [part.content]), ...textsOf(part.components ?? [])]);
    const countOf = (parts: readonly IPart[]): number => parts.reduce((sum, part) => sum + 1 + countOf(part.components ?? []) + (part.accessory ? 1 : 0), 0);

    /** Was in einem Aufruf an Discord stehen muss, egal ob geschrieben oder geändert. */
    const assertComplete = (call: IDiscordCall): void => {
        // Die Bilder gehen jedes Mal mit, Kopfbild als files[0], dann die vier Karten.
        assert.deepEqual(
            call.files.map((file) => [file.name, file.type]),
            STATUS_IMAGES.map((name) => [name, "image/png"])
        );
        assert.ok(call.files.every((file) => file.size > 5_000), `Bilder: ${call.files.map((file) => file.size).join(", ")} Byte`);

        // Components V2: ohne das Flag nimmt Discord `components` nicht an,
        // und `content`/`embeds` dürfen dann nicht mehr dabei sein.
        const sent = call.body as { flags: number; content?: unknown; embeds?: unknown; attachments: unknown; components: IPart[] };
        assert.equal(sent.flags, 1 << 15);
        assert.deepEqual([sent.content, sent.embeds], [undefined, undefined]);
        assert.deepEqual(
            sent.attachments,
            STATUS_IMAGES.map((filename, id) => ({ id, filename }))
        );

        // Der erste Container trägt das Kopfbild und zeigt auf die mitgeschickte Datei, darunter eine Zeile.
        const containers = sent.components.filter((part) => part.type === 17);
        assert.ok(containers.every((container) => (container.accent_color ?? 0) > 0));
        assert.equal(containers[0].components?.[0].type, 12);
        assert.equal(containers[0].components?.[0].items?.[0].media.url, `attachment://${STATUS_IMAGES[0]}`);

        const texts = textsOf(sent.components);
        assert.match(texts[0], /^-# Geprüft <t:\d+:R>/);

        // Die vier Karten als eigene Galerie.
        const cards = sent.components.find((part, index) => index > 0 && part.type === 12);
        assert.deepEqual(
            cards?.items?.map((item) => item.media.url),
            STATUS_IMAGES.slice(1).map((name) => `attachment://${name}`)
        );
        assert.ok(!texts.join("\n").includes("Kontakt"), "keine Kontaktnachrichten");

        // Discords Grenzen: höchstens 40 Bausteine, 4000 Zeichen Text.
        assert.ok(countOf(sent.components) <= 40, `${countOf(sent.components)} Bausteine`);
        assert.ok(texts.join("").length <= 4000, `${texts.join("").length} Zeichen`);
    };

    await check("Erst schreiben, dann dieselbe Nachricht ändern, beides mit dem Banner", async () => {
        await withDiscord(
            () => posted("900000000000000001"),
            async (calls) => {
                await updateStatusPost(statusConfig);

                assert.equal(writes(calls).length, 1);
                assert.equal(writes(calls)[0].method, "POST");
                assertComplete(writes(calls)[0]);

                // Die ID steht in der Datenbank und überlebt damit den Neustart.
                assert.equal(await stateOf(stateKey(CHANNEL)), "900000000000000001");

                // Der zweite Durchlauf ändert dieselbe Nachricht - mit dem Bild:
                // Discord findet attachment:// beim Ändern sonst nicht.
                await updateStatusPost(statusConfig);
                assert.equal(writes(calls).length, 2);
                assert.equal(writes(calls)[1].method, "PATCH");
                assert.match(writes(calls)[1].url, /\/messages\/900000000000000001$/);
                assertComplete(writes(calls)[1]);
            }
        );
    });

    await check("Ist die Nachricht gelöscht, wird eine neue geschrieben", async () => {
        await withDiscord(
            (call) => (call.method === "PATCH" ? json({ code: 10008 }, 404) : posted("900000000000000002")),
            async (calls) => {
                await updateStatusPost(statusConfig);

                assert.deepEqual(
                    writes(calls).map((call) => call.method),
                    ["PATCH", "POST"]
                );
                assert.equal(await stateOf(stateKey(CHANNEL)), "900000000000000002");
            }
        );
    });

    await check("Gehört die Nachricht einer anderen Application, wird eine eigene geschrieben", async () => {
        // So antwortet Discord, wenn lokal die Dev-Application die Nachricht des Produktiv-Bots ändern will.
        await withDiscord(
            (call) => (call.method === "PATCH" ? json({ message: "Cannot edit a message authored by another user", code: 50005 }, 403) : posted("900000000000000003")),
            async (calls) => {
                await updateStatusPost(statusConfig);

                assert.deepEqual(
                    writes(calls).map((call) => call.method),
                    ["PATCH", "POST"]
                );
                assert.equal(await stateOf(stateKey(CHANNEL)), "900000000000000003");
            }
        );
    });

    await check("Jeder andere Fehler fällt auf, statt den Kanal mit neuen Nachrichten zu füllen", async () => {
        await withDiscord(
            () => json({ message: "Missing Permissions", code: 50013 }, 403),
            async (calls) => {
                await updateStatusPost(statusConfig);

                assert.deepEqual(
                    writes(calls).map((call) => call.method),
                    ["PATCH"]
                );
                assert.equal(await stateOf(stateKey(CHANNEL)), "900000000000000003");
            }
        );
    });

    await check("Kommt die Nachricht unvollständig an, wird sie gelöscht und nichts gemerkt", async () => {
        // Zwei Arten, wie es schiefgehen kann: ohne Flag (so sah es aus, als
        // payload_json als Datei hinausging) und mit Flag, aber ohne Banner.
        const broken = [
            json({ id: "900000000000000004", flags: 0, attachments: [{ id: "900000000000000054", filename: "blob" }] }),
            json({ id: "900000000000000004", flags: 1 << 15, attachments: [], components: [{ type: 17, components: [{ type: 10, content: "nur Text" }] }] }),
        ];

        for (const answer of broken) {
            await setState(stateKey(CHANNEL), null);

            await withDiscord(
                (call) => (call.method === "DELETE" ? new Response(null, { status: 204 }) : answer.clone()),
                async (calls) => {
                    await updateStatusPost(statusConfig);

                    assert.deepEqual(
                        writes(calls).map((call) => call.method),
                        ["POST", "DELETE"]
                    );
                    assert.match(writes(calls)[1].url, /\/messages\/900000000000000004$/);
                    assert.equal(await stateOf(stateKey(CHANNEL)), null);
                }
            );
        }
    });

    await check("Im Kanal bleibt nur die Statusmeldung: neuere gesammelt gelöscht, ältere als 14 Tage einzeln", async () => {
        await setState(stateKey(CHANNEL), "900000000000000001");
        const now = new Date().toISOString();

        await withDiscord(
            (call) => {
                if (call.method === "GET") {
                    return json([
                        { id: "900000000000000001", timestamp: now },
                        { id: "900000000000000061", timestamp: now },
                        { id: "900000000000000062", timestamp: now },
                        { id: "900000000000000063", timestamp: new Date(Date.now() - 20 * 24 * 60 * 60_000).toISOString() },
                    ]);
                }

                return call.method === "PATCH" ? json({ id: "900000000000000001" }) : new Response(null, { status: 204 });
            },
            async (calls) => {
                await updateStatusPost(statusConfig);

                assert.deepEqual(
                    calls.map((call) => [call.method, call.url.replace(/^.*\/channels\/\d+/, "")]),
                    [
                        ["PATCH", "/messages/900000000000000001"],
                        ["GET", "/messages?limit=100"],
                        ["POST", "/messages/bulk-delete"],
                        ["DELETE", "/messages/900000000000000063"],
                    ]
                );
                assert.deepEqual(calls[2].body, { messages: ["900000000000000061", "900000000000000062"] });
                // Für „Statusmeldung“ auf der Übersicht.
                assert.ok(Date.now() - Date.parse(lastStatusPost() ?? "") < 60_000);
            }
        );
    });

    await check("Eine einzelne fremde Nachricht wird einzeln gelöscht, steht nur die Meldung drin, passiert nichts", async () => {
        const now = new Date().toISOString();
        let channel = [
            { id: "900000000000000001", timestamp: now },
            { id: "900000000000000064", timestamp: now },
        ];

        await withDiscord(
            (call) => (call.method === "GET" ? json(channel) : call.method === "PATCH" ? json({ id: "900000000000000001" }) : new Response(null, { status: 204 })),
            async (calls) => {
                await updateStatusPost(statusConfig);
                assert.deepEqual(writes(calls).map((call) => call.method), ["PATCH", "DELETE"]);
                assert.match(writes(calls)[1].url, /\/messages\/900000000000000064$/);

                channel = [{ id: "900000000000000001", timestamp: now }];
                calls.length = 0;
                await updateStatusPost(statusConfig);
                assert.deepEqual(calls.map((call) => call.method), ["PATCH", "GET"]);
            }
        );
    });

    await check("Eine frisch geschriebene Meldung bleibt beim Aufräumen stehen", async () => {
        await setState(stateKey(CHANNEL), null);
        const now = new Date().toISOString();

        await withDiscord(
            (call) =>
                call.method === "GET"
                    ? json([
                          { id: "900000000000000005", timestamp: now },
                          { id: "900000000000000065", timestamp: now },
                      ])
                    : call.method === "POST"
                      ? posted("900000000000000005")
                      : new Response(null, { status: 204 }),
            async (calls) => {
                await updateStatusPost(statusConfig);

                assert.deepEqual(writes(calls).map((call) => [call.method, call.url.replace(/^.*\/channels\/\d+/, "")]), [
                    ["POST", "/messages"],
                    ["DELETE", "/messages/900000000000000065"],
                ]);
                assert.equal(await stateOf(stateKey(CHANNEL)), "900000000000000005");
            }
        );
    });

    await check("Status-Knopf: zwei gleichzeitige Klicks ergeben eine Runde, ein Klick 5 Sekunden später bekommt 429", async () => {
        await setState(stateKey(CHANNEL), "900000000000000005");
        // Weit in der Zukunft, damit kein Klick aus einem anderen Check die Sperre hält.
        const at = Date.now() + 3_600_000;

        await withDiscord(
            (call) => (call.method === "GET" ? json([]) : json({ id: "900000000000000005" })),
            async (calls) => {
                const [first, second] = await Promise.all([refreshNow(statusConfig, at), refreshNow(statusConfig, at)]);

                assert.equal(first, second, "beide bekommen dasselbe Ergebnis");
                assert.deepEqual(writes(calls).map((call) => call.method), ["PATCH"]);
                assert.deepEqual(first.channels.map((channel) => [channel.id, channel.ok]), [[CHANNEL, true]]);

                await assert.rejects(refreshNow(statusConfig, at + 5000), (error: unknown) => (error as { statusCode?: number }).statusCode === 429);
                assert.equal(writes(calls).length, 1, "der abgewiesene Klick geht nicht zu Discord");
            }
        );
    });

    await check("Ohne Kanal passiert nichts", async () => {
        await withDiscord(
            () => json({}),
            async (calls) => {
                await updateStatusPost(loadConfig({ ...ENV, ...DATABASE_ENV }, []));
                assert.equal(calls.length, 0);
            }
        );
    });

    await check("Mehrere Kanäle: jeder bekommt seine eigene Nachricht und merkt sich deren ID", async () => {
        const two = loadConfig(
            { ...ENV, ...DATABASE_ENV, DEV_CLIENT_ID: "222222222222222222", DEV_CLIENT_SECRET: "dev", DEV_CLIENT_TOKEN: "dev", DEV_STATUS_CHANNEL_IDS: "900000000000000010,900000000000000011" },
            ["--dev"]
        );

        await withDiscord(
            (call) => (call.method === "POST" ? posted(call.url.includes("900000000000000010") ? "900000000000000020" : "900000000000000021") : json({}, 404)),
            async (calls) => {
                await updateStatusPost(two);

                assert.deepEqual(
                    calls.filter((call) => call.method === "POST").map((call) => call.url.replace(/^.*\/channels\//, "")),
                    ["900000000000000010/messages", "900000000000000011/messages"]
                );
                assert.equal(await stateOf(stateKey("900000000000000010")), "900000000000000020");
                assert.equal(await stateOf(stateKey("900000000000000011")), "900000000000000021");
            }
        );
    });

    await check("Eine gemerkte ID von früher (ohne Kanal) wird weiter geändert statt neu geschrieben", async () => {
        const old = loadConfig({ ...ENV, ...DATABASE_ENV, STATUS_CHANNEL_ID: "900000000000000012" }, []);
        await setState(STATE_KEYS.message, "900000000000000050");

        try {
            await withDiscord(
                () => json({ id: "900000000000000050" }),
                async (calls) => {
                    await updateStatusPost(old);

                    assert.deepEqual(writes(calls).map((call) => [call.method, call.url.replace(/^.*\/channels\//, "")]), [["PATCH", "900000000000000012/messages/900000000000000050"]]);
                    assert.equal(await stateOf(stateKey("900000000000000012")), "900000000000000050");
                }
            );
        } finally {
            await setState(STATE_KEYS.message, null);
        }
    });

    // Kanalwahl (K2): ein Server mit zwei Textkanälen, der Bot darf dort alles.
    // Läuft zuletzt in diesem Abschnitt, weil danach ein Test-Kanal gewählt bleibt.
    const OLD = "900000000000000030";
    const NEW = "900000000000000031";
    const withGuild = async (run: () => Promise<void>): Promise<void> => {
        const real = globalThis.fetch;

        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

            if (url.endsWith("/users/@me")) return json({ id: "900000000000000070" });
            if (url.endsWith(`/guilds/${config.guildId}/channels`)) return json([OLD, NEW].map((id, position) => ({ id, name: `check-${position}`, type: 0, position })));
            if (url.endsWith(`/guilds/${config.guildId}/roles`)) return json([{ id: config.guildId, permissions: String(1 << 3) }]);
            if (url.includes(`/guilds/${config.guildId}/members/`)) return json({ roles: [] });

            return real(input, init);
        }) as typeof fetch;

        try {
            await run();
        } finally {
            globalThis.fetch = real;
        }
    };
    const choose = (channelId: string) => write("PUT", "/api/status/discord/channel", { channelId, confirm: true });
    const answer = (call: IDiscordCall): Response =>
        call.method === "GET" ? json([]) : call.method === "DELETE" ? new Response(null, { status: 204 }) : posted(call.url.includes(OLD) ? "900000000000000040" : "900000000000000041");

    await check("Statuskanal: ein Kanal, der nicht auf dem Server liegt, gibt 400, und Discord bekommt nichts", async () => {
        await withGuild(() =>
            withDiscord(answer, async (calls) => {
                const response = await choose("900000000000000099");

                assert.deepEqual([response.statusCode, response.json().error], [400, "Diesen Textkanal gibt es auf dem Server nicht."]);
                assert.deepEqual(writes(calls), []);
                assert.equal(await stateOf("status_channel"), null);
            })
        );
    });

    await check("Statuskanal wechseln: neue Meldung im neuen Kanal, alte weg, Wahl gespeichert, Protokoll", async () => {
        const snapshot = statusSnapshot();
        assert.ok(snapshot, "aus den Checks davor gibt es einen Stand");

        await withGuild(async () => {
            assert.equal((await withDiscord(answer, async () => assert.equal((await choose(OLD)).statusCode, 200)), await stateOf("status_channel")), OLD);

            // Genau während die alte Meldung gelöscht wird, startet eine Runde von selbst.
            let racing: Promise<unknown> = Promise.resolve();

            await withDiscord(
                (call) => {
                    if (call.method === "DELETE") racing = updateStatusPost(config, snapshot);

                    return answer(call);
                },
                async (calls) => {
                    const response = await choose(NEW);
                    await racing;

                    assert.equal(response.statusCode, 200, response.body);

                    const removed = calls.findIndex((call) => call.method === "DELETE");
                    assert.ok(removed >= 0, "die alte Meldung wird gelöscht");
                    assert.ok(calls[removed].url.includes(`/channels/${OLD}/messages/900000000000000040`));
                    assert.deepEqual(
                        writes(calls.slice(removed + 1)).filter((call) => call.url.includes(OLD)),
                        [],
                        "nach dem Löschen schreibt niemand mehr in den alten Kanal"
                    );
                    assert.ok(writes(calls).some((call) => call.method === "POST" && call.url.includes(`/channels/${NEW}/messages`)));
                }
            );
        });

        assert.equal(await stateOf("status_channel"), NEW);
        assert.equal(await stateOf(stateKey(OLD)), null);

        const [row] = await query<{ detail: string }[]>("SELECT detail FROM admin_audit WHERE action = 'status.channel' AND target = ? ORDER BY id DESC LIMIT 1", [NEW]);
        assert.match(row?.detail ?? "", / → #check-1$/);
        await query("DELETE FROM admin_audit WHERE action = 'status.channel' AND target IN (?, ?)", [OLD, NEW]);
    });

    await check("Zwei gleichzeitige Wechsel: einer gewinnt, der andere bekommt 409", async () => {
        await withGuild(() =>
            withDiscord(answer, async () => {
                const both = await Promise.all([choose(OLD), choose(OLD)]);

                assert.deepEqual(both.map((response) => response.statusCode).sort(), [200, 409], both.map((response) => response.body).join(" | "));
            })
        );
        await query("DELETE FROM admin_audit WHERE action = 'status.channel' AND target IN (?, ?)", [OLD, NEW]);
    });

    await check("Die echte Nachrichten-ID steht hinterher wieder da", async () => {
        await setState(STATE_KEYS.message, liveMessage);

        assert.equal(await stateOf(STATE_KEYS.message), liveMessage);
    });

    section("Shop");

    const stripe = new FakeStripe();
    setStripeGateway(stripe);
    const before = ((await get("/api/shop/settings")).json() as IShopSettingsView).settings;
    const PRODUCT = {
        title: "check:db Monat",
        description: "",
        bullets: ["Alle Module"],
        kind: "subscription",
        durationDays: null,
        priceCents: 499,
        badge: "",
        roleId: "500000000000000001",
        visible: true,
    };

    // Echte Produkte in der lokalen Datenbank. Gibt es sichtbare, überspringt der
    // Test der Bezahlschranke sich selbst, statt falsch zu scheitern.
    const realProducts = ((await get("/api/shop/products")).json() as IShopProductList).products.filter((product) => !product.title.startsWith("check:db"));

    try {
        await check("Einstellungen lassen sich lesen und speichern", async () => {
            assert.equal((await write("PUT", "/api/shop/settings", { ...before, trialDays: 9 })).statusCode, 204);
            assert.equal(((await get("/api/shop/settings")).json() as IShopSettingsView).settings.trialDays, 9);
        });

        await check("Modus: Shop und Bezahlschranke folgen ihm, die Einstellungen ändern ihn nicht", async () => {
            const now = await readShopSettings();
            assert.equal(now.mode === "paid", now.paywall);
            assert.equal(now.paywall, now.shopOpen);

            assert.equal((await write("PUT", "/api/shop/settings", { ...before, paywall: !now.paywall, shopOpen: !now.shopOpen })).statusCode, 204);
            const after = await readShopSettings();
            assert.deepEqual([after.mode, after.paywall, after.shopOpen], [now.mode, now.paywall, now.shopOpen]);
        });

        await check("Ein Produkt anlegen, ändern, sortieren", async () => {
            const first = await write("POST", "/api/shop/products", PRODUCT);
            assert.equal(first.statusCode, 200);
            const a = first.json().product;
            assert.equal(a.stripePriceId?.startsWith("price_check"), true);

            const second = (await write("POST", "/api/shop/products", { ...PRODUCT, title: "check:db Jahr", kind: "one_time", durationDays: 365, priceCents: 4499 })).json().product;
            assert.equal(second.sort > a.sort, true);

            const changed = (await write("PUT", `/api/shop/products/${a.id}`, { ...PRODUCT, priceCents: 599 })).json().product;
            assert.equal(changed.priceCents, 599);
            assert.equal(stripe.calls.includes(`archiv ${a.stripePriceId}`), true);

            const all = ((await get("/api/shop/products")).json() as IShopProductList).products.map((product) => product.id);
            const reversed = [...all].reverse();
            assert.equal((await write("PUT", "/api/shop/products/order", { ids: reversed })).statusCode, 204);
            assert.deepEqual(((await get("/api/shop/products")).json() as IShopProductList).products.map((product) => product.id), reversed);

            // Veraltete Liste: ein Produkt fehlt.
            const stale = await write("PUT", "/api/shop/products/order", { ids: reversed.slice(1) });
            assert.equal(stale.statusCode, 409);
        });

        await check("Die Bezahlschranke sperrt niemanden aus", async () => {
            if (realProducts.some((product) => product.visible)) {
                console.log("        (übersprungen: Es gibt echte sichtbare Produkte in dieser Datenbank.)");
                return;
            }

            const mine = ((await get("/api/shop/products")).json() as IShopProductList).products.filter((product) => product.title.startsWith("check:db"));
            // Der Body zum Speichern aus einem gelesenen Produkt, nur „sichtbar“ geändert.
            const hidden = (product: IShopProduct) => ({
                title: product.title,
                description: product.description,
                bullets: product.bullets,
                kind: product.kind,
                durationDays: product.durationDays,
                priceCents: product.priceCents,
                badge: product.badge,
                roleId: product.roleId,
                visible: false,
            });

            // Nur eines sichtbar lassen.
            assert.equal((await write("PUT", `/api/shop/products/${mine[1].id}`, hidden(mine[1]))).statusCode, 200);

            const mode = (await readShopSettings()).mode;
            await setAccessMode("paid", USERS.admin, new Date());

            try {
                const hide = await write("PUT", `/api/shop/products/${mine[0].id}`, hidden(mine[0]));
                assert.equal(hide.statusCode, 400);
                assert.match(hide.json().error, /Paid Access/);

                const remove = await write("DELETE", `/api/shop/products/${mine[0].id}`);
                assert.equal(remove.statusCode, 400);
            } finally {
                await setAccessMode(mode, USERS.admin, new Date());
            }
        });

        await check("Produkte ohne Bestellungen lassen sich löschen", async () => {
            const mine = ((await get("/api/shop/products")).json() as IShopProductList).products.filter((product) => product.title.startsWith("check:db"));

            for (const product of mine) assert.equal((await write("DELETE", `/api/shop/products/${product.id}`)).statusCode, 204);

            assert.equal(stripe.calls.filter((call) => call.startsWith("archiv prod_check")).length, mine.length);
        });
    } finally {
        await write("PUT", "/api/shop/settings", before);
        // Die echten Produkte (falls es welche gibt) in ihre alte Reihenfolge.
        const left = ((await get("/api/shop/products")).json() as IShopProductList).products.filter((product) => !product.title.startsWith("check:db"));
        if (left.length > 0 && left.length === realProducts.length) await write("PUT", "/api/shop/products/order", { ids: realProducts.map((product) => product.id) });
        setStripeGateway(null);
    }

    section("Shop: Datensätze");

    const BUYER = USERS.buyer;

    await check("Kunde, Tokens und Beitritt", async () => {
        await records.upsertCustomer({ id: BUYER, name: "Käufer", email: "kaeufer@example.test" });
        await records.upsertCustomer({ id: BUYER, name: "Käufer Neu", email: "kaeufer@example.test" });
        assert.equal((await records.customerOf(BUYER))?.name, "Käufer Neu");

        await records.saveTokens(BUYER, "versiegelt", new Date(Date.now() + 60_000));
        assert.equal(await records.tokensOf(BUYER), "versiegelt");
        await records.saveTokens(BUYER, "alt", new Date(Date.now() - 60_000));
        assert.equal(await records.tokensOf(BUYER), null, "abgelaufene Tokens gelten nicht");

        await records.markJoined(BUYER);
        assert.notEqual((await records.customerOf(BUYER))?.joinedAt, null);
        await records.setStripeCustomer(BUYER, "cus_checkdb");
        assert.equal(await records.userByStripeCustomer("cus_checkdb"), BUYER);
    });

    await check("Der Test lässt sich nur einmal anlegen", async () => {
        const first = await records.insertTrial(BUYER, new Date(Date.now() + 7 * 86_400_000), null);
        const second = await records.insertTrial(BUYER, new Date(Date.now() + 7 * 86_400_000), null);

        assert.equal(typeof first, "number");
        assert.equal(second, null);
        assert.equal((await records.grantsOf(BUYER)).filter((grant) => grant.source === "trial").length, 1);
    });

    await check("Bestellung: Nummer, bezahlt nur einmal, Schritte", async () => {
        const order = await records.insertOrder({ userId: BUYER, productId: 999999, amountCents: 4499, termsVersion: "2026-10-12" });

        assert.match(order.orderNo, /^RLN-\d{4}-\d{4,}$/);
        assert.equal((await records.orderByNo(order.orderNo))?.id, order.id);
        assert.equal(await records.markOrderPaid(order.id, { invoiceId: "in_check", paymentIntentId: "pi_check" }), true);
        assert.equal(await records.markOrderPaid(order.id, { invoiceId: "in_check", paymentIntentId: "pi_check" }), false);
        assert.equal((await records.orderByPaymentIntent("pi_check"))?.id, order.id);

        await records.setOrderSteps(order.id, { joined: "done", role: "warn" });
        const read = await records.orderById(order.id);
        assert.deepEqual([read?.status, read?.joinedStep, read?.roleStep, read?.mailStep], ["paid", "done", "warn", null]);
    });

    await check("Zugänge: beenden, fällig, verarbeitet, neues Ende, Abo finden", async () => {
        const past = new Date(Date.now() - 60_000);
        const id = await records.insertGrant({
            userId: BUYER,
            source: "subscription",
            productId: 999999,
            startsAt: new Date(Date.now() - 86_400_000),
            endsAt: past,
            roleId: "500000000000000001",
            stripeSubscriptionId: "sub_checkdb",
            orderId: null,
            grantedBy: null,
        });

        assert.equal((await records.grantBySubscription("sub_checkdb"))?.userId, BUYER);
        await records.setCancelAtPeriodEnd(id, true);
        assert.equal((await records.grantBySubscription("sub_checkdb"))?.cancelAtPeriodEnd, true);

        const due = await records.dueGrants();
        assert.equal(due.some((entry) => entry.id === id), true);
        await records.markProcessed([id]);
        assert.equal((await records.dueGrants()).some((entry) => entry.id === id), false);
        // Verlängert und wieder vorbei (etwa ein Abo nach der Verlängerung): wird wieder fällig.
        await records.setGrantEnd(id, past);
        assert.equal((await records.dueGrants()).some((entry) => entry.id === id), true);
        await records.markProcessed([id]);

        await records.endActiveGrants(BUYER, ["trial"]);
        assert.equal((await records.grantsOf(BUYER)).find((grant) => grant.source === "trial")?.endedAt instanceof Date, true);
    });

    await check("Webhooks: einmal verarbeitet, Zeitpunkt neu bei jedem", async () => {
        assert.equal(await records.stripeEventSeen("evt_checkdb"), false);
        await records.recordStripeEvent("evt_checkdb", BUYER, "invoice.paid");
        assert.equal(await records.stripeEventSeen("evt_checkdb"), true);
        // Zweites Eintragen derselben ID ist kein Fehler.
        await records.recordStripeEvent("evt_checkdb", BUYER, "invoice.paid");

        // Mit check:-Präfix, damit tidy() die Zeile wieder wegräumt.
        await records.noteWebhook("check:invoice.paid");
        const [first] = await query<{ updated_at: Date }[]>("SELECT updated_at FROM admin_state WHERE name = 'shop_last_webhook'");
        await new Promise((resolve) => setTimeout(resolve, 1100));
        await records.noteWebhook("check:invoice.paid");
        const [second] = await query<{ updated_at: Date }[]>("SELECT updated_at FROM admin_state WHERE name = 'shop_last_webhook'");
        assert.equal(second.updated_at > first.updated_at, true, "gleicher Typ, trotzdem neuer Zeitpunkt");
    });

    section("Shop: Anmeldung und Test");

    const shopMails: Options[] = [];
    setShopMailer(async (options) => {
        shopMails.push(options);
    });
    const SITE = new URL(config.shopSiteUrl).origin;
    const buyerCookie = (): string => shopSessionCookie(config, { id: USERS.buyer, name: "Käufer", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }).split(";")[0];
    const shopGet = (url: string, cookieHeader = buyerCookie()) => app.inject({ method: "GET", url, headers: { cookie: cookieHeader } });
    const shopPost = (url: string, payload: unknown = {}) =>
        app.inject({ method: "POST", url, headers: { cookie: buyerCookie(), origin: SITE, "content-type": "application/json" }, payload: JSON.stringify(payload) });
    const settingsBefore = ((await get("/api/shop/settings")).json() as IShopSettingsView).settings;
    const modeBefore = (await readShopSettings()).mode;

    try {
        // Frisch anfangen: alles des Käufers weg, Paid Access (Shop offen), Test an, Test-Rolle gesetzt.
        await tidy();
        fake.joined.clear();
        fake.memberRoles.clear();
        await setAccessMode("paid", USERS.admin, new Date());
        await query("UPDATE shop_settings SET trial_enabled = 1, trial_days = 7, trial_role_id = '500000000000000002' WHERE id = 1");

        await check("Anmeldung über Discord legt den Kunden an und setzt das Shop-Cookie", async () => {
            const login = await app.inject({ method: "GET", url: "/public/shop/login" });
            const state = new URL(String(login.headers.location)).searchParams.get("state");
            const stateCookie = String(login.headers["set-cookie"]).split(";")[0];

            // Der nachgestellte Discord macht aus dem Code die ID.
            const callback = await app.inject({ method: "GET", url: `/public/shop/callback?code=${USERS.buyer}&state=${state}`, headers: { cookie: stateCookie } });

            assert.equal(callback.statusCode, 302);
            assert.equal(callback.headers.location, "/preise");
            assert.match(String(callback.headers["set-cookie"]), /rlnexus_shop=/);
            assert.equal((await records.customerOf(USERS.buyer))?.email, "nutzer1@example.test");
            assert.notEqual(await records.tokensOf(USERS.buyer), null);
        });

        await check("Ohne bestätigte Discord-Mail kein Konto im Shop", async () => {
            const login = await app.inject({ method: "GET", url: "/public/shop/login" });
            const state = new URL(String(login.headers.location)).searchParams.get("state");
            const callback = await app.inject({
                method: "GET",
                url: `/public/shop/callback?code=${USERS.unverified}&state=${state}`,
                headers: { cookie: String(login.headers["set-cookie"]).split(";")[0] },
            });

            assert.equal(callback.headers.location, "/preise?anmeldung=mail");
            assert.equal(await records.customerOf(USERS.unverified), null);
        });

        await check("Der Stand zeigt die Person mit gekürzter Mail und ob sie testen darf", async () => {
            const state = (await shopGet("/public/shop/state")).json() as IShopState;

            assert.equal(state.me?.email, "n***@example.test");
            assert.deepEqual([state.me?.status, state.me?.canTrial, state.trial.enabled, state.dev], ["none", true, true, false]);
            assert.equal((await shopGet("/public/shop/state", "")).json().me, null);
        });

        await check("Test starten: Zugang, Server, Test-Rolle, Mail, und nur einmal", async () => {
            fake.discordCalls.length = 0;
            fake.dms.length = 0;
            shopMails.length = 0;

            const started = await shopPost("/public/shop/trial");
            const progress = started.json() as IUnlockProgress;

            assert.equal(started.statusCode, 200);
            assert.deepEqual([progress.kind, progress.joined, progress.role, progress.mail], ["trial", "done", "done", "done"]);
            assert.deepEqual(fake.discordCalls, [`beitritt ${USERS.buyer}`, `rolle+ ${USERS.buyer} 500000000000000002`]);
            assert.equal(shopMails.length, 1);
            assert.equal(await records.tokensOf(USERS.buyer), null, "Nach dem Beitritt sind die Tokens weg");

            // Die DM hält die Antwort nicht auf, sie kommt kurz danach.
            for (let tries = 0; tries < 40 && fake.dms.length === 0; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
            assert.deepEqual(fake.dms.map((dm) => [dm.userId, dm.files[0]]), [[USERS.buyer, "test.png"]]);
            assert.match(JSON.stringify(fake.dms[0].message), /7 Tage/);

            const again = await shopPost("/public/shop/trial");
            assert.equal(again.statusCode, 409);
            assert.match(again.json().error, /schon/);

            const state = (await shopGet("/public/shop/state")).json() as IShopState;
            assert.deepEqual([state.me?.status, state.me?.canTrial], ["trial", false]);
        });

        section("Shop: Kauf");

        // Ein Produkt zum Kaufen, angelegt über die Verwaltung mit nachgestelltem Stripe.
        const kaufStripe = new FakeStripe();
        setStripeGateway(kaufStripe);
        const monthly = (
            await write("POST", "/api/shop/products", {
                title: "check:db Kauf Monat",
                description: "",
                bullets: [],
                kind: "subscription",
                durationDays: null,
                priceCents: 499,
                badge: "",
                roleId: "500000000000000001",
                visible: true,
            })
        ).json().product as IShopProduct;
        let started: ICheckoutStart | null = null;

        await check("Checkout legt Bestellung, Stripe-Kunde und Session an", async () => {
            kaufStripe.calls.length = 0;
            const response = await shopPost("/public/shop/checkout", { productId: monthly.id, consentTerms: true, consentImmediateStart: true, consentAdult: true });

            assert.equal(response.statusCode, 200, response.body);
            started = response.json() as ICheckoutStart;
            assert.match(started.orderNo, /^RLN-/);
            assert.match(started.clientSecret, /_secret$/);
            assert.deepEqual(kaufStripe.calls.map((call) => call.split(" ")[0]), ["kunde", "checkout"]);
            assert.match((await records.customerOf(USERS.buyer))?.stripeCustomerId ?? "", /^cus_check/);

            const progress = (await shopGet(`/public/shop/orders/${started.orderNo}`)).json() as IUnlockProgress;
            assert.deepEqual([progress.paid, progress.joined, progress.mail], ["wait", "wait", "wait"]);
        });

        await check("Fremde Bestellungen sieht man nicht", async () => {
            const other = shopSessionCookie(config, { id: USERS.unverified, name: "Jemand", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }).split(";")[0];
            assert.equal((await shopGet(`/public/shop/orders/${started?.orderNo}`, other)).statusCode, 404);
        });

        await check("Abgebrochene oder gescheiterte Zahlung: Der Fortschritt meldet sie gelb, statt ewig zu warten", async () => {
            const no = started?.orderNo ?? "";

            // Die Kasse bei Stripe ist noch offen: abgebrochen (etwa bei PayPal) oder abgelehnt.
            kaufStripe.checkoutState = "open";
            assert.equal(((await shopGet(`/public/shop/orders/${no}`)).json() as IUnlockProgress).paid, "warn");
            // Abgeschlossen, der Webhook steht noch aus: warten.
            kaufStripe.checkoutState = "complete";
            assert.equal(((await shopGet(`/public/shop/orders/${no}`)).json() as IUnlockProgress).paid, "wait");

            const failed = await records.insertOrder({ userId: USERS.buyer, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
            await records.setOrderStatus(failed.id, "failed");
            assert.equal(((await shopGet(`/public/shop/orders/${failed.orderNo}`)).json() as IUnlockProgress).paid, "warn");
        });

        await check("Erfüllen: bezahlt, Abo-Zugang, Test endet, Rolle getauscht, Mail mit Rechnung, nur einmal", async () => {
            const order = await records.orderByNo(started?.orderNo ?? "");
            assert.ok(order);
            fake.discordCalls.length = 0;
            fake.dms.length = 0;
            shopMails.length = 0;

            const { fulfilOrder } = await import("./shop/fulfil.ts");
            const payment = { subscriptionId: "sub_checkdb_kauf", periodEnd: kaufStripe.periodEnd, invoiceId: "in_checkdb", paymentIntentId: null, invoice: Buffer.from("%PDF") };

            assert.equal(await fulfilOrder(config, order.id, payment), true);
            assert.equal(await fulfilOrder(config, order.id, payment), false, "zweites Mal: nichts");

            const grants = await records.grantsOf(USERS.buyer);
            assert.equal(grants.filter((grant) => grant.source === "subscription").length, 1);
            assert.notEqual(grants.find((grant) => grant.source === "trial")?.endedAt, null);
            assert.deepEqual(fake.discordCalls, [`rolle+ ${USERS.buyer} 500000000000000001`, `rolle- ${USERS.buyer} 500000000000000002`]);
            assert.equal(shopMails.length, 1);
            assert.match(String(shopMails[0].subject), /Deine Bestellung RLN-/);
            // Eine DM, auch beim zweiten Aufruf nicht noch eine.
            assert.deepEqual(fake.dms.map((dm) => [dm.userId, dm.files.join(" ")]), [[USERS.buyer, "bestaetigt.png logo.png"]]);
            assert.match(JSON.stringify(fake.dms[0].message), new RegExp(order.orderNo));
            assert.match(JSON.stringify(fake.dms[0].message), /Nexus Plus/);
            assert.equal((await records.eventsOf(USERS.buyer)).filter((event) => event.kind === "dm.order").length, 1);

            const progress = (await shopGet(`/public/shop/orders/${order.orderNo}`)).json() as IUnlockProgress;
            assert.deepEqual([progress.paid, progress.joined, progress.role, progress.mail], ["done", "done", "done", "done"]);

            const again = await shopPost("/public/shop/checkout", { productId: monthly.id, consentTerms: true, consentImmediateStart: true, consentAdult: true });
            assert.equal(again.statusCode, 409);
            assert.match(again.json().error, /^Dieses Abo hast du schon\./);
        });

        section("Shop: Webhook");

        const hook = (event: unknown) =>
            app.inject({
                method: "POST",
                url: "/public/shop/stripe",
                headers: { "content-type": "application/json", "stripe-signature": FakeStripe.SIGNATURE },
                payload: JSON.stringify(event),
            });
        const subscription = "sub_checkdb_kauf";

        await check("Gleiches Ereignis zweimal: einmal verarbeitet", async () => {
            const renewal = { id: "evt_checkdb_renew", type: "invoice.paid", data: { object: { id: "in_checkdb_2", billing_reason: "subscription_cycle", parent: { subscription_details: { subscription } }, lines: { data: [{ period: { end: Math.floor(Date.UTC(2027, 0, 15) / 1000) } }] } } } };
            shopMails.length = 0;

            assert.equal((await hook(renewal)).statusCode, 200);
            assert.equal((await hook(renewal)).statusCode, 200);
            assert.equal((await records.grantBySubscription(subscription))?.endsAt?.toISOString(), "2027-01-15T00:00:00.000Z");
            assert.equal(shopMails.filter((mail) => mail.subject === "Dein Abo ist verlängert").length, 1);
            assert.equal(((await get("/api/shop/settings")).json() as IShopSettingsView).stripe.lastWebhook?.type, "invoice.paid");
        });


        await check("Periodenwechsel vor der Zahlung: Der Ablauf-Job lässt das Abo in Ruhe, subscription.updated zieht das Ende nach", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const grant = await records.grantBySubscription(subscription);
            assert.ok(grant);
            await records.setGrantEnd(grant.id, new Date(Date.now() - 60_000));
            fake.discordCalls.length = 0;
            shopMails.length = 0;

            await expireDue(config);
            assert.equal(fake.discordCalls.includes(`rolle- ${USERS.buyer} 500000000000000001`), false, "Rolle bleibt");
            assert.equal(shopMails.some((mail) => mail.subject === "Dein Zugang ist abgelaufen"), false, "keine Abgelaufen-Mail");

            const period = {
                id: "evt_checkdb_period",
                type: "customer.subscription.updated",
                data: { object: { id: subscription, status: "active", cancel_at_period_end: false, items: { data: [{ current_period_end: Math.floor(Date.UTC(2027, 0, 15) / 1000) }] } } },
            };
            assert.equal((await hook(period)).statusCode, 200);
            assert.equal((await records.grantBySubscription(subscription))?.endsAt?.toISOString(), "2027-01-15T00:00:00.000Z");
        });

        await check("Verlängerung erst nach dem Ablauf-Job: Die Rolle kommt zurück", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const grant = await records.grantBySubscription(subscription);
            assert.ok(grant);
            await records.setGrantEnd(grant.id, new Date(Date.now() - 2 * 86_400_000));
            fake.discordCalls.length = 0;

            await expireDue(config);
            assert.equal(fake.discordCalls.includes(`rolle- ${USERS.buyer} 500000000000000001`), true);

            fake.discordCalls.length = 0;
            const late = { id: "evt_checkdb_late", type: "invoice.paid", data: { object: { id: "in_checkdb_late", billing_reason: "subscription_cycle", parent: { subscription_details: { subscription } }, lines: { data: [{ period: { end: Math.floor(Date.UTC(2027, 0, 15) / 1000) } }] } } } };
            assert.equal((await hook(late)).statusCode, 200);
            assert.deepEqual(fake.discordCalls, [`rolle+ ${USERS.buyer} 500000000000000001`]);
        });

        await check("Kündigung über das Kundenportal: Mail mit Datum und Ende", async () => {
            shopMails.length = 0;
            // Zeit und Ende kommen von Stripe (canceled_at, cancel_at), nicht aus der Uhr beim Verarbeiten.
            const object = { id: subscription, cancel_at_period_end: true, canceled_at: Date.UTC(2026, 11, 1, 10) / 1000, cancel_at: Date.UTC(2027, 0, 20, 12) / 1000 };
            const updated = { id: "evt_checkdb_cancel", type: "customer.subscription.updated", data: { object } };

            assert.equal((await hook(updated)).statusCode, 200);
            assert.equal((await records.grantBySubscription(subscription))?.cancelAtPeriodEnd, true);
            assert.equal(shopMails.length, 1);
            assert.match(String(shopMails[0].html), /20\.01\.2027/);
            assert.match(String(shopMails[0].html), /01\.12\.2026/);
        });

        await check("Fehlgeschlagene Zahlung: Mail, Zugang bleibt", async () => {
            shopMails.length = 0;
            fake.dms.length = 0;
            const failed = { id: "evt_checkdb_failed", type: "invoice.payment_failed", data: { object: { id: "in_checkdb_3", amount_due: 499, parent: { subscription_details: { subscription } } } } };

            assert.equal((await hook(failed)).statusCode, 200);
            assert.equal(shopMails[0]?.subject, "Die Zahlung für dein Abo hat nicht geklappt");
            assert.deepEqual(fake.dms.map((dm) => [dm.userId, dm.files[0]]), [[USERS.buyer, "fehlgeschlagen.png"]]);
            assert.match(JSON.stringify(fake.dms[0].message), /4,99/);
            assert.equal((await records.grantBySubscription(subscription))?.endedAt, null);
        });

        await check("Abo gelöscht: Zugang endet, Rolle weg", async () => {
            fake.discordCalls.length = 0;
            fake.dms.length = 0;
            const deleted = { id: "evt_checkdb_deleted", type: "customer.subscription.deleted", data: { object: { id: subscription } } };

            assert.equal((await hook(deleted)).statusCode, 200);
            assert.notEqual((await records.grantBySubscription(subscription))?.endedAt, null);
            assert.deepEqual(fake.discordCalls, [`rolle- ${USERS.buyer} 500000000000000001`]);
            assert.deepEqual(fake.dms.map((dm) => [dm.userId, dm.files[0]]), [[USERS.buyer, "abgelaufen.png"]]);
        });

        await check("Abo einer gesperrten Person gelöscht: Zugang endet, aber keine Mail „abgelaufen“", async () => {
            const id = "99999999999999999926";
            await records.upsertCustomer({ id, name: "check gesperrt", email: `${id}@example.test` });
            await records.insertGrant({
                userId: id,
                source: "subscription",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 86_400_000),
                endsAt: new Date(Date.now() + 5 * 86_400_000),
                roleId: "500000000000000001",
                stripeSubscriptionId: "sub_checkdb_gesperrt",
                orderId: null,
                grantedBy: null,
            });
            await records.setBanned(id, USERS.admin, "check:db");
            shopMails.length = 0;
            fake.dms.length = 0;

            const deleted = { id: "evt_checkdb_deleted_banned", type: "customer.subscription.deleted", data: { object: { id: "sub_checkdb_gesperrt" } } };
            assert.equal((await hook(deleted)).statusCode, 200);
            assert.notEqual((await records.grantBySubscription("sub_checkdb_gesperrt"))?.endedAt, null);
            assert.equal(shopMails.length, 0);
            assert.equal(fake.dms.length, 0, "Gesperrte bekommen keine DM");

            const { expiredDm, sendShopDm } = await import("./shop/dm.ts");
            assert.equal(await sendShopDm(config, id, expiredDm(config, { title: "Monat", endsAt: new Date(), roleName: null })), false);
            assert.equal(fake.dms.length, 0);
        });

        await check("Unbekannte Ereignisse werden angenommen und ignoriert", async () => {
            assert.equal((await hook({ id: "evt_checkdb_other", type: "customer.created", data: { object: {} } })).statusCode, 200);
        });


        // Eigene Test-Personen (20 Stellen), damit der Käufer oben unberührt bleibt.
        const person = async (id: string) => {
            await records.upsertCustomer({ id, name: "Zweite Person", email: `${id}@example.test` });

            return records.insertOrder({ userId: id, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
        };
        const session = (orderId: number, changes: Record<string, unknown>) => ({ metadata: { order_id: String(orderId) }, invoice: null, payment_intent: null, amount_total: 499, ...changes });

        await check("Bezahlt vermerkt, aber kein Zugang (Abbruch dazwischen): Der nächste Webhook holt Zugang und Mail nach, nichts doppelt", async () => {
            const order = await person("99999999999999999921");
            // So, als wäre der Server direkt nach dem Vermerk abgestürzt.
            await records.markOrderPaid(order.id, { invoiceId: null, paymentIntentId: null });
            shopMails.length = 0;

            const event = { id: "evt_checkdb_w1", type: "checkout.session.completed", data: { object: session(order.id, { id: "cs_checkdb_w1", payment_status: "paid", subscription: "sub_checkdb_w1" }) } };
            assert.equal((await hook(event)).statusCode, 200);
            assert.equal((await records.grantBySubscription("sub_checkdb_w1"))?.userId, "99999999999999999921");
            assert.equal((await hook({ ...event, id: "evt_checkdb_w1b" })).statusCode, 200);
            assert.equal((await records.grantsOf("99999999999999999921")).length, 1);
            assert.equal(shopMails.filter((mail) => String(mail.subject).startsWith("Deine Bestellung")).length, 1);
        });

        await check("Die Bestätigung trägt AGB und Widerruf des Stands der Bestellung, nicht den aktuellen", async () => {
            const folder = await mkdtemp(path.join(tmpdir(), "rlnexus-legal-"));
            const settings = ((await get("/api/shop/settings")).json() as IShopSettingsView).settings;

            try {
                for (const doc of ["agb", "widerruf"]) {
                    await copyFile(path.join(import.meta.dirname, "..", "shared", "legal", `${doc}-2026-10-12.md`), path.join(folder, `${doc}-2026-10-12.md`));
                    await writeFile(path.join(folder, `${doc}-2099-01-01.md`), `# ${doc} neu\n\nNeuer Stand.\n`);
                }
                setLegalDir(folder);
                assert.equal((await write("PUT", "/api/shop/settings", { ...settings, termsVersion: "2099-01-01" })).statusCode, 204);

                const order = await person("99999999999999999925");
                shopMails.length = 0;
                const event = { id: "evt_checkdb_stand", type: "checkout.session.completed", data: { object: session(order.id, { id: "cs_checkdb_stand", payment_status: "paid", subscription: "sub_checkdb_stand" }) } };
                assert.equal((await hook(event)).statusCode, 200);

                const mail = shopMails.find((entry) => String(entry.subject).startsWith("Deine Bestellung"));
                const names = (mail?.attachments ?? []).map((file) => String(file.filename));
                assert.equal(names.includes("AGB 2026-10-12.pdf") && names.includes("Widerrufsbelehrung 2026-10-12.pdf"), true, names.join(", "));
                assert.equal(names.some((name) => name.includes("2099")), false, names.join(", "));
            } finally {
                setLegalDir(null);
                await write("PUT", "/api/shop/settings", settings);
                await rm(folder, { recursive: true, force: true });
            }
        });

        await check("Gutschein über den ganzen Betrag: no_payment_required schaltet frei, der bezahlte Betrag steht in der Bestellung", async () => {
            const order = await person("99999999999999999922");
            const event = { id: "evt_checkdb_w4", type: "checkout.session.completed", data: { object: session(order.id, { id: "cs_checkdb_w4", payment_status: "no_payment_required", subscription: "sub_checkdb_w4", amount_total: 0 }) } };

            assert.equal((await hook(event)).statusCode, 200);
            assert.equal((await records.grantBySubscription("sub_checkdb_w4"))?.userId, "99999999999999999922");
            assert.equal((await records.orderById(order.id))?.amountCents, 0);
        });

        await check("Lastschrift unterwegs: Die Bestellung wartet, ein zweiter Kauf geht nicht, async_payment_succeeded schaltet frei", async () => {
            const id = "99999999999999999923";
            await records.upsertCustomer({ id, name: "Lastschrift", email: `${id}@example.test` });
            const cookie = shopSessionCookie(config, { id, name: "Lastschrift", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }).split(";")[0];
            const buy = () =>
                app.inject({
                    method: "POST",
                    url: "/public/shop/checkout",
                    headers: { cookie, origin: SITE, "content-type": "application/json" },
                    payload: JSON.stringify({ productId: monthly.id, consentTerms: true, consentImmediateStart: true, consentAdult: true }),
                });

            const first = await buy();
            assert.equal(first.statusCode, 200, first.body);
            const order = await records.orderByNo((first.json() as ICheckoutStart).orderNo);
            assert.ok(order);

            const done = { id: "cs_checkdb_w5", payment_status: "unpaid", subscription: "sub_checkdb_w5" };
            assert.equal((await hook({ id: "evt_checkdb_w5a", type: "checkout.session.completed", data: { object: session(order.id, done) } })).statusCode, 200);
            assert.equal((await records.orderById(order.id))?.status, "pending");

            const second = await buy();
            assert.equal(second.statusCode, 409);
            assert.match(second.json().error, /noch bearbeitet/);

            assert.equal((await hook({ id: "evt_checkdb_w5b", type: "checkout.session.async_payment_succeeded", data: { object: session(order.id, { ...done, payment_status: "paid" }) } })).statusCode, 200);
            assert.equal((await records.grantBySubscription("sub_checkdb_w5"))?.userId, id);
        });

        await check("Teilerstattung: Die Bestellung bleibt bezahlt, nur der erstattete Betrag wird vermerkt", async () => {
            const order = await person("99999999999999999924");
            await records.markOrderPaid(order.id, { invoiceId: null, paymentIntentId: "pi_checkdb_w6" });

            const refund = { id: "evt_checkdb_w6", type: "charge.refunded", data: { object: { id: "ch_checkdb_w6", payment_intent: "pi_checkdb_w6", amount_refunded: 100, refunded: false } } };
            assert.equal((await hook(refund)).statusCode, 200);

            const [row] = await query<{ status: string; refunded_cents: number }[]>("SELECT status, refunded_cents FROM shop_orders WHERE id = ?", [order.id]);
            assert.deepEqual([row?.status, row?.refunded_cents], ["paid", 100]);
        });

        section("Shop: Discord-Nachrichten");

        const dmsOf = (id: string): string[] => fake.dms.filter((dm) => dm.userId === id).map((dm) => dm.files[0]);
        const eventKinds = async (id: string): Promise<string[]> => (await records.eventsOf(id)).map((event) => event.kind);
        const paidOnce = async (id: string, paymentIntent: string, endsAt: Date) => {
            const order = await person(id);
            await records.markOrderPaid(order.id, { invoiceId: null, paymentIntentId: paymentIntent });
            const grantId = await records.insertGrant({
                userId: id,
                source: "one_time",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 86_400_000),
                endsAt,
                roleId: "500000000000000003",
                stripeSubscriptionId: null,
                orderId: order.id,
                grantedBy: null,
            });

            return { order, grantId };
        };

        await check("DMs zu: Der Kauf läuft fertig, im Verlauf steht dm.failed", async () => {
            const id = "99999999999999999971";
            const order = await person(id);
            fake.dmFails.add(id);

            try {
                const event = { id: "evt_checkdb_dm1", type: "checkout.session.completed", data: { object: session(order.id, { id: "cs_checkdb_dm1", payment_status: "paid", subscription: "sub_checkdb_dm1" }) } };
                assert.equal((await hook(event)).statusCode, 200);
            } finally {
                fake.dmFails.delete(id);
            }

            assert.equal((await records.orderById(order.id))?.status, "paid");
            assert.equal((await records.grantBySubscription("sub_checkdb_dm1"))?.userId, id);
            assert.equal(dmsOf(id).length, 0);
            assert.equal((await eventKinds(id)).includes("dm.failed"), true);
        });

        await check("Volle Erstattung und Rückbuchung: Mail wie bisher, keine DM", async () => {
            fake.dms.length = 0;
            shopMails.length = 0;

            await paidOnce("99999999999999999972", "pi_checkdb_dm2", new Date(Date.now() + 5 * 86_400_000));
            const refund = { id: "evt_checkdb_dm2", type: "charge.refunded", data: { object: { id: "ch_checkdb_dm2", payment_intent: "pi_checkdb_dm2", amount_refunded: 499, refunded: true } } };
            assert.equal((await hook(refund)).statusCode, 200);

            await paidOnce("99999999999999999973", "pi_checkdb_dm3", new Date(Date.now() + 5 * 86_400_000));
            const dispute = { id: "evt_checkdb_dm3", type: "charge.dispute.created", data: { object: { id: "dp_checkdb_dm3", payment_intent: "pi_checkdb_dm3", reason: "fraudulent" } } };
            assert.equal((await hook(dispute)).statusCode, 200);

            assert.deepEqual([dmsOf("99999999999999999972"), dmsOf("99999999999999999973")], [[], []]);
            assert.equal(shopMails.filter((mail) => mail.subject === "Dein Zugang ist abgelaufen").length, 2);
        });

        await check("Vorzeitig beendet und über den Ablauf-Job nachgeholt: keine DM", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const { grantId } = await paidOnce("99999999999999999974", "pi_checkdb_dm4", new Date(Date.now() + 5 * 86_400_000));
            // So wie nach „Beenden“ durch einen Admin, wenn Discord beim Entfernen der Rolle wackelte.
            await records.endGrant(grantId);
            fake.dms.length = 0;
            shopMails.length = 0;

            await expireDue(config);

            assert.equal((await records.dueGrants()).some((entry) => entry.id === grantId), false);
            assert.deepEqual(dmsOf("99999999999999999974"), []);
            assert.equal(shopMails.filter((mail) => mail.subject === "Dein Zugang ist abgelaufen").length, 1);
        });

        await check("Gekündigtes Abo: erst der Ablauf-Job, dann subscription.deleted: eine Mail, eine DM", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const id = "99999999999999999976";
            await records.upsertCustomer({ id, name: "Gekündigt", email: `${id}@example.test` });
            const grantId = await records.insertGrant({
                userId: id,
                source: "subscription",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 30 * 86_400_000),
                endsAt: new Date(Date.now() - 60_000),
                roleId: "500000000000000003",
                stripeSubscriptionId: "sub_checkdb_dm6",
                orderId: null,
                grantedBy: null,
            });
            await records.setCancelAtPeriodEnd(grantId, true);
            fake.dms.length = 0;
            shopMails.length = 0;

            await expireDue(config);
            const deleted = { id: "evt_checkdb_dm6", type: "customer.subscription.deleted", data: { object: { id: "sub_checkdb_dm6" } } };
            assert.equal((await hook(deleted)).statusCode, 200);

            assert.deepEqual(dmsOf(id), ["abgelaufen.png"]);
            assert.equal(shopMails.filter((mail) => mail.subject === "Dein Zugang ist abgelaufen" && mail.to === `${id}@example.test`).length, 1);
        });

        await check("Abgelaufen, aber ein zweiter Zugang läuft: keine DM", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const id = "99999999999999999975";
            await paidOnce(id, "pi_checkdb_dm5", new Date(Date.now() - 60_000));
            await records.insertGrant({
                userId: id,
                source: "gift",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 86_400_000),
                endsAt: new Date(Date.now() + 5 * 86_400_000),
                roleId: "500000000000000003",
                stripeSubscriptionId: null,
                orderId: null,
                grantedBy: USERS.admin,
            });
            fake.dms.length = 0;

            await expireDue(config);

            assert.deepEqual(dmsOf(id), []);
        });

        section("Shop: Ablauf");

        await check("Abgelaufener Einmalkauf: Rolle weg, eine Mail, danach nichts mehr fällig", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const id = await records.insertGrant({
                userId: USERS.buyer,
                source: "one_time",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 2 * 86_400_000),
                endsAt: new Date(Date.now() - 60_000),
                roleId: "500000000000000003",
                stripeSubscriptionId: null,
                orderId: null,
                grantedBy: null,
            });
            fake.memberRoles.set(USERS.buyer, new Set(["500000000000000003"]));
            fake.discordCalls.length = 0;
            fake.dms.length = 0;
            shopMails.length = 0;

            assert.equal((await expireDue(config)) >= 1, true);
            assert.deepEqual(fake.discordCalls, [`rolle- ${USERS.buyer} 500000000000000003`]);
            assert.equal(shopMails.filter((mail) => mail.subject === "Dein Zugang ist abgelaufen").length, 1);
            assert.deepEqual(fake.dms.map((dm) => [dm.userId, dm.files[0]]), [[USERS.buyer, "abgelaufen.png"]]);
            // Der Titel steht maskiert da (escapeMarkdown), der Doppelpunkt mit Backslash.
            assert.match(JSON.stringify(fake.dms[0].message), /check\\\\:db Kauf Monat/);
            assert.match(JSON.stringify(fake.dms[0].message), /Ohne Farbe/);
            assert.equal((await records.dueGrants()).some((entry) => entry.id === id), false);

            assert.equal(await expireDue(config), 0);
        });

        await check("Discord gerade weg: nicht als erledigt markiert, nächstes Mal wieder", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const id = await records.insertGrant({
                userId: USERS.buyer,
                source: "one_time",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 2 * 86_400_000),
                endsAt: new Date(Date.now() - 60_000),
                roleId: "500000000000000003",
                stripeSubscriptionId: null,
                orderId: null,
                grantedBy: null,
            });
            fake.memberRoles.set(USERS.buyer, new Set(["500000000000000003"]));
            fake.discordDown = true;

            try {
                await expireDue(config);
                assert.equal((await records.dueGrants()).some((entry) => entry.id === id), true);
            } finally {
                fake.discordDown = false;
            }

            await expireDue(config);
            assert.equal((await records.dueGrants()).some((entry) => entry.id === id), false);
        });

        await check("Aufräumen: offene Bestellungen nach 30 Tagen, alte Tokens weg", async () => {
            const stale = await records.insertOrder({ userId: USERS.buyer, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
            await query("UPDATE shop_orders SET created_at = NOW() - INTERVAL 31 DAY WHERE id = ?", [stale.id]);
            await records.saveTokens(USERS.buyer, "alt", new Date(Date.now() - 1000));

            await cleanup();

            assert.equal(await records.orderById(stale.id), null);
            const [row] = await query<{ oauth_sealed: string | null }[]>("SELECT oauth_sealed FROM shop_customers WHERE user_id = ?", [USERS.buyer]);
            assert.equal(row?.oauth_sealed, null);
        });

        await check("Aufräumen: Name und Mail nach 90 Tagen nur ohne Bestellung, ohne Zugang und ohne neue Anmeldung", async () => {
            const ids = { leer: "99999999999999999961", kauf: "99999999999999999962", geschenk: "99999999999999999963", neu: "99999999999999999964" };
            for (const id of Object.values(ids)) await records.upsertCustomer({ id, name: "check alt", email: `${id}@example.test` });
            await query("UPDATE shop_customers SET last_login_at = NOW() - INTERVAL 100 DAY WHERE user_id IN (?, ?, ?)", [ids.leer, ids.kauf, ids.geschenk]);
            await query("UPDATE shop_customers SET last_login_at = NOW() - INTERVAL 10 DAY WHERE user_id = ?", [ids.neu]);

            const order = await records.insertOrder({ userId: ids.kauf, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
            await records.markOrderPaid(order.id, { invoiceId: null, paymentIntentId: null, amountCents: 499 });
            await records.insertGrant({
                userId: ids.geschenk,
                source: "gift",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 86_400_000),
                endsAt: new Date(Date.now() + 30 * 86_400_000),
                roleId: null,
                stripeSubscriptionId: null,
                orderId: null,
                grantedBy: USERS.admin,
            });

            await cleanup();

            const rows = await query<{ user_id: string; name: string | null; email: string | null }[]>(
                "SELECT user_id, name, email FROM shop_customers WHERE user_id IN (?, ?, ?, ?)",
                Object.values(ids)
            );
            const row = (id: string) => rows.find((entry) => entry.user_id === id);
            assert.deepEqual([row(ids.leer)?.name, row(ids.leer)?.email], [null, null]);
            for (const id of [ids.kauf, ids.geschenk, ids.neu]) assert.equal(row(id)?.email, `${id}@example.test`, id);
        });

        await check("Die Tokens erscheinen im Datenbank-Browser maskiert", async () => {
            // asDeveloper steht im Abschnitt „Protokoll und Technik“ weiter oben.
            const page = (await asDeveloper("/api/db/tables/shop_customers")).json() as IDbRows;

            assert.equal(page.columns.find((column) => column.name === "oauth_sealed")?.masked, true);
        });


        section("Shop: Nachholen");

        await check("Beendeter Zugang, Person nicht auf dem Server und Beitritt unmöglich: gilt trotzdem als erledigt", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const id = USERS.unverified;
            const base = { userId: id, productId: monthly.id, stripeSubscriptionId: null, orderId: null, grantedBy: null } as const;
            const ended = await records.insertGrant({ ...base, source: "gift", startsAt: new Date(Date.now() - 2 * 86_400_000), endsAt: new Date(Date.now() - 60_000), roleId: "500000000000000002" });
            // Ein laufender Zugang daneben: Der Shop will die Person auf den Server holen, hat aber kein Token.
            await records.insertGrant({ ...base, source: "gift", startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 86_400_000), roleId: "500000000000000003" });

            await expireDue(config);
            assert.equal((await records.dueGrants()).some((entry) => entry.id === ended), false);
        });

        await check("Anmeldung mit laufendem Zugang gleicht gleich ab, und die Sitzung hält so lange wie die Discord-Tokens", async () => {
            await records.insertGrant({ userId: USERS.buyer, source: "gift", productId: monthly.id, startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 86_400_000), roleId: "500000000000000003", stripeSubscriptionId: null, orderId: null, grantedBy: null });
            fake.joined.add(USERS.buyer);
            fake.memberRoles.set(USERS.buyer, new Set());
            fake.discordCalls.length = 0;

            const login = await app.inject({ method: "GET", url: "/public/shop/login" });
            const state = new URL(String(login.headers.location)).searchParams.get("state");
            const callback = await app.inject({ method: "GET", url: `/public/shop/callback?code=${USERS.buyer}&state=${state}`, headers: { cookie: String(login.headers["set-cookie"]).split(";")[0] } });

            assert.equal(callback.statusCode, 302);
            assert.equal(fake.discordCalls.includes(`rolle+ ${USERS.buyer} 500000000000000003`), true);
            const maxAge = Number(/rlnexus_shop=[^;]*;.*?Max-Age=(\d+)/.exec(String(callback.headers["set-cookie"]))?.[1]);
            assert.equal(maxAge <= 7 * 86_400, true, `Max-Age ${maxAge}`);
        });

        await check("Gescheiterte Rolle beim Kauf: Der Ablauf-Job holt sie später nach", async () => {
            const { expireDue } = await import("./shop/expiry.ts");
            const order = await records.insertOrder({ userId: USERS.buyer, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
            await records.markOrderPaid(order.id, { invoiceId: null, paymentIntentId: null });
            await records.insertGrant({ userId: USERS.buyer, source: "one_time", productId: monthly.id, startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 86_400_000), roleId: "500000000000000002", stripeSubscriptionId: null, orderId: order.id, grantedBy: null });
            await records.setOrderSteps(order.id, { joined: "done", role: "warn" });
            // Der letzte Versuch liegt länger zurück.
            await query("UPDATE shop_orders SET synced_at = NOW() - INTERVAL 1 HOUR WHERE id = ?", [order.id]);
            fake.discordCalls.length = 0;

            await expireDue(config);
            assert.equal(fake.discordCalls.includes(`rolle+ ${USERS.buyer} 500000000000000002`), true);
            assert.equal((await records.orderById(order.id))?.roleStep, "done");
        });

        section("Shop: Free Access und Paid Access");

        {
            const accessStripe = new FakeStripe();
            setStripeGateway(accessStripe);
            const original = (await readShopSettings()).mode;
            const DAY = 86_400_000;
            const ids = { sub: "99999999999999999961", cancelled: "99999999999999999962", once: "99999999999999999963", trial: "99999999999999999964" };
            for (const [key, id] of Object.entries(ids)) await records.upsertCustomer({ id, name: `check ${key}`, email: `${id}@example.test` });

            const base = { productId: monthly.id, startsAt: new Date(Date.now() - DAY), roleId: "500000000000000003", orderId: null, grantedBy: null } as const;
            const grant = {
                sub: await records.insertGrant({ ...base, userId: ids.sub, source: "subscription", endsAt: new Date(Date.now() + 20 * DAY), stripeSubscriptionId: "sub_checkdb_free1" }),
                cancelled: await records.insertGrant({ ...base, userId: ids.cancelled, source: "subscription", endsAt: new Date(Date.now() + 10 * DAY), stripeSubscriptionId: "sub_checkdb_free2" }),
                once: await records.insertGrant({ ...base, userId: ids.once, source: "one_time", endsAt: new Date(Date.now() + 30 * DAY), stripeSubscriptionId: null }),
                trial: await records.insertGrant({ ...base, userId: ids.trial, source: "trial", productId: null, endsAt: new Date(Date.now() + 5 * DAY), stripeSubscriptionId: null }),
            };
            await records.setCancelAtPeriodEnd(grant.cancelled, true);

            type Row = { id: number; ends_at: Date | null; ended_at: Date | null; frozen_at: Date | null; frozen_rest: number | null; role_removed_at: Date | null };
            const rowOf = async (id: number): Promise<Row> => (await query<Row[]>("SELECT id, ends_at, ended_at, frozen_at, frozen_rest, role_removed_at FROM shop_grants WHERE id = ?", [id]))[0];
            const near = (actual: Date | null, expected: number, label: string): void => assert.ok(actual !== null && Math.abs(actual.getTime() - expected) < 120_000, `${label}: ${actual?.toISOString()} statt ${new Date(expected).toISOString()}`);
            const mine = Object.values(grant);
            const access = (mode: "free" | "paid" | "beta") => write("PUT", "/api/shop/access", { mode });
            // W-0024: Was schon vorher eingefroren war, bleibt es. Alles andere taut der finally-Block auf, auch nach einem Abbruch.
            const frozenBefore = (await query<{ id: number }[]>("SELECT id FROM shop_grants WHERE frozen_at IS NOT NULL OR stripe_paused IS NOT NULL")).map((row) => row.id);

            // Ausgangslage: Paid Access, ohne einzufrieren oder Stripe zu fragen.
            await setAccessMode("paid", USERS.admin, new Date());

            try {
                await check("Rückfrage zählt nur Kunden, die eine Mail bekommen (W-0024)", async () => {
                    const count = async (): Promise<number> => ((await get("/api/shop/access")).json() as IAccessPreview).customers;
                    const before = await count();
                    const banned = "99999999999999999968";
                    const silent = "99999999999999999969";

                    await records.upsertCustomer({ id: banned, name: "check gesperrt", email: `${banned}@example.test` });
                    await records.setBanned(banned, USERS.admin, "check:db");
                    await records.upsertCustomer({ id: silent, name: "check ohne Mail", email: "" });
                    for (const userId of [banned, silent]) await records.insertGrant({ ...base, userId, source: "one_time", endsAt: new Date(Date.now() + 9 * DAY), stripeSubscriptionId: null });

                    assert.equal(await count(), before, "gesperrt und ohne Adresse zählen nicht");
                });

                await check("Free friert ein, pausiert laufende Abos und schreibt jedem Kunden", async () => {
                    shopMails.length = 0;

                    const answer = await access("free");
                    assert.equal(answer.statusCode, 200, answer.body);
                    assert.equal((answer.json() as IAccessPreview).mode, "free");

                    assert.ok(accessStripe.calls.includes("pausieren sub_checkdb_free1"));
                    assert.ok(!accessStripe.calls.includes("pausieren sub_checkdb_free2"), "gekündigt: läuft bei Stripe einfach aus");
                    for (const id of mine) assert.notEqual((await rowOf(id)).frozen_at, null);
                    assert.ok(Math.abs(((await rowOf(grant.sub)).frozen_rest ?? 0) - 20 * 86_400) < 120);
                    assert.ok(Math.abs(((await rowOf(grant.cancelled)).frozen_rest ?? 0) - 10 * 86_400) < 120);

                    for (const id of Object.values(ids)) assert.equal(shopMails.filter((mail) => mail.to === `${id}@example.test` && mail.subject === "Dein Zugang ist pausiert").length, 1, id);

                    const settings = await readShopSettings();
                    assert.deepEqual([settings.mode, settings.paywall, settings.shopOpen], ["free", false, false]);
                    assert.equal((await shopGet("/public/shop/state")).json().mode, "free", "die Webseite sieht den Modus");
                });

                await check("Während Free endet nichts, auch nicht ein Abo, das Stripe beendet", async () => {
                    const { expireDue } = await import("./shop/expiry.ts");
                    await query("UPDATE shop_grants SET ends_at = NOW() - INTERVAL 1 MINUTE WHERE id = ?", [grant.once]);
                    shopMails.length = 0;

                    await expireDue(config);
                    const deleted = { id: "evt_checkdb_free2", type: "customer.subscription.deleted", data: { object: { id: "sub_checkdb_free2" } } };
                    assert.equal((await hook(deleted)).statusCode, 200);

                    for (const id of [grant.once, grant.cancelled]) {
                        const row = await rowOf(id);
                        assert.deepEqual([row.ended_at, row.role_removed_at], [null, null], `Zugang ${id}`);
                    }
                    assert.equal(shopMails.length, 0);
                    assert.equal((await shopPost("/public/shop/trial")).statusCode, 409, "kein Test bei Free Access");
                });

                await check("Paid bringt alles zurück: Tage um die Pause verschoben, Abo mit den Resttagen", async () => {
                    // Drei Tage Free Access, nachgestellt.
                    await query(`UPDATE shop_grants SET frozen_at = frozen_at - INTERVAL 3 DAY WHERE id IN (${mine.join(",")})`);
                    const before = { once: (await rowOf(grant.once)).ends_at!.getTime(), trial: (await rowOf(grant.trial)).ends_at!.getTime() };
                    const rest = { sub: (await rowOf(grant.sub)).frozen_rest!, cancelled: (await rowOf(grant.cancelled)).frozen_rest! };
                    shopMails.length = 0;

                    const answer = await access("paid");
                    assert.equal(answer.statusCode, 200, answer.body);
                    const now = Date.now();

                    near((await rowOf(grant.once)).ends_at, before.once + 3 * DAY, "Einmalkauf");
                    near((await rowOf(grant.trial)).ends_at, before.trial + 3 * DAY, "Test");
                    near((await rowOf(grant.sub)).ends_at, now + rest.sub * 1000, "Abo");
                    near((await rowOf(grant.cancelled)).ends_at, now + rest.cancelled * 1000, "gekündigtes Abo");
                    assert.ok(accessStripe.calls.some((call) => call.startsWith("fortsetzen sub_checkdb_free2 ")), "gekündigt: neues Ende auch bei Stripe");
                    const resumed = accessStripe.calls.find((call) => call.startsWith("fortsetzen sub_checkdb_free1 "));
                    assert.ok(resumed, "Abo bei Stripe fortgesetzt");
                    near(new Date(Number(resumed!.split(" ")[2]) * 1000), now + rest.sub * 1000, "trial_end bei Stripe");
                    for (const id of mine) assert.equal((await rowOf(id)).frozen_at, null);
                    for (const id of Object.values(ids)) assert.equal(shopMails.filter((mail) => mail.to === `${id}@example.test` && mail.subject === "Dein Zugang läuft weiter").length, 1, id);
                });

                await check("Ein zweiter Wechsel verschiebt nur um seine eigene Pause", async () => {
                    const before = (await rowOf(grant.trial)).ends_at!.getTime();

                    assert.equal((await access("free")).statusCode, 200);
                    await query("UPDATE shop_grants SET frozen_at = frozen_at - INTERVAL 1 DAY WHERE id = ?", [grant.trial]);
                    assert.equal((await access("paid")).statusCode, 200);

                    near((await rowOf(grant.trial)).ends_at, before + DAY, "Test nach der zweiten Pause");
                });

                await check("Pausieren scheitert: trotzdem umgestellt, später nachgeholt", async () => {
                    accessStripe.failPause = true;
                    shopMails.length = 0;
                    const logged: string[] = [];
                    const error = console.error;
                    console.error = (...parts: unknown[]) => void logged.push(parts.join(" "));
                    let answer: Awaited<ReturnType<typeof access>>;

                    try {
                        answer = await access("free");
                        // W-0024: Scheitert es dauerhaft, steht das einmal im Log, nicht jede Minute.
                        await catchUpFree(config);
                        await catchUpFree(config);
                    } finally {
                        console.error = error;
                        accessStripe.failPause = false;
                    }

                    const paused = async (): Promise<number | null> => (await query<{ p: number | null }[]>("SELECT stripe_paused AS p FROM shop_grants WHERE id = ?", [grant.sub]))[0].p;
                    assert.equal(answer.statusCode, 200, answer.body);
                    assert.ok((answer.json() as IAccessPreview).stripePending >= 1);
                    assert.ok((answer.json() as IAccessPreview).stripePendingNames?.includes("check sub"), JSON.stringify((answer.json() as IAccessPreview).stripePendingNames));
                    assert.equal(logged.filter((line) => line.includes("sub_checkdb_free1")).length, 1, logged.join(" | "));
                    const pausedMail = shopMails.find((mail) => mail.to === `${ids.sub}@example.test` && mail.subject === "Dein Zugang ist pausiert");
                    assert.ok(pausedMail && !/nichts abgebucht/.test(String(pausedMail.html)), "Pause nicht angenommen: kein „nichts abgebucht“");
                    assert.equal(await paused(), 0, "als nicht pausiert vermerkt");
                    assert.ok((await catchUpFree(config)) >= 1);
                    assert.equal(await paused(), 1);
                    assert.equal(((await get("/api/shop/access")).json() as IAccessPreview).stripePending, 0);
                    assert.equal((await access("paid")).statusCode, 200);
                });

                await check("Paid ohne Stripe: ein Satz, und es bleibt Free", async () => {
                    assert.equal((await access("free")).statusCode, 200);
                    setStripeGateway(null);

                    try {
                        const refused = await access("paid");
                        assert.deepEqual(
                            [refused.statusCode, refused.json().error],
                            [409, "Für Paid Access müssen Stripe eingerichtet und mindestens ein Produkt sichtbar sein. Sonst käme niemand mehr ins Bot-Dashboard."]
                        );
                        assert.equal((await readShopSettings()).mode, "free");
                    } finally {
                        setStripeGateway(accessStripe);
                    }

                    assert.equal((await access("paid")).statusCode, 200);
                });

                // --- Nach dem Abschluss-Review (Plan 20) ---

                await check("Protokoll: eine Umstellung, ein Eintrag - auch bei einem Doppelklick (W-0024)", async () => {
                    const entries = async (): Promise<number> => Number((await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'shop.access'"))[0].n);
                    const before = await entries();

                    const both = await Promise.all([access("free"), access("free")]);
                    assert.deepEqual(both.map((answer) => answer.statusCode).sort(), [200, 409], both.map((answer) => answer.body).join(" | "));
                    assert.equal(await entries(), before + 1);

                    assert.equal((await access("paid")).statusCode, 200);
                    assert.equal(await entries(), before + 2);
                });

                await check("Zwei Umstellungen auf einmal: die zweite bekommt einen Satz statt mitzulaufen", async () => {
                    const first = switchAccess(config, "free", { id: USERS.admin });
                    const second = switchAccess(config, "paid", { id: USERS.admin });

                    await assert.rejects(second, /Die Umstellung läuft noch/);
                    await first;
                    assert.equal((await access("paid")).statusCode, 200);
                });

                await check("Free holt nach: offene Kasse zu, späte Zahlung und zurückgenommene Kündigung pausiert", async () => {
                    const { expireDue } = await import("./shop/expiry.ts");
                    const late = "99999999999999999965";
                    const renew = "99999999999999999966";
                    for (const id of [late, renew]) await records.upsertCustomer({ id, name: "check spät", email: `${id}@example.test` });
                    const renewGrant = await records.insertGrant({ ...base, userId: renew, source: "subscription", endsAt: new Date(Date.now() + 12 * DAY), stripeSubscriptionId: "sub_checkdb_free6" });
                    await records.setCancelAtPeriodEnd(renewGrant, true);
                    const order = await records.insertOrder({ userId: late, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
                    await records.setOrderCheckout(order.id, "cs_checkdb_free");
                    accessStripe.calls.length = 0;

                    assert.equal((await access("free")).statusCode, 200);
                    assert.ok(accessStripe.calls.includes("ablaufen cs_checkdb_free"), "offene Kasse bei Stripe geschlossen");
                    assert.equal((await records.orderById(order.id))?.status, "failed");

                    // Nach dem Umstellen: Eine Zahlung von vorher kommt noch an, und jemand nimmt seine Kündigung zurück.
                    const lateGrant = await records.insertGrant({ ...base, userId: late, source: "subscription", endsAt: new Date(Date.now() + 30 * DAY), stripeSubscriptionId: "sub_checkdb_free5" });
                    const renewed = { id: "evt_checkdb_free6", type: "customer.subscription.updated", data: { object: { id: "sub_checkdb_free6", status: "active", cancel_at_period_end: false } } };
                    assert.equal((await hook(renewed)).statusCode, 200);
                    accessStripe.calls.length = 0;

                    await expireDue(config);

                    assert.notEqual((await rowOf(lateGrant)).frozen_at, null, "späte Zahlung eingefroren");
                    assert.ok(accessStripe.calls.includes("pausieren sub_checkdb_free5"), "späte Zahlung pausiert");
                    assert.ok(accessStripe.calls.includes("pausieren sub_checkdb_free6"), "zurückgenommene Kündigung pausiert");
                    assert.equal(((await get("/api/shop/access")).json() as IAccessPreview).stripePending, 0);
                    assert.equal((await access("paid")).statusCode, 200);
                });

                await check("Eingefroren zählt als laufend, auch nach dem alten Ende: keine Rolle weg", async () => {
                    assert.equal((await access("free")).statusCode, 200);
                    // Begonnen vor dem Umstellen (die nachgestellten Pausen oben haben den Beginn verschoben), das alte Ende vorbei.
                    await query("UPDATE shop_grants SET starts_at = NOW() - INTERVAL 5 DAY, ends_at = NOW() - INTERVAL 2 DAY WHERE id = ?", [grant.once]);

                    const [row] = await query<{ n: number }[]>(`SELECT COUNT(*) AS n FROM shop_grants g WHERE g.id = ? AND ${activeGrant("g")}`, [grant.once]);
                    assert.equal(Number(row.n), 1, "activeGrant");
                    const once = (await records.grantsOf(ids.once)).find((entry) => entry.id === grant.once);
                    assert.ok(once && isActive(once, new Date()), "isActive");

                    await query("UPDATE shop_grants SET ends_at = NOW() + INTERVAL 30 DAY WHERE id = ?", [grant.once]);
                    assert.equal((await access("paid")).statusCode, 200);
                });

                await check("Bucht Stripe während Free doch ab, zählen die Tage dazu; gelöscht heißt gekündigt", async () => {
                    assert.equal((await access("free")).statusCode, 200);
                    const before = (await rowOf(grant.sub)).frozen_rest!;
                    const start = Math.floor(Date.now() / 1000);
                    const paid = {
                        id: "evt_checkdb_free_paid",
                        type: "invoice.paid",
                        data: { object: { id: "in_checkdb_free", billing_reason: "subscription_cycle", parent: { subscription_details: { subscription: "sub_checkdb_free1" } }, lines: { data: [{ period: { start, end: start + 30 * 86_400 } }] } } },
                    };
                    assert.equal((await hook(paid)).statusCode, 200);
                    assert.equal((await rowOf(grant.sub)).frozen_rest, before + 30 * 86_400);

                    // Ein laufendes Abo, das Stripe während Free beendet: Der Zugang bleibt, gilt aber als gekündigt, und niemand pausiert es weiter.
                    const late = (await records.grantBySubscription("sub_checkdb_free5"))!;
                    const deleted = { id: "evt_checkdb_free5", type: "customer.subscription.deleted", data: { object: { id: "sub_checkdb_free5" } } };
                    assert.equal((await hook(deleted)).statusCode, 200);
                    const after = (await query<{ c: number; p: number | null; e: Date | null }[]>("SELECT cancel_at_period_end AS c, stripe_paused AS p, ended_at AS e FROM shop_grants WHERE id = ?", [late.id]))[0];
                    assert.deepEqual([after.c, after.p, after.e], [1, null, null]);

                    assert.equal((await access("paid")).statusCode, 200);
                    assert.equal(((await get("/api/shop/access")).json() as IAccessPreview).stripePending, 0);
                });

                await check("Fortsetzen scheitert: Paid gilt, das Abo bleibt vermerkt und wird nachgeholt", async () => {
                    assert.equal((await access("free")).statusCode, 200);
                    accessStripe.failResume = true;
                    const answer = await access("paid");
                    accessStripe.failResume = false;

                    assert.equal(answer.statusCode, 200, answer.body);
                    assert.ok((answer.json() as IAccessPreview).stripePending >= 1, "als nicht fortgesetzt gezählt");
                    const row = (await query<{ p: number | null; f: Date | null }[]>("SELECT stripe_paused AS p, frozen_at AS f FROM shop_grants WHERE id = ?", [grant.sub]))[0];
                    assert.deepEqual([row.p, row.f], [1, null]);

                    accessStripe.calls.length = 0;
                    assert.ok((await catchUpPaid(config)) >= 1);
                    assert.ok(accessStripe.calls.some((call) => call.startsWith("fortsetzen sub_checkdb_free1 ")));
                    assert.equal(((await get("/api/shop/access")).json() as IAccessPreview).stripePending, 0);
                });

                await check("Läuft weiter: „bucht erst am“ nennt das Abo, auch mit längerem Geschenk (W-0024)", async () => {
                    const both = "99999999999999999970";
                    await records.upsertCustomer({ id: both, name: "check beides", email: `${both}@example.test` });
                    await records.insertGrant({ ...base, userId: both, source: "subscription", endsAt: new Date(Date.now() + 10 * DAY), stripeSubscriptionId: "sub_checkdb_free7" });
                    await records.insertGrant({ ...base, userId: both, source: "gift", endsAt: new Date(Date.now() + 40 * DAY), stripeSubscriptionId: null });

                    assert.equal((await access("free")).statusCode, 200);
                    shopMails.length = 0;
                    assert.equal((await access("paid")).statusCode, 200);

                    const day = (offset: number): string => new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" }).format(new Date(Date.now() + offset));
                    const mail = String(shopMails.find((entry) => entry.to === `${both}@example.test` && entry.subject === "Dein Zugang läuft weiter")?.html ?? "");
                    assert.ok(mail.includes(`bucht erst am ${day(10 * DAY)}`), mail);
                    assert.ok(mail.includes(`bis ${day(40 * DAY)}`), mail);
                });

                await check("Zurück auf Paid schiebt nichts über 2037 hinaus", async () => {
                    const id = "99999999999999999967";
                    await records.upsertCustomer({ id, name: "check 2037", email: `${id}@example.test` });
                    const gift = await records.insertGrant({ ...base, userId: id, source: "gift", endsAt: new Date(Date.UTC(2037, 11, 30)), stripeSubscriptionId: null });

                    assert.equal((await access("free")).statusCode, 200);
                    await query("UPDATE shop_grants SET frozen_at = frozen_at - INTERVAL 30 DAY WHERE id = ?", [gift]);
                    const answer = await access("paid");

                    assert.equal(answer.statusCode, 200, answer.body);
                    assert.ok((await rowOf(gift)).ends_at!.getTime() <= LATEST_END.getTime());
                });

                // --- Plan 22: Beta ---

                await check("Beta: von Paid friert ein wie Free, ohne Kauf und Test", async () => {
                    shopMails.length = 0;
                    accessStripe.calls.length = 0;

                    const answer = await access("beta");
                    assert.equal(answer.statusCode, 200, answer.body);

                    const settings = await readShopSettings();
                    assert.deepEqual([settings.mode, settings.paywall, settings.shopOpen], ["beta", false, false]);
                    assert.notEqual((await rowOf(grant.sub)).frozen_at, null);
                    assert.ok(accessStripe.calls.includes("pausieren sub_checkdb_free1"), "Abo pausiert");
                    const paused = shopMails.find((mail) => mail.subject === "Dein Zugang ist pausiert");
                    assert.ok(paused, "Pause-Mail");
                    assert.match(String(paused!.html), /geschlossenen Beta/, "Beta-Mail sagt, warum");
                    assert.doesNotMatch(String(paused!.html), /kostenlos/, "im Beta-Modus nicht „kostenlos“");
                    assert.equal((await shopPost("/public/shop/trial")).statusCode, 409, "kein Test im Beta-Modus");
                    const checkout = await shopPost("/public/shop/checkout", { productId: monthly.id, consentTerms: true, consentImmediateStart: true, consentAdult: true });
                    assert.deepEqual([checkout.statusCode, checkout.json().error], [409, "Gerade gibt es keinen Verkauf."], "kein Kauf im Beta-Modus");
                    assert.equal((await shopGet("/public/shop/state")).json().mode, "beta");
                });

                await check("Beta und Free untereinander: nichts friert neu, keine Mail, kein Stripe", async () => {
                    const frozenAt = (await rowOf(grant.sub)).frozen_at!.getTime();
                    shopMails.length = 0;
                    accessStripe.calls.length = 0;

                    assert.equal((await access("free")).statusCode, 200);
                    assert.equal((await access("beta")).statusCode, 200);

                    assert.deepEqual([shopMails.length, accessStripe.calls.length], [0, 0]);
                    assert.equal((await rowOf(grant.sub)).frozen_at!.getTime(), frozenAt, "frozen_at unverändert");
                });

                await check("Beta zurück auf Paid: taut auf wie von Free", async () => {
                    accessStripe.calls.length = 0;

                    assert.equal((await access("paid")).statusCode, 200);
                    assert.equal((await rowOf(grant.sub)).frozen_at, null);
                    assert.ok(accessStripe.calls.some((call) => call.startsWith("fortsetzen sub_checkdb_free1 ")));
                });
            } finally {
                // Zurück auf den Stand vor dem Test, ohne noch einmal einzufrieren.
                await query(
                    `UPDATE shop_grants SET frozen_at = NULL, frozen_rest = NULL, stripe_paused = NULL WHERE (frozen_at IS NOT NULL OR stripe_paused IS NOT NULL)${frozenBefore.length ? ` AND id NOT IN (${frozenBefore.join(",")})` : ""}`
                );
                await setAccessMode(original, USERS.admin, new Date());
                setStripeGateway(kaufStripe);
            }
        }

        section("Shop: Dev-Knöpfe");

        const devConfig = loadConfig({ ...ENV, ...DATABASE_ENV, DEV_CLIENT_ID: ENV.CLIENT_ID, DEV_CLIENT_SECRET: "dev", DEV_CLIENT_TOKEN: "dev" }, ["--dev"]);
        const devApp = await buildApp(devConfig);
        const DEV_SITE = new URL(devConfig.shopSiteUrl).origin;
        const devCookie = shopSessionCookie(devConfig, { id: USERS.buyer, name: "Käufer", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }).split(";")[0];
        const devPost = (path: string, payload: unknown = {}) =>
            devApp.inject({ method: "POST", url: `/public/shop/dev/${path}`, headers: { cookie: devCookie, origin: DEV_SITE, "content-type": "application/json" }, payload: JSON.stringify(payload) });

        try {
            await check("Mit --dev: zurücksetzen, simulierter Kauf, kündigen, ablaufen", async () => {
                assert.equal((await devPost("zuruecksetzen")).statusCode, 204);
                assert.equal((await records.grantsOf(USERS.buyer)).length, 0);

                await records.upsertCustomer({ id: USERS.buyer, name: "Käufer", email: "kaeufer@example.test" });
                const bought = await devPost("kauf", { productId: monthly.id });
                assert.equal(bought.statusCode, 200, bought.body);
                assert.match(bought.json().orderNo, /^RLN-/);
                assert.equal((await records.grantsOf(USERS.buyer)).filter((grant) => grant.source === "subscription").length, 1);

                shopMails.length = 0;
                assert.equal((await devPost("kuendigen")).statusCode, 204);
                assert.equal(shopMails[0]?.subject, "Deine Kündigung ist eingegangen");
                assert.equal((await devPost("zahlung-fehlgeschlagen")).statusCode, 204);

                assert.equal((await devPost("ablauf")).statusCode, 204);
                assert.equal((await records.grantsOf(USERS.buyer)).some((grant) => grant.endedAt === null && (grant.endsAt === null || grant.endsAt > new Date())), false);

                assert.equal((await devPost("zuruecksetzen")).statusCode, 204);
                assert.equal(await records.customerOf(USERS.buyer), null);
            });
        } finally {
            await devApp.close();
        }

        section("Shop: Wechsel mit Restzeit (W-0089)");

        {
            const product = async (title: string, kind: "one_time" | "subscription", durationDays: number | null, priceCents: number): Promise<IShopProduct> =>
                (
                    await write("POST", "/api/shop/products", { title, description: "", bullets: [], kind, durationDays, priceCents, badge: "", roleId: "500000000000000001", visible: true })
                ).json().product as IShopProduct;
            // Wie dev/zuruecksetzen: Danach erwarten die übrigen Abschnitte den Käufer ohne Kunden.
            const clear = async (): Promise<void> => {
                for (const table of ["shop_grants", "shop_orders", "shop_events", "shop_customers"]) await query(`DELETE FROM ${table} WHERE user_id = ?`, [USERS.buyer]);
            };
            // Eigene Adresse: Die Kasse erlaubt 10 je Minute und Adresse, spätere Abschnitte kaufen auch noch.
            const buy = (productId: number) =>
                app.inject({
                    method: "POST",
                    url: "/public/shop/checkout",
                    remoteAddress: "10.89.0.1",
                    headers: { cookie: buyerCookie(), origin: SITE, "content-type": "application/json" },
                    payload: JSON.stringify({ productId, consentTerms: true, consentImmediateStart: true, consentAdult: true }),
                });
            const { fulfilOrder } = await import("./shop/fulfil.ts");
            const pay = async (orderNo: string, subscriptionId: string | null = null): Promise<void> => {
                const order = await records.orderByNo(orderNo);
                assert.ok(order);
                assert.equal(await fulfilOrder(config, order.id, { subscriptionId, periodEnd: subscriptionId ? kaufStripe.periodEnd : null, invoiceId: null, paymentIntentId: null, invoice: null }), true);
            };
            const open = async () => (await records.grantsOf(USERS.buyer)).filter((grant) => grant.endedAt === null);

            const kurz = await product("check:db Wechsel 11 Tage", "one_time", 11, 1100);
            const woche = await product("check:db Wechsel Woche", "one_time", 7, 299);
            const jahr = await product("check:db Wechsel Jahr", "one_time", 365, 4499);

            try {
                await clear();
                await records.upsertCustomer({ id: USERS.buyer, name: "Käufer", email: "kaeufer@example.test" });
                await query("UPDATE shop_settings SET switch_max_percent = 50 WHERE id = 1");

                // Ein bezahlter Zugang über 11 Tage, davon 10 übrig.
                const now = Math.floor(Date.now() / 1000) * 1000;
                const first = await records.insertOrder({ userId: USERS.buyer, productId: kurz.id, amountCents: 1100, termsVersion: "2026-10-12" });
                await records.markOrderPaid(first.id, { invoiceId: null, paymentIntentId: "pi_checkdb_wechsel" });
                const old = await records.insertGrant({
                    userId: USERS.buyer,
                    source: "one_time",
                    productId: kurz.id,
                    startsAt: new Date(now - 86_400_000),
                    endsAt: new Date(now + 10 * 86_400_000),
                    roleId: "500000000000000001",
                    stripeSubscriptionId: null,
                    orderId: first.id,
                    grantedBy: null,
                });

                await check("Die Seite kennt Sperre, Wechsel mit Rabatt und Anhängen", async () => {
                    const me = ((await shopGet("/public/shop/state")).json() as IShopState).me;
                    assert.ok(me);
                    assert.match(me.blocked[String(kurz.id)] ?? "", /^Diesen Zugang hast du schon\. Er läuft bis /);
                    assert.equal(me.switches[String(kurz.id)], undefined);
                    // 50 % vom Abo-Preis 4,99 €.
                    assert.deepEqual(me.switches[String(monthly.id)], { mode: "replace", discountCents: 249, startsAt: me.switches[String(monthly.id)]?.startsAt });
                    // Rest von 11,00 € nach einem Tag: knapp 10,00 €, unter dem Deckel.
                    const year = me.switches[String(jahr.id)];
                    assert.equal(year?.mode, "replace");
                    assert.ok(year && year.discountCents >= 999 && year.discountCents <= 1000, String(year?.discountCents));
                    // Kürzer: hinten an, ohne Rabatt.
                    assert.equal(me.switches[String(woche.id)]?.mode, "append");
                    assert.equal(me.switches[String(woche.id)]?.discountCents, 0);
                    assert.equal(Date.parse(me.switches[String(woche.id)]?.startsAt ?? ""), now + 10 * 86_400_000);

                    assert.equal((await buy(kurz.id)).statusCode, 409);
                });

                await check("Review: Eine neue Kasse schließt die offene, derselbe Rest zählt nicht zweimal", async () => {
                    kaufStripe.calls.length = 0;
                    const first = (await buy(jahr.id)).json() as ICheckoutStart;
                    const second = await buy(monthly.id);
                    assert.equal(second.statusCode, 200, second.body);
                    const firstOrder = await records.orderByNo(first.orderNo);
                    assert.ok(kaufStripe.calls.includes(`ablaufen ${firstOrder?.checkoutId}`), kaufStripe.calls.join(" | "));
                    assert.equal(firstOrder?.status, "failed");
                    // Die zweite Kasse bleibt offen, bis der nächste Test sie wieder schließt.
                    await records.setOrderStatus((await records.orderByNo((second.json() as ICheckoutStart).orderNo))?.id ?? 0, "failed");
                });

                await check("Wechsel auf das Abo: Gutschein bei Stripe, alter Zugang endet mit der Zahlung, Mail nennt den Rabatt", async () => {
                    kaufStripe.calls.length = 0;
                    shopMails.length = 0;
                    const response = await buy(monthly.id);
                    assert.equal(response.statusCode, 200, response.body);
                    const start = response.json() as ICheckoutStart;
                    assert.equal(start.switch?.mode, "replace");
                    assert.equal(start.switch?.discountCents, 249);
                    assert.match(kaufStripe.calls.find((call) => call.startsWith("checkout")) ?? "", / rabatt 249$/);

                    const order = await records.orderByNo(start.orderNo);
                    assert.deepEqual([order?.amountCents, order?.switchMode, order?.discountCents], [250, "replace", 249]);

                    await pay(start.orderNo, "sub_checkdb_wechsel");
                    const grants = await open();
                    assert.deepEqual(grants.map((grant) => grant.source), ["subscription"]);
                    assert.notEqual((await records.grantsOf(USERS.buyer)).find((grant) => grant.id === old)?.endedAt, null);
                    assert.match(String(shopMails[0]?.html), /Rabatt:<\/b> 2,49\s€ für die Restzeit deines vorigen Zugangs, nur im ersten Monat\. Bezahlt: 2,50\s€/);
                    // Ein altes Einmal-Abo gab es nicht, also nichts zu kündigen.
                    assert.equal(kaufStripe.calls.some((call) => call.startsWith("kündigen")), false);
                });

                await check("Vom Abo auf ein Jahr: das Abo endet bei Stripe sofort, das Jahr beginnt jetzt", async () => {
                    kaufStripe.calls.length = 0;
                    const response = await buy(jahr.id);
                    assert.equal(response.statusCode, 200, response.body);
                    const start = response.json() as ICheckoutStart;
                    assert.equal(start.switch?.mode, "replace");
                    // Rest des Monats: Wert ist, was bezahlt wurde, plus der Rabatt, der darin steckt (2,50 € + 2,49 €), unter dem Deckel von 22,49 €.
                    assert.ok((start.switch?.discountCents ?? 0) >= 490 && (start.switch?.discountCents ?? 0) <= 499, String(start.switch?.discountCents));

                    await pay(start.orderNo);
                    assert.ok(kaufStripe.calls.includes("kündigen sub_checkdb_wechsel sofort"), kaufStripe.calls.join(" | "));
                    const grants = await open();
                    assert.deepEqual(grants.map((grant) => [grant.source, grant.productId]), [["one_time", jahr.id]]);
                    assert.ok(Math.abs((grants[0]?.startsAt.getTime() ?? 0) - Date.now()) < 60_000);
                });

                await check("Review: Bricht ein Wechsel nach dem Beenden ab, kündigt die Wiederholung das alte Abo trotzdem", async () => {
                    // Ein zweites Abo, als hätte der vorige Aufruf es schon beendet, den neuen Zugang aber nicht mehr angelegt.
                    const old = await records.insertOrder({ userId: USERS.buyer, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
                    await records.markOrderPaid(old.id, { invoiceId: null, paymentIntentId: null });
                    const sub = await records.insertGrant({ userId: USERS.buyer, source: "subscription", productId: monthly.id, startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 20 * 86_400_000), roleId: null, stripeSubscriptionId: "sub_checkdb_abbruch", orderId: old.id, grantedBy: null });
                    const order = await records.insertOrder({ userId: USERS.buyer, productId: woche.id, amountCents: 299, termsVersion: "2026-10-12", switchMode: "replace", discountCents: 0 });
                    await query("UPDATE shop_grants SET ended_at = NOW() + INTERVAL 1 SECOND WHERE id = ?", [sub]);
                    kaufStripe.calls.length = 0;

                    assert.equal(await fulfilOrder(config, order.id, { subscriptionId: null, periodEnd: null, invoiceId: null, paymentIntentId: null, invoice: null }), true);
                    assert.ok(kaufStripe.calls.includes("kündigen sub_checkdb_abbruch sofort"), kaufStripe.calls.join(" | "));
                    // Aufräumen für den nächsten Fall: nur das Jahr läuft (der Wechsel hatte es beendet).
                    await query("UPDATE shop_grants SET ended_at = NOW() WHERE user_id = ? AND order_id = ?", [USERS.buyer, order.id]);
                    await query("UPDATE shop_grants SET ended_at = NULL WHERE user_id = ? AND product_id = ?", [USERS.buyer, jahr.id]);
                });

                await check("Kürzer: die Woche hängt sich ans Jahr, ohne Rabatt; ein zweites Mal geht nicht", async () => {
                    kaufStripe.calls.length = 0;
                    const year = (await open())[0];
                    const response = await buy(woche.id);
                    assert.equal(response.statusCode, 200, response.body);
                    const start = response.json() as ICheckoutStart;
                    assert.equal(start.switch?.mode, "append");
                    assert.equal(start.switch?.discountCents, 0);
                    assert.doesNotMatch(kaufStripe.calls.find((call) => call.startsWith("checkout")) ?? "", /rabatt/);

                    await pay(start.orderNo);
                    const later = (await open()).find((grant) => grant.productId === woche.id);
                    assert.equal(later?.startsAt.getTime(), year?.endsAt?.getTime());
                    assert.equal((await open()).length, 2, "das Jahr läuft weiter");

                    const again = await buy(woche.id);
                    assert.equal(again.statusCode, 409);
                    assert.match(again.json().error, /^Diesen Zugang hast du schon\./);
                });
            } finally {
                await clear();
                for (const entry of [kurz, woche, jahr]) await query("DELETE FROM shop_products WHERE id = ?", [entry.id]);
            }
        }

        section("Shop: Kunden");

        // Testpersonen mit 20 Stellen: laufender Test, bezahlter Einmalkauf, gesperrt.
        const KUNDE = { test: "99999999999999999931", kauf: "99999999999999999932", sperre: "99999999999999999933", abo: "99999999999999999934" } as const;
        for (const id of Object.values(KUNDE)) await records.upsertCustomer({ id, name: `check ${id.slice(-2)}`, email: `${id}@example.test` });
        await records.insertTrial(KUNDE.test, new Date(Date.now() + 3 * 86_400_000), "500000000000000002");
        await records.logEvent(KUNDE.test, "trial.start", "7 Tage");
        const kundeOrder = await records.insertOrder({ userId: KUNDE.kauf, productId: monthly.id, amountCents: 4499, termsVersion: "2026-10-12" });
        await records.markOrderPaid(kundeOrder.id, { invoiceId: null, paymentIntentId: "pi_checkdb_kunde", amountCents: 4499 });
        await records.insertGrant({
            userId: KUNDE.kauf,
            source: "one_time",
            productId: monthly.id,
            startsAt: new Date(Date.now() - 86_400_000),
            endsAt: new Date(Date.now() + 29 * 86_400_000),
            roleId: "500000000000000001",
            stripeSubscriptionId: null,
            orderId: kundeOrder.id,
            grantedBy: null,
        });
        await records.setBanned(KUNDE.sperre, USERS.admin, "check:db Grund");

        await check("Kunden: Liste mit Zahlen, Status und gekürzter Mail", async () => {
            const response = await get("/api/shop/customers?q=999999999999999999");
            assert.equal(response.statusCode, 200, response.body);
            const list = response.json() as ICustomerList;
            const row = (id: string) => list.customers.find((entry) => entry.id === id);

            assert.deepEqual([row(KUNDE.test)?.status, row(KUNDE.kauf)?.status, row(KUNDE.sperre)?.status], ["trial", "one_time", "banned"]);
            assert.equal(row(KUNDE.kauf)?.email, "9***@example.test");
            assert.equal(list.stats.paid >= 1 && list.stats.trial >= 1 && list.stats.banned >= 1, true);
            assert.equal(list.stats.revenueCents >= 4499, true);
        });

        // W-0141: Seite, Filter, Suche und die Zahlen an den Filtern rechnet der Server in SQL, nicht mehr der Browser über bis zu 5000 Zeilen.
        const ALT = "99999999999999999935";
        await records.upsertCustomer({ id: ALT, name: "check 35", email: `${ALT}@example.test` });
        await records.insertTrial(ALT, new Date(Date.now() - 86_400_000), null);
        const customerList = async (search: string): Promise<ICustomerList> => {
            const response = await get(`/api/shop/customers?${search}`);
            assert.equal(response.statusCode, 200, `${search}: ${response.body}`);

            return response.json() as ICustomerList;
        };
        const shownIds = (list: ICustomerList): string[] => list.customers.map((row) => `${row.id.slice(-2)} ${row.status}`).sort();

        await check("W-0141: Kunden vom Server: Status wie customerStatus, Filter, Suche nach ID, Name und voller Mail", async () => {
            const all = await customerList("q=9999999999999999993");
            assert.deepEqual(shownIds(all), ["31 trial", "32 one_time", "33 banned", "34 none", "35 expired"]);
            assert.deepEqual([all.total, all.page, all.pageSize], [5, 1, 50]);
            assert.deepEqual(shownIds(await customerList("filter=trial&q=9999999999999999993")), ["31 trial"]);
            assert.deepEqual(shownIds(await customerList("filter=expired&q=9999999999999999993")), ["35 expired"]);
            assert.deepEqual(shownIds(await customerList("q=CHECK%2033")), ["33 banned"]);
            assert.deepEqual(shownIds(await customerList(`q=${KUNDE.kauf}%40example`)), ["32 one_time"]);
            assert.equal((await customerList(`q=${KUNDE.kauf}%40example`)).customers[0]?.email, "9***@example.test");
            // Prozent und Unterstrich zählen wörtlich, Umlaute brechen die ID-Spalte (ascii) nicht.
            assert.deepEqual([(await customerList("q=999999999999999999_3")).total, (await customerList("q=%25")).total, (await customerList("q=%C3%A4%C3%B6")).total], [0, 0, 0]);
        });

        await check("W-0141: Kunden vom Server: Zahl je Filter wie die gefilterte Liste, Werte außerhalb 400", async () => {
            const counts = (await customerList("")).counts;
            for (const filter of CUSTOMER_FILTERS) assert.equal(counts[filter], (await customerList(`filter=${filter}`)).total, filter);
            assert.equal(counts.all >= 5 && counts.trial >= 1 && counts.expired >= 1 && counts.banned >= 1, true);
            assert.deepEqual([(await get("/api/shop/customers?filter=none")).statusCode, (await get("/api/shop/customers?page=0")).statusCode], [400, 400]);
            // Nachreview W-0141: Das Suchfeld lässt höchstens CUSTOMER_SEARCH_MAX Zeichen zu, so viele nimmt auch der Server.
            const longest = "x".repeat(CUSTOMER_SEARCH_MAX);
            assert.deepEqual([(await get(`/api/shop/customers?q=${longest}`)).statusCode, (await get(`/api/shop/customers?q=${longest}x`)).statusCode], [200, 400]);
        });

        await check("W-0141: Kunden vom Server: Seiten ohne Lücke und Doppel, eine Seite zu weit wird die letzte", async () => {
            const like = likeOf("9999999999999999993");
            const pages = [await records.customerPage("all", like, 1, 2), await records.customerPage("all", like, 2, 2), await records.customerPage("all", like, 3, 2)];
            assert.deepEqual(
                pages.map((entry) => [entry.page, entry.rows.length]),
                [
                    [1, 2],
                    [2, 2],
                    [3, 1],
                ]
            );
            assert.deepEqual(pages.flatMap((entry) => entry.rows.map((row) => row.userId)).sort(), [KUNDE.test, KUNDE.kauf, KUNDE.sperre, KUNDE.abo, ALT].sort());
            const beyond = await records.customerPage("all", like, 9, 2);
            assert.deepEqual([beyond.page, beyond.total, beyond.rows.length], [3, 5, 1]);
        });

        await check("W-0141: Kunden vom Server: Status und laufender Zugang aus SQL wie customerStatus und accessOf, für alle Kunden", async () => {
            // Nachreview W-0141: zwei unbegrenzte Zugänge; laufend ist in JS wie in SQL der mit der kleineren id.
            const TWICE = "99999999999999999936";
            const unlimited = { userId: TWICE, productId: null, startsAt: new Date(Date.now() - 86_400_000), endsAt: null, roleId: null, stripeSubscriptionId: null, orderId: null, grantedBy: null };
            await records.upsertCustomer({ id: TWICE, name: "check 36", email: `${TWICE}@example.test` });
            await records.insertGrant({ ...unlimited, source: "gift" });
            await records.insertGrant({ ...unlimited, source: "one_time" });

            const now = new Date();
            assert.deepEqual([accessOfGrants(await records.grantsOf(TWICE), now).status, (await records.customerPage("all", likeOf(TWICE), 1)).rows[0]?.status], ["gift", "gift"]);
            const sql = new Map((await records.customerPage("all", null, 1, 1_000_000)).rows.map((row) => [row.userId, row]));
            const everyone = await records.allCustomers();

            assert.equal(sql.size, everyone.length);
            for (const { customer, grants } of everyone) {
                const running = accessOfGrants(grants, now).grant;
                const row = sql.get(customer.userId);

                assert.equal(row?.status, customerStatus(grants, customer.bannedAt, now), customer.userId);
                assert.deepEqual([row?.running?.source ?? null, row?.running?.productId ?? null, row?.running?.endsAt?.getTime() ?? null], [running?.source ?? null, running?.productId ?? null, running?.endsAt?.getTime() ?? null], customer.userId);
            }
        });

        await check("Kunden: eine Person mit voller Mail, bezahltem Betrag, Vorschlag und Verlauf", async () => {
            const kauf = (await get(`/api/shop/customers/${KUNDE.kauf}`)).json() as ICustomerDetail;
            assert.equal(kauf.email, `${KUNDE.kauf}@example.test`);
            const paidGrant = kauf.grants.find((entry) => entry.source === "one_time");
            assert.equal(paidGrant?.paidCents, 4499);
            assert.equal((paidGrant?.refundSuggestionCents ?? 0) > 0, true);

            const test = (await get(`/api/shop/customers/${KUNDE.test}`)).json() as ICustomerDetail;
            assert.equal(test.events.some((event) => event.text === "Test gestartet"), true);
            assert.equal(((await get(`/api/shop/customers/${KUNDE.sperre}`)).json() as ICustomerDetail).banned?.reason, "check:db Grund");
        });

        await check("Kunden: unbekannt 404, ohne Sitzung 401", async () => {
            const unknown = await get("/api/shop/customers/99999999999999999939");
            assert.deepEqual([unknown.statusCode, unknown.json()], [404, { error: "Diese Person kennt der Shop nicht." }]);
            assert.equal((await app.inject({ method: "GET", url: "/api/shop/customers" })).statusCode, 401);
        });

        await check("Test anpassen: +7 Tage, Datum in der Vergangenheit beendet ihn, danach 409", async () => {
            const before = (await records.grantsOf(KUNDE.test)).find((grant) => grant.source === "trial");
            const plus = await write("POST", `/api/shop/customers/${KUNDE.test}/trial`, { days: 7 });
            assert.equal(plus.statusCode, 200, plus.body);
            const after = (await records.grantsOf(KUNDE.test)).find((grant) => grant.source === "trial");
            assert.equal(after?.endsAt?.getTime(), (before?.endsAt?.getTime() ?? 0) + 7 * 86_400_000);

            const past = await write("POST", `/api/shop/customers/${KUNDE.test}/trial`, { until: "2020-01-01" });
            assert.equal(past.statusCode, 200, past.body);
            assert.notEqual((await records.grantsOf(KUNDE.test)).find((grant) => grant.source === "trial")?.endedAt, null);

            const again = await write("POST", `/api/shop/customers/${KUNDE.test}/trial`, { days: 1 });
            assert.deepEqual([again.statusCode, again.json()], [409, { error: "Der Test ist schon beendet." }]);
        });

        await check("Test beenden", async () => {
            await records.insertTrial(KUNDE.sperre, new Date(Date.now() + 86_400_000), null);
            const response = await write("POST", `/api/shop/customers/${KUNDE.sperre}/trial-end`, {});
            assert.equal(response.statusCode, 200, response.body);
            assert.notEqual((await records.grantsOf(KUNDE.sperre)).find((grant) => grant.source === "trial")?.endedAt, null);
        });

        await check("Schenken: Zugang bis zum Ende des Tages in Berlin, eine Mail", async () => {
            shopMails.length = 0;
            const response = await write("POST", `/api/shop/customers/${KUNDE.test}/gift`, { productId: monthly.id, until: "2027-01-31" });
            assert.equal(response.statusCode, 200, response.body);
            const gift = (await records.grantsOf(KUNDE.test)).find((grant) => grant.source === "gift");
            assert.equal(gift?.endsAt?.toISOString(), "2027-01-31T22:59:59.000Z");
            assert.equal(shopMails.filter((mail) => mail.subject === "Du hast einen Zugang geschenkt bekommen").length, 1);
        });

        await check("Einmalkauf sofort beenden mit Erstattung: geprüft, nur einmal, Webhook danach ohne Folgen", async () => {
            kaufStripe.calls.length = 0;
            shopMails.length = 0;
            const grant = (await records.grantsOf(KUNDE.kauf)).find((entry) => entry.source === "one_time");
            const url = `/api/shop/customers/${KUNDE.kauf}/end`;

            const tooMuch = await write("POST", url, { grantId: grant?.id, mode: "now", refundCents: 999999 });
            assert.equal(tooMuch.statusCode, 400);
            assert.match(tooMuch.json().error, /höher als der bezahlte Betrag/);
            assert.equal(kaufStripe.calls.length, 0);

            const ended = await write("POST", url, { grantId: grant?.id, mode: "now", refundCents: 2000 });
            assert.equal(ended.statusCode, 200, ended.body);
            assert.equal(kaufStripe.calls.includes("erstatten pi_checkdb_kunde 2000"), true);
            assert.notEqual((await records.grantsOf(KUNDE.kauf)).find((entry) => entry.source === "one_time")?.endedAt, null);
            const order = await records.orderById(kundeOrder.id);
            assert.deepEqual([order?.status, order?.refundedCents], ["paid", 2000]);
            assert.equal(shopMails.filter((mail) => mail.subject === "Dein Zugang ist beendet" && String(mail.html).includes("20,00")).length, 1);

            const twice = await write("POST", url, { grantId: grant?.id, mode: "now", refundCents: 100 });
            assert.deepEqual([twice.statusCode, twice.json()], [409, { error: "Dieser Zugang ist schon beendet." }]);
            assert.equal(kaufStripe.calls.filter((call) => call.startsWith("erstatten")).length, 1);

            // Stripe meldet die Erstattung danach per Webhook: nichts doppelt.
            shopMails.length = 0;
            const refundHook = await app.inject({
                method: "POST",
                url: "/public/shop/stripe",
                headers: { "content-type": "application/json", "stripe-signature": FakeStripe.SIGNATURE },
                payload: JSON.stringify({ id: "evt_checkdb_kunde_refund", type: "charge.refunded", data: { object: { id: "ch_checkdb_kunde", payment_intent: "pi_checkdb_kunde", amount_refunded: 2000, refunded: false } } }),
            });
            assert.equal(refundHook.statusCode, 200);
            assert.equal(shopMails.length, 0);
            assert.equal((await records.orderById(kundeOrder.id))?.refundedCents, 2000);
        });

        await check("Erstattung scheitert bei Stripe: Zugang zu, Protokoll da, nichts als erstattet vermerkt", async () => {
            const order = await records.insertOrder({ userId: KUNDE.kauf, productId: monthly.id, amountCents: 999, termsVersion: "2026-10-12" });
            await records.markOrderPaid(order.id, { invoiceId: null, paymentIntentId: "pi_checkdb_kunde2", amountCents: 999 });
            const grantId = await records.insertGrant({
                userId: KUNDE.kauf,
                source: "one_time",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 86_400_000),
                endsAt: new Date(Date.now() + 9 * 86_400_000),
                roleId: "500000000000000001",
                stripeSubscriptionId: null,
                orderId: order.id,
                grantedBy: null,
            });

            kaufStripe.fail = true;
            try {
                const response = await write("POST", `/api/shop/customers/${KUNDE.kauf}/end`, { grantId, mode: "now", refundCents: 500 });
                assert.equal(response.statusCode, 502, response.body);
                assert.match(response.json().error, /Prüf im Stripe-Dashboard/);
            } finally {
                kaufStripe.fail = false;
            }

            assert.notEqual((await records.grantsOf(KUNDE.kauf)).find((grant) => grant.id === grantId)?.endedAt, null);
            assert.equal((await records.orderById(order.id))?.refundedCents, 0);
            const rows = await query<{ detail: string }[]>("SELECT detail FROM admin_audit WHERE target = ? AND action = 'shop.end' ORDER BY id DESC LIMIT 1", [KUNDE.kauf]);
            assert.match(rows[0]?.detail ?? "", /nicht bestätigt/);
        });

        await check("Abgelaufener Test: ab heute gerechnet, Ende in der Vergangenheit abgelehnt, beenden 409", async () => {
            await records.insertTrial(KUNDE.kauf, new Date(Date.now() - 5 * 86_400_000), null);
            const url = `/api/shop/customers/${KUNDE.kauf}`;

            const past = await write("POST", `${url}/trial`, { until: "2020-01-01" });
            assert.equal(past.statusCode, 400);
            assert.match(past.json().error, /schon abgelaufen/);
            assert.equal((await write("POST", `${url}/trial-end`, {})).statusCode, 409);

            const plus = await write("POST", `${url}/trial`, { days: 1 });
            assert.equal(plus.statusCode, 200, plus.body);
            const endsAt = (await records.grantsOf(KUNDE.kauf)).find((grant) => grant.source === "trial")?.endsAt?.getTime() ?? 0;
            assert.equal(Math.abs(endsAt - (Date.now() + 86_400_000)) < 60_000, true);
        });

        await check("Sperren mit laufendem Abo: Wahl nötig, zum Ende kündigt bei Stripe, Kauf danach gesperrt", async () => {
            await records.insertGrant({
                userId: KUNDE.abo,
                source: "subscription",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 86_400_000),
                endsAt: new Date(Date.now() + 20 * 86_400_000),
                roleId: "500000000000000001",
                stripeSubscriptionId: "sub_checkdb_sperre",
                orderId: null,
                grantedBy: null,
            });
            kaufStripe.calls.length = 0;
            const url = `/api/shop/customers/${KUNDE.abo}/ban`;

            const noChoice = await write("POST", url, { reason: "check:db" });
            assert.equal(noChoice.statusCode, 400);
            assert.match(noChoice.json().error, /bezahlter Zugang/);

            // Scheitert Stripe, ist danach nichts gesperrt, und der zweite Versuch geht.
            kaufStripe.fail = true;
            try {
                assert.equal((await write("POST", url, { reason: "check:db", mode: "period_end" })).statusCode, 503);
            } finally {
                kaufStripe.fail = false;
            }
            assert.equal((await records.customerOf(KUNDE.abo))?.bannedAt, null);
            assert.equal((await records.grantBySubscription("sub_checkdb_sperre"))?.cancelAtPeriodEnd, false);

            const banned = await write("POST", url, { reason: "check:db", mode: "period_end" });
            assert.equal(banned.statusCode, 200, banned.body);
            assert.equal(kaufStripe.calls.includes("kündigen sub_checkdb_sperre ende"), true);
            const grant = await records.grantBySubscription("sub_checkdb_sperre");
            assert.deepEqual([grant?.cancelAtPeriodEnd, grant?.endedAt], [true, null]);
            assert.notEqual((await records.customerOf(KUNDE.abo))?.bannedAt, null);

            const cookie = shopSessionCookie(config, { id: KUNDE.abo, name: "check", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }).split(";")[0];
            const buy = await app.inject({
                method: "POST",
                url: "/public/shop/checkout",
                headers: { cookie, origin: SITE, "content-type": "application/json" },
                payload: JSON.stringify({ productId: monthly.id, consentTerms: true, consentImmediateStart: true, consentAdult: true }),
            });
            assert.equal(buy.statusCode, 409);
            assert.match(buy.json().error, /gesperrt/);

            // Ein abgelaufener Test kommt bei Gesperrten nicht zurück.
            await records.insertTrial(KUNDE.abo, new Date(Date.now() - 86_400_000), null);
            const trial = await write("POST", `/api/shop/customers/${KUNDE.abo}/trial`, { days: 7 });
            assert.equal(trial.statusCode, 409);
            assert.match(trial.json().error, /gesperrt/);
        });

        await check("Sperren schließt offene Kassen bei Stripe, die Bestellung gilt als gescheitert", async () => {
            const order = await records.insertOrder({ userId: KUNDE.test, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
            await records.setOrderCheckout(order.id, "cs_checkdb_sperre");
            kaufStripe.calls.length = 0;

            const response = await write("POST", `/api/shop/customers/${KUNDE.test}/ban`, { reason: "check:db Kasse" });
            assert.equal(response.statusCode, 200, response.body);
            assert.equal(kaufStripe.calls.includes("ablaufen cs_checkdb_sperre"), true);
            assert.equal((await records.orderById(order.id))?.status, "failed");
        });

        await check("Entsperren, Rolle neu setzen, und alles steht im Protokoll", async () => {
            const unban = await write("POST", `/api/shop/customers/${KUNDE.abo}/unban`, {});
            assert.equal(unban.statusCode, 200, unban.body);
            assert.equal((unban.json() as ICustomerDetail).banned, null);

            const resync = await write("POST", `/api/shop/customers/${KUNDE.abo}/resync`, {});
            assert.equal(resync.statusCode, 200, resync.body);
            assert.notEqual((resync.json() as ICustomerDetail).lastSync, undefined);

            const rows = await query<{ action: string }[]>("SELECT DISTINCT action FROM admin_audit WHERE target LIKE '999999999999999999%' AND action LIKE 'shop.%'");
            const actions = rows.map((row) => row.action);
            for (const action of ["shop.trial", "shop.trial-end", "shop.gift", "shop.end", "shop.ban", "shop.unban", "shop.resync"]) assert.equal(actions.includes(action), true, action);
        });

        section("Shop: Kündigen, Widerrufen und Mein Zugang");

        const KUENDIGT = "99999999999999999951";
        await records.upsertCustomer({ id: KUENDIGT, name: "check kuendigen", email: `${KUENDIGT}@example.test` });
        await records.setStripeCustomer(KUENDIGT, "cus_checkdb_kuendigen");
        const cancelOrder = await records.insertOrder({ userId: KUENDIGT, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
        await records.markOrderPaid(cancelOrder.id, { invoiceId: null, paymentIntentId: null, amountCents: 499 });
        const cancelEnd = new Date(Date.now() + 12 * 86_400_000);
        await records.insertGrant({
            userId: KUENDIGT,
            source: "subscription",
            productId: monthly.id,
            startsAt: new Date(Date.now() - 86_400_000),
            endsAt: cancelEnd,
            roleId: "500000000000000001",
            stripeSubscriptionId: "sub_checkdb_kuendigen",
            orderId: cancelOrder.id,
            grantedBy: null,
        });
        const kuendigtCookie = shopSessionCookie(config, { id: KUENDIGT, name: "check", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }).split(";")[0];
        let cancelIp = 0;
        const kuendigen = (payload: unknown, cookie?: string) =>
            app.inject({
                method: "POST",
                url: "/public/shop/cancel",
                // Jede Anfrage von einer eigenen Adresse: Die Route lässt je Adresse nur fünf in der Minute durch.
                remoteAddress: `198.51.101.${++cancelIp}`,
                headers: { origin: SITE, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
                payload: JSON.stringify(payload),
            });
        const form = { kind: "ordinary", reason: "", name: "Check Person", reference: cancelOrder.orderNo, email: `${KUENDIGT}@example.test` };

        await check("Kündigen mit Bestellnummer und richtiger Mail: bei Stripe zum Ende, Bestätigung mit Vertragsende, Antwort ohne Details, zweimal nur ein Aufruf", async () => {
            kaufStripe.calls.length = 0;
            shopMails.length = 0;

            const first = await kuendigen(form);
            assert.equal(first.statusCode, 200, first.body);
            const receipt = first.json() as ICancelReceipt;
            // W-0110: Ohne Anmeldung verrät die Antwort nicht, ob Angabe und Mail zusammenpassen. Das Vertragsende steht in der Mail.
            assert.deepEqual([receipt.matched, receipt.title, receipt.endsAt, "mailed" in receipt], [false, null, null, false]);
            assert.equal(kaufStripe.calls.includes("kündigen sub_checkdb_kuendigen ende"), true);
            assert.equal((await records.grantBySubscription("sub_checkdb_kuendigen"))?.cancelAtPeriodEnd, true);

            const mail = shopMails.find((entry) => entry.subject === "Deine Kündigung ist eingegangen");
            assert.equal(String(mail?.to), form.email);
            assert.match(String(mail?.html), /Vertragsende/);
            assert.match(String(mail?.html), /Check Person/, "an die eigene Mail mit Name");

            // Angemeldet als der Kunde: Die Antwort nennt Vertrag und Ende.
            const mine = (await kuendigen(form, kuendigtCookie)).json() as ICancelReceipt;
            assert.deepEqual([mine.matched, mine.title], [true, monthly.title]);
            assert.equal(Math.abs(Date.parse(mine.endsAt ?? "") - cancelEnd.getTime()) < 1000, true);
            assert.equal(kaufStripe.calls.filter((call) => call.startsWith("kündigen")).length, 1);
        });

        await check("Kündigen, wenn Stripe die Kündigung nicht annimmt: nichts vermerkt, Hinweis an support@, Bestätigung trotzdem", async () => {
            const id = "99999999999999999952";
            await records.upsertCustomer({ id, name: "check stripe weg", email: `${id}@example.test` });
            await records.insertGrant({
                userId: id,
                source: "subscription",
                productId: monthly.id,
                startsAt: new Date(Date.now() - 86_400_000),
                endsAt: new Date(Date.now() + 9 * 86_400_000),
                roleId: "500000000000000001",
                stripeSubscriptionId: "sub_checkdb_stripeweg",
                orderId: null,
                grantedBy: null,
            });
            shopMails.length = 0;
            kaufStripe.fail = true;

            try {
                const response = await kuendigen({ ...form, reference: id, email: `${id}@example.test` });
                assert.equal(response.statusCode, 200, response.body);
                assert.equal((response.json() as ICancelReceipt).matched, false);
            } finally {
                kaufStripe.fail = false;
            }

            assert.equal((await records.grantBySubscription("sub_checkdb_stripeweg"))?.cancelAtPeriodEnd, false);
            assert.equal(shopMails.some((entry) => String(entry.to) === config.contactMail && String(entry.html).includes("Stripe")), true);
            assert.equal(shopMails.some((entry) => entry.subject === "Deine Kündigung ist eingegangen" && String(entry.to) === `${id}@example.test`), true);
        });

        await check("Kündigen mit fremder Mail: nichts bei Stripe, Hinweis an support@, Eingangsbestätigung an die fremde Mail", async () => {
            kaufStripe.calls.length = 0;
            shopMails.length = 0;

            const response = await kuendigen({ ...form, email: "fremd@example.test" });
            assert.equal(response.statusCode, 200, response.body);
            assert.equal((response.json() as ICancelReceipt).matched, false);
            assert.deepEqual(kaufStripe.calls, [] as string[]);
            assert.equal(shopMails.some((entry) => String(entry.subject).includes("Kündigung") && String(entry.to) === config.contactMail), true);
            assert.equal(shopMails.some((entry) => entry.subject === "Deine Kündigung ist eingegangen" && String(entry.to) === "fremd@example.test"), true);
        });

        await check("Kündigen (W-0110): an fremde Adressen ohne Name und Grund, support@ bekommt alles, drei fremde Eingänge brauchen die eigene Bestätigung nicht auf", async () => {
            kaufStripe.calls.length = 0;
            shopMails.length = 0;
            const receipts = () => shopMails.filter((entry) => entry.subject === "Deine Kündigung ist eingegangen" && String(entry.to) === form.email);
            const foreign = { kind: "extraordinary", reason: "Gewinnspiel unter boese.example", name: "Werbung kaufen", reference: "kein-treffer-w0110", email: form.email };

            for (let index = 0; index < 4; index++) assert.equal((await kuendigen(foreign)).statusCode, 200);
            assert.equal(receipts().length, 3, "drei je Adresse und Tag");
            for (const mail of receipts()) assert.doesNotMatch(String(mail.html), /Werbung|Gewinnspiel|boese\.example|kein-treffer/);
            assert.match(String(shopMails.find((entry) => String(entry.to) === config.contactMail)?.html), /Werbung kaufen[\s\S]*kein-treffer-w0110/);

            assert.equal((await kuendigen(form)).statusCode, 200);
            assert.equal(receipts().length, 4, "die eigene Bestätigung geht trotzdem raus");
            assert.match(String(receipts()[3]?.html), /Check Person[\s\S]*Vertragsende/);
            assert.deepEqual(kaufStripe.calls, [] as string[], "schon zum Ende gekündigt");
        });

        // W-0096: Widerrufen mit Rechnungsnummer. Nichts geht automatisch an Stripe, die Rückzahlung macht der Support.
        let withdrawIp = 0;
        const widerrufen = (payload: unknown, cookie?: string) =>
            app.inject({
                method: "POST",
                url: "/public/shop/withdraw",
                // Jede Anfrage von einer eigenen Adresse: Die Route lässt je Adresse nur fünf in der Minute durch.
                remoteAddress: `198.51.100.${++withdrawIp}`,
                headers: { origin: SITE, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
                payload: JSON.stringify(payload),
            });
        const withdrawForm = { name: "Check Person", invoiceNo: ` ${cancelOrder.orderNo.toLowerCase()} `, email: `${KUENDIGT}@example.test` };
        const withdrawEvents = async (): Promise<number> =>
            Number((await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM shop_events WHERE user_id = ? AND kind = 'withdraw.received'", [KUENDIGT]))[0]?.n ?? 0);
        const supportMail = () => shopMails.find((entry) => String(entry.to) === config.contactMail);
        const withdrawReceipt = (to: string) => shopMails.find((entry) => entry.subject === "Dein Widerruf ist eingegangen" && String(entry.to) === to);

        await check("Widerrufen mit Rechnungsnummer und Mail des Kunden: zugeordnet mit Produkt und Kaufdatum, Verlauf beim Kunden, Mails an support@ und an die Person, nichts bei Stripe", async () => {
            kaufStripe.calls.length = 0;
            shopMails.length = 0;
            const events = await withdrawEvents();

            const response = await widerrufen(withdrawForm);
            assert.equal(response.statusCode, 200, response.body);
            const receipt = response.json() as IWithdrawReceipt;
            // W-0110: Ohne Anmeldung keine Details in der Antwort, Produkt und Kaufdatum stehen in der Mail an den Kunden.
            assert.deepEqual([receipt.matched, receipt.title, receipt.boughtAt, "mailed" in receipt], [false, null, null, false]);

            assert.deepEqual(kaufStripe.calls, [] as string[], "keine Erstattung und keine Kündigung bei Stripe");
            assert.equal((await records.orderById(cancelOrder.id))?.status, "paid");
            assert.equal(await withdrawEvents(), events + 1);

            assert.equal(supportMail()?.subject, `[Shop] Widerruf ${cancelOrder.orderNo}`);
            for (const part of [`Rechnungsnummer: ${cancelOrder.orderNo}`, `Mail für die Bestätigung: ${withdrawForm.email}`, "Angemeldet: nein", KUENDIGT, monthly.title]) {
                assert.equal(String(supportMail()?.html).includes(part), true, part);
            }
            assert.match(String(withdrawReceipt(withdrawForm.email)?.html), new RegExp(`Check Person[\\s\\S]*${cancelOrder.orderNo}[\\s\\S]*${monthly.title}`));
        });

        await check("Widerrufen mit unbekannter Rechnungsnummer: kein Fehler, nicht zugeordnet, Hinweis an support@ und Eingangsbestätigung", async () => {
            shopMails.length = 0;

            const response = await widerrufen({ ...withdrawForm, invoiceNo: "RLN-2026-99999999", email: "widerruf@example.test" });
            assert.equal(response.statusCode, 200, response.body);
            const receipt = response.json() as IWithdrawReceipt;
            assert.deepEqual([receipt.matched, receipt.title, receipt.boughtAt], [false, null, null]);
            assert.match(String(supportMail()?.html), /Keine Bestellung mit dieser Nummer/);
            assert.notEqual(withdrawReceipt("widerruf@example.test"), undefined);
        });

        await check("Widerrufen mit fremder Mail: nicht zugeordnet, kein Produkt in der Antwort, kein Verlauf, support@ erfährt, wem die Nummer gehört", async () => {
            shopMails.length = 0;
            const events = await withdrawEvents();

            const response = await widerrufen({ ...withdrawForm, email: "fremd@example.test" });
            const receipt = response.json() as IWithdrawReceipt;
            assert.deepEqual([response.statusCode, receipt.matched, receipt.title, receipt.boughtAt], [200, false, null, null]);
            assert.equal(await withdrawEvents(), events);
            assert.equal(String(supportMail()?.html).includes(KUENDIGT), true);
            assert.equal(String(withdrawReceipt("fremd@example.test")?.html).includes(monthly.title), false);
            assert.equal(String(withdrawReceipt("fremd@example.test")?.html).includes("Check Person"), false, "kein Name an eine fremde Adresse (W-0110)");
        });

        await check("Widerrufen: falsche Rechnungsnummer 400, angemeldet ohne Mail geht die Bestätigung an die Discord-Mail", async () => {
            const wrong = await widerrufen({ ...withdrawForm, invoiceNo: "RLN-2026-42" });
            assert.deepEqual([wrong.statusCode, wrong.json().error], [400, "Die Rechnungsnummer sieht so aus: RLN-2026-0042. Sie steht in der Bestätigung und auf der Rechnung."]);

            shopMails.length = 0;
            const response = await widerrufen({ ...withdrawForm, email: "" }, kuendigtCookie);
            assert.equal(response.statusCode, 200, response.body);
            const mine = response.json() as IWithdrawReceipt;
            assert.deepEqual([mine.matched, mine.title], [true, monthly.title]);
            assert.equal(Math.abs(Date.parse(mine.boughtAt ?? "") - cancelOrder.createdAt.getTime()) < 1000, true);
            assert.notEqual(withdrawReceipt(`${KUENDIGT}@example.test`), undefined);
        });

        await check("Widerrufen angemeldet: Auswahl nur mit Sitzung, nur eigene Käufe ohne offene und gescheiterte, neueste zuerst", async () => {
            const withdrawOrders = (cookie?: string) => app.inject({ method: "GET", url: "/public/shop/withdraw/orders", headers: cookie ? { cookie } : {} });

            const anonymous = await withdrawOrders();
            assert.deepEqual([anonymous.statusCode, anonymous.json()], [401, { error: "Melde dich zuerst mit Discord an." }]);

            const WAEHLT = "99999999999999999953";
            await records.upsertCustomer({ id: WAEHLT, name: "check widerruf auswahl", email: `${WAEHLT}@example.test` });
            const order = async (daysAgo: number, status: "open" | "pending" | "paid" | "refunded" | "failed") => {
                const created = await records.insertOrder({ userId: WAEHLT, productId: monthly.id, amountCents: 499, termsVersion: "2026-10-12" });
                const at = new Date(Date.now() - daysAgo * 86_400_000);
                await query("UPDATE shop_orders SET created_at = ? WHERE id = ?", [at, created.id]);
                if (status === "pending") await records.setOrderPending(created.id);
                if (status === "paid" || status === "refunded") await records.markOrderPaid(created.id, { invoiceId: null, paymentIntentId: null, amountCents: 499 });
                if (status === "refunded" || status === "failed") await records.setOrderStatus(created.id, status, status === "refunded" ? 499 : 0);

                return { orderNo: created.orderNo, at };
            };
            // In dieser Reihenfolge angelegt, damit die Sortierung nach Datum und nicht nach ID geprüft wird.
            const refunded = await order(3, "refunded");
            const paid = await order(1, "paid");
            const pending = await order(2, "pending");
            await order(0, "open");
            await order(0, "failed");

            const mine = await withdrawOrders(shopSessionCookie(config, { id: WAEHLT, name: "check", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }).split(";")[0]);
            assert.equal(mine.statusCode, 200, mine.body);
            const list = mine.json() as IWithdrawOrder[];
            assert.deepEqual(
                list.map((entry) => entry.orderNo),
                [paid, pending, refunded].map((entry) => entry.orderNo),
                "ohne offene, gescheiterte und fremde, neueste zuerst"
            );
            assert.deepEqual(Object.keys(list[0]).sort(), ["boughtAt", "orderNo", "title"]);
            assert.deepEqual(
                list.map((entry) => entry.title),
                [monthly.title, monthly.title, monthly.title]
            );
            assert.equal(Math.abs(Date.parse(list[0].boughtAt) - paid.at.getTime()) < 1000, true, list[0].boughtAt);

            // Die Person von oben sieht nur ihre eine Bestellung.
            assert.deepEqual(((await withdrawOrders(kuendigtCookie)).json() as IWithdrawOrder[]).map((entry) => entry.orderNo), [cancelOrder.orderNo]);
        });

        await check("Mein Zugang: Kundenportal nur angemeldet, Zustand mit Produkt, Rolle und Rechnungen", async () => {
            const portal = (cookie?: string) =>
                app.inject({ method: "POST", url: "/public/shop/portal", headers: { origin: SITE, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, payload: "{}" });

            assert.equal((await portal()).statusCode, 401);
            const opened = await portal(kuendigtCookie);
            assert.equal(opened.statusCode, 200, opened.body);
            assert.equal(opened.json().url, "https://billing.stripe.test/cus_checkdb_kuendigen");

            const state = (await shopGet("/public/shop/state", kuendigtCookie)).json() as IShopState;
            assert.deepEqual([state.me?.productTitle, state.me?.roleName, state.me?.hasBilling], [monthly.title, "Nexus Plus", true]);
            // Was der Server beim Kauf ablehnen würde, steht schon im Zustand: Die Karte bietet es dann nicht an.
            assert.match(state.me?.blocked[String(monthly.id)] ?? "", /^Dieses Abo hast du schon\./);
        });

        await check("Anmeldung mit ?ziel=zugang führt danach auf /zugang, ein fremdes Ziel auf /preise", async () => {
            const loginTo = async (target: string) => {
                const login = await app.inject({ method: "GET", url: `/public/shop/login?ziel=${encodeURIComponent(target)}` });
                const state = new URL(String(login.headers.location)).searchParams.get("state");
                const callback = await app.inject({
                    method: "GET",
                    url: `/public/shop/callback?code=${USERS.buyer}&state=${state}`,
                    headers: { cookie: String(login.headers["set-cookie"]).split(";")[0] },
                });

                return callback.headers.location;
            };

            assert.equal(await loginTo("zugang"), "/zugang");
            assert.equal(await loginTo("https://boese.example"), "/preise");
        });
    } finally {
        setStripeGateway(null);
        await write("PUT", "/api/shop/settings", settingsBefore);
        await setAccessMode(modeBefore, USERS.admin, new Date());
    }

    // Jeder ausgelagerte Abschnitt fragt von einer eigenen Adresse. Das Limit von
    // 300 Anfragen je Minute und Adresse (app.ts) zählte sonst über alle Abschnitte
    // zusammen, und seit den Modul-Prüfungen (W-0131/W-0133) bekamen die späteren 429.
    let lastOctet = 10;
    const http = () => {
        const remoteAddress = `127.0.0.${lastOctet++}`;
        const body = (payload: unknown) => (payload === undefined ? undefined : JSON.stringify(payload));
        const json = (payload: unknown): Record<string, string> => (payload === undefined ? {} : { "content-type": "application/json" });

        return {
            get: (url: string) => app.inject({ method: "GET", url, headers: { cookie }, remoteAddress }),
            write: (method: "PUT" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
                app.inject({ method, url, headers: { cookie, origin: config.publicUrl, ...json(payload) }, payload: body(payload), remoteAddress }),
            // Ohne Sitzung und ohne Origin, wie der Bot die interne Schnittstelle ruft.
            raw: (method: "GET" | "PUT" | "POST" | "DELETE", url: string, headers: Record<string, string>, payload?: unknown) =>
                app.inject({ method, url, headers: { ...headers, ...json(payload) }, payload: body(payload), remoteAddress }),
        };
    };

    await checkBackupsDb(config, http());
    await checkBetaDb(config, http());
    await checkBallcamDb(config, http());
    await checkModulesDb(config, http());
    await checkTeamChannelsDb(config, http());
    await checkServersDb(config);
    await checkSecurityDb(config);
    await checkMessagesDb(config, http());
    await checkChangelogDb(config, http());
    await checkPartnersDb(config);
    await checkPartnerRoleDb(config);
    await checkPartnerRoutesDb(config, http());
    await checkNewsDb(config, http());
    await checkDatabaseDb();
    await checkDumpsDb(config);
    await checkActivityDb(config, http());
} finally {
    stopStatusPost();
    setShopMailer(null);
    await tidy();
    await query("DELETE FROM status_checks WHERE checked_at >= ?", [checkStart]);
    if (savedStatusChannel) await query("INSERT INTO admin_state (name, value) VALUES ('status_channel', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [savedStatusChannel.value]);
    await app.close();
    await closeDatabase();
}

finish();

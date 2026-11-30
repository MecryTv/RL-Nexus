import assert from "node:assert/strict";
import type { IGroupList } from "../../shared/api.ts";
import type { IBetaView } from "../../shared/beta.ts";
import { betaRoleOf, syncBetaRole } from "../beta/role.ts";
import { removeTester } from "../beta/store.ts";
import { signToken } from "../bot.ts";
import type { IConfig } from "../config.ts";
import { query } from "../db.ts";
import { planDeletion } from "../userdata/deletions.ts";
import { executeDeletion } from "../userdata/erase.ts";
import type { IHttp } from "./backups-db.check.ts";
import { USERS as FAKES, fake } from "./fakes.ts";
import { check, section } from "./harness.ts";

/**
 * Beta Access mit echter Datenbank (Plan 22), aus check-db.ts aufgerufen.
 * Test-Personen sind 99999999999999999971 bis …76 und der Käufer aus fakes.ts (nicht auf dem Server), Test-Codes tragen die
 * Notiz „check:db“. Beides wird vorher und nachher entfernt.
 */
const USERS = ["99999999999999999971", "99999999999999999972", "99999999999999999973", "99999999999999999974", "99999999999999999975", "99999999999999999976", FAKES.buyer];
const INVALID = "Diesen Code gibt es nicht, oder er ist schon aufgebraucht.";

async function tidyBeta(): Promise<void> {
    await query("DELETE FROM beta_members WHERE user_id IN (?)", [USERS]);
    await query("DELETE FROM beta_removals WHERE user_id IN (?)", [USERS]).catch(() => undefined);
    await query("DELETE FROM beta_codes WHERE note LIKE 'check:db%'");
    await query("DELETE FROM userdata_deletions WHERE user_id IN (?)", [USERS]);
    for (const id of USERS) fake.memberRoles.delete(id);
}

export async function checkBetaDb(config: IConfig, http: IHttp): Promise<void> {
    section("Beta Access (Datenbank)");

    const { get, write, raw } = http;
    const redeem = (userId: string, code: unknown, scope: string[] = ["beta"]) =>
        raw("POST", "/internal/beta/redeem", { authorization: `Bearer ${signToken(config.jwtSecret, `dashboard:${userId}`, scope)}`, "x-actor-name": "check%20beta" }, { code });
    const make = async (count: number, maxUses: number): Promise<string[]> => {
        const answer = await write("POST", "/api/beta/codes", { count, maxUses, note: "check:db Beta" });
        assert.equal(answer.statusCode, 200, answer.body);

        return (answer.json() as { codes: { code: string }[] }).codes.map((entry) => entry.code);
    };
    const view = async (): Promise<IBetaView> => (await get("/api/beta")).json() as IBetaView;
    const usesOf = async (code: string): Promise<number> => Number((await query<{ uses: number }[]>("SELECT uses FROM beta_codes WHERE code = ?", [code]))[0]?.uses);

    const role = config.betaRoleId!;
    const calls = (sign: "+" | "-", userId: string): number => fake.discordCalls.filter((call) => call === `rolle${sign} ${userId} ${role}`).length;
    const member = (userId: string) => query("INSERT IGNORE INTO beta_members (user_id, code_id) VALUES (?, NULL)", [userId]);
    const buyerJoined = fake.joined.delete(FAKES.buyer);

    await tidyBeta();

    try {
        await check("Codes erzeugen: zwei Stück, je eine Nutzung, im Protokoll", async () => {
            const codes = await make(2, 1);

            assert.equal(codes.length, 2);
            for (const code of codes) assert.match(code, /^NXB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
            assert.notEqual(codes[0], codes[1]);

            const listed = (await view()).codes.filter((entry) => codes.includes(entry.code));
            assert.deepEqual(listed.map((entry) => [entry.uses, entry.maxUses, entry.revokedAt]), [[0, 1, null], [0, 1, null]]);

            const [row] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'beta.codes' AND created_at > NOW() - INTERVAL 1 MINUTE");
            assert.ok(Number(row.n) >= 1);
        });

        await check("Einlösen: Ein Code mit einer Nutzung gilt für genau eine Person", async () => {
            const [code] = await make(1, 1);

            assert.equal((await redeem(USERS[0], code.toLowerCase().replaceAll("-", " "))).statusCode, 200, "getippt wie man will");
            assert.equal(await usesOf(code), 1);

            const second = await redeem(USERS[1], code);
            assert.deepEqual([second.statusCode, second.json().error], [400, INVALID]);

            const tester = (await view()).testers.find((entry) => entry.userId === USERS[0]);
            assert.equal(tester?.code, code);
        });

        await check("Wer schon Tester ist, verbraucht keinen weiteren Code", async () => {
            const [code] = await make(1, 1);
            const again = await redeem(USERS[0], code);

            assert.equal(again.statusCode, 200);
            assert.equal(again.json().already, true);
            assert.equal(await usesOf(code), 0);
        });

        await check("Gesperrt, unbekannt oder Unsinn: derselbe Satz", async () => {
            const [code] = await make(1, 1);
            const id = (await view()).codes.find((entry) => entry.code === code)!.id;

            assert.equal((await write("POST", `/api/beta/codes/${id}/revoke`)).statusCode, 200);

            for (const attempt of [code, "NXB-2222-2222", "quatsch", 42]) {
                const answer = await redeem(USERS[1], attempt);
                assert.deepEqual([answer.statusCode, answer.json().error], [400, INVALID], String(attempt));
            }
        });

        await check("Ein Code mit zwei Nutzungen, drei greifen gleichzeitig zu: genau zwei kommen rein", async () => {
            const [code] = await make(1, 2);
            const answers = await Promise.all([redeem(USERS[1], code), redeem(USERS[2], code), redeem(USERS[3], code)]);

            assert.equal(answers.filter((answer) => answer.statusCode === 200).length, 2, answers.map((answer) => answer.body).join(" | "));
            assert.equal(await usesOf(code), 2);
        });

        await check("Entziehen: Die Person ist kein Tester mehr, im Protokoll", async () => {
            assert.equal((await write("DELETE", `/api/beta/members/${USERS[0]}`)).statusCode, 200);
            assert.equal((await view()).testers.some((entry) => entry.userId === USERS[0]), false);

            const [row] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'beta.remove' AND target = ?", [USERS[0]]);
            assert.ok(Number(row.n) >= 1);
        });

        await check("Entzogen: derselbe Code bringt die Person nicht zurück, ein neuer schon", async () => {
            const [shared] = await make(1, 5);

            assert.equal((await redeem(USERS[0], shared)).statusCode, 200, "neuer Code nach dem Entziehen");
            assert.equal((await write("DELETE", `/api/beta/members/${USERS[0]}`)).statusCode, 200);

            const again = await redeem(USERS[0], shared);
            assert.deepEqual([again.statusCode, again.json().error], [400, INVALID], "derselbe Code nach dem Entziehen");
            assert.equal(await usesOf(shared), 1, "keine Nutzung verbraucht");
        });

        await check("Dieselbe Person mit zwei Codes gleichzeitig: einmal Tester, nur eine Nutzung verbraucht", async () => {
            await query("DELETE FROM beta_members WHERE user_id = ?", [USERS[3]]);
            const [first, second] = await make(2, 3);
            const answers = await Promise.all([redeem(USERS[3], first), redeem(USERS[3], second)]);

            assert.deepEqual(answers.map((answer) => answer.statusCode), [200, 200], answers.map((answer) => answer.body).join(" | "));
            assert.equal((await usesOf(first)) + (await usesOf(second)), 1, "zusammen eine Nutzung");
            assert.equal((await view()).testers.filter((entry) => entry.userId === USERS[3]).length, 1);
        });

        await check("Einlösen nur für den Bot: ohne Token oder mit falschem Scope 401", async () => {
            assert.equal((await raw("POST", "/internal/beta/redeem", {}, { code: "NXB-2222-2222" })).statusCode, 401);
            assert.equal((await redeem(USERS[1], "NXB-2222-2222", ["backups"])).statusCode, 401);
        });

        await check("Die Seite kennt den Modus und die Zahl der Tester", async () => {
            const current = await view();

            assert.ok(["free", "paid", "beta"].includes(current.mode));
            assert.ok(current.testers.length >= 2);
        });

        // W-0161: Rolle @Beta Tester. Datenbank echt, Discord nachgestellt.
        await check("Rolle: Einlösen vergibt sie, die Person steht unter Gruppen", async () => {
            const [code] = await make(1, 1);

            assert.equal((await redeem(USERS[4], code)).statusCode, 200);
            // Die Route wartet nicht auf Discord.
            for (let turn = 0; turn < 50 && betaRoleOf(USERS[4]).state !== "given"; turn++) await new Promise((resolve) => setTimeout(resolve, 20));

            assert.equal(calls("+", USERS[4]), 1);

            const entry = ((await get("/api/groups")).json() as IGroupList).betaTesters.find((tester) => tester.user.id === USERS[4]);
            assert.deepEqual([entry?.code, entry?.role.state], [code, "given"]);
        });

        await check("Rolle: Entziehen nimmt sie", async () => {
            const answer = await write("DELETE", `/api/beta/members/${USERS[4]}`);

            assert.deepEqual(answer.json(), { ok: true, roleNote: null });
            assert.equal(calls("-", USERS[4]), 1);
            assert.equal(betaRoleOf(USERS[4]).state, "none");
        });

        // Nur diese Person, nicht betaRoleRound: Die ginge über alle echten Tester der Datenbank und schriebe ihnen Protokollzeilen.
        await check("Rolle: nicht auf dem Server wartet, der nächste Abgleich vergibt sie nach dem Beitritt und nach dem Wiederkommen", async () => {
            await member(FAKES.buyer);
            assert.equal((await syncBetaRole(config, FAKES.buyer, { mayRemove: false })).state, "pending");

            fake.joined.add(FAKES.buyer);
            assert.equal((await syncBetaRole(config, FAKES.buyer, { mayRemove: false })).state, "given");
            assert.equal(calls("+", FAKES.buyer), 1);

            // Wer geht, verliert bei Discord alle Rollen.
            fake.memberRoles.delete(FAKES.buyer);
            await syncBetaRole(config, FAKES.buyer, { mayRemove: false });
            assert.equal(calls("+", FAKES.buyer), 2);
        });

        await check("Rolle: von Hand vergeben und ohne Code bleibt sie", async () => {
            fake.memberRoles.set(USERS[5], new Set([role]));

            assert.equal((await syncBetaRole(config, USERS[5], { mayRemove: false })).state, "none");
            assert.equal(calls("-", USERS[5]), 0);
        });

        await check("Rolle: Der Bot darf sie nicht vergeben, der Grund steht dabei", async () => {
            await member(USERS[5]);
            fake.memberRoles.delete(USERS[5]);
            fake.roleFails.add(role);

            try {
                const state = await syncBetaRole(config, USERS[5], { mayRemove: false });

                assert.equal(state.state, "missing");
                assert.match(state.note ?? "", /50013/);
            } finally {
                fake.roleFails.delete(role);
            }

            assert.equal((await syncBetaRole(config, USERS[5], { mayRemove: false })).state, "given");
        });

        await check("Rolle: Scheitert das Wegnehmen, holt es die nächste Runde nach", async () => {
            await removeTester(USERS[5]);
            fake.discordDown = true;

            try {
                assert.equal((await syncBetaRole(config, USERS[5], { mayRemove: true })).state, "removing");
            } finally {
                fake.discordDown = false;
            }

            const groups = (await get("/api/groups")).json() as IGroupList;
            assert.deepEqual([groups.betaStuck.some((open) => open.user.id === USERS[5]), groups.betaTesters.some((tester) => tester.user.id === USERS[5])], [true, false]);

            const [row] = await query<{ n: number }[]>("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'beta.role.stuck' AND target = ?", [USERS[5]]);
            assert.ok(Number(row.n) >= 1, "im Protokoll");

            assert.equal((await syncBetaRole(config, USERS[5], { mayRemove: false })).state, "none");
            assert.equal(calls("-", USERS[5]), 1);
        });

        await check("Rolle: Bricht Discord mitten in der Antwort ab, gilt Wegnehmen als offen und Vergebenes bleibt vergeben", async () => {
            await member(USERS[5]);
            assert.equal((await syncBetaRole(config, USERS[5], { mayRemove: false })).state, "given");

            fake.discordDown = true;

            try {
                assert.equal((await syncBetaRole(config, USERS[5], { mayRemove: false })).state, "given", "nur nicht erreichbar");
            } finally {
                fake.discordDown = false;
            }

            await removeTester(USERS[5]);

            const real = globalThis.fetch;
            globalThis.fetch = (async () => ({ ok: true, status: 200, json: () => Promise.reject(new Error("abgebrochen")) })) as unknown as typeof fetch;

            try {
                assert.deepEqual([(await syncBetaRole(config, USERS[5], { mayRemove: true })).state, betaRoleOf(USERS[5]).note], ["removing", "abgebrochen"]);
            } finally {
                globalThis.fetch = real;
            }

            assert.equal((await syncBetaRole(config, USERS[5], { mayRemove: false })).state, "none");
            assert.equal(fake.memberRoles.get(USERS[5])?.has(role) ?? false, false);
        });

        await check("Rolle: Läuft beim Entziehen gerade ein Abgleich, bleibt sie trotzdem weg", async () => {
            await member(USERS[5]);

            const running = syncBetaRole(config, USERS[5], { mayRemove: false });
            await removeTester(USERS[5]);
            await Promise.all([running, syncBetaRole(config, USERS[5], { mayRemove: true })]);

            assert.equal(fake.memberRoles.get(USERS[5])?.has(role) ?? false, false);
            assert.equal(betaRoleOf(USERS[5]).state, "none");
        });

        await check("Rolle: Beim Löschen der Nutzerdaten geht sie mit dem Beta-Zugang", async () => {
            await member(USERS[5]);
            await syncBetaRole(config, USERS[5], { mayRemove: false });

            const before = calls("-", USERS[5]);
            const planned = await planDeletion({ userId: USERS[5], userName: "check Beta", dueAt: new Date(Date.now() + 86_400_000), reason: "check:db", by: { id: FAKES.admin, name: "nutzer1" } });

            assert.ok((await executeDeletion(config, planned.id))?.deleted.beta);
            assert.equal(calls("-", USERS[5]), before + 1);
        });
    } finally {
        await tidyBeta();
        fake.joined.delete(FAKES.buyer);
        if (buyerJoined) fake.joined.add(FAKES.buyer);
    }
}

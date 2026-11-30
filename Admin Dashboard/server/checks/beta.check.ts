import assert from "node:assert/strict";
import { BETA_CODE_ALPHABET, newCode, normalizeCode } from "../../shared/beta.ts";
import { buildApp } from "../app.ts";
import { parseCodesInput } from "../beta/store.ts";
import { signToken } from "../bot.ts";
import { matchMemberRole } from "../member-role.ts";
import { USERS, fake } from "./fakes.ts";
import { check, config, section } from "./harness.ts";

/** Beta Access ohne Datenbank: Codes lesen, erzeugen, Eingaben prüfen (Plan 22). */
export async function checkBeta(): Promise<void> {
    section("Beta Access");

    await check("Ein Code wird gelesen wie getippt: Groß, klein, Leerzeichen und Striche egal", () => {
        assert.equal(normalizeCode(" nxb 7kq4-m2xd "), "NXB-7KQ4-M2XD");
        assert.equal(normalizeCode("NXB7KQ4M2XD"), "NXB-7KQ4-M2XD");
        assert.equal(normalizeCode("NXB-7KQ4-M2XD"), "NXB-7KQ4-M2XD");
    });

    await check("Was kein Code sein kann, ist null", () => {
        for (const raw of ["", "hallo", "NXB-7KQ4", "NXB-7KQ4-M2X0", "ABC-7KQ4-M2XD", "NXB-7KQ4-M2XDD", null, 42]) assert.equal(normalizeCode(raw), null, String(raw));
    });

    await check("Neue Codes haben die Form NXB-XXXX-XXXX ohne verwechselbare Zeichen", () => {
        for (let index = 0; index < 50; index++) {
            const code = newCode();

            assert.match(code, /^NXB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
            assert.ok([...code.replaceAll("-", "").slice(3)].every((letter) => BETA_CODE_ALPHABET.includes(letter)), code);
            assert.equal(normalizeCode(code), code);
        }
    });

    await check("Codes erzeugen: Anzahl, Nutzungen und Notiz werden geprüft", () => {
        assert.deepEqual(parseCodesInput({ count: 3, maxUses: 1, note: "  Team Vyrox  " }), { count: 3, maxUses: 1, note: "Team Vyrox" });
        assert.deepEqual(parseCodesInput({ count: 1, maxUses: 5, note: "" }), { count: 1, maxUses: 5, note: null });
        assert.throws(() => parseCodesInput({ count: 0, maxUses: 1 }), /Anzahl/);
        assert.throws(() => parseCodesInput({ count: 51, maxUses: 1 }), /Anzahl/);
        assert.throws(() => parseCodesInput({ count: 1, maxUses: 0 }), /Nutzungen/);
        assert.throws(() => parseCodesInput({ count: 1, maxUses: 1.5 }), /Nutzungen/);
        assert.throws(() => parseCodesInput({ count: 1, maxUses: 1, note: "x".repeat(191) }), /Notiz/);
    });

    await check("Rolle abgleichen: geben, warten, Grund nennen, nur nach einer Aktion nehmen (W-0161)", async () => {
        const roleId = config.betaRoleId!;
        const changes: boolean[] = [];
        const match = (userId: string, want: boolean, mayRemove = false, role: string | null = roleId) =>
            matchMemberRole(config, { userId, roleId: role, want, mayRemove, reason: "Check", unset: "Keine Rolle.", onChange: async (given) => void changes.push(given) });
        const person = "99999999999999999981";
        const buyerJoined = fake.joined.delete(USERS.buyer);

        try {
            assert.deepEqual(await match(person, true), { state: "given", note: null });
            assert.deepEqual(await match(person, true), { state: "given", note: null });
            assert.deepEqual(changes, [true], "nur einmal vergeben");
            assert.deepEqual(await match(person, false), { state: null, note: null }, "von Hand vergeben bleibt");
            assert.deepEqual(changes, [true]);

            fake.discordDown = true;
            assert.equal((await match(person, false, true)).state, "removing");
            fake.discordDown = false;
            assert.deepEqual(await match(person, false, true), { state: null, note: null });
            assert.deepEqual(changes, [true, false]);

            fake.roleFails.add(roleId);
            const failed = await match(person, true);
            assert.equal(failed.state, "missing");
            assert.match(failed.note ?? "", /50013/);

            assert.equal((await match(USERS.buyer, true)).state, "pending", "nicht auf dem Server");
            assert.deepEqual(await match(person, true, false, null), { state: "missing", note: "Keine Rolle." });
        } finally {
            fake.discordDown = false;
            fake.roleFails.delete(roleId);
            fake.memberRoles.delete(person);
            if (buyerJoined) fake.joined.add(USERS.buyer);
        }
    });

    // Alle Anfragen kommen vom Bot, also von einer Adresse: Ein Topf hieße, einer braucht das Limit für alle auf.
    await check("Einlösen: Das Limit zählt je Person, nicht für alle zusammen", async () => {
        const app = await buildApp(config);
        const redeem = (userId: string) =>
            app.inject({
                method: "POST",
                url: "/internal/beta/redeem",
                headers: { authorization: `Bearer ${signToken(config.jwtSecret, `dashboard:${userId}`, ["beta"])}`, "content-type": "application/json" },
                payload: { code: "NXB-2222-2222" },
            });

        try {
            let last = 0;

            for (let attempt = 0; attempt < 11; attempt++) last = (await redeem("99999999999999999981")).statusCode;

            assert.equal(last, 429, "die elfte Anfrage derselben Person");
            assert.notEqual((await redeem("99999999999999999982")).statusCode, 429, "eine andere Person kommt durch");
        } finally {
            await app.close();
        }
    });
}

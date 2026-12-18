import assert from "node:assert/strict";
import type { IConfig } from "../config.ts";
import { query } from "../db.ts";
import type { IHttp } from "./backups-db.check.ts";
import { fake } from "./fakes.ts";
import { check, section } from "./harness.ts";

/** Team-Kanäle (J-0049) mit echter Datenbank, aus check-db.ts aufgerufen: jeder POST steht im Protokoll, auch der abgelehnte. */
export async function checkTeamChannelsDb(_config: IConfig, http: IHttp): Promise<void> {
    section("Team-Kanäle (Datenbank)");

    const guild = "300000000000000001";
    const input = { teamId: 7, categoryId: null, textIds: [], voiceIds: [], tryoutChannelId: "400000000000000002" };
    const rows = async (): Promise<{ target: string | null; detail: string | null }[]> =>
        query("SELECT target, detail FROM admin_audit WHERE action = 'team.channels' AND target = ? ORDER BY id DESC", [guild]);

    await query("DELETE FROM admin_audit WHERE action = 'team.channels' AND target = ?", [guild]);

    try {
        await check("Speichern schreibt ins Protokoll (action team.channels, Ziel = Server), ein abgelehnter Versuch auch", async () => {
            const saved = await http.write("POST", `/api/team-channels/${guild}`, input);
            assert.equal(saved.statusCode, 200, saved.body);

            const first = await rows();
            assert.equal(first.length, 1);
            assert.match(first[0].detail ?? "", /Team 7: .*Tryout 400000000000000002/);

            fake.teamChannelReply = { status: 409, body: { error: "Der Tryout-Kanal gehört schon zu Apex B." } };
            assert.equal((await http.write("POST", `/api/team-channels/${guild}`, input)).statusCode, 409);

            const second = await rows();
            assert.equal(second.length, 2);
            assert.match(second[0].detail ?? "", /abgelehnt: Der Tryout-Kanal gehört schon zu Apex B\./);

            // Eine ungültige Eingabe erreicht weder den Bot noch das Protokoll.
            fake.teamChannelReply = null;
            assert.equal((await http.write("POST", `/api/team-channels/${guild}`, { ...input, teamId: "x" })).statusCode, 400);
            assert.equal((await rows()).length, 2);
        });
    } finally {
        fake.teamChannelReply = null;
        await query("DELETE FROM admin_audit WHERE action = 'team.channels' AND target = ?", [guild]);
    }
}

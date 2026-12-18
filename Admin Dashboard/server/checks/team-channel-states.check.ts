import assert from "node:assert/strict";
import type { ITeamChannelChoice, ITeamChannelTeam } from "../../shared/teamChannels.ts";
import { countsOf, draftOf, entriesOf, isDirty, matches, missingCount, orderOf, rowsOf, stateOf, tryoutChoices } from "../../src/teamchannels/states.ts";
import { check, section } from "./harness.ts";

const channel = (id: string, type: ITeamChannelChoice["type"], botMissing: string[] = [], announcement = false): ITeamChannelChoice => ({ id, name: `k${id}`, type, announcement, categoryId: null, botMissing });
const team = (id: number, name: string, over: Partial<ITeamChannelTeam> = {}): ITeamChannelTeam => ({
    id,
    name,
    members: 5,
    kind: "channels",
    categoryId: null,
    textIds: [],
    voiceIds: [],
    tryoutChannelId: null,
    ...over,
});

/** Zustände, Zähler, Filter und Reihenfolge der Developer-Seite „Team-Kanäle“ (J-0049, Entwurf B). */
export function checkTeamChannelStates(): void {
    section("Team-Kanäle: Zustände, Filter, Reihenfolge");

    const channels = [channel("1", "category"), channel("2", "category", ["Kanäle verwalten"]), channel("3", "text"), channel("4", "voice"), channel("5", "text", ["Nachrichten senden"])];
    const teams = [
        team(1, "Alpha", { categoryId: "1", textIds: ["3"], voiceIds: ["4"], tryoutChannelId: "5" }),
        team(2, "Bravo", { categoryId: "1", textIds: ["99"] }),
        team(3, "Academy", { categoryId: "2", textIds: ["3"] }),
        team(4, "Ravens"),
        team(5, "Charlie", { categoryId: "1" }),
    ];

    check("Zustand: fehlender Kanal vor fehlenden Rechten, nichts zugeordnet ist none", () => {
        const states = teams.map((entry) => stateOf(draftOf(entry), channels));

        // Alpha: Tryout-Kanal ohne Rechte → rights
        assert.deepEqual(states, ["rights", "missing", "rights", "none", "ok"]);
        assert.equal(stateOf({ categoryId: "2", textIds: ["99"], voiceIds: [], tryoutChannelId: "" }, channels), "missing");
    });

    check("Zeilen: Rechte zählen nur bei Kategorie und Tryout, nicht bei Text-Kanälen", () => {
        assert.deepEqual(rowsOf({ categoryId: "", textIds: ["5"], voiceIds: ["4"], tryoutChannelId: "" }, channels), { category: "none", text: "ok", voice: "ok", tryout: "none" });
        assert.deepEqual(rowsOf({ categoryId: "2", textIds: ["99"], voiceIds: [], tryoutChannelId: "5" }, channels), { category: "rights", text: "missing", voice: "none", tryout: "rights" });
    });

    check("fehlende Kanäle werden gezählt, auch Kategorie und Tryout", () => {
        assert.equal(missingCount({ categoryId: "98", textIds: ["99", "3"], voiceIds: ["97"], tryoutChannelId: "96" }, channels), 4);
    });

    check("Ungespeichert: gleiche Auswahl ist nicht offen, jede Änderung schon", () => {
        const alpha = teams[0];

        assert.equal(isDirty(draftOf(alpha), alpha), false);
        assert.equal(isDirty({ ...draftOf(alpha), voiceIds: [] }, alpha), true);
        assert.equal(isDirty({ ...draftOf(alpha), tryoutChannelId: "" }, alpha), true);
        assert.equal(isDirty({ ...draftOf(alpha), textIds: ["3", "5"] }, alpha), true);
    });

    check("Zähler und Filter: Chips und Liste sagen dasselbe, Suche ignoriert Groß-/Kleinschreibung", () => {
        const entries = entriesOf(teams, { 5: { categoryId: "1", textIds: ["3"], voiceIds: [], tryoutChannelId: "" } }, channels);

        assert.deepEqual(countsOf(entries), { all: 5, missing: 1, rights: 2, ok: 1, open: 1 });
        assert.deepEqual(entries.filter((entry) => matches(entry, "open", "")).map((entry) => entry.team.name), ["Charlie"]);
        assert.deepEqual(entries.filter((entry) => matches(entry, "missing", "")).map((entry) => entry.team.name), ["Bravo"]);
        assert.deepEqual(entries.filter((entry) => matches(entry, "all", "  ALP ")).map((entry) => entry.team.name), ["Alpha"]);
        assert.equal(entries.filter((entry) => matches(entry, "all", "")).length, 5);
    });

    check("Tryout-Auswahl: nur GuildText, Ankündigungs-, Sprach- und Kategorie-Kanäle fehlen", () => {
        const all = [...channels, channel("6", "text", [], true)];

        assert.deepEqual(tryoutChoices(all).map((entry) => entry.id), ["3", "5"]);
        // Die normalen Text-Listen (Chips) behalten den Ankündigungskanal.
        assert.ok(all.some((entry) => entry.type === "text" && entry.announcement));
    });

    check("Reihenfolge: Teams mit Problem oder Änderung zuerst, sonst wie vom Bot", () => {
        const entries = entriesOf(teams, { 5: { categoryId: "1", textIds: ["3"], voiceIds: [], tryoutChannelId: "" } }, channels);

        // Alpha, Bravo, Academy, Charlie (offen) haben etwas; Ravens (nichts zugeordnet) kommt zuletzt.
        assert.deepEqual(orderOf(entries), [1, 2, 3, 5, 4]);
    });
}

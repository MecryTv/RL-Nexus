import assert from "node:assert/strict";
import { find, ShiftTap, type ISearchEntry, type SearchKind } from "../../shared/search.ts";
import { check, section } from "./harness.ts";

const entry = (kind: SearchKind, name: string, sub = "", words = ""): ISearchEntry => ({ kind, name, sub, words, to: "/" });

const ENTRIES: readonly ISearchEntry[] = [
    entry("Seite", "Übersicht"),
    entry("Seite", "Befehle"),
    entry("Aktion", "Neuer Befehl"),
    entry("Befehl", "!rank", "{user}: {rl.rank}", "rang elo"),
    entry("Befehl", "!record", "Siege und Niederlagen im Stream"),
    entry("Platzhalter", "{rl.rank}", "Rang der letzten Playlist"),
    entry("Einstellung", "Epic-Konto verbinden oder wechseln", "Einstellungen"),
    entry("Hilfe", "Wie zählt die Session?"),
];

const names = (text: string): string[] => find(ENTRIES, text).flatMap((group) => group.entries.map((one) => one.name));

export async function checkSearch(): Promise<void> {
    section("Suche");

    await check("Ohne Text nur Seiten und Aktionen", () => {
        assert.deepEqual(
            find(ENTRIES, "  ").map((group) => group.kind),
            ["Seite", "Aktion"],
        );
        assert.deepEqual(names(""), ["Übersicht", "Befehle", "Neuer Befehl"]);
    });

    await check("Alle Wörter müssen vorkommen, die Reihenfolge ist egal", () => {
        assert.deepEqual(names("wechseln epic"), ["Epic-Konto verbinden oder wechseln"]);
        assert.deepEqual(names("epic niederlagen"), []);
    });

    await check("Umlaute, Groß und Klein und Satzzeichen sind egal", () => {
        assert.deepEqual(names("UEBERSICHT"), ["Übersicht"]);
        assert.deepEqual(names("zahlt"), ["Wie zählt die Session?"]);
        assert.ok(names("rl.rank").includes("{rl.rank}"));
        assert.ok(names("!rank").includes("!rank"));
    });

    await check("Gefunden wird auch in Beschreibung und weiteren Namen", () => {
        assert.deepEqual(names("elo"), ["!rank"]);
        assert.deepEqual(names("siege"), ["!record"]);
    });

    await check("Namensanfang vor Namensmitte vor Beschreibung, Arten nach bestem Treffer", () => {
        const list = [entry("Befehl", "!anders", "über rank"), entry("Befehl", "!highrank"), entry("Befehl", "!rank"), entry("Timer", "Rank-Hinweis")];

        assert.deepEqual(
            find(list, "rank").map((group) => [group.kind, ...group.entries.map((one) => one.name)]),
            [
                ["Befehl", "!rank", "!highrank", "!anders"],
                ["Timer", "Rank-Hinweis"],
            ],
        );
        assert.equal(find([entry("Befehl", "!x", "stream"), entry("Stream", "Stream von heute")], "stream")[0].kind, "Stream");
    });

    await check("Je Art höchstens sechs", () => {
        const many = Array.from({ length: 9 }, (_, index) => entry("Befehl", `!test${index}`));

        assert.equal(find(many, "test")[0].entries.length, 6);
    });

    await check("Nur Satzzeichen findet nichts und stürzt nicht ab", () => assert.deepEqual(names("()[*"), []));

    section("Rechte Umschalttaste");

    await check("Kurz allein getippt öffnet", () => {
        const tap = new ShiftTap();

        tap.down("ShiftRight", 1000, false);
        assert.equal(tap.up("ShiftRight", 1400), true);
    });

    await check("Gehalten, mit anderer Taste, im Feld, mit Strg oder nach einem Klick nicht", () => {
        const tap = new ShiftTap();

        tap.down("ShiftRight", 0, false);
        assert.equal(tap.up("ShiftRight", 501), false, "gehalten");

        tap.down("ShiftRight", 0, false);
        tap.down("KeyA", 50, false);
        assert.equal(tap.up("ShiftRight", 100), false, "andere Taste");

        tap.down("ShiftRight", 0, true);
        assert.equal(tap.up("ShiftRight", 100), false, "Feld oder Strg");

        tap.down("ShiftRight", 0, false);
        tap.cancel();
        assert.equal(tap.up("ShiftRight", 100), false, "Klick");

        tap.down("ShiftLeft", 0, false);
        assert.equal(tap.up("ShiftLeft", 100), false, "linke Taste");
    });
}

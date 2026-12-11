import assert from "node:assert/strict";
import type { ISkill } from "../../shared/ranks.ts";
import { compare } from "../tracker/compare.ts";
import { check, section } from "./harness.ts";

const base: ISkill = { playlist: "2v2", value: 60, tier: 17, division: 1, matches: 80, placement: 10, streak: 2 };
const after = (change: Partial<ISkill>): ISkill => ({ ...base, ...change });

export async function checkCompare(): Promise<void> {
    section("Spiele erkennen");

    await check("Kein neues Spiel: kein Eintrag, kein Aufstieg, auch wenn sich der Rang ändert", () => {
        assert.deepEqual(compare(base, after({})), { match: null, change: null, reset: false });
        assert.deepEqual(compare(base, after({ value: 61, tier: 18 })), { match: null, change: null, reset: false });
    });

    await check("Weniger Spiele als vorher: neue Saison, kein Spiel", () => {
        assert.deepEqual(compare(base, after({ matches: 75, tier: 18 })), { match: null, change: null, reset: true });
    });

    await check("Ein Spiel: Wert steigt gewonnen, fällt verloren, gleich unbekannt", () => {
        const win = compare(base, after({ matches: 81, value: 60.4, streak: 3 })).match;

        assert.deepEqual(win, { playlist: "2v2", count: 1, outcome: "win", mmrBefore: 1300, mmrAfter: 1308, tierBefore: 17, tierAfter: 17, divisionAfter: 1 });
        assert.equal(compare(base, after({ matches: 81, value: 59.6, streak: -1 })).match?.outcome, "loss");
        assert.equal(compare(base, after({ matches: 81, value: 60 })).match?.outcome, null);
    });

    await check("Ein Spiel zählt nach dem Wert, nicht nach der Serie", () => {
        assert.equal(compare(base, after({ matches: 81, value: 60.4, streak: -4 })).match?.outcome, "win");
    });

    await check("Mehrere Spiele: nur wenn die Serie alle abdeckt, steht das Ergebnis fest", () => {
        const all = compare(base, after({ matches: 83, value: 61, streak: 5 })).match;
        const none = compare(base, after({ matches: 83, value: 59, streak: -3 })).match;
        const mixed = compare(base, after({ matches: 83, value: 60.5, streak: 1 })).match;

        assert.deepEqual([all?.outcome, all?.count], ["win", 3]);
        assert.deepEqual([none?.outcome, none?.count], ["loss", 3]);
        assert.deepEqual([mixed?.outcome, mixed?.count, mixed?.mmrBefore, mixed?.mmrAfter], [null, 3, 1300, 1310]);
        assert.equal(compare(base, after({ matches: 82, value: 59, streak: -1 })).match?.outcome, null);
    });

    await check("Aufstieg und Abstieg", () => {
        assert.equal(compare(base, after({ matches: 81, value: 61, tier: 18, division: 0 })).change, "up");
        assert.equal(compare(base, after({ matches: 81, value: 59, tier: 16, division: 3 })).change, "down");
        assert.equal(compare(base, after({ matches: 83, value: 60.5, streak: 1, tier: 18 })).change, "up", "auch bei unbekanntem Ergebnis");
    });

    await check("Nur die Division: kein Aufstieg", () => {
        assert.equal(compare(base, after({ matches: 81, value: 60.5, division: 2 })).change, null);
    });

    await check("Nach der Platzierung, ohne Rang oder während der Platzierung: nie Aufstieg", () => {
        assert.equal(compare({ ...base, tier: 0, division: 0 }, after({ matches: 81, value: 61 })).change, null);
        assert.equal(compare(base, after({ matches: 81, value: 61, tier: 0 })).change, null);
        assert.equal(compare({ ...base, placement: 9 }, after({ matches: 81, value: 61, tier: 18, placement: 10 })).change, null);
    });
}

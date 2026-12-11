import assert from "node:assert/strict";
import { PLAYLISTS, divisionLabel, family, rankText, tierName, toMmr, type ISkill } from "../../shared/ranks.ts";
import { check, section } from "./harness.ts";

const skill = (change: Partial<ISkill> = {}): ISkill => ({ playlist: "2v2", value: 60, tier: 17, division: 3, matches: 80, placement: 10, streak: 2, ...change });

export async function checkRanks(): Promise<void> {
    section("Ränge");

    await check("MMR wie im Discord Bot: Wert mal 20 plus 100, kaufmännisch gerundet", () => {
        assert.equal(toMmr(62.4867), 1350);
        assert.equal(toMmr(53.9804), 1180);
        assert.equal(toMmr(33.9633), 779);
    });

    await check("Nur 1v1, 2v2 und 3v3", () => {
        assert.deepEqual(
            PLAYLISTS.map((playlist) => [playlist.id, playlist.key]),
            [
                [10, "1v1"],
                [11, "2v2"],
                [13, "3v3"],
            ]
        );
    });

    await check("Namen der Ränge von 0 bis 22", () => {
        assert.equal(tierName(0), "Unranked");
        assert.equal(tierName(1), "Bronze I");
        assert.equal(tierName(15), "Diamant III");
        assert.equal(tierName(17), "Champion II");
        assert.equal(tierName(19), "Grand Champion I");
        assert.equal(tierName(22), "Supersonic Legend");
        assert.equal(tierName(99), "Unranked");
    });

    await check("Division mit Div davor, ohne Division bei Unranked und Supersonic Legend", () => {
        assert.equal(divisionLabel(17, 3), "Div IV");
        assert.equal(divisionLabel(0, 1), "");
        assert.equal(divisionLabel(22, 0), "");
        assert.equal(divisionLabel(17, 9), "");
    });

    await check("Familie für die Farbe", () => {
        assert.deepEqual([0, 1, 4, 7, 10, 13, 16, 19, 22].map(family), ["unranked", "bronze", "silver", "gold", "platinum", "diamond", "champion", "grand", "ssl"]);
    });

    await check("Rang als Text, in der Platzierung mit Zahl der Spiele", () => {
        assert.equal(rankText(skill()), "Champion II Div IV");
        assert.equal(rankText(skill({ placement: 3 })), "Unranked (Platzierung 3/10)");
        assert.equal(rankText(skill({ tier: 0 })), "Unranked");
        assert.equal(rankText(skill({ tier: 22, division: 0 })), "Supersonic Legend");
    });
}

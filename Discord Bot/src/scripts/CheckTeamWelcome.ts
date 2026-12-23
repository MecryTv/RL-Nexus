/**
 * Prüft die Willkommenskarte (J-0072): die Rang-Tabelle (lückenlos, steigend, 1 und 3000 gültig), die fünf Zustände
 * der Karte aus design/J-0072 und den Alt-Text. Ohne Discord, Datenbank und Netz.
 *
 *   npm run check:teamwelcome
 *
 * Mit WELCOME_PREVIEW=<Ordner> landen die Karten als Dateien dort, zum Ansehen.
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { mkdirSync, writeFileSync } from "fs";
import path from "path";
import { RANK_FLOORS, RANK_MODES, RankFromMMR, SUPERSONIC_TIER, MMR_MAX, MMR_MIN } from "../constants/RankTable";
import { PeakAverage, PeakValue, RenderTeamWelcomeCard, TeamWelcomeAlt, TeamWelcomeText, ITeamWelcomeData } from "../builder/TeamWelcomeCard";

let failures = 0;

function Check(label: string, ok: boolean, detail = ""): void {
    if (!ok) failures++;
    console.log(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail ? ` - ${detail}` : ""}`);
}

/* ---------- Tabelle ---------- */
for (const mode of RANK_MODES) {
    const floors = RANK_FLOORS[mode];

    Check(`${mode}: 23 Stufen (Tier 0-22)`, floors.length === SUPERSONIC_TIER + 1, String(floors.length));
    Check(`${mode}: Bronze I beginnt bei 0`, floors[1] === 0);

    let rising = true;

    for (let tier = 2; tier <= SUPERSONIC_TIER; tier++) if (!(floors[tier]! > floors[tier - 1]!)) rising = false;

    Check(`${mode}: Grenzen steigen streng an`, rising);

    // Lückenlos: jede ganze MMR von 1 bis 3000 hat genau einen Rang, und der Rang wächst nie rückwärts.
    let gapless = true;
    let monotone = true;
    let last = -1;
    const seen = new Set<number>();

    for (let mmr = MMR_MIN; mmr <= MMR_MAX; mmr++) {
        const rank = RankFromMMR(mode, mmr);

        if (!Number.isInteger(rank.tier) || rank.tier < 1 || rank.tier > SUPERSONIC_TIER || !rank.name) gapless = false;
        if (rank.division < 0 || rank.division > 4 || (rank.tier === SUPERSONIC_TIER) !== (rank.division === 0)) gapless = false;
        if (rank.tier < last) monotone = false;

        last = rank.tier;
        seen.add(rank.tier);
    }

    Check(`${mode}: 1 bis 3000 lückenlos gültig`, gapless);
    Check(`${mode}: Rang fällt nie bei steigender MMR`, monotone);
    Check(`${mode}: alle 22 Stufen kommen vor`, seen.size === SUPERSONIC_TIER);
    Check(`${mode}: 1 = Bronze I, 3000 = Supersonic Legend`, RankFromMMR(mode, 1).tier === 1 && RankFromMMR(mode, MMR_MAX).tier === SUPERSONIC_TIER);

    for (let tier = 1; tier <= SUPERSONIC_TIER; tier++) {
        const at = RankFromMMR(mode, floors[tier]! || 1);
        const below = tier > 2 ? RankFromMMR(mode, floors[tier]! - 1) : null;

        if (at.tier !== tier || (below && below.tier !== tier - 1)) Check(`${mode}: Grenze von Stufe ${tier}`, false, JSON.stringify({ at, below }));
    }
}

Check("0, negativ und NaN sind Unranked", RankFromMMR("3v3", 0).tier === 0 && RankFromMMR("3v3", -5).tier === 0 && RankFromMMR("3v3", Number.NaN).tier === 0);
Check("Divisionen: Anfang und Ende einer Stufe", RankFromMMR("3v3", 1195).division === 1 && RankFromMMR("3v3", 1314).division === 4);

/* ---------- Karte ---------- */
const NAMES = { team: "RLN Phoenix", player: "Kaito", guild: "RL Nexus" };
const STATES: Record<string, Record<"1v1" | "2v2" | "3v3", PeakValue>> = {
    wtsi: { "1v1": 1210, "2v2": 1450, "3v3": 1612 },
    wtsi0: { "1v1": "nicht eingetragen", "2v2": 1450, "3v3": 1612 },
    formel: { "1v1": 1210, "2v2": "nicht gefragt", "3v3": 1612 },
    alle: { "1v1": 1210, "2v2": 1450, "3v3": 1612 },
    warte: { "1v1": "nicht eingetragen", "2v2": "ausstehend", "3v3": "ausstehend" },
};
const EXPECTED_AVERAGE: Record<string, number | null> = { wtsi: 1424, wtsi0: 1531, formel: 1411, alle: 1424, warte: null };

async function Main(): Promise<void> {
    const preview = process.env.WELCOME_PREVIEW;

    if (preview) mkdirSync(preview, { recursive: true });

    for (const [state, peaks] of Object.entries(STATES)) {
        const data: ITeamWelcomeData = { teamName: NAMES.team, playerName: NAMES.player, guildName: NAMES.guild, color: "#ff7a1a", peaks, date: new Date("2026-12-23T12:00:00Z") };
        const image = await RenderTeamWelcomeCard(data);
        const header = image.subarray(0, 12).toString("latin1");

        Check(`Karte ${state}: Bild ungleich null`, image.length > 2000, String(image.length));
        Check(`Karte ${state}: ist ein WebP`, header.startsWith("RIFF") && header.endsWith("WEBP"), header);
        Check(`Durchschnitt ${state}`, PeakAverage(peaks) === EXPECTED_AVERAGE[state], String(PeakAverage(peaks)));

        const alt = TeamWelcomeAlt(data);

        for (const mode of RANK_MODES) {
            const value = peaks[mode];
            const wanted = typeof value === "number" ? `${mode} ${new Intl.NumberFormat("de-DE").format(value)}` : `${mode} ${value}`;

            Check(`Alt-Text ${state}: ${wanted}`, alt.includes(wanted), alt);
        }

        const average = EXPECTED_AVERAGE[state];

        Check(`Alt-Text ${state}: Durchschnitt`, average === null ? alt.includes("Durchschnitt ausstehend") : alt.includes(`Durchschnitt ${new Intl.NumberFormat("de-DE").format(average)}`), alt);
        Check(`Alt-Text ${state}: Team, Spieler, Server`, alt.includes(NAMES.team) && alt.includes(NAMES.player) && alt.includes(NAMES.guild) && alt.length <= 1024);

        if (preview) writeFileSync(path.join(preview, `willkommen-${state}.webp`), image);
    }

    // Randfälle: lange Namen, kaputte Farbe, kaputtes Logo, fehlender Avatar, Extremwerte.
    const odd = await RenderTeamWelcomeCard({ teamName: "Ein sehr sehr langer Teamname der nie auf die Karte passt".repeat(2), playerName: "W".repeat(60), color: "kaputt", logo: Buffer.from("kein bild"), avatar: Buffer.from("auch nicht"), peaks: { "1v1": 1, "2v2": 3000, "3v3": 99999 } });

    Check("Karte mit Extremen und kaputten Bildern rendert", odd.length > 2000);
    if (preview) writeFileSync(path.join(preview, "willkommen-extrem.webp"), odd);

    const text = TeamWelcomeText({ teamName: "*Fett* Team", playerName: "_Kaito_", peaks: STATES.alle! });

    Check("Begleittext escaped Namen", text === String.raw`Willkommen im Team **\*Fett\* Team**, \_Kaito\_.`, text);
    Check("Begleittext kürzt den Teamnamen auf 40", TeamWelcomeText({ teamName: "x".repeat(60), playerName: "A", peaks: STATES.alle! }).includes(`${"x".repeat(39)}…`));

    for (const name of ["Team [EU]", "a[b", "][", "Preis $& $1 $$ $'"]) {
        const plain = TeamWelcomeText({ teamName: name, playerName: name, peaks: STATES.alle! });

        Check(`Begleittext lässt ${name} lesbar`, plain === `Willkommen im Team **${name}**, ${name}.` && !plain.includes("${"), plain);
    }

    for (const name of ["[x](https://evil.example)", "<@123>", "<#1>", "<@&1>", "@everyone"]) {
        const evil = TeamWelcomeText({ teamName: name, playerName: name, peaks: STATES.alle! });

        Check(`Begleittext entschärft ${name}`, !/<[@#]/.test(evil) && !/@(everyone|here)/.test(evil) && !/(?<!\\)\[[^\]]*\]\(/.test(evil) && !/https?:\/\//.test(evil), evil);
    }

    console.log(failures ? `\n${failures} Prüfung(en) fehlgeschlagen.` : "\nAlles in Ordnung.");
    process.exit(failures ? 1 : 0);
}

void Main();

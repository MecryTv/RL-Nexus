/**
 * Messlauf vor dem Bau des Trackers: Wie schnell zeigt Prime nach einem Spiel
 * neue Werte, und wird WinStreak bei Niederlagen negativ?
 *
 *   npm run prime:measure -- <Epic-Name>
 *
 * Läuft, bis sich etwas ändert, danach weiter bis Strg+C oder 20 Minuten. Der
 * Spieler merkt sich die Uhrzeit des Spielendes.
 */
import { toMmr, type ISkill } from "../../shared/ranks.ts";
import { PrimeError, createPrime } from "./client.ts";

const EVERY = 5_000;
const LIMIT = 20 * 60_000;

const name = process.argv[2];
const token = process.env.PRIME_API_TOKEN?.trim();

if (!name || !token) {
    console.error("Aufruf: npm run prime:measure -- <Epic-Name>   (PRIME_API_TOKEN steht in der .env)");
    process.exit(1);
}

const prime = createPrime(token);
const user = await prime.resolve(name);

if (!user) {
    console.error(`„${name}“ kennt die Rocket League API nicht.`);
    process.exit(1);
}

const time = (): string => new Date().toLocaleTimeString("de-DE");
const line = (skill: ISkill): string => `${skill.playlist}: ${toMmr(skill.value)} MMR, ${skill.matches} Spiele, Serie ${skill.streak}, Rang ${skill.tier}, Division ${skill.division + 1}`;

const read = async (): Promise<Map<string, ISkill>> => new Map(((await prime.skills([user.accountId])).get(user.accountId) ?? []).map((skill) => [skill.playlist, skill]));

let before = await read();

console.log(`${time()}  ${user.displayName}, Ausgangswerte:`);
for (const skill of before.values()) console.log(`          ${line(skill)}`);
console.log("Spiel jetzt ein Ranked-Spiel und notier dir die Uhrzeit, zu der es endet.");

const end = Date.now() + LIMIT;

while (Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, EVERY));

    try {
        const after = await read();

        for (const [playlist, skill] of after) {
            const old = before.get(playlist);

            if (!old || (old.matches === skill.matches && old.value === skill.value && old.streak === skill.streak)) continue;

            console.log(`${time()}  Geändert`);
            console.log(`   vorher ${line(old)}`);
            console.log(`   jetzt  ${line(skill)}`);
        }

        before = after;
    } catch (error) {
        console.log(`${time()}  ${error instanceof PrimeError ? `${error.type}: ${error.message}` : String(error)}`);
    }
}

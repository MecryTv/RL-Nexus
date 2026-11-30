/**
 * Prüft Logik und Sicherheit ohne Netz und ohne Datenbank.
 *
 *   npm run check              alles
 *   npm run check -- config    nur passende Bereiche
 *
 * Absichtlich ohne Test-Framework, wie im Admin Dashboard.
 */
import { checkApp } from "./checks/app.check.ts";
import { checkConfig } from "./checks/config.check.ts";
import { finish } from "./checks/harness.ts";
import { checkPrime } from "./checks/prime.check.ts";
import { checkRanks } from "./checks/ranks.check.ts";

const CHECKS: Readonly<Record<string, () => Promise<void>>> = {
    config: checkConfig,
    app: checkApp,
    ranks: checkRanks,
    prime: checkPrime,
};

const wanted = process.argv.slice(2);

for (const [name, run] of Object.entries(CHECKS)) {
    if (wanted.length === 0 || wanted.includes(name)) await run();
}

const unknown = wanted.filter((name) => !(name in CHECKS));

if (unknown.length > 0) {
    console.log(`\n  Diese Bereiche gibt es nicht: ${unknown.join(", ")}`);
    process.exit(1);
}

finish();

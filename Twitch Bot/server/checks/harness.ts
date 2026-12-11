/**
 * Was alle Prüfungen teilen: Zähler, Ausgabe und eine Umgebung mit erfundenen
 * Werten. Nach Admin Dashboard/server/checks/harness.ts.
 */
let failures = 0;

export async function check(name: string, run: () => void | Promise<void>): Promise<void> {
    try {
        await run();
        console.log(`  ok    ${name}`);
    } catch (error) {
        failures++;
        console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.message : String(error)}`);
    }
}

export function section(title: string): void {
    console.log(`\n  ${title}`);
}

export function finish(): never {
    console.log(failures === 0 ? "\n  Alles in Ordnung.\n" : `\n  ${failures} Prüfung(en) fehlgeschlagen.\n`);
    process.exit(failures === 0 ? 0 : 1);
}

export const SECRET = "s".repeat(48);

export const ENV: Readonly<Record<string, string>> = {
    SESSION_SECRET: SECRET,
    CLIENT_ID: "111111111111111111",
    CLIENT_SECRET: "check-discord-secret",
    DEV_CLIENT_ID: "999999999999999999",
    DEV_CLIENT_SECRET: "check-dev-discord-secret",
    TWITCH_CLIENT_ID: "check-twitch-id",
    TWITCH_CLIENT_SECRET: "check-twitch-secret",
    EPIC_CLIENT_ID: "check-epic-id",
    EPIC_CLIENT_SECRET: "check-epic-secret",
    PRIME_API_TOKEN: "check-prime-token",
    DATABASE_PASSWORD: "check-db-password",
};

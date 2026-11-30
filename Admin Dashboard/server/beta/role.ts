import type { IRoleState } from "../../shared/partners.ts";
import { audit, type IActor } from "../audit.ts";
import type { IConfig } from "../config.ts";
import { databaseReady } from "../db.ts";
import { publish } from "../events.ts";
import { matchMemberRole } from "../member-role.ts";
import { isTester, testerIds } from "./store.ts";

/**
 * Rolle @Beta Tester auf dem Support-Discord (W-0161). Sie bekommt, wer einen
 * Beta-Code eingelöst hat und auf dem Server ist. Weggenommen wird sie nur nach
 * einer Aktion (mayRemove): Wer sie von Hand hat, behält sie. Dieselbe Rolle
 * lässt auch in die Closed Beta des Twitch Bots (W-0158).
 */

const REASON = "RL Nexus Beta Access";
const SYSTEM: IActor = { id: "0", name: "Rolle @Beta Tester" };
const EVERY = 5 * 60_000;
const NONE: IRoleState = { state: "none", note: null, since: null };

// shortcut: nur im Speicher. Vergebene Rollen findet die Runde nach dem Start wieder; ein gescheitertes Wegnehmen
// vergisst ein Neustart. Passiert das öfter, gehört der Stand wie bei @Partner in eine Tabelle.
const states = new Map<string, IRoleState>();

/** Der letzte bekannte Stand. none: in diesem Lauf noch nicht geprüft. */
export function betaRoleOf(userId: string): IRoleState {
    return states.get(userId) ?? NONE;
}

interface ISyncOptions {
    readonly mayRemove: boolean;
    readonly actor?: IActor;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Bringt die Rolle einer Person auf den Stand von beta_members. Einer nach dem anderen: Sonst vergäbe eine Runde, die
 * vor dem Entziehen gelesen hat, die Rolle danach noch.
 */
export function syncBetaRole(config: IConfig, userId: string, options: ISyncOptions): Promise<IRoleState> {
    const run = queue.then(() => syncNow(config, userId, options));

    queue = run.catch(() => undefined);

    return run;
}

async function syncNow(config: IConfig, userId: string, options: ISyncOptions): Promise<IRoleState> {
    const before = betaRoleOf(userId);
    const { state, note } = await matchMemberRole(config, {
        userId,
        roleId: config.betaRoleId,
        want: await isTester(userId),
        // Ein Wegnehmen, das nach einer Aktion scheiterte, holt der Zeitgeber nach.
        mayRemove: options.mayRemove || before.state === "removing",
        reason: REASON,
        unset: "Keine Test-Rolle eingestellt (DEV_BETA_ROLE_ID).",
        onChange: (given) => audit(options.actor ?? SYSTEM, given ? "beta.role.give" : "beta.role.take", userId),
    });

    if ((state ?? "none") === before.state && note === before.note) return before;

    const after: IRoleState = state === null ? NONE : { state, note, since: new Date().toISOString() };

    if (state === null) states.delete(userId);
    else states.set(userId, after);

    publish("beta");

    return after;
}

let running = false;

/**
 * Allen Testern geben (auch wer später beitritt oder wiederkommt), dazu offenes Wegnehmen nachholen.
 * shortcut: ein Aufruf je Tester und Runde. Ab einigen Hundert Testern besser einmal die Mitgliederliste holen (braucht das Members-Intent).
 */
async function betaRoleRound(config: IConfig): Promise<void> {
    if (running || !databaseReady()) return;

    running = true;

    try {
        const open = [...states].filter(([, role]) => role.state === "removing").map(([userId]) => userId);

        for (const userId of new Set([...(await testerIds()), ...open])) await syncBetaRole(config, userId, { mayRemove: false });
    } catch (error) {
        console.warn("[beta] Abgleich der Rolle @Beta Tester:", (error as Error).message);
    } finally {
        running = false;
    }
}

let timer: NodeJS.Timeout | null = null;

export function scheduleBetaRoles(config: IConfig): void {
    if (timer !== null) return;

    setTimeout(() => void betaRoleRound(config), 30_000).unref();
    timer = setInterval(() => void betaRoleRound(config), EVERY);
    timer.unref();
}

import { createHash } from "node:crypto";
import type { IConfig } from "../config.ts";
import type { IStreamer } from "./store.ts";

/**
 * Wer hinein darf. Einstellungen und Leute von Hand kommen aus dem Admin
 * Dashboard (server/beta.ts), entschieden wird nur hier. Gesperrt schlägt
 * alles, dann angehalten, dann von Hand freigegeben, dann die Rollen.
 */

/** closed: mit Rolle oder von Hand. locked: niemand Neues. open: jeder mit Twitch. */
export const BETA_MODES = ["closed", "locked", "open"] as const;
export type BetaMode = (typeof BETA_MODES)[number];

export interface IBetaPerson {
    readonly kind: "allowed" | "blocked";
    readonly discordId: string | null;
    readonly twitchId: string | null;
}

export interface IMember {
    readonly id: string;
    readonly name: string;
    readonly avatar: string | null;
    /** null: nicht auf dem Support Discord. */
    readonly roles: readonly string[] | null;
}

type Beta = IConfig["beta"];

/** Warum jemand nach dem Discord-Schritt nicht weiterkommt. */
export type Refusal = "guild" | "role" | "blocked" | "held" | "closed";
export type Verdict<Reason extends Refusal = Refusal> = { readonly ok: true; readonly role: string } | { readonly ok: false; readonly reason: Reason };

/** So heißt der Zugang ohne Rolle. */
export const BY_HAND = "von Hand";

export function isBlocked(beta: Beta, discordId: string | null, twitchId: string | null): boolean {
    return beta.people.some((one) => one.kind === "blocked" && ((discordId !== null && one.discordId === discordId) || (twitchId !== null && one.twitchId === twitchId)));
}

export function isAllowed(beta: Beta, discordId: string | null): boolean {
    return discordId !== null && beta.people.some((one) => one.kind === "allowed" && one.discordId === discordId);
}

/** Eine der Rollen reicht. Genannt wird die erste in der Reihenfolge der Einstellungen. */
export function judge(member: IMember, beta: Beta): Verdict<"guild" | "role" | "blocked"> {
    if (isBlocked(beta, member.id, null)) return { ok: false, reason: "blocked" };

    const roles = new Set(member.roles);
    const role = beta.roles.find((entry) => roles.has(entry.id));

    if (role) return { ok: true, role: role.name };
    if (isAllowed(beta, member.id)) return { ok: true, role: BY_HAND };

    return { ok: false, reason: member.roles === null ? "guild" : "role" };
}

/** Der Discord-Schritt der Anmeldung. own: das Konto, das zu diesem Discord-Konto schon da ist. */
export function enter(member: IMember, own: Pick<IStreamer, "heldAt"> | null, beta: Beta): Verdict {
    const verdict = judge(member, beta);

    if (!verdict.ok && verdict.reason === "blocked") return verdict;
    if (own !== null && own.heldAt !== null) return { ok: false, reason: "held" };
    if (verdict.ok && own === null && beta.mode === "locked") return { ok: false, reason: "closed" };

    return verdict;
}

/** Ein Fingerabdruck dessen, was über den Zugang entscheidet. Ändert er sich, gilt eine halbe Anmeldung nicht mehr, und beim Start wird nachgeprüft. */
export function accessMark({ mode, roles, people }: Beta): string {
    return createHash("sha256")
        .update(JSON.stringify([mode, roles.map((role) => role.id), people]))
        .digest("hex")
        .slice(0, 16);
}

/**
 * Gibt es die Rolle noch, über die der Zugang kam? null: unbekannt, etwa bei Konten von vor der Beta im Admin
 * Dashboard. „von Hand“ ist keine Rolle: Ist die Freigabe noch da, entscheidet sie ohnehin vorher.
 */
export function stillCounts(streamer: Pick<IStreamer, "accessRole">, beta: Beta): boolean | null {
    return streamer.accessRole === null ? null : beta.roles.some((role) => role.name === streamer.accessRole);
}

export function hasAccess(streamer: Pick<IStreamer, "userId" | "discordId" | "accessOk" | "pausedAt" | "heldAt">, { beta }: Pick<IConfig, "beta">): boolean {
    if (isBlocked(beta, streamer.discordId, streamer.userId) || streamer.heldAt !== null) return false;

    return beta.mode === "open" || isAllowed(beta, streamer.discordId) || (streamer.accessOk && streamer.pausedAt === null);
}

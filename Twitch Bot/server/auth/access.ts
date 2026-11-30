import type { IConfig } from "../config.ts";
import type { IStreamer } from "./store.ts";

/**
 * Wer in die Closed Beta darf. Später kommt die Freigabe aus der Gruppe Beta
 * Tester im Admin Dashboard (W-0160), geändert wird dann nur diese Datei.
 */

export interface IMember {
    readonly id: string;
    readonly name: string;
    readonly avatar: string | null;
    /** null: nicht auf dem Support Discord. */
    readonly roles: readonly string[] | null;
}

export type Verdict = { readonly ok: true; readonly role: string } | { readonly ok: false; readonly reason: "guild" | "role" };

/** Eine der Rollen reicht. Genannt wird die erste in der Reihenfolge der Einstellungen. */
export function judge(member: IMember, beta: IConfig["beta"]): Verdict {
    if (member.roles === null) return { ok: false, reason: "guild" };

    const roles = new Set(member.roles);
    const role = beta.roles.find((entry) => roles.has(entry.id));

    return role ? { ok: true, role: role.name } : { ok: false, reason: "role" };
}

export function hasAccess(streamer: Pick<IStreamer, "accessOk" | "pausedAt">, config: Pick<IConfig, "beta">): boolean {
    return !config.beta.on || (streamer.accessOk && streamer.pausedAt === null);
}

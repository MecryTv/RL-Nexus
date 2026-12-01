import type { IRoleState } from "../shared/partners.ts";
import type { IConfig } from "./config.ts";
import { DiscordUnavailable, fetchMember, setMemberRole } from "./discord.ts";

/** Hinweis, wenn Discord beim Abgleich nicht antwortet. */
export const UNREACHABLE = "Discord ist gerade nicht erreichbar.";

/** Wie eine Rolle nach dem Abgleich steht. null: die Person soll sie nicht haben, nichts steht mehr aus. */
export interface IRoleOutcome {
    readonly state: Exclude<IRoleState["state"], "none"> | null;
    readonly note: string | null;
}

interface IRoleWish {
    readonly userId: string;
    readonly roleId: string | null;
    readonly want: boolean;
    /** Ohne: Eine Rolle, die die Person nicht haben soll, bleibt liegen. */
    readonly mayRemove: boolean;
    /** Steht im Audit-Log des Servers. */
    readonly reason: string;
    /** Hinweis, wenn roleId fehlt. */
    readonly unset: string;
    readonly onChange: (given: boolean) => Promise<void>;
}

/** Bringt eine Rolle auf guildId auf den gewünschten Stand. Für @Partner (W-0062) und @Beta Tester (W-0161); wer sie haben soll, entscheiden die. */
export async function matchMemberRole(config: IConfig, { userId, roleId, want, mayRemove, reason, unset, onChange }: IRoleWish): Promise<IRoleOutcome> {
    if (!roleId) return want ? { state: "missing", note: unset } : { state: null, note: null };

    let roles: readonly string[] | null;

    try {
        roles = (await fetchMember(config, userId))?.roles ?? null;
    } catch (error) {
        if (!(error instanceof DiscordUnavailable)) throw error;

        if (want) return { state: "missing", note: UNREACHABLE };

        return mayRemove ? { state: "removing", note: "Discord war nicht erreichbar, die Rolle wird später entfernt." } : { state: null, note: null };
    }

    if (roles === null) return { state: want ? "pending" : null, note: null };

    const has = roles.includes(roleId);

    try {
        if (want && !has) {
            await setMemberRole(config, userId, roleId, true, reason);
            await onChange(true);
        }

        if (!want && has && mayRemove) {
            await setMemberRole(config, userId, roleId, false, reason);
            await onChange(false);
        }
    } catch (error) {
        if (!(error instanceof DiscordUnavailable)) throw error;

        return { state: want ? "missing" : "removing", note: error.message };
    }

    return { state: want ? "given" : null, note: null };
}

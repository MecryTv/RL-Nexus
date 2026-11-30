import { useMemo } from "react";
import type { IMe } from "../../../shared/api";
import type { ICommand, IOwnPlaceholder } from "../../../shared/commands";
import { PLACEHOLDER_GROUPS, baseKey, preview, type IPlaceholderGroup } from "../../../shared/placeholders";
import { useLive } from "../../api/useEvents";
import { useMe } from "../me";

/** Platzhalter so, wie dieser Streamer sie hat: die festen mit seinem Namen und dazu seine eigenen. */
export interface IPlaceholders {
    readonly groups: readonly IPlaceholderGroup[];
    readonly own: readonly IOwnPlaceholder[];
    readonly preview: (text: string) => string;
    readonly reload: () => void;
}

const known = (me: IMe | null): Readonly<Record<string, string>> => (me ? { streamer: me.name, "stream.url": `twitch.tv/${me.login}` } : {});

const NONE: readonly IOwnPlaceholder[] = [];

export function usePlaceholders(): IPlaceholders {
    const { me } = useMe();
    const state = useLive<readonly IOwnPlaceholder[]>("/api/placeholders", "commands");
    const own = state.data ?? NONE;
    const { reload } = state;

    return useMemo(() => {
        const values = known(me);
        const groups: IPlaceholderGroup[] = PLACEHOLDER_GROUPS.map((group) => ({ ...group, items: group.items.map((item) => ({ ...item, sample: values[item.key] ?? item.sample })) }));
        const mine = own.map(({ name, kind, value }) => ({ key: `my.${name}`, label: kind === "count" ? "Zähler" : "Dein Text", sample: value }));
        const record = Object.fromEntries(own.map(({ name, value }) => [name, value]));

        return { groups: mine.length > 0 ? [...groups, { name: "Eigene", hint: "", items: mine }] : groups, own, preview: (text) => preview(text, record, values), reload };
    }, [me, own, reload]);
}

/** Gruppen, in denen etwas passt. */
export function filterGroups(groups: readonly IPlaceholderGroup[], text: string): readonly IPlaceholderGroup[] {
    const query = text.trim().toLowerCase().replace(/[{}]/g, "");
    if (query === "") return groups;

    return groups
        .map((group) => ({ ...group, items: group.items.filter((item) => `${item.key} ${item.label} ${group.name}`.toLowerCase().includes(query)) }))
        .filter((group) => group.items.length > 0);
}

const tracks = (command: ICommand): boolean => command.builtin && (command.name === "watchtime" || command.name === "top");

/** Beginnt mit diesem Befehl das Zählen der Zuschauzeit? Nur beim ersten der beiden. */
export function asksForTracking(command: ICommand, commands: readonly ICommand[]): boolean {
    return tracks(command) && !command.enabled && !commands.some((other) => other.enabled && tracks(other));
}

/** Braucht der Text den Bot als Moderator? */
export function needsMod(text: string): boolean {
    const keys = PLACEHOLDER_GROUPS.flatMap((group) => group.items)
        .filter((item) => item.needs === "mod")
        .map((item) => baseKey(item.key));

    return keys.some((key) => text.toLowerCase().includes(`{${key}}`));
}

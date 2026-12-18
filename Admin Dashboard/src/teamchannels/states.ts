import type { ITeamChannelChoice, ITeamChannelTeam } from "../../shared/teamChannels.ts";

/** Was die Oberfläche je Team bearbeitet (Auswahlfelder kennen nur Text, leer = keine). */
export interface IDraft {
    categoryId: string;
    textIds: string[];
    voiceIds: string[];
    tryoutChannelId: string;
}

/** Zustand einer Zeile: ok, Kanal fehlt auf Discord, Rechte des Bots fehlen, oder nichts zugeordnet. */
export type RowState = "ok" | "missing" | "rights" | "none";

/** Zustand eines Teams, wie ihn Streifen und Filter zeigen. */
export type TeamState = "ok" | "missing" | "rights" | "none";

export interface IRows {
    readonly category: RowState;
    readonly text: RowState;
    readonly voice: RowState;
    readonly tryout: RowState;
}

export const draftOf = (team: ITeamChannelTeam): IDraft => ({
    categoryId: team.categoryId ?? "",
    textIds: [...team.textIds],
    voiceIds: [...team.voiceIds],
    tryoutChannelId: team.tryoutChannelId ?? "",
});

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

export const isDirty = (draft: IDraft, team: ITeamChannelTeam): boolean => {
    const saved = draftOf(team);

    return draft.categoryId !== saved.categoryId || draft.tryoutChannelId !== saved.tryoutChannelId || !same(draft.textIds, saved.textIds) || !same(draft.voiceIds, saved.voiceIds);
};

export const isEmpty = (draft: IDraft): boolean => draft.categoryId === "" && draft.tryoutChannelId === "" && draft.textIds.length === 0 && draft.voiceIds.length === 0;

export const assignments = (draft: IDraft): number => (draft.categoryId ? 1 : 0) + (draft.tryoutChannelId ? 1 : 0) + draft.textIds.length + draft.voiceIds.length;

const byId = (channels: readonly ITeamChannelChoice[], id: string): ITeamChannelChoice | undefined => channels.find((channel) => channel.id === id);

function rowOf(channels: readonly ITeamChannelChoice[], ids: readonly string[], rights: boolean): RowState {
    if (ids.length === 0) return "none";

    const found = ids.map((id) => byId(channels, id));

    if (found.some((channel) => !channel)) return "missing";
    if (rights && found.some((channel) => channel && channel.botMissing.length > 0)) return "rights";

    return "ok";
}

/** Zeilenzustände eines Entwurfs. Rechte zählen nur bei Kategorie und Tryout-Kanal, dort braucht der Bot sie. */
export function rowsOf(draft: IDraft, channels: readonly ITeamChannelChoice[]): IRows {
    return {
        category: rowOf(channels, draft.categoryId ? [draft.categoryId] : [], true),
        text: rowOf(channels, draft.textIds, false),
        voice: rowOf(channels, draft.voiceIds, false),
        tryout: rowOf(channels, draft.tryoutChannelId ? [draft.tryoutChannelId] : [], true),
    };
}

/** Fehlende Kanäle sind schwerer als fehlende Rechte. Ohne Zuordnung: none. */
export function stateOf(draft: IDraft, channels: readonly ITeamChannelChoice[]): TeamState {
    if (isEmpty(draft)) return "none";

    const rows = Object.values(rowsOf(draft, channels));

    if (rows.includes("missing")) return "missing";

    return rows.includes("rights") ? "rights" : "ok";
}

/** Wie viele zugeordnete Kanäle es auf Discord nicht mehr gibt. */
export const missingCount = (draft: IDraft, channels: readonly ITeamChannelChoice[]): number =>
    [draft.categoryId, draft.tryoutChannelId, ...draft.textIds, ...draft.voiceIds].filter((id) => id !== "" && !byId(channels, id)).length;

export type Filter = "all" | "missing" | "rights" | "ok" | "open";

export interface ICounts {
    readonly all: number;
    readonly missing: number;
    readonly rights: number;
    readonly ok: number;
    readonly open: number;
}

export interface IEntry {
    readonly team: ITeamChannelTeam;
    readonly draft: IDraft;
    readonly state: TeamState;
    readonly dirty: boolean;
}

export function entriesOf(teams: readonly ITeamChannelTeam[], drafts: Readonly<Record<number, IDraft>>, channels: readonly ITeamChannelChoice[]): IEntry[] {
    return teams.map((team) => {
        const draft = drafts[team.id] ?? draftOf(team);

        return { team, draft, state: stateOf(draft, channels), dirty: isDirty(draft, team) };
    });
}

export function countsOf(entries: readonly IEntry[]): ICounts {
    return {
        all: entries.length,
        missing: entries.filter((entry) => entry.state === "missing").length,
        rights: entries.filter((entry) => entry.state === "rights").length,
        ok: entries.filter((entry) => entry.state === "ok").length,
        open: entries.filter((entry) => entry.dirty).length,
    };
}

export function matches(entry: IEntry, filter: Filter, search: string): boolean {
    const term = search.trim().toLowerCase();

    if (term && !entry.team.name.toLowerCase().includes(term)) return false;

    return filter === "all" || (filter === "open" ? entry.dirty : entry.state === filter);
}

/** Teams mit Problem oder ungespeicherter Änderung zuerst, sonst die Reihenfolge des Bots. */
export const needsAttention = (entry: IEntry): boolean => entry.dirty || entry.state === "missing" || entry.state === "rights";

export function orderOf(entries: readonly IEntry[]): number[] {
    return [...entries].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a))).map((entry) => entry.team.id);
}

export const find = (channels: readonly ITeamChannelChoice[], id: string): ITeamChannelChoice | undefined => channels.find((channel) => channel.id === id);

/** Der Name eines Kanals, bei einem auf Discord gelöschten die ID. */
export const nameOf = (channels: readonly ITeamChannelChoice[], id: string): string => find(channels, id)?.name ?? id;

/** Auswahl für den Tryout-Kanal: nur normale Text-Kanäle, keine Ankündigungskanäle (der Bot lehnt sie ab). */
export const tryoutChoices = (channels: readonly ITeamChannelChoice[]): ITeamChannelChoice[] => channels.filter((channel) => channel.type === "text" && !channel.announcement);

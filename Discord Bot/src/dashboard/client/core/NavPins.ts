/**
 * J-0064: „Angepinnt“ und „Zuletzt“ in der Modulspalte. Je Server eine Liste im
 * Browser (localStorage). Ohne DOM, damit npm run check:dashboard es prüfen kann.
 */

import { MODULES } from "../constants/Modules.js";

export interface INavMemory {
    pinned: string[];
    recent: string[];
}

export const PIN_MAX = 8;
export const RECENT_MAX = 4;

export function navKey(guildId: string): string {
    return `rlnexus.nav.${guildId}`;
}

/** Nur Kennungen, die es als Modul gibt: ein manipulierter Browser-Speicher richtet nichts an. */
const KNOWN = new Set<string>(MODULES.map((module) => module.id));

function ids(value: unknown, max: number): string[] {
    if (!Array.isArray(value)) return [];

    return [...new Set(value.filter((entry): entry is string => typeof entry === "string" && KNOWN.has(entry)))].slice(0, max);
}

/** Tolerant: kaputter oder fremder Inhalt gibt eine leere Erinnerung; unbekannte Modul-IDs fallen heraus. */
export function readMemory(raw: string | null): INavMemory {
    try {
        const data = raw ? (JSON.parse(raw) as Partial<INavMemory> | null) : null;

        return { pinned: ids(data?.pinned, PIN_MAX), recent: ids(data?.recent, RECENT_MAX + PIN_MAX) };
    } catch {
        return { pinned: [], recent: [] };
    }
}

export function togglePin(memory: INavMemory, id: string): INavMemory {
    if (memory.pinned.includes(id)) return { ...memory, pinned: memory.pinned.filter((entry) => entry !== id) };

    return { ...memory, pinned: [...memory.pinned, id].slice(-PIN_MAX) };
}

/** Das zuletzt geöffnete Modul steht vorn, jedes nur einmal. */
export function touchRecent(memory: INavMemory, id: string): INavMemory {
    return { ...memory, recent: [id, ...memory.recent.filter((entry) => entry !== id)].slice(0, RECENT_MAX + PIN_MAX) };
}

/** „Zuletzt“ zeigt nichts, was schon angepinnt ist, und nur Module, die es gibt und die man sehen darf. */
export function shownRecent(memory: INavMemory, usable: (id: string) => boolean): string[] {
    return memory.recent.filter((id) => !memory.pinned.includes(id) && usable(id)).slice(0, RECENT_MAX);
}

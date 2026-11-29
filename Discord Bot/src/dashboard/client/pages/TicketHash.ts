/**
 * W-0156: Die Adresse der Ticket-Seite - welches System und welcher Reiter
 * offen ist, steht im Hash: #system-12/themen. Leer heißt Übersicht. Ältere
 * Links (#themen, #panel …) öffnen das erste System an diesem Reiter.
 */

export type TicketTab = "setup" | "topics" | "actions" | "messages" | "panel";

/** Der Teil hinter # je Reiter - so stehen sie in Links. */
export const TAB_HASHES: Record<TicketTab, string> = {
    setup: "einrichtung",
    topics: "themen",
    actions: "aktionen",
    messages: "nachrichten",
    panel: "panel",
};

function tabOf(hash: string | undefined): TicketTab | null {
    return (Object.keys(TAB_HASHES) as TicketTab[]).find((tab) => TAB_HASHES[tab] === hash) ?? null;
}

export function parseTicketHash(hash: string): { systemId: number | null; tab: TicketTab | null } {
    const raw = hash.replace(/^#/, "");
    const system = /^system-(\d{1,10})(?:\/([a-z]+))?$/.exec(raw);

    if (system) return { systemId: Number(system[1]), tab: tabOf(system[2]) };

    return { systemId: null, tab: tabOf(raw) };
}

export function ticketHash(systemId: number | null, tab?: TicketTab): string {
    if (systemId === null) return "";

    return `#system-${systemId}${tab ? `/${TAB_HASHES[tab]}` : ""}`;
}

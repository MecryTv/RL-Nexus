import type { FastifyInstance } from "fastify";
import { CARDS, signed } from "../../shared/cards.ts";
import { TEMPLATES } from "../../shared/commands.ts";
import type { ISearchEntry } from "../../shared/search.ts";
import type { IDeps } from "../deps.ts";
import { LIMITS } from "../limits.ts";
import { readActivity, readStreams } from "./overview.ts";

/** Was dem Streamer gehört und in der Suche stehen soll. Das Feste kennt die Seite selbst (src/dashboard/nav.ts). */

const when = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export async function searchRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    app.get("/api/search", async (request): Promise<readonly ISearchEntry[]> => {
        const { userId } = request.streamer;
        const [overlays, cards, commands, own, timers, streams, activity] = await Promise.all([
            deps.overlays.list(userId),
            deps.cards.list(userId),
            deps.commands.list(userId),
            deps.commands.placeholders(userId),
            deps.timers.list(userId),
            readStreams(deps, userId, LIMITS.keepDays),
            readActivity(deps, userId, null),
        ]);

        return [
            ...commands.map((command): ISearchEntry => ({ kind: "Befehl", name: `!${command.name}`, sub: command.answer, words: command.aliases.join(" "), to: `/befehle?bearbeiten=${command.id}` })),
            ...TEMPLATES.filter((one) => !commands.some((command) => command.template === one.name)).map((one): ISearchEntry => ({ kind: "Befehl", name: `!${one.name}`, sub: `Vorlage: ${one.answer}`, words: one.aliases.join(" "), to: `/befehle/vorlagen?einrichten=${one.name}` })),
            ...own.map((one): ISearchEntry => ({ kind: "Platzhalter", name: `{my.${one.name}}`, sub: one.kind === "count" ? "Dein Zähler" : "Dein Text", words: one.value, to: `/befehle/platzhalter?suche=${encodeURIComponent(one.name)}` })),
            ...timers.map((timer): ISearchEntry => ({ kind: "Timer", name: timer.name, sub: timer.text, words: "timer", to: `/timer?bearbeiten=${timer.id}` })),
            ...overlays.map((overlay): ISearchEntry => ({ kind: "Overlay", name: overlay.name, sub: `Karte ${cards.find((card) => card.id === overlay.cardId)?.name ?? CARDS[overlay.card].name}`, words: "", to: `/overlays?bearbeiten=${overlay.id}` })),
            ...cards.map((card): ISearchEntry => ({ kind: "Karte", name: card.name, sub: `Eigene Karte, ${card.doc.elements.length} Bausteine`, words: "studio", to: `/karten/${card.id}` })),
            ...streams.map(({ startedAt, trendPlaylist, playlists }): ISearchEntry => {
                const most = trendPlaylist && playlists[trendPlaylist];

                return { kind: "Stream", name: when.format(startedAt), sub: most ? `${most.wins} : ${most.losses}, ${signed(most.delta)}` : "", words: "stream", to: "/streams" };
            }),
            ...activity.map((entry): ISearchEntry => ({ kind: "Aktivität", name: entry.title, sub: [entry.sub, entry.delta === null ? "" : signed(entry.delta), when.format(entry.at)].filter(Boolean).join(", "), words: "", to: "/aktivitaet" })),
        ];
    });
}

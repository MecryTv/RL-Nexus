/**
 * J-0064: die Live-Vorschau der Team-Kanäle, ohne DOM (npm run check:dashboard prüft sie).
 * Gerechnet wird mit InfoName, derselben Funktion wie im Bot: Vorlage, {team} {server} {tag} {dot}
 * (ColorDot aus der Teamfarbe), Kleinschreibung der Text-Kanäle und Kürzung nach Discord-Regeln.
 */
import { ColorDot, InfoName, InfoNamesOfStyles } from "../../../constants/TeamInfo.js";
import type { IInfoNames, IInfoStyles, InfoNameKind } from "../../../interfaces/services/teams/ITeamInfo.js";

/** Die gültigen Vorlagen je Kanalart: der Stil (Klar, E-Sport) oder, bei „Eigene“, die eigene Vorlage - wie im Bot. */
export function resolveNames(channel: { styles: IInfoStyles; names: IInfoNames }): IInfoNames {
    return InfoNamesOfStyles(channel.styles, channel.names);
}

export interface IPreviewTeam {
    id: number;
    name: string;
    tag: string;
    color: string | null;
    /** Das Team teilt sich die Kategorie: dann gelten die Vorlagen „geteilte Kategorie“ und es gibt keine eigene. */
    shared: boolean;
}

export interface IPreviewChannel {
    kind: "info" | "text" | "voice";
    name: string;
    /** Anders als nach den gespeicherten Vorlagen. */
    changed: boolean;
}

export interface IPreviewGroup {
    teamId: number;
    /** Ohne eigene Kategorie (geteilt): null. */
    category: { name: string; changed: boolean } | null;
    channels: IPreviewChannel[];
}

/** Die Kanalliste aller Teams: Kategorie, Info-, Text- und Voice-Kanal. `saved` sind die gespeicherten Vorlagen, damit Änderungen auffallen. */
export function channelPreview(teams: readonly IPreviewTeam[], server: string, names: IInfoNames, saved: IInfoNames = names): IPreviewGroup[] {
    return teams.map((team) => {
        const values = { team: team.name, server, tag: team.tag, dot: ColorDot(team.color) };
        const one = (kind: InfoNameKind, source: IInfoNames): string => InfoName(kind, source[kind], values);
        const entry = (kind: InfoNameKind): { name: string; changed: boolean } => {
            const name = one(kind, names);

            return { name, changed: name !== one(kind, saved) };
        };
        const info = entry(team.shared ? "infoShared" : "info");
        const text = entry(team.shared ? "textShared" : "text");
        const voice = entry("voice");

        return {
            teamId: team.id,
            category: team.shared ? null : entry("category"),
            channels: [
                { kind: "info", ...info },
                { kind: "text", ...text },
                { kind: "voice", ...voice },
            ],
        };
    });
}

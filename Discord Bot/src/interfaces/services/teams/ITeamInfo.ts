/**
 * Team-Info (J-0063): der Info-Kanal je Team mit einer Bildkarte (Kader, Abmeldungen, nächste Matchups) und
 * Knöpfen. Eigene Datei ohne Laufzeit-Importe, weil auch das Dashboard sie liest (Teil 2). Vorgaben und das
 * Säubern stehen in constants/TeamInfo.ts. Siehe docs/Teams.md.
 */

/** Dieselben Aufgaben wie TeamRole in ITeams.ts. Eigene Kopie: das Dashboard bündelt diese Datei, und ITeams.ts zöge Node-Importe mit. */
export type InfoRole = "captain" | "cocaptain" | "player" | "sub" | "trial" | "manager" | "coach";

/** Die Bereiche, die sich ein- und ausschalten lassen. Kopf und Fuß stehen fest oben und unten. */
export type InfoSection = "head" | "roster" | "absences" | "matchups" | "foot";

/** Die drei mittleren Bereiche, deren Reihenfolge sich ändern lässt. */
export type InfoBodySection = "roster" | "absences" | "matchups";

/** Discords vier Knopfstile (Link-Knöpfe gibt es hier nicht). */
export type InfoButtonStyle = "primary" | "secondary" | "success" | "danger";

/** Ein Knopf unter dem Bild: Beschriftung, Emoji (Unicode, leer: keins) und Stil. Die Rechte sind fest und nicht einstellbar. */
export interface IInfoButton {
    on: boolean;
    label: string;
    emoji: string;
    style: InfoButtonStyle;
}

/** Die Knöpfe. absence und back gehören zusammen (back.on folgt absence.on); sie darf jeder im Kader drücken, die anderen nur Captain, Co-Captain, Manager, Coach (ENTRY_ROLES). */
export interface IInfoButtons {
    absence: IInfoButton;
    back: IInfoButton;
    matchup: IInfoButton;
    list: IInfoButton;
    results: IInfoButton;
}

/** Hintergrund des Bildes: "default" das Motiv von RL Nexus, "own" ein Bild aus der Galerie, "none" dunkler Grund. Ein eigener Hintergrund des Teams (team.background) geht vor. */
export interface IInfoBackground {
    mode: "default" | "own" | "none";
    image: string | null;
}

/** Texte im Bild. Platzhalter: {team.name} {team.tag} {team.group} {team.rank} {team.region} {here} {of} {time}; in alt zusätzlich {roster}. */
export interface IInfoTexts {
    kicker: string;
    title: string;
    subtitle: string;
    footerLeft: string;
    footerRight: string;
    /** Alt-Text des Bildes für Screenreader; Erwähnungen gibt es im Bild nicht, deshalb steht hier der Kader als Text. */
    alt: string;
}

/** Was im Kopf als Chip steht. */
export interface IInfoChips {
    tag: boolean;
    group: boolean;
    region: boolean;
    rank: boolean;
}

/** Der Kader-Bereich. */
export interface IInfoRoster {
    /** Welche Aufgaben vorkommen, in der Reihenfolge, in der sie stehen. */
    roles: InfoRole[];
    /** Rang-Chip je Person (aus dem Stand von Prime). */
    ranks: boolean;
    /** Punkt grün (da), gelb (bald weg), rot (weg). */
    status: boolean;
    /** Höchstens so viele Zeilen, der Rest steht als „+ N weitere“. */
    rows: number;
}

/** Die Vorlagen der Kanalnamen (Entwurf B): {team}, {server}, {tag}, {dot}. Die „…Shared“-Vorlagen gelten, wenn sich Teams eine Kategorie teilen. */
export interface IInfoNames {
    category: string;
    info: string;
    infoShared: string;
    text: string;
    textShared: string;
    voice: string;
}

/** Welche Vorlage: Kategorie, Info-Kanal, Text-Kanal (je mit Variante für geteilte Kategorien), Voice. */
export type InfoNameKind = keyof IInfoNames;

/** Stil der Kanalnamen: "b1" klar (Emoji und ┃), "b2" E-Sport (Rahmen und Kürzel), "custom" eigene Vorlagen. */
export type InfoNameStyle = "b1" | "b2" | "custom";

/** Die vier Kanalarten mit eigenem Stil (J-0065): Kategorie, Text-Kanal, Info-Kanal, Voice. Text und Info umfassen je ihre „…Shared“-Vorlage. */
export type InfoNameArt = "category" | "text" | "info" | "voice";

export type IInfoStyles = Record<InfoNameArt, InfoNameStyle>;

/** Die Vorlagen für das Aussehen: ein Klick füllt alles (Kanal und Schalter „ersetzen“ bleiben). */
export type InfoTemplate = "standard" | "schlicht" | "matchday";

export interface ITeamInfoSettings {
    /** Info-Kanal je Team an: Der Bot pflegt die Nachricht in jedem Team mit Info-Kanal. Aus: nichts wird gepostet oder nachgezogen. */
    enabled: boolean;
    /** Bei Teams mit Info-Kanal ersetzt die Info-Nachricht das Abmelde-Panel (AbsenceService.ShowPanel). Teams ohne Info-Kanal behalten es. */
    replacePanel: boolean;
    sections: Record<InfoSection, boolean>;
    /** Reihenfolge der drei mittleren Bereiche, immer alle drei. */
    order: InfoBodySection[];
    roster: IInfoRoster;
    /** Wie viele nächste Matchups im Bild stehen (1 bis 4). */
    matchupCount: number;
    chips: IInfoChips;
    background: IInfoBackground;
    /** Wie stark der Hintergrund abgedunkelt wird (0-90). */
    dim: number;
    /** Akzent (Streifen, Rand, Schein), "#rrggbb". null: die Farbe des Teams. */
    accent: string | null;
    texts: IInfoTexts;
    buttons: IInfoButtons;
    /** Zuletzt angewendete Vorlage, nur zur Anzeige im Dashboard. */
    template: InfoTemplate | "custom";
    channel: {
        /** Stil je Kanalart. Ein alter Einzelwert „style“ (vor J-0065) gilt beim Lesen für alle vier. */
        styles: IInfoStyles;
        /** Die gültigen Vorlagen: je Art aus dem Stil (b1/b2) oder die eigenen (custom). */
        names: IInfoNames;
    };
}

/** Die Bildkarte, wie der Bot sie für ein Team zeichnet (Daten, schon aufgelöst). */
export interface IInfoCardPerson {
    name: string;
    role: InfoRole;
    roleLabel: string;
    /** "here" da, "soon" bald weg, "away" weg; null: ohne Statuspunkt. */
    status: "here" | "soon" | "away" | null;
    /** Rang, etwa „GC1“; null: kein Rang-Chip. */
    rank: string | null;
}

export interface IInfoCardAbsence {
    name: string;
    /** Frist: „bis So 22.12.“ oder „ab Fr 27.12.“. Nie ein Grund. */
    period: string;
    tone: "now" | "soon";
}

export interface IInfoCardMatchup {
    day: string;
    weekday: string;
    time: string;
    opponent: string;
    meta: string;
    /** „5/5 da“ oder null. */
    here: string | null;
}

/** Was „Kanäle angleichen“ aus einem Team gemacht hat: Info-Kanal angelegt (oder vorhandenen verknüpft), Namen angepasst, nichts zu tun oder Fehler (mit Grund). */
export interface IInfoSyncTeam {
    teamId: number;
    teamName: string;
    status: "created" | "renamed" | "unchanged" | "error";
    detail: string;
}

/** Das Ergebnis von TeamService.SyncInfoChannels. problems: eine Zeile je Team mit Fehler. */
export interface IInfoSync {
    created: number;
    renamed: number;
    problems: string[];
    teams: IInfoSyncTeam[];
}

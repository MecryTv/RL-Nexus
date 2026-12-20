import path from "path";
import { Image, SKRSContext2D, createCanvas, loadImage } from "@napi-rs/canvas";
import { RegisterFonts } from "./RankCard";
import { Alpha, Caps, Cover, Fit, Logo, Round } from "./CardKit";
import { GALLERY_ROOT } from "../constants/Gallery";
import type { IInfoCardAbsence, IInfoCardMatchup, IInfoCardPerson, InfoBodySection, InfoSection } from "../interfaces/services/teams/ITeamInfo";

/**
 * Das Bild der Team-Info (J-0063, Entwurf A2+): Kopf mit Logo, Chips und „heute da“, Kader nach Aufgaben mit
 * Statuspunkt und Rang, Abmeldungen mit Frist (nie mit Grund), nächste Matchups mit Datumskachel, Fuß. Dieselbe
 * Funktion zeichnet für Discord und für die Vorschau im Dashboard. Lädt nichts aus dem Netz: Logo und eigener
 * Hintergrund kommen als fertige Daten, das Standardmotiv liegt als Datei beim Bot.
 */

export interface ITeamInfoCardData {
    /** Welche Bereiche gezeichnet werden und in welcher Reihenfolge die drei mittleren stehen. */
    sections: Record<InfoSection, boolean>;
    order: InfoBodySection[];
    /** "#rrggbb": Streifen, Rand, Schein. */
    accent: string;
    /** 0-90: wie stark der Hintergrund abgedunkelt wird. */
    dim: number;
    /** "none": dunkler Grund. Sonst der eigene Hintergrund (background), fehlt er, das Standardmotiv. */
    backgroundMode: "default" | "own" | "none";
    background: Buffer | null;
    logo: Buffer | null;
    tag: string;
    teamName: string;
    kicker: string;
    title: string;
    subtitle: string;
    footerLeft: string;
    footerRight: string;
    chips: { text: string; accent?: boolean }[];
    here: number;
    of: number;
    showStatus: boolean;
    showRanks: boolean;
    /** Schon auf die erlaubten Aufgaben gefiltert und sortiert. */
    people: IInfoCardPerson[];
    /** Höchstens so viele Zeilen im Kader, der Rest steht als „+ N weitere“. */
    rows: number;
    absences: IInfoCardAbsence[];
    matchups: IInfoCardMatchup[];
    /** Alt-Text des Bildes (Kader als Text); steht nicht im Bild. */
    alt: string;
}

export const TEAM_INFO_SCALE = 2;
export const TEAM_INFO_WIDTH = 680;
const PAD = 24;
const GAP = 12;
const BOX_PAD = 14;
const HEAD_H = 30;
const ROSTER_ROW = 26;
const ABSENCE_ROW = 28;
const MATCHUP_ROW = 52;
const MAX_ABSENCE_ROWS = 6;

const C = { bg: "#10141d", text: "#ffffff", soft: "#d5d9e6", dim: "#8a90a2", here: "#3ddc84", soon: "#f5a524", away: "#ff5d6c" };
const FALLBACK_ACCENT = "#00afff";

/** Das Motiv von RL Nexus - der Hintergrund, wenn weder Team noch Server einen eigenen wählen. */
const DEFAULT_BACKGROUND = path.join(GALLERY_ROOT, "privacy", "RL Card background.webp");
let motif: Promise<Image | null> | null = null;

function Motif(): Promise<Image | null> {
    motif ??= loadImage(DEFAULT_BACKGROUND).catch(() => null);

    return motif;
}

const STATUS_COLOR = { here: C.here, soon: C.soon, away: C.away } as const;

/** Wie viele Personen im Kader stehen und wie viele Zeilen das gibt (zwei Spalten ab sieben). */
function RosterLayout(data: ITeamInfoCardData): { shown: IInfoCardPerson[]; more: number; cols: number; lines: number } {
    const shown = data.people.slice(0, Math.max(1, data.rows));
    const cols = shown.length > 6 ? 2 : 1;

    return { shown, more: data.people.length - shown.length, cols, lines: Math.max(1, Math.ceil(shown.length / cols)) };
}

function AbsenceCount(data: ITeamInfoCardData): { shown: IInfoCardAbsence[]; more: number } {
    return { shown: data.absences.slice(0, MAX_ABSENCE_ROWS), more: Math.max(0, data.absences.length - MAX_ABSENCE_ROWS) };
}

/** Höhe eines Kastens mit Kopfzeile und Inhalt. */
function BoxHeight(data: ITeamInfoCardData, section: InfoBodySection): number {
    if (section === "roster") {
        const layout = RosterLayout(data);

        return HEAD_H + layout.lines * ROSTER_ROW + (layout.more > 0 ? 22 : 0) + BOX_PAD;
    }

    if (section === "absences") {
        const { shown, more } = AbsenceCount(data);

        return HEAD_H + Math.max(1, shown.length) * ABSENCE_ROW + (more > 0 ? 22 : 0) + BOX_PAD;
    }

    return HEAD_H + Math.max(1, data.matchups.length) * MATCHUP_ROW + BOX_PAD;
}

function Box(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, title: string, count: string, accent: string): void {
    Round(ctx, x, y, w, h, 8);
    ctx.fillStyle = "rgba(255,255,255,0.055)";
    ctx.fill();
    ctx.font = "700 12px Rajdhani";
    ctx.fillStyle = accent;
    Caps(ctx, title, x + BOX_PAD, y + 21, 1.6);

    if (count) {
        ctx.fillStyle = C.dim;
        Caps(ctx, count, x + w - BOX_PAD, y + 21, 1.2, "right");
    }
}

/** Breite eines Chips samt Rand - gemessen, bevor er gezeichnet wird. */
function PillWidth(ctx: SKRSContext2D, text: string, size = 12): number {
    ctx.font = `700 ${size}px Rajdhani`;

    return ctx.measureText(text).width + 14;
}

/**
 * Welche Chips in die Breite passen (Abstand 6 px). Der erste wird bei Bedarf gekürzt, damit nie gar keiner dasteht;
 * ein Chip, der nicht mehr passt (etwa neben einem breiten „12/15“), bleibt samt allen danach weg. Rein rechnend, damit
 * es sich ohne Zeichenfläche prüfen lässt: width liefert die Breite des Textes samt Rand, cut kürzt einen Text auf eine Breite.
 */
export function FitChips<T extends { text: string }>(chips: readonly T[], max: number, width: (text: string) => number, cut: (text: string, max: number) => string): T[] {
    const shown: T[] = [];
    let used = 0;

    for (const [index, chip] of chips.entries()) {
        const text = index === 0 ? cut(chip.text, Math.max(20, max - 14)) : chip.text;

        if (used + width(text) > max) break;

        used += width(text) + 6;
        shown.push({ ...chip, text });
    }

    return shown;
}

function Pill(ctx: SKRSContext2D, text: string, x: number, y: number, accent: string | null, size = 12): number {
    const w = PillWidth(ctx, text, size);

    Round(ctx, x, y, w, size + 8, (size + 8) / 2);
    ctx.fillStyle = accent ?? "rgba(255,255,255,0.1)";
    ctx.fill();
    ctx.fillStyle = accent ? C.bg : C.soft;
    ctx.fillText(text, x + 7, y + size + 1);

    return w;
}

function DrawRoster(ctx: SKRSContext2D, data: ITeamInfoCardData, x: number, y: number, w: number, accent: string): void {
    const layout = RosterLayout(data);

    Box(ctx, x, y, w, BoxHeight(data, "roster"), "Kader", `${data.people.length} ${data.people.length === 1 ? "Person" : "Personen"}`, accent);

    if (!data.people.length) {
        ctx.font = "600 15px Rajdhani";
        ctx.fillStyle = C.dim;
        ctx.fillText("Noch niemand im Kader.", x + BOX_PAD, y + HEAD_H + 18);

        return;
    }

    const inner = w - BOX_PAD * 2;
    const colW = layout.cols === 2 ? (inner - 16) / 2 : inner;

    layout.shown.forEach((person, index) => {
        // Spaltenweise füllen: erst die linke Spalte, dann die rechte.
        const col = layout.cols === 2 ? Math.floor(index / layout.lines) : 0;
        const line = layout.cols === 2 ? index % layout.lines : index;
        const left = x + BOX_PAD + col * (colW + 16);
        const base = y + HEAD_H + line * ROSTER_ROW + 18;
        let cursor = left;

        if (data.showStatus && person.status) {
            ctx.beginPath();
            ctx.arc(left + 4, base - 5, 4, 0, Math.PI * 2);
            ctx.fillStyle = STATUS_COLOR[person.status];
            ctx.fill();
            cursor += 14;
        }

        ctx.font = "700 11px Rajdhani";
        ctx.fillStyle = C.dim;
        Caps(ctx, person.roleLabel, cursor, base, 0.8);
        cursor += layout.cols === 2 ? 72 : 96;

        const rank = data.showRanks ? person.rank : null;

        ctx.font = "700 12px Rajdhani";

        const rankW = rank ? ctx.measureText(rank).width + 16 : 0;

        ctx.font = "600 16px Rajdhani";
        ctx.fillStyle = C.text;
        ctx.fillText(Fit(ctx, person.name, left + colW - cursor - rankW - 8), cursor, base);

        if (rank) Pill(ctx, rank, left + colW - rankW, base - 15, null, 12);
    });

    if (layout.more > 0) {
        ctx.font = "600 13px Rajdhani";
        ctx.fillStyle = C.dim;
        ctx.fillText(`+ ${layout.more} weitere`, x + BOX_PAD, y + HEAD_H + layout.lines * ROSTER_ROW + 14);
    }
}

function DrawAbsences(ctx: SKRSContext2D, data: ITeamInfoCardData, x: number, y: number, w: number, accent: string): void {
    const { shown, more } = AbsenceCount(data);

    Box(ctx, x, y, w, BoxHeight(data, "absences"), "Abmeldungen", data.absences.length ? String(data.absences.length) : "", accent);

    if (!shown.length) {
        ctx.font = "600 15px Rajdhani";
        ctx.fillStyle = C.dim;
        ctx.fillText("Niemand abgemeldet. Alle sind da.", x + BOX_PAD, y + HEAD_H + 18);

        return;
    }

    shown.forEach((entry, index) => {
        const base = y + HEAD_H + index * ABSENCE_ROW + 18;

        ctx.font = "700 12px Rajdhani";

        const chipW = ctx.measureText(entry.period).width + 16;
        const chipX = x + w - BOX_PAD - chipW;

        Round(ctx, chipX, base - 15, chipW, 20, 10);
        ctx.fillStyle = entry.tone === "now" ? "rgba(255,93,108,0.2)" : "rgba(245,165,36,0.2)";
        ctx.fill();
        ctx.fillStyle = entry.tone === "now" ? "#ff8a95" : "#f5b84c";
        ctx.fillText(entry.period, chipX + 8, base);
        ctx.font = "600 16px Rajdhani";
        ctx.fillStyle = C.text;
        ctx.fillText(Fit(ctx, entry.name, chipX - (x + BOX_PAD) - 12), x + BOX_PAD, base);
    });

    if (more > 0) {
        ctx.font = "600 13px Rajdhani";
        ctx.fillStyle = C.dim;
        ctx.fillText(`+ ${more} weitere`, x + BOX_PAD, y + HEAD_H + shown.length * ABSENCE_ROW + 14);
    }
}

function DrawMatchups(ctx: SKRSContext2D, data: ITeamInfoCardData, x: number, y: number, w: number, accent: string): void {
    Box(ctx, x, y, w, BoxHeight(data, "matchups"), "Nächste Matchups", "", accent);

    if (!data.matchups.length) {
        ctx.font = "600 15px Rajdhani";
        ctx.fillStyle = C.dim;
        ctx.fillText("Kein Matchup in den nächsten Tagen.", x + BOX_PAD, y + HEAD_H + 22);

        return;
    }

    data.matchups.forEach((entry, index) => {
        const top = y + HEAD_H + index * MATCHUP_ROW;

        Round(ctx, x + BOX_PAD, top, 54, 42, 6);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.fillStyle = C.bg;
        ctx.textAlign = "center";
        ctx.font = "800 19px Orbitron";
        ctx.fillText(entry.day, x + BOX_PAD + 27, top + 21);
        ctx.font = "700 11px Rajdhani";
        ctx.fillText(`${entry.weekday} ${entry.time}`.toUpperCase(), x + BOX_PAD + 27, top + 36);
        ctx.textAlign = "left";

        const text = x + BOX_PAD + 54 + 14;
        let right = x + w - BOX_PAD;

        if (entry.here) {
            ctx.font = "700 14px Rajdhani";
            ctx.fillStyle = C.soft;
            ctx.textAlign = "right";
            ctx.fillText(entry.here, right, top + 25);
            ctx.textAlign = "left";
            right -= ctx.measureText(entry.here).width + 12;
        }

        ctx.font = "700 17px Rajdhani";
        ctx.fillStyle = C.text;
        ctx.fillText(Fit(ctx, entry.opponent, right - text), text, top + 19);
        ctx.font = "500 13px Rajdhani";
        ctx.fillStyle = C.dim;
        ctx.fillText(Fit(ctx, entry.meta, right - text), text, top + 36);
    });
}

/** Wie hoch das Bild wird (ohne es zu zeichnen) - die Vorschau und die Prüfungen messen damit. */
export function TeamInfoCardHeight(data: ITeamInfoCardData): number {
    let height = 6;

    if (data.sections.head) height += 28 + 78 + 16;
    else height += 16;

    for (const section of data.order) {
        if (data.sections[section]) height += BoxHeight(data, section) + GAP;
    }

    return height + (data.sections.foot ? 28 : 8);
}

export async function RenderTeamInfoCard(data: ITeamInfoCardData): Promise<Buffer> {
    await RegisterFonts();

    const accent = /^#[0-9a-f]{6}$/i.test(data.accent) ? data.accent : FALLBACK_ACCENT;
    const width = TEAM_INFO_WIDTH;
    const height = TeamInfoCardHeight(data);
    const canvas = createCanvas(width * TEAM_INFO_SCALE, height * TEAM_INFO_SCALE);
    const ctx = canvas.getContext("2d");

    ctx.scale(TEAM_INFO_SCALE, TEAM_INFO_SCALE);
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, width, height);

    // Motiv: der eigene Hintergrund, sonst das Standardmotiv; „none“ lässt den dunklen Grund.
    const backdrop = data.backgroundMode === "none" ? null : ((data.background ? await loadImage(data.background).catch(() => null) : null) ?? (await Motif()));

    if (backdrop) {
        Cover(ctx, backdrop, width, height);
        ctx.fillStyle = `rgba(10,13,20,${Math.min(0.9, Math.max(0, data.dim / 100))})`;
        ctx.fillRect(0, 0, width, height);
    }

    const glow = ctx.createRadialGradient(width * 0.95, 0, 0, width * 0.95, 0, width * 0.6);

    glow.addColorStop(0, Alpha(accent, 0.34));
    glow.addColorStop(1, Alpha(accent, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, width, 6);

    let y = 6;

    if (data.sections.head) y = await DrawHead(ctx, data, accent, y, width);
    else y += 16;

    for (const section of data.order) {
        if (!data.sections[section]) continue;

        const box = [ctx, data] as const;

        if (section === "roster") DrawRoster(...box, PAD, y, width - PAD * 2, accent);
        else if (section === "absences") DrawAbsences(...box, PAD, y, width - PAD * 2, accent);
        else DrawMatchups(...box, PAD, y, width - PAD * 2, accent);

        y += BoxHeight(data, section) + GAP;
    }

    if (data.sections.foot) {
        ctx.font = "600 13px Rajdhani";
        ctx.fillStyle = C.dim;
        ctx.fillText(Fit(ctx, data.footerLeft, width / 2 - PAD), PAD, height - 12);
        ctx.textAlign = "right";
        ctx.fillText(Fit(ctx, data.footerRight, width / 2 - PAD), width - PAD, height - 12);
        ctx.textAlign = "left";
    }

    return canvas.encode("webp", 90);
}

async function DrawHead(ctx: SKRSContext2D, data: ITeamInfoCardData, accent: string, top: number, width: number): Promise<number> {
    const logo = await Logo(data.logo);
    const size = 78;
    const y = top + 28;

    // Logo im Kreis mit Rand in der Akzentfarbe; ohne Logo das Kürzel.
    ctx.save();
    ctx.shadowColor = Alpha(accent, 0.5);
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(PAD + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    ctx.fillStyle = C.bg;
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.stroke();

    if (logo) {
        const scale = Math.min((size - 22) / logo.width, (size - 22) / logo.height);

        ctx.drawImage(logo, PAD + (size - logo.width * scale) / 2, y + (size - logo.height * scale) / 2, logo.width * scale, logo.height * scale);
    } else {
        ctx.font = "800 22px Orbitron";
        ctx.fillStyle = C.text;
        ctx.textAlign = "center";
        ctx.fillText(Fit(ctx, (data.tag || data.teamName.slice(0, 3)).toUpperCase(), size - 14), PAD + size / 2, y + size / 2 + 8);
        ctx.textAlign = "left";
    }

    // Rechts: „4/5“ und „heute da“ mit Balken.
    ctx.font = "800 40px Orbitron";

    const big = `${data.here}/${data.of}`;
    const bigW = Math.max(ctx.measureText(big).width, 90);
    const right = width - PAD;

    ctx.fillStyle = C.text;
    ctx.textAlign = "center";
    ctx.fillText(big, right - bigW / 2, y + 38);
    ctx.font = "700 12px Rajdhani";
    ctx.fillStyle = C.dim;
    ctx.textAlign = "left";
    Caps(ctx, "heute da", right - bigW / 2 + 28, y + 56, 1.4, "right");
    Round(ctx, right - bigW, y + 64, bigW, 5, 3);
    ctx.fillStyle = C.away;
    ctx.fill();

    if (data.of > 0 && data.here > 0) {
        Round(ctx, right - bigW, y + 64, bigW * Math.min(1, data.here / data.of), 5, 3);
        ctx.fillStyle = C.here;
        ctx.fill();
    }

    // Mitte: Kicker, Titel, Chips oder Untertitel.
    const left = PAD + size + 18;
    const max = right - bigW - 18 - left;

    ctx.font = "700 12px Rajdhani";
    ctx.fillStyle = accent;
    if (data.kicker) Caps(ctx, Fit(ctx, data.kicker.toUpperCase(), max), left, y + 14, 1.8);

    ctx.font = "800 26px Orbitron";
    ctx.fillStyle = C.text;
    ctx.fillText(Fit(ctx, (data.title || data.teamName).toUpperCase(), max), left, y + 42);

    let x = left;

    if (data.subtitle) {
        ctx.font = "600 14px Rajdhani";
        ctx.fillStyle = C.soft;
        ctx.fillText(Fit(ctx, data.subtitle, max), left, y + 62);
        x = -1;
    }

    if (x >= 0) {
        // Erst messen, dann zeichnen: nur was in die Breite passt, wird gezeichnet.
        ctx.font = "700 12px Rajdhani";

        for (const chip of FitChips(data.chips, max, (text) => PillWidth(ctx, text, 12), (text, width) => Fit(ctx, text, width))) x += Pill(ctx, chip.text, x, y + 52, chip.accent ? accent : null, 12) + 6;
    }

    return y + size + 16;
}

import path from "path";
import { Image, SKRSContext2D, createCanvas, loadImage } from "@napi-rs/canvas";
import { RegisterFonts } from "./RankCard";
import { Alpha, Caps, Cover, Fit, Logo, Round } from "./CardKit";
import { SafeText } from "../utils/safetext";
import { RankIconFile } from "../constants/RankCard";
import { GALLERY_ROOT } from "../constants/Gallery";
import { RANK_MODES, RankFromMMR, RankMode } from "../constants/RankTable";
import { RankFromMMR as TeamRank, RankText } from "../constants/Prime";

/**
 * Die Willkommenskarte für einen neuen Spieler im Team (J-0072, design/J-0072 Variante D): Logo, Teamname, Spieler,
 * je Modus eine Kachel mit Peak und Rang-Symbol und dazu „Dein Team-MMR“ (J-0074: der Wert nach der Team-Rechnung, nicht ein fester Schnitt). Gezeichnet wie TeamCard, 1000 × 360 px mit
 * Faktor 2, als WebP. Lädt nichts aus dem Netz, außer ein Logo oder Avatar kommt als Adresse (dann mit kurzer Frist).
 */

export const WELCOME_CARD_SCALE = 2;

const WIDTH = 1000;
const HEIGHT = 360;
const FALLBACK_COLOR = "#00afff";
const LOAD_TIMEOUT = 2000;
const DEFAULT_BACKGROUND = path.join(GALLERY_ROOT, "privacy", "RL Card background.webp");
const NUMBER = new Intl.NumberFormat("de-DE");

export type PeakState = "nicht gefragt" | "nicht eingetragen" | "ausstehend";
export type PeakValue = number | PeakState;

export interface ITeamWelcomeData {
    teamName: string;
    /** Logo als Bild oder Adresse. Fehlt es oder lädt nicht: die Anfangsbuchstaben. */
    logo?: Buffer | string | null;
    /** Teamfarbe „#rrggbb“, sonst #00afff. */
    color?: string | null;
    playerName: string;
    avatar?: Buffer | string | null;
    /** Immer „Spieler“, wenn nichts anderes gesetzt ist. */
    position?: string;
    peaks: Record<RankMode, PeakValue>;
    /** J-0074: der Wert nach der Team-Rechnung (TeamService.Value). Die Karte rechnet nie selbst. null oder fehlt: „—“. */
    value?: number | null;
    /** J-0074: Modi, die in diese Rechnung eingehen (UsedSlots). Alle anderen zeigt die Karte als „nicht gewertet“. Fehlt es: alle zählen. */
    counted?: readonly RankMode[];
    /** Eigener Hintergrund (fertige Daten). Fehlt er: der Standard des Bots. */
    background?: Buffer | null;
    /** Fuß links, zum Beispiel der Servername. */
    guildName?: string;
    /** Fuß rechts. Ohne Angabe: heute (Europe/Berlin). */
    date?: Date;
}

const isNumber = (value: PeakValue): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

const Counted = (data: ITeamWelcomeData, mode: RankMode): boolean => !data.counted || data.counted.includes(mode);

/** Der Team-Wert, wenn er eine gültige Zahl ist, sonst null. */
function TeamValue(data: ITeamWelcomeData): number | null {
    return typeof data.value === "number" && Number.isFinite(data.value) && data.value > 0 ? Math.round(data.value) : null;
}

function Safe(color: string | null | undefined): string {
    return color && /^#[0-9a-f]{6}$/i.test(color) ? color : FALLBACK_COLOR;
}

function Today(date: Date): string {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(date).map((part) => [part.type, part.value]));

    return `${parts.day}.${parts.month}.${parts.year}`;
}

function Rank(mode: RankMode, mmr: number): string {
    return RankFromMMR(mode, mmr).name;
}

/** Der Rang zum Team-Wert, wie in der Team-Übersicht (Prime.RankFromMMR). */
function TeamRankText(value: number): string {
    const rank = TeamRank(value);

    return RankText(rank.tier, rank.division);
}

/** Alt-Text: alle Werte mit Rang, die nicht gezeigten mit Grund. */
export function TeamWelcomeAlt(data: ITeamWelcomeData): string {
    const position = (data.position ?? "Spieler").toLowerCase() === "spieler" ? "Spieler" : data.position;
    const head = `Willkommenskarte: ${data.playerName} ist jetzt ${position} im Team ${data.teamName}${data.guildName ? ` auf ${data.guildName}` : ""}.`;
    const given = RANK_MODES.filter((mode) => isNumber(data.peaks[mode])).map((mode) => `${mode} ${NUMBER.format(Math.round(data.peaks[mode] as number))} (${Rank(mode, data.peaks[mode] as number)})`);
    const missing = RANK_MODES.filter((mode) => !isNumber(data.peaks[mode])).map((mode) => `${mode} ${typeof data.peaks[mode] === "string" ? data.peaks[mode] : "ausstehend"}`);
    const value = TeamValue(data);
    const parts = [head];

    const ignored = RANK_MODES.filter((mode) => isNumber(data.peaks[mode]) && !Counted(data, mode));

    if (given.length) parts.push(`Peaks: ${given.join(", ")}.`);
    if (ignored.length) parts.push(`Nicht gewertet: ${ignored.join(", ")}.`);
    if (missing.length) parts.push(`${missing.join(", ")}.`);

    parts.push(value === null ? "Team-MMR nicht ermittelbar." : `Dein Team-MMR ${NUMBER.format(value)} (${TeamRankText(value)}).`);

    return parts.join(" ").slice(0, 1000);
}

/** Der Begleittext über dem Bild. Pingt nie: Namen sind escaped, die Nachricht schickt der Aufrufer mit parse: []. */
export function TeamWelcomeText(data: ITeamWelcomeData): string {
    const team = data.teamName.length > 40 ? `${data.teamName.slice(0, 39)}…` : data.teamName;

    return `Willkommen im Team **${SafeText(team)}**, ${SafeText(data.playerName)}.`;
}

function Timed<T>(promise: Promise<T>): Promise<T | null> {
    return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), LOAD_TIMEOUT).unref())]).catch(() => null);
}

async function Load(source: Buffer | string | null | undefined): Promise<Image | null> {
    if (!source) return null;
    if (typeof source !== "string") return Logo(source);

    return Timed(loadImage(source));
}

const files = new Map<string, Promise<Image | null>>();

function FileImage(file: string): Promise<Image | null> {
    let image = files.get(file);

    if (!image) {
        image = loadImage(file).catch(() => null);
        files.set(file, image);
    }

    return image;
}

function Initials(name: string): string {
    const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? words.slice(0, 2).map((word) => [...word][0]).join("") : [...(words[0] ?? name)].slice(0, 2).join("");

    return letters.toUpperCase() || "?";
}

function DrawTile(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, kind: "wert" | "nicht" | "leer", avg: boolean, color: string): void {
    Round(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 10);
    ctx.fillStyle = avg ? Alpha(color, 0.14) : kind === "nicht" ? "rgba(0,0,0,0)" : "rgba(255,255,255,0.05)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = avg ? Alpha(color, 0.45) : kind === "nicht" ? "rgba(255,255,255,0.28)" : kind === "leer" ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.08)";
    ctx.setLineDash(kind === "leer" ? [5, 4] : kind === "nicht" ? [1.5, 3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
}

async function Badge(ctx: SKRSContext2D, tier: number, x: number, y: number, size: number): Promise<void> {
    const image = await FileImage(RankIconFile(tier));

    if (!image) return;

    const scale = size / Math.max(image.width, image.height);

    ctx.drawImage(image, x + (size - image.width * scale) / 2, y + (size - image.height * scale) / 2, image.width * scale, image.height * scale);
}

export async function RenderTeamWelcomeCard(data: ITeamWelcomeData): Promise<Buffer> {
    await RegisterFonts();

    const color = Safe(data.color);
    const canvas = createCanvas(WIDTH * WELCOME_CARD_SCALE, HEIGHT * WELCOME_CARD_SCALE);
    const ctx = canvas.getContext("2d");

    ctx.scale(WELCOME_CARD_SCALE, WELCOME_CARD_SCALE);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";

    // Grund, Hintergrund (immer abgedunkelt), Schein in der Teamfarbe, Hauch Rot, feine Zeilen.
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const backdrop = data.background ? await Logo(data.background) : null;
    const picture = backdrop ?? (await FileImage(DEFAULT_BACKGROUND));

    if (picture) {
        Cover(ctx, picture, WIDTH, HEIGHT);
        ctx.fillStyle = "rgba(5,8,12,0.72)";
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }

    const glow = ctx.createRadialGradient(WIDTH * 0.92, -HEIGHT * 0.08, 0, WIDTH * 0.92, -HEIGHT * 0.08, 520);

    glow.addColorStop(0, Alpha(color, 0.3));
    glow.addColorStop(1, Alpha(color, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const red = ctx.createRadialGradient(0, HEIGHT, 0, 0, HEIGHT, 420);

    red.addColorStop(0, "rgba(255,30,45,0.10)");
    red.addColorStop(1, "rgba(255,30,45,0)");
    ctx.fillStyle = red;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = "rgba(255,255,255,0.025)";

    for (let y = 0; y < HEIGHT; y += 4) ctx.fillRect(0, y, WIDTH, 1);

    ctx.strokeStyle = Alpha(color, 0.45);
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, WIDTH - 1, HEIGHT - 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 7, HEIGHT);

    // Logo
    const logo = await Load(data.logo);

    ctx.save();
    Round(ctx, 44, 110, 140, 140, 18);
    ctx.clip();

    if (logo) {
        ctx.translate(44, 110);
        Cover(ctx, logo, 140, 140);
    } else {
        ctx.fillStyle = "#121a24";
        ctx.fillRect(44, 110, 140, 140);
        ctx.fillStyle = "#f2f4f7";
        ctx.font = "700 34px Orbitron";
        ctx.textAlign = "center";
        ctx.fillText(Initials(data.teamName), 114, 192);
        ctx.textAlign = "left";
    }

    ctx.restore();

    // Kopf: Zeile, Teamname, Spieler, Rolle
    const left = 210;

    ctx.fillStyle = "#c9d1dc";
    ctx.font = "700 15px Rajdhani";
    Caps(ctx, "Willkommen im Team", left, 49, 3);

    ctx.fillStyle = "#f2f4f7";
    ctx.font = "800 44px Oxanium";
    ctx.fillText(Fit(ctx, data.teamName, 740), left, 94);

    let nameX = left;
    const avatar = await Load(data.avatar);

    if (avatar) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(left + 17, 127, 17, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(avatar, left, 110, 34, 34);
        ctx.restore();
        nameX = left + 46;
    }

    ctx.fillStyle = "#f2f4f7";
    ctx.font = "600 28px Oxanium";
    ctx.fillText(Fit(ctx, data.playerName, 740 - (nameX - left)), nameX, 136);

    const waiting = RANK_MODES.some((mode) => data.peaks[mode] === "ausstehend");
    const chips = [{ text: data.position ?? "Spieler", warte: false }, ...(waiting ? [{ text: "Peaks ausstehend", warte: true }] : [])];
    let chipX = left;

    ctx.font = "700 13px Rajdhani";

    for (const chip of chips) {
        const text = chip.text.toUpperCase();
        const width = [...text].reduce((sum, char) => sum + ctx.measureText(char).width + 2, -2) + 26;

        Round(ctx, chipX + 0.5, 154.5, width - 1, 25, 12.5);
        ctx.fillStyle = chip.warte ? "rgba(255,255,255,0.06)" : Alpha(color, 0.14);
        ctx.fill();
        ctx.strokeStyle = chip.warte ? "rgba(255,255,255,0.18)" : Alpha(color, 0.35);
        ctx.stroke();
        ctx.fillStyle = "#c9d1dc";
        Caps(ctx, text, chipX + 13, 172, 2);
        chipX += width + 10;
    }

    // Kacheln: 1v1, 2v2, 3v3, Dein Team-MMR
    const value = TeamValue(data);
    const tiles = [
        ...RANK_MODES.map((mode) => ({ label: mode as string, mode, value: data.peaks[mode], avg: false, ignored: !Counted(data, mode) })),
        { label: "Dein Team-MMR", mode: "3v3" as RankMode, value: (value ?? "nicht ermittelbar") as PeakValue, avg: true, ignored: false },
    ];

    for (const [index, tile] of tiles.entries()) {
        const x = left + index * 188;
        const y = 196;
        const given = isNumber(tile.value);
        const kind = given ? "wert" : tile.value === "ausstehend" ? "leer" : "nicht";

        DrawTile(ctx, x, y, 176, 100, kind, tile.avg, color);

        ctx.font = tile.avg ? "700 13px Rajdhani" : "700 15px Rajdhani";
        ctx.fillStyle = "#a8b0bc";
        Caps(ctx, tile.avg ? Fit(ctx, tile.label, 112) : tile.label, x + 14, y + 25, tile.avg ? 1 : 2);

        ctx.font = "700 34px Orbitron";
        ctx.fillStyle = given ? (tile.ignored ? "#7d8695" : "#f2f4f7") : "#a8b0bc";
        ctx.fillText(given ? NUMBER.format(Math.round(tile.value as number)) : "—", x + 14, y + 66);

        ctx.font = "600 13px Rajdhani";
        ctx.fillStyle = "#a8b0bc";

        if (given) {
            const rank = tile.avg ? TeamRank(tile.value as number) : RankFromMMR(tile.mode, tile.value as number);

            ctx.globalAlpha = tile.ignored ? 0.4 : 1;
            await Badge(ctx, rank.tier, x + 176 - 10 - 44, y + 6, 44);
            ctx.globalAlpha = 1;
            ctx.fillText(Fit(ctx, tile.ignored ? "nicht gewertet" : tile.avg ? RankText(rank.tier, (rank as { division: string | null }).division) : (rank as { name: string }).name, 148), x + 14, y + 88);
        } else {
            ctx.fillText(String(tile.value), x + 14, y + 88);
        }
    }

    // Fuß
    ctx.font = "600 16px Rajdhani";
    ctx.fillStyle = "#a8b0bc";
    ctx.textAlign = "right";
    ctx.fillText(Today(data.date ?? new Date()), WIDTH - 44, 334);
    ctx.textAlign = "left";
    ctx.fillText(Fit(ctx, data.guildName ?? "RL Nexus", 560), left, 334);

    return canvas.encode("webp", 90);
}

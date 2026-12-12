import { SKRSContext2D, createCanvas } from "@napi-rs/canvas";
import { RegisterFonts } from "./RankCard";
import { Load } from "./WelcomeCard";
import { MOVE_MAX_DOTS } from "../constants/TeamMove";

/**
 * Team Move (J-0038, Entwurf D „HUD-Karte“): das Bild über der Teamauswahl und
 * der Team-Anfrage. Dunkler Grund mit Gitter, rote Eckwinkel, links der
 * Wartende mit Avatar, ein gestrichelter Pfeil, rechts die Kachel des Teams.
 * Gezeichnet wie Rang-, Welcome- und Team-Karte, doppelt so fein. Siehe docs/Teams.md.
 */

const W = 1000;
const H = 300;
const SCALE = 2;
const RED = "#ff1e2d";

export interface IMoveCardInput {
    /** Die Zeile oben links, etwa „Team Move · Warteraum“. */
    kicker: string;
    /** Name des Wartenden. */
    userName: string;
    /** Sein Avatar; null oder nicht ladbar: der erste Buchstabe. */
    avatarUrl: string | null;
    /** In der Kachel: der Teamname oder „Team wählen“. */
    title: string;
    /** Darunter: „3 im Voice“ oder „unten im Menü“. */
    subtitle: string;
    /** Grüne Punkte für die Anwesenden, höchstens MOVE_MAX_DOTS. */
    dots: number;
}

/** Schrift und Größe so lange verkleinern, bis der Text in maxWidth passt; zuletzt mit „…“. */
function Fit(ctx: SKRSContext2D, text: string, maxWidth: number, font: (size: number) => string, size: number): string {
    let current = size;

    ctx.font = font(current);

    while (ctx.measureText(text).width > maxWidth && current > 16) {
        current -= 2;
        ctx.font = font(current);
    }

    let shown = text;

    while (shown.length > 1 && ctx.measureText(shown).width > maxWidth) shown = `${shown.slice(0, -2).trimEnd()}…`;

    return shown;
}

function Frame(ctx: SKRSContext2D): void {
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createLinearGradient(0, 0, W, H);

    glow.addColorStop(0, "rgba(255,30,45,0.05)");
    glow.addColorStop(1, "rgba(255,30,45,0.30)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(255,255,255,0.04)";
    ctx.lineWidth = 1;

    for (let x = 0; x < W; x += 30) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
    }

    ctx.strokeStyle = RED;
    ctx.lineWidth = 3;

    for (const [px, py, dx, dy] of [[16, 16, 1, 1], [W - 16, 16, -1, 1], [16, H - 16, 1, -1], [W - 16, H - 16, -1, -1]] as const) {
        ctx.beginPath();
        ctx.moveTo(px + dx * 34, py);
        ctx.lineTo(px, py);
        ctx.lineTo(px, py + dy * 34);
        ctx.stroke();
    }
}

async function Avatar(ctx: SKRSContext2D, cx: number, cy: number, r: number, name: string, url: string | null): Promise<void> {
    const image = await Load(url);

    ctx.fillStyle = "#1b1e27";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    if (image) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(image, cx - r, cy - r, r * 2, r * 2);
        ctx.restore();
    } else {
        ctx.fillStyle = "#fff";
        ctx.font = `700 ${r}px Oxanium, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText([...name][0]?.toUpperCase() ?? "?", cx, cy + r * 0.35);
        ctx.textAlign = "left";
    }

    ctx.strokeStyle = "#8a8f9c";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
}

function Arrow(ctx: SKRSContext2D, from: number, to: number, y: number): void {
    ctx.strokeStyle = RED;
    ctx.lineWidth = 5;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.moveTo(from, y);
    ctx.lineTo(to - 14, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(to - 26, y - 16);
    ctx.lineTo(to, y);
    ctx.lineTo(to - 26, y + 16);
    ctx.stroke();
}

/** Das Bild als PNG. Wirft bei einem Fehler - der Aufrufer sendet dann die Karte ohne Bild. */
export async function RenderMoveCard(input: IMoveCardInput): Promise<Buffer> {
    await RegisterFonts();

    const canvas = createCanvas(W * SCALE, H * SCALE);
    const ctx = canvas.getContext("2d");

    ctx.scale(SCALE, SCALE);
    Frame(ctx);

    ctx.fillStyle = "#ff5060";
    ctx.font = "700 20px Oxanium, sans-serif";
    ctx.fillText(Fit(ctx, input.kicker.toUpperCase(), W - 88, (size) => `700 ${size}px Oxanium, sans-serif`, 20), 44, 58);

    await Avatar(ctx, 150, 170, 62, input.userName, input.avatarUrl);

    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.fillText(Fit(ctx, input.userName, 220, (size) => `700 ${size}px Oxanium, sans-serif`, 26), 150, 262);

    Arrow(ctx, 250, 690, 170);

    // Die Kachel des Teams.
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.strokeStyle = RED;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(710, 108, 236, 124, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#fff";
    ctx.fillText(Fit(ctx, input.title, 212, (size) => `700 ${size}px Oxanium, sans-serif`, 32), 828, 160);
    ctx.fillStyle = "#b5bac1";
    ctx.fillText(Fit(ctx, input.subtitle, 212, (size) => `600 ${size}px Rajdhani, sans-serif`, 18), 828, 190);

    const dots = Math.max(0, Math.min(MOVE_MAX_DOTS, Math.floor(input.dots)));

    for (let index = 0; index < dots; index++) {
        ctx.fillStyle = "#23a55a";
        ctx.beginPath();
        ctx.arc(828 - (dots - 1) * 12 + index * 24, 212, 6, 0, Math.PI * 2);
        ctx.fill();
    }

    return canvas.toBuffer("image/png");
}

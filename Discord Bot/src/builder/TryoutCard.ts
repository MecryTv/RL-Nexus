import { SKRSContext2D, createCanvas } from "@napi-rs/canvas";
import { RegisterFonts } from "./RankCard";
import { Load } from "./WelcomeCard";

/**
 * Tryouts (J-0044, Entwurf „Banner-Karte“): das Banner über der Kanal- und der Thread-Nachricht.
 * Dunkler Grund mit Schraffur und Farbglühen oben rechts, links Zeile, Titel und Untertitel;
 * in der Kanal-Nachricht rechts die Zahl der aktiven Tryouts, in der Thread-Nachricht links der
 * Avatar der Person. Gezeichnet wie die Karte von Team Move, doppelt so fein.
 */

export const W = 1000;
export const H = 312;
export const SCALE = 2;

export interface ITryoutBannerInput {
    /** Die kleine Zeile oben, etwa „Team · Probetraining“. */
    kicker: string;
    title: string;
    subtitle: string;
    /** "#rrggbb". */
    accent: string;
    /** Rechts die Zahl mit „aktiv“; null: keine. */
    count: number | null;
    /** Links der runde Avatar; null: keiner. url null oder nicht ladbar: der erste Buchstabe. */
    avatar: { name: string; url: string | null } | null;
    /** Rechts ein kleiner Block (Thread-Banner: Zahl und Beschriftung, „6 / Tag“; note ungenutzt); fehlt oder null: keiner. Das Kanal-Banner ignoriert ihn. */
    side?: { label: string; value: string; note: string | null } | null;
    /** Untertitel aus Name und festem Rest („ · 3 Teams“): gekürzt wird nur der Name, der Rest bleibt sichtbar. Ersetzt subtitle beim Zeichnen. */
    subtitleParts?: { name: string; rest: string };
}

/**
 * Zeichen (Codepoint-Bereiche), die Rajdhani und Oxanium gemeinsam darstellen können (aus der cmap der
 * Schriftdateien, alle Schnitte des Banners). Alles andere würde als Kästchen gezeichnet. CheckTryout
 * vergleicht diese Liste mit den Schriftdateien.
 */
export const BANNER_GLYPHS: ReadonlyArray<readonly [number, number]> = [
    [0x20, 0x7e], [0xa0, 0xa3], [0xa5, 0xa9], [0xab, 0xab], [0xae, 0xb1], [0xb4, 0xb4], [0xb6, 0xb8], [0xbb, 0xbb], [0xbf, 0x107],
    [0x10c, 0x113], [0x116, 0x11b], [0x11e, 0x11f], [0x122, 0x123], [0x12a, 0x12b], [0x12e, 0x131], [0x136, 0x137], [0x139, 0x13e],
    [0x141, 0x148], [0x14c, 0x14d], [0x150, 0x15b], [0x15e, 0x165], [0x16a, 0x16b], [0x16e, 0x173], [0x178, 0x17e], [0x192, 0x192],
    [0x218, 0x219], [0x2c6, 0x2c7], [0x2c9, 0x2c9], [0x2d8, 0x2dd], [0x1e9e, 0x1e9e], [0x2013, 0x2014], [0x2018, 0x201a],
    [0x201c, 0x201e], [0x2020, 0x2022], [0x2026, 0x2026], [0x2030, 0x2030], [0x2039, 0x203a], [0x2044, 0x2044], [0x20ac, 0x20ac],
    [0x2122, 0x2122], [0x2126, 0x2126], [0x2202, 0x2202], [0x2206, 0x2206], [0x2212, 0x2212], [0x2248, 0x2248], [0x2260, 0x2260],
    [0x2264, 0x2265],
];

function HasGlyph(code: number): boolean {
    return BANNER_GLYPHS.some(([from, to]) => code >= from && code <= to);
}

/**
 * Der Name, wie er ins Bild gezeichnet wird (Alt-Text und Texte bleiben unverändert): erst NFKC (𝓡𝓛 → RL,
 * 𝕏 → X, Vollbreite → normal), dann ohne Emoji, Variation Selectors, ZWJ, Flaggen-Buchstaben und Keycap-Rahmen,
 * dann ohne alles, was die Banner-Schriften nicht zeichnen können; Leerzeichen bereinigt; leer: „Server“.
 */
export function BannerName(name: string): string {
    const clean = Array.from(
        name
            .normalize("NFKC")
            .replace(/[\p{Extended_Pictographic}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}]/gu, "")
            .replace(/\s+/g, " "),
    )
        .filter((char) => HasGlyph(char.codePointAt(0) as number))
        .join("")
        .replace(/\s+/g, " ")
        .trim();

    return clean || "Server";
}

/** Wie Fit, aber nur der Name wird mit „…“ gekürzt; der Rest steht immer vollständig dahinter. */
export function FitParts(ctx: SKRSContext2D, name: string, rest: string, maxWidth: number, font: (size: number) => string, size: number, min = 14): string {
    let current = size;

    ctx.font = font(current);

    while (ctx.measureText(name + rest).width > maxWidth && current > min) {
        current -= 2;
        ctx.font = font(current);
    }

    const room = maxWidth - ctx.measureText(rest).width;
    let shown = name;

    while (Array.from(shown).length > 1 && ctx.measureText(shown).width > room) shown = `${Array.from(shown).slice(0, -2).join("").trimEnd()}…`;

    return shown + rest;
}

/** Schrift so lange verkleinern, bis der Text in maxWidth passt; zuletzt mit „…“. */
export function Fit(ctx: SKRSContext2D, text: string, maxWidth: number, font: (size: number) => string, size: number, min = 14): string {
    let current = size;

    ctx.font = font(current);

    while (ctx.measureText(text).width > maxWidth && current > min) {
        current -= 2;
        ctx.font = font(current);
    }

    let shown = text;

    while (Array.from(shown).length > 1 && ctx.measureText(shown).width > maxWidth) shown = `${Array.from(shown).slice(0, -2).join("").trimEnd()}…`;

    return shown;
}

export function Rgb(hex: string): [number, number, number] {
    const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#ff1e2d";

    return [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
}

export function Frame(ctx: SKRSContext2D, accent: string): void {
    const [r, g, b] = Rgb(accent);
    const base = ctx.createLinearGradient(0, 0, W, H);

    // C2: dunkelblauer Grund, rechts unten ein Hauch der Akzentfarbe (rot im Kanal, blau im Thread).
    const tint = (from: number, to: number): number => Math.round(from + (to - from) * 0.18);

    base.addColorStop(0, "#0b0f16");
    base.addColorStop(0.45, "#0e121b");
    base.addColorStop(1, `rgb(${tint(14, r)},${tint(18, g)},${tint(27, b)})`);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W * 0.85, 0, 0, W * 0.85, 0, 460);

    glow.addColorStop(0, `rgba(${r},${g},${b},0.55)`);
    glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(255,255,255,0.025)";
    ctx.lineWidth = 2;

    for (let x = -H; x < W; x += 24) {
        ctx.beginPath();
        ctx.moveTo(x, H);
        ctx.lineTo(x + H * 0.47, 0);
        ctx.stroke();
    }

    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);
}

export async function Avatar(ctx: SKRSContext2D, cx: number, cy: number, r: number, name: string, url: string | null): Promise<void> {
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
        ctx.font = `800 ${r}px Oxanium, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText([...name][0]?.toUpperCase() ?? "?", cx, cy + r * 0.35);
        ctx.textAlign = "left";
    }

    ctx.strokeStyle = "#8a8f9c";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
}

/**
 * Das Banner der Kanal-Nachricht als PNG (Zahl der aktiven Tryouts rechts). Das Banner der
 * Thread-Nachricht zeichnet TryoutThreadBanner.ts - ein anderes Aussehen ersetzt nur diese Datei.
 * Wirft bei einem Fehler - der Aufrufer sendet dann die Nachricht ohne Bild. */
export async function RenderTryoutBanner(input: ITryoutBannerInput): Promise<Buffer> {
    await RegisterFonts();

    const canvas = createCanvas(W * SCALE, H * SCALE);
    const ctx = canvas.getContext("2d");

    ctx.scale(SCALE, SCALE);
    Frame(ctx, input.accent);

    const left = input.avatar ? 190 : 48;
    const right = input.count !== null ? 240 : 48;
    const room = W - left - right;

    if (input.avatar) await Avatar(ctx, 98, H / 2, 62, input.avatar.name, input.avatar.url);

    ctx.textAlign = "left";
    ctx.fillStyle = "#ff5a66";
    ctx.fillStyle = `rgb(${Rgb(input.accent).join(",")})`;
    ctx.fillText(Fit(ctx, input.kicker.toUpperCase(), room, (size) => `700 ${size}px Rajdhani, sans-serif`, 22), left, 96);

    ctx.fillStyle = "#fff";
    ctx.fillText(Fit(ctx, input.title, room, (size) => `800 ${size}px Oxanium, sans-serif`, 64, 28), left, 168);

    ctx.fillStyle = "#c9cfd9";
    const subtitleFont = (size: number) => `600 ${size}px Rajdhani, sans-serif`;

    ctx.fillText(input.subtitleParts ? FitParts(ctx, BannerName(input.subtitleParts.name), input.subtitleParts.rest, room, subtitleFont, 30) : Fit(ctx, input.subtitle, room, subtitleFont, 30), left, 220);

    if (input.count !== null) {
        ctx.textAlign = "center";
        ctx.fillStyle = "#fff";
        ctx.fillText(Fit(ctx, String(Math.max(0, Math.floor(input.count))), 170, (size) => `800 ${size}px Oxanium, sans-serif`, 76, 30), W - 130, 168);
        ctx.fillStyle = "#a8b0bc";
        ctx.font = "600 22px Rajdhani, sans-serif";
        ctx.fillText("AKTIV", W - 130, 206);
        ctx.textAlign = "left";
    }

    return canvas.toBuffer("image/png");
}

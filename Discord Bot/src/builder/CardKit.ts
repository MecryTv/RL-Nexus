import { Image, SKRSContext2D, loadImage } from "@napi-rs/canvas";

/**
 * Gemeinsame Zeichenhelfer der Bildkarten im Stil der Abmeldungen (AbsenceCard, TeamInfoCard): Kürzen, Umbrechen,
 * gesperrte Großbuchstaben, runde Flächen, Logo laden. Lädt nichts aus dem Netz.
 */

export function Fit(ctx: SKRSContext2D, text: string, max: number): string {
    if (ctx.measureText(text).width <= max) return text;

    let cut = text;

    while (cut.length > 1 && ctx.measureText(`${cut}…`).width > max) cut = cut.slice(0, -1);

    return `${cut}…`;
}

/** Bricht in höchstens limit Zeilen um, die letzte mit „…“. */
export function Wrap(ctx: SKRSContext2D, text: string, max: number, limit: number): string[] {
    const lines: string[] = [];
    let line = "";

    for (const word of text.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;

        if (ctx.measureText(next).width <= max) {
            line = next;
            continue;
        }

        if (line) lines.push(line);
        line = word;

        if (lines.length === limit) break;
    }

    if (line && lines.length < limit) lines.push(line);
    if (lines.length === limit && text.length > lines.join(" ").length) lines[limit - 1] = Fit(ctx, `${lines[limit - 1]}…`, max);

    return lines.map((entry) => Fit(ctx, entry, max));
}

export function Caps(ctx: SKRSContext2D, text: string, x: number, y: number, spacing: number, align: "left" | "right" = "left"): void {
    const chars = [...text.toUpperCase()];
    const width = chars.reduce((sum, char) => sum + ctx.measureText(char).width + spacing, -spacing);
    let cursor = align === "right" ? x - width : x;

    for (const char of chars) {
        ctx.fillText(char, cursor, y);
        cursor += ctx.measureText(char).width + spacing;
    }
}

export function Round(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
}

export async function Logo(buffer: Buffer | null): Promise<Image | null> {
    if (!buffer) return null;

    try {
        return await loadImage(buffer);
    } catch {
        return null;
    }
}

/** "#rrggbb" mit Deckkraft als rgba(). */
export function Alpha(hex: string, alpha: number): string {
    const value = Number.parseInt(hex.slice(1), 16);

    return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

/** Füllt die Fläche mit dem Bild, so dass nichts leer bleibt (zuschneiden statt verzerren). */
export function Cover(ctx: SKRSContext2D, image: Image, width: number, height: number): void {
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;

    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
}

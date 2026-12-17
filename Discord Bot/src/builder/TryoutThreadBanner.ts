import { createCanvas } from "@napi-rs/canvas";
import { RegisterFonts } from "./RankCard";
import { Avatar, Fit, Frame, H, ITryoutBannerInput, Rgb, SCALE, W } from "./TryoutCard";

/**
 * Das Banner der Thread-Nachricht (J-0044). Bewusst eine eigene Datei: Das Aussehen lässt sich
 * hier austauschen, ohne Daten, Pings, Platzhalter oder den Dienst anzufassen. Der Vertrag bleibt
 * RenderTryoutThreadBanner(ITryoutBannerInput) → PNG; TryoutService nimmt jede Funktion mit
 * dieser Form (zweiter Konstruktor-Parameter). Wirft bei einem Fehler - der Aufrufer sendet
 * dann die Nachricht ohne Bild.
 *
 * input.avatar (null: aus) trägt Name und Bild der Person, input.count ist hier immer null.
 * Aktuell: Avatar links, darüber die Zeile, Titel und Untertitel.
 */
export async function RenderTryoutThreadBanner(input: ITryoutBannerInput): Promise<Buffer> {
    await RegisterFonts();

    const canvas = createCanvas(W * SCALE, H * SCALE);
    const ctx = canvas.getContext("2d");

    ctx.scale(SCALE, SCALE);
    Frame(ctx, input.accent);

    const left = input.avatar ? 190 : 48;
    const room = W - left - 48;

    if (input.avatar) await Avatar(ctx, 98, H / 2, 62, input.avatar.name, input.avatar.url);

    ctx.textAlign = "left";
    ctx.fillStyle = `rgb(${Rgb(input.accent).join(",")})`;
    ctx.fillText(Fit(ctx, input.kicker.toUpperCase(), room, (size) => `700 ${size}px Rajdhani, sans-serif`, 22), left, 96);

    ctx.fillStyle = "#fff";
    ctx.fillText(Fit(ctx, input.title, room, (size) => `800 ${size}px Oxanium, sans-serif`, 64, 28), left, 168);

    ctx.fillStyle = "#c9cfd9";
    ctx.fillText(Fit(ctx, input.subtitle, room, (size) => `600 ${size}px Rajdhani, sans-serif`, 30), left, 220);

    return canvas.toBuffer("image/png");
}

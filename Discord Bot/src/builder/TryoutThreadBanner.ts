import { createCanvas } from "@napi-rs/canvas";
import { RegisterFonts } from "./RankCard";
import { Avatar, Fit, Frame, H, ITryoutBannerInput, Rgb, SCALE, W } from "./TryoutCard";

/**
 * Das Banner der Thread-Nachricht (J-0044), Entwurf C2 „kompakt“ (docs/design/tryout-nachrichten-c2.html).
 * Bewusst eine eigene Datei: Das Aussehen lässt sich hier austauschen, ohne Daten, Pings,
 * Platzhalter oder den Dienst anzufassen. Der Vertrag bleibt RenderTryoutThreadBanner(ITryoutBannerInput)
 * → PNG; TryoutService nimmt jede Funktion mit dieser Form (dritter Konstruktor-Parameter).
 * Wirft bei einem Fehler - der Aufrufer sendet dann die Nachricht ohne Bild.
 *
 * Links der große Avatar mit Ring in der Akzentfarbe (input.avatar; null: aus), daneben die Kopfzeile
 * („Tryout seit …“, Großbuchstaben), der Name (Titel, wie er ist) und das Team (Untertitel). Rechts die Zahl
 * input.side.value mit input.side.label darunter („TAG 6“); fehlt der Block, wird der Platz dem Text gegeben.
 */
export async function RenderTryoutThreadBanner(input: ITryoutBannerInput): Promise<Buffer> {
    await RegisterFonts();

    const canvas = createCanvas(W * SCALE, H * SCALE);
    const ctx = canvas.getContext("2d");
    const [r, g, b] = Rgb(input.accent);

    ctx.scale(SCALE, SCALE);
    Frame(ctx, input.accent);

    const radius = 84;
    const left = input.avatar ? 2 * radius + 78 : 48;
    const right = input.side ? 240 : 48;
    const room = W - left - right;

    if (input.avatar) {
        const cx = 48 + radius + 6;
        const cy = H / 2;

        await Avatar(ctx, cx, cy, radius, input.avatar.name, input.avatar.url);

        // Ring in der Akzentfarbe und ein heller Hof darum.
        ctx.strokeStyle = `rgba(${r},${g},${b},0.18)`;
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();
    }

    ctx.textAlign = "left";
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillText(Fit(ctx, input.kicker.toUpperCase(), room, (size) => `700 ${size}px Rajdhani, sans-serif`, 22), left, 108);

    ctx.fillStyle = "#fff";
    ctx.fillText(Fit(ctx, input.title, room, (size) => `800 ${size}px Oxanium, sans-serif`, 72, 30), left, 184);

    ctx.fillStyle = "#c9cfd9";
    ctx.fillText(Fit(ctx, input.subtitle, room, (size) => `600 ${size}px Rajdhani, sans-serif`, 32), left, 232);

    if (input.side) {
        const x = W - 130;

        ctx.textAlign = "center";
        ctx.fillStyle = "#fff";
        ctx.fillText(Fit(ctx, input.side.value, 170, (size) => `800 ${size}px Oxanium, sans-serif`, 76, 30), x, 168);
        ctx.fillStyle = "#a8b0bc";
        ctx.fillText(Fit(ctx, input.side.label.toUpperCase(), 170, (size) => `600 ${size}px Rajdhani, sans-serif`, 22), x, 206);
        ctx.textAlign = "left";
    }

    return canvas.toBuffer("image/png");
}

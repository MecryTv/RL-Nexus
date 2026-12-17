import { createCanvas } from "@napi-rs/canvas";
import { RegisterFonts } from "./RankCard";
import { Avatar, Fit, Frame, H, ITryoutBannerInput, Rgb, SCALE, W } from "./TryoutCard";

/**
 * Das Banner der Thread-Nachricht (J-0044). Bewusst eine eigene Datei: Das Aussehen lässt sich
 * hier austauschen, ohne Daten, Pings, Platzhalter oder den Dienst anzufassen. Der Vertrag bleibt
 * RenderTryoutThreadBanner(ITryoutBannerInput) → PNG; TryoutService nimmt jede Funktion mit
 * dieser Form (dritter Konstruktor-Parameter, nach Client und
 * Kanal-Zeichner). Wirft bei einem Fehler - der Aufrufer sendet dann die Nachricht ohne Bild.
 *
 * input.avatar (null: aus) trägt Name und Bild der Person, input.count ist hier immer null.
 * Aktuell (Entwurf A „Banner links“): großer Avatar links mit Ring in der Akzentfarbe, rechts davon
 * die Zeile „Probetraining · Team“, der Name und „Tryout seit <Datum>“; ganz rechts „Team“, der
 * Teamname und „Tag N“ (input.thread). Ohne input.thread: Zeile, Titel und Untertitel wie bisher.
 */
export async function RenderTryoutThreadBanner(input: ITryoutBannerInput): Promise<Buffer> {
    await RegisterFonts();

    const canvas = createCanvas(W * SCALE, H * SCALE);
    const ctx = canvas.getContext("2d");

    ctx.scale(SCALE, SCALE);
    Frame(ctx, input.accent);

    const info = input.thread;
    const [r, g, b] = Rgb(input.accent);
    const accent = `rgb(${r},${g},${b})`;
    const left = input.avatar ? (info ? 244 : 190) : 48;
    const right = info ? 250 : 48;
    const room = W - left - right;

    if (input.avatar) {
        const radius = info ? 76 : 62;
        const cx = info ? 134 : 98;

        await Avatar(ctx, cx, H / 2, radius, input.avatar.name, input.avatar.url);

        if (info) {
            ctx.strokeStyle = `rgba(${r},${g},${b},0.18)`;
            ctx.lineWidth = 8;
            ctx.beginPath();
            ctx.arc(cx, H / 2, radius + 8, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = accent;
            ctx.lineWidth = 6;
            ctx.beginPath();
            ctx.arc(cx, H / 2, radius, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    ctx.textAlign = "left";
    ctx.fillStyle = accent;
    ctx.fillText(Fit(ctx, (info ? `${input.kicker} · ${info.team}` : input.kicker).toUpperCase(), room, (size) => `700 ${size}px Rajdhani, sans-serif`, 22), left, 96);

    ctx.fillStyle = "#fff";
    ctx.fillText(Fit(ctx, (info ? info.name.toUpperCase() : input.title), room, (size) => `800 ${size}px Oxanium, sans-serif`, info ? 76 : 64, 28), left, info ? 176 : 168);

    ctx.fillStyle = "#c9cfd9";
    ctx.fillText(Fit(ctx, info ? `Tryout seit ${info.since}` : input.subtitle, room, (size) => `600 ${size}px Rajdhani, sans-serif`, 32), left, 226);

    if (info) {
        const mid = W - 48 - (right - 48) / 2;

        ctx.textAlign = "center";
        ctx.fillStyle = "#a8b0bc";
        ctx.fillText(Fit(ctx, "TEAM", right - 48, (size) => `600 ${size}px Rajdhani, sans-serif`, 22), mid, 112);
        ctx.fillStyle = "#fff";
        ctx.fillText(Fit(ctx, info.team, right - 48, (size) => `800 ${size}px Oxanium, sans-serif`, 40, 20), mid, 168);
        ctx.fillStyle = "#a8b0bc";
        ctx.fillText(Fit(ctx, `TAG ${info.day}`, right - 48, (size) => `600 ${size}px Rajdhani, sans-serif`, 22), mid, 226);
        ctx.textAlign = "left";
    }

    return canvas.toBuffer("image/png");
}

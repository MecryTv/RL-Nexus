/** Wie breit ein Text wirklich ist, damit er in seinen Kasten passt. */

const FONTS = { display: "700 100px Oxanium", label: "700 100px Rajdhani" } as const;

let context: CanvasRenderingContext2D | null = null;

/** Die größte Schrift bis `size`, mit der der Text in die Breite passt. `extra`: was daneben noch Platz braucht, in em. */
export function fitText(text: string, font: keyof typeof FONTS, size: number, width: number, extra = 0): number {
    context ??= document.createElement("canvas").getContext("2d");
    if (!context) return size;

    context.font = FONTS[font];
    const full = context.measureText(text).width;

    return full === 0 && extra === 0 ? size : Math.min(size, Math.floor(width / (full / 100 + extra)));
}

/** Die Zeitleisten der Animationen. Anteile von 0 bis 1 über die ganze Dauer, aus dem Entwurf. */

export const FX_MS = 5000;

interface IParts {
    readonly band: Element;
    readonly ray: Element;
    /** Das alte Abzeichen in zwei Hälften. */
    readonly left: Element;
    readonly right: Element;
    readonly next: Element;
    readonly text: Element;
}

const OUT = "cubic-bezier(0.2, 0.9, 0.2, 1)";
const FALL = "cubic-bezier(0.5, 0, 0.9, 0.4)";

export function playRank({ band, ray, left, right, next, text }: IParts, up: boolean): Animation[] {
    const options: KeyframeAnimationOptions = { duration: FX_MS, fill: "both" };
    const play = (element: Element, frames: Keyframe[]): Animation => element.animate(frames, options);

    const words = (x: number, y: number, from: number, to: number): Animation =>
        play(text, [
            { opacity: 0, transform: `translate(${x}px, ${y}px)` },
            { opacity: 0, transform: `translate(${x}px, ${y}px)`, offset: from, easing: OUT },
            { opacity: 1, transform: "none", offset: to },
            { opacity: 1, transform: "none", offset: 0.89 },
            { opacity: 0, offset: 0.95 },
            { opacity: 0 },
        ]);

    if (up) {
        const split = (element: Element): Animation =>
            play(element, [
                { opacity: 0, transform: "scale(0.8)" },
                { opacity: 1, transform: "none", offset: 0.13 },
                { opacity: 1, transform: "none", offset: 0.24, easing: "ease-in" },
                { opacity: 0, transform: "translateX(-260px) scale(0.7) rotate(-12deg)", offset: 0.32 },
                { opacity: 0 },
            ]);

        return [
            play(band, [
                { transform: "translate(-900px, 420px) skewY(-3deg) scale(0.5, 0.35)", opacity: 0 },
                { transform: "translate(-700px, 330px) skewY(-3deg) scale(0.6, 0.42)", opacity: 1, offset: 0.03, easing: OUT },
                { transform: "skewY(-3deg)", opacity: 1, offset: 0.14 },
                { transform: "skewY(-3deg)", opacity: 1, offset: 0.92, easing: "ease-in" },
                { transform: "skewY(-3deg) scaleY(0)" },
            ]),
            split(left),
            split(right),
            play(next, [
                { opacity: 0, transform: "scale(2.2)" },
                { opacity: 0, transform: "scale(2.2)", offset: 0.28, easing: "cubic-bezier(0.2, 1.2, 0.3, 1)" },
                { opacity: 1, transform: "none", offset: 0.4 },
                { opacity: 1, transform: "none", offset: 0.89 },
                { opacity: 0, transform: "scale(0.9)", offset: 0.95 },
                { opacity: 0 },
            ]),
            play(ray, [
                { opacity: 0, transform: "rotate(0)" },
                { opacity: 0, offset: 0.3 },
                { opacity: 1, offset: 0.42 },
                { opacity: 0.6, offset: 0.85 },
                { opacity: 0, transform: "rotate(70deg)" },
            ]),
            words(90, 0, 0.35, 0.47),
        ];
    }

    /** Das alte Abzeichen zittert und bricht auseinander. */
    const breakOff = (element: Element, shake: number, end: string, at: number): Animation =>
        play(element, [
            { opacity: 0 },
            { opacity: 1, offset: 0.1 },
            { opacity: 1, transform: "none", offset: 0.2 },
            { transform: `translateX(${-shake}px)`, offset: 0.23 },
            { transform: `translateX(${shake}px)`, offset: 0.26 },
            { opacity: 1, transform: "none", offset: 0.29, easing: FALL },
            { opacity: 0, transform: end, offset: at },
            { opacity: 0 },
        ]);

    return [
        play(band, [
            { transform: "skewY(2deg) scaleY(0)", opacity: 1 },
            { transform: "skewY(2deg)", opacity: 1, offset: 0.1, easing: "linear" },
            { transform: "skewY(2deg) translateY(14px)", opacity: 1, offset: 0.92, easing: "ease-in" },
            { transform: "skewY(2deg) translateY(420px)", opacity: 0 },
        ]),
        breakOff(left, 5, "translate(-150px, 360px) rotate(-38deg)", 0.44),
        breakOff(right, -5, "translate(170px, 380px) rotate(44deg)", 0.46),
        play(next, [
            { opacity: 0, transform: "translateY(-420px)" },
            { opacity: 0, transform: "translateY(-420px)", offset: 0.36, easing: "cubic-bezier(0.5, 0, 0.8, 0.5)" },
            { opacity: 1, transform: "none", offset: 0.48, easing: "ease-out" },
            { transform: "translateY(-22px)", offset: 0.52, easing: "ease-in" },
            { opacity: 1, transform: "none", offset: 0.56 },
            { opacity: 1, offset: 0.89 },
            { opacity: 0, offset: 0.95 },
            { opacity: 0 },
        ]),
        words(0, 40, 0.47, 0.57),
    ];
}

/** So weit läuft sie als Standbild: Das neue Abzeichen und die Schrift stehen. */
export const STILL_AT = FX_MS * 0.6;

/** Ohne Bewegung: an dieser Stelle stehen bleiben. */
export function hold(animation: Animation): Animation {
    animation.pause();
    animation.currentTime = STILL_AT;

    return animation;
}

/** Die Karte verschwindet unter der Animation und kommt am Ende wieder. */
export function playCover(card: Element, still: boolean): Animation {
    const cover = card.animate([{ opacity: 1 }, { opacity: 0, offset: 0.07 }, { opacity: 0, offset: 0.9 }, { opacity: 1 }], { duration: FX_MS, fill: "both" });

    return still ? hold(cover) : cover;
}

/** Eine Zahl hüpft und wird kurz grün oder rot. */
function bounce(element: Element | null, won: boolean): void {
    element?.animate([{ transform: "none" }, { transform: `translateY(${won ? -10 : 10}px) scale(1.08)`, color: won ? "#35e07f" : "#ff5566", offset: 0.25 }, { transform: "none" }], { duration: 1100, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}

/** Ein Abzeichen nickt oder zittert. */
function nod(element: Element | null, won: boolean): void {
    element?.animate(
        won
            ? [{ transform: "none" }, { transform: "scale(1.1)", offset: 0.3 }, { transform: "none" }]
            : [{ transform: "none" }, { transform: "translateX(-7px)", offset: 0.2 }, { transform: "translateX(6px)", offset: 0.4 }, { transform: "translateX(-4px)", offset: 0.6 }, { transform: "none" }],
        { duration: 620, easing: "ease-out" },
    );
}

/** Sieg oder Niederlage auf einer fertigen Karte. */
export function playGame(card: Element, selectors: { readonly mmr: string; readonly crest: string }, won: boolean): void {
    bounce(card.querySelector(selectors.mmr), won);
    nod(card.querySelector(selectors.crest), won);
}

/** Sieg oder Niederlage auf einer eigenen Karte: was im Studio dafür eingestellt ist und diese Playlist zeigt. */
export function playOwn(card: Element, playlist: string, won: boolean): void {
    for (const element of card.querySelectorAll<HTMLElement>(`[data-playlist="${playlist}"] > [data-motion]`)) (element.dataset.motion === "nod" ? nod : bounce)(element, won);
}

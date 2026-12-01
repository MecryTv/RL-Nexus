import type { JSX, SVGProps } from "react";

/** Symbole als Pfade im 24er-Raster, aus dem Entwurf (docs/entwurf/dashboard.html). */
const STROKE = {
    home: "M3 12l9-8 9 8M5 10v10h14V10",
    activity: "M3 12h4l3 8 4-16 3 8h4",
    overlay: "M3 4h18v14H3zM3 14h9v4",
    command: "M5 7l5 5-5 5M13 17h6",
    timer: "M12 5a8 8 0 1 1 0 16a8 8 0 0 1 0-16zM12 9v4l3 2M9 2h6",
    streams: "M3 17l6-6 4 4 8-9",
    settings: "M12 9a3 3 0 1 1 0 6a3 3 0 0 1 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2",
    search: "M11 4a7 7 0 1 1 0 14a7 7 0 0 1 0-14zM16 16l5 5",
    sidebar: "M3 4h18v16H3zM9 4v16",
    menu: "M4 7h16M4 12h16M4 17h16",
    close: "M6 6l12 12M18 6L6 18",
    check: "M5 13l4 4L19 7",
    up: "M12 20V5M6 11l6-6 6 6",
    down: "M12 4v15M6 13l6 6 6-6",
    warning: "M12 3l9 16H3zM12 10v4M12 17v.1",
    info: "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18zM12 11v5M12 8v.1",
    copy: "M9 9h11v11H9zM5 15V4h11",
    trash: "M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14",
    twitch: "M4 3h16v11l-5 5h-4l-3 3v-3H4zM11 8v4M16 8v4",
    epic: "M12 3l8 4v10l-8 4-8-4V7z",
    bot: "M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM12 4v4M9 13v2M15 13v2",
    braces: "M9 4c-3 0-2 6-5 8 3 2 2 8 5 8M15 4c3 0 2 6 5 8-3 2-2 8-5 8",
    card: "M4 5h16v13H4zM8 14h8",
    page: "M5 4h14v16H5zM9 9h6M9 13h6",
    help: "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17v.1",
    bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
    system: "M12 9a3 3 0 1 1 0 6a3 3 0 0 1 0-6zM5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14",
    flame: "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1-2.1-.2-4 2-6 .5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z",
    arrow: "M5 12h14M13 6l6 6-6 6",
    back: "M15 5l-7 7 7 7",
    plus: "M12 5v14M5 12h14",
    undo: "M8 8h7a5 5 0 0 1 0 10H9M8 8l4-4M8 8l4 4",
    redo: "M16 8H9a5 5 0 0 0 0 10h6M16 8l-4-4M16 8l-4 4",
    layers: "M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4",
    image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
    template: "M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5z",
    rank: "M12 3l3 6 6 3-6 3-3 6-3-6-6-3 6-3z",
    stats: "M5 19v-8M10 19V5M15 19v-6M20 19V8",
    text: "M5 6h14M12 6v13",
    shape: "M4 7h16v10H4z",
    eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 1 0 6a3 3 0 0 1 0-6z",
    eyeOff: "M4 4l16 16M9.5 5.4A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.8M6.2 6.9A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 4-.9",
    lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
    unlock: "M6 11h12v9H6zM9 11V7a3 3 0 0 1 5.9-.8",
    rotate: "M20 12a8 8 0 1 1-2.5-5.8M20 3v4h-4",
} as const;

/** Markenzeichen, gefüllt. */
const FILLED = {
    discord:
        "M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.058a.082.082 0 0 0 .031.056 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.128 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.363 1.225 1.993a.076.076 0 0 0 .084.029 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.055c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.029zM8.02 15.331c-1.183 0-2.157-1.086-2.157-2.419s.955-2.419 2.157-2.419c1.21 0 2.176 1.095 2.157 2.419 0 1.333-.956 2.419-2.157 2.419zm7.975 0c-1.183 0-2.157-1.086-2.157-2.419s.955-2.419 2.157-2.419c1.21 0 2.176 1.095 2.157 2.419 0 1.333-.946 2.419-2.157 2.419z",
    twitchMark: "M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714z",
} as const;

export type IconName = keyof typeof STROKE | keyof typeof FILLED;

export interface IIconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
    readonly name: IconName;
    readonly size?: number | string;
}

/** Ein Symbol, immer aria-hidden: Wo es allein steht, gehört der Name an die Schaltfläche. */
export function Icon({ name, size = 20, ...rest }: IIconProps): JSX.Element {
    const filled = name in FILLED;

    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            width={size}
            height={size}
            fill={filled ? "currentColor" : "none"}
            stroke={filled ? "none" : "currentColor"}
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
            {...rest}
        >
            <path d={filled ? FILLED[name as keyof typeof FILLED] : STROKE[name as keyof typeof STROKE]} />
        </svg>
    );
}

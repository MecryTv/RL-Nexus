import { useId, useState, type JSX, type PointerEvent } from "react";
import type { IPlaylistOverview } from "../../../shared/api";
import { signed } from "../../cards/text";
import { useWidth } from "../../components/useWidth";
import { formatTime } from "../../format";
import styles from "./MmrChart.module.scss";

/** Der MMR-Verlauf eines Streams in einer Playlist, mit Fadenkreuz. */

const HEIGHT = 250;
const PAD = { left: 52, right: 66, top: 14, bottom: 40 };

interface IPoint {
    readonly label: string;
    readonly mmr: number;
    readonly delta: number | null;
    readonly outcome: "win" | "loss" | null;
    readonly count: number;
}

const OUTCOME = { win: "Sieg", loss: "Niederlage" } as const;

function describe(point: IPoint): string {
    if (point.delta === null) return `${point.label}, ${point.mmr} MMR`;

    const what = point.outcome ? OUTCOME[point.outcome] : point.count === 1 ? "Spiel" : `${point.count} Spiele`;

    return `${point.label}, ${what} ${signed(point.delta)}, ${point.mmr} MMR`;
}

export function MmrChart({ data, playlist }: { readonly data: IPlaylistOverview; readonly playlist: string }): JSX.Element {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [hover, setHover] = useState<number | null>(null);
    const gradient = useId();
    const { games } = data.stats;

    if (games.length === 0) {
        return (
            <div ref={ref} className={styles.empty}>
                In diesem Stream noch kein {playlist} gespielt.
            </div>
        );
    }

    // Rückwärts vom letzten Wert: So endet die Linie immer genau beim Rang von jetzt oder am Ende des Streams.
    const last = data.end ?? (data.start ?? 0) + games.reduce((sum, game) => sum + game.delta, 0);
    const points: IPoint[] = [];
    let mmr = last;

    for (const game of games.toReversed()) {
        points.unshift({ label: formatTime(game.at), mmr, delta: game.delta, outcome: game.outcome, count: game.count });
        mmr -= game.delta;
    }
    points.unshift({ label: "Start", mmr, delta: null, outcome: null, count: 0 });

    const values = points.map((point) => point.mmr);
    const low = Math.min(...values) - 6;
    const high = Math.max(...values) + 6;
    const inner = Math.max(1, width - PAD.left - PAD.right);
    const x = (index: number): number => PAD.left + (index * inner) / (points.length - 1);
    const y = (value: number): number => PAD.top + ((high - value) * (HEIGHT - PAD.top - PAD.bottom)) / (high - low);
    const line = points.map((point, index) => `${x(index)} ${y(point.mmr)}`).join("L");
    const ticks = [...new Set([low, (low + high) / 2, high].map((value) => Math.round(value / 5) * 5))].filter((value) => value >= low && value <= high);
    // Je Zeit rund 70 px, sonst laufen sie ineinander.
    const every = Math.max(1, Math.ceil((points.length * 70) / inner));
    const end = points.length - 1;

    const move = (event: PointerEvent<SVGSVGElement>): void => {
        const { left } = event.currentTarget.getBoundingClientRect();

        setHover(Math.max(0, Math.min(end, Math.round(((event.clientX - left - PAD.left) / inner) * end))));
    };

    return (
        <div ref={ref} className={styles.chart}>
            {width > 0 && (
                <svg width={width} height={HEIGHT} role="img" aria-label={`MMR-Verlauf im ${playlist}, von ${points[0].mmr} auf ${last} in ${games.length} Spielen`} onPointerMove={move} onPointerLeave={() => setHover(null)}>
                    <defs>
                        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0" stopColor="#00afff" stopOpacity="0.22" />
                            <stop offset="1" stopColor="#00afff" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    {ticks.map((value) => (
                        <g key={value}>
                            <line x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} className={styles.grid} />
                            <text x={PAD.left - 12} y={y(value) + 5} textAnchor="end" className={styles.axis}>
                                {value}
                            </text>
                        </g>
                    ))}
                    <path d={`M${line}L${x(end)} ${HEIGHT - PAD.bottom}L${PAD.left} ${HEIGHT - PAD.bottom}Z`} fill={`url(#${gradient})`} />
                    <path d={`M${line}`} className={styles.line} />
                    {points.map((point, index) => point.delta !== null && <circle key={index} cx={x(index)} cy={y(point.mmr)} r={index === hover ? 7 : 5.5} className={point.outcome ? styles[point.outcome] : styles.unknown} />)}
                    <text x={x(end) + 13} y={y(last) + 6} className={styles.now}>
                        {last}
                    </text>
                    {points.map(
                        (point, index) =>
                            index % every === 0 && (
                                <text key={index} x={x(index)} y={HEIGHT - 10} textAnchor={index === 0 ? "start" : "middle"} className={styles.axis}>
                                    {point.label}
                                </text>
                            ),
                    )}
                    {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className={styles.cross} />}
                </svg>
            )}
            {hover !== null && (
                <div className={styles.tip} style={{ left: Math.max(100, Math.min(width - 100, x(hover))), top: y(points[hover].mmr) }}>
                    {describe(points[hover])}
                </div>
            )}
            <ol className="u-sr">
                {points.map((point, index) => (
                    <li key={index}>{describe(point)}</li>
                ))}
            </ol>
        </div>
    );
}

import { useState, type JSX } from "react";
import type { IStreamRow } from "../../../shared/api";
import { PLAYLIST_KEYS } from "../../../shared/ranks";
import { useLive } from "../../api/useEvents";
import { signed } from "../../cards/text";
import { Panel } from "../../components/Panel";
import { Segmented } from "../../components/Segmented";
import { useNow } from "../../components/useNow";
import { formatDayShort, formatDuration, formatTime } from "../../format";
import { Loading } from "../Loading";
import { PageHead } from "../PageHead";
import styles from "./StreamsPage.module.scss";

type Days = "30" | "180";

const RANGES: readonly { readonly value: Days; readonly label: string }[] = [
    { value: "30", label: "30 Tage" },
    { value: "180", label: "180 Tage" },
];

function Trend({ values }: { readonly values: readonly number[] }): JSX.Element | null {
    if (values.length < 2) return null;

    const low = Math.min(...values);
    const span = Math.max(...values) - low || 1;
    const points = values.map((value, index) => `${(index / (values.length - 1)) * 116 + 2},${30 - ((value - low) / span) * 26}`).join(" ");

    return (
        <svg width="120" height="32" aria-hidden="true">
            <polyline points={points} fill="none" stroke="var(--c-blue)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
    );
}

function Result({ result }: { readonly result: IStreamRow["playlists"]["2v2"] }): JSX.Element {
    if (!result) return <span className={styles.none}>–</span>;

    return (
        <>
            <b>
                {result.wins}:{result.losses}
            </b>{" "}
            <span className={result.delta > 0 ? styles.plus : result.delta < 0 ? styles.minus : styles.none}>{signed(result.delta)}</span>
        </>
    );
}

/** Alle Streams mit Rocket League. */
export function StreamsPage(): JSX.Element {
    const [days, setDays] = useState<Days>("30");
    const streams = useLive<readonly IStreamRow[]>(`/api/streams?days=${days}`, "streams", "activity");
    const now = useNow(30_000);

    return (
        <>
            <PageHead title="Streams">
                <Segmented name="zeitraum" legend="Zeitraum" hideLegend options={RANGES} value={days} onChange={setDays} />
            </PageHead>
            <Panel className={styles.panel}>
                <Loading state={streams}>
                    {(rows) =>
                        rows.length === 0 ? (
                            <p className={styles.empty}>Noch kein Stream mit Rocket League in diesem Zeitraum.</p>
                        ) : (
                            <table className={styles.table}>
                                <thead>
                                    <tr>
                                        <th scope="col">Stream</th>
                                        <th scope="col">Dauer</th>
                                        <th scope="col" className={styles.trend}>
                                            Verlauf
                                        </th>
                                        {PLAYLIST_KEYS.map((key) => (
                                            <th key={key} scope="col">
                                                {key}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((row) => (
                                        <tr key={row.id}>
                                            <th scope="row">
                                                {formatDayShort(row.startedAt)}, {formatTime(row.startedAt)}
                                            </th>
                                            <td className={styles.dim} data-label="Dauer">
                                                {row.endedAt === null ? `läuft, ${formatDuration(now - row.startedAt)}` : formatDuration(row.endedAt - row.startedAt)}
                                            </td>
                                            <td className={styles.trend}>
                                                <span title={row.trendPlaylist ? `MMR im ${row.trendPlaylist}` : undefined}>
                                                    <Trend values={row.trend} />
                                                </span>
                                            </td>
                                            {PLAYLIST_KEYS.map((key) => (
                                                <td key={key} data-label={key}>
                                                    <Result result={row.playlists[key]} />
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )
                    }
                </Loading>
            </Panel>
        </>
    );
}

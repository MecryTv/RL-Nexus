import { useState, type JSX } from "react";
import { Link } from "react-router-dom";
import type { ActivityFilter, IActivity, IOverview } from "../../../shared/api";
import { PLAYLIST_KEYS, type PlaylistKey } from "../../../shared/ranks";
import { useLive } from "../../api/useEvents";
import { Chip } from "../../components/Chip";
import { Note } from "../../components/Note";
import { Panel } from "../../components/Panel";
import { Segmented } from "../../components/Segmented";
import { formatDate, formatDuration, formatTime } from "../../format";
import { ActivityList } from "../activity/ActivityList";
import { Loading } from "../Loading";
import { PageHead } from "../PageHead";
import { useMedia } from "../../components/useMedia";
import { useMe } from "../me";
import { BotHint } from "./BotHint";
import { CommandUse } from "./CommandUse";
import { EpicMissing } from "./EpicMissing";
import { MmrChart } from "./MmrChart";
import { NextTimers } from "./NextTimers";
import { OverlayPreview } from "./OverlayPreview";
import { RankTiles } from "./RankTiles";
import { SayBox } from "./SayBox";
import { SetupList } from "./SetupList";
import styles from "./OverviewPage.module.scss";

const PLAYLIST_OPTIONS = PLAYLIST_KEYS.map((value) => ({ value, label: value }));

const FEED: readonly { readonly value: "all" | ActivityFilter; readonly label: string }[] = [
    { value: "all", label: "Alles" },
    { value: "games", label: "Spiele" },
    { value: "chat", label: "Chat" },
];

function ChartPanel({ data }: { readonly data: IOverview }): JSX.Element {
    // Solange niemand wählt, folgt der Verlauf der gespielten Playlist.
    const [chosen, setChosen] = useState<PlaylistKey | null>(null);
    const playlist = chosen ?? data.shown;

    return (
        <Panel as="section" className={styles.panel}>
            <div className={styles.head}>
                <h2>{data.live ? "MMR in diesem Stream" : "MMR im letzten Stream"}</h2>
                <Segmented name="verlauf" legend="Playlist" hideLegend options={PLAYLIST_OPTIONS} value={playlist} onChange={setChosen} />
            </div>
            <MmrChart data={data.playlists[playlist]} playlist={playlist} />
        </Panel>
    );
}

function FeedPanel(): JSX.Element {
    const [filter, setFilter] = useState<"all" | ActivityFilter>("all");
    const activity = useLive<readonly IActivity[]>(filter === "all" ? "/api/activity" : `/api/activity?filter=${filter}`, "activity", "streams");

    return (
        <Panel as="section" className={styles.panel}>
            <div className={styles.head}>
                <h2>Aktivität</h2>
                <Segmented name="aktivitaet" legend="Anzeigen" hideLegend options={FEED} value={filter} onChange={setFilter} />
            </div>
            <Loading state={activity}>{(entries) => <ActivityList entries={entries.slice(0, 8)} />}</Loading>
            <Link to="/aktivitaet" className={styles.more}>
                Alle Aktivität ansehen
            </Link>
        </Panel>
    );
}

function headTag(data: IOverview | null): JSX.Element | null {
    if (!data) return null;
    if (data.live) return data.live.rocketLeague ? <Chip tone="red">Live</Chip> : <Chip tone="red">Live, {data.live.game || "andere Kategorie"}</Chip>;

    return <Chip>Gerade nicht live</Chip>;
}

/** Die Startseite. */
export function OverviewPage(): JSX.Element {
    // null heißt ohne Epic, undefined lädt noch.
    const { me } = useMe();
    const wide = useMedia("(width >= 1900px)");
    /** Hier, weil das Feld beim Wechsel der Spalten neu entsteht. */
    const [message, setMessage] = useState("");
    const overview = useLive<IOverview>("/api/overview", "overview");
    const { data } = overview;
    const session = data?.session;

    const preview = (loaded: IOverview): JSX.Element => <OverlayPreview data={loaded} epic={me?.epic !== null} />;
    const say = <SayBox className={styles.panel} text={message} onText={setMessage} />;
    const timers = (loaded: IOverview): JSX.Element => <NextTimers live={loaded.live !== null} className={styles.panel} />;

    return (
        <>
            {me && !me.hadStream && <SetupList me={me} />}
            {me && me.hadStream && me.epic === null && <EpicMissing />}
            <PageHead title="Übersicht" tag={headTag(data)} />

            {me && me.hadStream && (
                <div className={styles.notes}>
                    <BotHint setup={me.setup} />
                    {data?.stale && <Note tone="warn">{data.updatedAt === null ? "Die Rocket League API antwortet gerade nicht. Sobald Werte kommen, stehen sie hier." : `Ränge zuletzt um ${formatTime(data.updatedAt)} geholt. Die Rocket League API antwortet gerade nicht, es geht von allein weiter.`}</Note>}
                </div>
            )}

            <Loading state={overview}>
                {(loaded) =>
                    me && !me.hadStream ? (
                        <Panel className={styles.empty}>
                            <h2>Hier läuft bald dein Stream</h2>
                            <p>Sobald du mit Rocket League live gehst, stehen hier Rang, Session, Overlay und Aktivität.</p>
                        </Panel>
                    ) : (
                        <>
                            {!loaded.live && session && session.endedAt !== null && (
                                <p className={styles.last}>
                                    Letzter Stream am {formatDate(session.startedAt)}, {formatDuration(session.endedAt - session.startedAt)}
                                </p>
                            )}
                            <RankTiles data={loaded} epic={me?.epic !== null} />
                            {wide ? (
                                <div className={`${styles.grid} ${styles.three}`}>
                                    <div className={styles.column}>
                                        {preview(loaded)}
                                        {say}
                                    </div>
                                    <div className={styles.column}>
                                        <ChartPanel data={loaded} />
                                        <CommandUse data={loaded} className={styles.panel} />
                                        {timers(loaded)}
                                    </div>
                                    <div className={styles.column}>
                                        <FeedPanel />
                                    </div>
                                </div>
                            ) : (
                                <div className={styles.grid}>
                                    <div className={styles.column}>
                                        {preview(loaded)}
                                        <ChartPanel data={loaded} />
                                        <CommandUse data={loaded} className={styles.panel} />
                                    </div>
                                    <div className={styles.column}>
                                        <FeedPanel />
                                        {say}
                                        {timers(loaded)}
                                    </div>
                                </div>
                            )}
                        </>
                    )
                }
            </Loading>
        </>
    );
}

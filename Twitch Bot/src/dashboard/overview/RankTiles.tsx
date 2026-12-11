import type { CSSProperties, JSX } from "react";
import type { IOverview, IPlaylistOverview } from "../../../shared/api";
import { PLACEMENT_MATCHES, PLAYLISTS, TIER_DIVISIONS } from "../../../shared/ranks";
import { crest } from "../../cards/crests";
import { Games } from "../../cards/parts";
import { signed } from "../../cards/text";
import { Chip } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import styles from "./RankTiles.module.scss";

/** Alle drei Playlists nebeneinander, die zuletzt gespielte größer. */

function streakText(streak: number): string {
    if (streak === 0) return "–";
    if (streak > 0) return streak === 1 ? "1 Sieg" : `${streak} Siege`;

    return `${-streak} Niederl.`;
}

function Tile({ name, label, data, active, live, epic }: { readonly name: string; readonly label: string; readonly data: IPlaylistOverview; readonly active: boolean; readonly live: boolean; readonly epic: boolean }): JSX.Element {
    const { view, stats, peak } = data;
    const played = stats.games.length > 0;
    const when = live ? "heute" : "zuletzt";

    return (
        <Panel as="article" className={active ? `${styles.tile} ${styles.active}` : styles.tile}>
            <div className={styles.top}>
                <h2>{name}</h2>
                <span className={styles.label}>{label}</span>
                {active && played && <Chip tone="red">Zuletzt gespielt</Chip>}
            </div>
            <div className={styles.rank}>
                <img src={crest(view?.tier ?? 0)} alt="" />
                <div>
                    <b>{view?.name ?? "Kein Rang"}</b>
                    <div className={styles.pips} aria-hidden="true">
                        {TIER_DIVISIONS.map((division, index) => (
                            <i key={division} className={view && view.division !== null && index <= view.division ? styles.on : undefined} />
                        ))}
                    </div>
                    <span>{!epic ? "Epic-Konto fehlt" : view === null ? "Noch kein Wert" : view.placement !== null ? `Platzierung ${view.placement}/${PLACEMENT_MATCHES}` : view.division === null ? "Höchster Rang" : `Division ${TIER_DIVISIONS[view.division]}`}</span>
                </div>
            </div>
            {epic && (
                <>
                    <div className={styles.mmr}>
                        <b>{view?.mmr ?? "–"}</b>
                        {!played ? (
                            <Chip>{live ? "heute nicht gespielt" : "zuletzt nicht gespielt"}</Chip>
                        ) : (
                            stats.today !== null && (
                                <Chip tone={stats.today > 0 ? "green" : stats.today < 0 ? "red" : "plain"}>
                                    {signed(stats.today)} {when}
                                </Chip>
                            )
                        )}
                        {active && played && (
                            <span className={styles.games}>
                                <Games games={stats.games} width={165} height={46} count={11} />
                            </span>
                        )}
                    </div>
                    <dl className={styles.foot}>
                        <div>
                            <dd className={played ? styles.win : undefined}>{played ? stats.wins : "–"}</dd>
                            <dt>Siege</dt>
                        </div>
                        <div>
                            <dd className={played ? styles.loss : undefined}>{played ? stats.losses : "–"}</dd>
                            <dt>Niederl.</dt>
                        </div>
                        <div>
                            <dd>{streakText(stats.streak)}</dd>
                            <dt>Serie</dt>
                        </div>
                        <div title="Höchster Wert, seit du Ballcam benutzt">
                            <dd>{peak ?? "–"}</dd>
                            <dt>Höchst</dt>
                        </div>
                    </dl>
                </>
            )}
        </Panel>
    );
}

export function RankTiles({ data, epic }: { readonly data: IOverview; readonly epic: boolean }): JSX.Element {
    const columns = PLAYLISTS.map(({ key }) => (epic && key === data.shown ? "minmax(0, 1.42fr)" : "minmax(0, 1fr)")).join(" ");

    return (
        <div className={styles.tiles} style={{ "--columns": columns } as CSSProperties}>
            {PLAYLISTS.map(({ key, label }) => (
                <div key={key} className={epic && key === data.shown ? `${styles.cell} ${styles.first}` : styles.cell} data-family={data.playlists[key].view?.family ?? "unranked"}>
                    <Tile name={key} label={label} data={data.playlists[key]} active={epic && key === data.shown} live={data.live !== null} epic={epic} />
                </div>
            ))}
        </div>
    );
}

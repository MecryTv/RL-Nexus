import type { CSSProperties, JSX } from "react";
import { CARDS, type CardId, type IOverlayState, type IRankView, type ISessionStats } from "../../shared/cards";
import { PLACEMENT_MATCHES, PLAYLIST_KEYS, tierName, type PlaylistKey } from "../../shared/ranks";
import { OwnCard } from "./OwnCard";
import { Crest, Games, Mmr, Pips, RankName, Score, Streak, Today } from "./parts";
import { divisionText, fit, signed, unitText } from "./text";
import styles from "./cards.module.scss";

/** Die acht Karten nach docs/entwurf/cards.js. Im Dashboard und im Overlay dieselben. */

interface ILayout {
    readonly playlist: PlaylistKey;
    readonly view: IRankView;
    readonly stats: ISessionStats;
    readonly state: IOverlayState;
}

/** Noch kein Wert von Prime: Unranked ohne Zahl. */
const NONE: IRankView = { tier: 0, name: tierName(0), division: null, mmr: null, placement: null, family: "unranked" };

const cx = (...names: readonly string[]): string => names.map((name) => styles[name]).join(" ");
const cut = (size: string): CSSProperties => ({ "--c": size }) as CSSProperties;

function Band({ playlist, view, stats }: ILayout): JSX.Element {
    return (
        <>
            <div className={styles.sub} />
            <div className={cx("main", "sheen", "stripes")} />
            <div className={styles.lip} />
            <Crest tier={view.tier} />
            <div className={styles.text}>
                <RankName view={view} size={39} width={view.mmr === null ? 520 : 320} />
                <Pips view={view} />
            </div>
            <Mmr view={view} />
            <div className={view.mmr === null ? cx("unit", "alone") : styles.unit}>{unitText(view, playlist)}</div>
            <div className={cx("stats", "num")}>
                <span>
                    <span className={styles.win}>{stats.wins}</span>
                    <small>Siege</small>
                </span>
                <span>
                    <span className={styles.loss}>{stats.losses}</span>
                    <small>Niederlagen</small>
                </span>
                <Today stats={stats} />
                <Streak stats={stats} />
            </div>
        </>
    );
}

function Frame({ playlist, view, stats }: ILayout): JSX.Element {
    return (
        <>
            <div className={styles.box}>
                <div className={styles.neon}>
                    <div className={cx("edge", "cut")} />
                    <div className={cx("fill", "cut", "sheen")} style={cut("18.5px")} />
                </div>
            </div>
            <Crest tier={view.tier} />
            <div className={styles.row}>
                <div>
                    <div className={styles.label}>{view.placement === null ? `${playlist} Ranked` : unitText(view, playlist)}</div>
                    <RankName view={view} size={42} width={272} />
                    <Pips view={view} />
                </div>
                <div>
                    <div className={styles.label}>MMR</div>
                    {view.mmr === null ? <div className={cx("num", "mmr")}>–</div> : <Mmr view={view} />}
                </div>
                <div>
                    <div className={styles.trio}>
                        <div>
                            <b className={styles.win}>{stats.wins}</b>
                            <span className={styles.label}>Siege</span>
                        </div>
                        <div>
                            <b className={styles.loss}>{stats.losses}</b>
                            <span className={styles.label}>Niederl.</span>
                        </div>
                        {stats.today !== null && (
                            <div>
                                <b className={stats.today > 0 ? styles.win : stats.today < 0 ? styles.loss : undefined}>{signed(stats.today)}</b>
                                <span className={styles.label}>heute</span>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </>
    );
}

function Tiles({ playlist, stats, state }: ILayout): JSX.Element {
    return (
        <>
            {PLAYLIST_KEYS.map((key, index) => {
                const view = state.ranks[key] ?? NONE;
                const active = key === playlist;
                const name = [view.name, divisionText(view)].filter(Boolean).join(" ");

                return (
                    <div key={key} className={active ? cx("tile", "on") : styles.tile} style={{ left: index * 293 }}>
                        <div className={cx("edge", "cut")} />
                        <div className={active ? cx("fill", "cut", "sheen") : cx("fill", "cut")} style={cut("18.5px")} />
                        <div className={styles.inside}>
                            <div className={styles.label}>{key}</div>
                            <Crest tier={view.tier} />
                            <div className={styles.name} style={{ fontSize: fit(name, 27, 242, "label") }}>
                                {name}
                            </div>
                            <div className={styles.num}>{view.mmr ?? (view.placement === null ? "" : `${view.placement}/${PLACEMENT_MATCHES}`)}</div>
                        </div>
                    </div>
                );
            })}
            <div className={styles.session}>
                <div className={cx("edge", "cut")} style={cut("16px")} />
                <div className={cx("fill", "cut")} style={cut("14.5px")} />
                <div className={cx("inside", "num")}>
                    <span>
                        <span className={styles.win}>{stats.wins}</span>
                        <small>Siege</small>
                    </span>
                    <span>
                        <span className={styles.loss}>{stats.losses}</span>
                        <small>Niederlagen</small>
                    </span>
                    <span>
                        <Games games={stats.games} width={135} height={52} count={9} />
                    </span>
                    <Today stats={stats} />
                </div>
            </div>
        </>
    );
}

function Badge({ playlist, view, stats }: ILayout): JSX.Element {
    return (
        <>
            <div className={styles.neon}>
                <div className={cx("back", "shape")} />
                <div className={cx("inner", "shape", "sheen")} />
            </div>
            <div className={styles.content}>
                <div className={cx("list", "num")}>{playlist}</div>
                <Crest tier={view.tier} />
                <RankName view={view} size={38} width={310} />
                <Pips view={view} />
                <Mmr view={view} />
                {view.placement !== null && <div className={styles.placement}>{unitText(view, playlist)}</div>}
                <div className={cx("trio", "num")}>
                    <Score stats={stats} />
                    <Today stats={stats} />
                </div>
            </div>
        </>
    );
}

function Ring({ playlist, view, stats }: ILayout): JSX.Element {
    const radius = 116;
    const round = 2 * Math.PI * radius;
    const quarter = round / 4 - 16;

    return (
        <>
            <div className={styles.plateLow} />
            <div className={cx("plate", "sheen", "stripes")} />
            <svg className={styles.dial} viewBox="0 0 260 260">
                <circle cx="130" cy="130" r="122" fill="#0a0c13" />
                {[0, 1, 2, 3].map((index) => (
                    <circle
                        key={index}
                        cx="130"
                        cy="130"
                        r={radius}
                        fill="none"
                        stroke={index <= (view.division ?? -1) ? "var(--hi)" : "rgb(255 255 255 / 20%)"}
                        strokeWidth="14"
                        strokeDasharray={`${quarter} ${round - quarter}`}
                        transform={`rotate(${-86 + index * 90} 130 130)`}
                    />
                ))}
            </svg>
            <Crest tier={view.tier} />
            <RankName view={view} size={33} width={300} />
            <Mmr view={view} />
            <div className={view.mmr === null ? cx("list", "alone") : styles.list}>{view.mmr === null ? unitText(view, playlist) : `MMR ${playlist}`}</div>
            <div className={styles.stats}>
                <Score stats={stats} />
                <Today stats={stats} />
                <Streak stats={stats} />
            </div>
        </>
    );
}

function Cam({ playlist, view, stats }: ILayout): JSX.Element {
    const detail = view.mmr === null ? unitText(view, playlist) : divisionText(view);

    return (
        <>
            <div className={styles.border} />
            <div className={cx("bar", "sheen", "stripes")} />
            <Crest tier={view.tier} />
            <RankName view={view} size={33} width={view.mmr === null ? 420 : 262} />
            <div className={styles.stats}>
                {detail !== "" && <span>{detail}</span>}
                <Score stats={stats} />
                <Today stats={stats} />
            </div>
            <Mmr view={view} />
        </>
    );
}

function Flag({ playlist, view, stats }: ILayout): JSX.Element {
    return (
        <>
            <div className={styles.neon}>
                <div className={styles.edge} />
                <div className={cx("fill", "sheen")} />
            </div>
            <div className={styles.content}>
                <div className={cx("list", "num")}>{playlist}</div>
                <Crest tier={view.tier} />
                <RankName view={view} size={27} width={176} font="label" />
                <Pips view={view} />
                <Mmr view={view} />
                {view.placement !== null && <div className={styles.placement}>{unitText(view, playlist)}</div>}
                <div className={styles.games}>
                    <Games games={stats.games} width={110} height={152} count={9} vertical />
                </div>
                <div className={styles.score}>
                    <Score stats={stats} />
                </div>
                <div className={styles.today}>
                    <Today stats={stats} />
                </div>
            </div>
        </>
    );
}

function Plain({ playlist, view, stats }: ILayout): JSX.Element {
    const detail = view.placement === null ? divisionText(view) : unitText(view, playlist);

    return (
        <>
            <Crest tier={view.tier} />
            <div className={styles.line}>
                <RankName view={view} size={36} width={240} />
                {detail !== "" && <span className={styles.label}>{detail}</span>}
                <Mmr view={view} />
                <Today stats={stats} />
                <Score stats={stats} />
                <Streak stats={stats} />
            </div>
        </>
    );
}

const LAYOUTS: Readonly<Record<CardId, (layout: ILayout) => JSX.Element>> = { band: Band, frame: Frame, tiles: Tiles, badge: Badge, ring: Ring, cam: Cam, flag: Flag, plain: Plain };

/** Eine Karte in ihrer festen Größe, eine eigene so groß wie die Bühne. `still` ohne Bewegung, für Vorschauen. */
export function Card({ state, still = false, editing = false }: { readonly state: IOverlayState; readonly still?: boolean; readonly editing?: boolean }): JSX.Element {
    if (state.own) return <OwnCard doc={state.own} state={state} editing={editing} />;

    const view = state.ranks[state.shown] ?? NONE;
    const Layout = LAYOUTS[state.card];
    const { w, h } = CARDS[state.card];

    return (
        <div className={[styles.card, styles[state.card], still && styles.still].filter(Boolean).join(" ")} data-family={view.family} style={{ width: w, height: h }}>
            {/* Andere Playlist, andere Karte: neu aufbauen, sonst zählte die Zahl von einem Rang zum anderen. */}
            <Layout key={`${state.card} ${state.shown}`} playlist={state.shown} view={view} stats={state.session[state.shown]} state={state} />
        </div>
    );
}

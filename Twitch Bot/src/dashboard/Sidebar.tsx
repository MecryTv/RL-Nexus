import { useEffect, type JSX } from "react";
import { Link, NavLink } from "react-router-dom";
import { Brand } from "../components/Brand";
import { Icon } from "../components/Icon";
import { useNow } from "../components/useNow";
import { formatDuration } from "../format";
import { BotSwitch } from "./BotSwitch";
import { useMe } from "./me";
import { NAV } from "./nav";
import styles from "./Sidebar.module.scss";

/** Links die Seiten, am Handy als Schublade. */
export function Sidebar({ slim, mobile, open, onClose }: { readonly slim: boolean; readonly mobile: boolean; readonly open: boolean; readonly onClose: () => void }): JSX.Element {
    const { me } = useMe();
    const now = useNow(30_000);
    const live = me?.live ?? null;

    useEffect(() => {
        if (!open) return;

        const key = (event: KeyboardEvent): void => {
            if (event.key === "Escape") onClose();
        };

        window.addEventListener("keydown", key);

        return () => window.removeEventListener("keydown", key);
    }, [open, onClose]);

    return (
        <>
            {mobile && open && <button type="button" className={styles.scrim} aria-label="Menü schließen" onClick={onClose} />}
            <aside className={[styles.side, slim && styles.slim, open && styles.open].filter(Boolean).join(" ")} inert={mobile && !open}>
                <div className={styles.brand}>
                    <Brand compact={slim} />
                </div>
                <Link to="/einstellungen" className={styles.channel} title={slim ? me?.name : undefined} onClick={onClose}>
                    <span className={live === null ? styles.avatar : `${styles.avatar} ${styles.live}`}>{me?.avatar ? <img src={me.avatar} alt="" /> : (me?.name ?? " ").slice(0, 1).toUpperCase()}</span>
                    <span className={styles.who}>
                        <b>{me?.name ?? "…"}</b>
                        <small className={live === null ? undefined : styles.on}>{live === null ? "Offline" : `Live seit ${formatDuration(now - live)}`}</small>
                    </span>
                </Link>
                <nav aria-label="Dashboard">
                    {NAV.map((group) => (
                        <div key={group.group} className={styles.group}>
                            <span className={styles.label}>{group.group}</span>
                            {group.items.map((item) => {
                                const count = item.count && me ? me.counts[item.count] : 0;
                                const warn = item.to === "/einstellungen" && me !== null && me.epic === null;

                                return (
                                    <NavLink key={item.to} to={item.to} end={item.to === "/"} className={styles.item} title={slim ? item.name : undefined} onClick={onClose}>
                                        <Icon name={item.icon} size={19} />
                                        <span className={styles.name}>{item.name}</span>
                                        {count > 0 && <i>{count}</i>}
                                        {warn && (
                                            <em className={styles.warn} title="Epic-Konto fehlt">
                                                <span className="u-sr">Epic-Konto fehlt</span>
                                            </em>
                                        )}
                                    </NavLink>
                                );
                            })}
                        </div>
                    ))}
                </nav>
                <BotSwitch slim={slim} />
            </aside>
        </>
    );
}

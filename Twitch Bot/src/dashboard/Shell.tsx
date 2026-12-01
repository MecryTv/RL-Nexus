import { useCallback, useEffect, useState, type JSX } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import type { IMe } from "../../shared/api";
import { useEvents, useLive } from "../api/useEvents";
import { Backdrop } from "../components/Backdrop";
import { useMedia } from "../components/useMedia";
import { ActivityPage } from "./activity/ActivityPage";
import { CommandsPage } from "./commands/CommandsPage";
import { MeProvider } from "./me";
import { OverlaysPage } from "./overlays/OverlaysPage";
import { OverviewPage } from "./overview/OverviewPage";
import { SearchDialog } from "./SearchDialog";
import { SettingsPage } from "./settings/SettingsPage";
import { Sidebar } from "./Sidebar";
import { StreamsPage } from "./streams/StreamsPage";
import { TimersPage } from "./timers/TimersPage";
import { StudioPage } from "../studio/StudioPage";
import { Topbar } from "./Topbar";
import styles from "./Shell.module.scss";

const SLIM_KEY = "ballcam:schmal";

function readSlim(): boolean {
    try {
        return localStorage.getItem(SLIM_KEY) === "1";
    } catch {
        return false;
    }
}

/** Seitenleiste, Kopfzeile und die Seite dazwischen. */
export function Shell(): JSX.Element {
    useEvents();

    const me = useLive<IMe>("/api/me", "me");
    const [slim, setSlim] = useState(readSlim);
    const [drawer, setDrawer] = useState(false);
    const [search, setSearch] = useState(false);
    const mobile = useMedia("(width <= 860px)");
    const { pathname, search: params, hash } = useLocation();
    const navigate = useNavigate();

    const toggleSlim = (): void => {
        setSlim(!slim);

        try {
            localStorage.setItem(SLIM_KEY, slim ? "0" : "1");
        } catch {
            // Ohne Speicher gilt es bis zum nächsten Laden.
        }
    };

    // Nach der Rückkehr von Twitch steht in der Adresse noch, wohin es gehen sollte.
    useEffect(() => {
        if (new URLSearchParams(params).has("to")) navigate(pathname, { replace: true });
    }, [navigate, params, pathname]);

    // Sprungziele aus der Suche, etwa /einstellungen#epic.
    useEffect(() => {
        if (hash === "") return;

        const timer = window.setTimeout(() => {
            const target = document.getElementById(hash.slice(1));
            const focus = target?.matches("input, button, a, textarea") ? target : target?.querySelector<HTMLElement>("button, a, input, textarea");

            target?.scrollIntoView({ block: "center" });
            focus?.focus({ preventScroll: true });
        }, 60);

        return () => window.clearTimeout(timer);
    }, [hash, pathname]);

    const openSearch = useCallback(() => setSearch(true), []);
    const closeSearch = useCallback(() => setSearch(false), []);

    // Das Studio braucht den ganzen Schirm.
    if (pathname.startsWith("/karten/")) {
        return (
            <MeProvider me={me.data} reload={me.reload}>
                <Routes>
                    <Route path="/karten/:id" element={<StudioPage />} />
                    <Route path="*" element={<Navigate to="/overlays" replace />} />
                </Routes>
            </MeProvider>
        );
    }

    return (
        <MeProvider me={me.data} reload={me.reload}>
            <Backdrop />
            <div className={slim && !mobile ? `${styles.app} ${styles.slim}` : styles.app}>
                <Sidebar slim={slim && !mobile} mobile={mobile} open={drawer} onClose={() => setDrawer(false)} />
                <div className={styles.main}>
                    <Topbar mobile={mobile} slim={slim} onMenu={() => setDrawer(true)} onSlim={toggleSlim} onSearch={openSearch} />
                    <main className={pathname === "/" ? `${styles.content} ${styles.wide}` : styles.content}>
                        <Routes>
                            <Route path="/" element={<OverviewPage />} />
                            <Route path="/aktivitaet" element={<ActivityPage />} />
                            <Route path="/overlays" element={<OverlaysPage />} />
                            <Route path="/befehle" element={<CommandsPage />} />
                            <Route path="/befehle/vorlagen" element={<CommandsPage page="vorlagen" />} />
                            <Route path="/befehle/platzhalter" element={<CommandsPage page="platzhalter" />} />
                            <Route path="/timer" element={<TimersPage />} />
                            <Route path="/streams" element={<StreamsPage />} />
                            <Route path="/einstellungen" element={<SettingsPage />} />
                            <Route path="*" element={<Navigate to="/" replace />} />
                        </Routes>
                    </main>
                </div>
            </div>
            <SearchDialog open={search} onOpen={openSearch} onClose={closeSearch} />
        </MeProvider>
    );
}

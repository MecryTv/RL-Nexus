import { useState, type JSX } from "react";
import type { IBallcamView } from "../../shared/ballcam";
import { useLive } from "../api/live";
import { useApi } from "../api/useApi";
import { Button } from "../components/Button";
import { PageHeader } from "../components/PageHeader";
import { PageTabs } from "../components/PageTabs";
import { Panel } from "../components/Panel";
import { Failure, Loading } from "../components/Status";
import { useTitle } from "../useTitle";
import { AccessTab } from "./AccessTab";
import { AllowDialog } from "./AllowDialog";
import { LimitsTab } from "./LimitsTab";
import { StreamersTab } from "./StreamersTab";
import styles from "./ballcam.module.scss";

/** Der Herzschlag von Ballcam kommt alle 15 Sekunden. */
const RELOAD_MS = 15_000;

/**
 * Ballcam → Closed Beta (W-0160, Entwurf A1): wer Ballcam benutzt, wer
 * hineindarf und die Grenzen. Ballcam übernimmt Änderungen nach spätestens
 * 15 Sekunden.
 */
export function BallcamPage({ tab }: { readonly tab: "streamer" | "zugang" | "grenzen" }): JSX.Element {
    useTitle("Ballcam");
    const view = useApi<IBallcamView>("/api/ballcam", RELOAD_MS);
    const [allowing, setAllowing] = useState(false);

    useLive("ballcam", view.reload);
    useLive("beta", view.reload);

    if (view.error && !view.data) return <Failure message={view.error.message} onRetry={view.reload} />;
    if (!view.data) return <Loading label="Ballcam wird geladen" />;

    const { data, reload } = view;

    if (data.reason !== null) {
        return (
            <>
                <PageHeader title="Closed Beta" />
                <Panel className={styles.reason}>
                    <p>{data.reason}</p>
                </Panel>
            </>
        );
    }

    return (
        <>
            <PageHeader title="Closed Beta">
                <Button variant="primary" icon="plus" onClick={() => setAllowing(true)}>
                    Person freigeben
                </Button>
            </PageHeader>

            <PageTabs
                label="Closed Beta"
                tabs={[
                    { to: "/ballcam", label: "Streamer", icon: "users", end: true, count: data.streamers.length, countNote: "" },
                    { to: "/ballcam/zugang", label: "Zugang", icon: "lock", count: data.people.length, countNote: " von Hand" },
                    { to: "/ballcam/grenzen", label: "Grenzen", icon: "sliders" },
                ]}
            />

            {tab === "streamer" && <StreamersTab view={data} reload={reload} />}
            {tab === "zugang" && <AccessTab view={data} reload={reload} />}
            {tab === "grenzen" && <LimitsTab view={data} reload={reload} />}

            <AllowDialog open={allowing} onClose={() => setAllowing(false)} onDone={reload} />
        </>
    );
}

export function BallcamStreamers(): JSX.Element {
    return <BallcamPage tab="streamer" />;
}

export function BallcamAccess(): JSX.Element {
    return <BallcamPage tab="zugang" />;
}

export function BallcamLimits(): JSX.Element {
    return <BallcamPage tab="grenzen" />;
}

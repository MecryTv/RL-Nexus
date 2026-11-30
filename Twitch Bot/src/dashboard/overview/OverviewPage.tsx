import type { JSX } from "react";
import { Chip } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import { PageHead } from "../PageHead";
import { useMe } from "../me";
import { EpicMissing } from "./EpicMissing";
import { SetupList } from "./SetupList";
import styles from "./OverviewPage.module.scss";

/** Die Startseite. */
export function OverviewPage(): JSX.Element {
    const { me } = useMe();

    return (
        <>
            {me && !me.hadStream && <SetupList me={me} />}
            <PageHead title="Übersicht" tag={me?.live != null && <Chip tone="red">Live</Chip>} />
            {me && me.hadStream && me.epic === null && <EpicMissing />}
            <Panel className={styles.empty}>
                <h2>Hier läuft bald dein Stream</h2>
                <p>Sobald du mit Rocket League live gehst, stehen hier Rang, Session, Overlay und Aktivität.</p>
            </Panel>
        </>
    );
}

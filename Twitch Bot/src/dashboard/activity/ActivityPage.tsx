import { useState, type JSX } from "react";
import type { ActivityFilter, IActivity } from "../../../shared/api";
import { useLive } from "../../api/useEvents";
import { Panel } from "../../components/Panel";
import { Segmented } from "../../components/Segmented";
import { formatDay } from "../../format";
import { Loading } from "../Loading";
import { PageHead } from "../PageHead";
import { ActivityList } from "./ActivityList";
import styles from "./ActivityPage.module.scss";

type Filter = "all" | ActivityFilter;

const FILTERS: readonly { readonly value: Filter; readonly label: string }[] = [
    { value: "all", label: "Alles" },
    { value: "games", label: "Spiele" },
    { value: "chat", label: "Chat" },
    { value: "system", label: "Overlay und System" },
];

/** Nach Tagen, neueste zuerst. */
function days(entries: readonly IActivity[]): readonly (readonly [day: string, entries: readonly IActivity[]])[] {
    const groups = new Map<string, IActivity[]>();

    for (const entry of entries) {
        const day = formatDay(entry.at);
        const list = groups.get(day);

        if (list) list.push(entry);
        else groups.set(day, [entry]);
    }

    return [...groups];
}

export function ActivityPage(): JSX.Element {
    const [filter, setFilter] = useState<Filter>("all");
    const activity = useLive<readonly IActivity[]>(filter === "all" ? "/api/activity" : `/api/activity?filter=${filter}`, "activity", "streams");

    return (
        <>
            <PageHead title="Aktivität">
                <Segmented name="filter" legend="Anzeigen" hideLegend options={FILTERS} value={filter} onChange={setFilter} />
            </PageHead>
            <Panel className={styles.panel}>
                <Loading state={activity}>
                    {(entries) =>
                        entries.length === 0 ? (
                            <ActivityList entries={[]} />
                        ) : (
                            days(entries).map(([day, list]) => (
                                <section key={day}>
                                    <h2 className={styles.day}>{day}</h2>
                                    <ActivityList entries={list} />
                                </section>
                            ))
                        )
                    }
                </Loading>
            </Panel>
        </>
    );
}

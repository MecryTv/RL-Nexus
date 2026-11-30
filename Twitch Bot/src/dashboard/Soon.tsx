import type { JSX } from "react";
import { Panel } from "../components/Panel";
import { PageHead } from "./PageHead";

/** Platz für Seiten, die noch gebaut werden (W-0158, Teile B und C). */
export function Soon({ title }: { readonly title: string }): JSX.Element {
    return (
        <>
            <PageHead title={title} />
            <Panel>
                <p style={{ padding: "54px 24px", textAlign: "center", color: "var(--c-text-dim)" }}>Diese Seite ist noch nicht gebaut.</p>
            </Panel>
        </>
    );
}

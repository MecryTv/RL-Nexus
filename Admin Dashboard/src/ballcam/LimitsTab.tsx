import { useState, type JSX } from "react";
import { BALLCAM_LIMITS, BALLCAM_LIMIT_KEYS, type BallcamLimit, type IBallcamView } from "../../shared/ballcam";
import { api } from "../api/client";
import { Panel } from "../components/Panel";
import shop from "../shop/shop.module.scss";
import { useToast } from "../toast/context";
import { NumberField } from "./NumberField";
import { messageOf } from "./text";
import styles from "./ballcam.module.scss";

const GROUPS = [
    { id: "streamer", title: "Je Streamer" },
    { id: "chat", title: "Chat" },
] as const;

export function LimitsTab({ view, reload }: { readonly view: IBallcamView; readonly reload: () => void }): JSX.Element {
    const notify = useToast();
    const [busy, setBusy] = useState<BallcamLimit | null>(null);
    const { settings } = view;

    if (settings === null) return <p className={shop.empty}>Ballcam lief hier noch nie. Starte es einmal, danach lässt es sich hier einstellen.</p>;

    const save = async (key: BallcamLimit, value: number): Promise<void> => {
        setBusy(key);

        try {
            await api("/api/ballcam/settings", { method: "PUT", body: { limits: { [key]: value } } });
            notify(`${BALLCAM_LIMITS[key].name}: ${value}.`);
            reload();
        } catch (failure) {
            notify(messageOf(failure), "danger");
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className={styles.two}>
            {GROUPS.map((group) => (
                <Panel key={group.id} className={shop.box}>
                    <h2 className={shop.boxTitle}>{group.title}</h2>
                    <p className={shop.fact}>Was schon da ist, bleibt, auch über der Grenze.</p>
                    <div className={styles.rows}>
                        {BALLCAM_LIMIT_KEYS.filter((key) => BALLCAM_LIMITS[key].group === group.id).map((key) => (
                            <div key={key} className={styles.row}>
                                <NumberField key={settings.limits[key]} id={`ballcam-${key}`} label={BALLCAM_LIMITS[key].name} value={settings.limits[key]} min={BALLCAM_LIMITS[key].min} max={BALLCAM_LIMITS[key].max} busy={busy === key} onSave={(value) => void save(key, value)} />
                            </div>
                        ))}
                    </div>
                </Panel>
            ))}
        </div>
    );
}

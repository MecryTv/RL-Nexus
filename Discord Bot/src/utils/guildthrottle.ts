import logger from "./logger";

/** Pause nach jedem Auftrag und Obergrenze wartender Aufträge je Server. */
export const THROTTLE_GAP_MS = 1500;
export const THROTTLE_MAX_WAITING = 50;
/** Zeitgrenze je Auftrag: ein hängender Discord-Aufruf hält die Schlange des Servers höchstens so lange auf. */
export const THROTTLE_JOB_TIMEOUT_MS = 30_000;

interface ILane {
    /** Aufträge, die warten oder gerade laufen (der laufende zählt mit, bis er und seine Pause durch sind). */
    waiting: number;
    tail: Promise<void>;
}

/**
 * Eine Warteschlange je Server für Nachrichten, die bei Massen-Vergabe in Wellen kommen (DMs, Willkommenskarten):
 * die Aufträge laufen nacheinander, nach jedem folgt eine kurze Pause. Ist die Schlange voll, wird ein neuer Auftrag
 * nicht angenommen (Run gibt false zurück), damit der Speicher nicht vollläuft. Ein Fehler im Auftrag stoppt die Schlange nicht.
 * Jeder Auftrag hat eine Zeitgrenze (timeoutMs): hängt er länger, gibt es eine Warnung und der nächste kommt dran. Der hängende
 * Aufruf lässt sich nicht abbrechen, wird aber nicht mehr abgewartet.
 */
export default class GuildThrottle {
    private readonly lanes = new Map<string, ILane>();

    constructor(public gapMs: number = THROTTLE_GAP_MS, public maxWaiting: number = THROTTLE_MAX_WAITING, public timeoutMs: number = THROTTLE_JOB_TIMEOUT_MS) {}

    /** Wie viele Aufträge dieses Servers gerade warten oder laufen. */
    Pending(guildId: string): number {
        return this.lanes.get(guildId)?.waiting ?? 0;
    }

    /** Hängt den Auftrag an. Das Ergebnis erfüllt sich, wenn er durch ist; false: Schlange voll, nichts läuft. */
    Run(guildId: string, job: () => Promise<void>): Promise<boolean> {
        const lane = this.lanes.get(guildId) ?? { waiting: 0, tail: Promise.resolve() };

        if (lane.waiting >= this.maxWaiting) {
            logger.warn(`🎮 Drossel auf ${guildId}: ${this.maxWaiting} Aufträge warten, neuer Auftrag verworfen`);

            return Promise.resolve(false);
        }

        lane.waiting++;
        this.lanes.set(guildId, lane);

        const done = lane.tail.then(async () => {
            let timer: NodeJS.Timeout | undefined;

            try {
                const running = job();
                const limit = new Promise<"timeout">((resolve) => {
                    timer = setTimeout(() => resolve("timeout"), this.timeoutMs);
                });

                if ((await Promise.race([running.then(() => "done" as const), limit])) === "timeout") {
                    // Scheitert der hängende Auftrag später doch noch, darf das nicht als unbehandelte Ablehnung enden.
                    running.catch(() => undefined);
                    logger.warn(`🎮 Drossel auf ${guildId}: Auftrag nach ${this.timeoutMs} ms nicht fertig, die Schlange läuft weiter`);
                }
            } catch (error) {
                logger.warn(`🎮 Drossel auf ${guildId}: ${String(error)}`);
            } finally {
                if (timer) clearTimeout(timer);
                if (this.gapMs > 0) await this.Pause();
                lane.waiting--;

                if (lane.waiting === 0 && this.lanes.get(guildId) === lane) this.lanes.delete(guildId);
            }
        });

        lane.tail = done;

        return done.then(() => true);
    }

    /** Die Pause zwischen zwei Schritten innerhalb eines Auftrags. */
    Pause(): Promise<void> {
        return this.gapMs > 0 ? new Promise((resolve) => setTimeout(resolve, this.gapMs)) : Promise.resolve();
    }
}

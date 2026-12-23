import BotClient from "../client/BotClient";
import Runnable from "../structures/Runnable";
import TaskTypes from "../enums/TaskTypes";

export default class PeakAsks extends Runnable {
    constructor(client: BotClient) {
        super(client, {
            name: "PeakAsks",
            description: "Peak-DM: eine Erinnerung nach 3 Tagen ohne Antwort, erledigte Fragen nach 30 Tagen weg",
            type: TaskTypes.INTERVAL,
            expression: "1h",
        });
    }

    async Execute(): Promise<void> {
        if (!this.client.databaseService.Ready) return;

        await this.client.peakAskService.Tick(Date.now());
    }
}

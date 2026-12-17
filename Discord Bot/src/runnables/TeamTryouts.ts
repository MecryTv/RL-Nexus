import BotClient from "../client/BotClient";
import Runnable from "../structures/Runnable";
import TaskTypes from "../enums/TaskTypes";

/** J-0044: Alle 10 Minuten bekommt jedes Team ohne Kanal „tryouts“ einen (nach dem Start macht das TryoutReady). */
export default class TeamTryouts extends Runnable {
    constructor(client: BotClient) {
        super(client, {
            name: "TeamTryouts",
            description: "Zieht die Tryout-Kanäle der Teams nach",
            type: TaskTypes.INTERVAL,
            expression: "10m",
        });
    }

    async Execute(): Promise<void> {
        await this.client.tryoutService.EnsureAll();
    }
}

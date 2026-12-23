import { Events } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import logger from "../../utils/logger";
import { WatchLinkMode } from "../../utils/linkModeWatch";
import { StartFlags } from "../../utils/moduleFlags";
import { StartBans } from "../../utils/security";
import { WaitForDatabase } from "../../services/DatabaseService";

export default class Ready extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.ClientReady,
            description: "Ready event",
            once: true,
        });
    }

    async Execute(): Promise<void> {
        logger.info(`✅ Logged in as ${this.client.user?.username}`);

        // J-0073: Ohne Members-Intent sieht der Bot nicht jede Rollenvergabe (Team-Rolle → Kader und Peak-DM, Raid-Schutz, Listen).
        if (!this.client.config.GUILD_MEMBER_INTENT) logger.warn("⚠️  GUILD_MEMBER_INTENT ist aus: Mitglieder außerhalb des Caches lösen keine Rollenänderung aus (Team-Rolle → Kader, Peak-DM). Intent im Discord Developer Portal und in der .env einschalten.");

        // Holt die Mitgliederlisten, sofern das Members-Intent an ist. Ohne den
        // Aufruf stünde beim ersten Blick aufs Dashboard noch keine Bot-Zahl.
        this.client.dashboardService.Warm();

        // Wer beim Start schon im Sprachkanal sitzt, zählt ab jetzt mit.
        this.client.activityService.Warm();

        // Staff-Freigaben (W-0011): offene und laufende gelten nach dem Neustart weiter.
        this.client.staffGrantService.Load().catch((error) => logger.warn(`🔐 Staff-Freigaben nicht geladen: ${String(error)}`));

        // W-0057: die dauerhaften Sperren, danach alle 5 Minuten und auf Zuruf des Admin Dashboards neu.
        StartBans(this.client);

        // W-0131: die Modul-Einstellungen aus dem Admin Dashboard, genauso nachgeladen.
        WatchLinkMode(this.client);
        StartFlags(this.client);

        // W-0104: Abmeldungen im Bot-Dashboard gelten auch nach dem Neustart.
        void WaitForDatabase(this.client.databaseService)
            .then(() => this.client.dashboardService.LoadRevoked())
            .catch((error) => logger.warn(`🔐 Abmeldungen nicht geladen: ${String(error)}`));

        // Der Status unter dem Namen des Bots - fünf Ansagen im Wechsel.
        this.client.presenceService.Start();

        // Die Abzeichen der Ränge und Aufgaben als App-Emojis - fehlende lädt er einmal hoch.
        this.client.rankIconService.Initialize().catch((error) => logger.warn(`🎖️  Icons nicht geladen: ${String(error)}`));

        // Rocket Roulette (W-0087): fällige Abende starten, Karten auf den Stand bringen.
        this.client.rouletteService.Resume().catch((error) => logger.warn(`🎰 Rocket Roulette nicht fortgesetzt: ${String(error)}`));
    }
}

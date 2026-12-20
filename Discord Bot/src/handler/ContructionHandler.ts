import BotClient from "../client/BotClient";
import IConstructionHandler from "../interfaces/handlers/IContructionHandler";
import { glob } from "node:fs/promises";
import path from "path";
import { pathToFileURL } from "node:url";
import Command from "../structures/Command";
import { REST, Routes } from "discord.js";
import logger from "../utils/logger";
import Event from "../structures/Event";
import { Admitted } from "../utils/security";
import { TestMode } from "../utils/botTest";

export default class ConstructionHandler implements IConstructionHandler {
    client: BotClient;

    constructor(client: BotClient) {
        this.client = client;
    }

    async LoadEvents(): Promise<void> {
    const dir = path.join(__dirname, "../events");
    const files: string[] = [];

    for await (const file of glob("**/*.{ts,js}", { cwd: dir })) files.push(path.join(dir, file));

    let loaded = 0;

    for (const file of files) {
        const imported = await import(pathToFileURL(file).href);
        const EventClass = imported.default?.default ?? imported.default;

        if (typeof EventClass !== "function") {
            logger.error(`Event at ${file} has no default export.`);
            continue;
        }

        const event: Event = new EventClass(this.client);

        if (!event.name) {
            logger.error(`Event at ${file} is missing a name.`);
            continue;
        }

        // W-0057: Interaktionen gesperrter Personen enden hier, vor jedem Handler und ohne Antwort.
        const execute =
            event.name === "interactionCreate"
                ? (...args: any[]) => void Admitted(this.client, args[0]).then((ok) => (ok ? event.Execute(...args) : undefined))
                : (...args: any[]) => event.Execute(...args);

        const emitter = this.client as unknown as {
            on(name: string, listener: (...args: any[]) => void): void;
            once(name: string, listener: (...args: any[]) => void): void;
        };

        if (event.once) emitter.once(event.name, execute);
        else emitter.on(event.name, execute);

        loaded++;
    }

    logger.info(`🚀  ${loaded} Events loaded`);
}

    async LoadCommands(): Promise<void> {
        const dir = path.join(__dirname, "../commands");
        const files: string[] = [];

        for await (const file of glob("**/*.{ts,js}", { cwd: dir })) files.push(path.join(dir, file));

        for (const file of files) {
            const imported = await import(pathToFileURL(file).href);
            const CommandClass = imported.default?.default ?? imported.default;

            if (typeof CommandClass !== "function") {
                logger.error(`Command at ${file} has no default export.`);
                continue;
            }

            const command: Command = new CommandClass(this.client);

            if (!command.name || !command.data) {
                logger.error(`Command at ${file} is missing a name or data.`);
                continue;
            }

            this.client.commands.set(command.name, command);
        }

        // W-0186: Im Testmodus meldet der Bot keine Befehle bei Discord an. Der Tester ruft sie als
        // „!t /…“ auf (utils/botTest.ts), und eine Application-ID des Test-Bots gibt es dort nicht.
        if (TestMode()) return void logger.info(`🧪  ${this.client.commands.size} Commands geladen, im Testmodus nicht bei Discord angemeldet`);

        const { developerMode, config } = this.client;
        const clientId = developerMode ? config.DEV_CLIENT_ID : config.CLIENT_ID;
        const rest = new REST().setToken(developerMode ? config.DEV_CLIENT_TOKEN : config.CLIENT_TOKEN);

        // Teilen sich Dev und Prod eine Application, stehen die global registrierten Befehle
        // neben den Guild-Befehlen des Dev-Modus - Discord zeigt dann jeden davon doppelt.
        if (config.CLIENT_ID === config.DEV_CLIENT_ID) {
            logger.warn("⚠️  CLIENT_ID und DEV_CLIENT_ID sind identisch - Befehle erscheinen im Dev-Server doppelt. Lege im Developer Portal eine eigene Dev-Application an.");
        }

        const body = this.client.commands.map((cmd) => cmd.data.toJSON());
        const developerOnly = this.client.commands.filter((cmd) => cmd.developerOnly).size;

        // Im Betrieb steht jeder Befehl global - auch die mit developerOnly. In der
        // Liste sieht sie dann jeder, ausführen darf sie nur, wer in DEV_USER_IDs
        // steht; das prüft der CommandHandler bei jedem Aufruf.
        //
        // Ein zusätzliches PUT auf DEV_GUILD_ID gibt es hier bewusst nicht: die
        // Produktiv-Application ist auf dem Dev-Server nicht zwingend eingeladen,
        // und Discord antwortet darauf mit 403 Missing Access.
        if (!developerMode) {
            await rest.put(Routes.applicationCommands(clientId), { body });

            logger.info(`🚀  ${body.length} Global Commands loaded (${developerOnly} developer-only)`);

            return;
        }

        // Im Dev-Modus alles auf den einen Server: das gilt sofort, global dauert
        // bis zu einer Stunde.
        await rest.put(Routes.applicationGuildCommands(clientId, config.DEV_GUILD_ID), { body });

        logger.info(`🚀  ${body.length} Guild Commands loaded (${developerOnly} developer-only)`);
    }
}
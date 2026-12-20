import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
    ApplicationCommandOptionType,
    ApplicationCommandType,
    ChatInputCommandInteraction,
    Events,
    GuildMember,
    InteractionType,
    Message,
    MessageCreateOptions,
    MessageEditOptions,
    MessageFlags,
    MessageFlagsBitField,
    MessageFlagsResolvable,
    PermissionFlagsBits,
    PermissionsBitField,
} from "discord.js";
import type BotClient from "../client/BotClient";
import CommandHandler from "../events/client/CommandHandler";
import { WaitForDatabase } from "../services/DatabaseService";
import logger from "./logger";
import { Admitted } from "./security";

/**
 * W-0186: Test-Schnittstelle für den Bot-Tester von Werkhaus. Werkhaus startet
 * den Bot mit docker-compose.bottest.yml ein zweites Mal, mit eigenem Token und
 * nur auf dem Test-Server. Der Tester-Bot schreibt „!t /befehl …“ in einen
 * Kanal, die Schnittstelle schickt das wie einen Slash-Befehl durch den
 * CommandHandler und antwortet als normale Nachricht auf die des Testers.
 *
 * Ohne TESTMODUS=1 und beide IDs ruft BotClient hier nichts auf: kein Listener,
 * keine Sperre für fetch, keine Daten. Die produktiven Compose-Dateien setzen
 * die Variablen nie.
 */

export interface IBotTestConfig {
    readonly guildId: string;
    readonly testerId: string;
}

export const PREFIX = "!t /";
const SNOWFLAKE = /^\d{17,21}$/;

/** Nur mit TESTMODUS=1 und gültigen IDs für Test-Server und Tester-Bot, sonst null. */
export function TestMode(env: NodeJS.ProcessEnv = process.env): IBotTestConfig | null {
    const guildId = env.TEST_GUILD_ID?.trim() ?? "";
    const testerId = env.TESTER_BOT_ID?.trim() ?? "";

    return env.TESTMODUS?.trim() === "1" && SNOWFLAKE.test(guildId) && SNOWFLAKE.test(testerId) ? { guildId, testerId } : null;
}

/** Torwächter: nur vom Tester, nur auf dem Test-Server, nur mit „!t /“. */
export function ForTest(message: { guildId: string | null; author: { id: string }; content: string }, config: IBotTestConfig | null): boolean {
    return config !== null && message.guildId === config.guildId && message.author.id === config.testerId && message.content.startsWith(PREFIX);
}

/* ----------------------------------------------------------
   Zerlegen
   ---------------------------------------------------------- */
export interface ITestCall {
    readonly name: string;
    readonly group: string | null;
    readonly subcommand: string | null;
    readonly options: ReadonlyMap<string, string>;
}

// Ein Teil: name:"Wert mit Leerzeichen", name:wert (darf „:“ enthalten, etwa zeit:20:00) oder ein Wort.
const PART = /\s*(?:([^\s:"]+):(?:"([^"]*)"|([^\s"]*))|([^\s:"]+))(?=\s|$)/y;

/** „!t /befehl [gruppe] [unterbefehl] option:wert option2:"mit Leerzeichen"“. Ein Text heißt: so nicht lesbar, und warum. */
export function ParseTestCommand(text: string): ITestCall | string {
    if (!text.startsWith(PREFIX)) return "Der Befehl beginnt nicht mit „!t /“.";

    const rest = text.slice(PREFIX.length).trimEnd();
    const words: string[] = [];
    const options = new Map<string, string>();

    PART.lastIndex = 0;

    while (PART.lastIndex < rest.length) {
        const start = PART.lastIndex;
        const match = PART.exec(rest);

        if (!match) return `Ab „${rest.slice(start).trim().slice(0, 40)}“ kann ich den Befehl nicht lesen. Werte mit Leerzeichen stehen in "…".`;

        const [, key, quoted, plain, word] = match;

        if (word !== undefined) {
            if (options.size > 0) return `„${word}“ steht hinter den Optionen. Unterbefehle kommen vor die Optionen.`;
            words.push(word);
        } else if (options.has(key!)) {
            return `Die Option „${key}“ steht doppelt da.`;
        } else {
            options.set(key!, quoted ?? plain ?? "");
        }
    }

    if (words.length === 0) return "Hinter „!t /“ fehlt der Befehl.";
    if (words.length > 3) return `Zu viele Wörter vor den Optionen: ${words.join(" ")}. Erlaubt sind Befehl, Gruppe und Unterbefehl.`;

    return { name: words[0]!, group: words.length === 3 ? words[1]! : null, subcommand: words.length === 3 ? words[2]! : (words[1] ?? null), options };
}

/* ----------------------------------------------------------
   Optionen nach der Definition des Befehls
   ---------------------------------------------------------- */
interface IOptionDef {
    readonly name: string;
    readonly type: ApplicationCommandOptionType;
    readonly required?: boolean;
    readonly options?: readonly IOptionDef[];
    readonly choices?: readonly { readonly value: string | number }[];
}

/** Wie CommandInteractionOption bei discord.js: value, bei Nutzern dazu user und member, bei Kanälen channel, bei Rollen role. */
export interface IResolvedOption {
    readonly name: string;
    readonly type: ApplicationCommandOptionType;
    readonly value: string | number | boolean;
    readonly user?: unknown;
    readonly member?: unknown;
    readonly channel?: unknown;
    readonly role?: unknown;
}

const T = ApplicationCommandOptionType;
const MENTION = /^(?:<(?:@[!&]?|#))?(\d{17,21})>?$/;

/** Eine Angabe in den Typ der Option. @tester ist der Tester selbst, sonst ID oder Erwähnung. Ein Text heißt: so nicht. */
async function Value(def: IOptionDef, raw: string, message: Message<true>): Promise<IResolvedOption | string> {
    const base = { name: def.name, type: def.type };
    const id = raw === "@tester" ? message.author.id : (MENTION.exec(raw.trim())?.[1] ?? null);
    let value: string | number | boolean;

    switch (def.type) {
        case T.String:
            value = raw;
            break;
        case T.Integer:
            if (!/^-?\d+$/.test(raw)) return `„${def.name}“ braucht eine ganze Zahl, nicht „${raw}“.`;
            value = Number(raw);
            break;
        case T.Number:
            value = Number(raw);
            if (!raw.trim() || !Number.isFinite(value)) return `„${def.name}“ braucht eine Zahl, nicht „${raw}“.`;
            break;
        case T.Boolean:
            if (raw !== "true" && raw !== "false") return `„${def.name}“ ist true oder false, nicht „${raw}“.`;
            value = raw === "true";
            break;
        case T.User: {
            const user = id ? await message.client.users.fetch(id).catch(() => null) : null;

            if (!user) return `„${def.name}“: Diesen Nutzer gibt es nicht. Gib eine ID, eine Erwähnung oder @tester an.`;

            return { ...base, value: user.id, user, member: await message.guild.members.fetch(user.id).catch(() => null) };
        }
        case T.Channel: {
            const channel = id ? await message.guild.channels.fetch(id).catch(() => null) : null;

            return channel ? { ...base, value: channel.id, channel } : `„${def.name}“: Diesen Kanal gibt es auf dem Test-Server nicht.`;
        }
        case T.Role: {
            const role = id ? await message.guild.roles.fetch(id).catch(() => null) : null;

            return role ? { ...base, value: role.id, role } : `„${def.name}“: Diese Rolle gibt es auf dem Test-Server nicht.`;
        }
        default:
            return `„${def.name}“: Diese Art Option (Anhang, Erwähnbares) kann die Test-Schnittstelle nicht.`;
    }

    if (def.choices?.length && !def.choices.some((choice) => choice.value === value)) {
        return `„${raw}“ ist für „${def.name}“ keine Auswahl. Erlaubt: ${def.choices.map((choice) => choice.value).join(", ")}.`;
    }

    return { ...base, value };
}

/** Prüft wie der Discord-Client: Gruppe, Unterbefehl, bekannte Optionen, Pflichtfelder, Typen und Auswahl. */
export async function ResolveOptions(call: ITestCall, defs: readonly IOptionDef[], message: Message<true>): Promise<IResolvedOption[] | string> {
    let list = defs;
    const nested = defs.some((def) => def.type === T.Subcommand || def.type === T.SubcommandGroup);

    if (call.group) {
        const group = list.find((def) => def.type === T.SubcommandGroup && def.name === call.group);

        if (!group) return `/${call.name} hat keine Gruppe „${call.group}“.`;
        list = group.options ?? [];
    }

    if (call.subcommand || nested) {
        const sub = list.find((def) => def.type === T.Subcommand && def.name === call.subcommand);

        if (!sub) return call.subcommand ? `/${call.name} hat keinen Unterbefehl „${call.subcommand}“.` : `/${call.name} braucht einen Unterbefehl.`;
        list = sub.options ?? [];
    }

    const resolved: IResolvedOption[] = [];

    for (const [name, raw] of call.options) {
        const def = list.find((entry) => entry.name === name);

        if (!def) return `/${call.name} hat keine Option „${name}“.`;

        const option = await Value(def, raw, message);

        if (typeof option === "string") return option;
        resolved.push(option);
    }

    const missing = list.find((def) => def.required && !call.options.has(def.name));

    return missing ? `Die Pflicht-Option „${missing.name}“ fehlt.` : resolved;
}

/** interaction.options wie bei discord.js: falscher Typ oder fehlende Pflicht wirft. */
function Options(call: ITestCall, resolved: readonly IResolvedOption[]) {
    const get = (name: string, types: ApplicationCommandOptionType[], required = false): IResolvedOption | null => {
        const option = resolved.find((entry) => entry.name === name) ?? null;

        if (!option) {
            if (required) throw new TypeError(`Die Option „${name}“ fehlt.`);

            return null;
        }

        if (types.length > 0 && !types.includes(option.type)) throw new TypeError(`Die Option „${name}“ hat einen anderen Typ.`);

        return option;
    };

    return {
        data: resolved,
        get: (name: string, required?: boolean) => get(name, [], required),
        getSubcommand: (required = true) => {
            if (!call.subcommand && required) throw new TypeError("Der Unterbefehl fehlt.");

            return call.subcommand;
        },
        getSubcommandGroup: (required = false) => {
            if (!call.group && required) throw new TypeError("Die Gruppe fehlt.");

            return call.group;
        },
        getString: (name: string, required?: boolean) => (get(name, [T.String], required)?.value as string | undefined) ?? null,
        getInteger: (name: string, required?: boolean) => (get(name, [T.Integer], required)?.value as number | undefined) ?? null,
        getNumber: (name: string, required?: boolean) => (get(name, [T.Number], required)?.value as number | undefined) ?? null,
        getBoolean: (name: string, required?: boolean) => (get(name, [T.Boolean], required)?.value as boolean | undefined) ?? null,
        getUser: (name: string, required?: boolean) => get(name, [T.User], required)?.user ?? null,
        getMember: (name: string) => get(name, [T.User])?.member ?? null,
        getChannel: (name: string, required?: boolean) => get(name, [T.Channel], required)?.channel ?? null,
        getRole: (name: string, required?: boolean) => get(name, [T.Role], required)?.role ?? null,
        // Anhänge nimmt ResolveOptions nicht an: hier gibt es höchstens den Fehler für eine fehlende Pflicht.
        getAttachment: (name: string, required?: boolean) => (get(name, [T.Attachment], required), null),
        getFocused: () => "",
    };
}

/* ----------------------------------------------------------
   Adapter: verhält sich wie eine ChatInputCommandInteraction
   ---------------------------------------------------------- */

/** Antworten als normale Nachricht: ephemer wird sichtbar, keine Erwähnungen, ohne die Felder, die es nur bei Interaktionen gibt. */
export function Outgoing(raw: unknown): Record<string, unknown> {
    const { ephemeral: _ephemeral, fetchReply: _fetchReply, withResponse: _withResponse, flags, ...rest } = (typeof raw === "string" ? { content: raw } : (raw ?? {})) as Record<string, unknown>;

    return {
        ...rest,
        ...(flags === undefined ? {} : { flags: new MessageFlagsBitField(flags as MessageFlagsResolvable).remove(MessageFlags.Ephemeral).bitfield }),
        allowedMentions: { parse: [], repliedUser: false },
    };
}

const TitleOf = (modal: unknown): string => {
    const data = typeof (modal as { toJSON?: unknown })?.toJSON === "function" ? (modal as { toJSON(): { title?: string } }).toJSON() : (modal as { title?: string } | null);

    return data?.title ?? "";
};

/**
 * Jede Antwort geht als Antwort auf die Nachricht des Testers in denselben Kanal
 * (message_reference, daran erkennt Werkhaus sie). deferReply schickt noch
 * nichts, das erste editReply schickt die Nachricht, jedes weitere bearbeitet sie.
 */
export function Adapter(
    message: Message<true>,
    member: GuildMember,
    permissions: Readonly<PermissionsBitField> | null,
    call: ITestCall,
    resolved: readonly IResolvedOption[]
): ChatInputCommandInteraction<"cached"> {
    let answer: Message | null = null;
    const state = { deferred: false, replied: false };
    const send = (raw: unknown) => message.channel.send({ ...Outgoing(raw), reply: { messageReference: message.id } } as MessageCreateOptions);
    const fresh = () => {
        if (state.deferred || state.replied) throw new Error("InteractionAlreadyReplied: Auf diesen Befehl wurde schon geantwortet.");
    };
    const answered = () => {
        if (!state.deferred && !state.replied) throw new Error("InteractionNotReplied: Auf diesen Befehl wurde noch nicht geantwortet.");
    };
    const yes = () => true;
    const no = () => false;

    const it = {
        id: message.id,
        type: InteractionType.ApplicationCommand,
        commandType: ApplicationCommandType.ChatInput,
        commandName: call.name,
        client: message.client,
        user: message.author,
        member,
        guild: message.guild,
        guildId: message.guildId,
        channel: message.channel,
        channelId: message.channelId,
        memberPermissions: permissions,
        createdTimestamp: message.createdTimestamp,
        createdAt: message.createdAt,
        locale: message.guild.preferredLocale,
        guildLocale: message.guild.preferredLocale,
        get deferred() {
            return state.deferred;
        },
        get replied() {
            return state.replied;
        },
        ephemeral: false,
        options: Options(call, resolved),
        isAutocomplete: no,
        isButton: no,
        isModalSubmit: no,
        isStringSelectMenu: no,
        isAnySelectMenu: no,
        isMessageComponent: no,
        isContextMenuCommand: no,
        isUserContextMenuCommand: no,
        isMessageContextMenuCommand: no,
        isCommand: yes,
        isChatInputCommand: yes,
        isRepliable: yes,
        inGuild: yes,
        inCachedGuild: yes,
        inRawGuild: no,
        async reply(raw: unknown) {
            fresh();
            answer = await send(raw);
            state.replied = true;

            return (raw as { withResponse?: boolean } | null)?.withResponse ? { resource: { message: answer } } : answer;
        },
        async deferReply(_raw?: unknown) {
            fresh();
            state.deferred = true;
        },
        async editReply(raw: unknown) {
            answered();
            answer = answer ? await answer.edit(Outgoing(raw) as MessageEditOptions) : await send(raw);
            state.replied = true;

            return answer;
        },
        async followUp(raw: unknown) {
            answered();

            return send(raw);
        },
        async fetchReply() {
            if (!answer) throw new Error("Es gibt noch keine Antwort.");

            return answer;
        },
        async deleteReply() {
            answered();
            await answer?.delete();
            answer = null;
        },
        // Ein Formular kann der Tester nicht ausfüllen: sichtbar wird, dass es aufging, mit seinem Titel.
        async showModal(modal: unknown) {
            fresh();
            answer = await send({ content: `📝 Formular „${TitleOf(modal)}“` });
            state.replied = true;
        },
    };

    return it as unknown as ChatInputCommandInteraction<"cached">;
}

/* ----------------------------------------------------------
   Ablauf
   ---------------------------------------------------------- */
const Note = (message: Message<true>, text: string) =>
    message.channel.send({ content: `🧪 Test-Schnittstelle: ${text}`, reply: { messageReference: message.id }, allowedMentions: { parse: [], repliedUser: false } });

/** default_member_permissions prüft Discord bei echten Slash-Befehlen selbst; "0" heißt nur Administratoren. */
export function MayUse(permissions: Readonly<PermissionsBitField> | null, needed: string | null | undefined): boolean {
    if (needed === null || needed === undefined) return true;

    const bits = BigInt(needed);

    return permissions !== null && permissions.has(bits === 0n ? PermissionFlagsBits.Administrator : bits);
}

/**
 * Eine Nachricht des Testers: zerlegen, die Prüfungen von Discord (Rechte,
 * Optionen), dann wie in ConstructionHandler die Sperrliste (Admitted) und
 * derselbe CommandHandler wie bei echten Slash-Befehlen.
 */
export async function HandleTestMessage(client: BotClient, message: Message, config: IBotTestConfig, handler: Pick<CommandHandler, "Execute">): Promise<void> {
    if (!ForTest(message, config) || !message.inGuild()) return;

    // Marke für Werkhaus: Es schneidet das Protokoll je Befehl an diesen Zeilen zu, nicht nach Uhrzeit (die Uhr in Docker kann abweichen).
    logger.info(`🧪 Test-Befehl ${message.content.slice(2).replace(/\s+/g, " ").trim().slice(0, 200)}`);

    const call = ParseTestCommand(message.content);

    if (typeof call === "string") return void (await Note(message, call));

    const member = message.member ?? (await message.guild.members.fetch(message.author.id));
    const permissions = message.channel.permissionsFor(member);
    const command = client.commands.get(call.name);
    let resolved: IResolvedOption[] = [];

    // Ohne den Befehl antwortet der CommandHandler selbst mit „Unbekannter Befehl“.
    if (command) {
        if (!MayUse(permissions, command.data.default_member_permissions)) {
            return void (await Note(message, `Dir fehlen die Rechte für /${call.name}. Bei Discord wäre der Befehl für dich nicht sichtbar.`));
        }

        const result = await ResolveOptions(call, (command.data.toJSON() as { options?: IOptionDef[] }).options ?? [], message);

        if (typeof result === "string") return void (await Note(message, result));
        resolved = result;
    }

    const interaction = Adapter(message, member, permissions, call, resolved);

    if (!(await Admitted(client, interaction))) return;

    await handler.Execute(interaction);
}

/* ----------------------------------------------------------
   Start im Testmodus
   ---------------------------------------------------------- */

/**
 * Module, die die Testliste (tests/bot-tests.json) auf dem Test-Server braucht.
 * Levels gehört fest zum Bot. Globale Schalter, Zugang und Sperrliste brauchen
 * nichts: Ohne die Tabellen des Admin Dashboards ist alles an, Free Access, niemand gesperrt.
 */
export const TEST_MODULES = ["moderation", "teams", "matchups", "rocket-roulette"];

/** Schaltet TEST_MODULES für den Test-Server ein, was dort schon an ist, bleibt. Nur für TEST_GUILD_ID, nur im Testmodus. */
export async function SeedTestGuild(client: Pick<BotClient, "databaseService" | "settings">, guildId: string): Promise<void> {
    if (!(await WaitForDatabase(client.databaseService))) throw new Error("Die Wegwerf-Datenbank ist nicht erreichbar.");

    const raw = await client.settings.RawModules(guildId);

    await client.settings.Save({ ...(await client.settings.Of(guildId)), modules: [...new Set([...raw, ...TEST_MODULES])].sort() });
}

/** Den Healthcheck in docker-compose.bottest.yml machen diese Datei grün: Befehle geladen, Datenbank befüllt, bei Discord angemeldet. */
export const READY_FILE = path.join(tmpdir(), "rlnexus-bottest-bereit");

export function StartBotTest(client: BotClient, config: IBotTestConfig, loaded: Promise<unknown>, readyFile = READY_FILE): void {
    const handler = new CommandHandler(client);

    client.on(Events.MessageCreate, (message) => {
        void HandleTestMessage(client, message, config, handler).catch((error) => logger.warn(`🧪 Test-Befehl nicht ausgeführt: ${String(error)}`));
    });

    const ready = new Promise<void>((resolve) => (client.isReady() ? resolve() : void client.once(Events.ClientReady, () => resolve())));

    void Promise.all([loaded, SeedTestGuild(client, config.guildId), ready])
        .then(() => writeFile(readyFile, new Date().toISOString()))
        .then(() => logger.info(`🧪 Test-Schnittstelle bereit: Server ${config.guildId}, Tester ${config.testerId}`))
        .catch((error) => logger.error("🧪 Test-Schnittstelle nicht bereit", error));
}

const DISCORD_HOST = /(^|\.)(discord\.com|discord\.gg|discordapp\.com|discordapp\.net|discord\.media)$/i;

export function DiscordOnly(url: string): boolean {
    try {
        const parsed = new URL(url);

        return parsed.protocol === "https:" && DISCORD_HOST.test(parsed.hostname);
    } catch {
        return false;
    }
}

/**
 * Im Testmodus geht fetch nur zu Discord (API und CDN). Alles andere scheitert
 * wie ohne Netz, etwa die Twemoji-Bilder von /hilfe. Was nicht über fetch läuft
 * (Prime, Mails, Galerie-Downloads), braucht Zugangsdaten, die die Compose-Datei nicht setzt.
 */
export function GuardFetch(): void {
    const original = globalThis.fetch;

    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);

        return DiscordOnly(url) ? original(input, init) : Promise.reject(new TypeError(`Testmodus: nur Discord, nicht ${url.slice(0, 80)}`));
    }) as typeof fetch;
}

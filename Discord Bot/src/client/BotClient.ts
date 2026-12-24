import { Client, Collection, GatewayIntentBits, Partials } from "discord.js";
import IBotClient from "../interfaces/client/IBotClient";
import Command from "../structures/Command";
import logger from "../utils/logger";
import ConstructionHandler from "../handler/ContructionHandler";
import { IConfig } from "../interfaces/config/IConfig";
import LoadConfig from "../utils/config";
import Guardian from "../Guardian";
import RunnableService from "../services/RunnableService";
import GalleryService from "../services/GalleryService";
import ConfigService from "../services/ConfigService";
import DevLogsService from "../services/DevLogsService";
import Server from "../Server";
import DashboardService from "../services/DashboardService";
import DatabaseService from "../services/DatabaseService";
import PrimeService from "../services/PrimeService";
import ActivityService from "../services/ActivityService";
import TicketService from "../services/TicketService";
import TranscriptService from "../services/TranscriptService";
import LiveService from "../services/LiveService";
import ApplyChatService from "../services/ApplyChatService";
import ModerationService from "../services/ModerationService";
import StreamService from "../services/StreamService";
import PollService from "../services/PollService";
import GiveawayService from "../services/GiveawayService";
import VoiceService from "../services/VoiceService";
import LevelService from "../services/LevelService";
import MessageService from "../services/MessageService";
import WelcomeService from "../services/WelcomeService";
import LogService from "../services/LogService";
import SelfRoleService from "../services/SelfRoleService";
import AutoModService from "../services/AutoModService";
import AntiVillainService from "../services/AntiVillainService";
import CatalogService from "../services/CatalogService";
import ServerBackupService from "../services/ServerBackupService";
import EpicNameService from "../services/EpicNameService";
import PeakAskService from "../services/PeakAskService";
import AbsenceService from "../services/AbsenceService";
import ApplyService from "../services/ApplyService";
import ApplyDetailService from "../services/ApplyDetailService";
import TeamService from "../services/TeamService";
import TeamMoveService from "../services/TeamMoveService";
import TeamEnrollService from "../services/TeamEnrollService";
import LookingForService from "../services/LookingForService";
import PulseService from "../services/PulseService";
import PresenceService from "../services/PresenceService";
import RankIconService from "../services/RankIconService";
import MatchupService from "../services/MatchupService";
import RoleListService from "../services/RoleListService";
import SixMansService from "../services/SixMansService";
import RouletteService from "../services/RouletteService";
import RankRoleService from "../services/RankRoleService";
import ReportService from "../services/ReportService";
import HelpService from "../services/help/HelpService";
import SettingsService from "../services/settings/SettingsService";
import SupportService from "../services/SupportService";
import ClipService from "../services/ClipService";
import GuildSettings from "../models/GuildSettings";
import DashboardGroups from "../models/DashboardGroups";
import Notifications from "../models/Notifications";
import PlayerRanks from "../models/PlayerRanks";
import PrimeSnapshots from "../models/PrimeSnapshots";
import Clubs from "../models/Clubs";
import Team from "../models/Team";
import PlayerAccount from "../models/PlayerAccount";
import Match from "../models/Match";
import Activity from "../models/Activity";
import TicketSystems from "../models/TicketSystems";
import Tickets from "../models/Tickets";
import TicketBlacklist from "../models/TicketBlacklist";
import TicketTranscripts from "../models/TicketTranscripts";
import UserCodes from "../models/UserCodes";
import ModSettings from "../models/ModSettings";
import ModCases from "../models/ModCases";
import ModuleSettings from "../models/ModuleSettings";
import StreamNotifiers from "../models/StreamNotifiers";
import UserConnections from "../models/UserConnections";
import VoiceHubs from "../models/VoiceHubs";
import TempVoices from "../models/TempVoices";
import VoicePresets from "../models/VoicePresets";
import Levels from "../models/Levels";
import LevelDays from "../models/LevelDays";
import LevelBackfill from "../models/LevelBackfill";
import LevelLog from "../models/LevelLog";
import LevelTop from "../models/LevelTop";
import LevelBoardPosts from "../models/LevelBoardPosts";
import StaffGrants from "../models/StaffGrants";
import StaffGrantLog from "../models/StaffGrantLog";
import StaffGrantService from "../services/StaffGrantService";
import StaffGrantDm from "../services/staffgrant/StaffGrantDm";
import CustomMessages from "../models/CustomMessages";
import AutoResponses from "../models/AutoResponses";
import Polls from "../models/Polls";
import Giveaways from "../models/Giveaways";
import SelfRolePanels from "../models/SelfRolePanels";
import ApplyForms from "../models/ApplyForms";
import LftRequests from "../models/LftRequests";
import MatchupsModel from "../models/Matchups";
import RoleListsModel from "../models/RoleLists";
import AvCasesModel from "../models/AvCases";
import AvTrustModel from "../models/AvTrust";
import AvReportsModel from "../models/AvReports";
import AvIncidentsModel from "../models/AvIncidents";
import AvEventsModel from "../models/AvEvents";
import ServerIdMapModel from "../models/ServerIdMap";
import ServerRestoresModel from "../models/ServerRestores";
import EpicNameCasesModel from "../models/EpicNameCases";
import TeamPeakAsksModel from "../models/TeamPeakAsks";
import TeamAbsences from "../models/TeamAbsences";
import TeamTryouts from "../models/TeamTryouts";
import TryoutService from "../services/TryoutService";
import TeamInfoService from "../services/TeamInfoService";
import AvDebrisModel from "../models/AvDebris";
import { SixMansPlayers, SixMansRounds } from "../models/SixMans";
import RouletteEvenings from "../models/RouletteEvenings";
import RouletteRounds from "../models/RouletteRounds";
import TeamGroups from "../models/TeamGroups";
import ApplySubmissions from "../models/ApplySubmissions";
import ApplyInsights from "../models/ApplyInsights";
import ApplyTranscripts from "../models/ApplyTranscripts";
import SupportWaits from "../models/SupportWaits";
import { ClipEntries, ClipRounds, ClipVotes } from "../models/Clips";
import { GuardFetch, StartBotTest, TestMode } from "../utils/botTest";

export default class BotClient extends Client implements IBotClient {

    config: IConfig;
    constructionHandlers: ConstructionHandler;
    commands: Collection<string, Command>;
    cooldowns: Collection<string, Collection<string, number>>;
    developerMode: boolean;
    guardian: Guardian;
    runnableService: RunnableService;
    galleryService: GalleryService;
    configService: ConfigService;
    devLogsService: DevLogsService;
    server: Server;
    dashboardService: DashboardService;
    databaseService: DatabaseService;
    primeService: PrimeService;
    activityService: ActivityService;
    ticketService: TicketService;
    transcriptService: TranscriptService;
    liveService: LiveService;
    applyChatService: ApplyChatService;
    moderationService: ModerationService;
    streamService: StreamService;
    pollService: PollService;
    giveawayService: GiveawayService;
    voiceService: VoiceService;
    levelService: LevelService;
    messageService: MessageService;
    welcomeService: WelcomeService;
    logService: LogService;
    selfRoleService: SelfRoleService;
    autoModService: AutoModService;
    antiVillainService: AntiVillainService;
    /** W-0085: Bereiche und Module aus dem Admin Dashboard. */
    catalogService: CatalogService;
    serverBackupService: ServerBackupService;
    epicNameService: EpicNameService;
    peakAskService: PeakAskService;
    absenceService: AbsenceService;
    applyService: ApplyService;
    applyDetailService: ApplyDetailService;
    teamService: TeamService;
    /** J-0034: Team Move. */
    teamMoveService: TeamMoveService;
    teamEnrollService: TeamEnrollService;
    tryoutService: TryoutService;
    teamInfoService: TeamInfoService;
    rankRoleService: RankRoleService;
    lookingForService: LookingForService;
    pulseService: PulseService;
    staffGrantService: StaffGrantService;
    presenceService: PresenceService;
    rankIconService: RankIconService;
    matchupService: MatchupService;
    roleListService: RoleListService;
    sixMansService: SixMansService;
    /** W-0087: Rocket Roulette. */
    rouletteService: RouletteService;
    reportService: ReportService;
    helpService: HelpService;
    /** /einstellungen (W-0014 Teil 3) - nicht verwechseln mit settings, den Server-Einstellungen. */
    settingsPanel: SettingsService;
    supportService: SupportService;
    clipService: ClipService;

    // Ein Model je Tabelle. Sie hängen am Client, damit Befehle, Events und
    // Routen dieselbe Instanz benutzen - und damit denselben Cache.
    groups: DashboardGroups;
    notifications: Notifications;
    ranks: PlayerRanks;
    primeSnapshots: PrimeSnapshots;
    clubs: Clubs;
    settings: GuildSettings;
    teams: Team;
    accounts: PlayerAccount;
    matches: Match;
    activity: Activity;
    ticketSystems: TicketSystems;
    tickets: Tickets;
    ticketBlacklist: TicketBlacklist;
    ticketTranscripts: TicketTranscripts;
    userCodes: UserCodes;
    modSettings: ModSettings;
    modCases: ModCases;
    moduleSettings: ModuleSettings;
    streamNotifiers: StreamNotifiers;
    userConnections: UserConnections;
    voiceHubs: VoiceHubs;
    tempVoices: TempVoices;
    voicePresets: VoicePresets;
    levels: Levels;
    levelDays: LevelDays;
    levelBackfill: LevelBackfill;
    levelLog: LevelLog;
    levelTop: LevelTop;
    levelBoardPosts: LevelBoardPosts;
    staffGrants: StaffGrants;
    staffGrantLog: StaffGrantLog;
    customMessages: CustomMessages;
    autoResponses: AutoResponses;
    polls: Polls;
    giveaways: Giveaways;
    selfRolePanels: SelfRolePanels;
    applyForms: ApplyForms;
    teamGroups: TeamGroups;
    applySubmissions: ApplySubmissions;
    applyInsights: ApplyInsights;
    applyTranscripts: ApplyTranscripts;
    lftRequests: LftRequests;
    matchups: MatchupsModel;
    roleLists: RoleListsModel;
    avCases: AvCasesModel;
    avTrust: AvTrustModel;
    avReports: AvReportsModel;
    avIncidents: AvIncidentsModel;
    avEvents: AvEventsModel;
    serverIdMap: ServerIdMapModel;
    serverRestores: ServerRestoresModel;
    epicNameCases: EpicNameCasesModel;
    teamPeakAsks: TeamPeakAsksModel;
    teamAbsences: TeamAbsences;
    teamTryouts: TeamTryouts;
    avDebris: AvDebrisModel;
    sixPlayers: SixMansPlayers;
    sixRounds: SixMansRounds;
    /** W-0087: Rocket Roulette. */
    rouletteEvenings: RouletteEvenings;
    rouletteRounds: RouletteRounds;
    supportWaits: SupportWaits;
    clipRounds: ClipRounds;
    clipEntries: ClipEntries;
    clipVotes: ClipVotes;

    constructor() {
        // Vor super(): die Intents hängen an der Konfiguration, und this gibt es
        // hier noch nicht. Deshalb wird sie einmal in eine lokale Variable geladen.
        const config = LoadConfig();

        // MessageContent bleibt: der Galerie-Upload sammelt Links aus einer Nachricht ein.
        // GuildVoiceStates zählt die Zeit im Sprachkanal für die Server-Übersicht -
        // nicht privilegiert, also ohne Schalter im Developer Portal.
        // GuildMembers ist privilegiert und kommt nur dazu, wenn es in der
        // .env steht - siehe docs/Dashboard.md.
        super({
            intents: [
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildMessages,
                GatewayIntentBits.MessageContent,
                GatewayIntentBits.GuildVoiceStates,
                // ModMail lebt in der DM: ohne dieses Intent bekommt der Bot sie nie
                // zu sehen. Es ist nicht privilegiert.
                GatewayIntentBits.DirectMessages,
                // Bans und Entbannungen - die Moderation schließt damit offene Fälle
                // und hält die Bannliste für /unban aktuell. Nicht privilegiert.
                GatewayIntentBits.GuildModeration,
                // Das Logging System hört auf all das - siehe docs/Logging.md. Keines
                // davon ist privilegiert, im Developer Portal ist also nichts zu tun.
                // Ohne sie schickt Discord die Ereignisse schlicht nicht: ein Emoji,
                // eine Einladung oder eine Reaktion bliebe dann still.
                GatewayIntentBits.GuildExpressions,
                GatewayIntentBits.GuildIntegrations,
                GatewayIntentBits.GuildWebhooks,
                GatewayIntentBits.GuildInvites,
                GatewayIntentBits.GuildMessageReactions,
                GatewayIntentBits.GuildScheduledEvents,
                GatewayIntentBits.AutoModerationConfiguration,
                GatewayIntentBits.AutoModerationExecution,
                ...(config.GUILD_MEMBER_INTENT ? [GatewayIntentBits.GuildMembers] : []),
                // Nur für die Live-Rolle des Twitch Notifiers - privilegiert wie oben.
                ...(config.GUILD_PRESENCE_INTENT ? [GatewayIntentBits.GuildPresences] : []),
            ],
            // Einen DM-Kanal kennt der Bot beim ersten Mal noch nicht - ohne dieses
            // Partial verwirft discord.js die Nachricht, statt sie zu melden.
            // W-0122: Partials.Message, damit auch Bearbeiten und Löschen von Nachrichten
            // außerhalb des Caches ankommt (Auto Mod prüft sonst späte Bearbeitungen nicht).
            partials: [Partials.Channel, Partials.Message],
        });

        // Jedes Modul hat seinen eigenen interactionCreate-Handler, inzwischen gut
        // zwanzig. Das ist kein Leck, Node warnt aber ab elf.
        this.setMaxListeners(50);

        this.config = config;
        this.constructionHandlers = new ConstructionHandler(this);
        this.commands = new Collection();
        this.cooldowns = new Collection();
        this.developerMode = process.argv.includes("--dev");
        this.guardian = new Guardian(this);
        this.runnableService = new RunnableService(this);
        this.galleryService = new GalleryService(this);
        this.configService = new ConfigService(this);
        this.devLogsService = new DevLogsService(this);
        this.server = new Server(this);
        this.dashboardService = new DashboardService(this);
        this.databaseService = new DatabaseService(this);
        this.primeService = new PrimeService(this);
        this.activityService = new ActivityService(this);
        this.ticketService = new TicketService(this);
        this.transcriptService = new TranscriptService(this);
        this.liveService = new LiveService(this);
        this.applyChatService = new ApplyChatService(this);
        this.moderationService = new ModerationService(this);
        this.streamService = new StreamService(this);
        this.pollService = new PollService(this);
        this.giveawayService = new GiveawayService(this);
        this.voiceService = new VoiceService(this);
        this.levelService = new LevelService(this);
        this.messageService = new MessageService(this);
        this.welcomeService = new WelcomeService(this);
        this.logService = new LogService(this);
        this.selfRoleService = new SelfRoleService(this);
        this.autoModService = new AutoModService(this);
        this.antiVillainService = new AntiVillainService(this);
        this.catalogService = new CatalogService([this.config.CONTENT_DIR || null, this.config.CONTENT_DEFAULT_DIR || null]);
        this.serverBackupService = new ServerBackupService(this);
        this.epicNameService = new EpicNameService(this);
        this.peakAskService = new PeakAskService(this);
        this.absenceService = new AbsenceService(this);
        this.applyService = new ApplyService(this);
        this.applyDetailService = new ApplyDetailService(this);
        this.teamService = new TeamService(this);
        this.teamMoveService = new TeamMoveService(this);
        this.teamEnrollService = new TeamEnrollService(this);
        this.tryoutService = new TryoutService(this);
        this.teamInfoService = new TeamInfoService(this);
        this.rankRoleService = new RankRoleService(this);
        this.lookingForService = new LookingForService(this);
        this.pulseService = new PulseService(this);
        this.staffGrantService = new StaffGrantService(this);
        this.staffGrantService.dm = new StaffGrantDm(this);
        this.presenceService = new PresenceService(this);
        this.rankIconService = new RankIconService(this);
        this.matchupService = new MatchupService(this);
        this.roleListService = new RoleListService(this);
        this.sixMansService = new SixMansService(this);
        this.rouletteService = new RouletteService(this);
        this.reportService = new ReportService(this);
        this.helpService = new HelpService(this);
        this.settingsPanel = new SettingsService(this);
        this.supportService = new SupportService(this);
        this.clipService = new ClipService(this);

        this.groups = new DashboardGroups(this);
        this.notifications = new Notifications(this);
        this.ranks = new PlayerRanks(this);
        this.primeSnapshots = new PrimeSnapshots(this);
        this.clubs = new Clubs(this);
        this.settings = new GuildSettings(this);
        this.teams = new Team(this);
        this.accounts = new PlayerAccount(this);
        this.matches = new Match(this);
        this.activity = new Activity(this);
        this.ticketSystems = new TicketSystems(this);
        this.tickets = new Tickets(this);
        this.ticketBlacklist = new TicketBlacklist(this);
        this.ticketTranscripts = new TicketTranscripts(this);
        this.userCodes = new UserCodes(this);
        this.modSettings = new ModSettings(this);
        this.modCases = new ModCases(this);
        this.moduleSettings = new ModuleSettings(this);
        this.streamNotifiers = new StreamNotifiers(this);
        this.userConnections = new UserConnections(this);
        this.voiceHubs = new VoiceHubs(this);
        this.tempVoices = new TempVoices(this);
        this.voicePresets = new VoicePresets(this);
        this.levels = new Levels(this);
        this.levelDays = new LevelDays(this);
        this.levelBackfill = new LevelBackfill(this);
        this.levelLog = new LevelLog(this);
        this.levelTop = new LevelTop(this);
        this.levelBoardPosts = new LevelBoardPosts(this);
        this.staffGrants = new StaffGrants(this);
        this.staffGrantLog = new StaffGrantLog(this);
        this.customMessages = new CustomMessages(this);
        this.autoResponses = new AutoResponses(this);
        this.polls = new Polls(this);
        this.giveaways = new Giveaways(this);
        this.selfRolePanels = new SelfRolePanels(this);
        this.applyForms = new ApplyForms(this);
        this.applySubmissions = new ApplySubmissions(this);
        this.applyInsights = new ApplyInsights(this);
        this.applyTranscripts = new ApplyTranscripts(this);
        this.teamGroups = new TeamGroups(this);
        this.lftRequests = new LftRequests(this);
        this.matchups = new MatchupsModel(this);
        this.roleLists = new RoleListsModel(this);
        this.avCases = new AvCasesModel(this);
        this.avTrust = new AvTrustModel(this);
        this.avReports = new AvReportsModel(this);
        this.avIncidents = new AvIncidentsModel(this);
        this.avEvents = new AvEventsModel(this);
        this.serverIdMap = new ServerIdMapModel(this);
        this.serverRestores = new ServerRestoresModel(this);
        this.epicNameCases = new EpicNameCasesModel(this);
        this.teamPeakAsks = new TeamPeakAsksModel(this);
        this.teamAbsences = new TeamAbsences(this);
        this.teamTryouts = new TeamTryouts(this);
        this.avDebris = new AvDebrisModel(this);
        this.sixPlayers = new SixMansPlayers(this);
        this.sixRounds = new SixMansRounds(this);
        this.rouletteEvenings = new RouletteEvenings(this);
        this.rouletteRounds = new RouletteRounds(this);
        this.supportWaits = new SupportWaits(this);
        this.clipRounds = new ClipRounds(this);
        this.clipEntries = new ClipEntries(this);
        this.clipVotes = new ClipVotes(this);
    }

    Init(): void {
        this.guardian.Initialize();

        // W-0186: Test-Schnittstelle für den Werkhaus-Bot-Tester (utils/botTest.ts). Nur mit
        // TESTMODUS=1 und beiden IDs, sonst null: dann gibt es keinen Listener und keine Sperre.
        const test = TestMode();

        if (test) GuardFetch();

        logger.asciiBanner();
        logger.info(`🤖 Bot Mode: ${this.developerMode ? "Development" : "Production"}`);

        logger.beforeExit(async (signal) => {
            logger.info(`🛑 Shutting down (${signal})...`);
            this.runnableService.Stop();
            this.configService.Unwatch();
            await this.server.Stop();
            // Vor dem Schließen der Datenbank: die letzte Minute Aktivität soll noch hinein.
            await this.activityService.Stop();
            await this.databaseService.Close();
            this.primeService.Close();
            await this.destroy();
            logger.info("👋 Discord connection closed");
        });

        // Bewusst ohne await: eine nicht erreichbare Datenbank meldet sich im Log
        // und hält den Start nicht auf. Was sie braucht, prüft jeder Aufrufer
        // über databaseService.Ready.
        this.databaseService.Connect().catch((err) => logger.error("🗄️  Datenbank konnte nicht starten", err));

        this.runnableService.Initialize().catch((err) => logger.error("🔄 RunnableService konnte nicht starten", err));
        this.galleryService.Initialize().catch((err) => logger.error("🖼️  Galerie konnte nicht starten", err));

        // Live Tickets: Nachrichten in Ticket-Kanälen gehen an offene Dashboards.
        this.liveService.Initialize();
        this.applyChatService.Initialize();

        // Logging: gut zwanzig Zuhörer auf einmal, siehe services/LogService.ts.
        this.logService.Initialize();

        // Neue Kanäle, Rollen und Emojis landen ohne Neuladen in offenen Dashboards.
        this.pulseService.Initialize();

        // Zählt Nachrichten, Sprachkanäle und Beitritte mit und schreibt einmal
        // pro Minute gebündelt weg - siehe docs/Activity.md.
        this.activityService.Start();

        // W-0085: Bereiche und Module aus dem Admin Dashboard für Dashboard und /hilfe.
        this.catalogService.Start();

        this.configService
            .Initialize()
            .then(() => {
                if (this.developerMode) this.configService.Watch();
            })
            .catch((err) => logger.error("⚙️  Konfigurationen konnten nicht geladen werden", err));

        this.server.Start().catch((err) => logger.error("🌐 Server konnte nicht starten", err));

        const handlers = this.LoadContructionHandlers();

        handlers.catch((err) => logger.error("🚀 Events oder Commands konnten nicht geladen werden", err));
        if (test) StartBotTest(this, test, handlers);

        this.login(this.developerMode ? this.config.DEV_CLIENT_TOKEN : this.config.CLIENT_TOKEN)
            .catch((err) => { console.error(err); });
    }

    async LoadContructionHandlers(): Promise<void> {
        await this.constructionHandlers.LoadEvents();
        await this.constructionHandlers.LoadCommands();
    }
}

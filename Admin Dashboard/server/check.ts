/**
 * Prüft das Sicherheitsrelevante am Admin-Server, ohne Discord, ohne Bot und
 * ohne Datenbank. Discord und Bot werden nachgestellt.
 *
 *   npm run check
 *
 * Absichtlich ohne Test-Framework, wie die Checks im Bot. Endet mit Exit-Code
 * 1, sobald etwas nicht stimmt.
 */
import { checkAccess } from "./checks/access.check.ts";
import { checkActivity } from "./checks/activity.check.ts";
import { checkAuth } from "./checks/auth.check.ts";
import { checkBackups } from "./checks/backups.check.ts";
import { checkBallcam } from "./checks/ballcam.check.ts";
import { checkBeta } from "./checks/beta.check.ts";
import { checkBot } from "./checks/bot.check.ts";
import { checkConfig } from "./checks/config.check.ts";
import { checkContact } from "./checks/contact.check.ts";
import { checkCommands } from "./checks/commands.check.ts";
import { checkContent } from "./checks/content.check.ts";
import { checkDev } from "./checks/dev.check.ts";
import { checkTeamChannelStates } from "./checks/team-channel-states.check.ts";
import { checkPerformance } from "./checks/performance.check.ts";
import { checkFormat } from "./checks/format.check.ts";
import { checkWartungPage } from "./checks/wartung-page.check.ts";
import { finish } from "./checks/harness.ts";
import { checkInput } from "./checks/input.check.ts";
import { checkLogParse } from "./checks/logparse.check.ts";
import { checkMail } from "./checks/mail.check.ts";
import { checkChangelog } from "./checks/changelog.check.ts";
import { checkPartners } from "./checks/partners.check.ts";
import { checkMedia } from "./checks/media.check.ts";
import { checkSiteContent } from "./checks/site-content.check.ts";
import { checkMessages } from "./checks/messages.check.ts";
import { checkModules } from "./checks/modules.check.ts";
import { checkNav } from "./checks/nav.check.ts";
import { checkRoutes } from "./checks/routes.check.ts";
import { checkSession } from "./checks/session.check.ts";
import { checkShop } from "./checks/shop.check.ts";
import { checkSearch } from "./checks/search.check.ts";
import { checkServers } from "./checks/servers.check.ts";
import { checkSecurity } from "./checks/security.check.ts";
import { checkCache } from "./checks/cache.check.ts";
import { checkDumps } from "./checks/dumps.check.ts";
import { checkNames } from "./checks/names.check.ts";
import { checkStudio } from "./checks/studio.check.ts";
import { checkPartnerStudio } from "./checks/partner-studio.check.ts";
import { checkNewsStudio } from "./checks/news-studio.check.ts";
import { checkUserdata } from "./checks/userdata.check.ts";
import { checkStatus, checkStatusHistoryKept, checkStatusRoutes } from "./checks/status.check.ts";

await checkConfig();
await checkSession();
await checkAccess();
await checkAuth();
await checkBot();
await checkFormat();
await checkNav();
await checkSearch();
await checkUserdata();
await checkServers();
await checkSecurity();
await checkMessages();
await checkChangelog();
await checkPartners();
await checkMedia();
await checkSiteContent();
await checkCache();
await checkDumps();
await checkNames();
await checkInput();
await checkContact();
await checkRoutes();
await checkContent();
await checkCommands();
await checkLogParse();
await checkStatus();
await checkStatusRoutes();
await checkStatusHistoryKept();
await checkDev();
checkTeamChannelStates();
await checkPerformance();
await checkMail();
await checkShop();
await checkBackups();
await checkBeta();
await checkBallcam();
await checkModules();
await checkWartungPage();
await checkStudio();
await checkPartnerStudio();
await checkNewsStudio();
await checkActivity();

finish();

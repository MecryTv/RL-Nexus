/**
 * Prüft Logik und Sicherheit ohne Netz und ohne Datenbank.
 *
 *   npm run check              alles
 *   npm run check -- config    nur passende Bereiche
 *
 * Absichtlich ohne Test-Framework, wie im Admin Dashboard.
 */
import { checkAccess } from "./checks/access.check.ts";
import { checkActivity } from "./checks/activity.check.ts";
import { checkApp } from "./checks/app.check.ts";
import { checkAuth } from "./checks/auth.check.ts";
import { checkBeta } from "./checks/beta.check.ts";
import { checkChat } from "./checks/chat.check.ts";
import { checkCompare } from "./checks/compare.check.ts";
import { checkCommands } from "./checks/commands.check.ts";
import { checkConfig } from "./checks/config.check.ts";
import { checkCooldown } from "./checks/cooldown.check.ts";
import { checkDemo } from "./checks/demo.check.ts";
import { checkEditor } from "./checks/editor.check.ts";
import { checkEpic } from "./checks/epic.check.ts";
import { checkEvents } from "./checks/events.check.ts";
import { checkEventsub } from "./checks/eventsub.check.ts";
import { checkFormat } from "./checks/format.check.ts";
import { checkFx } from "./checks/fx.check.ts";
import { finish } from "./checks/harness.ts";
import { checkHelix } from "./checks/helix.check.ts";
import { checkLoop } from "./checks/loop.check.ts";
import { checkMe } from "./checks/me.check.ts";
import { checkOverlay } from "./checks/overlay.check.ts";
import { checkOverview } from "./checks/overview.check.ts";
import { checkPlaceholders } from "./checks/placeholders.check.ts";
import { checkPrime } from "./checks/prime.check.ts";
import { checkRanks } from "./checks/ranks.check.ts";
import { checkRecheck } from "./checks/recheck.check.ts";
import { checkSearch } from "./checks/search.check.ts";
import { checkSession } from "./checks/session.check.ts";
import { checkStats } from "./checks/stats.check.ts";
import { checkStudio } from "./checks/studio.check.ts";
import { checkToken } from "./checks/token.check.ts";
import { checkTimers } from "./checks/timers.check.ts";
import { checkTrackerSession } from "./checks/tracker-session.check.ts";
import { checkViewers } from "./checks/viewers.check.ts";

const CHECKS: Readonly<Record<string, () => Promise<void>>> = {
    config: checkConfig,
    app: checkApp,
    ranks: checkRanks,
    prime: checkPrime,
    session: checkSession,
    access: checkAccess,
    auth: checkAuth,
    beta: checkBeta,
    helix: checkHelix,
    recheck: checkRecheck,
    me: checkMe,
    epic: checkEpic,
    events: checkEvents,
    search: checkSearch,
    compare: checkCompare,
    stats: checkStats,
    sessions: checkTrackerSession,
    loop: checkLoop,
    overview: checkOverview,
    activity: checkActivity,
    format: checkFormat,
    overlay: checkOverlay,
    studio: checkStudio,
    editor: checkEditor,
    fx: checkFx,
    demo: checkDemo,
    placeholders: checkPlaceholders,
    cooldown: checkCooldown,
    commands: checkCommands,
    token: checkToken,
    eventsub: checkEventsub,
    chat: checkChat,
    timers: checkTimers,
    viewers: checkViewers,
};

const wanted = process.argv.slice(2);

for (const [name, run] of Object.entries(CHECKS)) {
    if (wanted.length === 0 || wanted.includes(name)) await run();
}

const unknown = wanted.filter((name) => !(name in CHECKS));

if (unknown.length > 0) {
    console.log(`\n  Diese Bereiche gibt es nicht: ${unknown.join(", ")}`);
    process.exit(1);
}

finish();

import type { JSX } from "react";
import { Route, RouterProvider, createBrowserRouter, createRoutesFromElements } from "react-router-dom";
import { Shell } from "./components/Shell";
import { RequireDeveloper } from "./session/RequireDeveloper";
import { RequireSession } from "./session/RequireSession";
import { SessionProvider } from "./session/SessionProvider";
import { ToastProvider } from "./toast/ToastProvider";

/**
 * Jede Seite kommt in ihrem eigenen Bündel.
 *
 * Nicht `element`, sondern `lazy` des Routers: Er lädt das Bündel, bevor er
 * umschaltet, und lässt die alte Seite so lange stehen. React.lazy würde
 * stattdessen sofort umschalten und einen leeren Rahmen zeigen. Dass gerade
 * geladen wird, sagt der Balken in der Shell.
 *
 * Nur Shell, Sitzung und Toasts liegen im Hauptbündel: ohne sie geht nichts.
 */
type Page = () => JSX.Element;

const page =
    <K extends string>(load: () => Promise<Record<K, Page>>, name: K) =>
    async (): Promise<{ Component: Page }> => ({ Component: (await load())[name] });

/** Dasselbe für die Developer-Seiten, die hinter der Rollenprüfung liegen. */
const devPage =
    <K extends string>(load: () => Promise<Record<K, Page>>, name: K) =>
    async (): Promise<{ Component: Page }> => {
        const Inner: Page = (await load())[name];

        return {
            Component: () => (
                <RequireDeveloper>
                    <Inner />
                </RequireDeveloper>
            ),
        };
    };

/**
 * Ein Data Router statt <BrowserRouter>: Nur damit gibt es useBlocker, und das
 * braucht jeder Editor, um vor ungespeicherten Änderungen zu warnen.
 */
const router = createBrowserRouter(
    createRoutesFromElements(
        <>
            <Route path="/anmelden" lazy={page(() => import("./pages/LoginPage"), "LoginPage")} />
            <Route
                element={
                    <RequireSession>
                        <Shell />
                    </RequireSession>
                }
            >
                <Route index lazy={page(() => import("./pages/OverviewPage"), "OverviewPage")} />
                <Route path="aktivitaet" lazy={page(() => import("./activity/ActivityPage"), "ActivityPage")} />
                <Route path="server" lazy={page(() => import("./pages/ServersPage"), "ServersPage")} />
                <Route path="gruppen" lazy={page(() => import("./pages/GroupsPage"), "GroupsPage")} />
                <Route path="backups" lazy={page(() => import("./backups/BackupsPage"), "BackupsPage")} />
                <Route path="beta" lazy={page(() => import("./beta/BetaPage"), "BetaPage")} />
                <Route path="ballcam" lazy={page(() => import("./ballcam/BallcamPage"), "BallcamStreamers")} />
                <Route path="ballcam/zugang" lazy={page(() => import("./ballcam/BallcamPage"), "BallcamAccess")} />
                <Route path="ballcam/grenzen" lazy={page(() => import("./ballcam/BallcamPage"), "BallcamLimits")} />
                <Route path="module" lazy={page(() => import("./modules/BotModulesPage"), "BotModulesPage")} />
                <Route path="freigaben" lazy={page(() => import("./servers/FreigabenPage"), "FreigabenPage")} />
                <Route path="backups/:guildId" lazy={page(() => import("./backups/ServerBackupsPage"), "ServerBackupsPage")} />
                <Route path="backups/:guildId/zurueckladen/:backupId" lazy={page(() => import("./backups/RestoreWizard"), "RestoreWizard")} />
                <Route path="status" lazy={page(() => import("./pages/IncidentsPage"), "IncidentsPage")} />
                <Route path="status/discord" lazy={page(() => import("./pages/IncidentsPage"), "IncidentsPage")} />
                <Route path="meldungen" lazy={page(() => import("./pages/NotificationsPage"), "NotificationsPage")} />
                <Route path="post" lazy={page(() => import("./pages/MailPage"), "MailPage")} />
                <Route path="post/formular/:id?" lazy={page(() => import("./pages/MailPage"), "MailRedirect")} />
                <Route path="post/alle/:account?/:uid?" lazy={page(() => import("./pages/MailPage"), "MailAllRedirect")} />
                <Route path="post/:account/:folder/:uid?" lazy={page(() => import("./pages/MailPage"), "MailPage")} />
                <Route path="kontakt/:id?" lazy={page(() => import("./pages/MailPage"), "MailRedirect")} />
                <Route path="webseite/banner" lazy={page(() => import("./pages/BannerPage"), "BannerPage")} />
                <Route path="webseite/team" lazy={page(() => import("./pages/TeamPage"), "TeamPage")} />
                <Route path="webseite/module" lazy={page(() => import("./pages/ModulesPage"), "ModulesPage")} />
                <Route path="webseite/module/:id" lazy={page(() => import("./pages/ModuleEditorPage"), "ModuleEditorPage")} />
                {/* Eigene Adresse statt /module/neu: so kann keine Modul-ID damit kollidieren. */}
                <Route path="webseite/neues-modul" lazy={page(() => import("./pages/ModuleEditorPage"), "ModuleEditorPage")} />
                {/* W-0062 Teil 2: News und Partner/Sponsorings mit ihren Studios. */}
                <Route path="webseite/news" lazy={page(() => import("./news/NewsPage"), "NewsPage")} />
                <Route path="webseite/news/:id" lazy={page(() => import("./news/NewsEditorPage"), "NewsEditorPage")} />
                <Route path="webseite/partner" lazy={page(() => import("./partners/PartnersPage"), "PartnersPage")} />
                <Route path="webseite/partner/:id" lazy={page(() => import("./partners/PartnerEditorPage"), "PartnerEditorPage")} />
                <Route path="datenschutz/loeschungen" lazy={page(() => import("./userdata/DeletionsPage"), "DeletionsPage")} />
                <Route path="datenschutz/regeln" lazy={page(() => import("./userdata/RulesPage"), "RulesPage")} />
                <Route path="datenschutz/nachrichten" lazy={page(() => import("./messages/MessagesPage"), "MessagesPage")} />
                <Route path="datenschutz/:id?" lazy={page(() => import("./userdata/UserdataPage"), "UserdataPage")} />
                <Route path="sicherheit" lazy={page(() => import("./security/BansPage"), "BansPage")} />
                <Route path="sicherheit/sperre/:id" lazy={page(() => import("./security/BanProfilePage"), "BanProfilePage")} />
                <Route path="sicherheit/verdacht" lazy={page(() => import("./security/SuspectsPage"), "SuspectsPage")} />
                <Route path="sicherheit/vpn" lazy={page(() => import("./security/VpnPage"), "VpnPage")} />
                <Route path="shop/produkte" lazy={page(() => import("./shop/ProductsPage"), "ProductsPage")} />
                <Route path="shop/kunden" lazy={page(() => import("./shop/CustomersPage"), "CustomersPage")} />
                <Route path="shop/einstellungen" lazy={page(() => import("./shop/ShopSettingsPage"), "ShopSettingsPage")} />
                <Route path="dev/logs" lazy={devPage(() => import("./pages/LogsPage"), "LogsPage")} />
                <Route path="dev/logs/:n" lazy={devPage(() => import("./pages/LogViewPage"), "LogViewPage")} />
                <Route path="dev/datenbank/:table?" lazy={devPage(() => import("./pages/DatabasePage"), "DatabasePage")} />
                <Route path="dev/redis/:area?" lazy={devPage(() => import("./pages/RedisPage"), "RedisPage")} />
                <Route path="dev/sicherungen" lazy={devPage(() => import("./pages/DumpsPage"), "DumpsPage")} />
                <Route path="dev/technik" lazy={devPage(() => import("./pages/TechPage"), "TechPage")} />
                <Route path="dev/leistung" lazy={devPage(() => import("./performance/PerformancePage"), "PerformancePage")} />
                <Route path="dev/leistung/langsam" lazy={devPage(() => import("./performance/PerformancePage"), "PerformancePage")} />
                <Route path="dev/wartung" lazy={devPage(() => import("./pages/MaintenancePage"), "MaintenancePage")} />
                <Route path="dev/protokoll" lazy={devPage(() => import("./pages/AuditPage"), "AuditPage")} />
                <Route path="dev/team-kanaele" lazy={devPage(() => import("./teamchannels/TeamChannelsPage"), "TeamChannelsPage")} />
                <Route path="dev/changelog" lazy={devPage(() => import("./changelog/ChangelogPage"), "ChangelogPage")} />
                <Route path="*" lazy={page(() => import("./pages/NotFoundPage"), "NotFoundPage")} />
            </Route>
        </>
    )
);

export function App(): JSX.Element {
    return (
        <SessionProvider>
            <ToastProvider>
                <RouterProvider router={router} />
            </ToastProvider>
        </SessionProvider>
    );
}

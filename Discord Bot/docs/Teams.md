# RL Team-Übersicht

Die Kader eines Servers: Teams mit Name, Kürzel, Captain, Co-Captain, Trial, Coach und Manager, gegliedert in Kategorien, mit Links zu ihren Ligen und angezeigt in einem Kanal. **Von Hand kommt nur der Peak** — Name, aktuelle MMR und Rang holt der Bot über den Epic-Namen aus [Prime](Prime.md).

Das Modul heißt `teams` und wird unter *Module* eingeschaltet (oder `/module an modul:teams`).

---

## Ein Team

| | |
|---|---|
| **Name** | Steht auf der Karte im Kanal |
| **Kürzel** | Zwei bis vier Zeichen, etwa `VYX` |
| **Region** | Wo das Team spielt, etwa „EU“, bis 16 Zeichen, freiwillig. Steht auf der gezeichneten Karte und als `{team.region}` |
| **Beschreibung** | Ein, zwei Sätze über das Team |
| **Kategorie** | Unter welcher Überschrift es im Hub steht — oder gar keine |
| **Farbe** | Der Rand der Karte |
| **Logo** | Aus dem [Gallery System](Gallery.md) oder als Link |
| **Rolle** | Steht in der Karte als `{team.role}` und geht an jeden im Kader (siehe [Rollen im Kader](#rollen-im-kader)) |
| **Ligen** | Bis zu fünf Links auf Ligen oder Turniere, je mit Namen und `https://`-Adresse. In der Nachricht stehen sie mit `{team.leagues}` |
| **Kanäle** | Entweder eine **ganze Kategorie** — dann gehört alles darin dazu — oder einzeln ausgesuchte **Text- und Sprachkanäle**, bis zu zehn je Sorte |

Bis zu 40 Teams, 12 Kategorien und 12 Spieler je Team.

### Der Kader

Je Spieler wird zuerst das **Mitglied** gewählt. Hat es sein Epic-Konto verbunden (`/rank link`), trägt der Bot den Epic-Namen selbst ein — sonst sagt die Zeile das und der Name wird von Hand ergänzt. Dazu kommen die **Aufgabe**, ein freiwilliger **Anzeigename** und die **Peaks**.

| Aufgabe | Steht in der Aufstellung | Zählt in die Team-MMR |
|---|---|---|
| Captain, Co-Captain, Stamm, Ersatz | ja | ja |
| Trial | ja | nein: der Platz ist noch nicht fest |
| Coach, Manager | nein | nein |

Die Aufgabe **Analyst** gibt es nicht mehr. Wer sie noch im Kader hat, steht beim Lesen als Coach da (`models/Team.ts`) und zählt damit weiter nicht mit.

Wer eine Discord-ID hat, steht zusätzlich in `team_members` — darüber läuft „in welchem Team bin ich?" und die Zuordnung der Partien.

Angezeigt werden **die Peaks, mit denen gerechnet wird**: bei WTSI 2v2 und 3v3, bei einer eigenen Rechnung genau die, deren Platzhalter darin vorkommen. **1v1 steht immer dabei** (Pflicht in der Peak-DM, J-0073). Nimmt die Rechnung nur aktuelle Werte, steht dort statt der Felder ein Satz, dass kein Peak nötig ist.

**Peak leer lassen ist erlaubt.** Dann gilt der aktuelle Wert aus Prime als Peak; die Playlist fällt also nicht aus der Rechnung, nur der Schutz gegen Deranking fehlt.

---

## Rollen im Kader

Wer mit Discord-Konto im Kader steht, bekommt bis zu zwei Rollen:

| | |
|---|---|
| **Die Rolle seines Teams** | Am Team unter *Rolle* |
| **Die Rolle seiner Aufgabe** | Unter *Rollen im Kader → Rolle je Aufgabe*, eine je Aufgabe für alle Teams: wer irgendwo Captain ist, bekommt @Captain |

Geht jemand aus dem Kader – entfernt, Team gelöscht, andere Aufgabe, andere Rolle am Team –, nimmt der Bot die Rolle wieder. Genommen wird **nur, was vorher zum Kader gehörte**: eine Rolle, die jemand von Hand bekommen hat, bleibt. Wer in zwei Teams Captain ist, behält @Captain, bis er es nirgends mehr ist.

Gerechnet wird vorher gegen nachher (`RoleTargets()` und `RolePlan()` in `services/TeamService.ts`). Den Unterschied arbeitet der Bot im Hintergrund ab, je Server der Reihe nach – zwei Speichern kurz hintereinander überholen sich nicht. Beim Speichern eines Teams kommt der ganze Kader dran: wer seine Rolle verloren hat, bekommt sie zurück.

| Schalter | |
|---|---|
| **Rollen vergeben** (Vorgabe: an) | Aus: der Bot gibt und nimmt nichts mehr, wer eine Rolle hat, behält sie. Wieder an: die Kader bekommen ihre Rollen |
| **Jetzt abgleichen** | Geht alle Kader durch. Wem eine Rolle fehlt, der bekommt sie; wer eine dieser Rollen hat und in keinem Kader steht, verliert sie – auch wenn er sie von Hand bekam. Ohne Members-Intent sieht der Bot dabei nur Mitglieder, die er gerade kennt |

Was im Weg steht, zeigt das Dashboard über den Rollen: fehlt „Rollen verwalten“, steht eine Rolle über der Bot-Rolle oder gehört sie einer Integration. Speichern lässt sich trotzdem.

### Eintragen per Kontextmenü (J-0075, vorher „Team-Rolle trägt in den Kader ein“, J-0072)

Das Kontextmenü „Ins Team eintragen“ geht, **sobald das Modul Teams an ist** (Chef-Entscheidung J-0075: nicht an einen Schalter gehängt, sonst blockierte der Standard „aus“ den Hauptweg). Der Schalter **„Austragen bei Rollenentzug“** unter *Eintragen und Austragen* im Bot-Dashboard (Einstellung `join.enabled`, Vorgabe **aus**, Name im Code unverändert, um keine Daten umzustellen) betrifft **nur noch das Austragen**, wenn jemand seine Team-Rolle von außen verliert. Dazu der **Kanal für Willkommenskarten**.

> **Eine Team-Rolle zu bekommen trägt niemanden mehr ein.** Eingetragen wird nur durch das Server-Team (Service `TeamService.AddByStaff`, die Oberfläche dafür ist ein Kontextmenü-Befehl). Der Schalter „Austragen bei Rollenentzug“ gilt nur für das Austragen: aus = ein Rollenentzug lässt den Kader, wie er ist.

**Der Befehl „Ins Team eintragen“** (Rechtsklick auf ein Mitglied → Apps, Teil B von J-0075): Eine Karte je Schritt, alles nur für den Auslösenden sichtbar: Team wählen (bei mehr als 25 Teams zwei Menüs „Teams 1 – 25“, „Teams 26 – 40“; volle Teams zeigen „Kader voll (x/max)“), Rolle wählen, bestätigen (mit „Kader x/max → x+1/max“). Danach entweder „Eingetragen“ (nichts fehlt, sofort offiziell, keine DM) oder „Eingetragen, Peaks fehlen“ (ausstehend, DM mit zwei Schritten: Peaks bzw. Epic-Namen eintragen, danach kommt die Team-Rolle). Jeder Schritt prüft Modul, Schalter und Rechte neu; nach 5 Minuten ohne Klick läuft die Karte ab; pro Auslösendem und Zielperson gilt nur die neueste Auswahl. Der Befehl hat bewusst kein `setDefaultMemberPermissions`, die Rechte prüft der Service; wer nicht zum Server-Team gehört (auch Captains, Co-Captains und Manager, ab J-0076), bekommt „⚠ Eintragen nicht möglich: Das darf nur das Server-Team.“ - beim Start und bei jedem Klick. Nur das Kontextmenü ist eingeschränkt: `MayAdd` nutzt nur `AddByStaff`; Dashboard und Tryout-Annahme (`MayTryout`) sind unverändert. Code: `commands/user/TeamEnroll.ts`, `services/TeamEnrollService.ts`, `builder/TeamEnrollView.ts`, `events/teams/TeamEnrollInteractions.ts`.

**Drossel und Namen:** DMs und Willkommenskarten laufen je Server nacheinander (`utils/guildthrottle.ts`, 1,5 s Pause nach jedem Auftrag und zwischen Karte und DM, höchstens 50 wartende Aufträge je Server; weitere werden verworfen und im Log vermerkt, der Kader-Eintrag steht trotzdem; jeder Auftrag hat eine Zeitgrenze von 30 s: hängt ein Discord-Aufruf länger, gibt es eine Warnung und der nächste Auftrag kommt dran). Die Kader-Einträge selbst bleiben in der Rollen-Schlange und sofort. Namen von Spielern, Teams und Servern gehen durch `utils/safetext.ts`: Markdown und `[Text](Adresse)` sind escaped, `<@id>`, `<#id>`, `<@&id>`, `@everyone` erscheinen nicht als Erwähnung. Dazu bleibt `allowedMentions: { parse: [] }`.

**Ablauf**

1. **Eintragen:** `AddByStaff(guild, actor, target, teamId, role)` prüft Modul, Bot-Ziel, Server des Ziels, Aufgabe, Team, Rechte, Stab, Team-Rolle und Bot-Rechte (alles vor dem Speichern) und liest dann in der Rollen-Schlange des Servers den Kader frisch: schon drin (`already`) und Kader voll (`full`, **Ausstehende belegen Plätze**). Zwei gleichzeitige Aufrufe tragen nicht doppelt ein.
   **Rechte:** das Server-Team (Besitzer, „Server verwalten“, Rollen aus `tryout.staffRoles` - dieselbe Einstellung wie bei Tryouts, `IsServerTeam`, keine neue Einstellung) für jedes Team und jede Aufgabe, gemessen an der Rollenhierarchie wie beim Speichern eines Teams (`NewRoleProblem`: „Rollen verwalten“, Team- und Aufgaben-Rolle unter der eigenen höchsten Rolle, der Besitzer immer; sonst `actor_hierarchy`). **Nur** das Server-Team (J-0076): Die Führung eines Teams (Captain, Co-Captain, Manager) bekommt `no_rights`, `ListForMenu` ist für sie leer. Staff darf sich selbst eintragen. Reihenfolge der Aufgaben im Menü: Stamm, Ersatz, Trial, Captain, Co-Captain, Coach, Manager.
2. **Ausstehend:** Fehlen Pflicht-Peaks oder Epic-Name, wird der Eintrag mit `via: "staff"` und `pending: true` gespeichert (JSON in `teams.players`, keine Migration) und die DM geht raus. Ausstehende belegen einen Platz, zählen aber nicht als offiziell: keine Team-Rolle, keine Aufgaben-Rolle (`RoleTargets`), kein Eintrag in `team_members`, nicht in Anzeige und Team-MMR (`TeamService.Look` führt sie getrennt in `view.pending`), keine Rechte als Führung, nicht bei Abmeldungen, Matchups, Tryout-Kanälen und -Pings.
3. **Steht schon alles** (Peaks und Epic-Name, auch aus einem anderen Team der Person): sofort offiziell - Team-Rolle (mit Merker `MarkBotRole`), Aufgaben-Rolle über den Plan, Willkommenskarte, keine DM.
4. **Nach der Eingabe** in der DM (`Submit`) macht `TeamService.Activate` den Eintrag offiziell (Flag weg, Team-Rolle, Aufgaben-Rolle, Übersicht) und danach kommt die **Willkommenskarte**. Klappt die Rolle nicht, bleibt der Eintrag offiziell, das Log warnt und der Rollen-Plan („Jetzt abgleichen“, Plan beim Speichern) holt sie nach. Ein zweiter Aufruf tut nichts (keine zweite Rolle, keine zweite Karte). Tragen Captain oder Dashboard die Peaks ein (`SaveTeam`) oder prüft der stündliche Zeitgeber, wird der Eintrag über `PeakAskService.Settle` genauso offiziell.
   Die Karte geht in den ersten Textkanal des Teams (bei einer Kategorie der erste Textkanal darin), sonst in den Kanal aus den Einstellungen; ist keiner da, wird nichts gepostet. Sie steht je Team genau einmal (`welcomes` in `team_peak_asks`) und wird danach nur bearbeitet. Gebaut wird sie von `builder/TeamWelcomeCard.ts`.
5. Fehlt etwas, kommt **eine DM** mit Knopf „Peaks eintragen“ („Trag Peaks und Epic-Namen ein, danach bekommst du die Team-Rolle“), danach das Fenster (Werte 1 bis 3000, „1.450“ gilt als 1450). Die Karte in der DM wird zur Bestätigung mit „Peaks ändern“.
6. **Rolle von Hand vergeben:** trägt nicht ein, löst keine DM aus und ändert nichts (`OnMemberUpdate` reagiert nur noch auf entzogene Rollen).

**Service-API für die Oberfläche (Teil B)**

- `ListForMenu(guild, actor?) → IStaffMenuTeam[]`: `{ id, name, tag, taken, official, pending, max, full, roleReady, roles }`. Mit `actor` nur die Teams, in die er eintragen darf, samt der Aufgaben, die er vergeben darf (`roles`).
- `MayAdd(guild, actor, team) → { may, serverTeam }` und `AssignableRoles(serverTeam) → TeamRole[]`.
- `AddByStaff(...) → IStaffAddResult`: `{ ok: true, state: "official", team, entry, roleProblem }` | `{ ok: true, state: "pending", team, entry, dm: "sent" | "closed" | "failed" }` | `{ ok: false, reason, message, max? }`. `reason`: `module_off`, `feature_off`, `target_bot`, `invalid_role`, `team_not_found`, `no_rights`, `role_forbidden`, `team_without_role`, `bot_role`, `actor_hierarchy`, `already`, `full`, `failed`. `message` ist ein fertiger Satz. Steht jemand ausstehend im Team und die DM kam nie an (Fehler, nicht „DMs zu“), wiederholt ein erneuter Aufruf nach 10 Minuten die DM (`state: "pending"`), vorher gilt `already`.
- `Activate(guild, userId)` und `PeakAskService.Settle(guild, team)` (offiziell machen) sind intern, aber idempotent.


**Gefragt wird** (`AskedModes`, Reihenfolge immer 1v1, 2v2, 3v3): **immer 1v1** (`PEAK_REQUIRED`, Pflichtfeld), dazu bei WTSI 2v2 und 3v3, bei einer eigenen Rechnung die Playlists, deren `{peakNs}` oder `{currentNs}` in der Formel stehen. Steht dort keine, gilt 3v3. Alle gefragten Felder sind Pflicht: Fehlt eines, wird nichts gespeichert, und die Frage (`doneAt`, `Complete`) ist erst mit allen Werten erledigt. Der Rang der Rechnung ändert sich dadurch nicht (die Rechnung nutzt weiter nur ihre Playlists, `UsedSlots`); der 1v1-Peak wird wie die anderen im Eintrag gespeichert und steht auf der Karte und im Kader-Editor des Dashboards.

**Epic-Name vor den Peaks (J-0073):** Damit der Bot MMR und Rang über [Prime](Prime.md) holen kann, braucht jeder Eintrag einen gefundenen Epic-Namen. Das Fenster hat dafür als **erstes Feld „Epic-Name“** (Pflicht, danach die Peak-Felder; mit Epic-Feld und drei Peaks sind es fünf Teile, der Fußtext entfällt). Beim Absenden fragt der Bot Prime **frisch** (`primeService.Profile`) und nimmt nur einen Treffer **ohne `stale`** als grünes Licht:
- **Name unbekannt** (`null`): „Epic-Name nicht gefunden“, **nichts gespeichert, auch keine Peaks**. Die Frage bleibt offen, derselbe Knopf („Noch einmal“) geht wieder, das Feld ist mit der Eingabe vorbelegt. Zählt zur Bremse `PEAK_ATTEMPTS` (5 in 10 Minuten), ebenso ein leeres oder zu langes Feld.
- **Konto gehört einer anderen Person:** Liefert Prime eine Konto-ID, fragt der Bot vor dem Speichern `accounts.TrustedOwner("epic", Konto-ID, Server)`. Ist das Konto bestätigt mit einem **anderen** Discord-Konto verknüpft, kommt „Dieses Epic-Konto ist schon mit einem anderen Discord-Konto verknüpft.“, **nichts gespeichert, auch keine Peaks**, die Frage bleibt offen und der Versuch zählt zu `PEAK_ATTEMPTS`. Gehört es dem Nutzer selbst oder niemandem, geht es normal weiter. Antwortet die Datenbank nicht, gilt es wie „Prüfung nicht möglich“ (nichts gespeichert, zählt nicht zur Bremse).
- **Prime-Fehler, Zeitüberschreitung, alter Stand (`stale`), fehlende Konto-ID oder Token weg:** „Prüfung gerade nicht möglich, bitte später erneut“, nichts gespeichert, die Frage bleibt offen. Das zählt **nicht** zur Bremse. Die Erinnerung nach 3 Tagen bietet es wieder an. Der Nutzer sieht nie den Rohfehler oder einen Schlüssel; im Log steht nur die Art des Fehlers.
- **Grün (Epic-Name gefunden):** Sind die Peaks gültig, schreibt `TeamService.SetPeaks(guild, userId, werte, epic)` im selben Lauf der Rollen-Schlange den **Namen aus Prime** (`DisplayName`) und die **Konto-ID** (`ITeamPlayer.epicId`) in **alle Einträge der Person** auf dem Server, dazu die Peaks. Danach stößt der Bot `Sync` an (MMR und Rang), und es kommt genau eine Karte je Team. Sind die Peaks ungültig, wird auch der Epic-Name nicht gespeichert. Es entsteht **keine Verknüpfung** in `player_accounts` (Namen-Verknüpfungen entfielen mit Migration 057).
- Eingabe: getrimmt, NFKC, Leerraum zusammengefasst, höchstens 32 Zeichen; in Fehlertexten gekürzt und ohne Markdown und Erwähnungen (`Quote`). Die Prime-Antwort kann dauern: Das Fenster wird erst bestätigt (`deferUpdate`), dann geprüft.
- `epicId` gehört dem Bot (JSON in `teams.players`, bei älteren Einträgen fehlt es). Das Dashboard kann sie nicht setzen und bekommt sie auch nicht geliefert (`PublicTeam` in `DashboardApiTeams.ts` entfernt `epicId` aus der Antwort); beim Speichern übernimmt `CleanPlayers` sie weiter aus dem alten Stand; sie bleibt nur, solange Name und Person gleich sind. Ein neuer Eintrag per Rolle erbt Name und Konto-ID aus einem anderen Eintrag der Person.
- **Entfällt**, wenn `accounts.Linked(userId, "epic", "card", guildId)` eine Verknüpfung liefert (der Name kommt dann wie bisher aus ihr) oder ein Eintrag der Person schon Name **und** Konto-ID hat. Dann gibt es kein Epic-Feld, alles wie vorher.
- **Ohne `PRIME_API_TOKEN`** kann der Schritt nie grün werden. Er **entfällt dann ganz** (kein Feld, kein Text), damit die Peak-Eingabe nicht blockiert; der Bot warnt im Log („PRIME_API_TOKEN fehlt, der Epic-Name wird nicht gefragt“, je Server höchstens alle 10 Minuten). Ein ungeprüftes Feld brächte nichts, weil `Sync` ohne Prime nichts holt, und jeder könnte einen fremden Namen eintragen.
- „Vollständig“ heißt jetzt: **Epic-Schritt erledigt oder nicht nötig und alle Pflicht-Peaks** (`Complete(modes, peaks, needsEpic)`). Das gilt für DM (`needsDm`), Karte, Erinnerung und „Schon erledigt“.

**Bestehende Spieler:** Wer schon im Kader steht (offiziell oder ausstehend), lässt sich nicht erneut eintragen (`already`). Peaks, die die Person in einem anderen Team des Servers schon hat, kommen mit; fehlt nur noch etwas (etwa 1v1), wird gefragt, die vorhandenen Werte sind im Fenster vorbelegt.

**Grenzen**

- Fehleingabe: gelbe Karte mit „Noch einmal“, nichts wird gespeichert. Nach 5 ungültigen Eingaben in 10 Minuten ist die Eingabe 10 Minuten gesperrt.
- Klickt jemand erneut, obwohl alles steht: „Schon erledigt“. Ist die Person nicht mehr im Team: Hinweis statt Fenster.
- **Eine Erinnerung** nach 3 Tagen, wenn etwas fehlt (sie nennt auch den Epic-Namen und die Team-Rolle) (Zeitgeber `runnables/PeakAsks.ts`, stündlich). Für Ausstehende kommt **keine** Karte, auch nicht nach Ablauf: sie sind erst mit der Eingabe offiziell (oder wenn die Peaks anders vollständig werden; dann erledigt der Zeitgeber die Frage und macht sie offiziell). Danach schweigt der Bot. Wer nie antwortet, belegt den Platz, bis Staff ihn im Dashboard entfernt. Die Frage steht in `team_peak_asks` (Migration 069, `cards` ab 070), damit nach einem Neustart nichts doppelt kommt.
- **Geschlossene DMs** (50007, 50278): kein Fehler, keine DM an den Captain, ein dezenter Hinweis im Team-Kanal ohne Namen und Ping. Der Eintrag bleibt **ausstehend** (keine Rolle, keine Karte), kein zweiter Versuch; `AddByStaff` meldet `dm: "closed"`, damit Staff die Peaks im Dashboard eintragen kann - dann wird der Eintrag offiziell. `dmFailed` bleibt gesetzt.
- **Andere DM-Fehler** (Netz, Rate-Limit, Discord-Fehler): Warnung im Log, `dmAt` bleibt leer, `AddByStaff` meldet `dm: "failed"`; Staff kann es nach 10 Minuten noch einmal versuchen (siehe API).
- Im Bot-Dashboard (Teams, Kader) steht je Spieler hinter dem Wert „Peak-DM: gesendet“, „DMs zu“ oder „Peaks eingetragen“ (aus `peakAsks` der Teams-API).

**Keine Kollisionen**

- Rollen, die der Bot selbst gibt oder nimmt (`ApplyPlan`: Tryout-Übernahme, `SaveTeam`, Abgleich), lösen nichts aus. Erkannt wird das über einen Merker im Service (`MarkBotRole`, gilt 60 Sekunden), nicht über den Audit-Reason.
- Wer schon im Kader steht, bekommt keinen zweiten Eintrag und keine zweite DM. Bots werden ignoriert.
- „Jetzt abgleichen“ nimmt keine Team-Rolle, wenn die Person inzwischen im Kader steht oder gerade eingetragen wird.
- **Rolle weg** (nur mit dem Schalter „Austragen bei Rollenentzug“ an und nur mit Vorher-Stand; ohne ihn - etwa ein Mitglied außerhalb des Caches - wird nie ausgetragen): Der Eintrag geht, wenn er per Kontextmenü oder früher per Rolle entstand (und nicht zu Captain, Co-Captain, Coach oder Manager wurde) oder die Aufgabe „Spieler“ hat. **Ausstehende bleiben** (die Rolle gab es nie). Die Aufgaben-Rolle geht mit; die Team-Rolle ist schon weg und löst nichts aus. Die Rolle, die der Bot nach der Eingabe selbst vergibt, löst nichts aus (Merker).
- **Spuren statt Stille:** Übersprungene Fälle schreiben eine Zeile ins Log (`utils/tracelog.ts`, je Schlüssel höchstens alle 10 Minuten): Schalter oder Modul aus, Rolle keinem Team zugeordnet, Rolle vom Bot selbst, schon gefragt. Info-Zeilen sieht man immer, Debug-Zeilen nur mit `--dev`.
- Bewerbungen, Tryouts, Rollen-Listen, AntiVillain und Rang-Rollen ändern sich nicht.

### Rolle und Kanäle anlegen lassen

Am Team unter **In Discord anlegen**: Rolle, Kategorie, Textkanal, Sprachkanal. Angeboten wird nur, was dem Team fehlt.

- Gibt es schon etwas **mit dem Namen des Teams** – Rolle, Kategorie, Sprachkanal, Textkanal in Discords Schreibweise (`vyrox-main`) –, nimmt der Bot das und verknüpft es, statt ein zweites anzulegen.
- **Text nur fürs Team, Voice für alle sichtbar, rein nur das Team** (Vorgabe). Dafür braucht das Team eine Rolle – die vorhandene oder die, die gleich mit entsteht. Aus: alles offen.

  | Kanal | Sehen | Joinen / Schreiben |
  |---|---|---|
  | Kategorie | nur Team-Rolle und Bot (wie bisher) | – |
  | Text | nur Team-Rolle, Admins, Bot | nur Team-Rolle, Admins, Bot |
  | Voice | alle | nur Team-Rolle, Admins, Bot |

  „Admins“ heißt die Discord-Berechtigung Administrator, die über allen Überschreibungen steht. Ein Voice mit eigener Erlaubnis ist auch in der privaten Kategorie für alle zu sehen. Die Werte stehen in `TeamOverwrites` (`TeamService.ts`).
- Neue Kanäle kommen in die Kategorie des Teams.
- Ungespeicherte Änderungen am Team gehen mit: die neue Rolle heißt so, wie das Team gerade heißt, und hat die Farbe der Karte.

**Rechte angleichen** (Knopf am Team): bringt Text- und Sprachkanäle, die der Bot für das Team selbst angelegt hat, auf die Tabelle oben. Geändert werden nur die Einträge für @everyone, die Team-Rolle und den Bot; was ein Admin für andere Rollen gesetzt hat, bleibt. Von Hand verknüpfte Kanäle fasst er nicht an – sie können öffentlich oder mit anderen Teams geteilt sein. Kanäle, die es in Discord nicht mehr gibt, überspringt er und sagt, wie viele.

Was der Bot selbst anlegt, merkt er sich am Team (`teams.created`). Nur das bietet **Team löschen** zum Mitlöschen an, als zwei Schalter – Rolle und Kanäle –, beide vorher aus. Die Kategorie geht nur, wenn danach nichts mehr darin steht. Was schon vorher da war, rührt der Bot nicht an.

Braucht „Rollen verwalten“ für die Rolle und „Kanäle verwalten“ für die Kanäle. Lehnt Discord mittendrin ab, bleibt gespeichert, was bis dahin entstanden ist.

---

## Woher die Zahlen kommen

Der Bot fragt Prime über den Epic-Namen und merkt sich je Spieler den letzten Stand: aktuelle MMR je Playlist, Rang und Division. Der Stand hält **30 Minuten**; danach wird beim nächsten Aufruf neu geholt, höchstens **12 Spieler je Anfrage**. Antwortet Prime für einen Spieler nicht, behält er seinen letzten Stand samt Uhrzeit, nur mit dem Fehler daran. Die Karte steht also trotzdem — mit dem Stand von vorhin, und darunter steht, von wann er ist. Speichert jemand den Kader, während der Bot Prime fragt, bleibt die Änderung: Der Bot liest den Kader vor dem Speichern neu und trägt nur die Stände nach, bei einem inzwischen geänderten Epic-Namen nicht einmal die.

Ohne `PRIME_API_TOKEN` bleibt das Holen aus. Die Peaks reichen dann für eine MMR, die Ränge fehlen.

`Prime jetzt abfragen` unter *Anzeige* holt alles sofort neu.

### Selbst auffrischen (W-0146)

Steht die Übersicht im Kanal, als Hub oder als Karten, hält der Bot sie selbst aktuell. Alle 5 Minuten schaut er nach, ob ein Spieler einen Prime-Stand hat, der älter ist als **Übersicht auffrischen alle**. Das ist eine Grenze des Moduls: Standard 30 Minuten, 15 bis 240, im Admin Dashboard unter Module einstellbar, auch für einzelne Server. Server sehen den Wert im Reiter Grenzen. Öfter als „Ränge neu holen nach“ (RL Tracking) fragt der Bot Prime ohnehin nicht; steht dieser Wert höher, gilt er auch hier. Die Uhrzeit eines Stands ist die von Primes Antwort, auch wenn er aus dem Zwischenspeicher kommt.

Ist es so weit, holt er wie sonst höchstens 12 Spieler und bearbeitet die Nachrichten, die schon stehen. Der Lauf selbst postet nie neu. Eine Ausnahme gibt es: Merkt der Abgleich dabei, dass ein Spieler seinen Epic-Namen geändert hat, und benennt ihn um (siehe *Epic-Name geändert*), zeichnet der Bot die Übersicht danach wie bei jeder Umbenennung über das normale Senden neu. Ist die Kette im Kanal dann kaputt, geht sie dort wie gewohnt neu raus. Fehlt eine Nachricht, bräuchte der Hub mehr oder weniger Nachrichten oder müsste eine über die V2-Grenze, bleibt alles, bis jemand im Dashboard neu sendet. Fehlt der Kanal oder der Kopf des Hubs, fragt der Bot Prime dafür gar nicht erst und schreibt das einmal ins Log. Bei „Alle Teams einzeln“ zählen nur Teams, deren Karte im Kanal steht, und bearbeitet wird nur die Karte, an deren Team sich etwas geändert hat. Das Bearbeiten läuft durch dieselbe Reihe je Server wie das Senden.

Bearbeitet wird nur, wenn Prime geantwortet hat und sich dadurch etwas zeigt: andere MMR, ein anderer Rang oder ein neuerer Stand in der Fußzeile. Antwortet Prime gar nicht, bleibt die Nachricht, wie sie ist. Läuft eine Frage in die Zeitüberschreitung, bricht die Verbindung ab oder lehnt Prime den Schlüssel ab, hört der Abgleich dort auf, statt jeden weiteren Spieler zehn Sekunden warten zu lassen; die übrigen kommen beim nächsten Mal dran. Bekommt ein Server gar keine Antwort, hört auch der Lauf auf, und die übrigen Server warten auf den nächsten. Ohne `PRIME_API_TOKEN` oder solange Prime den Schlüssel ablehnt (W-0145, siehe [Prime](Prime.md)) fasst der Lauf nichts an.

Ob etwas fällig ist, sagt der gespeicherte Stand der Spieler. Ein Neustart allein macht also nichts fällig, und der erste Lauf kommt 5 Minuten nach dem Start. Je Lauf kommen höchstens 3 Server dran (`REFRESH_GUILDS`), und zwar reihum: Der nächste Lauf beginnt hinter dem Server, der zuletzt dran war. Sind mehr fällig, etwa nach einer längeren Pause, folgen sie in den nächsten Läufen und verteilen sich dabei von selbst. Ein Kader mit mehr als 12 Spielern braucht mehrere Läufe, bis alle frisch sind, und bleibt so lange fällig; die Server dahinter kommen trotzdem dran.

### Epic-Name geändert

Ändert jemand seinen Epic-Namen, findet Prime den alten nicht mehr. Das merkt der Abgleich, aber nur bei einem Namen, den er vorher schon gefunden hatte. Gehört der alte Name inzwischen einem anderen Konto, zählt das genauso; dessen Ränge kommen nie ins Team.

1. **Selbst holen.** Kennt der Bot die Epic-Konto-ID (aus dem letzten Stand oder aus `/rank link`), fragt er Prime danach. Gibt es einen neuen Namen, ändert er ihn überall und schickt dem Spieler einen kurzen Hinweis ohne Knopf. Antwortet Prime nicht, versucht er es beim nächsten fälligen Abgleich wieder, mit `Prime jetzt abfragen` sofort.
2. **Sonst fragen.** Wer eine Discord-ID im Kader hat, bekommt eine DM: wo der alte Name steht (alle Kader auf allen Servern, dazu `/rank link`), zuletzt gesehener Rang und ein Knopf. Der Knopf öffnet ein Fenster für den neuen Namen. Prime muss ihn kennen, und ist die Konto-ID bekannt, muss er dazu gehören. Danach wird die DM grün.
3. **Captain.** Kommt die DM nicht an, bekommen die Captains der betroffenen Teams sofort eine DM (ohne Captain die Co-Captains, nie die Person selbst). Sonst nach 3 Tagen ohne Antwort. Je Fall nur einmal, ohne Ping, mit Link ins Dashboard.

Umbenannt wird in jedem Kader, in dem dieselbe Person unter dem alten Namen steht, auf jedem Server. In `/rank link` ändert sich nur der Anzeigename, die Sperrfrist bleibt. Platzhalter mit dem alten Namen (`{altername.rank}` …) schreibt der Bot in den Einstellungen mit um, danach zeichnet er die Übersicht neu.

Ein Fall ist erledigt, sobald der alte Name in keinem Kader der Person mehr steht oder Prime ihn wieder zum selben Konto kennt. Das prüft ein stündlicher Zeitgeber, der erledigte Fälle nach 30 Tagen löscht. Wer bei offenem Fall einfach in die DM tippt, bekommt einmal je Fall den Knopf noch einmal statt Mod Mail; danach läuft Mod Mail wieder normal, und eine laufende Bewerbung oder ein laufendes Ticket geht immer vor. Im Fenster gehen höchstens 5 Versuche in 10 Minuten.

---

## Die Team-MMR

Zwei Grundlagen, für alle Teams des Servers:

### WTSI (Vorgabe)

Der [Weighted True Skill Index](WTSI.md): 2v2 und 3v3, gewichtet nach dem Peak des Spielers selbst, gedämpft um seine aktuelle Form. Eine Pechsträhne kostet wenig, absichtliches Runterspielen bringt nichts.

### Eigene Rechnung

Ein Feld, in dem die Formel steht. Ausgewertet wird sie **je Spieler**:

```
{peak3s} * 0.7 + {current3s} * 0.3
```

| Platzhalter | |
|---|---|
| `{current1s}` `{current2s}` `{current3s}` | Aktuelle MMR aus Prime |
| `{peak1s}` `{peak2s}` `{peak3s}` | Der eingetragene Peak (sonst der aktuelle Wert) |
| `{matches3s}` | Gespielte Partien 3v3 |
| `{tier}` | Rang-Stufe 3v3, 0 bis 22 |

Erlaubt sind `+ - * / ^`, Klammern und `sqrt`, `min`, `max`, `abs`, `round`, `floor`, `ceil`. Mehr nicht: gerechnet wird mit einem eigenen kleinen Parser ([`utils/formula.ts`](../src/utils/formula.ts)), nicht mit `eval` — sonst stünde im Dashboard ein Eingabefeld, das Code im Bot ausführt.

Eine Formel, die nicht aufgeht, wird beim **Speichern** abgewiesen, nicht erst, wenn die Übersicht rausgeht.

### Vom Spieler zum Team

Die Team-MMR ist der **Durchschnitt aus Captain, Co-Captain, Stamm und Ersatz**. Trial zählt nicht mit, obwohl er spielt: ein Probespieler soll den Schnitt nicht heben oder drücken, solange nicht feststeht, ob er bleibt. Coach und Manager spielen nicht.

Spieler ohne verwertbare Zahlen fallen ebenfalls heraus: sie würden den Schnitt nach unten ziehen, obwohl über sie nichts bekannt ist.

---

## Die Übersicht im Kanal

*Anzeige* hat beim Team-Hub drei Reiter: **Kanal & Darstellung** (Kanal, „Im Kanal“, „Zeilen je Kategorie“, „Ränge zeigen als“, „Aufgaben zeigen als“, Abzeichen, Senden und Einsammeln, dazu die Reihenfolge), **Nachrichten** (Kopf, Bilder, Kategorien, Menü und Knopf, Karten-Editor) und **Zeile im Hub**. Bei „Alle Teams einzeln“ gibt es nur die ersten beiden. Alle Reiter bearbeiten denselben Entwurf; jeder hat einen Speichern-Knopf, und ein Wechsel des Reiters verliert nichts.

| Im Kanal (`layout`) | |
|---|---|
| **Team-Hub (empfohlen)** (`hub`) | Eine Nachricht mit Kopf, Kennzahlen, den Teams nach Kategorien, einem Menü und einem Knopf. Wer ein Team wählt, bekommt die gezeichnete Karte nur für sich. Siehe [Team-Hub](#team-hub) |
| **Alle Teams einzeln** (`cards`) | Je Team eine eigene Nachricht aus dem Editor. Gut zum Verlinken, zieht sich einzeln nach |

Neue Server starten mit dem Team-Hub. Seit Plan 27 gibt es „Hauptnachricht mit Menü“ (`menu`) und „Alles in einer Nachricht“ (`single`) nicht mehr. Beim Lesen der Einstellungen (`NormalizeTeamSettings()`) werden sie zum Hub:

- Taugt der Kopf nicht für den Hub – er ist keine Karte (`board.kind` nicht `v2`) oder enthält `{teams}` bzw. `{teams.short}` –, bekommt er die Vorlage „Team-Hub“ (`DefaultBoardBody()`). `{teams.count}` geht im Hub weiter und ist kein Grund.
- Ein Server, der schon auf dem Hub stand, behält seinen Kopf. Plan 26 hat beim Wechsel `board.kind` nicht umgestellt; dort wird nur `kind` zu `v2`, der Kopf in `board.doc` bleibt.
- Die alte Nachricht im Kanal ersetzt der nächste Versand („Übersicht senden“ oder eine Änderung an einem Team). Beim Start des Bots geht nichts raus.
- `teamStyle` und `hubApply` gibt es nicht mehr: Der Hub zeichnet die Karte immer, „Alle Teams einzeln“ nimmt immer die aus dem Editor. Aus `hubApply` wird `hubButton.on`.

Wer zwischen den Darstellungen wechselt oder die Art einer Nachricht ändert: Discord nimmt beim Bearbeiten keinen Wechsel zwischen Components V2 und Text/Embed an. Dann löscht der Bot die Nachricht und schickt sie neu, bei „Alle Teams einzeln“ alle Karten, damit die Reihenfolge stimmt (`NeedsResend()`). Scheitert eine einzelne Karte, gehen die übrigen trotzdem raus, „Übersicht senden“ sagt, wie viele nicht durchkamen.

### Team-Hub

Eine Karte im Components-V2-Stil, von oben nach unten:

1. **Kopf** aus dem Editor: Überschrift und Text. `{teams}` und `{teams.short}` bleiben leer. Wer von „Alle Teams einzeln“ auf den Hub umstellt und `{teams}` im Kopf hat, bekommt die Vorlage „Team-Hub“, „Alten Kopf zurück“ holt den bisherigen.
   - **Thumbnail** (`hubThumbnail`, ab Werk `{guild.icon}`): klein neben der ersten Textzeile. Der erste Text-Baustein wird dafür ein Abschnitt mit Bild; Trenner und Bilder davor zählen nicht. Steht vorher schon ein Abschnitt mit eigenem Bild oder gibt es keinen Text, bleibt das Thumbnail weg, das Dashboard sagt es.
   - **Großes Bild** (`hubImage`): unter dem Text, über den Kennzahlen.
   - Beide aus der Galerie, hochgeladen, als Link oder das Server-Icon (`IsImageSource()`). Ein Bild, das sich nicht auflösen lässt, fällt beim Zeichnen still weg (`RenderDoc()`); `HubDoc()` setzt nur Thumbnail und großes Bild in den Kopf.
2. **Kennzahlen:** „12 Teams · 48 Spieler · Ø 1.412 MMR · 3 Kategorien“.
3. **Je Kategorie ein Abschnitt:** die ersten Teams als Zeile, danach „… und N weitere“. Wie viele, stellt **Zeilen je Kategorie** ein (1 bis 10, ab Werk 3). Teams ohne Kategorie stehen unten unter „Ohne Kategorie“; gibt es gar keine Kategorie, stehen alle ohne Überschrift. Was in einer Zeile steht, stellt der Reiter **Zeile im Hub** ein (`hubLine`), ab Werk `{team.rank.icon} **{team.name}** \`{team.tag}\` · {team.players} Spieler · {team.mmr} MMR`. Ohne Kürzel fallen die Backticks weg, `{team.mmr}` steht mit Tausenderpunkt.
4. **Ein Menü** „Team ansehen“ mit allen Teams, in der Reihenfolge der Kategorien; in der Beschreibung jedes Eintrags stehen Kürzel, Kategorie und MMR. Mehr als 25 Einträge lässt Discord nicht zu – ab 26 Teams gibt es Menüs zu je 25 („Teams 1–25“).
5. **Der Knopf** (`hubButton`), abschaltbar, mit eigenem Text (ab Werk „Bei uns bewerben“). Er führt zu:
   - **Bewerbung im Bot**: derselbe Weg wie `/bewerben` (siehe [Apply System](Apply.md)), nur wenn das Apply System an ist.
   - **Einer Webseite**: ein Link-Knopf, nur `https://`, höchstens 512 Zeichen.
   - **Einem Discord-Kanal**: ein Link-Knopf auf `https://discord.com/channels/<Server>/<Kanal>`. Text-, Ankündigungs-, Forum- und Sprachkanäle, keine Kategorie.
   - Fehlt das Ziel (Apply System aus, keine Adresse, Kanal gelöscht), steht kein Knopf da (`HubButton()`), das Dashboard sagt es neben dem Schalter.
6. **Fuß:** „Ränge und MMR vom …“.

Discord erlaubt in einer solchen Nachricht 40 Bausteine und 4.000 Zeichen. Passt der Hub nicht hinein, geht er in weiteren Nachrichten direkt darunter weiter, geschnitten nur zwischen Kategorien. Menü, Knopf und Fuß stehen immer in der letzten. Gepackt wird an einer Stelle (`HubMessages()` in `builder/TeamView.ts`), Senden, Vorschau und Prüfung nutzen sie.

Die weiteren Nachrichten merkt sich der Bot in `moreIds`. Fehlt eine, stimmt die Folge nicht oder müsste eine über die V2-Grenze, schickt er die ganze Kette neu. Senden läuft je Server der Reihe nach, zwei Speichern kurz hintereinander hinterlassen also keine doppelten Köpfe. Ein Wechsel der Darstellung und „Einsammeln“ nehmen die Folgenachrichten mit.

Der Reiter **Nachrichten** zeigt den Hub zweimal so, wie der Bot ihn packt: in der Live-Vorschau des Kopfs (mit Thumbnail und großem Bild) und neben Kategorien, Menü und Knopf.

### Kategorien

Kategorien sind die Überschriften im Hub (gespeichert wie bisher als Gruppen, `team_groups`, `ITeamGroup`). Es gibt sie an zwei Stellen:

- **Anzeige › Nachrichten** beim Hub: anlegen, umbenennen, verschieben, löschen und unter **Teams zuordnen** je Team die Kategorie wählen. Das alles gehört zum Entwurf und geht erst mit **Speichern** raus – gebündelt über die Aktion `categories.save` (`SaveCategories()`), danach schickt der Bot den Hub **einmal** neu, nicht einmal je Team. Die Vorschau zeigt den Entwurf schon vorher (`ApplyCategoryDraft()`; neue Kategorien haben bis dahin eine negative ID). Gelöscht wird nur, was der Entwurf ausdrücklich entfernt hat (`removed`), und geschrieben werden nur die Teams, deren Kategorie sich geändert hat. Was inzwischen auf der Teams-Seite angelegt oder umgehängt wurde, bleibt also. Speichert eine der beiden Seiten, lädt die andere nach, solange sie nichts Ungespeichertes offen hat; das Team-Formular schickt nur die Felder, die dort geändert wurden.
- **RL Team-Übersicht › Teams**: die Karte „Kategorien“ und die Auswahl am Team speichern sofort, wie bisher.

Die Platzhalter heißen weiter `{team.group}` und `{groups.count}`, damit gespeicherte Vorlagen gültig bleiben; im Dashboard heißen sie „Kategorie“.

### Die gezeichnete Team-Karte

Im Hub bekommt, wer im Menü ein Team wählt, ein Bild wie die Rang-Karte (`builder/TeamCard.ts`, WebP, 2-fach gezeichnet), darunter klein die Tracker-Links und je Liga ein Link-Knopf mit ihrem Namen, damit man das Standing ansehen kann (Plan 30, höchstens fünf). Scheitert das Zeichnen, kommt die Karte aus dem Editor.

Der **Karten-Editor** steht im Reiter **Nachrichten** unter „Eine Team-Karte“ (`layout/TeamCardEditor.ts`). Seit Plan 41 ist er ein Studio (`layout/SettingsStudio.ts`): links die Bereiche *Team*, *Hintergrund*, *Farbe*, *Bausteine*, *Zeilen*, *Spalten*, in der Mitte die Karte, wie der Bot sie mit dem ungespeicherten Entwurf zeichnet (`card.preview`, mit kurzer Pause, nur die neueste Antwort zählt), rechts die Einstellungen des offenen Bereichs. Rückgängig/Wiederholen gilt für Design und Team-Felder; nach dem Wechsel des Teams beginnt es neu. *Speichern* oben spiegelt den Speichern-Knopf der Seite.

**Nur für dieses Team** – gespeichert am Team, dieselben Felder wie unter *RL Team-Übersicht*: Logo (aus der Galerie oder hochgeladen), **eigener Hintergrund** (Plan 30, `teams.background`), Beschreibung, Region und Ligen und Turniere (Name und Link, bis zu fünf). Ein eigener Hintergrund geht vor dem für alle Team-Karten, auch wenn dort *Ohne* gewählt ist; fehlt sein Bild später, gilt wieder der für alle. Die Abdunklung bleibt für alle gleich. Ein „Speichern“ sichert erst die Einstellungen, dann die Kategorien, dann das Team (`team.save`). Wer das Team wechselt, während daran noch etwas offen ist, speichert vorher. Die Vorschau nimmt die offenen Angaben schon mit (`DraftTeam()`); ein Link, der noch nicht taugt, fällt dort still weg.

**Für alle Team-Karten** – gespeichert als `card` in den Einstellungen:

| | |
|---|---|
| **Hintergrund** | *Standard*: das Motiv von RL Nexus (`src/images/privacy/RL Card background.webp`). *Eigenes Bild*: aus der Galerie des Servers; fehlt es später, steht der Standard da. *Ohne*: der dunkle Grund |
| **Abdunkeln** | 0 bis 90 %, ab Werk 45 |
| **Farbe** | Kante, Kürzel und Schein. Ohne eigene Farbe die des Teams, sonst `#00afff` |
| **Bausteine** | Logo, Ligen und Turniere, MMR-Block, Ø Peak, Staff – jeweils an oder aus |
| **Marken** | Kürzel, Kategorie, Platz, Region – jeweils an oder aus |
| **Zeilen** | Große Zeile (ab Werk `{team.name}`), Unterzeile (`{team.description}`, bis drei Zeilen; ein Zeilenumbruch in der Beschreibung beginnt auch auf der Karte eine neue Zeile, leere Zeilen fallen weg) und Fußzeile (`{guild} · @{team.role}`), höchstens 200 Zeichen, mit den Platzhaltern der Team-Karte. Erwähnungen kann das Bild nicht zeigen: `{team.role}` steht als Rollenname da, andere Erwähnungen und leere Stücke zwischen „·“ fallen weg |
| **Spalten** | 2v2, 1v1 und Peak (`cardColumns`). Die Karte wird dann schmaler, und weil Discord sie trotzdem in voller Breite zeigt, wirkt die Schrift auf dem Handy größer |

Auf der Karte:

- **Kopf:** Logo (sonst eine Kachel mit dem Kürzel), große Zeile, Marken, Unterzeile und die Ligen. Den **Platz** gibt es nur im Hub; gezählt werden die Teams mit Team-MMR, gleiche MMR teilt sich den Platz („1, 1, 3“).
- **Rechts:** das Rang-Symbol zur Team-MMR, die Team-MMR, darunter der Rang in Zahlen („Team-MMR · GC 2 · Div 2“) und „Ø Peak“ – der Schnitt der Peaks von Captain, Co-Captain, Stamm und Ersatz.
- **Kader:** je Spieler das Abzeichen der Aufgabe, der Name, **Rang Schnitt** (Symbol, „GC 3“ und klein „Div 1“ – der Rang zum Schnitt des Spielers, `CardRank()`), die MMR in 3v3, 2v2 und 1v1, der **Peak** und der **Schnitt**. Der Peak ist der höchste Wert über 1v1, 2v2 und 3v3: der eingetragene Peak oder, wenn die aktuelle MMR schon darüber liegt, die (`BestPeak()`). Wer in 2v2 höher stand als in 3v3, hat dort seinen Peak. Ein Plattform-Symbol gibt es nicht mehr.
  - Der Schnitt ist der Wert des Spielers nach der eingestellten Rechnung (WTSI oder eigene Formel), derselbe wie `{spieler.mmr}`. Aus diesen Werten wird die Team-MMR gemittelt.
  - Beim Trial steht der Schnitt blass und „zählt nicht“ hinter der Aufgabe.
- **Darunter:** Coach und Manager, im Fuß die Fußzeile und der Stand der Ränge (Europe/Berlin).

**Abzeichen** auf der Karte: ein eigenes Bild aus der Galerie, sonst ein eigenes Emoji (das Bild kommt von `cdn.discordapp.com/emojis/<id>.png`, gebaut nur aus der Zahl, höchstens 3 Sekunden und 512 KB), sonst das Standard-Abzeichen aus teamicons. Ein Unicode-Emoji als Abzeichen zeichnet die Karte als Standard. Fremde Adressen lädt der Bot zum Zeichnen nie.

Eine Auswahl bestätigt der Bot zuerst als Update der Hub-Nachricht (`deferUpdate`). Dadurch setzt Discord das Menü zurück, und dasselbe Team lässt sich gleich noch einmal wählen. Die Karte kommt danach als eigene Nachricht, die nur sieht, wer gewählt hat (`followUp`, ephemeral). Prime und Zeichnen dürfen also länger als drei Sekunden dauern.

### Reihenfolge

Unter *Kanal & Darstellung* legt die Karte **Reihenfolge** fest, in welcher Folge die Teams stehen – im Hub und bei „Alle Teams einzeln“. Bot und Dashboard ordnen mit derselben Funktion (`OrderTeams` in `constants/TeamOrder.ts`), die Vorschau rechts zeigt also genau, was in Discord steht.

- **Immer oben:** angeheftete Teams stehen über allen anderen, egal wie sortiert wird. Platz 1 ganz oben, die Pfeile tauschen die Plätze.
- **Danach sortiert nach:** Team-MMR, Alphabetisch, Neueste zuerst, Anzahl Spieler (Captain, Co-Captain, Stamm, Ersatz, Trial), Liga (die erste Liga des Teams) oder Eigene Reihenfolge. Jede Sortierung außer der eigenen hat zwei Richtungen. Ohne MMR oder ohne Liga steht ein Team in beiden Richtungen am Ende; bei Gleichstand gilt die Reihenfolge, in der die Teams angelegt wurden.
- **Eigene Reihenfolge:** die übrigen Teams von Hand, neue kommen ans Ende.
- **Ab Werk** gilt die eigene Reihenfolge ohne Einträge – genau die Folge, in der die Teams angelegt wurden.
- Im Hub sortiert jede Kategorie für sich, angeheftete stehen oben in ihrer Kategorie.
- Bei **Alle Teams einzeln** ordnet Discord nach dem Senden. Stehen die Karten nicht mehr in der eingestellten Folge, schickt „Übersicht senden“ alle Karten neu; sonst werden sie wie bisher nur bearbeitet.

Gespeichert wird das in `teams` unter `order` (`by`, `direction`, `pinned`, `custom`). Gelöschte Teams in `pinned` oder `custom` fallen beim Ordnen still weg.

Beide Nachrichten – Kopf des Hubs und die Nachricht je Team – baut der Server selbst mit demselben Editor wie bei [Custom Message](Messages.md), mit Vorlagen zum Anklicken. Der Kopf des Hubs ist immer eine Karte (Components V2).

### Platzhalter

**Der Kopf des Hubs:** `{teams.count}`, `{groups.count}`, `{mmr.mode}`, `{guild}`, `{guild.icon}`, `{updated}`. `{teams}` und `{teams.short}` bleiben leer – die Teams setzt der Hub selbst darunter.

**Eine Team-Karte** (bei „Alle Teams einzeln“ die Nachricht je Team, im Hub die Zeilen der gezeichneten Karte und die Zeile im Hub):

| Platzhalter | |
|---|---|
| `{team.lineup}` | Die Aufstellung: je Zeile Aufgabe, Spieler, Wert, Rang und ein **Tracker-Link** — nur wer spielt. Die Aufgabe steht nach „Aufgaben zeigen als", der Rang nach „Ränge zeigen als" |
| `{team.staff}` | Coach und Manager, die Aufgabe ebenso |
| `{team.leagues}` | Die Liga-Links hintereinander: `[RLCS Quali](https://…) · [Nexus Liga](https://…)`. Ohne Links leer, ein Baustein nur damit fällt dann weg |
| `{team.roster}` | Der ganze Kader, nach Aufgaben gruppiert |
| `{team.name}` `{team.tag}` `{team.region}` `{team.group}` `{team.description}` | Die Eckdaten; `{team.group}` ist die Kategorie, ohne steht „ohne Kategorie“ da |
| `{team.mmr}` `{team.players}` | Team-MMR und wie viele mitspielen |
| `{team.available}` `{team.absent}` | Heute da, etwa „3/4“, und wer heute abgemeldet ist: „Kuzai (bis 15.11.)“ (siehe [Abmeldungen](#abmeldungen)) |
| `{team.rank}` `{team.rank.short}` `{team.rank.icon}` | Der Rang zur Team-MMR, nach „Ränge zeigen als": Text, Icon oder beides; kurz „GC1 D1"; `.icon` immer als Icon |
| `{team.captain}` `{team.cocaptain}` `{team.player}` `{team.sub}` `{team.trial}` `{team.coach}` `{team.manager}` | Einzeln, als Erwähnung — `{team.player}` ist der Stamm, `{team.sub}` der Ersatz. Je Aufgabe gibt es dazu Rang, MMR und mehr, siehe [Platzhalter je Aufgabe](#platzhalter-je-aufgabe) |
| `{team.role}` `{team.logo}` | Rolle und Bild |
| `{team.channel}` `{team.channels}` `{team.voice}` `{team.category}` | Der erste Textkanal, alle Textkanäle, die Sprachkanäle, die Kategorie |
| `{guild}` `{updated}` | Server und Stand der Werte |

### Platzhalter je Spieler

Jeder Spieler mit Epic-Namen hat eigene Platzhalter in jeder Team-Karte — über alle Teams des Servers. Der Schlüssel ist sein Epic-Name, klein und ohne Leer- und Sonderzeichen: aus `Nico_RL` wird `nicorl`. Groß und klein ist beim Schreiben egal, Unter- und Bindestriche auch: `{Nico_RL.rank}` geht genauso.

| Platzhalter | |
|---|---|
| `{nicorl}` | Der Spieler, als Erwähnung (ohne Discord-Konto fett sein Name) |
| `{nicorl.rank}` | Der Rang zu seinem Wert, etwa „Grand Champion I Div II" |
| `{nicorl.rank.short}` | Dasselbe kurz: „GC1 D2", „C3 D4", „SSL" |
| `{nicorl.rank.icon}` | Dasselbe immer als Rang-Icon, egal was „Ränge zeigen als" sagt |
| `{nicorl.mmr}` | Sein Wert nach der eingestellten Rechnung — WTSI oder die eigene Formel, dieselbe wie für die Team-MMR |
| `{nicorl.current}` | Seine aktuelle MMR, im Schnitt der Playlists, mit denen die Rechnung arbeitet (bei WTSI 2v2 und 3v3) |
| `{nicorl.peak}` | Sein Peak, ebenso im Schnitt — ohne eingetragenen Peak zählt der aktuelle Wert |
| `{nicorl.tracker}` | `[Tracker](…)`, der Link auf sein Profil |

Der Rang ist **errechnet**, nicht der aus dem Spiel: `RankFromMMR()` (`constants/Prime.ts`) übersetzt den Wert nach der MMR-Tabelle von 3v3 (`TIER_FLOORS_3V3`, Champion I ab 1075, Grand Champion I ab 1435, Supersonic Legend ab 1875, Stand Season 22); die Divisionen teilen eine Stufe in vier gleiche Teile. Psyonix verschiebt die Grenzen zwischen den Seasons etwas — dann dort nachziehen. Der echte Rang aus dem Spiel steht weiter in `{team.lineup}` und `{team.roster}`.

Steht derselbe Epic-Name in zwei Teams, gilt der erste. Heißt ein Spieler wie ein fester Platzhalter (`guild`), gewinnt der feste.

### Platzhalter je Aufgabe

Für die Team-Karte, also für das Team, dessen Karte gerade gebaut wird: je Aufgabe — `captain`, `cocaptain`, `player` (Stamm), `sub` (Ersatz), `trial`, `coach`, `manager` — dieselben Werte wie je Spieler:

| Platzhalter | |
|---|---|
| `{team.captain}` | Wer die Aufgabe hat, als Erwähnung |
| `{team.captain.icon}` | Das Abzeichen der Aufgabe (siehe [Aufgaben als Icon oder Text](#aufgaben-als-icon-oder-text)) — auch wenn niemand sie hat |
| `{team.captain.rank}` `{team.captain.rank.short}` `{team.captain.rank.icon}` | Der Rang zum Wert, nach „Ränge zeigen als"; `.rank.icon` immer als Icon |
| `{team.captain.mmr}` `{team.captain.current}` `{team.captain.peak}` | Wert nach der Rechnung, aktuelle MMR, Peak |
| `{team.captain.tracker}` | Der Link aufs Profil |

Stehen mehrere Spieler in einer Aufgabe — etwa drei im Stamm —, stehen ihre Werte mit Komma hintereinander, in derselben Reihenfolge wie `{team.player}`. Ist eine Aufgabe leer, steht „—" da. Im Editor der Team-Karte stehen sie im Menü **Aufgaben-Platzhalter**: erst die Aufgabe, dann der Wert. Die Vorschau zeigt sie am ersten Team (`roleSamples` in der Route, gebaut von `RoleValues()`).

Die frühere **Teams-Liste** (`{teams}` mit Vorlagen je Team, Spieler und Staff) gibt es seit Plan 27 nicht mehr – sie gehörte zu „Alles in einer Nachricht“. Eine gespeicherte Liste (`list`) bleibt in den Einstellungen liegen, wird aber nicht mehr benutzt.

### Ränge als Icon oder Text

Unter *Anzeige* stellt **Ränge zeigen als** ein, wie ein Rang in den Nachrichten steht: *Ausgeschrieben* („Grand Champion I Div II"), *Als Icon* oder *Icon und Text*. Das gilt für `{team.lineup}`, `{team.roster}`, `{team.rank}`, die Ränge je Aufgabe und `{epicname.rank}`; die Kurzformen bleiben kurz, und was auf `.rank.icon` endet, ist immer das Icon. Die Vorschau zeigt die Auswahl sofort, auch ungespeichert. Gespeichert als `rankStyle` in den Einstellungen des Moduls, Vorgabe *Ausgeschrieben*.

Die Icons sind **App-Emojis des Bots** (`services/RankIconService.ts`): sie gehen auf jedem Server, und kein Server gibt dafür Emoji-Plätze her. Beim Start sieht der Bot nach, welche fehlen, und lädt nur die hoch — aus `src/images/default/rocketleague/rlranks/`, auf 128 Pixel verkleinert, mit Namen wie `rl_gc1`, `rl_c3`, `rl_ssl` und `rl_unranked`. Fehlt ein Icon, steht der Rang als Text da. Wer andere Bilder will, tauscht die Dateien und löscht die alten App-Emojis im Developer Portal; beim nächsten Start legt der Bot sie neu an.

### Aufgaben als Icon oder Text

Jede Aufgabe hat ein Abzeichen: ein rundes Emoji in ihrer Farbe, darauf ein weißes Icon.

| Aufgabe | Icon (Lucide) | Farbe | Emoji |
|---|---|---|---|
| Captain | `crown` | Gold `#b8860b` | `rl_role_captain` |
| Co-Captain | `shield-check` | Orange `#ea580c` | `rl_role_cocaptain` |
| Stamm | `gamepad-2` | Blau `#2563eb` | `rl_role_player` |
| Ersatz | `repeat` | Türkis `#0d9488` | `rl_role_sub` |
| Trial | `flask-conical` | Lila `#9333ea` | `rl_role_trial` |
| Coach | `clipboard-list` | Grün `#16a34a` | `rl_role_coach` |
| Manager | `briefcase` | Rot `#dc2626` | `rl_role_manager` |

**Aufgaben zeigen als** (unter *Anzeige*, gleich unter „Ränge zeigen als") stellt ein, wie eine Aufgabe in den Nachrichten steht: *Ausgeschrieben*, *Als Icon* oder *Icon und Text*. Das gilt für `{team.lineup}`, `{team.roster}`, `{team.staff}` und `{spieler.role}`. `{spieler.role.icon}` und `{team.captain.icon}` sind immer das Abzeichen. Gespeichert als `roleStyle`, Vorgabe *Ausgeschrieben*; die Vorschau zeigt die Auswahl sofort.

Die Abzeichen liegen in der **Galerie** unter *Vorlagen › rocketleague › teamicons* — je Aufgabe ein PNG (`Captain.png`, `Co-Captain.png`, `Stamm.png`, `Ersatz.png`, `Trial.png`, `Coach.png`, `Manager.png`, Namen in `ROLE_ICON_FILES`). Aus genau diesen Bildern macht der Bot seine App-Emojis, wie bei den Rang-Icons im selben Dienst (`services/RankIconService.ts`, `RoleIconImage()`), und das Dashboard zeigt sie bei den Abzeichen unter *Kanal & Darstellung*. Fehlt ein Abzeichen, steht die Aufgabe als Text da.

**Eigene Abzeichen.** Die Abzeichen aus teamicons sind der Standard; jeder Server kann sie unter *Anzeige › Kanal & Darstellung* in der Zeile **Abzeichen** (gleich unter „Aufgaben zeigen als") je Aufgabe ersetzen. Ein Klick auf eine Aufgabe öffnet die Emoji-Auswahl:

| Wahl | |
|---|---|
| **Emoji** | Ein Emoji des Servers, ein Icon des Bots (Rang-Icons, Abzeichen) oder ein Standard-Emoji. Steht sofort in der Nachricht |
| **Bild aus der Galerie …** | Ein Bild aus den Vorlagen oder dem eigenen Album, auch frisch hochgeladen. Beim Speichern macht der Bot daraus ein App-Emoji (`rlb_` und ein Kürzel aus Server, Aufgabe und Bild), quadratisch auf 128 Pixel, ohne Verzerrung |
| **Standard** | Zurück zum Abzeichen aus teamicons |

Eine Aufgabe mit eigenem Abzeichen ist blau umrandet; die Vorschau zeigt die Wahl sofort, auch ungespeichert. Gespeichert als `badges` in den Einstellungen (`{ kind: "emoji", value }` oder `{ kind: "image", value, emoji }`, fehlt eine Aufgabe, gilt der Standard). Beim Speichern prüft der Bot: ein Emoji muss eins sein, das er auf diesem Server zeigen kann (Unicode, vom Server oder sein eigenes); ein Bild muss aus den Vorlagen oder der Galerie dieses Servers kommen. Erst wenn alle neuen Bilder Emojis sind, löscht er die alten — schlägt eins fehl, wird nichts gespeichert und die frischen Emojis verschwinden wieder. Ein Bild-Abzeichen ohne Emoji fällt auf den Standard zurück. `Formats()` (`builder/TeamView.ts`) nimmt das eigene vor dem Standard, für `{spieler.role.icon}`, `{team.captain.icon}` und „Aufgaben zeigen als".

Gemalt sind die PNGs aus den SVGs daneben (Lucide, ISC-Lizenz, `LICENSE.txt` liegt bei): `npm run icons:teams` (`scripts/RenderTeamIcons.ts`, `RoleBadge()`) legt das Icon weiß auf einen Kreis in der Farbe der Aufgabe, 128 Pixel groß. Lucide malt in `currentColor`; das wird vorher durch Weiß ersetzt, sonst käme das Icon schwarz heraus. Die Farben sind so dunkel gewählt, dass Weiß darauf mindestens 3:1 Kontrast hat. Die Galerie zeigt nur PNG, JPG, GIF und WebP — die SVGs selbst bleiben dort unsichtbar. Für ein anderes Icon: SVG tauschen, `npm run icons:teams`, das alte App-Emoji im Developer Portal löschen; beim nächsten Start legt der Bot es neu an. `check:teams` merkt, wenn ein PNG nicht mehr zu seiner SVG passt.

Die Tracker-Links sind verkürzte Links — Discord zeigt sie nur in der **Karte** und im **Embed** als Link, in einer normalen Textnachricht steht die volle Adresse.

Vorlagen zum Anklicken gibt es für beide Nachrichten: *Aufstellung* (Kopf, Aufstellung mit Tracker, darunter Coach und Manager), *Nach Aufgaben*, *Knapp* und *Als Embed*.

Nach jeder Änderung an einem Team zieht der Bot die Karte im Kanal nach. **Einsammeln** löscht die Nachrichten wieder; die Teams bleiben.

## Abmeldungen

Spieler melden sich für einen Zeitraum ab, Captains sehen es (W-0095). Gilt für jeden, der mit Discord-Konto im Kader steht; das Team erkennt der Bot am Kader.

- **`/abmelden`** öffnet ein Formular: Von, Bis (einschließlich, leer heißt nur der eine Tag), Grund aus der Liste und Notiz. Steht man in mehreren Teams, wählt man oben ein Team oder „Alle meine Teams“. Datumsangaben wie „heute“, „morgen“, „Sa“, „15.11.“ oder „20.11.26“ gehen; ein Wochentag bei „Bis“ zählt ab dem Starttag („Mi“ bis „Fr“ meint den Freitag danach). Wer schon etwas eingetragen hat, sieht erst seine Abmeldungen mit „Neue Abmeldung“, „Zurückmelden“, „Ändern“ und „Löschen“.
- **Regeln:** nicht rückwirkend (beim Ändern darf der alte Start bleiben), höchstens 60 Tage am Stück und 90 Tage im Voraus (einstellbar). Überschneidet oder berührt eine neue Abmeldung eine alte im selben Team, werden beide eins. Am Tag nach „Bis“ ist man von selbst wieder da; „Zurückmelden“ beendet, was heute läuft (gestern als letzter Tag, oder ganz weg, wenn es erst heute begann).
- **`/abmeldungen [team]`** zeigt ein Bild (Stil der Statusmeldung): oben „3/4 heute da“, Kacheln für heute weg, bald weg (14 Tage) und das nächste Matchup mit „x/y da“, darunter je Abmeldung Zeitraum, Grund und Notiz. Nur für den Fragenden. Grund und Notiz sehen die Aufgaben aus „Wer die Gründe sieht“ (ab Werk Captain, Co-Captain, Manager, Coach) und wer „Server verwalten“ hat; andere im Kader sehen die Liste ohne. „Krank“ ist eine Gesundheitsangabe, deshalb nie im Panel oder in der Matchup-Erinnerung.
- **Panel im Team-Kanal** (ab Werk aus): dasselbe Bild ohne Gründe, Titel „Verfügbarkeit“, im ersten Textkanal des Teams. Es wird bearbeitet statt neu gepostet: nach jeder Abmeldung, nach dem Speichern des Teams oder der Einstellungen, wenn ein Matchup des Teams eingetragen, geändert, abgesagt, gelöscht, angepfiffen oder mit Ergebnis versehen wird, und beim Tageswechsel (Lauf `TeamAbsences`, alle 10 Minuten, tut nur nach dem Start und an einem neuen Tag etwas). Wo es steht, merkt sich `teams.absence_channel_id`/`absence_message_id`.
- **Team-Karte:** Fehlt heute jemand, zeigt die gezeichnete Karte „BIS 15.11.“ hinter dem Namen und „3/4 DA“ bei den Marken oben. Für die Karte aus dem Editor gibt es `{team.available}` und `{team.absent}`.
- **Matchups:** Die Erinnerung vor Anpfiff nennt unten, wer an dem Tag abgemeldet ist (ohne Grund). Beim Eintragen über den Link, im Dashboard und mit `/matchup neu` steht „2 von 4 sind dann abgemeldet: …“; eintragen geht trotzdem.
- **Einstellungen** im Dashboard unter RL Team-Übersicht, Karte „Abmeldungen“: an/aus, Panel, Karte, Matchup-Warnung, Grund Pflicht, Dauer, Vorlauf, wer die Gründe sieht, die Gründe (höchstens 10).
- **Dahinter:** Tabelle `team_absences` (Migration 054, Tage als `JJJJ-MM-TT` in deutscher Zeit), eigene Tabelle, weil jedes Speichern im Dashboard `teams.players` neu schreibt. Abgelaufenes verschwindet nach 30 Tagen. Im Admin Dashboard: Backup-Bereich „Teams und Wettbewerb“, Nutzerdaten-Bereich „Teams und Clubs“.

---

## Team Move

Wer den **Warte-Voice** betritt, wählt ein Team (im Text-Chat dieses Kanals oder per DM) und wird in dessen Voice verschoben (J-0034). Läuft nur, wenn das Modul `teams` an ist und Team Move eingeschaltet ist.

| Einstellung (`move`) | Vorgabe | |
|---|---|---|
| `enabled` | aus | |
| `waitChannelId` | leer | Sprachkanal, keine Bühne |
| `mode` | `accept` | `auto`: sofort verschieben. `accept`: jemand aus dem Zielteam muss annehmen |
| `delivery` | `voice` | Wo die Teamauswahl erscheint: `voice` im Chat des Warte-Voice, `dm` als Direktnachricht. Alte Einstellungen ohne das Feld gelten als `voice` |
| `image` | an | Die HUD-Karte (Bild) über Teamauswahl und Anfrage. Aus oder nicht zeichenbar: dieselbe Karte ohne Bild |
| `messages` | Standardtexte | `{ channel, thread, closing }`, je Nachricht im Format des Studios (wie `IMatchupBody`, Typen in `ITryout.ts`): `kind` immer `"v2"`, `content` leer, `embed` `null`, `doc` = `{ accent?, blocks[] }` (Bausteine Text, Bild, Trenner, Abschnitt; höchstens 25 Bausteine, höchstens 4000 Zeichen Text zusammen, `accent` `#rrggbb` oder fehlt: Standardfarbe der Nachricht). `channel` und `thread` haben dazu die festen Banner-Felder `imageTitle` (≤40), `imageSubtitle` (≤80) und `showCount` (Zähler im Bild) bzw. `showAvatar`; `closing` hat dazu `showReason` und `results` (J-0059: je Ergebnis `accepted`, `rejected`, `cancelled` ein eigenes Dokument samt Farbe; fehlt eines, gilt `doc` als grauer Standard). Das Banner-Bild und der Knopf „Tryout beenden“ ergänzt der Bot immer selbst (nicht löschbar). **Altdaten (bis J-0044/J-0047):** Felder `text`, `steps`, `footer`, `title`, `accent` (und `welcome` als Thread) werden beim Laden zu Bausteinen (`TryoutMessagesOf`): Kanal = Text, Trenner, „**Ablauf**“+Schritte (nur wenn nicht leer), Trenner, `-# Fußzeile` (nur wenn nicht leer); Thread = Begrüßung, Trenner, `-# Fußzeile`; Abschluss = `### Titel`, Text, `-# Fußzeile` (Rand grau). Ein Server ohne geänderte Texte sendet so dasselbe wie vorher, ohne neu zu speichern. Zu viel Text im Dokument bleibt beim alten Dokument. **Stand C2 (J-0059):** `messagesVersion` (Vorgabe 2, `TRYOUT_MESSAGES_VERSION`) merkt, dass die Standardtexte nach `docs/design/tryout-nachrichten-c2.html` gelten. Gespeichert ohne Marke (oder kleiner), ersetzt `MigrateTryoutMessages` beim Lesen **einmal** `messages` durch den C2-Standard und lässt alles andere (Pings, Server-Team, Archiv, `onEnd`, Namen, `enabled`, `showReason`) stehen; mit der Marke bleibt es unverändert (idempotent, Speichern schreibt die Marke) |
| `timeoutSeconds` | 120 | 60, 120, 300 oder 600. Die Obergrenze je Server steht in `teams.maxMoveTimeoutSeconds`: das Dashboard bietet nur Zeiten bis dahin an. Wird sie nachträglich gesenkt, gilt die längste erlaubte Zeit, und die Karte sagt das |

- **Abbruch trennt (J-0040):** Klickt der Wartende auf „Anfrage abbrechen“ (Wartekarte) oder in der Teamauswahl auf „Abbrechen“ und sitzt er noch im Warte-Voice, trennt ihn der Bot aus dem Voice (`member.voice.disconnect`, Grund „Team Move: Anfrage abgebrochen“). Erst werden Abklingzeit und `Close` erledigt, dann getrennt; das VoiceStateUpdate danach findet keine Anfrage mehr und tut nichts. Bei `moving` passiert wie bisher nichts. Ablehnung durch das Team, Ablauf der Zeit und Verlassen des Warteraums trennen nicht. Das Mitglied wird über Gilde und Kennung geholt (aus einer DM gibt es keinen `interaction.member`), geprüft wird der aktuelle Voice-State der Gilde. Schlägt das Trennen fehl, ist die Anfrage trotzdem zu; die Person bekommt einen Hinweis (Antwort auf den Klick bzw. in der DM), dass der Bot sie nicht trennen konnte und sie den Voice selbst verlassen soll, bei fehlendem Recht mit Verweis auf „Mitglieder verschieben“. Das Log nennt den Fehlercode und die Rechte, die dem Bot im Warte-Voice fehlen (Kanal ansehen, Verbinden, Mitglieder verschieben). Wird die Anfrage abgebrochen oder der Warteraum verlassen, während die erste ephemere Status-Antwort noch entsteht (`Show()` nach der Teamwahl), kannte `Close` sie noch nicht; der Dienst löscht sie dann selbst. Das gilt an allen drei Stellen, die nach der Teamwahl zum ersten Mal zeigen: Wartestatus („Warte auf Team“), neue Auswahl nach „Niemand da“, Ablehnung oder Ablauf (`Retry`) und neue Liste, wenn das Team gelöscht wurde (J-0041).
- **Developer und Dev-Tester (J-0040):** Developer (`DEV_USER_IDs`) und Dev-Tester (`dashboard_groups`, `group_name='devtester'`) zählen wie Mitglieder jedes Teams, solange sie in einem Voice dieses Teams sitzen, auch ohne Kader: der Voice zählt als belegt (Zielwahl), sie werden in der Anfrage gepingt und dürfen annehmen oder ablehnen. So kann ein Tester im Team-Call sitzen, ein anderer den Warte-Voice betreten und der erste annehmen. Der Anfragende pingt sich nie selbst und entscheidet nie über die eigene Anfrage. Die Dev-Tester-Liste wird eine Minute im Dienst gemerkt (`TeamMoveService.Testers`), nicht pro Klick geladen; ist die Datenbank nicht erreichbar, gelten nur die Developer aus der Env. Normale Nutzer ohne Kader dürfen weiterhin nicht entscheiden.
- **Zustellung:** `voice`: Die Auswahl steht im Chat des Warte-Voice. Sobald das Team gewählt ist, löscht der Bot sie; Wartestatus, „Abgelehnt“, „Keine Antwort“ und das Ergebnis gehen als **ephemere** Antwort nur an den Spieler (bei Abgelehnt und Keine Antwort samt neuer Auswahl), der Chat bleibt leer. `dm`: Die Auswahl kommt per DM (mit Servernamen) und wird dort bearbeitet; die Klicks kommen ohne `interaction.guild` an, der Dienst findet die Anfrage über Person und Kennung und holt Mitglied und Rechte aus der gespeicherten Gilde. Nimmt der Spieler keine DMs an, fragt der Bot wie bei `voice` im Chat des Warte-Voice.
- **Karten (Entwurf D „HUD-Karte“, Akzent #ff1e2d):** Teamauswahl = Bild, Text, Team-Menü, „Abbrechen“, Fußzeile. Team-Anfrage = erste Zeile mit den Erwähnungen, Bild, Text, „Annehmen“ (grün) und „Ablehnen“ (rot), Fußzeile. Das Bild (`builder/TeamMoveCard.ts`, PNG, doppelt so fein) zeigt Avatar und Name des Wartenden, einen gestrichelten roten Pfeil und die Kachel des Teams: Teamname (bei der Auswahl „Team wählen“), „N im Voice“ (alle Spieler dort, keine Bots) und höchstens 8 grüne Punkte. Schlägt das Zeichnen fehl, geht die Karte mit demselben Text ohne Bild raus (mit der Überschrift „Team Move“ bzw. „Jemand klopft an“ davor). Warte-, Abgelehnt-, Ergebnis- und Fehlerkarten sind ohne Bild und tragen den Servernamen als Fußzeile.
- **Platzhalter** (`TRYOUT_PLACEHOLDERS` mit `kinds`, ersetzt von `FillTryout()` in `constants/Tryout.ts`, Muster `FillMove`): `{team}`, `{server}`, `{active_count}` gelten überall; `{user}`, `{staff}`, `{members}`, `{since}`, `{thread}` in Thread-Nachricht und Abschluss. Im Container sind `{user}`/`{staff}` Erwähnungen, `{team}` fett und maskiert, `{since}` Discord-Zeit; **im Bild** stehen Namen, der Teamname schlicht, das Datum als dd.mm.yyyy, `{members}` und `{thread}` sind leer. Was ein Text nicht kennt, bleibt leer. Unbekanntes wie `{foo}` bleibt stehen, Werte werden nie ein zweites Mal ausgewertet.
- **Auswahl:** nur die Teamnamen, ab 26 Teams mehrere Menüs („Teams 1 – 25“ …), dazu „Anfrage abbrechen“. Wählen und abbrechen darf nur, wer gefragt wurde.
- **Ziel:** der Voice des Teams mit den meisten Spielern (Bots zählen nicht), bei einer Team-Kategorie alle Sprachkanäle darin. Sitzt nirgends jemand, kommt „Niemand da“ mit neuer Auswahl.
- **Mit Annahme:** Im Chat des Ziel-Voice steht „Jemand klopft an“; gepingt werden nur Teammitglieder (mit Discord-Konto im Kader), die im Moment der Anfrage in diesem Voice sitzen, nicht der Wartende und keine Bots (`TeamMentions()` in `services/teams/TeamMove.ts`). `allowedMentions.users` enthält genau diese IDs, kein `parse`: keine Rollen, kein @everyone. Höchstens 25 (`MOVE_MAX_PINGS`), der Rest steht als „+N weitere“ ohne Ping da (`MoveWho()`). Sitzt niemand im Voice, kommt „Niemand da“. Annehmen und ablehnen darf jeder, der mit Discord-Konto im Kader des Teams steht, egal mit welcher Aufgabe. Nach Ablauf kommt „Keine Antwort“ mit neuer Auswahl.
- **Aufräumen:** Wer den Warte-Voice verlässt, bricht ab, alle Nachrichten (Auswahl, ephemerer Status, Anfrage beim Team, DM) verschwinden. Ergebnisse („Verschoben“, „Verschieben nicht möglich“) löscht der Bot nach 30 Sekunden (die ephemere Antwort ebenso, solange Discord sie noch zulässt). Je Person gibt es höchstens eine offene Anfrage.
- **Abklingzeit:** Nach Abbrechen, Ablehnen oder Verlassen des Warte-Voice gibt es für diese Person auf diesem Server 30 Sekunden lang keine neue Anfrage (`MOVE_COOLDOWN_MS`). Wer in der Zeit neu betritt und drin bleibt, bekommt die Auswahl von selbst, sobald die Sperre abläuft. Wer vorher wieder geht, bekommt nichts. Wer abbricht und im Raum sitzen bleibt, wird erst beim nächsten Betreten wieder gefragt. Wer nach einer Ablehnung gleich neu wählt, sieht nur für sich die Restzeit.
- **Namen:** Team- und Anzeigenamen werden maskiert (`Name()` in `builder/TeamMoveView.ts`), `[Text](https://…)` erscheint nie als Link.
- **Rechte:** im Warte-Voice und in den Team-Voices „Kanal ansehen“, „Verbinden“, „Mitglieder verschieben“ und „Nachrichten senden“ (Text-Chat des Voice). Die Liste steht in `MOVE_RIGHTS` (`services/teams/TeamMove.ts`), Bot und Dashboard nutzen dieselbe; die Karte nennt alle vier. Vor dem Verschieben prüft der Bot im Ziel-Voice die ersten drei. „Nachrichten senden“ braucht er dort nur mit Annahme, für die Anfrage. Ist der Ziel-Voice voll oder fehlt etwas Nötiges, kommt „Verschieben nicht möglich“.
- **Neustart:** Offene Anfragen und die Timer der Abklingzeit stehen nur im Speicher. Wer auf eine übrig gebliebene Nachricht klickt, bekommt „Anfrage abgelaufen“ und die Nachricht verschwindet; wer noch im Warteraum sitzt, betritt ihn neu.

Dahinter: `builder/TeamMoveCard.ts` (das Bild), `events/teams/TeamMoveVoice.ts` und `TeamMoveInteractions.ts` → `services/TeamMoveService.ts` (Ablauf), `services/teams/TeamMove.ts` (Zielwahl, Rechte), `builder/TeamMoveView.ts` (Nachrichten), `constants/TeamMove.ts` (Vorgabe, Zeiten, Säubern; auch im Dashboard). Custom-ID `tmove:<pick|cancel|accept|deny>:<user>:<anfrage>[:<menü>]`.

---

## Tryouts

Probetraining im **Text-Kanal „tryouts“** des Teams (J-0044). Jedes Team hat einen eigenen Kanal, jedes Tryout darin einen **privaten Thread** „Tryout-<Name>“. Läuft nur, wenn das Modul `teams` an ist und die Tryouts eingeschaltet sind (Vorgabe: an).

**Befehle und Rechte (J-0053):** `/tryout add`, `end`, `list` und `invite` dürfen Captain, Co-Captain und Manager **des betreffenden Teams** sowie das **Server-Team** (Besitzer, „Server verwalten“, Mitglieder mit einer Rolle aus `staffRoles`; für alle Teams). Player, Ersatz, Trial und Coach nicht. Wer ein Tryout eingetragen hat, darf es weiter beenden. Vorschläge, Liste und Knöpfe folgen derselben Regel (`IsServerTeam`, `MayTryout` in `services/teams/Tryout.ts`; `MayEnd` im Dienst). Texte, Namen und alle Einstellungen: `/einstellungen › Tryouts` (nur „Server verwalten“).

| Einstellung (`tryout`) | Vorgabe | |
|---|---|---|
| `enabled` | an | Aus: `/tryout` antwortet, dass es gerade nicht geht; es werden auch keine Kanäle angelegt oder nachgezogen |
| `pings` | `{ person: true, team: "role", extraRole: null }` | Wer beim Anlegen eines Threads gepingt wird. `person`: der Tryout-User. `team`: `none` niemand, `role` die Team-Rolle, `captainCore` Captain, Co-Captain und Stamm (einzeln), `captain` Captain und Co-Captain. `extraRole`: eine zusätzliche Rolle des Servers oder `null` (eine Rolle, die es nicht gibt, wird beim Speichern verworfen; **`@everyone` (die Server-ID) ist gesperrt**: Dashboard und Panel lehnen sie mit Fehlermeldung ab, beim Senden wird sie zusätzlich herausgefiltert). Reihenfolge: Person, Team, `extraRole`; höchstens 25 Pings je Thread (Personen und Rollen zusammen), der Rest zählt als „+N weitere“. Die Pings stehen als eigener Text über dem Container. Ältere Daten mit `ping`: `role`→`team: "role"`, `leaders`→`captain`, `none`→`none` |
| `staffRoles` | `[]` | **Server-Team (J-0053):** Rollen, deren Mitglieder Tryouts **aller** Teams anlegen, beenden, ansehen und per `/tryout invite` Leute einladen dürfen. Das Server-Team sind außerdem der Besitzer und wer „Server verwalten“ hat. Discord-Rollen-IDs, nur Snowflakes, ohne Doppelte, höchstens 25 (`StaffRolesOf`, `TRYOUT_STAFF_ROLES_MAX`); `@everyone` (die Server-ID) ist gesperrt (Dashboard und Panel lehnen ab), Rollen, die es auf dem Server nicht mehr gibt, fallen beim Speichern weg. **Die Rechte im Team stehen fest:** Captain, Co-Captain und Manager des Teams dürfen für ihr Team; Player, Ersatz, Trial und Coach nie. Das frühere `access` (`leaders`/`squad`/`admins`) gibt es nicht mehr: alte gespeicherte Werte werden beim Einlesen verworfen (`TryoutOf`), beim nächsten Speichern steht es nicht mehr im JSON |
| `archiveMinutes` | 10080 | Discord archiviert den Thread nach so langer Ruhe: 1440, 4320 oder 10080 |
| `onEnd` | `archive_lock` | Beim Beenden: `archive_lock` Abschluss schreiben, sperren, archivieren; `archive` nur archivieren; `delete` Thread löschen |
| `names` | `{ channel: "tryouts-{team}", channelSolo: "tryouts", thread: "Tryout-{user}" }` | **Namensvorlagen (J-0049)** für Tryout-Kanal und Thread. `channelSolo` gilt, wenn der Kanal in der eigenen, nicht geteilten Kategorie des Teams liegt, `channel` sonst (geteilte Kategorie oder ganz oben). Platzhalter: `{team}` (Teamname) und `{server}` für Kanal und Thread, `{user}` nur im Thread (Anzeigename der Person, **keine Erwähnung**). Emoji, `｜`, `・` und Zierschrift sind erlaubt. **Eine** Funktion baut den endgültigen Namen, `TryoutName(kind, vorlage, werte)` in `constants/Tryout.ts` (ohne Node/discord.js, deshalb nutzen Bot, Panel und die Live-Vorschau im Dashboard dieselbe): Kanal klein, Leerzeichen und Zeilenumbrüche zu `-`, Satzzeichen (`! " # $ % & ' ( ) * + , . / : ; < = > ? @ [  ] ^ ` { | } ~`) und Steuerzeichen raus, `-` und `_` bleiben; Thread eine Zeile, Groß-/Kleinschreibung bleibt. Beide höchstens 100 Zeichen (`CutName`: höchstens 100 UTF-16-Einheiten, immer an einer Codepoint-Grenze, nie ein halbes Emoji, kein hängendes ZWJ, keine halbe Flagge), nie leer: ergibt die Vorlage nichts, gilt die Standardvorlage, zuletzt „tryouts“ bzw. „Tryout-Unbekannt“; ohne Person im Thread steht „Unbekannt“. Unbekannte Platzhalter ergeben nichts (die API lehnt sie vorher ab). **Die Standardvorlagen ergeben exakt die Namen von vor J-0049** (`tryouts`, `tryouts-<TextName(team)>`, `Tryout-<Name>`), alte Einstellungen ohne `names` bekommen sie, ein fehlender oder ungültiger Wert bleibt beim alten (`TryoutNamesOf`, Muster `TryoutOf`), ein leerer Text wird die Standardvorlage, zu lange Vorlagen werden auf 100 gekürzt |
| `messages` | Standardtexte | `{ channel, thread, closing }`, je Nachricht im Format des Studios (wie `IMatchupBody`, Typen in `ITryout.ts`): `kind` immer `"v2"`, `content` leer, `embed` `null`, `doc` = `{ accent?, blocks[] }` (Bausteine Text, Bild, Trenner, Abschnitt; höchstens 25 Bausteine, höchstens 4000 Zeichen Text zusammen, `accent` `#rrggbb` oder fehlt: Standardfarbe der Nachricht). `channel` und `thread` haben dazu die festen Banner-Felder `imageTitle` (≤40), `imageSubtitle` (≤80) und `showCount` (Zähler im Bild) bzw. `showAvatar`; `closing` hat dazu `showReason` und `results` (J-0059: je Ergebnis `accepted`, `rejected`, `cancelled` ein eigenes Dokument samt Farbe; fehlt eines, gilt `doc` als grauer Standard). Das Banner-Bild und der Knopf „Tryout beenden“ ergänzt der Bot immer selbst (nicht löschbar). **Altdaten (bis J-0044/J-0047):** Felder `text`, `steps`, `footer`, `title`, `accent` (und `welcome` als Thread) werden beim Laden zu Bausteinen (`TryoutMessagesOf`): Kanal = Text, Trenner, „**Ablauf**“+Schritte (nur wenn nicht leer), Trenner, `-# Fußzeile` (nur wenn nicht leer); Thread = Begrüßung, Trenner, `-# Fußzeile`; Abschluss = `### Titel`, Text, `-# Fußzeile` (Rand grau). Ein Server ohne geänderte Texte sendet so dasselbe wie vorher, ohne neu zu speichern. Zu viel Text im Dokument bleibt beim alten Dokument. Standard: C2-Texte (`DefaultTryoutMessages()`), Rand rot (Kanal), blau (Thread), je Ergebnis grün/rot/grau, grau ohne Ergebnis; siehe Umstellung oben. |

- **Kanal je Team:** Die ID steht im JSON `teams.channels.tryoutChannelId`, die ID der Info-Nachricht in `teams.channels.tryoutMessageId`; der Bot legt den Kanal selbst an, deshalb steht die ID auch in `teams.created.tryoutChannelId` und der Kanal geht beim Löschen des Teams („Kanäle mitlöschen“) mit, wie die anderen `created`-Kanäle. Ältere Zeilen ohne die Felder lesen sich als `null` (kein Kanal), eine Spalten-Migration ist nicht nötig. Der Kanal kommt in die Kategorie des Teams (`channels.categoryId`), sonst in die Kategorie seines ersten Text- oder Voice-Kanals, sonst ganz nach oben (dann als „tryouts-<team>“). Ein schon vorhandener Kanal „tryouts“ wird **nicht** übernommen (könnte offen beschreibbar sein), der Bot legt einen eigenen an.
- **Rechte im Kanal** (`services/teams/Tryout.ts`, `TryoutChannelOverwrites`): Im Kanal selbst schreibt **nur der Bot**. `@everyone` und die Team-Rolle haben `SendMessages`, `CreatePublicThreads` und `CreatePrivateThreads` verweigert. Mit Team-Rolle sieht den Kanal nur Rolle und Bot (`@everyone` ohne `ViewChannel`); die Rolle darf ansehen, den Verlauf lesen, in Threads schreiben, Links/Embeds und Dateien senden. Ohne Team-Rolle sieht `@everyone` den Kanal ebenfalls nicht (`ViewChannel` verweigert); stattdessen bekommt jedes Kader-Mitglied mit Discord-Konto (`players[].discordId`) einen eigenen Member-Eintrag mit denselben Rechten wie sonst die Rolle. Diese Einträge werden **beim Anlegen des Kanals** gesetzt, spätere Kaderwechsel werden nicht nachgezogen. Geschrieben wird in beiden Fällen nur vom Bot. Der Bot bekommt ansehen, schreiben, private Threads erstellen, Threads verwalten.
- **Tryout-User:** bekommt beim Anlegen einen Eintrag **nur auf dem Tryout-Kanal**: ansehen, Verlauf lesen, in Threads schreiben, Links/Embeds und Dateien senden; `SendMessages` und Thread-Anlegen verweigert (`TRYOUT_USER_ALLOW`, `TRYOUT_USER_DENY`). Auf Team-Text, Team-Voice und Kategorie bekommt er nichts. Der Team-Chat bleibt für ihn unsichtbar, solange er nicht öffentlich ist (Vorgabe von „Rolle und Kanäle anlegen“: nur fürs Team). Beim Beenden oder Löschen des Teams fällt der Eintrag weg.
- **Sichtbarkeit unter Kandidaten (für den Chef zu entscheiden):** Der Tryout-User bekommt `ViewChannel` und `SendMessagesInThreads` auf den **ganzen Tryout-Kanal** des Teams. Weil die Threads **privat** sind, sieht er trotzdem nur den eigenen (und die, in die der Bot ihn geholt hat); die Threads anderer Kandidaten bleiben für ihn unsichtbar, auch bei mehreren gleichzeitigen Tryouts. Sichtbar ist für alle Kandidaten die Kanal-Nachricht mit der Zahl der aktiven Tryouts. Wer „Threads verwalten“ hat, sieht alle Threads. Würde man das noch strenger wollen (Kandidat sieht den Kanal gar nicht), müsste er ohne Kanalrecht per Thread-Einladung hinein; das geht mit privaten Threads nur, wenn der Kanal ihm zumindest `ViewChannel` gibt - deshalb bleibt es bei dieser Lösung.
- **Kanalname und Kategorie:** Der Name kommt aus den Vorlagen (`names`, Standard: „tryouts“ in der **eigenen, nicht geteilten** Kategorie des Teams, sonst „tryouts-<team>“; siehe oben). Liegt er in einer geteilten Kategorie, über die Kanäle des Teams gefunden oder ganz oben, gilt die Vorlage `channel`. Der Bot übernimmt nie einen vorhandenen Kanal (auch keinen eines anderen Teams); jedes Team bekommt seinen eigenen mit seiner Rolle.
- **Umbenennen beim Speichern (J-0049):** Ändert sich eine Vorlage (Dashboard-Speichern, `/einstellungen › Tryouts` oder dort „Texte & Kanäle › Namen“), ruft der Aufrufer `TryoutService.RenameAll(guild, vorher, nachher)` auf. Es berechnet für jeden Kanal (erkannt über `channels.tryoutChannelId`, nicht über den Namen) und jeden **offenen** Thread (Person über `userId`; ist sie nicht mehr auf dem Server, bleibt der Thread) den neuen Namen und benennt **nur um, wenn er sich wirklich ändert** und der **Kanal heute so heißt, wie ihn die alte Vorlage benennen würde** (`channel.name === ChannelNameFor(…, vorher)`). Ein von Hand umbenannter oder einem anderen Zweck zugeordneter Kanal (z. B. „bewerbungen“) bleibt unberührt und kommt als Hinweis („heißt … statt wie die Vorlage, nicht umbenannt“) zurück; Threads legt immer der Bot an und werden umbenannt. Der Knopf „Aktualisieren“ (`UpdateChannels`) ist die ausdrückliche Aufforderung und setzt den Namen nach der aktuellen Vorlage (`channel.name !== neuer Name`). Beendete Tryouts bleiben unberührt. Fehler (fehlende Rechte, Discord lehnt ab) brechen nichts ab: gespeichert ist gespeichert, je Eintrag kommt ein Hinweis zurück (Dashboard: `{ ok, settings, renamed, problems }` und ein Toast, Panel: „⚠ …“). **Rate-Limit** (Discord erlaubt 2 Umbenennungen je Kanal in 10 Minuten): die Antwort wartet höchstens 15 Sekunden (`RenameWait`), dann steht dort „Discord begrenzt das Umbenennen …, der Name ändert sich später“; die Anfrage bleibt in der Warteschlange von discord.js und wird nachgeholt. Neue Kanäle und Threads bekommen den Namen sofort aus der aktuellen Vorlage.
- **Kanäle aktualisieren statt neu anlegen (J-0049, Nachtrag):** `TryoutService.ChannelStates(guild)` liefert je Team `{ teamId, teamName, exists, channelId, actual, wanted, topicOk }` (Ist = Name in Discord, Soll = Name nach den gespeicherten Vorlagen; der Kanal wird über `tryoutChannelId` erkannt). `GET` gibt sie als `tryout.channels` aus. `UpdateChannels(guild, teamId?)` (ein bei Discord gefundener, nur nicht gecachter Kanal zählt als „unverändert“, nicht als angelegt) (Dashboard-Aktion **`tryout.channels.sync`** → `{ ok, created, updated, renamed, problems, teams, channels }`, Knopf „Kanäle aktualisieren“ im Panel) macht je Team mit Kanal: Name nach Vorlage und Thema, **nur bei Abweichung**, die Info-Nachricht neu, und benennt dessen offene Threads nach der Thread-Vorlage um. Fehlt der Kanal in Discord, wird er wie beim Nachziehen angelegt; wo einer lebt, entsteht nie ein zweiter. Fehlende Rechte und Rate-Limit (429, hängende Anfrage → „später“) kommen je Eintrag als Hinweis in `problems`, der Rest läuft weiter. Im Dashboard (Reiter Tryouts › Übersicht › Karte „Kanäle“) steht je Team „Vorhanden: #ist → Soll: #soll“ und der Knopf heißt „Aktualisieren“, ohne Kanal „Anlegen“; dazu „Alle aktualisieren“. Die Team-Karte „In Discord“ (`team.setup`) zeigt Vorhandenes (Rolle, Kategorie, Text, Voice) als „vorhanden, wird nicht neu angelegt“ und benennt nichts um. Die Aktion `tryout.channel.update` bleibt beim Alten (`RefreshInfos`, Antwort `{ ok, updated }`): „Im Kanal aktualisieren“ im Reiter Nachrichten und der Panel-Knopf schreiben nur die Info-Nachricht neu, ohne Umbenennen, Thema oder Threads.
- **Fehlende Kanäle nachholen (J-0049, Nachtrag; Ursachen und Abhilfe):** Gefunden wurde: (1) Nach einem Fehlschlag (Rate-Limit, Discord-Ausfall, kurz fehlende Rechte) sperrte `Failed()` das Team **eine Stunde lang** (`RETRY_MS`), und `EnsureGuild` übersprang es in dieser Zeit - der 10-Minuten-Lauf holte es also erst nach bis zu 60 Minuten nach, die Sperre lag nur im Speicher und der Grund blieb unsichtbar (nur ein Logeintrag je Stunde). (2) Ein 429 wurde nicht gesondert behandelt; bei vielen Teams hintereinander legte der Bot ohne Pause Kanal um Kanal an. (3) „Kategorie voll“ (50 Kanäle, Discord-Fehler 50035) und fehlende Rechte landeten nur im Log. (4) War der Kanal angelegt, die ID aber nicht gespeichert (Datenbank weg), blieb ein Waise und das nächste Mal entstand ein zweiter. (5) `ChannelOf` las nur den Cache. Jetzt: `RETRY_MS` drosselt nur noch das **Log**, der Lauf zieht jedes Team bei **jedem** Durchgang nach (`EnsureGuild` fängt Fehler je Team ab). Anlagen laufen je Server **nacheinander** über eine Warteschlange (`Queued`), nach jedem angelegten Kanal `CreatePause` (2 s). Bei 429 wartet der Bot `retry_after` (höchstens `RateWaitMax` = 30 s) und versucht es einmal erneut; hilft das nicht, ruht das Anlegen auf dem Server bis zur Freigabe (`blocked`), die übrigen Teams stehen auf „wartet“ und kommen im nächsten Lauf dran. Umbenennungen, die am Rate-Limit hingen, merkt sich `pendingRenames`; `EnsureGuild` holt sie nach (ohne neuen Klick). `LiveChannel` fragt eine gespeicherte ID bei Discord nach, bevor ein neuer Kanal entsteht; scheitert das Speichern der ID, wird der frisch angelegte Kanal wieder entfernt. `WhyFailed()` übersetzt Fehler in Gründe (Rechte, Kategorie voll, Kanal-Limit 500, Rate-Limit). `UpdateChannels` gibt `teams: [{ teamId, teamName, status, detail }]` zurück mit `status` ∈ `created` (angelegt), `renamed`, `unchanged`, `error` (mit Grund), `pending` (wartet auf Discord); das Dashboard zeigt es je Team in der Karte „Kanäle“, das Panel als Liste.
- **Privater Thread:** `ChannelType.PrivateThread`, `invitable: false`. Der Bot holt den Tryout-User und alle Teammitglieder mit Discord-Konto (`players[].discordId`) einzeln per `thread.members.add` hinein, er verlässt sich nicht auf die Rollen-Erwähnung. Wer nicht (mehr) auf dem Server ist, wird übersprungen (das Tryout läuft trotzdem, `missed` zählt sie, das Log nennt sie nicht einzeln).
- **Bot-Rechte:** Server: „Kanäle verwalten“ (Kanal anlegen, Überschreibungen), „Rollen verwalten“ („Berechtigungen verwalten“, für den Eintrag des Users) und „Threads verwalten“ (sperren, archivieren, löschen); `GET` nennt fehlende in `tryout.missing`, `/tryout add` und das Nachziehen nennen sie beim Scheitern. Im Kanal selbst prüft `/tryout add` vorher „Kanal ansehen“, „Nachrichten senden“, „Private Threads erstellen“, „In Threads schreiben“, „Threads verwalten“ und meldet fehlende mit Namen, bevor etwas angelegt wird.
- **Kanal-Nachricht (C2, J-0059):** eine je Team, vom Bot gepostet, wenn der Kanal angelegt oder nachgezogen wird. Ein gezeichnetes **Banner-Bild** (`builder/TryoutCard.ts`, 1000×312, doppelt so fein: dunkelblauer Grund, Farbglühen oben rechts, Schrägstreifen, Kopfzeile „TEAM · PROBETRAINING“, Bildtitel `TRYOUTS`, Bild-Untertitel `{team} · {server}`, rechts „n AKTIV“ - gekoppelt an `showCount`) und darunter ein Container mit den **Bausteinen aus dem Studio** (Standard: „### Probetraining bei {team}?“ mit Satz, Trenner, „**So geht's:**“ mit vier nummerierten Schritten (J-0060: eintragen über „Tryout anlegen“ durch Captain, Co-Captain, Manager oder Server-Team, privater Thread, Vorstellen im Thread, danach entscheidet das Team); Server mit dem unveränderten alten Ablauf-Text bekommen den neuen über `MigrateTryoutMessages` (Stand 3), eigene Texte bleiben; gerendert von `RenderDoc` mit `FillTryout`-Werten, Platzhalter ohne Wert werden leer und ihr Baustein entfällt); Farbe aus `doc.accent`. Fest ist **nur noch die Knopfreihe** (`TryoutFixedPart`: ➕ Tryout anlegen, 📋 Laufende Tryouts; Beschriftungen in `TRYOUT_CHANNEL_BUTTONS`, auch das Studio liest sie; „Abmelden“ und „Matchups“ gibt es seit J-0060 nicht mehr, auch nicht bei aktivem Modul `matchups`; ein Klick auf einen alten Knopf `tryout:absent`/`tryout:matchups` bekommt einen kurzen ephemeren Hinweis auf `/abmelden` bzw. `/matchup`); „### Befehle“, die Regel, die Tabelle „Wer darf was“ und die Fußzeile „aktive Tryouts“ gibt es nicht mehr (die Rechte der Befehle gelten unverändert, `MayTryout`/`MayEnd`). Kein Ping. Banner und Knopfreihe werden vor den Bausteinen reserviert (`Card()` in `builder/TryoutView.ts`), zu viele Bausteine fallen hinten weg. Die Nachricht wird **bearbeitet, nicht neu gepostet** (`SyncInfoNow`: `old.edit(...)` mit `attachments: []`, `allowedMentions` leer), wenn ein Tryout startet oder endet (die Zahl), beim Nachziehen und mit der Dashboard-Aktion `tryout.channel.update` oder dem Knopf im Panel. Auch eine bestehende angepinnte Nachricht im alten Aufbau wird so beim nächsten Sync auf C2 umgestellt (bleibt angepinnt); **Speichern der Einstellungen ändert den Kanal nicht von selbst.** Fehlt die Nachricht in Discord, kommt beim nächsten Mal eine neue. Lässt sich das Bild nicht zeichnen, kommt die Nachricht mit dem Bildtitel als Überschrift.
- **Thread-Nachricht** (C2, `docs/design/tryout-nachrichten-c2.html`): beim Anlegen im Thread. Über dem Container steht ein eigener Text mit den Pings (Person + Team laut `pings`). Im Container: Banner im Stil des Kanals in Blau mit großem Avatar links (Ring in der Akzentfarbe), rechts daneben die Kopfzeile „TRYOUT SEIT <Datum>“ (fest), der Name (Bildtitel, Standard `{user}`, wie er ist) und das Team (Bild-Untertitel, Standard `{team}`; ein leerer Text im Bild heißt Standard, zu lange Texte werden verkleinert und gekürzt), ganz rechts „TAG n“ (`side` im Banner-Eingang mit Zahl und Beschriftung, Tag 1 am Starttag; Tag beim Start, wird nicht fortgeschrieben - das Banner wird nur beim Start gezeichnet); danach die **Bausteine aus dem Studio** (Standard: „### Willkommen, {user}! 🎮“ mit Satz, Trenner, `-# {staff} · {since}`) und der feste Knopf „Tryout beenden“ (kostet Reihe + Knopf und wird vor den Bausteinen reserviert). Im Bild stehen Namen statt Erwähnungen. Vorschau, Test und Bearbeiten pingen nie. Das Fenster im Tryout-Panel (`/einstellungen` › Tryouts › „Texte & Kanäle“) hat 3 Felder (Bildtitel, Bild-Untertitel, Text des ersten Text-Bausteins; Platzhalter aus `TRYOUT_PLACEHOLDERS`, das Fenster zeigt so viele, wie in die 100 Zeichen der Beschreibung passen). **Das Aussehen des Thread-Banners ist austauschbar:** es steht allein in `builder/TryoutThreadBanner.ts` (`RenderTryoutThreadBanner(ITryoutBannerInput) → PNG`); das der Kanal-Nachricht in `builder/TryoutCard.ts`. Ein neuer Entwurf ersetzt nur diese eine Datei (oder wird dem `TryoutService` als dritter Konstruktor-Parameter übergeben); Daten, Pings und Platzhalter bleiben unberührt.
- **Anlegen und Nachziehen:** „Rolle und Kanäle anlegen“ (`SetupTeam`) legt den Kanal mit an. Bestehende Teams ziehen ihn nach: nach dem Start (`events/teams/TryoutReady.ts`), alle 10 Minuten (`runnables/TeamTryouts.ts`), beim Einschalten der Tryouts im Dashboard und spätestens beim ersten `/tryout add`. Fehlen dem Bot Rechte, steht das einmal je Stunde im Log. Wird der Kanal in Discord gelöscht, legt der Bot ihn **sofort** wieder an (`events/teams/TryoutChannelDelete.ts`, mit neuer Info-Nachricht und neuer `tryoutChannelId`, nur bei Modul `teams` und eingeschalteten Tryouts; laufende Tryouts in diesem Kanal werden beendet, ihre privaten Threads sind mit weg; ohne Rechte gilt die Stunden-Sperre, der 10-Minuten-Lauf bleibt als Netz).
- **Aufräum-Lauf** (`TryoutService.SweepGuild`, läuft mit dem Nachziehen: nach dem Start und alle 10 Minuten): entfernt im Tryout-Kanal **jeden Member-Eintrag außer** dem Bot, den Kader-Mitgliedern des Teams und Personen mit laufendem Tryout (auch einem, das gerade angelegt wird). Rollen-Einträge bleiben. **Auch Einzel-Rechte, die ein Admin dort von Hand für eine Person gesetzt hat, gehen dabei weg.** Vor jedem Löschen wird frisch aus der Datenbank geprüft, ob die Person inzwischen ein Tryout hat.
- **`/tryout add user team`:** `team` ist Pflicht, die Vorschläge zeigen nur Teams, für die man Tryouts verwalten darf (Captain, Co-Captain, Manager des Teams; das Server-Team für alle). Der Bot sichert den Kanal, gibt dem User dort Rechte, legt den privaten Thread an, speichert das Tryout, holt die Mitglieder hinein und schreibt die Begrüßung (Container mit Ping auf User und Team, „Tryout beenden“). Die Antwort sieht nur der Aufrufer: „Zum Thread“ und „Sofort beenden“. Je User und Team läuft höchstens ein Tryout (dasselbe bei einem anderen Team geht). Wer schon im Kader steht oder ein Bot ist, kann kein Tryout machen.
- **Beenden:** `/tryout end tryout:<…>` (Vorschläge: laufende Tryouts), Knopf „Tryout beenden“ im Thread, „Sofort beenden“ in der Antwort, „Tryout beenden“ in der Liste (fragt vorher nach) oder Dashboard. Zuerst fällt der Eintrag im Kanal, dann wird die Person auch aus dem privaten Thread genommen (außer bei „löschen“, dort verschwindet der Thread), dann Abschluss und Archivieren/Sperren oder Löschen. Schlägt in Discord etwas fehl, ist das Tryout trotzdem beendet; die Antwort nennt, was nicht ging. Ein zweiter Klick bekommt „läuft nicht mehr“.
- **`/tryout list`** (J-0048, Variante C; der frühere Kurzbefehl ist entfernt, es gibt nur diesen einen Befehl): die laufenden Tryouts, die man verwalten darf (Rechte wie beim Beenden, bei jedem Schritt neu geprüft), als Components-V2-Karte, nur für den Aufrufer sichtbar und bedienbar (seine ID steht in den Custom-IDs `tryout:l:<page|team|thread|end|do|back>:<Aufrufer>:<Seite>:<Team>[:<Tryout>]`). Kopf „🎯 TRYOUTS · <Server>“ mit Zahl der aktiven, Zahl der Teams und dem längsten Tryout. Einträge nach Dauer, das längste zuerst (`TryoutListState`), je Eintrag Punkt (🟢 bis `TRYOUT_LONG_MS` = 24 Std., 🟠 länger), Spieler → Team, Start, Dauer und „gestartet von“ mit Erwähnung des Starters (`staffId`; fehlt er, entfällt die Angabe). Menüs: Team-Filter (nur bei mehr als einem Team, „Alle Teams“ + höchstens 24), „Thread öffnen“ (zeigt den Thread-Link in der Liste), „Tryout beenden“ (Rückfrage mit Team, Dauer, Starter und [Beenden]/[Abbrechen]; Beenden ruft `End()` wie bisher). Seiten mit `TRYOUT_PAGE_SIZE` = 10 Einträgen und [◀] x/y [▶]. Leer: „Gerade läuft kein Tryout“ mit dem Hinweis, dass man nur die eigenen bzw. die Tryouts der eigenen Teams sieht.
- **Texte und Namen: `/einstellungen › Tryouts › „Texte & Kanäle“`** (J-0053; früher `/tryout message`, der Unterbefehl ist entfernt; nur wer „Server verwalten“ hat, wie `/einstellungen` selbst): Panel mit Auswahl **Kanal-Nachricht** / **Thread-Nachricht**, Zusammenfassung (Bildtitel, Bild-Untertitel, erster Text, Zahl der Bausteine), „Texte bearbeiten“ (Fenster mit **3 Feldern**: Bildtitel, Bild-Untertitel und der Text des **ersten Text-Bausteins**, `TryoutFields()`; alle anderen Bausteine, Fußzeile, Ablauf, Farbe, Bilder, Zähler und Avatar ändert nur das Studio im Dashboard), „Vorschau“ (mit Bild, ohne echte Pings), „Standard“ (setzt nur diese Nachricht zurück). **Warum so:** Seit J-0047 ist eine Nachricht eine Liste von Bausteinen; ein Fenster (höchstens 5 Felder) kann sie nicht abbilden. Das Panel bleibt für die schnelle Textänderung brauchbar und lässt alles andere unberührt, statt es zu überschreiben. Kanal-Nachricht: Knopf „Im Kanal aktualisieren“; nach dem Speichern fragt der Bot „Gespeichert. Im Kanal aktualisieren?“ (Ja/Später). Thread-Nachricht: Knopf „Pings“ mit Person an/aus, Team-Auswahl und Rollenauswahl (speichert sofort). Der Abschluss (je Ergebnis) lässt sich nur im Dashboard ändern. Knopf **„Namen“** (beide Seiten, J-0049): zeigt die drei Vorlagen mit Vorschau (Beispiel Team Phoenix, RL Nexus, Max; Custom-IDs `tryout:names|nedit|nmodal|nreset`), „Namen bearbeiten“ öffnet ein Fenster mit 3 Feldern (`channel`, `channelSolo`, `thread`, je 100 Zeichen, leer = Standard), „Standard“ setzt alle drei zurück; beim Speichern werden bestehende Kanäle und Threads umbenannt (Hinweise siehe oben), ein unbekannter Platzhalter speichert nichts. Speichert über denselben Weg wie das Dashboard.
- **`/einstellungen › Tryouts`** (J-0053, `services/settings/registers/Tryouts.ts`, Modul-ID `tryouts`, Bereich „Rocket League“, hängt am Teams-Modul, kein eigener Modul-Schalter): `enabled`, Server-Team (Rollenauswahl `staffRoles`), Pings (Person, Team, zusätzliche Rolle), Archivzeit, Verhalten beim Ende und die drei Namensvorlagen als Felder; gespeichert wird über `TeamService.SaveSettings` (`settings.tryout`, wie das Dashboard). Eine Namensvorlage mit unbekanntem Platzhalter speichert nichts; eine geänderte Vorlage benennt bestehende Kanäle und offene Threads um (`RenameAll`, Hinweise als Warnung unter dem Bild); frisch eingeschaltet legt `EnsureGuild` fehlende Kanäle an. Der Knopf **„✏️ Texte & Kanäle“** (Schritt `set:e:tryouts:texts`) öffnet das Panel mit Texten, Vorschau, Pings, „Namen“ und „Kanäle aktualisieren“ als eigene, nur für den Aufrufer sichtbare Nachricht. Nur im Dashboard: Aufbau und Bilder der Nachrichten, der Abschluss (`closing`), laufende Tryouts beenden.
- **`/tryout invite tryout:<…> user:<Mitglied>`** (J-0053): holt in Ausnahmefällen eine Person (Mitglied des Servers, auch aus dem Team) in den privaten Thread eines **laufenden** Tryouts. Rechte wie `end` (`MayEnd`: Ersteller, Führung des Teams, Server-Team). `TryoutService.Invite`: prüft, dass die Tryouts an sind und das Tryout noch läuft, dass Kanal und Thread noch stehen, dass dem Bot im Kanal nichts fehlt (`MissingChannelRights`) und dass die Person kein Bot, nicht die Person im Tryout und nicht schon im Thread ist; öffnet einen archivierten Thread; gibt der Person dieselben Rechte im Tryout-Kanal wie dem Tryout-User (sehen, Verlauf, in Threads schreiben) und holt sie per `thread.members.add` hinein; schreibt im Thread „📨 <Name> hat <Name> in dieses Tryout eingeladen.“ (ohne Erwähnung) und loggt es. Klappt das Hinzufügen nicht, nimmt der Bot die eben gesetzten Rechte zurück; lassen sich nur die Rechte nicht setzen, kommt die Person trotzdem in den Thread und die Antwort nennt es. **Ende:** Die Rechte Eingeladener liegen im Kanal wie die des Tryout-Users; beim Beenden gehen sie mit dem Thread, entfernt werden sie vom Aufräumlauf (`SweepGuild`), der Mitglieder laufender Tryout-Threads stehen lässt und alle anderen Member-Einträge ohne Tryout entfernt.
- **Ergebnis beim Beenden (J-0055, Migration 066):** Der Knopf „Tryout beenden“ (Thread, Liste, „Sofort beenden“) und `/tryout end` ohne `result` öffnen ein Fenster mit Auswahl **Übernommen / Abgelehnt / Abgebrochen** (Pflicht) und einem Grund (optional, höchstens 500 Zeichen). `/tryout end tryout result [reason]` beendet direkt. Gespeichert in `team_tryouts.result` (`accepted`, `rejected`, `cancelled`), `reason` und `ended_by`; alte Zeilen bleiben `NULL` und heißen im Verlauf „Beendet“ (die Migration nutzt überall `IF NOT EXISTS`). `TryoutService.End(guild, id, outcome)` nimmt nie ein unbekanntes Ergebnis oder einen längeren Grund an; das Dashboard beendet weiter ohne Ergebnis. Wird der Kanal gelöscht, endet das Tryout als „Abgebrochen“. **Abschluss je Ergebnis (J-0059, C2):** `TryoutClosingMessage` nimmt den Text aus `closing.results[<Ergebnis>]` (Standard: „### ✅ Übernommen“ / „❌ Abgelehnt“ / „⚪ Abgebrochen“ mit je einem Satz, Trenner, `-# {server} · seit {since}`) und dessen Farbe (grün #23a55a, rot #f23f43, grau #80848e; fehlt die Farbe im Dokument, die des Ergebnisses). Fehlt der Text für das Ergebnis oder hat das Tryout keins, gilt `closing.doc` (der bisherige graue „🏁 Tryout beendet“). Kein Bild, kein Ping, kein Knopf; im Dashboard (Reiter „Nachrichten“ › Abschluss) hat jedes Ergebnis einen eigenen Reiter samt „Eigenen Text anlegen/entfernen“ (entfernen schickt `null`). Im Abschluss gibt es die Platzhalter `{result}` und `{reason}`; der Grund erscheint im Thread nur, wenn im Studio „Grund im Thread zeigen“ (`closing.showReason`, Vorgabe aus) an ist.
- **In Kader übernehmen (J-0055):** Nach „Übernommen“ bekommt nur die beendende Person, und nur wenn sie Captain, Co-Captain oder Manager des Teams oder im Server-Team ist, eine Nachricht nur für sie mit Rollenauswahl (Trial, Spieler, Ersatz, Coach; Vorgabe Trial) und dem Knopf „In Kader übernehmen“ (`tryout:take:<sel|do|later>:<Tryout>:<Rolle>`). Der Server prüft beim Klick alles neu: Modul, Ergebnis „Übernommen“, Recht, Frist von einer Stunde (`TRYOUT_TAKEOVER_MS`), Person noch auf dem Server, noch nicht im Kader, Kaderlimit. Erst ist das Tryout beendet, dann ruft `TryoutService.Takeover` `TeamService.SaveTeam` mit dem Kader plus der Person auf (die Rechte des Teams prüft `SaveTeam` selbst). Ein zweiter Klick während des Speicherns wird abgewiesen.
- **`/tryout history [user] [team]` (J-0055):** beendete Tryouts mit Ergebnis, wer beendet hat, Zeitraum und Seiten zu 10 Einträgen (`tryout:h:<Aufrufer>:<Seite>:<Team>:<Person>`). Sehen darf es der ganze Kader der Teams, in denen man steht, das Server-Team alle Teams; die Rechte werden bei jedem Blättern neu geprüft. Den **Grund** sehen nur Captain, Co-Captain, Manager des Teams und das Server-Team (`MaySeeReason`), alle anderen lesen „—“. Beim Anlegen eines Tryouts warnt eine Antwort nur für den Aufrufer, wenn die Person bei diesem Team schon ein Tryout hatte; das Anlegen klappt trotzdem. Einen Schnellknopf für den Verlauf gibt es nicht.
- **Log und Aufräumen (J-0055):** `LogService.Tryout` schreibt Karten für gestartet, beendet (mit Ergebnis, Grund, wer, Dauer) und eingeladen unter dem Ereignis `tryouts` (Kategorie Server; Einstellungen von früher ohne den Schlüssel nutzen den Kanal der Kategorie). `SyncRights` entfernt Rollen-Einträge im Tryout-Kanal, die der Bot selbst gesetzt hat und die nicht mehr zu `staffRoles` oder dem Team gehören (erkannt an den Rechten des Bots, Hand-Einträge bleiben). Das Fenster „Tryout anlegen“ zeigt bei mehr als 25 Teams höchstens 25 (Team des Kanals, dann die eigenen) und verweist auf `/tryout add`.
- **Platzhalter** (`TRYOUT_PLACEHOLDERS`, ersetzt von `FillTryout()` in `constants/Tryout.ts`, Muster `FillMove`): `{user}` (Erwähnung), `{team}` (maskiert, fett), `{staff}` (wer eingetragen hat, Erwähnung), `{members}` (Team-Rolle und gepingte Führung, „+N weitere“), `{server}`, `{since}` (Datum des Starts, Discord-Zeit), `{thread}` (Kanal-Link), `{active_count}` (wie viele Tryouts des Teams laufen). In der Info im Kanal gelten `{team}`, `{server}`, `{active_count}`; was ein Text nicht kennt, bleibt leer. Unbekanntes wie `{foo}` bleibt stehen, Werte werden nie ein zweites Mal ausgewertet.
- **Speicherung:** Tabelle `team_tryouts` (Migration 064: `guild_id`, `team_id` mit Cascade, `user_id`, `channel_id`, `thread_id`, `staff_id`, `created_at`, `ended_at` NULL solange es läuft). Beendete Zeilen bleiben als Verlauf. Custom-ID `tryout:<end|sel|edit|preview|reset|modal|refresh|later|pings|pperson|pteam|prole|pback|names|nedit|nmodal|nreset|chupdate>:<id>[:<channel|thread|closing>]`.
- **Dashboard-API** (`POST …/api/guild/:id/teams`, `src/routes/DashboardApiTeams.ts`): `settings` mit `settings.tryout` (geprüft von `CheckTryout`: `pings.person` boolean, `pings.team` ∈ none|role|captainCore|captain, `pings.extraRole` Rollen-ID oder null; `names.channel|channelSolo|thread` Text mit höchstens 100 Zeichen (UTF-16 wie die Kürzung und das Eingabefeld, ein Emoji zählt 2; zu lang gibt eine Meldung statt stiller Kürzung) und nur bekannten Platzhaltern (`{team}`, `{server}`, im Thread auch `{user}`); `imageTitle`/`imageSubtitle` mit ihren Grenzen, je Nachricht `doc` mit `blocks` (Liste, höchstens 25, bekannte Typen, Texte als Text, zusammen höchstens 4000 Zeichen) und `accent` `#rrggbb`, `showCount`/`showAvatar` boolean; Texte im alten Format (`text`, `steps`, `footer`, `title`) gelten mit den alten Grenzen weiter, solange noch jemand sie schickt). Beim Speichern prüft `CleanDoc` die Bilder der Bausteine (nur https, Platzhalter oder die Galerie dieses Servers). Speichern ändert die Kanal-Nachricht **nicht**; stellt es Tryouts frisch an, werden fehlende Kanäle nachgezogen. `tryouts.list` → `{ ok, tryouts: ITryoutEntry[] }`. `tryout.end` mit `id` → `{ ok, tryout, problems: string[] }`. **`tryout.channel.update`** (optional `id` = Team-ID: nur dieses Team, sonst alle; legt einen fehlenden Kanal an) → `{ ok, updated }` (Zahl der aktuellen Kanal-Nachrichten). **`tryout.thread.test`** → `{ ok }`: schickt dem Nutzer, der das Dashboard bedient, die Thread-Nachricht mit Beispielwerten per DM (ohne echte Pings; sind DMs gesperrt, kommt ein Fehler; höchstens alle 10 Sekunden je Person, sonst „Bitte kurz warten.“). `GET` liefert zusätzlich `tryout: { limits, placeholders, namePlaceholders, missing }` (`limits` mit `imageTitle`, `imageSubtitle`, `blocks`, `docText`, `pings`). Typen und Vorgaben: `interfaces/services/teams/ITryout.ts`, `constants/Tryout.ts`.
- **Dashboard** (`pages/GuildTryout.ts`, Reiter „Tryouts“ im Modul RL Team-Übersicht): drei Reiter. **Übersicht** (Einstellungen: an/aus, wer darf, Archivierung, beim Beenden; darunter die Karte **„Namen“**: je Vorlage ein Textfeld mit „Standard“, die Platzhalter-Liste und eine Live-Vorschau mit Beispielwerten aus derselben `TryoutName()` wie im Bot, Speichern zeigt Hinweise zum Umbenennen), **Nachrichten** (je Nachricht das echte Nachrichten-Studio `bodyEditor()` wie bei den Matchups: Bausteine, Aufbau, Stil, Vorschau mit Beispielwerten, Rückgängig, Platzhalter-Menü mit den `TRYOUT_PLACEHOLDERS` der jeweiligen Nachricht; Kanal-Nachricht, Thread-Nachricht und Abschluss umschaltbar; ein gemeinsames Speichern). Das gezeichnete Banner steht in der Vorschau fest ganz oben in der Karte (`lead`-Option des Studios), Bildtitel, Bild-Untertitel und Zähler/Avatar stellt die Karte „Banner-Bild“ über dem Studio ein; der Knopf „Tryout beenden“ steht in der Thread-Vorschau fest unten (`extras`), die Pings darüber (`above`); die Kanal-Vorschau zeigt unten ebenso die Knopfreihe („➕ Tryout anlegen“, „📋 Laufende Tryouts“). Pings im Thread, „Auf Standard zurücksetzen“, „Im Kanal aktualisieren“ und „Test per DM“ stehen darunter. **Aktive Tryouts** (Liste mit „Zum Thread“ und „Beenden“; zog aus der Übersicht hierher).

Dahinter: `services/TryoutService.ts` (Ablauf, Kanal, Info, Knöpfe), `services/teams/Tryout.ts` (Rechte, Pings), `builder/TryoutView.ts` (Nachrichten), `models/TeamTryouts.ts`, `commands/user/Tryout.ts`, `events/teams/TryoutInteractions.ts`.

---

## Team-Info (J-0063)

Ein Info-Kanal je Team mit einer Nachricht des Bots: ein gezeichnetes Bild (Kopf mit Logo, Chips und „heute da“, Kader nach Aufgaben mit Statuspunkt und Rang, Abmeldungen mit Frist - nie mit Grund -, nächste Matchups mit Datumskachel) und zwei Knopfzeilen. Entwurf: `docs/design/team-info-studio.html` (A2) und `team-info-und-kanaele.html` (Kanalstile B1/B2).

- **Einstellungen** stehen unter `settings.info` (`ITeamInfoSettings`, Vorgaben und Säubern in `constants/TeamInfo.ts`). Teil 2 (Dashboard-Reiter) liest und schreibt sie über die bestehende Aktion `settings`.
- **Ort:** Spalten `teams.info_channel_id` und `teams.info_message_id` (Migration 067). Hat der Bot den Kanal angelegt, steht er auch in `created.infoChannelId` und geht beim Löschen des Teams mit.
- **Knöpfe:** Abmelden/Zurückmelden tragen `absence:new` und `absence:return` (jeder im Kader; die Antwort ist nur für den Klickenden, die öffentliche Nachricht bleibt). Matchup anlegen/Matchups/Ergebnisse tragen `matchups:infonew|infolist|inforesults:<teamId>` und das Fenster `matchups:infonewform:<teamId>`. Sie sind nur für ENTRY_ROLES im Kader (Captain, Co-Captain, Manager, Coach) und „Server verwalten“; das Recht wird bei jedem Klick und beim Absenden des Fensters neu geprüft. Die Logik liegt in `MatchupService` (Create, ListView, ResultsView).
- **Abmelde-Panel:** Bei Teams mit Info-Kanal ersetzt die Info-Nachricht das Panel „Verfügbarkeit“ (`AbsenceService.Refresh` räumt es ab), wenn Team-Info an und „Panel ersetzen“ an ist. Teams ohne Info-Kanal behalten das Panel wie bisher.
- **Pflege:** `TeamInfoService` bearbeitet die Nachricht, sendet neu, wenn sie gelöscht wurde (nur bei Discords „gibt es nicht mehr“), und läuft je Team nacheinander. Aktualisiert wird bei Abmeldung, Matchup-Änderung, Kaderwechsel (alles über `AbsenceService.Refresh`/`MatchupChanged`) und einmal am Tag (Runnable `TeamAbsences`). Serien von Änderungen werden gebündelt: sofort beim ersten Mal, danach höchstens einmal je 60 Sekunden je Team.
- **Kanalnamen:** Vorlagen für Kategorie, Info-Kanal, Text-Kanal (je mit Variante für geteilte Kategorien) und Voice mit {team} {server} {tag} {dot}. B1 „Klar“ ist der Standard, B2 „E-Sport“ für geteilte Kategorien. Text-Namen sind kanalsicher (klein, „-“), Voice und Kategorie behalten Großschreibung und Leerzeichen. `SetupTeam` (Option `info`) legt den Info-Kanal an, nimmt einen vorhandenen statt eines zweiten und benennt Kanäle, die der Bot angelegt hat, nach den Vorlagen um.
- **API** (`POST …/api/guild/:id/teams`): `info.preview` (Bild als Data-URL mit ungespeichertem Entwurf), `info.publish` („Jetzt veröffentlichen“), `info.channel` (vorhandenen Textkanal verknüpfen); GET liefert `info` mit Vorgaben, Vorlagen und je Team dem Info-Kanal (Ist/Soll).
- **Dashboard (Teil 2):** Reiter „Team-Info“ bei „Anzeige“ (`layout/TeamInfoEditor.ts`, eingebunden in `GuildTeams.ts`) in der Studio-Hülle: Fächer Bereiche, Hintergrund (nur Galerie des Servers), Texte, Knöpfe, Vorlagen (Aussehen und Kanalnamen) und Kanal; in der Mitte das Bild über `info.preview`, rechts der Inspektor. Der Reiter ändert `settings.info` im Entwurf der Seite und speichert mit „Speichern“ wie die übrigen Reiter; „Jetzt veröffentlichen“ speichert erst (falls nötig) und ruft `info.publish`. Im Block „Einrichten“ des Team-Editors gibt es den Info-Kanal als Option (`team.setup` mit `info`), solange Team-Info gespeichert an ist und das Team keinen Info-Kanal hat.
- **Chips im Kopf:** `FitChips` (`builder/TeamInfoCard.ts`) misst vor dem Zeichnen: was nicht mehr in die Breite neben „4/5“ passt, fällt samt allen danach weg, der erste Chip wird bei Bedarf gekürzt.
- **Stil je Kanalart (J-0065):** `channel.styles` = `{ category, text, info, voice }`, je `b1` (Klar), `b2` (E-Sport) oder `custom` (Eigene). Text und Info gelten samt ihrer „…Shared“-Vorlage. Der alte Einzelwert `channel.style` wird beim Lesen (`TeamInfoOf`) auf alle vier übernommen, ohne Migration. `channel.names` bleiben die gültigen Vorlagen je Art (aus dem Stil oder die eigenen). Im Reiter „Vorlagen“ hat jede Art ein Segment Klar/E-Sport/Eigene mit Feld(ern) darunter; ein Feld ist nur bei „Eigene“ editierbar. Der Platzhalter-Check beim Speichern gilt nur für Arten auf „Eigene“.
- **Kanäle angleichen (J-0065):** `TeamService.SyncInfoChannels(guild, teamIds?)` (Vorbild `TryoutService.UpdateChannels`): Ist Team-Info an, bekommt jedes Team ohne Info-Kanal einen (`SetupTeam` mit `info`, nimmt einen vorhandenen statt eines zweiten), und Kategorie, Text, Info und Voice, die der Bot angelegt hat, werden nur bei Abweichung nach den Vorlagen umbenannt. Eigene Kanäle bleiben, es entstehen keine neuen Text-/Voice-Kanäle. Je Server nacheinander, Pause nach jeder Änderung (`InfoSyncPause`), Fehler je Team (auch fehlendes „Kanäle verwalten“ oder fehlende Team-Rolle) stehen im Ergebnis `teams` (angelegt, umbenannt, unverändert, Fehler) und stoppen die anderen nicht. Danach wird die Info-Nachricht gezeichnet, wo sich etwas tat oder noch keine steht. **Automatisch** im Hintergrund: Speichern von Team-Info, wenn sie von aus auf an wechselt oder sich Stile/Namen ändern; `CreateTeam` bei aktiver Team-Info; `SaveTeam` bei geändertem Namen oder Kürzel (nur dieses Team). **Knopf** „Kanäle angleichen“ im Fach „Kanal“ (API `info.sync`, optional `id`), gesperrt solange Team-Info aus ist; das Ergebnis je Team steht darunter.
- Prüfen: `npm run check:teaminfo` (Bot-Seite, Chips) und `npm run check:dashboard` (Reiter im Bündel, Vorlagen, verlustfreies Speichern).

## Dashboard

Drei Punkte in der Leiste:

| Punkt | |
|---|---|
| **RL Team-Übersicht** (`/guild/<id>/teams`) | Kategorien, Teams mit Kader und die Rechnung |
| **Anzeige** (`/guild/<id>/team-board`) | Kanal & Darstellung (samt Senden und Einsammeln), Nachrichten (Kopf, Bilder, Kategorien, Menü und Knopf, Karten-Editor), beim Hub dazu Zeile im Hub |
| **Team Move** (`/guild/<id>/team-move`) | Reiter „Ablauf“ (an/aus, Warte-Voice, Zustellung, Modus, Verfallszeit, Vorschau) und „Nachrichten“ (Bild an/aus, Text und Fußzeile je Karte mit Platzhalter-Liste, „Auf Standard zurücksetzen“ und Live-Vorschau für Chat und DM). Beide Reiter bearbeiten einen Entwurf, ein Speichern gilt für beide |

| Route | |
|---|---|
| `GET <base>/api/guild/:id/teams` | Teams samt gerechneter MMR, Kategorien, Einstellungen, Grenzen, Rollen und Kanäle |
| `POST <base>/api/guild/:id/teams` | `settings`, `card.preview` (die gezeichnete Karte mit dem Entwurf, auch mit `team` und `categories`), `hub.preview` (der Hub, gepackt wie beim Senden, auch mit `categories`), `categories.save` (Kategorien und Zuordnung gebündelt, danach ein Versand), `group.create`, `group.save`, `group.delete`, `team.create`, `team.save`, `team.delete` (mit `cleanup: { role, channels }`), `team.setup`, `roles.sync`, `publish`, `recall`, `sync`, `members`, `epic` — nur JSON |

**Team Move** hat seinen eigenen Punkt (Teil `team-move`, `renderTeamMove()` in `GuildTeams.ts`; der Stand wird mit den anderen Teams-Seiten über `rlnexus:teams-changed` abgeglichen): an oder aus, Warte-Voice, Zustellung (Warte-Voice-Chat oder DM), „Automatisch“ (verschiebt auch in private Team-Voices) oder „Mit Annahme“ und wann eine Anfrage verfällt (1, 2, 5 oder 10 Minuten). Fehlt dem Bot im Warte-Voice oder in einem Team-Voice eines der Rechte von oben, nennt die Karte das.

Gerechnet wird **nur im Bot**: die Seite zeigt die Werte, die aus der Route kommen. Ein mitgeschickter Prime-Stand wird verworfen — sonst könnte der Browser MMR-Zahlen erfinden.

---

## Dahinter

| | |
|---|---|
| Tabellen | `team_groups` (`022_teams.sql`) und `teams` — die gibt es seit `001_init.sql`, die Spalten des Moduls kommen in `023_team_columns.sql`, `024_team_channels.sql`, `030_team_links.sql` (Liga-Links) und `034_team_created.sql` (was der Bot angelegt hat) dazu |
| Rollen je Aufgabe | In den Einstellungen des Moduls (`module_settings`, Schlüssel `roles`) |
| Kader | Als JSON in `teams.players` — dort hängen Peaks und der Prime-Stand daran |
| Karten | `builder/TeamView.ts`, Kopf über `CustomMessageView()`. Die gezeichnete Karte in `builder/TeamCard.ts`, ihre Bilder löst `TeamService.CardImages()` auf |
| Team-Hub | `HubMessages()` in `builder/TeamView.ts`, die Kette im Kanal in `TeamService.SendChain()`, gemerkt in `messageId` und `moreIds` |
| Region | Spalte `teams.region` (`035_team_region.sql`) |
| Karten-Editor | `src/dashboard/client/layout/TeamCardEditor.ts` — Formular und Vorschau der gezeichneten Karte, eingebunden in `GuildTeams.ts` |
| Frühere Teams-Liste | `constants/TeamList.ts` — nur noch Typ und Vorgabe der gespeicherten `list` |
| Menü | `events/teams/TeamMenu.ts` → `TeamService.Handle()` |
| Custom-ID | `teams:menu`, ab 26 Teams und im Hub `teams:menu:<n>` — welches Team gemeint ist, steht im gewählten Wert |
| Rechner | `utils/formula.ts` |
| Selbst auffrischen | `runnables/TeamRefresh.ts` (alle 5 Minuten) → `TeamService.RefreshTick()` und `AutoRefresh()`; Abstand aus der Grenze `teams.refreshMinutes` (`constants/ModuleSettings.ts`), gesperrter Zugang über `PrimeAccessWatch.Locked()` |
| Epic-Name geändert | `services/EpicNameService.ts` (Ablauf), `services/teams/EpicName.ts` (erkennen, umbenennen, Platzhalter), `builder/EpicNameView.ts` (DMs und Fenster), Aufruf in `TeamService.Sync()`. Fälle in `epic_name_cases` (`042_epic_name_cases.sql`), ein Fall je Person und altem Namen. Zeitgeber `runnables/EpicNameCases.ts` |
| Custom-ID Epic-Name | `epic:ask:<fall>`, `epic:again:<fall>`, Fenster `epic:modal:<fall>` → `events/teams/EpicNameButtons.ts` |

---

## Prüfen

```bash
npm run check:teams   # Formel-Rechner, Team-MMR, Kader saeubern, die Karten, Rollen im Kader, Raenge, Rang-Icons, Aufgaben-Abzeichen, Platzhalter je Spieler, gezeichnete Karte, Menues ab 26 Teams, Team-Hub samt Kette, selbst auffrischen; mit Datenbank: teams.created
npm run check:tryout # Tryouts: Namensvorlagen (Standard = heutige Namen, Emoji/Zierschrift, Kürzen ohne halbes Emoji, nie leer, Umbenennen nur bei Änderung, mit Fehlern und Rate-Limit), Platzhalter, Einstellungen und Prüfung, Studio-Format (Bausteine, Übernahme alter Texte, Grenzen, Komponentenbudget), Rechte im Kanal, Kanal anlegen und nachziehen (auch bei geteilter Kategorie), Kanal-Nachricht mit Banner, Pings, privater Thread samt Mitgliedern, Doppel-Tryout, Beenden (alle drei Arten), Knöpfe, Panel und Dashboard-Aktionen mit nachgebautem Server
npm run check:teammove # Team Move: Einstellungen (auch alte ohne delivery), Zielwahl, wer annehmen darf, Menues ab 26 Teams, der Ablauf mit nachgebautem Server, DM samt Rueckfall, Pings (Grenze 25), Loeschen nach der Auswahl, Platzhalter (Chat gegen DM), eigene Texte, Bild und Rueckfall ohne Bild
npm run icons:teams   # die Abzeichen der Aufgaben neu malen: SVG in teamicons/ -> PNG fuer Galerie und Emojis
npm run check:absences # Abmeldungen: Tage lesen, Regeln, Zusammenlegen, Zurueckmelden, Stand je Team, Einstellungen, Bild; mit Datenbank: anlegen, aendern, loeschen, aufraeumen
npm run check:epicname # Epic-Name geaendert: erkennen, selbst holen, Fall und DM, Fenster, umbenennen in allen Kadern und /rank link, Platzhalter, Captain, getippte DM
```

Ob Prime antwortet, sieht nur ein echter Server.

## Tryouts als eigenes Modul (J-0055)

- „Tryouts“ ist ein eigenes Modul (`tryouts`) und wirkt nur zusammen mit „teams“. Einschalten ohne „teams“ weisen die Schalter-Route, `/module` und `/einstellungen` ab; wird „teams“ ausgeschaltet, ist Tryout effektiv aus (`TryoutsOn`). Migration 065 hängt `tryouts` bei allen Servern an, die `teams` haben.
- Im Tryout-Hauptkanal dürfen Kader und Server-Team senden (für Slash-Befehle), normale Nachrichten löscht der Bot (8-s-Hinweis, höchstens einer je Person und 30 s). Threads, Bot-Nachrichten und Slash-Antworten bleiben; der Pin-Hinweis wird ohne Hinweis gelöscht. Der Bot braucht im Kanal „Nachrichten verwalten“ und „Nachrichten anpinnen“; bestehende Kanäle zieht `EnsureGuild`/`UpdateChannels` nach.
- Die angepinnte Info hat nach dem Studio-Teil nur noch die Knopfreihe (Schnellknöpfe `tryout:new`, `tryout:list`; die alten `tryout:absent` und `tryout:matchups` antworten nur noch mit einem Hinweis); Befehlsblock, Regel und Tabelle „Wer darf was“ (früher `TRYOUT_COMMAND_RIGHTS`) sind mit J-0059 entfallen.

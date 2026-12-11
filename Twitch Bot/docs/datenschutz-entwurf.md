# Datenschutztext für Ballcam, Entwurf

Stand 02.12.2026, zum Einbauen in die Datenschutzerklärung von nexus-emb.de (`Webseite/src/pages/LegalPage.tsx`). Noch nicht veröffentlicht. Die Sachverhalte sind am Code geprüft, die rechtliche Einordnung nicht. Vor dem Ausrollen liest du ihn, im Zweifel jemand mit Fachkenntnis.

## Neuer Abschnitt „Ballcam, der Twitch Bot“

Ballcam ist unser Dienst für Streamer, die Rocket League spielen. Er zeigt Ränge im Stream, antwortet im Chat und läuft auf unserem Server.

**Wenn du Ballcam als Streamer benutzt**, speichern wir:

- **Twitch:** ID, Name, Anmeldename und Profilbild deines Kanals. Ballcam bekommt keine Rechte an deinem Kanal. Das Token der Anmeldung widerrufen wir sofort wieder.
- **Discord, solange die Beta läuft:** ID, Name und einen verschlüsselten Schlüssel, mit dem wir alle sechs Stunden prüfen, ob du auf unserem Support-Server noch eine der Rollen hast, dazu den Namen dieser Rolle. Andere Server, Freunde oder Nachrichten sehen wir nicht.
- **Epic Games, wenn du dein Konto verbindest:** Kennung und Name. Damit fragen wir deine Ränge in 1v1, 2v2 und 3v3 ab.
- **Spielwerte:** Ränge, höchste MMR, und je Stream Beginn, Ende und die daraus abgelesenen Spiele. Streams und Spiele löschen wir nach 180 Tagen.
- **Was du einstellst:** Overlays, eigene Karten und die Bilder dafür, Befehle, Timer, Platzhalter, Zitate. Bilder sind über eine Adresse erreichbar, die sich nicht erraten lässt, damit OBS sie ohne Anmeldung laden kann.
- **Freigaben und Sperren:** Geben wir dich von Hand frei oder sperren dich, steht bei uns deine Discord-ID, gegebenenfalls deine Twitch-ID, dein Name, eine kurze Notiz, und wer das wann eingetragen hat. Eine Sperre bleibt auch, wenn das Konto gelöscht ist, sonst ließe sie sich durch Löschen umgehen.

Dein Konto löschst du in den Einstellungen. Hast du gerade keinen Zugang, geht es auf der Anmeldeseite. Dann ist alles oben Genannte weg, außer einem Eintrag, mit dem wir dich von Hand freigegeben oder gesperrt haben. Verlierst du den Zugang, löschen wir deine Daten nach 90 Tagen. Sperren wir dich, bleiben sie, bis du oder wir sie löschen.

Ballcam setzt ein Cookie für die Anmeldung, es gilt zwölf Stunden.

**Wenn du im Chat eines Streamers schreibst, der Ballcam benutzt**, liest der Bot die Nachrichten dort, um Befehle zu erkennen. Wir speichern keine Nachrichten. Dein Name steht höchstens im Arbeitsspeicher (die letzten 200 Einträge je Kanal), nach einem Neustart ist er weg. Gezählt wird, wie oft ein Befehl benutzt wurde, nicht von wem.

**Zuschauzeit:** Nur wenn ein Streamer die Befehle `!watchtime` oder `!top` einschaltet, zählen wir während des Streams alle fünf Minuten, wer mit dem Chat verbunden ist. Dafür speichern wir je Kanal deine Twitch-ID, deinen Namen, die Minuten und wann du zuerst und zuletzt da warst. Im Chat dieses Kanals lässt sich deine Zeit mit `!watchtime` abfragen, `!top` nennt die fünf mit der meisten Zeit. Warst du 180 Tage nicht da, löschen wir die Zeile. Mit `!vergissmich` im Chat löschst du sie sofort und wirst in diesem Kanal nicht mehr gezählt. Dafür bleibt deine Twitch-ID mit dem Vermerk stehen, dass du nicht gezählt werden willst.

Rechtsgrundlage: Für dein Konto als Streamer Art. 6 Abs. 1 lit. b DSGVO. Für den Chat, die Zuschauzeit und Sperren Art. 6 Abs. 1 lit. f DSGVO. Unser Interesse und das des Streamers ist es, die eingeschalteten Funktionen bereitzustellen und Missbrauch zu verhindern. Du kannst widersprechen, bei der Zuschauzeit am einfachsten mit `!vergissmich`.

## Zu ergänzen in „Andere Dienste“

- **Twitch:** Anmeldung, ob dein Kanal live ist, Nachrichten im Chat, Name und Alter von Konten, Follower, wer mit dem Chat verbunden ist, Shoutouts und Clips, jeweils nur für Kanäle, die Ballcam benutzen.
- **Epic Games:** die Anmeldung, mit der du dein Konto mit Ballcam verbindest.
- **Rocket League API:** Ränge zu dem Epic-Konto, das mit Ballcam verbunden ist.

## Offen, bitte entscheiden

1. Reicht für die Zuschauzeit ein berechtigtes Interesse, oder soll vor dem Zählen ein Hinweis in den Chat?
2. Soll die Auskunft und Löschung im Admin Dashboard (Nutzerdaten) auch die Daten von Ballcam erfassen? Heute tut sie das nicht, löschen geht unter Ballcam → Closed Beta.
3. Wird Ballcam unter `twitch.nexus-emb.de` laufen? Dann gehört die Adresse in den Abschnitt über die Reichweite der Erklärung.

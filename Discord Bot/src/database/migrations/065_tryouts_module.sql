-- J-0055: Tryouts sind ein eigenes Modul („tryouts“) und hängen nicht mehr am Teil „team-tryout“
-- des Moduls „teams“. Wer die RL Team-Übersicht an hatte, bekommt „tryouts“ dazu, damit sich
-- auf bestehenden Servern nichts ändert. Was schon in der Liste steht, bleibt wie es ist
-- (angehängt wird nur, nichts umsortiert oder ersetzt).
--
-- Die Datei darf doppelt laufen: Wo „tryouts“ schon steht oder „teams“ fehlt, passiert nichts.
-- Siehe docs/Teams.md.

UPDATE guild_settings
    SET modules = JSON_ARRAY_APPEND(modules, '$', 'tryouts')
    WHERE JSON_VALID(modules)
      AND JSON_CONTAINS(modules, '"teams"')
      AND NOT JSON_CONTAINS(modules, '"tryouts"');

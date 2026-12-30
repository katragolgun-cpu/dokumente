# Schrank (früher Dokumente-App)

Name und Logo seit v63 (Schrank mit drei Schubladen, Vorlage `logo.svg`, daraus die PNG-Icons). Repository, Adresse und Drive-Ordner heißen weiter `dokumente` bzw. `Dokumente`: nicht umbenennen, sonst brechen Anmeldung, Installation und Ablage.

Installierbare Web-App (PWA) für Android. Eingehende Briefe mit dem Drive-Scanner erfassen, von Google Drive lesen lassen, regelbasiert auswerten und als PDF in Google Drive ablegen.

- Live: https://katragolgun-cpu.github.io/dokumente/ (GitHub Pages, Branch `main`)
- Nutzer: nur Olgun, Android-Handy, Chrome
- Konzept und Funktionsliste: Claude-Projekt „Dokumentenmanagement“, Datei `claude/konzept-dokumente-app.md`

## Rahmen (nicht verletzen)
- Budget 0 €. Kein eigener Server, kein Build-Schritt, kein npm.
- Keine Briefdaten an Dritte, keine externe KI. Auswertung läuft auf dem Handy. Texterkennung: Scans aus dem Drive-Eingang liest Google Drive selbst (`driveOcr`: Kopie als Google-Dokument mit `ocrLanguage=de`, Text exportieren, Kopie in den Papierkorb; seit v34). PDFs und Fotos vom Handy lädt `driveOcrFile` dafür kurz als Google-Dokument hoch; PDFs mit eigenem Text liest `pdfText` direkt. Seit v55 keine Texterkennung auf dem Handy mehr; liefert Google nichts, füllt Olgun die Felder selbst aus. Der Text (`d.text`) ist nirgends sichtbar, dient nur Auswertung und Suche.
- Externe Bibliotheken nur über `cdn.jsdelivr.net` (pdfjs-dist, pdf-lib); der Service Worker cacht sie.
- Löschen nur in den Drive-Papierkorb, nie endgültig.

## Dateien
- `index.html` – Gerüst (HTML), lädt `css/app.css` und die Skripte unten in fester Reihenfolge.
- `css/app.css` – Look „Schubladen“ (v65): warmer heller Grund, Farben aus dem Logo, Überschriften in Poppins, nur hell. Violett (`--primary`) = Bedienbares, Koralle (`--koralle`) = Eingang und Favorit, Rot (`--error`) nur für Löschen und Fehler. Listen ohne kleine Bilder (Entscheidung Olgun), Seiten als Bild nur bei den drei neuesten Briefen.
- `js/*.js` – die App als klassische Skripte (keine Module, gemeinsame globale Namen), Reihenfolge: `basis.js` (Speicher, Zustand, Suche, Liste, Gruppierung, Filter), `bausteine.js` (Sheets, Großansicht), `erfassen.js` (Formular, Ansicht, Löschen, Mehrfachauswahl, Teilen), `einstellungen.js`, `scanner.js` (Ränder bei Fotos, Text holen, PDF), `drive.js` (Google Drive, Kategorien, Eingang, Kalender, Abgleich), `import.js` (Teilen-Menü, Fortschrittszeile, Umsortieren), `start.js`. Beim Laden nur Funktionen aus früheren Dateien direkt aufrufen.
- `tests/test_app.py` – Browser-Tests mit nachgebildeter Drive-API (nur ausgedachte Daten).
- `parser.js` – `Letter.parseLetter(text, ctx)`: Absender, Betreff, Datum, Aktenzeichen, Betrag, Frist, Kategorie, Schlagwörter, Kurzinfo. Nur Regeln. Stellt auch `Letter.fold` bereit.
- `sw.js` – Service Worker für Offline-Betrieb.
- `manifest.webmanifest`, Icons.

## Daten
- Auf dem Gerät: IndexedDB mit den Stores `docs`, `files`, `meta`. Kleinkram in `localStorage` (`gtok`, `gscope`, `glog` usw.).
- In Google Drive: `Dokumente/<Kategorie>/<Jahr>/<Datum>_<Absender>_<Betreff>.pdf`, Angaben je Brief als versteckte App-Felder an der Datei (Wahrheit), Index-Datei nur noch Sicherung (OCR-Text, sofort bei neuem Text, sonst täglich), tägliche Sicherungen unter `_App-Daten/Sicherungen`. Abgleich über die Drive-Änderungsliste.
- Google-Anmeldung per OAuth-Token-Flow im Browser (`GOOGLE_CLIENT_ID` in `index.html`, Cloud-Projekt 592336920931). Voller Drive-Zugriff (`drive`, seit v14 für Eingang und Kategorie-Ordner). Der einmalige Import aus Drive und Gmail ist seit v28 entfernt. Bewusst kein Anmeldefenster (Google Identity Services): der stille Neu-Login im Hintergrund braucht die Weiterleitung. Umsortieren per Liste `dokumente-umsortieren.json` (siehe Konzept Punkt 14).

- Seit v61 meldet sich die App beim Öffnen und Zurückkehren selbst neu an (`autoLogin` in `drive.js`): nur mit Netz, nie bei offenem Fenster, Suche oder Auswahl, höchstens alle 10 Minuten; `gauto` in `localStorage` merkt sich Versuch bzw. Ablehnung.
- Tagline unter dem Namen (v68, Wunsch Olgun 30.12.2026): „Reinlegen. Vergessen. Wiederfinden.“ (`.claim`), nur auf der Startseite, rollt mit dem Namen weg.
- Seit v66 Hinweis „Neue Version da“ (`checkVersion` in `start.js`): liest beim Öffnen und Zurückkehren `VERSION` aus `sw.js` im Netz und vergleicht mit `APP_VERSION`; „Laden“ richtet den Service Worker ein und lädt neu.
- Lämpchen oben rechts auf der Startseite (`#lamp`, seit v62): Farbe und Text aus `driveStatus()`; grün = alles in Drive, gelb = läuft oder wartet, rot = Olgun muss etwas tun. Antippen zeigt den Text.
- Seit v50 kein Status, kein „Bald fällig“, kein Kalender mehr (Entscheidung Olgun). Felder `status`, `cal` bleiben unberührt an den Dateien; seit v58 auch keine Frist mehr: vorhandene Werte (`deadline`, `deadlineKind`) bleiben unsichtbar an den Dateien, neue werden nicht eingetragen (`parser.js` erkennt sie noch, wird ignoriert). Stand vor der neuen Ansicht: Commit d4c5b3f (v56).
- Seit v54 kein Betrag mehr in der App (Entscheidung Olgun; `parser.js` erkennt ihn noch, wird ignoriert). Notizen sind ein Verlauf `d.notes=[{d,t}]`, neueste oben, in Drive als JSON auf die App-Felder `n0`…`n8` verteilt (höchstens 30 Felder je App und Datei, 124 Bytes je Feld; `notesFit` prüft vor dem Speichern). Alte Angaben räumt `cleanDoc()` auf. Vorgänge werden nur im Formular geändert, die Ansicht zeigt sie nur.

## Regeln für Änderungen
- Bei jeder Änderung an App-Dateien `VERSION` in `sw.js` und `APP_VERSION` in `js/basis.js` gleich um eins erhöhen (z. B. `v12` -> `v13`). Sonst bekommt das Handy das Update nicht. Ebenso `?v=` an allen Skripten und am CSS in `index.html` (damit Seite und Skripte nach einem Update zusammenpassen). `APP_VERSION` steht unten in den Einstellungen; Tests prüfen, dass alles gleich ist.
- Stil im bestehenden Code beibehalten: kompaktes Vanilla-JS, Hilfsfunktionen `$`, `esc`, `fold`, `dfmt`, Zustand in `S`, Anzeige über `render()`.
- Benutzer-Texte auf Deutsch, kurz und klar.
- Bausteine: Eingang als runder Knopf `#btnAdd`, „In Drive scannen“ und „PDF vom Handy“ im Eingang (`INBOX_ADD`), Kopf seit v64 zweizeilig (Zahnrad, Name mittig, Lämpchen; darunter Suchfeld `#btnSearch` und Filter), Name in Poppins (`fonts/`, liegt im Repository), Suche `#srow` ersetzt den Kopf (`S.find`), Menü am Brief `openMenu()`, Sortieren `S.sort`, Favoriten nur noch über den Filter (`S.status`). Fortschrittsanzeige in `setStatus()` bei Texten mit „…“ oder „%“.
- Fenster: `sheet(titel,html,knöpfe,{sub,left,full})`. Zurück-Taste: `histOpen()`/`histSync()` in `bausteine.js`; schließt erst Angaben, dann Brief; Formulare nur über das X. Vor jeder Weiterleitung auf eine andere Seite `HIST.leave=true` setzen, sonst bricht `histSync()` sie ab.
- Startseite (v65): drei neueste Briefe, darunter je Jahr eine Schublade (`homeHtml`). Antippen: `openYear()`, eigene Seite mit Kopf `#yhead` in der Farbe der Schublade, Zustand `S.year`, Eintrag `{jahr}` im Verlauf. Langes Drücken wählt das ganze Jahr.
- Brief (`openView`): ganzer Bildschirm, `loadPages()` zeigt sofort die gemerkte erste Seite (`files`, Schlüssel `seite_<id>`) oder das Vorschaubild, dann das PDF; Leiste `#viewBar`; Angaben, Schlagwörter, Notizen in `#ang`.
- Absender-Schublade (v69): in den Angaben ist der Absender ab zwei Briefen antippbar (`.absb`), `openSender()` zeigt alle seine Briefe und Notizen nach Jahren. Zusammengelegt wird nur in der Anzeige über `senderGroups()`; Ämter der Stadt über `isStadt()`. `S.edit.zur` merkt sich, wohin „Zurück“ führt (Brief -> Schublade -> Brief).
- Bedienung in der Liste: Antippen öffnet, langes Drücken startet die Auswahl, Wischen nach rechts setzt/entfernt Favorit (`toggleFav`, App-Feld `fav`), Snackbar mit „Rückgängig“ (`toast(msg,{label,fn})`).
- Vor dem Commit Syntax prüfen:
  ```
  for f in parser.js js/*.js sw.js; do node --check $f || echo FEHLER $f; done
  ```
- Neue Skriptdatei: in `index.html` einbinden und in `FILES` in `sw.js` eintragen.
- Vor jedem Hochladen `python3 tests/test_app.py` laufen lassen (Tests laufen gleichzeitig, einzelner Test: Name anhängen); neue Funktionen bekommen dort einen Test.
- Zusätzlich Oberfläche prüfen: `python3 -m http.server`, dann mit Playwright (Chromium, Viewport 390×844, `has_touch`) Testdaten in `S.docs` setzen, `S.loaded=true`, `render()` aufrufen und Screenshot prüfen. Google-Zugriffe mit nachgestellten Antworten testen.
- Nach dem Hochladen sagen, was nur mit Testdaten geprüft ist und was Olgun auf dem Handy testen soll.

## Arbeitsweise mit Olgun
- Antworten auf Deutsch, kurze Sätze, keine Emojis, keine Floskeln.
- Erst Rückfragen stellen (als Auswahlfragen), dann umsetzen. Immer nur einen Schritt pro Antwort.
- Neue Funktionen erst im Konzept beschreiben und nach seinem OK in die Konzeptdatei schreiben und umsetzen.
- Keine Fakten erfinden. Kritisch sein, wenn eine Idee unklug ist.

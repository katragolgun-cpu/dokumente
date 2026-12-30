"""Browser-Tests der Dokumente-App mit nachgestellten Google-Antworten.

Aufruf (im Repo-Ordner):  python3 tests/test_app.py
Braucht: python3, playwright (Chromium). Startet selbst einen lokalen Server.
Keine echten Daten: alle IDs und Namen sind ausgedacht.
"""
import json, re, sys, time, threading, functools, http.server, socketserver, os
from urllib.parse import unquote
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8799
FAILS = []

def check(cond, msg):
    print(("  ok    " if cond else "  FEHLER ") + msg)
    if not cond: FAILS.append(msg)

def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(Quiet, directory=ROOT)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

class FakeDrive:
    """Sehr einfache Nachbildung der Drive-API: Ordner und Dateien im Speicher."""
    def __init__(self, files=None, extra=None):
        self.files = {f["id"]: json.loads(json.dumps(f, default=lambda o: o.decode("latin-1"))) if "content" not in f else dict(f) for f in (files or [])}
        self.calls = []; self.n = 0; self.extra = extra or (lambda route, m, u, uq: None); self.log = []
    def touch(self, fid): self.log.append(fid)  # Änderung für die Drive-Änderungsliste merken
    def new_id(self): self.n += 1; return "N%d" % self.n
    def __call__(self, route):
        req = route.request; u = req.url; m = req.method; uq = unquote(u)
        self.calls.append(m + " " + uq)
        if "cdn.jsdelivr" in u: return route.abort()
        r = self.extra(route, m, u, uq)
        if r is not None: return r
        if "/drive/v3/about" in u: return route.fulfill(json={"user": {"emailAddress": "test@example.com"}})
        if "/drive/v3/changes/startPageToken" in u: return route.fulfill(json={"startPageToken": str(len(self.log))})
        if "/drive/v3/changes?" in u:
            t = int(re.search(r"pageToken=(\d+)", u).group(1)); ids = list(dict.fromkeys(self.log[t:]))
            ch = [{"fileId": i, "file": {k: v for k, v in self.files[i].items() if k in ("id", "name", "parents", "trashed", "mimeType", "appProperties", "description", "webViewLink", "md5Checksum")}} if i in self.files else {"fileId": i, "removed": True} for i in ids]
            return route.fulfill(json={"changes": ch, "newStartPageToken": str(len(self.log))})
        if "upload/drive" in u:
            fid = re.search(r"/files/([^?]+)", u)
            fid = fid.group(1) if fid else self.new_id()
            self.touch(fid)
            md5 = "md5-" + str(len(self.calls)); f = self.files.setdefault(fid, {"id": fid, "name": "upload", "parents": []}); f["md5"] = md5
            try:
                nm = re.search(r'"name":"([^"]+)"', req.post_data_buffer.decode("utf-8", "ignore"))
                if nm: f["name"] = nm.group(1)
            except Exception: pass
            return route.fulfill(json={"id": fid, "webViewLink": "https://drive/" + fid, "md5Checksum": md5})
        if "/thumbs/" in u:  # Vorschaubild (in echt lh3.googleusercontent.com)
            png = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"+"1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")
            return route.fulfill(body=png, headers={"content-type": "image/png"})
        mid = re.search(r"/drive/v3/files/([^/?]+)", u)
        if m == "GET" and mid and "fields=thumbnailLink" in u:
            return route.fulfill(json={"thumbnailLink": "https://www.googleapis.com/thumbs/" + mid.group(1) + "=s220", "mimeType": "application/pdf", "size": "1000"})
        if m == "GET" and mid and "fields=md5Checksum" in u:
            return route.fulfill(json={"md5Checksum": self.files.get(mid.group(1), {}).get("md5", "x")})
        if m == "GET" and mid and "alt=media" in u:
            f = self.files.get(mid.group(1), {})
            if "content" in f: return route.fulfill(body=f["content"], headers={"content-type": f.get("mimeType", "application/octet-stream")})
            return route.fulfill(json={"docs": [], "deleted": {}})
        if m == "GET" and mid and "fields=parents" in u:
            return route.fulfill(json={"parents": self.files.get(mid.group(1), {}).get("parents", [])})
        if m == "GET" and "/drive/v3/files?" in u:
            q = re.search(r"q=([^&]*)", uq); q = q.group(1) if q else ""
            res = list(self.files.values())
            if "appProperties has" in q: res = [f for f in res if (f.get("appProperties") or {}).get("v") == "1"]
            ps = re.findall(r"'([^']+)' in parents", q)
            if ps: res = [f for f in res if any(x in f.get("parents", []) for x in ps)]
            n = re.search(r"name='([^']*)'", q)
            if n: res = [f for f in res if f.get("name") == n.group(1)]
            if "mimeType='application/vnd.google-apps.folder'" in q: res = [f for f in res if f.get("mimeType") == "folder"]
            if "mimeType='application/pdf'" in q: res = [f for f in res if f.get("mimeType") == "application/pdf"]
            if "trashed=false" in q: res = [f for f in res if not f.get("trashed")]
            return route.fulfill(json={"files": [{k: v for k, v in f.items() if k != "content"} for f in res]})
        if m == "POST" and "/drive/v3/files" in u:
            body = json.loads(req.post_data or "{}"); fid = self.new_id(); self.touch(fid)
            self.files[fid] = {"id": fid, "name": body.get("name"), "parents": body.get("parents", []), "mimeType": "folder" if "folder" in body.get("mimeType", "") else "x"}
            return route.fulfill(json={"id": fid})
        if m == "PATCH" and mid:
            f = self.files.setdefault(mid.group(1), {"id": mid.group(1), "parents": []}); self.touch(f["id"])
            body = json.loads(req.post_data or "{}")
            if body.get("name"): f["name"] = body["name"]
            if body.get("trashed"): f["trashed"] = True
            if "appProperties" in body: f["appProperties"] = body["appProperties"]
            if "description" in body: f["description"] = body["description"]
            a = re.search(r"addParents=([^&]+)", u); r_ = re.search(r"removeParents=([^&]+)", u)
            if a: f["parents"] = [p for p in f.get("parents", []) if not (r_ and p in r_.group(1).split(","))] + [a.group(1)]
            return route.fulfill(json={"id": f["id"], "webViewLink": "https://drive/" + f["id"]})
        return route.fulfill(json={"files": []})

FOLDERS = [
    {"id": "ROOT", "name": "Dokumente", "mimeType": "folder", "parents": []},
    {"id": "APP", "name": "_App-Daten", "mimeType": "folder", "parents": ["ROOT"]},
    {"id": "INB", "name": "0 Eingang", "mimeType": "folder", "parents": ["ROOT"]},
    {"id": "C_AUTO", "name": "Auto", "mimeType": "folder", "parents": ["ROOT"]},
    {"id": "C_AUTO24", "name": "2024", "mimeType": "folder", "parents": ["C_AUTO"]},
    {"id": "C_STEU", "name": "Steuern", "mimeType": "folder", "parents": ["ROOT"]},
]
SETTINGS = {"driveLinked": True, "driveFolderId": "ROOT", "driveAppId": "APP", "driveDataId": "DATA", "driveInboxId": "INB",
            "categories": [{"name": "Auto", "keywords": []}, {"name": "Steuern", "keywords": []}],
            "driveFolderMap": {"/Auto": "C_AUTO", "/Auto/2024": "C_AUTO24", "/Steuern": "C_STEU"}}

def doc(i, **k):
    d = {"id": "d%d" % i, "driveId": "D%d" % i, "category": "Auto", "sender": "Absender %d" % i, "subject": "Betreff %d" % i,
         "letterDate": "2024-03-0%d" % (i % 9 + 1), "status": "erledigt", "tags": [], "folder": "C_AUTO24",
         "updatedAt": "2026-01-01T00:00:00Z"}
    d["name"] = "%s_Absender_%d_Betreff_%d.pdf" % (d["letterDate"], i, i); d.update(k); return d

def run(p, drive, docs, settings=None, today_snapshot=True):
    b = p.chromium.launch(); c = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, service_workers="block")
    c.route(re.compile(r"https://(www|cdn)\.(googleapis|jsdelivr)\.(com|net)/.*"), drive)
    pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://127.0.0.1:%d/" % PORT)
    st = dict(SETTINGS, **(settings or {}))
    pg.evaluate("""async([docs,st,snap])=>{localStorage.setItem('gtok',JSON.stringify({token:'T',exp:Date.now()+3e6}));
      localStorage.setItem('gscope','https://www.googleapis.com/auth/drive');await idb();for(const d of docs)await dbPut('docs',d);
      await dbPut('meta',{key:'settings',...DEFAULT_SETTINGS,...st,...(snap?{lastSnapshot:today()}:{})})}""", [docs, st, today_snapshot])
    pg.reload(); pg.wait_for_timeout(2500)
    return b, pg, errs


def test_startseite(p):
    print("Start: neueste Briefe als Seiten, darunter Schubladen je Jahr; Sortieren, Suche, Zurück-Taste")
    y = __import__("datetime").date.today().year
    docs = [doc(i, letterDate="%d-01-%02d" % (y, i)) for i in range(1, 8)]
    docs[0]["fav"] = docs[1]["fav"] = True
    docs += [doc(10 + i, letterDate="%d-05-%02d" % (y - 2, i + 1), category="Steuern") for i in range(25)]
    dr = FakeDrive(FOLDERS + [{"id": d["driveId"], "name": d["name"], "parents": ["C_AUTO24" if d["category"] == "Auto" else "C_STEU"]} for d in docs])
    b, pg, errs = run(p, dr, docs); w = lambda: pg.wait_for_timeout(300)
    check(pg.locator(".pcard").count() == 3 and pg.locator(".card").count() == 0, "3 neueste als Seiten, keine Liste")
    check([x.replace("\n", " ") for x in pg.locator(".drawer").all_inner_texts()] == ["%d 7 Briefe" % y, "%d 25 Briefe" % (y - 2)], "je Jahr eine Schublade mit Anzahl")
    pg.click(".drawer >> nth=0"); pg.wait_for_timeout(500)
    check(pg.locator(".card").count() == 7 and pg.inner_text(".yh") == "Januar" and pg.is_hidden("#top") and pg.inner_text("#yhead h2") == str(y), "Schublade offen: alle Briefe des Jahres nach Monaten")
    pg.go_back(); w(); check(pg.locator(".drawer").count() == 2 and pg.is_visible("#top"), "Zurück-Taste schließt die Schublade")
    pg.evaluate("window.scrollTo(0,60)"); ys = pg.evaluate("scrollY"); pg.click(".drawer >> nth=1"); w(); pg.click("[data-yback]"); w()
    check(pg.locator(".drawer").count() == 2 and pg.evaluate("history.state") is None and pg.evaluate("scrollY") == ys, "Pfeil schließt auch, Verlauf und Stelle stimmen")
    bx = pg.locator(".drawer >> nth=0").bounding_box(); pg.mouse.move(bx["x"] + 40, bx["y"] + 20); pg.mouse.down(); pg.wait_for_timeout(650); pg.mouse.up(); w()
    check(pg.evaluate("S.sel?.size") == 7 and pg.evaluate("S.year") is None, "langes Drücken wählt die Schublade aus")
    pg.click(".drawer >> nth=1"); w(); check(pg.evaluate("S.sel?.size") == 32, "in der Auswahl: Antippen nimmt die Schublade dazu")
    pg.go_back(); w(); check(pg.evaluate("S.sel") is None, "Zurück beendet die Auswahl auf der Startseite")
    pg.click(".drawer >> nth=1"); w()
    check(pg.locator(".card .pg").count() == 0, "keine kleinen Bilder in der Liste")
    check(pg.locator(".yh").all_inner_texts() == ["Mai"], "Überschrift je Monat")
    check(pg.locator("#actChips").is_hidden() and pg.locator("#fBadge").is_hidden(), "Start zählt nicht als Filter")
    pg.click("[data-sort]"); w(); pg.click("[data-s=betreff]"); w()
    check(pg.locator(".card").count() == 25 and pg.inner_text(".card >> nth=0 >> .sbj span >> nth=0") == "Betreff 10", "in der Schublade nach Betreff sortiert")
    pg.evaluate("S.sort='datum';render()")
    pg.evaluate("window.scrollTo(0,300)"); w(); y0 = pg.evaluate("scrollY")
    pg.click(".card >> nth=5"); pg.wait_for_timeout(500)
    check(pg.locator("#viewBar").is_visible(), "Brief geöffnet")
    pg.click("[data-act=ang]"); w(); check(pg.is_visible("#ang"), "Angaben offen")
    pg.go_back(); w(); check(pg.is_hidden("#ang") and pg.is_visible("#viewBar"), "Zurück schließt erst die Angaben")
    pg.go_back(); w(); check(pg.locator("#scrim").count() == 0 and pg.evaluate("scrollY") == y0, "dann den Brief, Liste an alter Stelle")
    pg.click(".card >> nth=5 >> [data-more]"); w(); check(pg.locator(".mlist .mi").count() == 6, "Menü am Brief")
    pg.click(".mi[data-act=edit]"); w(); pg.fill("#f_subject", "Neu"); pg.go_back(); w()
    check(pg.input_value("#f_subject") == "Neu", "Zurück verwirft keine Eingaben")
    pg.click("[data-act=cancel]"); w(); check(pg.locator("#scrim").count() == 0, "Abbrechen führt zur Liste")
    pg.click(".card >> nth=5 >> [data-more]"); w(); pg.click(".mi[data-act=sel]"); w()
    check(pg.evaluate("S.sel?.size") == 1 and pg.is_hidden("#btnAdd"), "Auswahl aus dem Menü")
    pg.go_back(); w(); check(pg.evaluate("S.sel") is None, "Zurück beendet die Auswahl")
    check(pg.evaluate("S.year") == str(y - 2) and pg.evaluate("history.state?.jahr") == str(y - 2), "Schublade bleibt dabei offen")
    pg.go_back(); w(); pg.click("#btnSettings"); w(); pg.click("[data-act=close]"); w()
    check(pg.evaluate("history.state") is None, "Verlauf nach dem Schließen aufgeräumt")
    pg.evaluate("S.docs.find(d=>d.id==='d7').thumbId=null;openView('d7')"); w()
    check(pg.locator("#viewBar").count() == 1, "Brief ohne Vorschaubild lässt sich öffnen"); pg.evaluate("closeSheet()"); w()
    pg.click("#btnSearch"); pg.fill("#q", "Absender 1"); pg.wait_for_timeout(400)
    check(pg.locator(".yh").count() == 1 and pg.locator(".pcard").count() == 0 and pg.is_hidden("#top"), "Suche geht über alle Jahre")
    pg.click("#qBack"); w(); check(pg.locator(".pcard").count() == 3 and pg.is_hidden("#srow"), "Suche geschlossen")
    pg.click("#btnFilter"); w(); pg.click("[data-st=fav]"); pg.click("[data-fp=done]"); w()
    check(pg.locator(".card").count() == 2 and pg.locator(".pcard").count() == 0 and pg.inner_text("#actChips").startswith("Favoriten"), "Favoriten über den Filter")
    pg.click("#actChips [data-f=fav]"); w(); check(pg.locator(".pcard").count() == 3, "Filter entfernt")
    pg.evaluate("S.group='kategorie';render()")
    check(pg.locator(".grp").count() == 2 and pg.locator(".card").count() == 0, "Kategorie: zugeklappt")
    pg.click(".grp >> nth=0"); w(); check(pg.locator(".card").count() == 7, "Gruppe aufgeklappt")
    bx = pg.locator(".grp >> nth=0").bounding_box(); pg.mouse.move(bx["x"] + 40, bx["y"] + 20); pg.mouse.down(); pg.wait_for_timeout(650); pg.mouse.up(); w()
    check(pg.evaluate("S.sel?.size") == 7, "langes Drücken wählt die Gruppe"); pg.evaluate("endSel()"); w()
    pg.click("#actChips .chip[data-f=group]"); w(); check(pg.locator(".pcard").count() == 3, "Chip entfernen führt zur Startseite")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_offline(p):
    print("Offline-Betrieb und Versionsnummern")
    dr = FakeDrive(FOLDERS); b = p.chromium.launch(); c = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True)
    c.route(re.compile(r"https://(www|cdn)\.(googleapis|jsdelivr)\.(com|net)/.*"), dr)
    pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); U = "http://127.0.0.1:%d/" % PORT
    pg.goto(U); pg.wait_for_timeout(500)
    pg.evaluate("async docs=>{localStorage.setItem('ansicht','alt');for(const d of docs)await dbPut('docs',d)}", [doc(1), doc(2)])
    pg.reload(); pg.wait_for_timeout(2500)
    check(pg.locator(".pcard").count() == 2 and pg.url == U, "alter Umschalter stört nicht")
    ver = pg.evaluate("APP_VERSION"); html = open(os.path.join(ROOT, "index.html")).read()
    check(set(re.findall(r"\?v=(v\d+)", html)) == {ver} and len(re.findall(r"\?v=", html)) == 10, "Adressen in index.html passen zur Version")
    c.set_offline(True); pg.reload(); pg.wait_for_timeout(1500)
    check(pg.locator(".pcard").count() == 2, "startet offline")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_neu_anmelden(p):
    print("Abgelaufene Anmeldung: jeder Weg führt wirklich zu Google")
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, [doc(1)])
    logins = []
    def google(route): logins.append(route.request.url); time.sleep(0.5); route.fulfill(body="<p>Google</p>", headers={"content-type": "text/html"})
    pg.context.route(re.compile(r"https://accounts\.google\.com/.*"), google)
    for name, btn, act in (("Jetzt abgleichen", "#btnSettings", "[data-act=sync]"), ("Eingang", "#btnAdd", "[data-act=relog]")):
        logins.clear(); pg.evaluate("localStorage.removeItem('gtok');G.token=null;G.exp=0"); pg.click(btn); pg.wait_for_timeout(700)
        pg.click(act); pg.wait_for_timeout(2000)
        check(len(logins) == 1 and pg.url.startswith("https://accounts.google.com/"), name + ": Google-Anmeldung geöffnet (" + pg.url[:40] + ")")
        st = re.search(r"state=([^&]+)", logins[0]).group(1) if logins else ""
        dr.calls.clear(); pg.goto("http://127.0.0.1:%d/#access_token=T2&expires_in=3600&state=%s&scope=https://www.googleapis.com/auth/drive" % (PORT, st)); pg.wait_for_timeout(3000)
        check(pg.evaluate("G.err===null&&!!G.last&&!G.dirty"), name + ": danach abgeglichen")
    pg.click("#btnSettings"); pg.wait_for_timeout(500); pg.evaluate("G.last=null"); pg.click("[data-act=sync]"); pg.wait_for_timeout(2500)
    check("Alles in Drive gespeichert" in pg.inner_text("#driveStatus"), "mit gültiger Anmeldung: gleicht ab und zeigt den Stand")
    pg.click("[data-act=close]"); pg.wait_for_timeout(400); check(pg.evaluate("history.state") is None, "Verlauf danach aufgeräumt")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_automatisch_anmelden(p):
    print("Abgelaufene Anmeldung: App meldet sich beim Öffnen und Zurückkehren selbst neu an")
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, [doc(1), doc(2)]); U = "http://127.0.0.1:%d/" % PORT
    logins = []; netz = [True]
    def google(route):
        u = route.request.url
        if not netz[0]: return route.abort()
        if "generate_204" in u: return route.fulfill(status=204)
        logins.append(u); route.fulfill(body="<p>Google</p>", headers={"content-type": "text/html"})
    pg.context.route(re.compile(r"https://accounts\.google\.com/.*"), google)
    weg = "localStorage.removeItem('gtok');G.token=null;G.exp=0"
    zeig = "document.dispatchEvent(new Event('visibilitychange'))"
    st = lambda: re.search(r"state=([^&]+)", logins[-1]).group(1)
    zurueck = lambda: (pg.goto(U + "#access_token=T2&expires_in=3600&state=%s&scope=https://www.googleapis.com/auth/drive" % st()), pg.wait_for_timeout(2500))
    pg.reload(); pg.wait_for_timeout(1500); check(not logins, "gültige Anmeldung: kein Umweg über Google")
    pg.evaluate("localStorage.setItem('gmail','a@example.com');G.dirty=true;updateChip();" + weg); pg.reload(); pg.wait_for_timeout(1500)
    check(len(logins) == 1 and "prompt=none" in logins[0] and "login_hint=a%40example.com" in logins[0], "beim Öffnen: Anmeldung von selbst, mit bekanntem Konto")
    zurueck(); check(pg.evaluate("G.err===null&&!!G.last&&!G.dirty&&!localStorage.getItem('gauto')"), "danach von selbst abgeglichen")
    logins.clear(); pg.evaluate(weg); pg.evaluate("openView('d1')"); pg.wait_for_timeout(400); pg.evaluate(zeig); pg.wait_for_timeout(700)
    check(not logins and pg.locator("#viewBar").count() == 1, "offener Brief wird nicht unterbrochen")
    pg.evaluate("closeSheet()"); pg.wait_for_timeout(300); pg.evaluate("S.find=true"); pg.evaluate(zeig); pg.wait_for_timeout(500); check(not logins, "Suche wird nicht unterbrochen")
    pg.evaluate("S.find=false"); netz[0] = False; pg.evaluate(zeig); pg.wait_for_timeout(700)
    check(pg.url.startswith(U) and pg.locator(".pcard").count() == 2, "Google nicht erreichbar: App bleibt stehen"); netz[0] = True
    pg.evaluate(zeig); pg.wait_for_timeout(1000); check(len(logins) == 1, "beim Zurückkehren: Anmeldung von selbst")
    pg.goto(U); pg.wait_for_timeout(1500); check(len(logins) == 1 and pg.url.startswith(U), "kein zweiter Versuch direkt danach")
    pg.evaluate("localStorage.removeItem('gauto')"); pg.reload(); pg.wait_for_timeout(1500); check(len(logins) == 2, "späterer Versuch")
    pg.goto(U + "#error=interaction_required&state=" + st()); pg.wait_for_timeout(1500)
    check(len(logins) == 2 and pg.url.startswith(U) and "neue Anmeldung" in pg.inner_text("#toast"), "Google lehnt ab: Hinweis statt Weiterleitung")
    pg.reload(); pg.wait_for_timeout(1200); check(len(logins) == 2, "danach keine weiteren Versuche von selbst")
    pg.click("#btnSettings"); pg.wait_for_timeout(500); pg.click("[data-act=sync]"); pg.wait_for_timeout(1000); check(len(logins) == 3, "Knopf geht weiterhin")
    zurueck(); check(pg.evaluate("!!G.last&&!localStorage.getItem('gauto')"), "nach Anmeldung von Hand wieder automatisch")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_laempchen(p):
    print("Lämpchen auf der Startseite: Farben, Antippen, Knopf")
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, [doc(1), doc(2), doc(3)])
    farbe = lambda: pg.get_attribute("#lamp", "class").split()[1]
    tipp = lambda: (pg.click("#btnLamp"), pg.wait_for_timeout(200), pg.inner_text("#toast"))[2]
    bx = pg.locator("#btnLamp").bounding_box()
    check(pg.is_visible("#lamp") and bx["x"] + bx["width"] > 340 and pg.evaluate("document.documentElement.scrollWidth<=innerWidth"), "oben rechts auf der Startseite")
    check(farbe() == "gruen" and "Alles in Drive gespeichert" in tipp() and pg.locator("#toast .tact").count() == 0, "grün: alles gespeichert")
    if os.environ.get("BILD"): pg.screenshot(path=os.environ["BILD"])
    pg.evaluate("G.busy=true;updateChip()"); check(farbe() == "gelb" and "Gleicht gerade ab" in tipp(), "gelb: gleicht ab"); pg.evaluate("G.busy=false")
    pg.context.set_offline(True); pg.wait_for_timeout(200); check(farbe() == "gelb" and "Kein Netz" in tipp(), "gelb: kein Netz")
    pg.evaluate("G.dirty=true;G.err='fail'"); pg.context.set_offline(False); pg.wait_for_timeout(2500); check(farbe() == "gruen", "Netz wieder da: gleicht von selbst ab")
    pg.evaluate("G.err='fail';updateChip()"); check(farbe() == "rot" and "fehlgeschlagen" in tipp(), "rot: Fehler")
    pg.click("#toast .tact"); pg.wait_for_timeout(2500); check(farbe() == "gruen", "Knopf gleicht ab, wieder grün")
    pg.evaluate("G.token=null;G.exp=0;localStorage.setItem('gauto','aus');updateChip()"); check(farbe() == "rot" and "neue Anmeldung" in tipp(), "rot: Anmeldung nötig")
    pg.evaluate("S.settings.driveLinked=false;updateChip()"); check(farbe() == "rot" and "Verbinden" in tipp(), "rot: nicht verbunden")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_brief_seiten(p):
    print("Brief groß: Vorschau, volle Seite, gemerkte Seite, abgelaufene Anmeldung")
    import zlib, struct
    ck = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    png = b"\x89PNG\r\n\x1a\n" + ck(b"IHDR", struct.pack(">IIBBBBB", 20, 28, 8, 2, 0, 0, 0)) + ck(b"IDAT", zlib.compress((b"\0" + b"\xee" * 60) * 28)) + ck(b"IEND", b"")
    docs = [doc(1), doc(2)]
    dr = FakeDrive(FOLDERS + [{"id": "D1", "name": docs[0]["name"], "parents": ["C_AUTO24"], "mimeType": "image/png", "content": png}]); b, pg, errs = run(p, dr, docs)
    logins = []; pg.context.route(re.compile(r"https://accounts\.google\.com/.*"), lambda r: (logins.append(r.request.url), r.fulfill(body="x", headers={"content-type": "text/html"})))
    pg.evaluate("openView('d1')"); pg.wait_for_timeout(1200)
    check(pg.locator("#bPages img").count() == 1 and pg.locator(".bnote").count() == 0, "Seite geladen")
    check(pg.evaluate("dbGet('files','seite_d1').then(f=>!!f?.blob)"), "erste Seite gemerkt")
    pg.evaluate("closeSheet();G.exp=0"); pg.evaluate("openView('d1')"); pg.wait_for_timeout(500)
    check("Nur die erste Seite" in pg.inner_text(".bnote") and pg.locator("#bPages img").count() == 1, "abgelaufen: gemerkte Seite mit Hinweis")
    pg.evaluate("localStorage.removeItem('gtok')"); pg.click("[data-act=relogin]"); pg.wait_for_timeout(800)
    st = re.search(r"state=([^&]+)", logins[0]).group(1)
    pg.goto("http://127.0.0.1:%d/#access_token=T2&expires_in=3600&state=%s&scope=https://www.googleapis.com/auth/drive" % (PORT, st)); pg.wait_for_timeout(2500)
    check(pg.locator("#viewBar").count() == 1 and pg.locator("#scrim [data-act=go]").count() == 0, "nach der Anmeldung wieder im Brief, kein Teilen")
    pg.evaluate("window.confirm=()=>true"); pg.click("[data-act=ang]"); pg.click("#ang [data-act=del]"); pg.wait_for_timeout(600)
    check(pg.evaluate("dbGet('files','seite_d1').then(f=>!f)") and pg.locator("#scrim").count() == 0, "gelöscht, auch die gemerkte Seite")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_start_und_abgleich(p):
    print("Start und Abgleich")
    files = FOLDERS + [{"id": "DATA", "name": "dokumente-daten.json", "parents": ["APP"], "md5": "M0"}] + [{"id": "D%d" % i, "name": doc(i)["name"], "parents": ["C_AUTO24"]} for i in range(3)]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, [doc(i) for i in range(3)])
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    check(pg.evaluate("S.docs.length") == 3, "3 Briefe geladen")
    check(pg.evaluate("catNames()") == ["Auto", "Steuern"], "Kategorien aus Drive-Ordnern")
    n1 = len(dr.calls); dr.calls.clear()
    pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(not any("alt=media" in x or "upload" in x for x in dr.calls), "zweiter Abgleich ohne Index-Übertragung (%d Zugriffe)" % len(dr.calls))
    b.close()

def test_eingang_und_speichern(p):
    print("Eingang, neue Kategorie, Speichern, Verschieben")
    scan = {"id": "SCAN", "name": "Scan 1.pdf", "parents": ["INB"], "mimeType": "application/pdf", "content": b"%PDF-1.4\n%%EOF", "createdTime": "2026-11-19T10:00:00Z", "size": "1000"}
    dr = FakeDrive(FOLDERS + [scan]); b, pg, errs = run(p, dr, [])
    check(pg.evaluate("S.inbox.length") == 1, "1 Scan im Eingang")
    pg.click("#btnAdd"); pg.wait_for_timeout(500); pg.click("[data-act=take]"); pg.wait_for_timeout(1500)
    check(pg.locator("#f_sender").count() == 1, "Scan öffnet direkt das Formular (keine Kategorie-Frage vorher)")
    check(pg.locator("[data-act=zoom]").count() == 1, "Vorschaubild zum Vergrößern im Formular")
    check(pg.evaluate("$('#f_cat').value") == "", "Kategorie anfangs leer („Bitte wählen“)")
    pg.fill("#f_sender", "Familienkasse"); pg.fill("#f_subject", "Bescheid"); pg.fill("#f_date", "2026-11-10")
    pg.click("[data-act=save]"); pg.wait_for_timeout(300)
    check("Kategorie" in pg.inner_text("#edStatus") and pg.evaluate("S.docs.length") == 0, "Speichern ohne Kategorie abgelehnt")
    pg.select_option("#f_cat", "__new"); pg.wait_for_timeout(200)
    check(pg.evaluate("$('#f_sender').value") == "Familienkasse", "Eingaben bleiben beim Öffnen von „Neue Kategorie“")
    pg.fill("#ncName", "a/b"); pg.click("[data-act=catnew]"); pg.wait_for_timeout(200)
    check("Schrägstrich" in pg.inner_text("#edStatus"), "Schrägstrich wird abgelehnt")
    pg.fill("#ncName", "Kinder"); pg.click("[data-act=catnew]"); pg.wait_for_timeout(1500)
    check(pg.evaluate("$('#f_cat')?.value") == "Kinder", "neue Kategorie im Formular")
    check(pg.evaluate("$('#f_sender').value") == "Familienkasse", "Absender nach Anlegen noch da")
    pg.click("[data-act=save]"); pg.wait_for_timeout(3000)
    f = dr.files["SCAN"]; kinder = [x for x in dr.files.values() if x["name"] == "Kinder"][0]
    jahr = [x for x in dr.files.values() if x["name"] == "2026" and kinder["id"] in x.get("parents", [])]
    check(bool(jahr) and f["parents"] == [jahr[0]["id"]], "Scan liegt in Kinder/2026")
    check(f["name"] == "2026-11-10_Familienkasse_Bescheid.pdf", "Scan umbenannt: " + f["name"])
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_doppelt(p):
    print("Doppelter Brief beim Speichern")
    scan = {"id": "SCAN", "name": "Scan 2.pdf", "parents": ["INB"], "mimeType": "application/pdf", "content": b"%PDF-1.4\n%%EOF"}
    old = doc(1, sender="Finanzamt", subject="Bescheid", letterDate="2026-11-10", category="Steuern")
    dr = FakeDrive(FOLDERS + [scan]); b, pg, errs = run(p, dr, [old])
    pg.click("#btnAdd"); pg.wait_for_timeout(500); pg.click("[data-act=take]"); pg.wait_for_timeout(1500)
    pg.select_option("#f_cat", "Steuern")
    pg.fill("#f_sender", "Finanzamt"); pg.fill("#f_subject", "Bescheid"); pg.fill("#f_date", "2026-11-10")
    pg.click("[data-act=save]"); pg.wait_for_timeout(500)
    check(pg.locator("[data-act=dupdrop]").count() == 1, "Fenster „Doppelter Brief?“ erscheint")
    pg.click("[data-act=dupdrop]"); pg.wait_for_timeout(2500)
    check(dr.files["SCAN"].get("trashed") is True, "Scan im Papierkorb")
    check(pg.evaluate("S.docs.length") == 1, "kein zweiter Brief gespeichert")
    b.close()

def test_bekannte_datei_im_eingang(p):
    print("Bekannte Datei im Eingang")
    d = doc(1); dr = FakeDrive(FOLDERS + [{"id": "D1", "name": d["name"], "parents": ["INB"], "mimeType": "application/pdf"}])
    b, pg, errs = run(p, dr, [d])
    pg.click("#btnAdd"); pg.wait_for_timeout(800)
    check(pg.locator("[data-act=back]").count() == 1, "Hinweis mit „Zurück in die Ablage“")
    pg.click("[data-act=back]"); pg.wait_for_timeout(2500)
    check(dr.files["D1"]["parents"] == ["C_AUTO24"], "Datei zurück in Auto/2024")
    b.close()

def test_umsortieren(p):
    print("Umsortieren per Liste, Anlagen wandern mit")
    lst = {"categories": ["Neu"], "moves": [{"driveId": "D1", "category": "Neu"}, {"driveId": "D2", "category": "Steuern"}], "trash": ["D3", "LOSE"]}
    docs = [doc(1, attachments=[{"name": "a.pdf", "driveId": "A1"}]), doc(2), doc(3)]
    files = FOLDERS + [{"id": "LIST", "name": "dokumente-umsortieren.json", "parents": ["APP"], "content": json.dumps(lst).encode(), "mimeType": "application/json"},
                       {"id": "LOSE", "name": "kopie.pdf", "parents": ["C_AUTO24"]}, {"id": "A1", "name": "a.pdf", "parents": ["C_AUTO24"]}] + \
            [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"]} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    check(pg.locator("[data-act=run]").count() == 1, "Fenster „Umsortieren“ erscheint")
    pg.click("[data-act=run]"); pg.wait_for_timeout(4000)
    neu = [x for x in dr.files.values() if x["name"] == "Neu"]
    check(bool(neu), "Ordner „Neu“ angelegt")
    check(pg.evaluate("S.docs.find(d=>d.id==='d1').category") == "Neu", "Brief 1 in „Neu“")
    check(dr.files["A1"]["name"].endswith("_Anlage-1.pdf") and dr.files["A1"]["parents"] == dr.files["D1"]["parents"], "Anlage mitverschoben")
    check(dr.files["D3"].get("trashed") and dr.files["LOSE"].get("trashed"), "Doppelte im Papierkorb")
    check(dr.files["LIST"]["name"].startswith("dokumente-umsortieren-erledigt-"), "Liste als erledigt markiert")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_korrekturliste(p):
    print("Korrekturen und Vorgänge per Liste")
    lst = {"changes": [{"driveId": "D1", "set": {"tags": ["Rechnung", "Vodafone"], "sender": "Neuer Absender", "summary": "Neue Kurzinfo", "amount": None, "deadline": "", "category": "Steuern"}},
                       {"driveId": "D2", "set": {"tags": []}}, {"driveId": "FEHLT", "set": {"subject": "x"}}],
           "links": [{"name": "Unfall 2019", "driveIds": ["D2", "D3"]}]}
    docs = [doc(1, tags=["Alt"], amount=2.5, deadline="1997-06-30", deadlineKind="Kündigung"), doc(2), doc(3)]
    files = FOLDERS + [{"id": "C_STEU24", "name": "2024", "mimeType": "folder", "parents": ["C_STEU"]},
                       {"id": "LIST", "name": "dokumente-umsortieren.json", "parents": ["APP"], "content": json.dumps(lst).encode(), "mimeType": "application/json"}] + \
            [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"]} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    t = pg.locator("#scrim").inner_text() if pg.locator("#scrim").count() else ""
    check("1 Brief korrigieren" in t and "1 Vorgang verknüpfen" in t, "Fenster nennt Korrekturen und Vorgänge")
    pg.click("[data-act=run]"); pg.wait_for_timeout(4000)
    d1 = pg.evaluate("S.docs.find(d=>d.id==='d1')")
    check(d1["tags"] == ["Rechnung", "Vodafone"] and d1["sender"] == "Neuer Absender" and d1["summary"] == "Neue Kurzinfo", "Felder übernommen")
    check("amount" not in d1 and d1["deadline"] == "1997-06-30", "Betrag weg, Frist bleibt unberührt")
    check(dr.files["D1"]["parents"] == ["C_STEU24"] and "Neuer_Absender" in dr.files["D1"]["name"], "Datei verschoben und umbenannt")
    a = dr.files["D1"].get("appProperties", {})
    check(a.get("tags") == "Rechnung, Vodafone" and dr.files["D1"].get("description") == "Neue Kurzinfo", "Angaben in Drive geschrieben")
    vg = pg.evaluate("[2,3].map(i=>S.docs.find(d=>d.id==='d'+i)).map(d=>[d.vg,d.vgName])")
    check(vg[0][0] and vg[0] == vg[1] and vg[0][1] == "Unfall 2019", "Vorgang verknüpft")
    check(dr.files["LIST"]["name"].startswith("dokumente-umsortieren-erledigt-"), "Liste als erledigt markiert")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_auswertung_streng(p):
    print("Strengere Auswertung: Fußzeile, Betrag, Frist, Schlagwörter, Kurzinfo")
    text = ("Musterhaus Versand GmbH\nBeispielweg 1, 12345 Musterstadt\nHerrn\nMax Beispiel\nTeststr. 2\n12345 Musterstadt\n"
            "Musterstadt, 10.11.2026\nKundennummer: 4711-0815\nRechnung Nr. 2026-99\nSehr geehrter Herr Beispiel,\n"
            "wir danken Ihnen für Ihre Bestellung und stellen Ihnen folgende Leistungen in Rechnung.\n"
            "Zu zahlender Betrag: 89,90 €\nBitte überweisen Sie den Betrag bis zum 30.11.2026.\n"
            "Für jede Mahnung berechnen wir pauschale Mahnkosten von 2,50 €.\nAnsprechpartner: Frau Test, geb. am 15.12.2026\n"
            "Mit freundlichen Grüßen\nIhr Musterhaus Versand\n"
            "Sitz der Gesellschaft: Musterstadt, Amtsgericht Musterstadt HRB 12345, Steuer-Nr. 123/456/78901, USt-IdNr. DE123456789\n"
            "Bankverbindung: Musterbank, IBAN DE00 1234 5678 9012 3456 78, BIC MUSTDEXX\nGeschäftsführer: Erika Muster\n"
            "Rechnung Rechnung Zahlung Internet Internet Strom Strom Wasser Wasser Gas Gas Miete Miete 2026\n")
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, [doc(1)])
    r = pg.evaluate("t=>Letter.parseLetter(t,{today:'2026-11-12',categories:[{name:'Rechnung',keywords:[]}],senders:[],tags:['Frist','2026']})", text)
    check(r["sender"] == "Musterhaus Versand GmbH", "Absender aus dem Briefkopf, nicht „Amtsgericht“: " + str(r["sender"]))
    check((r["ref"] or {}).get("value") == "4711-0815", "Aktenzeichen ist die Kundennummer, nicht die Steuernummer des Absenders: " + str(r["ref"]))
    check(r["amount"] == 89.9, "Betrag 89,90, nicht die Mahnkosten: " + str(r["amount"]))
    check(r["deadline"] == "2026-11-30", "Frist 30.11., nicht das Geburtsdatum: " + str(r["deadline"]))
    t = r["tags"]
    check(len(t) <= 5 and "Frist" not in t and "2026" not in t and "Rechnung" not in t and "Mahnung" not in t, "höchstens 5 Schlagwörter, ohne Frist/Jahr/Kategorie: " + str(t))
    check(r["summary"].startswith("Wir danken Ihnen") and "Frist" not in r["summary"] and "€" not in r["summary"], "Kurzinfo ist ein sauberer Satz: " + r["summary"])
    check(not r["unsure"]["sender"] and not r["unsure"]["amount"], "Absender und Betrag sicher")
    r2 = pg.evaluate("t=>Letter.parseLetter(t,{today:'2026-11-12',categories:[],senders:[],tags:[]})", "Kurze Notiz ohne Absender\nSumme 12,00 €\n")
    check(r2["unsure"]["sender"] and r2["unsure"]["amount"], "unsichere Felder markiert")
    check(r2["summary"].startswith("Kurze Notiz ohne Absender") or r2["summary"] == "", "ohne guten Satz: Betreff – Absender: " + r2["summary"])
    pg.evaluate("t=>{openNew({});applyParsed(Letter.parseLetter(t,parseCtx()),true);drawEditor()}", "Kurze Notiz ohne Absender\nSumme 12,00 €\n"); pg.wait_for_timeout(400)
    check(pg.locator("text=Bitte prüfen").count() >= 1 and pg.locator("#f_amount").count() == 0, "Formular zeigt „Bitte prüfen“ beim Absender, kein Feld Betrag")
    # Betreff (v47)
    P = "t=>Letter.parseLetter(t,{today:'2026-11-12',categories:[],senders:[],tags:[]})"
    r3 = pg.evaluate(P, "Musterverwaltung GmbH\nwww.muster.de/rechnung Max Beispiel 12345 Musterstadt\nBetriebskostenabrechnung 2025\nSehr geehrter Herr Beispiel,\nanbei die Abrechnung.\n")
    check(r3["subject"] == "Betriebskostenabrechnung 2025" and not r3["unsure"]["subject"], "Betreff ohne abgeschnittenen Wortanfang, keine Webadresse: " + str(r3["subject"]))
    r4 = pg.evaluate(P, "Stadt Musterstadt\nAmt für Steuern\nGrundsteuerbescheid\nKassenzeichen 123 456\nDie Grundsteuer wird festgesetzt.\n")
    check(r4["subject"] == "Grundsteuerbescheid", "Titelzeile als Betreff: " + str(r4["subject"]))
    r5 = pg.evaluate(P, "Muster Telefon GmbH\nRechnungsnummer: 00012345\nIhre Rechnung für den Anschluss mit allen Leistungen im Überblick finden Sie unten im Detail, bitte prüfen\nZu zahlender Betrag 24,99\n")
    check(r5["subject"] == "Rechnung 00012345" and r5["unsure"]["subject"], "Ersatz aus Dokumentart und Nummer, als unsicher markiert: " + str(r5["subject"]))
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_angaben_in_drive(p):
    print("Angaben direkt an den Dateien in Drive")
    docs = [doc(1, tags=["Steuer", "Bescheid"], summary="Kurzinfo eins", deadline="2026-12-01", deadlineKind="Zahlung", status="todo", amount=12.5),
            doc(2, sender="Ä" * 90)]
    files = FOLDERS + [{"id": "SNAP", "name": "Sicherungen", "mimeType": "folder", "parents": ["APP"]}] + [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"]} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    pg.wait_for_timeout(1500)
    a = dr.files["D1"].get("appProperties", {})
    check(a.get("sender") == "Absender 1" and a.get("deadline") == "2026-12-01" and a.get("status") == "todo" and a.get("tags") == "Steuer, Bescheid" and a.get("dk") == "d1", "App-Felder an Datei 1")
    check(dr.files["D1"].get("description") == "Kurzinfo eins", "Kurzinfo als Beschreibung")
    s2 = dr.files["D2"].get("appProperties", {}).get("sender", "")
    check(0 < len(("sender" + s2).encode()) <= 124, "langer Absender auf 124 Bytes gekürzt")
    check(any((x.get("name") or "").startswith("Sicherung_vor-Drive-Angaben_") for x in dr.files.values()), "Sicherung vor dem ersten Schreiben")
    dr.calls.clear(); pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(not any(c.startswith("PATCH") and "/D1?fields=id" in c for c in dr.calls), "zweiter Abgleich schreibt nichts erneut")
    pg.evaluate("(async()=>{const d=S.docs.find(x=>x.id==='d1');d.status='erledigt';d.updatedAt=new Date().toISOString();await dbPut('docs',d);await syncNow()})()"); pg.wait_for_timeout(2500)
    check(dr.files["D1"]["appProperties"]["status"] == "erledigt", "Änderung landet in Drive")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_drive_ist_wahrheit(p):
    print("Verschieben und Löschen in Drive wird übernommen")
    docs = [doc(1), doc(2), doc(3)]
    files = FOLDERS + [{"id": "C_STEU24", "name": "2024", "mimeType": "folder", "parents": ["C_STEU"]}] + \
            [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"]} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    pg.wait_for_timeout(1500)
    check(all((dr.files["D%d" % i].get("appProperties") or {}).get("v") == "1" for i in (1, 2, 3)), "Vorbereitung: App-Felder geschrieben")
    # Olgun verschiebt in Drive D1 nach Steuern/2024, benennt D2 um und löscht D3
    dr.files["D1"]["parents"] = ["C_STEU24"]; dr.files["D2"]["name"] = "Mein Name.pdf"; dr.files["D3"]["trashed"] = True
    for i in ("D1", "D2", "D3"): dr.touch(i)
    dr.calls.clear(); pg.evaluate("syncNow()"); pg.wait_for_timeout(3000)
    check(pg.evaluate("S.docs.find(d=>d.id==='d1')?.category") == "Steuern", "Verschiebung übernommen: Kategorie Steuern")
    check(dr.files["D1"]["parents"] == ["C_STEU24"], "Datei bleibt, wo Olgun sie hingelegt hat")
    check(dr.files["D2"]["name"] == "Mein Name.pdf", "Umbenennung in Drive bleibt")
    check(pg.evaluate("S.docs.some(d=>d.id==='d3')") is False, "in Drive gelöschter Brief aus der App entfernt")
    dr.calls.clear(); pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(not any(c.startswith("PATCH") and "addParents" in c for c in dr.calls), "kein Zurückschieben beim nächsten Abgleich")
    # Änderung in der App verschiebt weiterhin
    pg.evaluate("(async()=>{const d=S.docs.find(x=>x.id==='d2');d.category='Steuern';d.updatedAt=new Date().toISOString();await dbPut('docs',d);await syncNow()})()"); pg.wait_for_timeout(3000)
    check(dr.files["D2"]["parents"] == ["C_STEU24"], "Kategorie-Änderung in der App verschiebt die Datei")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_einstellungen(p):
    print("Einstellungen: Kategorien umbenennen, Import entfernt")
    docs = [doc(1), doc(2)]
    files = FOLDERS + [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"]} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    pg.click("#btnSettings"); pg.wait_for_timeout(500)
    check(pg.locator("text=Import aus Drive und Gmail").count() == 0, "Import-Bereich entfernt")
    swv = re.search(r'const VERSION = "(v\d+)"', open(os.path.join(ROOT, "sw.js")).read()).group(1)
    check(pg.evaluate("APP_VERSION") == swv and pg.locator("text=Version " + swv).count() == 1, "Version %s angezeigt, passt zu sw.js" % swv)
    check(pg.locator("[data-act=ren]").count() == 2 and not pg.is_visible("[data-act=ren] >> nth=0") and pg.inner_text("#catBox summary .c") == "2", "Kategorien zugeklappt mit Anzahl")
    pg.click("#catBox summary"); pg.wait_for_timeout(300); check(pg.is_visible("[data-act=ren] >> nth=0"), "Antippen klappt sie auf")
    if os.environ.get("BILD"): pg.click("#catBox summary"); pg.screenshot(path=os.environ["BILD"]); pg.click("#catBox summary")
    pg.click("[data-act=ren][data-i='0']"); pg.wait_for_timeout(300)
    pg.fill("#rnName", "Steuern"); pg.click("[data-act=ok]"); pg.wait_for_timeout(300)
    check("gibt es schon" in pg.inner_text("#edStatus"), "doppelter Name abgelehnt")
    pg.fill("#rnName", "Fahrzeuge"); pg.click("[data-act=ok]"); pg.wait_for_timeout(1500)
    check(dr.files["C_AUTO"]["name"] == "Fahrzeuge", "Ordner in Drive umbenannt")
    check(pg.evaluate("S.docs.every(d=>d.category==='Fahrzeuge')"), "Briefe umbenannt")
    check(pg.is_visible("[data-act=ren] >> nth=0"), "nach dem Umbenennen bleiben sie offen")
    dr.calls.clear(); pg.evaluate("closeSheet();syncNow()"); pg.wait_for_timeout(2500)
    check(not any("addParents" in c for c in dr.calls), "kein unnötiges Verschieben nach Umbenennen")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_vorschau_und_karten(p):
    print("Vorschaubilder aus Drive, ruhigere Karten")
    docs = [doc(1, status="neu", tags=["a", "b", "c"]), doc(2, status="todo", deadline="2030-01-01", deadlineKind="Zahlung"), doc(3, status="erledigt")]
    files = FOLDERS + [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"]} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    pg.wait_for_timeout(2500)
    check(pg.evaluate("S.docs.every(d=>d.thumbId)"), "alle Briefe haben ein Vorschaubild")
    pg.evaluate("S.status='alle';render()"); pg.wait_for_timeout(500)
    check(pg.evaluate("[...document.querySelectorAll('.pcard img')].filter(i=>i.src.startsWith('blob:')).length") == 3 and pg.locator(".pcard .tag, .pcard .cat, .pcard .stamp").count() == 0, "Startseite zeigt Seitenvorschau, keine Schlagwörter, Kategorie oder Frist")
    dr.calls.clear(); pg.evaluate("fillThumbs()"); pg.wait_for_timeout(800)
    check(not any("thumbnailLink" in c for c in dr.calls), "Vorschaubilder nur einmal laden")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_abgleich_ueber_aenderungen(p):
    print("Abgleich über die Drive-Änderungsliste")
    docs = [doc(i) for i in range(5)]
    files = FOLDERS + [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"]} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    pg.wait_for_timeout(1500); pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(bool(pg.evaluate("S.settings.changesToken")), "Änderungsmarke gespeichert")
    dr.calls.clear(); pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    other = [c for c in dr.calls if "/drive/v3/changes" not in c]
    check(len(other) == 0, "ohne Änderungen nur 1 Zugriff (sonst: %s)" % other[:3])
    # neuer Scan im Eingang wird über die Änderungsliste erkannt
    dr.files["NEU"] = {"id": "NEU", "name": "Scan.pdf", "parents": ["INB"], "mimeType": "application/pdf"}; dr.touch("NEU")
    pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(pg.evaluate("S.inbox.some(f=>f.id==='NEU')"), "neuer Scan im Eingang erkannt")
    # Verschieben in Drive über die Änderungsliste
    dr.files["D1"]["parents"] = ["C_STEU"]; dr.touch("D1")
    pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(pg.evaluate("S.docs.find(d=>d.id==='d1').category") == "Steuern", "Verschiebung über Änderungsliste übernommen")
    # nach 24 Stunden wieder vollständig
    pg.evaluate("S.settings.lastFull='2000-01-01T00:00:00Z'"); dr.calls.clear(); pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(any("startPageToken" in c for c in dr.calls), "einmal am Tag vollständiger Abgleich")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_index_nur_sicherung(p):
    print("Index nur Sicherung, Wiederherstellen aus Drive")
    props = {"v": "1", "dk": "x1", "sender": "Stadtwerke", "subject": "Abschlag", "date": "2024-05-02", "status": "todo", "tags": "Strom, Abschlag", "cr": "2024-05-03"}
    files = FOLDERS + [{"id": "F1", "name": "2024-05-02_Stadtwerke_Abschlag.pdf", "parents": ["C_AUTO24"], "appProperties": props, "description": "Abschlag 80 Euro"}]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, [])
    pg.wait_for_timeout(1500)
    d = pg.evaluate("S.docs.find(d=>d.id==='x1')")
    check(bool(d) and d["sender"] == "Stadtwerke" and d["category"] == "Auto" and d["tags"] == ["Strom", "Abschlag"] and d["summary"] == "Abschlag 80 Euro", "Brief allein aus Drive wiederhergestellt")
    pg.evaluate("syncNow()"); pg.wait_for_timeout(1500)
    # Statusänderung: Angaben an die Datei, aber keine neue Index-Sicherung
    dr.calls.clear()
    pg.evaluate("(async()=>{const d=S.docs[0];d.status='erledigt';d.updatedAt=new Date().toISOString();await dbPut('docs',d);await syncNow()})()"); pg.wait_for_timeout(2000)
    check(dr.files["F1"]["appProperties"]["status"] == "erledigt", "Status an der Datei")
    check(not any(c.startswith("PATCH") and "upload/drive" in c for c in dr.calls), "keine Index-Übertragung nur wegen Status")
    # neuer erkannter Text: Index-Sicherung sofort
    dr.calls.clear()
    pg.evaluate("(async()=>{const d=S.docs[0];d.text='Neuer Text';d.updatedAt=new Date().toISOString();await dbPut('docs',d);await syncNow()})()"); pg.wait_for_timeout(2000)
    check(any(c.startswith("PATCH") and "upload/drive" in c for c in dr.calls), "Index-Sicherung bei neuem Text")
    # Angaben anderswo geändert
    dr.files["F1"]["appProperties"] = dict(dr.files["F1"]["appProperties"], subject="Abschlag neu"); dr.touch("F1")
    pg.evaluate("syncNow()"); pg.wait_for_timeout(2000)
    check(pg.evaluate("S.docs[0].subject") == "Abschlag neu", "Änderung an der Datei übernommen")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_pruefsumme(p):
    print("Doppelte über die Prüfsumme der Datei")
    docs = [doc(1)]
    files = FOLDERS + [{"id": "D1", "name": docs[0]["name"], "parents": ["C_AUTO24"], "md5Checksum": "ABC"},
                       {"id": "K1", "name": "Scan Kopie.pdf", "parents": ["INB"], "mimeType": "application/pdf", "md5Checksum": "ABC"},
                       {"id": "N1", "name": "Scan neu.pdf", "parents": ["INB"], "mimeType": "application/pdf", "md5Checksum": "XYZ"}]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    pg.wait_for_timeout(1500); pg.evaluate("syncNow()"); pg.wait_for_timeout(1500)
    check(pg.evaluate("S.docs[0].md5") == "ABC", "Prüfsumme je Brief gemerkt")
    check(pg.evaluate("S.inbox.find(f=>f.id==='K1')?.same") == "d1", "identische Datei im Eingang erkannt")
    check(pg.evaluate("S.inbox.find(f=>f.id==='N1')?.same") is None, "andere Datei nicht als doppelt markiert")
    pg.click("#btnAdd"); pg.wait_for_timeout(800)
    check(pg.locator("[data-act=dropsame]").count() == 1, "Knopf „In den Papierkorb“ bei identischer Datei")
    pg.click("[data-act=dropsame]"); pg.wait_for_timeout(2500)
    check(dr.files["K1"].get("trashed") is True, "identische Datei im Papierkorb")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_bedienung(p):
    print("Eingang, Filter, Menü, Wischen = Favorit")
    docs = [doc(1, status="todo", category="Steuern", folder="C_STEU"), doc(2, status="neu")]
    files = FOLDERS + [{"id": "S1", "name": "Scan 1.pdf", "parents": ["INB"], "mimeType": "application/pdf"},
                       {"id": "S2", "name": "Scan 2.pdf", "parents": ["INB"], "mimeType": "application/pdf"}]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs)
    pg.wait_for_timeout(1000)
    check(pg.evaluate("S.status") == "alle", "Liste zeigt beim Öffnen alle Briefe")
    check(pg.evaluate("$('#fBadge').hidden"), "kein Filter gesetzt beim Öffnen")
    check(pg.inner_text("#inboxN") == "2", "Eingang in der Leiste zeigt 2 Scans")
    check(pg.evaluate("$('#actChips').hidden"), "keine Filter-Zeile ohne gesetzten Filter")
    pg.evaluate("S.cat='Auto';render()")
    check(not pg.evaluate("$('#actChips').hidden"), "Filter-Zeile bei gesetztem Filter")
    pg.evaluate("S.cat='alle';S.inbox=[];updateInboxN();S.group='keine';render()")
    check(pg.is_hidden("#inboxN"), "keine Zahl ohne Scans")
    pg.click("#btnAdd"); pg.wait_for_timeout(600)
    check(pg.locator(".sheet-head h2", has_text="Eingang").count() == 1, "Leiste öffnet den Eingang")
    pg.evaluate("closeSheet()")
    pg.wait_for_timeout(200); pg.evaluate("openMenu('d2')"); pg.wait_for_timeout(300); pg.click(".mi[data-act=fav]"); pg.wait_for_timeout(400)
    check(pg.evaluate("S.docs.find(d=>d.id==='d2').fav") is True and pg.locator(".sheet").count() == 0, "Favorit aus dem Menü, ohne den Brief zu öffnen")
    pg.wait_for_timeout(3000); pg.evaluate("syncNow()"); pg.wait_for_timeout(1500)
    check(dr.files.get("D2", {}).get("appProperties", {}).get("fav") == "1", "Favorit steht an der Drive-Datei")
    check("fav" not in dr.files.get("D1", {}).get("appProperties", {}), "unmarkierte Briefe bleiben ohne Feld")
    check(pg.evaluate("metaFromDrive({},{appProperties:{fav:'1'}}).fav===true&&metaFromDrive({fav:true},{appProperties:{fav:''}}).fav===false"), "Favorit wird aus Drive gelesen")
    pg.evaluate("setFav(S.docs.find(d=>d.id==='d2'),false)"); pg.wait_for_timeout(300)
    pg.evaluate("S.status='fav';render()")
    check("Noch keine Favoriten" in pg.inner_text("#list"), "Hinweis ohne Favoriten")
    pg.evaluate("S.status='alle';openYear('2024')"); pg.wait_for_timeout(200)
    box = pg.locator(".card[data-id=d1]").bounding_box(); y = box["y"] + box["height"] / 2
    pg.mouse.move(box["x"] + 30, y); pg.mouse.down()
    for i in range(1, 11): pg.mouse.move(box["x"] + 30 + i * 25, y + 2)
    pg.mouse.up(); pg.wait_for_timeout(900)
    check(pg.evaluate("S.docs.find(d=>d.id==='d1').fav") is True, "Wischen markiert als Favorit")
    check(pg.locator(".sheet").count() == 0, "Wischen öffnet keinen Brief")
    check("Rückgängig" in pg.inner_text("#toast"), "Hinweis mit Rückgängig")
    pg.click("#toast .tact"); pg.wait_for_timeout(500)
    check(pg.evaluate("S.docs.find(d=>d.id==='d1').fav") is False, "Rückgängig entfernt den Favoriten")
    box = pg.locator(".card[data-id=d2]").bounding_box(); y = box["y"] + box["height"] / 2
    pg.mouse.move(box["x"] + 30, y); pg.mouse.down(); pg.mouse.move(box["x"] + 60, y); pg.mouse.up(); pg.wait_for_timeout(700)
    check(pg.evaluate("S.docs.find(d=>d.id==='d2').fav") is False, "kurzes Wischen ändert nichts")
    pg.click(".card[data-id=d2]"); pg.wait_for_timeout(700)
    check(pg.locator("#viewBar").count() == 1, "Antippen öffnet den Brief weiterhin")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_expressive(p):
    print("Eingang-Knopf, Fenster, Leiste im Brief, Fortschritt")
    docs = [doc(1, status="todo", category="Steuern", folder="C_STEU"), doc(2, fav=True)]
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, docs)
    check(pg.is_visible("#btnAdd"), "Knopf für den Eingang")
    pg.evaluate("S.status='fav';render()"); pg.wait_for_timeout(200)
    check(pg.evaluate("S.status") == "fav" and pg.locator(".card").count() == 1, "Schnellfilter Favoriten")
    check(not pg.evaluate("$('#actChips').hidden"), "Filter Favoriten ist sichtbar")
    pg.evaluate("resetFilter();render()"); pg.wait_for_timeout(200)
    check(pg.locator(".pcard").count() == 2 and pg.locator(".pcard .fav.on").count() == 1, "Start zeigt alle, Favorit mit Stern")
    pg.click("#btnAdd"); pg.wait_for_timeout(700)
    check(pg.locator(".addrow [data-add]").count() == 2, "Eingang: Scannen und PDF")
    pg.evaluate("closeSheet();sheet('A','','')"); pg.wait_for_timeout(200); pg.evaluate("sheet('B','','')")
    check(pg.evaluate("parseInt($('.sheet').style.animationDelay)") <= -150, "neuer Inhalt während des Hochfahrens: Bewegung läuft weiter")
    pg.wait_for_timeout(700); pg.evaluate("sheet('C','','')")
    check(pg.evaluate("getComputedStyle($('.sheet')).animationName") == "none", "neuer Inhalt danach: Fenster fährt nicht noch einmal hoch")
    pg.evaluate("closeSheet()"); pg.click("#btnAdd"); pg.wait_for_timeout(700)
    pg.evaluate("window.open=(u)=>{window._opened=u}")
    pg.click("[data-add=scan]"); pg.wait_for_timeout(300)
    check(pg.locator(".sheet").count() == 0, "Eingang schließt nach Auswahl")
    check(pg.evaluate("window._opened") == "https://drive.google.com/drive/folders/INB", "In Drive scannen öffnet den Eingangsordner")
    pg.click(".pcard[data-id=d1]"); pg.wait_for_timeout(700)
    check(pg.locator("#viewBar [data-act=open]").count() == 1 and pg.locator("#viewBar [data-act=edit]").count() == 1, "Leiste unten in der Ansicht")
    check(pg.locator("#viewBar [data-act=copytext]").count() == 0, "kein Kopieren in der Werkzeugleiste")
    pg.click("#viewBar [data-act=fav]"); pg.wait_for_timeout(600)
    check(pg.evaluate("S.docs.find(d=>d.id==='d1').fav") is True and pg.get_attribute("#viewBar [data-act=fav]", "aria-pressed") == "true", "Favorit aus der Werkzeugleiste")
    pg.click("#toast .tact"); pg.wait_for_timeout(600)
    check(pg.evaluate("S.docs.find(d=>d.id==='d1').fav") is False and pg.get_attribute("#viewBar [data-act=fav]", "aria-pressed") == "false", "Rückgängig in der Ansicht")
    pg.evaluate("S.docs.find(d=>d.id==='d1').deadline='2030-01-01';openView('d1')"); pg.wait_for_timeout(300)
    check("Frist" not in pg.inner_text("#scrim") and "2030" not in pg.inner_html("#ang"), "keine Frist in den Angaben")
    pg.click("#viewBar [data-act=edit]"); pg.wait_for_timeout(600)
    check(pg.locator("#f_deadline").count() == 0 and "Frist" not in pg.inner_text("#scrim"), "keine Frist im Formular")
    pg.click("[data-act=save]"); pg.wait_for_timeout(500); check(pg.evaluate("S.docs.find(d=>d.id==='d1').deadline") == "2030-01-01", "gespeicherte Frist bleibt unsichtbar erhalten")
    pg.click("#viewBar [data-act=edit]"); pg.wait_for_timeout(400)
    check(pg.locator("#f_sender").count() == 1, "Bearbeiten aus der Werkzeugleiste")
    pg.evaluate("setStatus('Wird gelesen … 40 %')")
    check(pg.locator("#edStatus svg.wavy").count() == 1 and "40 %" in pg.inner_text("#edStatus"), "gewellte Fortschrittsanzeige")
    pg.evaluate("setStatus('Fertig')")
    check(pg.locator("#edStatus svg.wavy").count() == 0, "ohne laufende Arbeit keine Welle")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_google_texterkennung(p):
    print("Texterkennung über Google Drive")
    scan = {"id": "SCAN", "name": "Scan 1.pdf", "parents": ["INB"], "mimeType": "application/pdf", "content": b"%PDF-1.4\n%%EOF", "createdTime": "2026-11-19T10:00:00Z", "size": "1000"}
    text = "\ufeffStadtwerke Duisburg AG\nPostfach 1\n47051 Duisburg\n\nDuisburg, 12.11.2026\n\nJahresabrechnung Strom\n\nSehr geehrter Herr Muster,\nbitte zahlen Sie 84,20 EUR bis zum 15.12.2026.\n"
    seen = {}
    def extra(route, m, u, uq):
        if m == "POST" and "/files/SCAN/copy" in u:
            seen["copy"] = json.loads(route.request.post_data or "{}"); seen["lang"] = "ocrLanguage=de" in u
            route.fulfill(json={"id": "OCR1"}); return True
        if m == "GET" and "/files/OCR1/export" in u:
            route.fulfill(body=text.encode("utf-8"), headers={"content-type": "text/plain; charset=utf-8"}); return True
    dr = FakeDrive(FOLDERS + [scan], extra); b, pg, errs = run(p, dr, [])
    pg.click("#btnAdd"); pg.wait_for_timeout(500); pg.click("[data-act=take]"); pg.wait_for_timeout(3000)
    pg.select_option("#f_cat", "Steuern")
    check(seen.get("copy", {}).get("mimeType") == "application/vnd.google-apps.document" and seen.get("lang"), "Kopie als Google-Dokument mit Deutsch")
    check(seen.get("copy", {}).get("parents") == ["APP"], "Kopie liegt in _App-Daten")
    check(pg.evaluate("S.edit?.doc?.text||''").startswith("Stadtwerke Duisburg"), "Text von Google übernommen")
    check(pg.evaluate("$('#f_sender')?.value||''") != "", "Absender aus Google-Text erkannt")
    check(dr.files.get("OCR1", {}).get("trashed") is True, "Kopie im Papierkorb")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_alle_neu_lesen(p):
    print("Text aller Briefe neu lesen")
    text = "Stadtwerke Duisburg AG\nPostfach 1\n47051 Duisburg\n\nDuisburg, 12.11.2026\n\nJahresabrechnung Strom\n\nSehr geehrter Herr Muster,\nbitte zahlen Sie 84,20 EUR bis zum 15.12.2026.\n"
    copies = []
    def extra(route, m, u, uq):
        mc = re.search(r"/files/([^/?]+)/copy", u)
        if m == "POST" and mc:
            copies.append(mc.group(1)); route.fulfill(json={"id": "OCR_" + mc.group(1)}); return True
        if m == "GET" and "/files/OCR_" in u and "/export" in u:
            route.fulfill(body=text.encode("utf-8"), headers={"content-type": "text/plain; charset=utf-8"}); return True
    docs = [doc(1, text="Stdtwrke Dsbrg", status="todo"), doc(2, sender="", subject="", letterDate="", text="xx", status="neu"), doc(3, ocrSrc="google", text="gut")]
    dr = FakeDrive(FOLDERS, extra); b, pg, errs = run(p, dr, docs)
    pg.evaluate("window.confirm=()=>true")
    pg.click("#btnSettings, [data-act=settings]") if pg.locator("#btnSettings, [data-act=settings]").count() else pg.evaluate("openSettings()")
    pg.wait_for_timeout(500); pg.evaluate("document.querySelectorAll('details').forEach(d=>d.open=true)")
    pg.click("[data-act=reread]"); pg.wait_for_timeout(3500)
    check(sorted(copies) == ["D1", "D2"], "nur Briefe ohne Google-Text neu gelesen: " + str(copies))
    d1 = pg.evaluate("S.docs.find(d=>d.id==='d1')"); d2 = pg.evaluate("S.docs.find(d=>d.id==='d2')")
    check(d1["text"].startswith("Stadtwerke") and d1["ocrSrc"] == "google", "Text ersetzt")
    check(d1["sender"] == "Absender 1" and d1["subject"] == "Betreff 1", "ausgefüllte Felder bleiben")
    check(d2["sender"] != "" and d2["letterDate"] == "2026-11-12", "leere Felder ergänzt: " + repr((d2["sender"], d2["letterDate"])))
    check(not d2.get("deadline"), "keine Frist mehr eingetragen")
    check(dr.files.get("OCR_D1", {}).get("trashed") is True, "Kopien im Papierkorb")
    check("2 Briefe neu gelesen" in pg.inner_text("#toast"), "Ergebnis-Hinweis: " + pg.inner_text("#toast"))
    copies.clear(); pg.evaluate("rereadAll()"); pg.wait_for_timeout(500)
    check(not copies and "schon neu gelesen" in pg.inner_text("#toast"), "zweiter Lauf: nichts mehr zu tun")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_drive_oeffnen(p):
    print("Öffnen: gespeicherte Briefe in Google Drive, sonst Großansicht")
    docs = [doc(1, text="Stadtwerke Duisburg", ocrSrc="google"), doc(2, text="")]
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, docs)
    pg.evaluate("S.docs.find(d=>d.id==='d1').driveId='F1';S.docs.find(d=>d.id==='d1').url='https://drive.google.com/file/d/F1/view';S.docs.find(d=>d.id==='d2').driveId=''")
    pg.evaluate("window._opened=null;window.open=(u)=>{window._opened=u}")
    pg.click(".pcard[data-id=d1]"); pg.wait_for_timeout(700)
    pg.click("#viewBar [data-act=open]"); pg.wait_for_timeout(200)
    check((pg.evaluate("window._opened") or "").startswith("https://drive.google.com/file/d/F1/view"), "Öffnen geht nach Drive")
    check(pg.locator("#viewerHost .vw").count() == 0, "keine Großansicht")
    check(pg.evaluate("localStorage.getItem('gmail')") == "test@example.com", "Konto beim Abgleich gemerkt"); pg.click("#viewBar [data-act=open]"); pg.wait_for_timeout(200)
    check(pg.evaluate("window._opened") == "https://drive.google.com/file/d/F1/view?authuser=test%40example.com", "mit Konto: authuser im Link")
    pg.evaluate("localStorage.removeItem('gmail')")
    pg.evaluate("openDoc(S.docs.find(d=>d.id==='d2'))"); pg.wait_for_timeout(300)
    check(pg.locator("#viewerHost .vw").count() == 1 and pg.locator("#vTextBtn").count() == 0, "ohne Drive-Datei: Großansicht ohne Text-Knopf")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_teilen(p):
    print("Einzelnen Brief teilen: Anmeldung abgelaufen, langes Laden, Fehlermeldungen")
    docs = [doc(1), doc(2)]
    pdf = {"id": "D1", "name": docs[0]["name"], "parents": ["C_AUTO24"], "mimeType": "application/pdf", "content": b"%PDF-1.4 test"}
    dr = FakeDrive(FOLDERS + [pdf, {"id": "D2", "name": docs[1]["name"], "parents": ["C_AUTO24"]}]); b, pg, errs = run(p, dr, docs)
    logins = []
    def google(route): logins.append(route.request.url); route.fulfill(body="<p>Google</p>", headers={"content-type": "text/html"})
    pg.context.route(re.compile(r"https://accounts\.google\.com/.*"), google)
    pg.context.add_init_script("""window._shared=[];window._deny=!!localStorage.getItem('_deny');navigator.canShare=()=>true;
      navigator.share=async x=>{if(window._deny){window._deny=false;throw new DOMException('x','NotAllowedError')}window._shared.push([x.files[0].name,await x.files[0].text()])}""")
    pg.reload(); pg.wait_for_timeout(2000)
    share = lambda: (pg.click("#viewBar [data-act=share]"), pg.wait_for_timeout(500))
    pg.evaluate("openView('d1')"); pg.wait_for_timeout(700); share()
    check(pg.evaluate("window._shared") == [[docs[0]["name"], "%PDF-1.4 test"]], "angemeldet: Datei aus Drive geteilt")
    pg.evaluate("window._deny=true"); share()
    check(pg.locator("#scrim [data-act=go]").count() == 1, "Teilen-Menü blockiert: Knopf „Jetzt teilen“")
    pg.click("#scrim [data-act=go]"); pg.wait_for_timeout(500)
    check(pg.evaluate("window._shared.length") == 2 and pg.locator("#viewBar").count() == 1, "geteilt, zurück im Brief")
    pg.context.set_offline(True); share()
    check("Internetverbindung" in pg.inner_text("#toast"), "offline: klare Meldung"); pg.context.set_offline(False)
    pg.evaluate("G.exp=0;localStorage.removeItem('gtok');localStorage.setItem('_deny','1')"); share(); pg.wait_for_timeout(500)
    check(len(logins) == 1 and "prompt=none" in logins[0], "abgelaufen: Anmeldung wird erneuert")
    st = re.search(r"state=([^&]+)", logins[0]).group(1)
    pg.goto("http://127.0.0.1:%d/#access_token=T2&expires_in=3600&state=%s&scope=https://www.googleapis.com/auth/drive" % (PORT, st)); pg.wait_for_timeout(2500)
    check(pg.locator("#scrim [data-act=go]").count() == 1, "nach der Rückkehr: Brief geladen, „Jetzt teilen“")
    pg.click("#scrim [data-act=go]"); pg.wait_for_timeout(500)
    check(pg.evaluate("window._shared.length") == 1 and len(logins) == 1, "geteilt nach neuer Anmeldung")
    pg.evaluate("localStorage.removeItem('_deny')"); pg.reload(); pg.wait_for_timeout(1500)
    check(pg.locator("#scrim").count() == 0, "beim nächsten Start kein erneutes Teilen")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_notizen(p):
    print("Notizen-Verlauf, Schlagwörter aufklappbar, Betrag entfernt")
    docs = [doc(1, note="Alte_Notiz", amount=12.5, tags=["Steuer", "Bescheid"]), doc(2, amount=None, note="")]
    files = FOLDERS + [{"id": x["driveId"], "name": x["name"], "parents": ["C_AUTO24"], "appProperties": {"v": "1", "dk": x["id"], "note": x["note"], "amount": "12.5" if x["amount"] else ""}} for x in docs]
    dr = FakeDrive(files); b, pg, errs = run(p, dr, docs); pg.wait_for_timeout(1000)
    N = "S.docs.find(d=>d.id==='d1').notes"; t0 = pg.evaluate("today()")
    a = dr.files["D1"]["appProperties"]
    check(pg.evaluate(N) == [{"d": "", "t": "Alte_Notiz"}] and a["note"] == "", "alte Notiz ist erster Eintrag")
    check(a["amount"] == "" and not pg.evaluate("S.docs.some(d=>'amount' in d)"), "Betrag aus App und Drive entfernt")
    pg.evaluate("openView('d1')"); pg.wait_for_timeout(700)
    pg.click("[data-act=ang]"); pg.wait_for_timeout(200)
    check("12,50" not in pg.inner_text("#scrim"), "kein Betrag in der Ansicht")
    check(pg.locator("[data-act=tagsearch]:visible").count() == 2, "Schlagwörter in der Ansicht immer sichtbar")
    pg.fill("#noteIn", "Einspruch geschickt, warte auf Antwort"); pg.press("#noteIn", "Enter"); pg.wait_for_timeout(200)
    pg.fill("#noteIn", "Größe geprüft „ok“ \\ 100 % _x_"); pg.click("[data-act=noteadd]"); pg.wait_for_timeout(300)
    n = pg.evaluate(N)
    check(len(n) == 3 and n[0]["d"] == t0 and "Größe" in n[0]["t"] and n[2]["t"] == "Alte_Notiz", "neueste oben, mit Datum")
    pg.wait_for_timeout(3000); a = dr.files["D1"]["appProperties"]
    check(all(len((k + (v or "")).encode()) <= 124 for k, v in a.items()) and len(a) <= 30, "Drive-Grenzen eingehalten (%d Felder)" % len(a))
    check(not any(v and v != v.strip() for k, v in a.items() if re.fullmatch(r"n\d", k)), "keine Leerzeichen am Rand der Teile")
    check(pg.evaluate("p=>notesFromProps(p)", a) == n, "Verlauf aus Drive wieder lesbar")
    pg.once("dialog", lambda d: d.accept("Neu gefasst")); pg.click("[data-act=noteedit][data-i='1']"); pg.wait_for_timeout(300)
    check(pg.evaluate(N)[1] == {"d": t0, "t": "Neu gefasst"}, "Eintrag geändert, Datum bleibt")
    pg.click("[data-act=notedel][data-i='1']"); pg.wait_for_timeout(200); check(len(pg.evaluate(N)) == 2, "Eintrag gelöscht")
    pg.click("#toast button"); pg.wait_for_timeout(200); check(pg.evaluate(N)[1]["t"] == "Neu gefasst", "Rückgängig")
    pg.evaluate("(async()=>{for(let i=0;i<30;i++){$('#noteIn').value='Ein kurzer Satz zur Probe '+i;await noteAdd('d1')}})()"); pg.wait_for_timeout(1500)
    k = pg.evaluate(N); print("       Einträge bis voll:", len(k))
    check(12 < len(k) < 33 and "Kein Platz" in pg.inner_text("#toast") and pg.input_value("#noteIn") != "", "voll: Hinweis, Eingabe bleibt, nichts geht verloren")
    pg.wait_for_timeout(2500); check(pg.evaluate("p=>notesFromProps(p)", dr.files["D1"]["appProperties"]) == k, "voller Verlauf komplett in Drive")
    # App neu eingerichtet: Verlauf kommt aus Drive zurück
    pg.evaluate("(async()=>{await dbDel('docs','d1');const s=await dbGet('meta','settings');delete s.lastFull;await dbPut('meta',s)})()"); pg.reload(); pg.wait_for_timeout(3500)
    check(pg.evaluate("S.docs.find(d=>d.id==='d1')?.notes") == k, "Verlauf aus Drive wiederhergestellt")
    pg.evaluate("closeSheet();$('#q').value='probe 3';S.q='probe 3';render()"); pg.wait_for_timeout(200); check(pg.locator("#list .card[data-id=d1]").count() == 1 and pg.locator("#list .card").count() == 1, "Suche findet Notizen")
    pg.evaluate("openEdit(S.docs.find(d=>d.id==='d1'))"); pg.wait_for_timeout(500)
    check(pg.locator("#f_note").count() == 0 and not pg.is_visible("#tagIn"), "Formular: keine Notiz, Schlagwörter zu")
    pg.click("#tagBox summary"); pg.fill("#tagIn", "Neu"); pg.press("#tagIn", "Enter"); pg.wait_for_timeout(200)
    check(pg.is_visible("#tagIn") and "Neu" in pg.inner_text("#tagEdit"), "bleibt beim Hinzufügen offen")
    pg.locator("#tagBox").scroll_into_view_if_needed()
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_vorgang(p):
    print("Vorgänge: Briefe verknüpfen")
    docs = [doc(1, ref="AZ-4711-23", status="todo"), doc(2), doc(3), doc(4)]
    scan = {"id": "SCAN", "name": "Scan 1.pdf", "parents": ["INB"], "mimeType": "application/pdf", "content": b"%PDF-1.4\n%%EOF", "createdTime": "2026-11-19T10:00:00Z", "size": "1000"}
    text = "Musterwerke GmbH\nPostfach 1\n47051 Duisburg\n\nDuisburg, 12.11.2026\nAktenzeichen: AZ-4711-23\n\nMahnung\n\nSehr geehrter Herr Muster,\nbitte zahlen Sie 84,20 EUR.\n"
    def extra(route, m, u, uq):
        if m == "POST" and "/files/SCAN/copy" in u: route.fulfill(json={"id": "OCR1"}); return True
        if m == "GET" and "/files/OCR1/export" in u: route.fulfill(body=text.encode("utf-8"), headers={"content-type": "text/plain; charset=utf-8"}); return True
    dr = FakeDrive(FOLDERS + [scan], extra); b, pg, errs = run(p, dr, docs)
    pg.evaluate("window.confirm=()=>true;S.group='keine';render()"); pg.wait_for_timeout(500)
    # Verknüpfen nur im Formular, andere Eingaben bleiben stehen
    pg.evaluate("openView('d1')"); pg.wait_for_timeout(600)
    check(pg.locator("[data-act=vglink]").count() == 0, "Ansicht ohne Knopf zum Verknüpfen")
    pg.click("#viewBar [data-act=edit]"); pg.wait_for_timeout(300); pg.fill("#f_subject", "Geändert")
    pg.click("[data-act=vglink]"); pg.wait_for_timeout(300)
    pg.fill("#vgQ", "Absender 2"); pg.wait_for_timeout(200)
    check(pg.locator("[data-act=pickdoc][data-id=d2]").count() == 1 and pg.locator("[data-act=pickdoc][data-id=d1]").count() == 0, "Suche findet den Brief, nicht sich selbst")
    pg.click("[data-act=pickdoc][data-id=d2]"); pg.wait_for_timeout(500)
    vg = pg.evaluate("[S.docs.find(d=>d.id==='d1').vg,S.docs.find(d=>d.id==='d2').vg,S.docs.find(d=>d.id==='d1').vgName]")
    check(vg[0] and vg[0] == vg[1] and vg[2] == "Absender 2 Betreff 2", "beide im selben Vorgang: " + repr(vg))
    check(pg.input_value("#f_subject") == "Geändert" and pg.locator("[data-act=vgfree]").count() == 1, "zurück im Formular, Eingabe erhalten")
    pg.click("[data-act=save]"); pg.wait_for_timeout(500)
    check(pg.evaluate("(d=>d.subject==='Geändert'&&d.vg)(S.docs.find(d=>d.id==='d1'))") == vg[0], "Speichern behält die Verknüpfung")
    pg.evaluate("openView('d1')"); pg.wait_for_timeout(600)
    check(pg.locator("[data-act=vglink],[data-act=vgfree],[data-act=vgren]").count() == 0, "Ansicht: Vorgang nur zum Ansehen")
    pg.click("[data-act=ang]"); pg.wait_for_timeout(200)
    check(pg.is_visible(".vgbox summary") and not pg.is_visible(".vglist"), "Vorgang in den Angaben, zugeklappt")
    pg.click(".vgbox summary"); pg.wait_for_timeout(100)
    check(pg.locator(".vglist [data-act=vgopen]").count() == 1 and pg.locator(".vglist .vgme").count() == 1, "Ansicht zeigt den anderen Brief")
    pg.evaluate("closeSheet()"); pg.wait_for_timeout(200)
    # Mehrfachauswahl: d3 in den bestehenden Vorgang
    pg.evaluate("startSel('d3')"); pg.wait_for_timeout(200); pg.click("[data-sel=link]"); pg.wait_for_timeout(300)
    check(pg.locator("[data-act=pickdoc]").count() == 0, "Mehrfachauswahl: nur Vorgänge zur Auswahl")
    pg.click("[data-act=pickvg]"); pg.wait_for_timeout(400)
    check(pg.evaluate("S.docs.find(d=>d.id==='d3').vg") == vg[0], "Mehrfachauswahl verknüpft")
    # Gruppierung nach Vorgang
    pg.evaluate("S.group='vorgang';render()"); pg.wait_for_timeout(200)
    check(pg.locator(".grp").count() == 1 and pg.inner_text(".grp .c").startswith("3 Briefe"), "eine Gruppe mit 3 Briefen")
    check(pg.locator("#list > .cseg > .card[data-id=d4]").count() == 1, "Brief ohne Vorgang einzeln")
    pg.click(".grp"); pg.wait_for_timeout(200)
    ids = pg.evaluate("[...document.querySelectorAll('#list .card')].map(c=>c.dataset.id)")
    check(ids[:3] == ["d1", "d2", "d3"], "im Vorgang nach Datum aufsteigend: " + repr(ids))
    # Angaben an der Datei in Drive
    pg.evaluate("syncNow()"); pg.wait_for_timeout(1500)
    ap = dr.files["D2"].get("appProperties", {})
    check(ap.get("vg") == vg[0] and ap.get("vgn") == "Absender 2 Betreff 2", "Vorgang als App-Feld in Drive")
    # Lösen
    pg.click(".card[data-id=d3]"); pg.wait_for_timeout(600); pg.click("#viewBar [data-act=edit]"); pg.wait_for_timeout(300); pg.click("[data-act=vgfree]"); pg.wait_for_timeout(400)
    check(pg.evaluate("S.docs.find(d=>d.id==='d3').vg") == "", "Brief gelöst")
    pg.evaluate("closeSheet()")
    # Vorschlag beim Verarbeiten: gleiches Aktenzeichen
    pg.evaluate("S.docs.find(d=>d.id==='d1').ref=Letter.parseLetter(%s,{today:'2026-11-20',categories:[],senders:[],tags:[]}).ref.value" % json.dumps(text))
    pg.click("#btnAdd"); pg.wait_for_timeout(500); pg.click("[data-act=take]"); pg.wait_for_timeout(3000)
    pg.select_option("#f_cat", "Steuern")
    check(pg.locator(".vgsug").count() == 1, "Vorschlag bei gleichem Aktenzeichen")
    pg.click("[data-act=vgyes]"); pg.wait_for_timeout(200); pg.click("[data-act=save]"); pg.wait_for_timeout(800)
    nd = pg.evaluate("S.docs.find(d=>d.driveId==='SCAN')?.vg")
    check(nd == vg[0], "neuer Brief beim Speichern verknüpft")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_text_unsichtbar(p):
    print("Texterkennung nur über Google, nichts davon sichtbar")
    text = "Stadtwerke Duisburg AG\n\nDuisburg, 12.11.2026\n\nJahresabrechnung Strom\n\nSehr geehrter Herr Muster,\nbitte zahlen Sie bis zum 15.12.2026.\n"
    up = []; fail = [False]
    def extra(route, m, u, uq):
        if m == "POST" and "upload/drive" in u and b"google-apps.document" in (route.request.post_data_buffer or b""):
            if fail[0]: route.fulfill(status=400, body="x"); return True
            up.append(u); route.fulfill(json={"id": "OCR9"}); return True
        if m == "GET" and "/files/OCR9/export" in u: route.fulfill(body=text.encode(), headers={"content-type": "text/plain; charset=utf-8"}); return True
    dr = FakeDrive(FOLDERS, extra); b, pg, errs = run(p, dr, [doc(1, text="Geheimwort Zebrastreifen im Brieftext")])
    pg.evaluate("openView('d1')"); pg.wait_for_timeout(600)
    check("Zebrastreifen" not in pg.inner_html("#scrim") and "Erkannter Text" not in pg.inner_text("#scrim"), "Ansicht ohne erkannten Text")
    pg.click("#viewBar [data-act=edit]"); pg.wait_for_timeout(300)
    check(pg.locator("#f_text,[data-act=reparse],[data-act=copytext]").count() == 0, "Formular ohne Textfeld")
    pg.fill("#f_subject", "Neu"); pg.click("[data-act=save]"); pg.wait_for_timeout(500)
    check("Zebrastreifen" in pg.evaluate("S.docs[0].text"), "Bearbeiten behält den Text")
    pg.evaluate("closeSheet()"); pg.wait_for_timeout(200); pg.click("#btnSearch"); pg.fill("#q", "zebrastreifen"); pg.wait_for_timeout(400); check(pg.locator("#list .card").count() == 1, "Suche findet den Text weiter"); pg.click("#qBack")
    new = "openNew({file:new File(['%PDF-1.4 x'],'a.pdf',{type:'application/pdf'})})"
    pg.evaluate(new); pg.wait_for_timeout(2500)
    check(len(up) == 1 and "ocrLanguage=de" in up[0], "PDF vom Handy: Google liest es")
    check("Stadtwerke" in pg.input_value("#f_sender") and pg.input_value("#f_date") == "2026-11-12", "Felder ausgefüllt")
    check(dr.files.get("OCR9", {}).get("trashed") is True, "Kopie im Papierkorb")
    pg.evaluate("closeSheet()"); fail[0] = True; pg.evaluate(new); pg.wait_for_timeout(2500)
    check("selbst ausfüllen" in pg.inner_text("#edStatus"), "Google liest nicht: Hinweis")
    pg.fill("#f_sender", "Von Hand"); pg.select_option("#f_cat", "Steuern"); pg.click("[data-act=save]"); pg.wait_for_timeout(700)
    check(pg.evaluate("S.docs.some(d=>d.sender==='Von Hand')"), "trotzdem speicherbar")
    check(not any("tesseract" in c for c in dr.calls), "keine Texterkennung auf dem Handy geladen")
    # Geteiltes Foto: Ränder, dann PDF; alle drei Darstellungen
    pg.evaluate("closeSheet()"); fail[0] = False; up.clear()
    for mode in ("color", "orig", "bw"):
        pg.evaluate("""async()=>{const c=document.createElement('canvas');c.width=600;c.height=800;const g=c.getContext('2d');g.fillStyle='#333';g.fillRect(0,0,600,800);g.fillStyle='#eee';g.fillRect(60,60,480,680);
          const f=new File([await new Promise(r=>c.toBlob(r,'image/jpeg'))],'f.jpg',{type:'image/jpeg'});takeIncoming(f)}"""); pg.wait_for_timeout(700)
        pg.click("[data-mode=%s]" % mode); pg.click("[data-act=scanok]"); pg.wait_for_timeout(1500); pg.click("[data-act=scandone]"); pg.wait_for_timeout(1500)
        check(pg.locator(".estrip img").count() == 1 and "Stadtwerke" in pg.input_value("#f_sender"), "Foto (%s) wird erfasst" % mode); pg.evaluate("closeSheet()")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_name_und_logo(p):
    print("Name und Logo")
    mf = json.load(open(os.path.join(ROOT, "manifest.webmanifest")))
    check(mf["name"] == mf["short_name"] == "Schrank" and all(os.path.exists(os.path.join(ROOT, i["src"])) for i in mf["icons"]), "Manifest: Name und Icons")
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, [doc(i) for i in range(1, 6)])
    check(pg.title() == "Schrank" and pg.inner_text("#top h1").strip() == "Schrank" and pg.is_visible("#top .logo"), "Kopf der App: Logo und Name")
    pg.set_viewport_size({"width": 360, "height": 780}); pg.wait_for_timeout(300)
    bx = lambda q: pg.locator(q).bounding_box(); g, n, l, s, f = bx("#btnSettings"), bx("#top h1"), bx("#btnLamp"), bx("#btnSearch"), bx("#btnFilter")
    lo, na = bx("#top .logo"), bx("#top h1 span"); mitte = (lo["x"] + na["x"] + na["width"]) / 2
    check(g["x"] < lo["x"] and na["x"] + na["width"] < l["x"] and abs(mitte - 180) < 3, "Zahnrad links, Name mittig, Lämpchen rechts")
    check(s["y"] >= n["y"] + n["height"] and s["x"] + s["width"] <= f["x"] and pg.evaluate("document.documentElement.scrollWidth<=innerWidth"), "Suchfeld und Filter darunter, passt auf schmale Handys")
    check(pg.evaluate("document.fonts.ready.then(()=>[...document.fonts].some(f=>f.family==='Poppins'&&f.status==='loaded'))"), "Schrift geladen")
    if os.environ.get("BILD"): pg.screenshot(path=os.environ["BILD"])
    pg.evaluate("document.querySelector('.wrap').style.minHeight='3000px';window.scrollTo(0,900)"); pg.wait_for_timeout(300)
    check(bx("#btnLamp")["y"] < 0 and 0 <= bx("#btnSearch")["y"] < 20, "beim Scrollen bleibt nur die Suchzeile stehen")
    pg.click("#btnSearch"); pg.wait_for_timeout(300); check(pg.is_visible("#q") and bx("#q")["y"] >= 0, "Suche öffnet sich auch gescrollt sichtbar")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_neue_version(p):
    print("Neue Version: Hinweis und Laden, mit echtem Service Worker")
    import shutil, tempfile
    d = tempfile.mkdtemp(); ziel = os.path.join(d, "app")
    shutil.copytree(ROOT, ziel, ignore=shutil.ignore_patterns(".git", "tests"))
    class Still(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Still, directory=ziel)); threading.Thread(target=srv.serve_forever, daemon=True).start()
    U = "http://127.0.0.1:%d/" % srv.server_address[1]
    b = p.chromium.launch(); c = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True); pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(U); pg.wait_for_timeout(1500); pg.evaluate("async d=>{await dbPut('docs',d)}", doc(1)); pg.reload(); pg.wait_for_timeout(1500)
    alt = pg.evaluate("APP_VERSION"); neu = "v%d" % (int(alt[1:]) + 1)
    check(pg.is_hidden("#neuBar") and pg.evaluate("!!navigator.serviceWorker.controller"), "gleiche Version: kein Hinweis")
    for f in ("index.html", "sw.js", "js/basis.js"):
        q = os.path.join(ziel, f); s = open(q).read().replace(alt, neu); open(q, "w").write(s)
    zeig = "checkVersion.at=0;document.dispatchEvent(new Event('visibilitychange'))"
    c.set_offline(True); pg.evaluate(zeig); pg.wait_for_timeout(500); check(pg.is_hidden("#neuBar"), "ohne Netz: kein Hinweis, kein Fehler"); c.set_offline(False)
    pg.evaluate(zeig); pg.wait_for_timeout(800); check(pg.is_visible("#neuBar") and pg.evaluate("APP_VERSION") == alt, "beim Zurückkehren: Hinweis auf neue Version")
    if os.environ.get("BILD"): pg.screenshot(path=os.environ["BILD"])
    pg.click("#btnNeu"); pg.wait_for_timeout(4000)
    check(pg.evaluate("APP_VERSION") == neu and pg.is_hidden("#neuBar") and pg.locator(".pcard").count() == 1, "ein Tipp lädt die neue Version, Briefe sind da")
    c.set_offline(True); pg.reload(); pg.wait_for_timeout(1500); check(pg.evaluate("APP_VERSION") == neu and pg.locator(".pcard").count() == 1, "neue Version startet danach auch offline")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close(); srv.shutdown(); shutil.rmtree(d, ignore_errors=True)

def test_absender_schublade(p):
    print("Absender-Schublade: Briefe und Notizen eines Absenders, Ämter der Stadt zusammen")
    docs = [doc(1, sender="Vodafone", subject="Rechnung", letterDate="2026-03-01", notes=[{"d": "2026-04-02", "t": "Angerufen"}, {"d": "", "t": "Alt <b>"}], fav=True),
            doc(2, sender="Vodafone (Unitymedia)", subject="Vertrag", letterDate="2024-05-05"), doc(3, sender="Einzeln AG"),
            doc(4, sender="Stadtverwaltung Duisburg", letterDate="2025-01-01"), doc(5, sender="Stadt Duisburg, Amt für Baurecht", letterDate="2025-02-01"),
            doc(6, sender="Standesamt", text="47119 Duisburg"), doc(7, sender="Standesamt", text="Köln"), doc(8, sender="Finanzamt Duisburg-Süd"), doc(9, sender="Stadtwerke Duisburg"), doc(10, sender="")]
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, docs); w = lambda: pg.wait_for_timeout(350)
    g = lambda i: pg.evaluate("i=>{const g=senderDrawer(S.docs.find(d=>d.id===i));return [g.name,g.docs.map(d=>d.id).sort()]}", "d%d" % i)
    check(g(4) == ["Stadt Duisburg", ["d4", "d5", "d6"]] and all(len(g(i)[1]) == 1 for i in (7, 8, 9)) and g(10)[1] == [], "Ämter der Stadt zusammen, Finanzamt, Stadtwerke und fremdes Standesamt nicht")
    pg.evaluate("openView('d3')"); w(); pg.click("[data-act=ang]"); w()
    check(pg.locator(".absb").count() == 0 and "Einzeln AG" in pg.inner_text(".kv"), "nur ein Brief: Absender ohne Schublade")
    pg.evaluate("closeSheet()"); w(); pg.evaluate("openView('d1')"); w(); pg.click("[data-act=ang]"); w()
    check("Alle 2 Briefe" in pg.inner_text(".absb"), "ab zwei Briefen antippbar"); pg.click(".absb"); w()
    check(pg.inner_text(".abhead h2") == "Vodafone" and pg.locator(".abs .yh").all_inner_texts() == ["2026", "2024"] and pg.locator(".abz").count() == 2, "Schublade: Briefe nach Jahren")
    check("Angerufen" in pg.inner_text(".abs .list > :nth-child(2)") and "Alt <b>" in pg.inner_text(".abs") and "Vodafone (Unitymedia)" in pg.inner_text(".abz >> nth=1"), "Notizen nach Datum dabei, genauer Name bleibt sichtbar")
    pg.click(".abz >> nth=1"); w(); check(pg.inner_text(".bhead h2") == "Vertrag", "Antippen öffnet den Brief")
    pg.go_back(); w(); check(pg.locator(".abz").count() == 2, "Zurück-Taste führt in die Schublade")
    pg.click(".abz >> nth=1"); w(); pg.click("[data-act=ang]"); w(); pg.click(".absb"); w(); check(pg.locator(".abz").count() == 2, "Absender dort antippen: dieselbe Schublade")
    pg.click(".abz >> nth=1"); w(); pg.click("#viewBar [data-act=edit]"); w(); pg.click("[data-act=cancel]"); w(); pg.click(".bhead [data-act=close]"); w()
    check(pg.locator(".abz").count() == 2, "auch nach dem Bearbeiten zurück in die Schublade")
    pg.go_back(); w(); check(pg.inner_text(".bhead h2") == "Rechnung", "zweites Zurück: erster Brief")
    pg.go_back(); w(); w(); check(pg.locator("#scrim").count() == 0 and pg.evaluate("history.state") is None and pg.locator(".pcard").count() == 3, "drittes Zurück: Startseite, Verlauf sauber")
    check([d["sender"] for d in pg.evaluate("dbAll('docs')") if d["id"] in ("d4", "d5")] == ["Stadtverwaltung Duisburg", "Stadt Duisburg, Amt für Baurecht"] and not [x for x in dr.calls if x.startswith("PATCH")and "D4" in x and "name" in x], "Absender an den Briefen unverändert")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

def test_querformat(p):
    print("Querformat")
    mf = json.load(open(os.path.join(ROOT, "manifest.webmanifest")))
    check("orientation" not in mf, "Manifest sperrt die Ausrichtung nicht")
    dr = FakeDrive(FOLDERS); b, pg, errs = run(p, dr, [doc(i) for i in range(1, 7)])
    breit = lambda: pg.evaluate("document.documentElement.scrollWidth<=innerWidth")
    pg.set_viewport_size({"width": 844, "height": 390}); pg.wait_for_timeout(400)
    check(breit() and pg.locator(".pcard").count() == 3, "Startseite quer ohne seitliches Scrollen")
    pg.evaluate("openView('d1')"); pg.wait_for_timeout(500)
    bx = pg.locator("#viewBar").bounding_box(); check(breit() and bx["y"] + bx["height"] <= 391, "Brief quer, Leiste sichtbar")
    pg.evaluate("closeSheet()"); pg.wait_for_timeout(400)
    pg.click(".drawer"); pg.wait_for_timeout(500); check(breit(), "Schublade quer ohne seitliches Scrollen")
    pg.click(".card >> nth=0 >> [data-more]"); pg.wait_for_timeout(400); pg.click(".mi[data-act=edit]"); pg.wait_for_timeout(400)
    pg.fill("#f_subject", "Neu"); pg.set_viewport_size({"width": 390, "height": 844}); pg.wait_for_timeout(400)
    check(pg.input_value("#f_subject") == "Neu", "Drehen behält Eingaben im Formular")
    check(not errs, "keine JavaScript-Fehler " + str(errs))
    b.close()

TESTS = [test_startseite, test_offline, test_neu_anmelden, test_automatisch_anmelden, test_laempchen, test_brief_seiten, test_start_und_abgleich, test_eingang_und_speichern, test_doppelt, test_bekannte_datei_im_eingang, test_umsortieren, test_korrekturliste, test_auswertung_streng, test_angaben_in_drive, test_drive_ist_wahrheit, test_einstellungen, test_vorschau_und_karten, test_abgleich_ueber_aenderungen, test_index_nur_sicherung, test_pruefsumme, test_bedienung, test_expressive, test_google_texterkennung, test_alle_neu_lesen, test_drive_oeffnen, test_text_unsichtbar, test_vorgang, test_teilen, test_notizen, test_name_und_logo, test_neue_version, test_absender_schublade, test_querformat]

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--einzeln":  # Unterprozess: genau ein Test
        t = globals()[sys.argv[2]]
        with sync_playwright() as p:
            try: t(p)
            except Exception as e: check(False, t.__name__ + ": " + repr(e)[:200])
        sys.exit(1 if FAILS else 0)
    # Tests gleichzeitig in eigenen Prozessen (sie warten meist nur)
    import subprocess
    from concurrent.futures import ThreadPoolExecutor
    srv = serve(); names = sys.argv[1:] or [t.__name__ for t in TESTS]
    go = lambda n: subprocess.run([sys.executable, os.path.abspath(__file__), "--einzeln", n], capture_output=True, text=True)
    with ThreadPoolExecutor(4) as ex: res = list(ex.map(go, names))
    for r_ in res: print(r_.stdout + r_.stderr, end="")
    srv.shutdown(); bad = sum(r_.returncode != 0 for r_ in res)
    print("\n%s: %d Tests mit Fehlern" % ("FEHLGESCHLAGEN" if bad else "ALLES OK", bad))
    sys.exit(1 if bad else 0)

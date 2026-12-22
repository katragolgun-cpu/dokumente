/* Dokumente-App: Brief auswerten – nur Regeln, keine KI, alles auf dem Handy.
   parseLetter(text, ctx) -> {date, sender, subject, ref, amount, deadline, deadlineKind, deadlineEstimated, category, tags, summary}
   ctx: {today:"YYYY-MM-DD", categories:[{name, keywords:[..]}], senders:[..], tags:[..]} */
(function (root) {
  "use strict";

  const MONTHS = { januar: 1, jan: 1, jänner: 1, februar: 2, feb: 2, märz: 3, maerz: 3, marz: 3, mär: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6,
    juli: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12 };
  const NUMWORDS = { ein: 1, eine: 1, einen: 1, eines: 1, einem: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8,
    neun: 9, zehn: 10, elf: 11, zwölf: 12, zwoelf: 12, vierzehn: 14, einundzwanzig: 21, achtundzwanzig: 28, dreißig: 30, dreissig: 30 };

  const pad = n => String(n).padStart(2, "0");
  const iso = (y, m, d) => y + "-" + pad(m) + "-" + pad(d);
  const fold = s => String(s || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  const dfmt = s => { if (!s) return ""; const [y, m, d] = s.split("-"); return d + "." + m + "." + y; };

  function validDate(y, m, d) {
    if (y < 100) y += 2000;
    if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return null;
    return iso(y, m, d);
  }
  function addDays(isoStr, n) { const d = new Date(isoStr + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function addMonths(isoStr, n) {
    const [y, m, d] = isoStr.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, Math.min(d, last));
  }
  // Fällt das Fristende auf Samstag oder Sonntag, endet es am nächsten Werktag (§ 108 AO, § 193 BGB)
  function nextWorkday(isoStr) {
    let d = isoStr;
    for (let i = 0; i < 3; i++) { const wd = new Date(d + "T12:00:00Z").getUTCDay(); if (wd === 6 || wd === 0) d = addDays(d, 1); else break; }
    return d;
  }

  // Alle Datumsangaben in einer Zeile: 13.11.2026, 13. 11. 26, 13. November 2026, 1. Jan. 2026
  const RX_NUM = /(?<![\d.])(\d{1,2})\s?\.\s?(\d{1,2})\s?\.\s?(\d{4}|\d{2})(?![\d])/g;
  const RX_TXT = /(?<![\d])(\d{1,2})\.?\s*(januar|jänner|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember|jan|feb|mär|apr|jun|jul|aug|sept|sep|okt|nov|dez)\.?\s*(\d{4})/gi;
  function findDates(line) {
    const out = [];
    for (const m of line.matchAll(RX_NUM)) { const v = validDate(+m[3], +m[2], +m[1]); if (v) out.push({ iso: v, idx: m.index, len: m[0].length }); }
    for (const m of line.matchAll(RX_TXT)) { const v = validDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]); if (v) out.push({ iso: v, idx: m.index, len: m[0].length }); }
    return out.sort((a, b) => a.idx - b.idx);
  }

  function cleanLines(text) {
    return String(text || "").replace(/\r/g, "").split("\n").map(l => l.replace(/[ \t]+/g, " ").replace(/[|_]{2,}/g, " ").trim());
  }
  const SALUT = /^(sehr geehrte|sehr geehrter|liebe[rs]?\b|hallo\b|guten tag|moin\b|servus\b)/i;
  const CLOSE = /^(mit freundlichen gr|freundliche gr|viele gr|beste gr|herzliche gr|hochachtungsvoll|mit besten gr)/i;
  // Fußzeile: Register, Bank, Leitung – zählt nicht für Absender, Aktenzeichen, Betrag, Frist, Schlagwörter (seit v46)
  const FOOT = /(handelsregister|registergericht|\bhr\s?[ab]\b\s*\d|\bhr[ab]\s*\d|amtsgericht\s+[\wäöüß-]+\s*,?\s*hr|ust\.?[\s-]*id|umsatzsteuer-?id|\bvers\.?\s*steuer|swift|bankverbindung|bankleitzahl|\bblz\b|vorstand\s*:|vorstand\b.*\(vorsitz|aufsichtsrat|geschäftsführ|geschaftsfuhr|sitz der gesellschaft|gläubiger-?id|glaubiger-?id)/i;
  // Briefteil: ohne Fußzeilen; nach der Grußformel nur noch Fußzeilen-frei, für Betrag/Frist/Absender aber abgeschnitten
  // IBAN/BIC nur als Fußzeile, wenn die Zeile kein Satz ist (sonst z. B. „Der Rechnungsbetrag … wird vom Konto IBAN … eingezogen“)
  const isFoot = l => FOOT.test(l) || (/\biban\b|\bbic\b/i.test(l) && !/\b(wird|werden|bitte|überweisen|eingezogen|abgebucht|zahlen)\b/i.test(l));
  function splitLetter(nonEmpty) {
    const body = [], tail = [];
    let closed = false;
    for (const l of nonEmpty) {
      if (isFoot(l)) continue;
      if (!closed && CLOSE.test(l)) closed = true;
      (closed ? tail : body).push(l);
    }
    return { body, tail, all: body.concat(tail) };
  }

  /* ---------- Briefdatum ---------- */
  function findLetterDate(lines, today) {
    const max = today ? addDays(today, 7) : "2100-01-01";
    const cands = [];
    lines.slice(0, 40).forEach((l, i) => {
      for (const d of findDates(l)) {
        if (d.iso > max) continue;
        const before = fold(l.slice(Math.max(0, d.idx - 18), d.idx));
        const rest = l.replace(l.substr(d.idx, d.len), "").trim();
        let score = 10 - i * 0.2;
        if (/datum/.test(fold(l))) score += 8;
        if (!rest || /^[a-zäöüß\- ]{2,30},?\s*(den)?$/i.test(rest)) score += 6; // "Duisburg, 13.11.2026" oder nur Datum
        if (/(bis|vom|seit|ab|auf den|zum|frist|gueltig|faellig|zeitraum)\s*$/.test(before)) score -= 12;
        if (/(geb\.?|geboren)\s*(am)?\s*:?\s*$/.test(before)) score -= 30;
        cands.push({ iso: d.iso, score });
      }
    });
    if (!cands.length) {
      for (const l of lines) for (const d of findDates(l)) if (d.iso <= max) return d.iso;
      return null;
    }
    cands.sort((a, b) => b.score - a.score);
    return cands[0].iso;
  }

  /* ---------- Absender ---------- */
  const KNOWN = [
    [/Finanzamt\s+[A-ZÄÖÜ][a-zäöüß]+(?:-[A-ZÄÖÜ][a-zäöüß]+)?/, null, "Finanzamt/Steuern", "Finanzamt"],
    [/Hauptzollamt\s+[A-ZÄÖÜ][a-zäöüß-]+/, null, "Finanzamt/Steuern", "Hauptzollamt"],
    [/bundeszentralamt für steuern/i, "Bundeszentralamt für Steuern", "Finanzamt/Steuern", "Steuern"],
    [/gewoge/i, "GEWOGE Duisburg-Ruhrort eG", "Wohnen/Vermieter", "GEWOGE"],
    [/techem/i, "Techem", "Wohnen/Vermieter", "Techem"],
    [/\bista\b/i, "ista", "Wohnen/Vermieter", "ista"],
    [/Stadtwerke\s+[A-ZÄÖÜ][a-zäöüß-]+/, null, "Wohnen/Vermieter", "Stadtwerke"],
    [/wirtschaftsbetriebe duisburg/i, "Wirtschaftsbetriebe Duisburg", "Wohnen/Vermieter", "Abfall"],
    [/\baxa\b/i, "AXA", "Versicherung/Bank", "AXA"],
    [/allianz/i, "Allianz", "Versicherung/Bank", "Allianz"],
    [/\bhuk[- ]?coburg|\bhuk\b/i, "HUK-COBURG", "Versicherung/Bank", "HUK"],
    [/\bdevk\b/i, "DEVK", "Versicherung/Bank", "DEVK"],
    [/\bergo\b/i, "ERGO", "Versicherung/Bank", "ERGO"],
    [/Sparkasse\s+[A-ZÄÖÜ][a-zäöüß-]+/, null, "Versicherung/Bank", "Sparkasse"],
    [/Volksbank\s+[A-ZÄÖÜ][a-zäöüß-]+/, null, "Versicherung/Bank", "Volksbank"],
    [/\bing[- ]diba\b|\bing\b deutschland/i, "ING", "Versicherung/Bank", "ING"],
    [/commerzbank/i, "Commerzbank", "Versicherung/Bank", "Commerzbank"],
    [/postbank/i, "Postbank", "Versicherung/Bank", "Postbank"],
    [/deutsche bank/i, "Deutsche Bank", "Versicherung/Bank", "Deutsche Bank"],
    [/schufa/i, "SCHUFA", "Versicherung/Bank", "SCHUFA"],
    [/familienkasse/i, "Familienkasse", "Behörden/Sonstiges", "Kindergeld"],
    [/deutsche rentenversicherung/i, "Deutsche Rentenversicherung", "Behörden/Sonstiges", "Rente"],
    [/beitragsservice|ard zdf deutschlandradio/i, "ARD ZDF Deutschlandradio Beitragsservice", "Behörden/Sonstiges", "Rundfunkbeitrag"],
    [/bundesagentur für arbeit|jobcenter/i, null, "Behörden/Sonstiges", "Arbeitsagentur"],
    [/landesamt für besoldung|\blbv\b/i, "Landesamt für Besoldung und Versorgung NRW", "Behörden/Sonstiges", "Besoldung"],
    [/stadt duisburg/i, "Stadt Duisburg", "Behörden/Sonstiges", "Stadt"],
    [/Amtsgericht\s+[A-ZÄÖÜ][a-zäöüß-]+/, null, "Behörden/Sonstiges", "Gericht"],
    [/telekom/i, "Telekom", "Behörden/Sonstiges", "Telekom"],
    [/vodafone/i, "Vodafone", "Behörden/Sonstiges", "Vodafone"],
    [/\bo2\b|telefónica|telefonica/i, "O2", "Behörden/Sonstiges", "O2"],
    [/1\s?&\s?1/i, "1&1", "Behörden/Sonstiges", "1&1"],
    // Weitere häufige Absender (seit v46)
    [/\bvhv\b/i, "VHV Versicherung", "Versicherung/Bank", "VHV"],
    [/provinzial/i, "Provinzial Versicherung", "Versicherung/Bank", "Provinzial"],
    [/württembergische|wuerttembergische/i, "Württembergische", "Versicherung/Bank", "Württembergische"],
    [/\bverti\b/i, "Verti Versicherung", "Versicherung/Bank", "Verti"],
    [/\bdbv\b|deutsche beamtenversicherung/i, "DBV Deutsche Beamtenversicherung (AXA)", "Versicherung/Bank", "AXA"],
    [/wertgarantie/i, "WERTGARANTIE", "Versicherung/Bank", "Wertgarantie"],
    [/\blbs\b|landesbausparkasse/i, "LBS / Sparkasse", "Versicherung/Bank", "LBS"],
    [/\baok\b/i, "AOK", "Gesundheit", "AOK"],
    [/techniker krankenkasse|\btk\b krankenkasse/i, "Techniker Krankenkasse", "Gesundheit", "TK"],
    [/vivawest/i, "Vivawest", "Wohnen/Vermieter", "Vivawest"],
    [/vonovia/i, "Vonovia", "Wohnen/Vermieter", "Vonovia"],
    [/\becowo\b/i, "ecowo GmbH (WEG-Verwaltung)", "Wohnen/Vermieter", "ecowo"],
    [/\be\.on\b|\beon energie/i, "E.ON Energie Deutschland", "Wohnen/Vermieter", "E.ON"],
    [/immobilienscout|immoscout/i, "ImmobilienScout24", "Behörden/Sonstiges", "ImmoScout24"],
    [/check24/i, "CHECK24", "Versicherung/Bank", "CHECK24"],
    [/fair\s?parken/i, "Fair Parken", "Behörden/Sonstiges", "Fair Parken"],
    [/itzbund|informationstechnikzentrum bund/i, "ITZBund (Arbeitgeber)", "Behörden/Sonstiges", "ITZBund"],
    [/xxxlutz/i, "XXXLutz", "Behörden/Sonstiges", "XXXLutz"],
    [/\bikea\b/i, "IKEA", "Behörden/Sonstiges", "IKEA"],
    [/media\s?markt|media-saturn/i, "MediaMarkt", "Behörden/Sonstiges", "MediaMarkt"],
    [/anthropic/i, "Anthropic", "Behörden/Sonstiges", "Anthropic"]
  ];
  const ORG = /\b(gmbh|ag|eg|e\.\s?v\.|kg|mbh|ohg|gbr|se|amt|stadt|versicherung|bank|kasse|verwaltung|gemeinde|kreis|behörde|gericht|schule|kita|kindergarten|universität|genossenschaft|verband|zentrum|praxis|kanzlei|steuerberater)\b/i;
  const tidy = s => String(s || "").replace(/^[^A-Za-zÄÖÜäöüß0-9]+|[^A-Za-zÄÖÜäöüß0-9.)]+$/g, "").replace(/\s+/g, " ").trim();
  const titleCase = s => s.replace(/\b([a-zäöüß])([\wäöüß]*)/gi, (m, a, b) => a.toUpperCase() + b.toLowerCase());

  function findSender(lines, text, senders) {
    // Nur der Briefkopf (ohne Fußzeilen): bekannte Absender, dann eigene Absender, dann Zeile mit GmbH/Amt/…
    const headL = lines.slice(0, 25), head = headL.join("\n");
    for (const [rx, name, cat, tag] of KNOWN) {
      const m = head.match(rx);
      if (m) return { name: name || tidy(m[0]), category: cat, tag, sure: true };
    }
    const fh = fold(head);
    for (const s of senders || []) if (s && s.length >= 4 && fh.includes(fold(s))) return { name: s, category: null, tag: null, sure: true };
    for (const l of lines.slice(0, 15)) {
      if (l.length < 4 || l.length > 70 || SALUT.test(l) || /^(herrn?|frau|eheleute|familie)\b/i.test(l)) continue;
      if (ORG.test(l) && /[a-zäöüß]{3}/.test(l)) return { name: tidy(l.split(/\s[·•|]\s|,\s(?=\d{5})/)[0]).slice(0, 60), category: null, tag: null, sure: true };
    }
    const SKIP = /^(herrn?|frau|eheleute|familie|seite\s+\d|tel|fax|e-?mail|name\b|rechnungsadresse|lieferadresse|kunde|datum)\b|katrag/i;
    const first = lines.find(l => /[a-zäöüß]{3}/i.test(l) && l.length <= 60 && !SKIP.test(l) && (l.match(/[A-Za-zÄÖÜäöüß]/g) || []).length / l.length > 0.6);
    return first ? { name: tidy(first).slice(0, 60), category: null, tag: null, sure: false } : null;
  }

  /* ---------- Betreff ---------- */
  const SUBJ_KW = /(?<![a-zäöüß])(bescheid|rechnung|mahnung|zahlungserinnerung|erinnerung|abrechnung|mitteilung|änderung|aenderung|kündigung|vertrag|bestätigung|einladung|information|antrag|beitrag\w*|festsetzung|feststellung|anpassung|vertragsänderung|kontoauszug|jahresabrechnung|nachzahlung|erstattung|zahlungsaufforderung)(?![a-zäöüß])/i;
  const NOISE = /^(ihr|ihre|unser|unsere)?\s*(zeichen|nachricht|telefon|tel\.?|fax|e-?mail|datum|durchwahl|ansprechpartner|sachbearbeiter|seite|kundennummer|steuernummer|aktenzeichen|geschäftszeichen|vertrag-?nr|objekt|hinweis|zeitraum|bitte bei)\b/i;
  // Titelzeile eines Schreibens: kurze Zeile, die mit einer Dokumentart beginnt oder aus ihr besteht (seit v47)
  const TITLE = /^((\w+[- ])?(rechnung|gutschrift|mahnung|zahlungsaufforderung|zahlungserinnerung|bescheid|\w+bescheid|bescheinigung|\w+bescheinigung|abrechnung|\w+abrechnung|kontoauszug|vertrag|\w+vertrag|vertragsbestätigung|auftragsbestätigung|bestellbestätigung|bestätigung|kündigung\w*|kündigungsbestätigung|einladung|mitteilung|\w+mitteilung|benachrichtigung|information|merkblatt|esis|antrag|\w+antrag|urkunde|\w+urkunde|protokoll|\w+protokoll|gutachten|zusage|finanzierungszusage|beitragsrechnung|police|versicherungsschein|nachtrag|angebot|kostenvoranschlag|lieferschein|quittung|beleg|fatura|rückruf|\w+rückruf|vollmacht|\w+vollmacht|mandat|sepa-?\s?mandat|zahlungsauftrag|übergabeprotokoll|aufhebungsvertrag|wertfortschreibung)\b)/i;
  // Keine Betreff-Zeile: Adresse, Web, Kontakt, Zeichensalat, abgeschnittene Wortreste (seit v47)
  function badSubj(l) {
    if (!l || l.length < 4 || l.length > 120 || NOISE.test(l) || SALUT.test(l)) return true;
    if (/www\.|https?:|@|\b\d{5}\s+[A-ZÄÖÜ]|\bstr(\.|aße|asse)\s*\d|\bpostfach\b|^(herrn?|frau|eheleute|familie|an)\b/i.test(l)) return true;
    if (/^[a-zäöüß]/.test(l)) return true;
    const letters = (l.match(/[A-Za-zÄÖÜäöüß]/g) || []).length;
    if (letters / l.length < 0.55) return true;
    const w = l.split(/\s+/), okw = w.filter(x => /^[A-ZÄÖÜa-zäöüß][a-zäöüß.-]{1,}[,:)]?$|^[A-ZÄÖÜ0-9-]{2,}$|^\d[\d./-]*$|^[–&/+(]$/.test(x)).length;
    return okw / w.length < 0.6;
  }
  function findSubject(lines, ref) {
    for (const l of lines.slice(0, 60)) {
      const m = l.match(/^(betreff|betr\.|betrifft|bezug|betrf\.)\s*:?\s+(.{4,})$|^(betreff|betrifft|bezug)\s*:\s*(.{4,})$/i);
      if (m) return { text: tidy(m[2] || m[4]).slice(0, 120), sure: true };
    }
    const si = lines.findIndex((l, i) => i < 70 && SALUT.test(l));
    if (si > 0) {
      for (let i = si - 1; i >= Math.max(0, si - 6); i--) {
        const l = lines[i];
        if (!l || badSubj(l)) continue;
        const dates = findDates(l);
        if (dates.length && l.replace(/[\d.\s]/g, "").length < 12) continue;
        if (/^\d|\d{4,}\s*$/.test(l) && !SUBJ_KW.test(l)) continue;
        // Einzelne Wörter oder Namen („DUISBURG“, „Max Muster“) und ganze Sätze sind kein Betreff
        const ws = l.split(/\s+/);
        if (/\.$/.test(l) && ws.length >= 6 || /\b(Sie|Ihnen|wir|bitte|finden|erfolgen|wurden?)\b/.test(l)) continue;
        if (!SUBJ_KW.test(l) && !TITLE.test(l) && !(ws.length >= 3 && ws.some(x => /^[a-zäöüß]{2,}$/.test(x)))) continue;
        return { text: tidy(l).slice(0, 120), sure: true };
      }
    }
    // Titelzeile weiter oben, z. B. „Grundsteuerbescheid“, „Zahlungsaufforderung“, „ESIS-Merkblatt“
    for (const l of lines.slice(0, 45)) {
      if (!l || l.length > 70 || badSubj(l) || !TITLE.test(l)) continue;
      let t = tidy(l);
      if (/^(rechnung|kontoauszug|bescheid)$/i.test(t) && ref && /\d/.test(ref.value)) t += " " + ref.value;
      return { text: t.slice(0, 120), sure: true };
    }
    for (let i = 0; i < Math.min(lines.length, 45); i++) {
      const l = lines[i];
      if (!l || l.length > 110 || badSubj(l) || !SUBJ_KW.test(l)) continue;
      if (/\.$/.test(l) && l.split(/\s+/).length >= 6 || /\b(Sie|Ihnen|wir|bitte|finden|erfolgen|wurden?)\b/.test(l)) continue;
      let s = l;
      const km = l.match(SUBJ_KW);
      if (km && km.index > 0 && /\d{5}\s|str\.|straße|,/i.test(l.slice(0, km.index))) s = l.slice(km.index);
      if (s.length < 30) {
        for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
          const n = lines[j];
          if (!n) { if (s.length > l.length) break; else continue; }
          if (n.length > 45 || badSubj(n)) break;
          s += " " + n;
          if (s.length > 100) break;
        }
      }
      return { text: tidy(s).slice(0, 120), sure: false };
    }
    // Ersatz: Dokumentart aus dem Text, bei passender Nummer mit Nummer (z. B. „Rechnung 00204049083“)
    const all = lines.join(" ");
    const kind = (all.match(/(?<![a-zäöüß])(rechnung|mahnung|zahlungsaufforderung|bescheid|abrechnung|kontoauszug|vertragsbestätigung|bestellbestätigung|auftragsbestätigung|kündigungsbestätigung|vertrag|angebot)(?![a-zäöüß])/i) || [])[1];
    if (kind) {
      const k = kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase();
      return { text: ref && /rechnung|vertrag|bestell|auftrag|schaden|vorgang|kassenzeichen/i.test(ref.label) ? k + " " + ref.value : k, sure: false };
    }
    return null;
  }

  /* ---------- Aktenzeichen / Kundennummer ---------- */
  const REF_RX = /(aktenzeichen|az\.|geschäftszeichen|steuernummer|steuer-nr\.?|st\.-?nr\.?|kundennummer|kunden-nr\.?|vertragsnummer|vertrags-nr\.?|versicherungsnummer|vers\.-?nr\.?|mitgliedsnummer|rechnungsnummer|rechnungs-nr\.?|kassenzeichen|vorgangsnummer|mietvertragsnummer|objektnummer|beitragsnummer|kindergeldnummer|ihr zeichen|unser zeichen)\s*[:.]?\s*([A-Z0-9][A-Z0-9/.\- ]{2,30}[A-Z0-9])/i;
  function findRef(lines, fromTax) {
    for (const l of lines.slice(0, 80)) {
      const m = l.match(REF_RX);
      // Steuernummer nur bei Briefen vom Finanzamt; sonst ist es die des Absenders (seit v46)
      if (m && !fromTax && /^(steuer|st\.)/i.test(m[1])) continue;
      if (m && /\d/.test(m[2])) {
        const label = m[1].replace(/\.$/, "");
        const val = m[2].split(/\s{2,}|\s(?=[A-ZÄÖÜa-zäöü]{4,})/)[0].trim();
        return { label: label.charAt(0).toUpperCase() + label.slice(1).toLowerCase(), value: val };
      }
    }
    return null;
  }

  /* ---------- Betrag ---------- */
  const AMT_STRONG = /(zu zahlen|zahlbetrag|rechnungsbetrag|gesamtbetrag|endbetrag|nachzahlung|erstattung|erstattungsbetrag|guthaben|rückzahlung|offener betrag|fälliger betrag|bitte überweisen|abschlag|monatsbeitrag|jahresbeitrag|gesamtsumme)/i;
  const AMT_WEAK = /(\bbetrag\b|\bsumme\b|\bbeitrag\b|\bgesamt\b|\bmiete\b|in höhe von)/i;
  const MONEY = /(-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+,\d{2})\s*(€|eur\b|euro\b)?/gi;
  // Kleingedrucktes: keine Beträge daraus (seit v46)
  const AMT_BAD = /(mahnkosten|mahngebühr|mahngebuhr|mahnschreiben|je mahnung|pro mahnung|pauschal|freibetrag|pauschbetrag|anrechnungsfrei|werbungskosten|versandkosten|postalisch|porto|bis zu|höchstens|hochstens|maximal|mindestens|selbstbeteiligung|selbstbehalt)/i;
  function findAmount(lines) {
    let best = null;
    lines.forEach((l, i) => {
      if (AMT_BAD.test(l) || AMT_BAD.test(lines[i - 1] || "") && !/\d,\d{2}/.test(lines[i - 1] || "")) return;
      const strong = AMT_STRONG.test(l), weak = AMT_WEAK.test(l);
      if (!strong && !weak) return;
      const ms = [...l.matchAll(MONEY)];
      if (!ms.length) return;
      const hasCur = ms.some(m => m[2]) || /€|eur/i.test(l) || /€|eur/i.test(lines[i + 1] || "");
      if (!hasCur && !strong) return;
      const m = ms[ms.length - 1];
      const v = +m[1].replace(/\./g, "").replace(",", ".");
      if (!(Math.abs(v) > 0)) return;
      const score = (strong ? 10 : 3) - i * 0.01;
      if (!best || score > best.score) best = { value: Math.abs(v), score, sure: strong, kind: /erstattung|guthaben|rückzahlung/i.test(l) ? "Erstattung" : null };
    });
    return best;
  }

  /* ---------- Frist ---------- */
  function deadlineKind(ctx) {
    const c = fold(ctx);
    if (/einspruch|widerspruch|klage|rechtsbehelf/.test(c)) return /widerspruch/.test(c) ? "Widerspruch" : "Einspruch";
    if (/zahl|ueberweis|faellig|begleich|beitrag|betrag|rechnung|mahnung/.test(c)) return "Zahlung";
    if (/einreich|nachweis|unterlagen|vorleg|zurueck|antwort|melden|mitteil/.test(c)) return "Rückmeldung";
    if (/kuendig/.test(c)) return "Kündigung";
    if (/termin|vorsprache|einladung/.test(c)) return "Termin";
    return "Frist";
  }
  const DL_RX = /(bis\s+(?:spätestens\s+)?(?:zum|am)?|spätestens\s+(?:am|bis(?:\s+zum)?)?|fällig\s+(?:am|zum)|zahlbar\s+(?:bis|am)|frist\w*\s+(?:endet|läuft)\s+(?:am|ab)?|einzureichen\s+bis|bis\s+einschließlich|termin\s*:|zahlungsziel\s*:?|fälligkeit\s*:?|fällig\s*:?)\s*$/i;
  function findDeadline(lines, letterDate, today, relLines) {
    const text = (relLines || lines).join("\n");
    const floor = letterDate || (today ? addDays(today, -60) : "1990-01-01");
    const found = [];
    lines.forEach((l, i) => {
      for (const d of findDates(l)) {
        if (d.iso < floor) continue;
        const before = l.slice(Math.max(0, d.idx - 45), d.idx);
        if (/geb\.?\s*(am)?\s*:?\s*$|geboren\s*(am)?\s*:?\s*$/i.test(before)) continue;
        if (DL_RX.test(before)) {
          const ctx = (lines[i - 1] || "") + " " + l + " " + (lines[i + 1] || "");
          found.push({ date: d.iso, kind: deadlineKind(ctx), estimated: false });
        }
      }
    });
    // Relative Fristen: "innerhalb eines Monats", "Frist ... beträgt einen Monat", "innerhalb von 14 Tagen"
    const flat = text.replace(/\s+/g, " ");
    const rel = /(innerhalb\s+(?:von\s+)?|binnen\s+|frist[^.]{0,80}?beträgt\s+|frist\s+von\s+)(\d{1,3}|[a-zäöüß]+)\s+(tag|tage|tagen|woche|wochen|monat|monats|monaten)\b/gi;
    for (const m of flat.matchAll(rel)) {
      const n = /^\d+$/.test(m[2]) ? +m[2] : NUMWORDS[m[2].toLowerCase()];
      if (!n || !letterDate) continue;
      const ctx = flat.slice(Math.max(0, m.index - 160), m.index + 120);
      const kind = deadlineKind(ctx);
      // Bekanntgabe: bei Behördenbriefen gilt der Brief am 4. Tag nach Aufgabe zur Post als zugegangen (seit 2025), vorher 3. Tag
      const behoerde = /bekanntgabe|bekannt gegeben|bescheid|rechtsbehelf|einspruch|widerspruch/i.test(flat);
      const start = behoerde ? addDays(letterDate, /dritten tag/i.test(flat) ? 3 : 4) : letterDate;
      const unit = m[3].toLowerCase();
      let end = unit.startsWith("monat") ? addMonths(start, n) : addDays(start, unit.startsWith("woche") ? n * 7 : n);
      end = nextWorkday(end);
      found.push({ date: end, kind, estimated: true });
    }
    if (!found.length) return null;
    // Feste Frist vor geschätzter, sonst früheste
    found.sort((a, b) => (a.estimated - b.estimated) || a.date.localeCompare(b.date));
    const exact = found.filter(f => !f.estimated);
    const pick = exact.length ? exact.sort((a, b) => a.date.localeCompare(b.date))[0] : found[0];
    return pick;
  }

  /* ---------- Kategorie ---------- */
  function scoreCategory(text, categories, senderCat) {
    const ft = fold(text);
    let best = null;
    for (const c of categories || []) {
      let s = c.name === senderCat ? 6 : 0;
      for (const k of c.keywords || []) { const kk = fold(k).trim(); if (kk.length >= 3 && ft.includes(kk)) s += 1; }
      if (!best || s > best.s) best = { name: c.name, s };
    }
    if (!best || best.s === 0) { const fb = (categories || []).find(c => /sonstig/i.test(c.name)); return fb ? fb.name : (categories?.[0]?.name || null); }
    return best.name;
  }

  /* ---------- Schlagwörter ---------- */
  const TAG_RULES = [
    ["Bescheid", /\bbescheid\b/i], ["Rechnung", /\brechnung\b/i], ["Mahnung", /\bmahnung|zahlungserinnerung/i],
    ["Einspruch möglich", /rechtsbehelfsbelehrung|einspruch einleg|einspruch angefochten|widerspruch einleg|widerspruch erheben/i],
    ["Zahlung", /zu zahlen|bitte überweisen|zahlbetrag|zahlungsaufforderung|bitte zahlen/i],
    ["Erstattung", /erstattung|guthaben|rückzahlung/i], ["Grundsteuer", /grundsteuer/i], ["Einkommensteuer", /einkommensteuer/i],
    ["Kfz", /\bkfz\b|kraftfahrzeug|fahrzeug/i], ["Nebenkosten", /nebenkosten|betriebskosten/i], ["Heizkosten", /heizkosten|heizung/i],
    ["Miete", /\bmiete\b|mietvertrag|mieterhöhung/i], ["Vertrag", /\bvertrag\b|vertragsänderung/i], ["Kündigung", /kündigung/i],
    ["Beitrag", /beitragsanpassung|beitragserhöhung|\bbeitrag\b/i], ["Kindergeld", /kindergeld/i], ["Rente", /\brente\b|rentenversicherung/i],
    ["Kita", /\bkita\b|kindertagesstätte|kindergarten/i], ["Schule", /\bschule\b/i], ["Strom", /\bstrom\b/i], ["Gas", /\bgas\b|erdgas/i],
    ["Wasser", /\bwasser\b/i], ["Internet", /internetanschluss|internet-?tarif|mobilfunk|festnetz|\bdsl\b|kabelanschluss/i], ["Konto", /kontoauszug|girokonto/i],
    ["Kredit", /kredit|darlehen/i], ["Änderung", /(?<![a-zäöüß])änderung|anpassung|umstellung|umstellen|geändert/i], ["Termin", /\btermin\b|einladung/i],
    ["Wohnung", /wohnung|wohneigentum|wohnungseigentum/i], ["Versicherung", /versicherung/i]
  ];
  // Höchstens 5; Briefart zuerst (einmal genügt), Themen erst ab zwei Nennungen; nie Kategorie, Jahreszahl oder „Frist“ (seit v46)
  const TAG_TYPES = new Set(["Bescheid", "Rechnung", "Mahnung", "Einspruch möglich", "Zahlung", "Erstattung", "Kündigung", "Vertrag", "Grundsteuer", "Einkommensteuer", "Kindergeld"]);
  const MAX_TAGS = 5;
  function findTags(text, sender, deadline, known, categories) {
    const tags = [], cats = new Set((categories || []).map(c => fold(c.name || c)));
    const add = t => { if (!t || tags.length >= MAX_TAGS || /^\d{4}$/.test(t) || fold(t) === "frist" || cats.has(fold(t))) return;
      if (!tags.some(x => fold(x) === fold(t))) tags.push(t); };
    if (sender?.tag) add(sender.tag);
    const count = rx => (text.match(new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : rx.flags + "g")) || []).length;
    for (const [t, rx] of TAG_RULES) if (TAG_TYPES.has(t) && rx.test(text)) add(t);
    for (const [t, rx] of TAG_RULES) if (!TAG_TYPES.has(t) && count(rx) >= 2) add(t);
    const ft = " " + fold(text).replace(/[^a-z0-9]+/g, " ") + " ";
    for (const k of known || []) { const kk = fold(k).replace(/[^a-z0-9]+/g, " ").trim(); if (kk.length >= 4 && ft.includes(" " + kk + " ")) add(k); }
    return tags;
  }

  /* ---------- Kernsatz für die Kurzinfo ---------- */
  function keySentence(lines) {
    const si = lines.findIndex(l => SALUT.test(l));
    if (si < 0) return null;
    const body = lines.slice(si + 1, si + 25).join(" ").replace(/\s+/g, " ").replace(/-\s(?=[a-zäöü])/g, "");
    const sents = [];
    for (const s of body.split(/(?<=[.!?])\s+(?=[A-ZÄÖÜa-zäöü])/)) {
      const t = s.trim();
      if (/^(mit freundlichen|freundliche grüße|viele grüße)/i.test(t)) break;
      if (t.length >= 30) sents.push(t);
      if (sents.length >= 5) break;
    }
    // Zeichensalat verwerfen: zu wenig Wörter aus Buchstaben (seit v46)
    const clean = t => { const w = t.split(/\s+/), ok = w.filter(x => /^[(„"]?[A-Za-zÄÖÜäöüß][a-zäöüß-]*[.,:;!?)“"]?$/.test(x)).length; return w.length >= 5 && ok / w.length >= 0.75; };
    for (let i = sents.length - 1; i >= 0; i--) if (!clean(sents[i])) sents.splice(i, 1);
    if (!sents.length) return null;
    const key = sents.find(t => /teilen ihnen|mitteilen|informieren|bitten sie|erhalten sie|möchten wir|wir haben|hiermit|wird .* (erhöht|geändert|angepasst|umgestellt)/i.test(t)) || sents[0];
    const k2 = key.replace(/^(sehr geehrte[rs]?|liebe[rs]?|hallo|guten tag)\b[^,]{0,60},\s*/i, "");
    const t = k2.charAt(0).toUpperCase() + k2.slice(1);
    return t.length > 240 ? t.slice(0, 237).replace(/\s\S*$/, "") + " …" : t;
  }

  function eurStr(v) { return v.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " €"; }

  // Kurzinfo: ein sauberer Satz aus dem Brief, sonst „Betreff – Absender (Datum)“; Frist, Betrag und Aktenzeichen stehen in eigenen Feldern (seit v46)
  function buildSummary(r) {
    if (r.keySentence) return r.keySentence;
    const head = [r.subject, r.sender].filter(Boolean).join(" – ");
    return head ? head + (r.date ? " (" + dfmt(r.date) + ")" : "") : "";
  }

  function parseLetter(text, ctx = {}) {
    const lines = cleanLines(text);
    const nonEmpty = lines.filter(Boolean);
    const part = splitLetter(nonEmpty);
    const date = findLetterDate(part.all, ctx.today);
    const sender = findSender(part.all, part.all.join("\n"), ctx.senders);
    const fromTax = /finanzamt|zollamt|steuer/i.test(sender?.name || "");
    const ref = findRef(part.all, fromTax);
    const subj = findSubject(lines.filter(l => !l || !isFoot(l)), ref), subject = subj?.text || null;
    const amt = findAmount(part.body);
    const dl = findDeadline(part.body, date, ctx.today, part.all);
    const category = scoreCategory(part.all.join("\n"), ctx.categories, sender?.category);
    const tags = findTags(part.body.filter(l => !AMT_BAD.test(l)).join("\n"), sender, dl, ctx.tags, ctx.categories);
    const r = {
      date, sender: sender?.name || null, subject, ref, amount: amt ? amt.value : null, amountKind: amt?.kind || null,
      deadline: dl?.date || null, deadlineKind: dl?.kind || null, deadlineEstimated: !!dl?.estimated,
      category, tags, keySentence: keySentence(lines.filter(l => !l || !isFoot(l))),
      unsure: { subject: !!subj && !subj.sure, sender: !!sender && !sender.sure, amount: !!amt && !amt.sure, deadline: !!dl?.estimated }
    };
    r.summary = buildSummary(r);
    return r;
  }

  const api = { parseLetter, findDates, fold, addMonths, addDays, nextWorkday, buildSummary, eurStr, KNOWN_SENDERS: KNOWN };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Letter = api;
})(typeof self !== "undefined" ? self : this);

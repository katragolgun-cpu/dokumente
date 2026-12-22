// Erfassen, Ansicht, Löschen, Mehrfachauswahl, Teilen
"use strict";
/* ================= Erfassen ================= */
async function startCapture(){
  const r=await scanDocument("Brief erfassen");if(!r)return;
  openNew(r);
}
function knownTags(){const m=new Map();for(const d of live())for(const t of d.tags||[])m.set(fold(t),t);return [...m.values()]}
function knownSenders(){return [...new Set(live().map(d=>d.sender).filter(Boolean))]}
function blankDoc(){return {id:uid(),createdAt:new Date().toISOString(),updatedAt:null,letterDate:"",sender:"",subject:"",category:"",tags:[],summary:"",ref:"",refLabel:"",deadline:"",deadlineKind:"",status:"neu",text:"",pages:0}}
async function openNew(input,opt={}){
  const d=blankDoc();if(opt.category)d.category=opt.category;
  S.edit={mode:"new",doc:d,input,urls:[],auto:true,est:false,inbox:opt.inbox||null};
  // Datei vorbereiten: PDF für die Ablage, Vorschaubild
  let pdf=input.pdf||null,first=input.images?.[0]||null;
  if(!pdf&&input.file){pdf=input.file.type==="application/pdf"||/\.pdf$/i.test(input.file.name||"")?input.file:await toPdf(input.file);if(input.file.type?.startsWith("image/"))first=input.file}
  S.edit.pdf=pdf;d.pages=input.images?.length||1;
  const th=first?await makeThumb(first):await pdfThumb(pdf);
  S.edit.thumb=th;if(th){const u=URL.createObjectURL(th);S.edit.urls.push(u);S.edit.thumbUrl=u}
  drawEditor();
  runOcr(input);
}
function openEdit(d){S.edit={mode:"edit",doc:structuredClone(d),urls:[],auto:false};drawEditor()}
function drawEditor(){
  const E=S.edit,d=E.doc;
  const cats=catNames();if(d.category&&!cats.includes(d.category))cats.push(d.category);
  const sugg=knownTags().filter(t=>!(d.tags||[]).some(x=>fold(x)===fold(t))).slice(0,12);
  sheet(E.mode==="new"?"Neuer Brief":"Bearbeiten",`
    <div id="edStatus" class="status" style="margin-top:10px"></div>
    ${E.thumbUrl?`<div class="sec"><button type="button" class="zoomable" data-act="zoom" aria-label="Brief groß anzeigen"><img class="thumb" src="${E.thumbUrl}" alt="Erste Seite"><span class="zl"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M11 8v6M8 11h6"/></svg>${E.mode!=="new"&&d.driveId?"In Drive öffnen":"Vergrößern"}</span></button></div>`:E.mode==="new"&&(E.pdf||E.input?.images?.length)?`<div class="sec"><button type="button" class="btn" data-act="zoom">Brief ansehen</button></div>`:""}
    ${E.vgSug?`<div class="sec vgsug"><div><b>Gleiches Aktenzeichen</b> wie ${esc([E.vgSug.sender,dfmt(E.vgSug.letterDate)].filter(Boolean).join(", "))}${E.vgSug.vg?` (Vorgang „${esc(E.vgSug.vgName)}“)`:""}.</div>
      ${E.vgLink?`<div class="btnrow"><span class="status">Wird beim Speichern verknüpft.</span><button type="button" class="btn link" data-act="vgno">Doch nicht</button></div>`
        :`<div class="btnrow"><button type="button" class="btn primary" data-act="vgyes">Verknüpfen</button><button type="button" class="btn link" data-act="vgno">Nein</button></div>`}</div>`:""}
    <div class="sec"><h3>Kategorie</h3>
      <label class="f${d.category?"":" need"}">Art des Briefes<select id="f_cat">${d.category?"":`<option value="" selected>Bitte wählen</option>`}${cats.map(c=>`<option ${c===d.category?"selected":""}>${esc(c)}</option>`).join("")}<option value="__new">+ Neue Kategorie …</option></select></label>
      ${E.newCat?`<div class="newcat" style="margin-top:8px"><label class="f">Name<input id="ncName" placeholder="z. B. Kindergeld" autocomplete="off" enterkeyhint="done"></label><button type="button" class="btn primary" data-act="catnew">Anlegen</button></div>
      <div class="status">Wird als Ordner in „Dokumente“ in Google Drive angelegt.</div>`:""}</div>
    <div class="sec"><h3>Brief</h3><div class="grid2">
      ${field("Absender","f_sender",d.sender,"text","full",'list="dl_senders" autocomplete="off"')}
      ${field("Betreff","f_subject",d.subject,"text","full")}
      ${field("Briefdatum","f_date",d.letterDate,"date")}
      ${field("Aktenzeichen / Nummer","f_ref",d.ref,"text","","autocomplete=\"off\"")}
    </div>${E.unsure?.subject&&d.subject?`<div class="hint">Betreff nur ungefähr erkannt. Bitte prüfen.</div>`:""}${E.unsure?.sender&&d.sender?`<div class="hint">Absender nur aus der ersten Zeile erkannt. Bitte prüfen.</div>`:""}<datalist id="dl_senders">${knownSenders().map(s=>`<option value="${esc(s)}">`).join("")}</datalist></div>
    <div class="sec"><h3>Frist</h3><div class="grid2">
      ${field("Frist bis","f_deadline",d.deadline,"date")}
      ${field("Art der Frist","f_dlkind",d.deadlineKind,"text","",'list="dl_kinds" placeholder="z. B. Zahlung"')}
    </div><datalist id="dl_kinds">${["Zahlung","Einspruch","Widerspruch","Rückmeldung","Kündigung","Termin","Frist"].map(k=>`<option value="${k}">`).join("")}</datalist>
    ${E.est&&d.deadline?`<div class="hint">Frist aus „innerhalb eines Monats“ o. ä. berechnet. Bitte prüfen.</div>`:""}</div>
    <div class="sec"><details id="tagBox"${E.tagsOpen?" open":""}><summary><h3>Schlagwörter (${(d.tags||[]).length})</h3></summary>
      <div class="tagedit" id="tagEdit">${(d.tags||[]).map((t,i)=>`<span class="tag">${esc(t)}<button type="button" data-act="tagdel" data-i="${i}" aria-label="${esc(t)} entfernen">×</button></span>`).join("")}<input id="tagIn" placeholder="Schlagwort hinzufügen" enterkeyhint="done" autocomplete="off"></div>
      ${sugg.length?`<div class="sugg">${sugg.map(t=>`<button type="button" data-act="tagadd" data-t="${esc(t)}">+ ${esc(t)}</button>`).join("")}</div>`:""}</details></div>
    <div class="sec"><h3>Kurzinfo</h3><textarea id="f_summary" rows="5">${esc(d.summary)}</textarea>
      <div class="btnrow"><button type="button" class="btn link" data-act="resum">Kurzinfo neu aus den Feldern bilden</button></div></div>
    ${E.mode==="edit"?vgSection(d,true):""}
    ${E.mode==="new"?`<div class="sec"><h3>Notiz</h3>
      ${field("Notiz","f_note",E.note,"text","",'placeholder="z. B. Einspruch geschickt" maxlength="300"')}</div>`:""}
    <div class="sec"><details><summary class="status">Erkannter Text${d.text?` (${d.text.length} Zeichen)`:""}</summary>
      <textarea id="f_text" class="mono" rows="10" style="margin-top:8px">${esc(d.text)}</textarea>
      <div class="btnrow" style="margin-top:6px"><button type="button" class="btn" data-act="reparse">Felder neu aus dem Text lesen</button></div></details></div>
  `,`<button type="button" class="btn" data-act="cancel">Abbrechen</button><button type="button" class="btn primary" data-act="save">Speichern</button>`);
  $("#scrim").addEventListener("click",editorClick);
  $("#f_cat").addEventListener("change",e=>{readForm();E.newCat=e.target.value==="__new";drawEditor();if(E.newCat)$("#ncName")?.focus()});
  $("#ncName")?.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("[data-act=catnew]").click()}});
  $("#tagIn").addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===","){e.preventDefault();addTagFromInput()}});
  $("#tagIn").addEventListener("blur",()=>addTagFromInput());
  if(E.ocrBusy)setStatus(E.ocrMsg||"Text wird erkannt …");
}
function readForm(){
  const d=S.edit.doc,v=id=>$("#"+id)?.value??"";
  d.sender=v("f_sender").trim();d.subject=v("f_subject").trim();d.letterDate=v("f_date");{const c=v("f_cat");if(c!=="__new")d.category=c}
  d.ref=v("f_ref").trim();
  if(d.ref&&!d.refLabel)d.refLabel="Aktenzeichen";if(!d.ref)d.refLabel="";
  d.deadline=v("f_deadline");d.deadlineKind=v("f_dlkind").trim();d.summary=v("f_summary");S.edit.note=v("f_note").trim();S.edit.tagsOpen=!!$("#tagBox")?.open;
  if($("#f_text"))d.text=v("f_text");
}
function addTagFromInput(){
  const inp=$("#tagIn");if(!inp)return;const t=inp.value.replace(/,/g," ").trim();if(!t)return;
  readForm();const d=S.edit.doc;if(!d.tags.some(x=>fold(x)===fold(t)))d.tags.push(t);inp.value="";drawEditor();$("#tagIn")?.focus();
}
function summaryFromFields(d){
  return Letter.buildSummary({sender:d.sender,subject:d.subject,date:d.letterDate,keySentence:S.edit?.key||null,deadline:d.deadline||null,deadlineKind:d.deadlineKind||"Frist",
    deadlineEstimated:!!S.edit?.est&&!!d.deadline,ref:d.ref?{label:d.refLabel||"Aktenzeichen",value:d.ref}:null});
}
function applyParsed(p,force){
  const d=S.edit.doc,set=(k,v)=>{if(v!=null&&v!==""&&(force||!d[k]))d[k]=v};
  set("letterDate",p.date);set("sender",p.sender);set("subject",p.subject);
  if(p.ref){if(force||!d.ref){d.ref=p.ref.value;d.refLabel=p.ref.label}}
  if(p.deadline&&(force||!d.deadline)){d.deadline=p.deadline;d.deadlineKind=p.deadlineKind;S.edit.est=p.deadlineEstimated}
  for(const t of p.tags||[])if(!d.tags.some(x=>fold(x)===fold(t)))d.tags.push(t);
  S.edit.key=p.keySentence;S.edit.unsure={subject:!!p.unsure?.subject&&d.subject===p.subject,sender:!!p.unsure?.sender&&d.sender===p.sender};
  if(force||!d.summary)d.summary=p.summary;
}
function parseCtx(){return {today:today(),categories:S.settings.categories,senders:knownSenders(),tags:knownTags()}}
async function runOcr(input){
  const E=S.edit;E.ocrBusy=true;E.ocrMsg="Texterkennung startet … (beim ersten Mal etwas länger)";setStatus(E.ocrMsg);
  let text="";
  try{text=await readText(input)}catch(e){if(S.edit===E){E.ocrBusy=false;setStatus("Texterkennung nicht verfügbar (offline?). Bitte Felder selbst ausfüllen.",true)}return}
  if(S.edit!==E)return;
  E.ocrBusy=false;
  readForm();E.doc.text=text.trim();if(input.ocrSrc)E.doc.ocrSrc=input.ocrSrc;
  const p=Letter.parseLetter(text,parseCtx());applyParsed(p,false);
  const got=[p.sender&&"Absender",p.subject&&"Betreff",p.date&&"Datum",p.deadline&&"Frist",p.ref&&"Aktenzeichen"].filter(Boolean);
  drawEditor();
  setStatus(got.length?`Erkannt: ${got.join(", ")}. Bitte kurz prüfen.`:"Nichts sicher erkannt. Bitte Felder ausfüllen.");
  if(E.mode==="new"&&!E.vgSug){const m=refMatch(E.doc);if(m){E.vgSug=m;drawEditor();setStatus(got.length?`Erkannt: ${got.join(", ")}. Bitte kurz prüfen.`:"Nichts sicher erkannt. Bitte Felder ausfüllen.")}}
  const dup=findDuplicate(E.doc);if(dup)setStatus(`Achtung: Ein ähnlicher Brief ist schon gespeichert (${dup.sender||""}, ${dfmt(dup.letterDate)}).`,true);
}
// Ähnlicher Brief schon vorhanden: verwerfen, trotzdem speichern oder zurück zum Formular
function showDup(dup){
  const E=S.edit;
  sheet("Doppelter Brief?",`<div class="sec"><p style="margin:0"><b>Ähnlicher Brief schon vorhanden:</b></p>
    <p class="status" style="margin:6px 0 0">${esc([dup.sender,dfmt(dup.letterDate),dup.subject].filter(Boolean).join(" · "))}${dup.category?`<br>Kategorie: ${esc(dup.category)}`:""}</p></div>
    <div class="sec"><div class="optlist">
      <button type="button" class="btn danger" data-act="dupdrop">Scan verwerfen${E.inbox?" (Papierkorb)":""}</button>
      <button type="button" class="btn" data-act="dupsave">Trotzdem speichern</button>
      <button type="button" class="btn" data-act="dupback">Zurück</button></div></div>`,"");
  $("#scrim").addEventListener("click",async e=>{const b=e.target.closest("[data-act]");if(!b||S.edit!==E)return;
    if(b.dataset.act==="dupback")return drawEditor();
    if(b.dataset.act==="dupsave"){E.dupOk=true;drawEditor();return $("#scrim [data-act=save]")?.click()}
    if(b.dataset.act==="dupdrop"){
      if(E.inbox){S.trash.push({kind:"file",id:E.inbox.id});await dbPut("meta",{key:"trash",items:S.trash});
        S.inbox=S.inbox.filter(x=>x.id!==E.inbox.id);updateInboxN();scheduleSync()}
      closeSheet();toast(E.inbox?"Scan in den Papierkorb gelegt":"Brief verworfen")}});
}
function findDuplicate(d){return live().find(x=>x.id!==d.id&&x.letterDate&&x.letterDate===d.letterDate&&fold(x.sender)===fold(d.sender)&&(fold(x.subject)===fold(d.subject)||(x.ref&&x.ref===d.ref)))}
async function editorClick(e){
  const b=e.target.closest("[data-act]");if(!b)return;const E=S.edit;
  switch(b.dataset.act){
    case "zoom":return E.mode==="new"?openViewer(E.input?.images?.length?{images:E.input.images}:{blob:E.input?.file||E.pdf}):openDoc(E.doc);
    case "catnew":{readForm();b.disabled=true;
      try{setStatus("Kategorie wird angelegt …");E.doc.category=await createCategory($("#ncName").value);E.newCat=false;drawEditor();setStatus(`Kategorie „${E.doc.category}“ angelegt.`)}
      catch(err){b.disabled=false;if(err.code==="auth"){setStatus("Bitte neu bei Google anmelden.",true);return}setStatus(err.code?"Ordner in Drive konnte nicht angelegt werden.":err.message,true)}return}
    case "vglink":return linkFromEditor(E);
    case "vgfree":return unlinkFromEditor(E);
    case "vgren":return renameFromEditor(E);
    case "vgyes":readForm();E.vgLink=true;return drawEditor();
    case "vgno":readForm();if(E.vgLink)E.vgLink=false;else E.vgSug=null;return drawEditor();
    case "cancel":if(E.mode==="new"&&!confirm(E.inbox?"Abbrechen? Der Scan bleibt im Eingang.":"Brief verwerfen?"))return;closeSheet();return;
    case "tagdel":readForm();E.doc.tags.splice(+b.dataset.i,1);return drawEditor();
    case "tagadd":readForm();E.doc.tags.push(b.dataset.t);return drawEditor();
    case "resum":readForm();E.doc.summary=summaryFromFields(E.doc);return drawEditor();
    case "reparse":{readForm();const p=Letter.parseLetter(E.doc.text,parseCtx());applyParsed(p,true);drawEditor();setStatus("Felder aus dem Text neu gelesen.");return}
    case "save":{
      addTagFromInput();readForm();const d=E.doc;
      if(E.ocrBusy&&!confirm("Die Texterkennung läuft noch. Trotzdem speichern? Der Text fehlt dann für die Suche."))return;
      if(!d.sender&&!d.subject){setStatus("Bitte mindestens Absender oder Betreff angeben.",true);return}
      if(!d.category){setStatus("Bitte eine Kategorie wählen.",true);$("#f_cat")?.focus();return}
      if(d.deadline&&!d.deadlineKind)d.deadlineKind="Frist";
      if(E.mode==="new"&&!E.dupOk){const dup=findDuplicate(d)||(E.inbox?.md5Checksum&&live().find(x=>x.md5===E.inbox.md5Checksum));if(dup)return showDup(dup)}
      b.disabled=true;
      if(E.mode==="new"){
        if(E.note)d.notes=[{d:today(),t:E.note}];
        d.fileId=await storeFile(E.pdf,fileName(d));
        if(E.thumb)d.thumbId=await storeFile(E.thumb,"vorschau.jpg");
        if(E.inbox){const f=E.inbox;d.driveId=f.id;d.url=f.webViewLink||`https://drive.google.com/file/d/${f.id}/view`;d.folder=S.settings.driveInboxId;d.name=f.name;
          S.inbox=S.inbox.filter(x=>x.id!==f.id);updateInboxN()}
      }
      d.updatedAt=new Date().toISOString();
      if(E.vgLink&&E.vgSug){const o=S.docs.find(x=>x.id===E.vgSug.id);if(o){const v=o.vg?{id:o.vg,name:o.vgName}:{id:uid(),name:vgDefName(o)};
        if(!o.vg){o.vg=v.id;o.vgName=v.name;o.updatedAt=d.updatedAt;await dbPut("docs",o)}d.vg=v.id;d.vgName=v.name}}
      await dbPut("docs",d);
      const i=S.docs.findIndex(x=>x.id===d.id);if(i>=0)S.docs[i]=d;else S.docs.push(d);
      closeSheet();render();toast(E.mode==="new"?(d.vg&&E.vgLink?`Brief gespeichert, verknüpft mit „${d.vgName}“`:"Brief gespeichert"):"Gespeichert");scheduleSync();
      return;
    }
  }
}

/* ================= Notizen: Verlauf mit Datum, neueste oben (seit v54) ================= */
const NOTE_FULL="Kein Platz mehr für Notizen an diesem Brief. Bitte eine alte löschen oder kürzer schreiben.";
function notesHtml(d){
  return `<h3>Notizen</h3><div class="notein"><input id="noteIn" aria-label="Neue Notiz" placeholder="Neue Notiz" maxlength="300" enterkeyhint="done" autocomplete="off"><button type="button" class="btn primary" data-act="noteadd">Hinzufügen</button></div>
    ${(d.notes||[]).map((n,i)=>`<div class="note"><button type="button" class="nt" data-act="noteedit" data-i="${i}" aria-label="Notiz ändern: ${esc(n.t)}"><small>${n.d?dfmt(n.d):"Ohne Datum"}</small>${esc(n.t)}</button><button type="button" class="nx" data-act="notedel" data-i="${i}" aria-label="Notiz löschen">×</button></div>`).join("")}`;
}
async function saveNotes(id,notes){
  const d=S.docs.find(x=>x.id===id);if(!d)return false;
  if(notes.length>(d.notes||[]).length||JSON.stringify(notes).length>JSON.stringify(d.notes||[]).length)if(!notesFit(notes)){toast(NOTE_FULL);return false}
  d.notes=notes;d.updatedAt=new Date().toISOString();await dbPut("docs",d);
  if(S.edit?.mode==="view"&&S.edit.id===id&&$("#notes")){const t=$("#noteIn")?.value||"";$("#notes").innerHTML=notesHtml(d);$("#noteIn").value=t}
  scheduleSync();return true;
}
const notesOf=id=>S.docs.find(x=>x.id===id)?.notes||[];
async function noteAdd(id){
  const inp=$("#noteIn"),t=inp.value.replace(/\s+/g," ").trim();if(!t)return inp.focus();
  inp.value="";if(!await saveNotes(id,[{d:today(),t},...notesOf(id)])&&$("#noteIn"))$("#noteIn").value=t;
}
async function noteEdit(id,i){
  const l=notesOf(id),n=l[i];if(!n)return;
  const t=(prompt("Notiz ändern",n.t)||"").replace(/\s+/g," ").trim().slice(0,300);if(!t||t===n.t)return;
  await saveNotes(id,l.map((x,k)=>k===i?{...x,t}:x));
}
async function noteDel(id,i){
  const l=notesOf(id),n=l[i];if(!n)return;
  if(await saveNotes(id,l.filter((_,k)=>k!==i)))toast("Notiz gelöscht",{label:"Rückgängig",fn:()=>{const c=[...notesOf(id)];c.splice(Math.min(i,c.length),0,n);saveNotes(id,c)}});
}

/* ================= Ansicht ================= */
async function openView(id){
  const d=S.docs.find(x=>x.id===id);if(!d)return;
  S.edit={mode:"view",id,urls:[]};
  const u=await thumbUrl(d);if(S.edit?.id!==id)return;// inzwischen geschlossen
  const kv=[["Briefdatum",dfmt(d.letterDate)],["Kategorie",d.category],[d.refLabel||"Aktenzeichen",d.ref],
    ["Frist",d.deadline?`${dfmt(d.deadline)} (${esc(d.deadlineKind||"Frist")})`:""],["Seiten",d.pages||""],
    ["Ablage",d.driveId?`<a href="${esc(d.url)}" target="_blank" rel="noopener">Google Drive</a> · ${esc(d.category)} / ${esc(docDate(d).slice(0,4))}`:(S.settings.driveLinked?"wird hochgeladen …":"nur auf diesem Handy")]]
    .filter(([,v])=>v!==""&&v!=null);
  sheet(d.sender||"Dokument",`
    <div class="sec hero"><div class="snd">${esc(d.sender||"")}</div><div class="sbj">${esc(d.subject||"Ohne Betreff")}</div>
      ${(d.tags||[]).length?`<details class="tagbox"><summary><h3>Schlagwörter (${d.tags.length})</h3></summary><div class="btnrow" style="gap:6px">${d.tags.map(t=>`<button type="button" class="tag" style="border:0" data-act="tagsearch" data-t="${esc(t)}">${esc(t)}</button>`).join("")}</div></details>`:""}</div>
    ${d.vg?vgSection(d):""}
    ${d.summary?`<div class="sec"><h3>Kurzinfo</h3><div class="summary">${esc(d.summary)}</div></div>`:""}
    <div class="sec"><div class="kv">${kv.map(([k,v])=>`<span class="k">${esc(k)}</span><span class="v${k==="Frist"?" em":""}">${k==="Ablage"||k==="Frist"?v:esc(v)}</span>`).join("")}</div></div>
    <div class="sec" id="notes">${notesHtml(d)}</div>
    ${(d.attachments||[]).length?`<div class="sec"><h3>Weitere Anhänge</h3>${d.attachments.map(a=>`<a class="btn link" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.name)}</a>`).join("")}</div>`:""}
    ${u?`<div class="sec"><button type="button" class="zoomable" data-act="open" aria-label="Dokument öffnen"><img class="thumb" src="${u}" alt="Erste Seite"><span class="zl"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M11 8v6M8 11h6"/></svg>${d.driveId?"In Drive öffnen":"Vergrößern"}</span></button></div>`:""}
    ${d.text?`<div class="sec"><details><summary class="status">Erkannter Text</summary><div class="rtext">${tidyHtml(d.text,"rtx")}</div><div class="btnrow" style="margin-top:8px"><button type="button" class="btn" data-act="copytext">Text kopieren</button></div></details></div>`:""}
    <div class="sec"><div class="btnrow"><button type="button" class="btn danger" data-act="del">Löschen</button></div></div>
    <nav class="ftb" id="viewBar" aria-label="Aktionen"><button type="button" class="main" data-act="open"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg><span>Öffnen</span></button><button type="button" class="favb${d.fav?" on":""}" data-act="fav" aria-pressed="${!!d.fav}">${ICON_STAR}<span>Favorit</span></button><button type="button" data-act="share"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg><span>Teilen</span></button><button type="button" data-act="edit"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg><span>Bearbeiten</span></button></nav>
  `,BTN_X);
  // Werkzeugleiste weicht beim Herunterscrollen aus und kommt beim Hochscrollen zurück
  {const sh=$("#scrim .sheet"),bar=$("#viewBar");let y=sh.scrollTop;sh.addEventListener("scroll",()=>{const ny=sh.scrollTop;if(Math.abs(ny-y)<6)return;bar.classList.toggle("away",ny>y&&ny+sh.clientHeight<sh.scrollHeight-8);y=ny},{passive:true})}
  $("#notes").addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.id==="noteIn"){e.preventDefault();noteAdd(d.id)}});
  $("#scrim").addEventListener("click",async e=>{
    const b=e.target.closest("[data-act]");if(!b)return;
    switch(b.dataset.act){
      case "noteadd":return noteAdd(d.id);
      case "noteedit":return noteEdit(d.id,+b.dataset.i);
      case "notedel":return noteDel(d.id,+b.dataset.i);
      case "close":return closeSheet();
      case "open":return openDoc(d);
      case "share":return shareDoc(d);
      case "copytext":return copyText(tidyJoin(tidyText(d.text)));
      case "fav":return toggleFav(d.id,()=>{if(S.edit?.mode==="view"&&S.edit.id===d.id)openView(d.id)});
      case "edit":return openEdit(d);
      case "vgopen":return openView(b.dataset.id);
      case "tagsearch":closeSheet();$("#q").value=b.dataset.t;$("#qClear").hidden=false;S.q=b.dataset.t;return render();
      case "del":{
        if(!confirm("Dokument löschen? Die Datei in Google Drive kommt in den Papierkorb."))return;
        await deleteDocs([d]);
        closeSheet();render();toast("Gelöscht");scheduleSync();return;
      }
    }
  });
}

/* ================= Löschen (einzeln und mehrere) ================= */
async function deleteDocs(list){
  const now=new Date().toISOString(),ids=new Set(list.map(d=>d.id));
  for(const d of list){
    S.deleted[d.id]=now;
    if(d.driveId)S.trash.push({kind:"file",id:d.driveId});for(const a of d.attachments||[])if(a.driveId)S.trash.push({kind:"file",id:a.driveId});if(d.calId)S.trash.push({kind:"cal",id:d.calId});
    await dbDel("docs",d.id);
    for(const fid of [d.fileId,d.thumbId])if(fid)await dbDel("files",fid).catch(()=>{});
  }
  await dbPut("meta",{key:"deleted",items:S.deleted});
  await dbPut("meta",{key:"trash",items:S.trash});
  S.docs=S.docs.filter(x=>!ids.has(x.id));
}

/* ================= Mehrfachauswahl ================= */
function startSel(id){
  if(S.sel)return;S.sel=new Set(id?[id]:[]);
  try{navigator.vibrate?.(25)}catch{}
  try{history.pushState({sel:1},"")}catch{}
  document.body.classList.add("selmode");render();
}
function endSel(fromPop){
  if(!S.sel)return;S.sel=null;document.body.classList.remove("selmode");render();
  if(!fromPop&&history.state?.sel)history.back();
}
function toggleSel(id){if(!S.sel)return;if(S.sel.has(id))S.sel.delete(id);else S.sel.add(id);render()}
function selDocs(){return S.sel?live().filter(d=>S.sel.has(d.id)):[]}
function updateSelBar(){
  const bar=$("#selBar"),on=!!S.sel;bar.hidden=!on;if(!on)return;
  const n=S.sel.size;$("#selCount").textContent=`${n} ausgewählt`;
  const allOn=S.shown.length>0&&S.shown.every(id=>S.sel.has(id));
  $("#selAll").textContent=allOn?"Keine":"Alle";
  bar.querySelectorAll(".selacts .btn").forEach(b=>b.disabled=!n);
}
const nBriefe=n=>`${n} Brief${n===1?"":"e"}`;
$("#selBar").addEventListener("click",async e=>{
  const b=e.target.closest("[data-sel]");if(!b||!S.sel)return;
  switch(b.dataset.sel){
    case "cancel":return endSel();
    case "all":{const allOn=S.shown.every(id=>S.sel.has(id));S.shown.forEach(id=>allOn?S.sel.delete(id):S.sel.add(id));return render()}
    case "fav":return bulkFav();
    case "cat":return bulkCategory();
    case "link":return bulkLink();
    case "share":return bulkShare();
    case "del":{
      const list=selDocs();if(!list.length)return;
      if(!confirm(`${nBriefe(list.length)} löschen? Die Dateien in Google Drive kommen in den Papierkorb.`))return;
      await deleteDocs(list);endSel();render();toast(`${nBriefe(list.length)} gelöscht`);scheduleSync();return;
    }
  }
});
async function bulkApply(fn,msg){
  const list=selDocs(),now=new Date().toISOString();
  for(const d of list){fn(d);d.updatedAt=now;await dbPut("docs",d)}
  closeSheet();endSel();render();toast(msg(list.length));scheduleSync();
}
// Alle schon Favorit: Stern entfernen, sonst alle markieren
function bulkFav(){const on=!selDocs().every(d=>d.fav);return bulkApply(d=>{d.fav=on},k=>`${nBriefe(k)}: ${on?"als Favorit markiert":"Favorit entfernt"}`)}
function bulkCategory(){
  const n=S.sel.size;
  chooseCategory(`Kategorie für ${nBriefe(n)}`,c=>bulkApply(d=>{d.category=c},k=>`${nBriefe(k)} nach „${c}“ verschoben`),
    S.settings.driveLinked?"Die PDFs werden in Google Drive in den passenden Ordner verschoben.":"");
}
/* ================= Vorgänge: zusammengehörige Briefe (Rechnung, Mahnung, Antwort …) ================= */
function vgDefName(d){return [d.sender,d.subject].filter(Boolean).join(" ").slice(0,60)||"Vorgang"}
function vgList(){const m=new Map();for(const d of live())if(d.vg){const v=m.get(d.vg)||{id:d.vg,name:d.vgName||"Vorgang",docs:[]};v.docs.push(d);m.set(d.vg,v)}
  return [...m.values()].sort((a,b)=>Math.max(...b.docs.map(x=>+new Date(docDate(x))))-Math.max(...a.docs.map(x=>+new Date(docDate(x)))))}
async function setVg(list,id,name){const now=new Date().toISOString();for(const d of list){d.vg=id;d.vgName=id?name:"";d.updatedAt=now;await dbPut("docs",d)}render();scheduleSync()}
// Gleiches Aktenzeichen (mind. 4 Zeichen, ohne Leerzeichen und Satzzeichen verglichen)
function refMatch(d){const k=fold(d.ref||"").replace(/[^a-z0-9]/g,"");if(k.length<4)return null;
  return live().filter(x=>x.id!==d.id&&fold(x.ref||"").replace(/[^a-z0-9]/g,"")===k).sort((a,b)=>docDate(b).localeCompare(docDate(a)))[0]||null}
const vgLine=x=>esc([dfmt(x.letterDate),x.sender,x.subject].filter(Boolean).join(" · "));
// Ansicht zeigt nur, was verknüpft ist; ändern geht im Formular (edit, seit v54)
function vgSection(d,edit){
  if(!d.vg)return edit?`<div class="sec"><h3>Vorgang</h3><div class="btnrow"><button type="button" class="btn" data-act="vglink">Mit anderem Brief verknüpfen</button></div></div>`:"";
  const all=live().filter(x=>x.vg===d.vg).sort((a,b)=>docDate(a).localeCompare(docDate(b)));
  if(edit)return `<div class="sec"><h3>Vorgang</h3><div>${esc(d.vgName||"Vorgang")} <span class="status">(${all.length} Briefe)</span></div>
    <div class="btnrow"><button type="button" class="btn" data-act="vglink">Brief hinzufügen</button><button type="button" class="btn link" data-act="vgren">Umbenennen</button><button type="button" class="btn link" data-act="vgfree">Lösen</button></div></div>`;
  return `<div class="sec"><details class="vgbox"><summary>${ICON_LINK}<span class="vgt">${esc(d.vgName||"Vorgang")}</span><span class="c">${all.length} Briefe</span></summary><div class="optlist vglist">${all.map(x=>x.id===d.id
      ?`<div class="vgme">${vgLine(x)}<small>dieser Brief</small></div>`
      :`<button type="button" class="btn catbtn" data-act="vgopen" data-id="${x.id}">${vgLine(x)}</button>`).join("")}</div></details></div>`;
}
// Auswahl: bestehender Vorgang, anderer Brief (Suche) oder neuer Vorgang
function chooseVorgang(title,{exclude,letters,defName},onPick){
  const back=S.edit;S.edit={mode:"vg",urls:[]};
  const vgs=vgList();
  const draw=q=>{const f=fold(q||"");
    const v=vgs.filter(x=>!f||fold(x.name).includes(f)).slice(0,20);
    const l=letters?live().filter(x=>!exclude.has(x.id)&&(!f||matchQ(x,q))).sort((a,b)=>docDate(b).localeCompare(docDate(a))).slice(0,30):[];
    $("#vgRes").innerHTML=(v.length?`<h3>Vorgänge</h3><div class="optlist">${v.map(x=>`<button type="button" class="btn catbtn" data-act="pickvg" data-id="${esc(x.id)}">${esc(x.name)}<span class="c">${x.docs.length}</span></button>`).join("")}</div>`:"")
      +(l.length?`<h3 style="margin-top:12px">Briefe</h3><div class="optlist">${l.map(x=>`<button type="button" class="btn catbtn" data-act="pickdoc" data-id="${x.id}">${vgLine(x)}</button>`).join("")}</div>`:"")
      +(!v.length&&!l.length?`<div class="status">Nichts gefunden.</div>`:"")};
  sheet(title,`<div class="sec"><label class="f">${letters?"Brief oder Vorgang suchen":"Vorgang suchen"}<input id="vgQ" autocomplete="off" enterkeyhint="search"></label><div id="vgRes" style="margin-top:10px"></div></div>
    <div class="sec"><h3>Neuer Vorgang</h3><div class="newcat"><label class="f">Name<input id="vgName" value="${esc(defName)}" autocomplete="off" enterkeyhint="done"></label><button type="button" class="btn primary" data-act="newvg">Anlegen</button></div></div>`,
    `<button type="button" class="btn" data-act="close">Abbrechen</button>`);
  draw("");$("#vgQ").addEventListener("input",e=>draw(e.target.value));
  $("#scrim").addEventListener("click",async e=>{const b=e.target.closest("[data-act]");if(!b||b.disabled)return;
    if(b.dataset.act==="close"){closeSheet();if(back?.mode==="edit")backToEditor(back);return}
    if(b.dataset.act==="pickvg"){const v=vgs.find(x=>x.id===b.dataset.id);return onPick({id:v.id,name:v.name})}
    if(b.dataset.act==="pickdoc"){const o=S.docs.find(x=>x.id===b.dataset.id);return onPick(o.vg?{id:o.vg,name:o.vgName}:{id:uid(),name:vgDefName(o),with:o})}
    if(b.dataset.act==="newvg"){const n=$("#vgName").value.trim();if(!n)return $("#vgName").focus();return onPick({id:uid(),name:n})}});
}
// Vorgang im Formular ändern: gilt sofort (betrifft mehrere Briefe), übrige Eingaben im Formular bleiben stehen
function backToEditor(E,msg){
  const o=S.docs.find(x=>x.id===E.doc.id);if(o){E.doc.vg=o.vg||"";E.doc.vgName=o.vgName||""}
  S.edit=E;drawEditor();if(msg)toast(msg);
}
function linkFromEditor(E){
  readForm();const d=S.docs.find(x=>x.id===E.doc.id);if(!d)return;
  chooseVorgang("Verknüpfen",{exclude:new Set(live().filter(x=>x.id===d.id||(d.vg&&x.vg===d.vg)).map(x=>x.id)),letters:true,defName:vgDefName(d)},async v=>{
    // Hat der Brief schon einen Vorgang, kommen alle Briefe dieses Vorgangs mit
    const list=[...(d.vg?live().filter(x=>x.vg===d.vg):[d]),...(v.with?[v.with]:[])];
    const name=d.vg&&v.with?d.vgName:v.name,id=d.vg&&v.with?d.vg:v.id;
    await setVg(list,id,name);backToEditor(E,`Verknüpft: „${name}“`)});
}
async function unlinkFromEditor(E){
  const d=S.docs.find(x=>x.id===E.doc.id);if(!d?.vg||!confirm(`Brief aus dem Vorgang „${d.vgName}“ lösen?`))return;
  readForm();const vg=d.vg;await setVg([d],"","");
  const rest=live().filter(x=>x.vg===vg);if(rest.length===1)await setVg(rest,"","");
  backToEditor(E,"Aus dem Vorgang gelöst");
}
async function renameFromEditor(E){
  const d=S.docs.find(x=>x.id===E.doc.id);if(!d?.vg)return;
  const n=(prompt("Name des Vorgangs",d.vgName)||"").trim();if(!n||n===d.vgName)return;
  readForm();await setVg(live().filter(x=>x.vg===d.vg),d.vg,n);backToEditor(E,"Vorgang umbenannt");
}
function bulkLink(){
  const list=selDocs();if(!list.length)return;
  const first=[...list].sort((a,b)=>docDate(a).localeCompare(docDate(b)))[0];
  chooseVorgang(`${nBriefe(list.length)} verknüpfen`,{exclude:new Set(),letters:false,defName:first.vgName||vgDefName(first)},async v=>{
    // Briefe aus anderen Vorgängen wechseln komplett in den gewählten
    await setVg(list,v.id,v.name);closeSheet();endSel();toast(`${nBriefe(list.length)} im Vorgang „${v.name}“`)});
}
/* ---- Teilen: einzelne PDFs oder ein zusammengefasstes PDF (wird auf dem Handy erzeugt) ---- */
const PDFLIB="https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
async function mergePdfs(blobs){
  await loadLib(PDFLIB,()=>!!window.PDFLib);
  const out=await PDFLib.PDFDocument.create();
  for(const b of blobs){
    const pdf=(b.type||"").startsWith("image/")?await toPdf(b):b;
    const src=await PDFLib.PDFDocument.load(await pdf.arrayBuffer(),{ignoreEncryption:true});
    (await out.copyPages(src,src.getPageIndices())).forEach(p=>out.addPage(p));
  }
  return new Blob([await out.save()],{type:"application/pdf"});
}
async function shareFiles(files,title){
  if(navigator.canShare?.({files})){await navigator.share({files,title});return}
  for(const f of files){const u=URL.createObjectURL(f);const a=document.createElement("a");a.href=u;a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),5000)}
}
function bulkShare(){
  const list=selDocs().sort((a,b)=>docDate(a).localeCompare(docDate(b))),n=list.length;if(!n)return;
  S.edit={mode:"bulk",urls:[]};let ready=null;
  sheet(`${nBriefe(n)} teilen`,`<div class="sec"><div class="optlist">
      <button type="button" class="btn" data-act="mode" data-m="single">Einzelne PDFs<small>Jeder Brief bleibt eine eigene Datei.</small></button>
      <button type="button" class="btn" data-act="mode" data-m="merge">Ein zusammengefasstes PDF<small>Alle Briefe hintereinander, nach Datum sortiert.</small></button>
    </div><div id="edStatus" class="status"></div>
    <div class="btnrow" id="shareGoRow" hidden><button type="button" class="btn primary" data-act="go">Jetzt teilen</button></div></div>`,
    `<button type="button" class="btn" data-act="close">Abbrechen</button>`);
  const go=async()=>{
    try{await shareFiles(ready.files,ready.title);closeSheet();endSel();if(ready.miss)toast(`${ready.miss} Datei${ready.miss===1?"":"en"} nicht verfügbar und ausgelassen`)}
    catch(err){if(err?.name==="AbortError")return;$("#shareGoRow").hidden=false;setStatus("Bereit. Tippe auf „Jetzt teilen“.")}
  };
  $("#scrim").addEventListener("click",async e=>{const b=e.target.closest("[data-act]");if(!b)return;
    if(b.dataset.act==="close")return closeSheet();
    if(b.dataset.act==="go"&&ready)return go();
    if(b.dataset.act!=="mode"||S.edit?.busy)return;
    S.edit.busy=true;$("#shareGoRow").hidden=true;ready=null;
    $("#scrim").querySelectorAll("[data-act=mode]").forEach(x=>x.disabled=true);
    try{
      const blobs=[],used=new Set(),files=[];let miss=0;
      for(let i=0;i<n;i++){
        setStatus(`Datei ${i+1} von ${n} wird geladen …`);
        const bl=await docBlob(list[i]).catch(()=>null);if(!bl){miss++;continue}
        blobs.push({d:list[i],bl});
      }
      if(!blobs.length){setStatus("Keine der Dateien ist verfügbar. Sie sind nicht auf diesem Handy und Google Drive ist nicht verbunden.",true);return}
      if(b.dataset.m==="merge"){
        setStatus("PDF wird zusammengefasst …");
        const m=await mergePdfs(blobs.map(x=>x.bl));
        files.push(new File([m],`Dokumente_${today()}_${blobs.length}_Briefe.pdf`,{type:"application/pdf"}));
      }else for(const {d,bl} of blobs){
        let name=d.name||fileName(d),k=2;while(used.has(name))name=name.replace(/(_\d+)?\.pdf$/i,`_${k++}.pdf`);used.add(name);
        files.push(new File([bl],name,{type:bl.type||"application/pdf"}));
      }
      ready={files,title:nBriefe(blobs.length),miss};
      setStatus(miss?`${miss} Datei${miss===1?"":"en"} nicht verfügbar und ausgelassen.`:"",!!miss);
      await go();
    }catch(err){setStatus(b.dataset.m==="merge"?"Zusammenfassen nicht möglich (offline?). Einzelne PDFs gehen weiterhin.":"Teilen nicht möglich.",true)}
    finally{if(S.edit)S.edit.busy=false;$("#scrim")?.querySelectorAll("[data-act=mode]").forEach(x=>x.disabled=false)}
  });
}
window.addEventListener("popstate",()=>{if(S.sel&&!history.state?.sel)endSel(true)});

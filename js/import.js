// Teilen-Menü, Fortschrittszeile, Umsortieren
"use strict";
/* ================= Dateien von außen: Teilen-Menü und „Öffnen mit“ ================= */
async function takeShared(){
  history.replaceState(null,"",location.pathname);
  try{const c=await caches.open("share-inbox");const key=new URL("shared-file",location.origin+location.pathname).href;
    const r=await c.match(key);if(!r)return;const b=await r.blob();await c.delete(key);
    takeIncoming(new File([b],decodeURIComponent(r.headers.get("x-name")||"Dokument"),{type:b.type||r.headers.get("content-type")||""}))}catch{toast("Die geteilte Datei konnte nicht gelesen werden.")}
}
async function takeIncoming(f){while(!S.loaded)await new Promise(r=>setTimeout(r,100));if(S.edit)closeSheet();
  if(isImg(f)){const pr=scanDocument("Brief erfassen");scanLoad(f);const r=await pr;if(r)openNew(r);return}
  openNew({file:f})}
if("launchQueue" in window)launchQueue.setConsumer(async p=>{if(p.files?.length){try{takeIncoming(await p.files[0].getFile())}catch{}}});

/* ================= Fortschrittszeile (z. B. „Angaben in Drive speichern“) ================= */
function importStatus(t){const b=$("#importBar");if(!b)return;b.hidden=!t;b.textContent=t||""}

/* ================= Umsortieren per Liste (dokumente-umsortieren.json, von Claude) ================= */
const RESORT_NAME="dokumente-umsortieren.json";
async function checkResort(){
  if(G.resortAsked||G.resortBusy||!tokenValid()||!hasDriveFull()||S.edit)return;G.resortBusy=true;
  let fileId,data;
  try{const r=await (await gfetch(`${API}?q=${q(`name='${RESORT_NAME}' and trashed=false`)}&fields=files(id)`)).json();
    fileId=r.files?.[0]?.id;if(!fileId)return;data=await (await gfetch(`${API}/${fileId}?alt=media`)).json()}
  catch(e){glog("Umsortier-Liste nicht lesbar: "+(e?.message||e));return}
  finally{G.resortBusy=false}
  G.resortAsked=true;if(S.edit)return void(G.resortAsked=false);
  const byDrive=new Map(live().filter(d=>d.driveId).map(d=>[d.driveId,d]));
  const moves=(data.moves||[]).map(m=>({d:byDrive.get(m.driveId),c:String(m.category||"").trim()})).filter(m=>m.d&&m.c&&m.d.category!==m.c);
  const tids=[...new Set(data.trash||[])],trash=tids.map(id=>byDrive.get(id)).filter(Boolean);
  // Dateien ohne Brief in der App (z. B. doppelte Kopie): nur die Datei in den Drive-Papierkorb
  const orphans=tids.filter(id=>!byDrive.has(id)&&!live().some(d=>(d.attachments||[]).some(a=>a.driveId===id)));
  const done=async()=>{try{await gfetch(`${API}/${fileId}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:`dokumente-umsortieren-erledigt-${today()}.json`})})}catch{}};
  const miss=(data.moves||[]).length+tids.length-moves.length-trash.length-orphans.length;
  if(!moves.length&&!trash.length&&!orphans.length){glog("Umsortier-Liste: nichts zu tun");return done()}
  S.edit={mode:"resort",urls:[]};
  const cats=[...new Set(moves.map(m=>m.c))].sort((a,b)=>a.localeCompare(b,"de"));
  sheet("Umsortieren",`<div id="edStatus" class="status" style="margin-top:10px"></div>
    <div class="sec"><p style="margin:0"><b>${nBriefe(moves.length)} verschieben${trash.length?`, ${nBriefe(trash.length)} in den Papierkorb`:""}${orphans.length?`, ${orphans.length} doppelte Datei${orphans.length===1?"":"en"} in den Papierkorb`:""}.</b> Ausführen?</p>
    ${data.note?`<p class="status">${esc(data.note)}</p>`:""}</div>
    <div class="sec"><h3>Ziele</h3><div class="status">${cats.map(c=>`${esc(c)}: ${moves.filter(m=>m.c===c).length}`).join("<br>")}</div>
    ${trash.length?`<h3 style="margin-top:12px">Papierkorb</h3><div class="status">${trash.map(d=>esc(`${dfmt(d.letterDate)} ${d.sender} – ${d.subject}`)).join("<br>")}</div>`:""}
    ${miss>0?`<div class="status">${miss} Einträge der Liste passen nicht (schon erledigt oder Brief nicht gefunden).</div>`:""}</div>`,
    `<button type="button" class="btn" data-act="later">Später</button><button type="button" class="btn primary" data-act="run">Ausführen</button>`);
  $("#scrim").addEventListener("click",async e=>{const b=e.target.closest("[data-act]");if(!b||b.disabled)return;
    if(b.dataset.act==="later")return closeSheet();
    if(b.dataset.act!=="run")return;
    $("#scrim").querySelectorAll("button").forEach(x=>x.disabled=true);setStatus("Wird ausgeführt …");
    try{
      const nm={};for(const c of [...new Set([...(data.categories||[]),...cats])])nm[c]=await createCategory(c);
      const now=new Date().toISOString();
      for(const m of moves){m.d.category=nm[m.c]||m.c;m.d.updatedAt=now;await dbPut("docs",m.d)}
      if(trash.length)await deleteDocs(trash);
      if(orphans.length){for(const id of orphans)S.trash.push({kind:"file",id});await dbPut("meta",{key:"trash",items:S.trash})}
      await done();glog(`Umsortiert: ${moves.length} verschoben, ${trash.length} gelöscht`);
      closeSheet();render();toast(`${nBriefe(moves.length)} umsortiert. Drive wird abgeglichen.`);scheduleSync();
    }catch(err){if(err.code==="auth"){closeSheet();return connectDrive(true)}setStatus("Umsortieren fehlgeschlagen. Bitte später erneut öffnen.",true);G.resortAsked=false;
      $("#scrim").querySelectorAll("button").forEach(x=>x.disabled=false)}
  });
}

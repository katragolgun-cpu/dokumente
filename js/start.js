// Start
"use strict";
/* ================= Neue Version (v66) ================= */
// Beim Öffnen und Zurückkehren nachsehen, ob online eine neuere Version liegt; dann Hinweis mit Knopf „Laden“
const versNr=v=>+String(v).replace(/\D/g,"")||0;
async function checkVersion(){
  if(!navigator.onLine||!$("#neuBar").hidden||Date.now()-(checkVersion.at||0)<30000)return;checkVersion.at=Date.now();
  try{const r=await fetch("sw.js?pruefen="+Date.now(),{cache:"no-store"});if(!r.ok)return;
    const m=(await r.text()).match(/VERSION\s*=\s*"(v\d+)"/);if(m&&versNr(m[1])>versNr(APP_VERSION))$("#neuBar").hidden=false}catch{}
}
async function loadVersion(){
  const b=$("#btnNeu");b.disabled=true;b.textContent="Wird geladen …";
  try{ // erst den neuen Service Worker fertig einrichten lassen (höchstens 10 Sekunden), dann neu laden
    const reg=await navigator.serviceWorker?.getRegistration();
    if(reg){const fertig=new Promise(z=>navigator.serviceWorker.addEventListener("controllerchange",z,{once:true}));
      await reg.update();if(reg.installing||reg.waiting)await Promise.race([fertig,new Promise(z=>setTimeout(z,10000))])}
  }catch{}
  HIST.leave=true;location.reload();
}
$("#btnNeu").addEventListener("click",loadVersion);
/* ================= Start ================= */
(async()=>{
  try{localStorage.removeItem("ansicht")}catch{} // Umschalter aus v57
  try{if(history.state)history.replaceState(null,"")}catch{}
  window.__startRan=true;window.__stage="Anzeige vorbereiten";
  render();
  try{
    window.__stage="Einstellungen aus dem Speicher lesen";const st=await dbGet("meta","settings");if(st){const {key,...rest}=st;S.settings={...DEFAULT_SETTINGS,...rest}}
    window.__stage="Briefe aus dem Speicher lesen";S.docs=await dbAll("docs");
    for(const d of S.docs)if(cleanDoc(d))await dbPut("docs",d);
    const del=await dbGet("meta","deleted");S.deleted=del?.items||{};
    const tq=await dbGet("meta","trash");S.trash=tq?.items||[];
  }catch(err){$("#list").innerHTML=`<div class="empty">Speicher nicht verfügbar. Bitte die App nicht im privaten Modus öffnen.</div>`;return}
  window.__stage="Liste anzeigen";S.loaded=true;render();updateChip();window.__stage="fertig";
  if(new URLSearchParams(location.search).has("share"))takeShared();
  if(AUTH?.token&&!S.settings.driveLinked){S.settings.driveLinked=true;await dbPut("meta",{key:"settings",...S.settings});updateChip()}
  if(AUTH?.error&&AUTH.auto){ // automatisch hat es nicht geklappt: niemanden ungefragt auf die Google-Seite schicken
    try{localStorage.setItem("gauto","aus")}catch{}G.err="auth";updateChip();
    toast("Google braucht eine neue Anmeldung. Tippe in den Einstellungen auf „Jetzt abgleichen“.");
  }else if(AUTH?.error){
    if(AUTH.silent&&/interaction_required|login_required|consent_required|account_selection_required/.test(AUTH.error))return connectDrive(false);
    toast(AUTH.error==="access_denied"?"Anmeldung abgebrochen":"Anmeldung bei Google fehlgeschlagen ("+AUTH.error+")");
  }
  if(AUTH?.token&&!AUTH.auto)toast("Mit Google Drive verbunden");
  // Teilen fortsetzen, das wegen abgelaufener Anmeldung unterbrochen wurde
  {const t=takePendingShare(),d=t&&AUTH?.token&&live().find(x=>x.id===t.id);if(d)openView(d.id).then(()=>t.view||shareDoc(d,true))}
  if(S.settings.driveLinked&&tokenValid())syncNow();
  document.addEventListener("visibilitychange",async()=>{
    if(document.visibilityState!=="visible")return;
    try{const t=JSON.parse(localStorage.getItem("gtok")||"null");if(t&&t.exp>Date.now()&&t.token!==G.token){G.token=t.token;G.exp=t.exp}}catch{}
    updateChip();render();checkVersion();
    if(S.settings.driveLinked&&tokenValid()&&(G.dirty||!G.last||Date.now()-G.last>60000))syncNow();
    else autoLogin();
  });
  try{await navigator.storage?.persist?.()}catch{}
  if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js").catch(()=>{});
  checkVersion();
  if(!AUTH?.error&&!new URLSearchParams(location.search).has("share"))autoLogin();
})();

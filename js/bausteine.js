// Bausteine, Qualität der Texterkennung, Großansicht
"use strict";
/* ================= Bausteine ================= */
function closeSheet(){if(S.edit?.urls)S.edit.urls.forEach(u=>URL.revokeObjectURL(u));S.edit=null;$("#sheetHost").innerHTML="";setThema();setTimeout(histSync,60)}
/* Zurück-Taste des Handys schließt das offene Fenster: beim Öffnen kommt ein Eintrag {fenster} in den Verlauf, histSync räumt ihn nach dem Schließen weg */
// leave: Weiterleitung zu Google läuft; ein history.back() würde sie abbrechen (Fehler in v57/v58)
const HIST={own:false,leave:false};
window.addEventListener("pageshow",()=>{HIST.leave=false});
const winOpen=()=>!!$("#scrim");
function histOpen(){if(!history.state?.fenster)try{history.pushState({fenster:1},"")}catch{}}
function histSync(){const st=history.state||{};if(!HIST.own&&!HIST.leave&&(st.fenster&&!winOpen()||st.sel&&!S.sel)){HIST.own=true;history.back()}}
window.addEventListener("popstate",()=>{
  if(HIST.own){HIST.own=false;if(winOpen())histOpen();else histSync();return}
  if(V.open||history.state?.viewer||history.state?.fenster&&winOpen())return;
  if(!winOpen())return histSync();
  if($("#ang")&&!$("#ang").hidden){showAng(false);return histOpen()} // erst die Angaben zu, dann der Brief
  if(S.edit?.mode==="edit"||S.edit?.mode==="new"){histOpen();return toast("Zum Schließen oben auf das X tippen")} // Eingaben nicht verlieren
  if(S.edit?.zur){histOpen();return S.edit.zur()} // Brief aus der Absender-Schublade: zurück dorthin (v69)
  closeSheet()});
// opt: sub = zweite Zeile im Kopf, left = Element links im Kopf, full = ganzer Bildschirm
function sheet(title,body,headBtns,opt={}){
  // Fenster ist schon offen: Inhalt tauschen, nicht noch einmal hochfahren; läuft das Hochfahren noch, geht es an derselben Stelle weiter
  const again=!!$("#scrim"),t=performance.now();if(!again)sheet.at=t;const ms=Math.round(t-sheet.at),run=again&&ms<550;
  $("#sheetHost").innerHTML=`<div class="scrim${again&&!run?" still":""}${opt.full?" full":""}" id="scrim"${run?` style="animation-delay:-${ms}ms"`:""}><div class="sheet"${run?` style="animation-delay:-${ms}ms"`:""} role="dialog" aria-modal="true" aria-label="${esc(title)}">
   <div class="sheet-head">${opt.left||""}<div class="ht"><h2>${esc(title)}</h2>${opt.sub?`<div class="hsub">${esc(opt.sub)}</div>`:""}</div><div class="btnrow">${headBtns}</div></div>${body}</div></div>`;
  $("#scrim").addEventListener("click",e=>{if(e.target.id==="scrim"&&S.edit?.mode!=="new")closeSheet()});
  histOpen();
}
// Statuszeile; bei laufender Arbeit („…“ oder „%“) mit gewellter Fortschrittsanzeige
function wavySvg(pct){const w=300,a=3,wl=20;let d=`M0 7`;const end=pct==null?w+40:Math.max(0,Math.min(1,pct))*w;
  for(let x=0;x<=end;x+=2)d+=` L${x} ${(7+a*Math.sin(x/wl*2*Math.PI)).toFixed(2)}`;
  return `<svg class="wavy" viewBox="0 0 ${w} 14" preserveAspectRatio="none" aria-hidden="true">${pct==null?"":`<path class="track" d="M${end+8} 7H${w}" stroke-width="4" stroke-linecap="round"/>`}<path class="${pct==null?"wave":""}" d="${d}" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>`}
function setStatus(msg,err){const s=$("#edStatus");if(!s)return;s.className="status"+(err?" err":"");
  const busy=!err&&/…|%/.test(msg||""),m=/(\d+)\s*%/.exec(msg||"");
  s.innerHTML=(busy?wavySvg(m?+m[1]/100:null):"")+esc(msg||"")}
function field(label,id,val,type="text",cls="",extra=""){
  return `<label class="f ${cls}">${label}<input id="${id}" type="${type}" value="${esc(val??"")}" ${extra}></label>`;
}
async function storeFile(blob,name){const id=uid();await dbPut("files",{id,blob,name,type:blob.type});return id}
async function makeThumb(img){
  try{const bmp=await createImageBitmap(img);const sc=Math.min(1,560/Math.max(bmp.width,bmp.height));
    const cv=document.createElement("canvas");cv.width=Math.round(bmp.width*sc);cv.height=Math.round(bmp.height*sc);
    const g=cv.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,cv.width,cv.height);g.drawImage(bmp,0,0,cv.width,cv.height);
    return await new Promise(r=>cv.toBlob(r,"image/jpeg",0.7));}catch{return null}
}
async function pdfThumb(file){
  try{await loadLib(PDFJS,()=>!!window.pdfjsLib);
    pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
    const pdf=await pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;const page=await pdf.getPage(1);
    const vp0=page.getViewport({scale:1}),vp=page.getViewport({scale:700/Math.max(vp0.width,vp0.height)});
    const cv=document.createElement("canvas");cv.width=vp.width;cv.height=vp.height;await page.render({canvasContext:cv.getContext("2d"),viewport:vp}).promise;
    return await new Promise(r=>cv.toBlob(r,"image/jpeg",0.7));}catch{return null}
}
async function openLocalFile(d){
  const f=d.fileId&&await dbGet("files",d.fileId);
  if(f){const u=URL.createObjectURL(f.blob);window.open(u,"_blank");setTimeout(()=>URL.revokeObjectURL(u),60000);return}
  if(d.url){window.open(d.url,"_blank");return}
  toast("Datei ist auf diesem Gerät nicht vorhanden.");
}
// Einen Brief teilen: Datei vom Handy oder aus Drive; ist die Google-Anmeldung abgelaufen, neu anmelden und danach weitermachen (start.js)
const SHARE_KEY="gshare";
function shareLogin(d,view){ // view: nur den Brief wieder öffnen, nicht teilen
  try{localStorage.setItem(SHARE_KEY,JSON.stringify({id:d.id,at:Date.now(),view:!!view}))}catch{}
  toast("Google-Anmeldung wird erneuert …");connectDrive(true);
}
function takePendingShare(){
  try{const t=JSON.parse(localStorage.getItem(SHARE_KEY)||"null");localStorage.removeItem(SHARE_KEY);return t&&Date.now()-t.at<300000?t:null}catch{return null}
}
async function shareDoc(d,again){
  if(shareDoc.busy)return;shareDoc.busy=true;
  try{
    let blob=(d.fileId&&await dbGet("files",d.fileId).catch(()=>null))?.blob;
    if(!blob){
      if(!d.driveId)return toast("Die Datei fehlt auf diesem Handy und liegt noch nicht in Drive.");
      if(!navigator.onLine)return toast("Keine Internetverbindung.");
      const login=()=>again?toast("Anmeldung bei Google fehlgeschlagen."):shareLogin(d);// nach der Rückkehr nicht noch einmal anmelden
      if(!tokenValid())return login();
      toast("Brief wird geladen …");
      try{blob=await (await gfetch(`${API}/${d.driveId}?alt=media`)).blob()}
      catch(e){if(e?.code==="auth")return login();
        return toast(e?.code==="gone"?"Die Datei ist in Drive nicht mehr vorhanden.":"Der Brief konnte nicht aus Drive geladen werden.")}
    }
    const file=new File([blob],d.name||fileName(d),{type:"application/pdf"}),title=d.subject||"Dokument";
    try{await shareFiles([file],title)}
    catch(err){if(err?.name==="AbortError")return;
      // Android erlaubt das Teilen-Menü nur kurz nach dem Antippen: dann noch einmal antippen lassen
      if(err?.name==="NotAllowedError")return shareReady(d,file,title);
      toast("Teilen nicht möglich.")}
  }finally{shareDoc.busy=false}
}
function shareReady(d,file,title){
  S.edit={mode:"share",id:d.id,urls:[]};
  sheet("Brief teilen",`<div class="sec"><div class="status">Der Brief ist geladen: ${esc(d.subject||d.sender||"Dokument")}</div><div id="edStatus" class="status"></div>
    <div class="btnrow"><button type="button" class="btn primary" data-act="go">Jetzt teilen</button></div></div>`,BTN_X);
  $("#scrim").addEventListener("click",async e=>{const b=e.target.closest("[data-act]");if(!b)return;
    if(b.dataset.act==="close")return closeSheet();
    if(b.dataset.act!=="go")return;
    try{await shareFiles([file],title);openView(d.id)}catch(err){if(err?.name!=="AbortError")setStatus("Teilen nicht möglich.",true)}});
}

const isImg=f=>/^image\//.test(f.type||"")||/\.(png|jpe?g|webp|heic|gif|bmp)$/i.test(f.name||"");
/* ================= Großansicht (Vorschau beim Verarbeiten und Briefe nur auf dem Handy; gespeicherte Briefe öffnen in Drive) ================= */
const V={zoom:1,urls:[],open:false,pages:[]};
async function docBlob(d){
  const f=d.fileId&&await dbGet("files",d.fileId).catch(()=>null);if(f?.blob)return f.blob;
  if(d.driveId)return await driveBlob(d.driveId);
  return null;
}
async function viewerPages(src,onPage){
  let b=src.blob;
  if(src.images?.length)return src.images;
  if(src.doc)b=await docBlob(src.doc);
  if(!b)return [];
  if(b.type?.startsWith("image/"))return [b];
  await loadLib(PDFJS,()=>!!window.pdfjsLib);
  pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  const pdf=await pdfjsLib.getDocument({data:new Uint8Array(await b.arrayBuffer())}).promise;const out=[];
  for(let i=1;i<=Math.min(pdf.numPages,30);i++){
    const page=await pdf.getPage(i),vp0=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(3,1800/vp0.width)});
    const cv=document.createElement("canvas");cv.width=Math.round(vp.width);cv.height=Math.round(vp.height);
    const g=cv.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,cv.width,cv.height);
    await page.render({canvasContext:g,viewport:vp}).promise;
    const blob=await new Promise(r=>cv.toBlob(r,"image/jpeg",0.88));out.push(blob);onPage?.(blob,i,pdf.numPages);
  }
  return out;
}
function closeViewer(fromPop){
  if(!V.open)return;V.open=false;V.urls.forEach(u=>URL.revokeObjectURL(u));V.urls=[];$("#viewerHost").innerHTML="";
  if(!fromPop&&history.state?.viewer)history.back();
}
function viewerZoom(z,keepCenter=true){
  const sc=$("#vScroll");if(!sc)return;
  const old=V.zoom;z=Math.max(1,Math.min(5,Math.round(z*4)/4));if(z===old)return;
  const cx=(sc.scrollLeft+sc.clientWidth/2)/sc.scrollWidth,cy=(sc.scrollTop+sc.clientHeight/2)/sc.scrollHeight;
  V.zoom=z;applyZoom();
  if(keepCenter){sc.scrollLeft=cx*sc.scrollWidth-sc.clientWidth/2;sc.scrollTop=cy*sc.scrollHeight-sc.clientHeight/2}
}
function applyZoom(){
  const sc=$("#vScroll");if(!sc)return;const w=sc.clientWidth-20;
  sc.querySelectorAll(".vpages img").forEach(im=>im.style.width=Math.round(w*V.zoom)+"px");
  const pc=$("#vPct");if(pc)pc.textContent=Math.round(V.zoom*100)+" %";
}
// Gespeicherten Brief in Google Drive öffnen (dort Text markierbar); ohne Drive-Datei die Großansicht der App
function driveUrl(u){let m="";try{m=localStorage.getItem("gmail")||""}catch{}
  return m?u+(u.includes("?")?"&":"?")+"authuser="+encodeURIComponent(m):u}
function openDoc(d){
  if(d.driveId&&d.url){window.open(driveUrl(d.url),"_blank");return}
  return openViewer({doc:d});
}
async function openViewer(src){
  if(src.doc&&!src.doc.fileId&&!src.doc.driveId&&src.doc.url){window.open(src.doc.url,"_blank");return}
  V.zoom=1;V.open=true;V.pages=[];
  $("#viewerHost").innerHTML=`<div class="vw" role="dialog" aria-modal="true" aria-label="Großansicht">
    <div class="vbar"><button type="button" class="btn" data-v="close">Schließen</button>
      <div class="btnrow" style="align-items:center;gap:6px"><button type="button" class="btn" data-v="out" aria-label="Verkleinern">−</button><span class="pct" id="vPct">100 %</span><button type="button" class="btn" data-v="in" aria-label="Vergrößern">+</button></div></div>
    <div class="vscroll" id="vScroll"><div class="vpages" id="vPages"><div class="vmsg">Wird geladen …</div></div></div></div>`;
  try{history.pushState({viewer:1},"")}catch{}
  const host=$("#viewerHost");
  host.querySelector(".vbar").addEventListener("click",e=>{const b=e.target.closest("[data-v]");if(!b)return;
    if(b.dataset.v==="close")return closeViewer();if(b.dataset.v==="in")return viewerZoom(V.zoom+0.5);if(b.dataset.v==="out")return viewerZoom(V.zoom-0.5)});
  // Doppeltippen: Stelle vergrößern bzw. zurück auf ganze Breite
  $("#vScroll").addEventListener("dblclick",e=>{const img=e.target.closest("img");if(!img)return;
    const sc=$("#vScroll"),r=img.getBoundingClientRect(),fx=(e.clientX-r.left)/r.width,fy=(e.clientY-r.top)/r.height,top=img.offsetTop;
    const z=V.zoom>1?1:2.5;V.zoom=z;applyZoom();
    if(z>1){sc.scrollLeft=fx*img.offsetWidth+img.offsetLeft-sc.clientWidth/2;sc.scrollTop=img.offsetTop+fy*img.offsetHeight-sc.clientHeight/2}else sc.scrollTop=top-10});
  const box=$("#vPages");let first=true;
  const add=blob=>{if(!V.open)return;if(first){box.innerHTML="";first=false}const u=URL.createObjectURL(blob);V.urls.push(u);
    const pg=document.createElement("div");pg.className="vpg";const im=new Image();im.src=u;im.alt="Seite";im.onload=applyZoom;pg.appendChild(im);box.appendChild(pg);V.pages.push({blob,pg,im});applyZoom()};
  try{
    const pages=await viewerPages(src,add);
    if(!V.open)return;
    if(first){if(pages.length)pages.forEach(add);else box.innerHTML=`<div class="vmsg">Die Datei ist auf diesem Gerät nicht vorhanden${src.doc?.driveId?" und Google Drive ist gerade nicht erreichbar":""}.</div>`}
  }catch{if(V.open)box.innerHTML=`<div class="vmsg">Anzeige nicht möglich (offline?).</div>`}
}
window.addEventListener("popstate",()=>{if(V.open)closeViewer(true)});
window.addEventListener("resize",()=>{if(V.open)applyZoom()});

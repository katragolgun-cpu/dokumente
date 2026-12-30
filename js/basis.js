// Speicher, Zustand, Suche, Liste, Gruppierung, Filter
"use strict";
// Muss zu VERSION in sw.js passen (Test prüft das); wird unter Einstellungen angezeigt
const APP_VERSION="v69";
/* ================= Speicher (IndexedDB, nur auf diesem Gerät) ================= */
const DB_NAME="dokumente",DB_VER=1;
let _db;
function idb(){
  if(_db)return Promise.resolve(_db);
  return new Promise((res,rej)=>{
    const r=indexedDB.open(DB_NAME,DB_VER);
    r.onupgradeneeded=()=>{const d=r.result;
      if(!d.objectStoreNames.contains("docs"))d.createObjectStore("docs",{keyPath:"id"});
      if(!d.objectStoreNames.contains("files"))d.createObjectStore("files",{keyPath:"id"});
      if(!d.objectStoreNames.contains("meta"))d.createObjectStore("meta",{keyPath:"key"});};
    r.onsuccess=()=>{_db=r.result;res(_db)};r.onerror=()=>rej(r.error);
  });
}
async function tx(store,mode,fn){
  const d=await idb();
  return new Promise((res,rej)=>{const t=d.transaction(store,mode);const s=t.objectStore(store);let out;
    const r=fn(s);if(r&&"onsuccess" in r)r.onsuccess=()=>out=r.result;
    t.oncomplete=()=>res(out);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error)});
}
const dbAll=s=>tx(s,"readonly",st=>st.getAll());
const dbGet=(s,k)=>tx(s,"readonly",st=>st.get(k));
const dbPut=(s,v)=>tx(s,"readwrite",st=>st.put(v));
const dbDel=(s,k)=>tx(s,"readwrite",st=>st.delete(k));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);

/* ================= Zustand ================= */
const DEFAULT_CATEGORIES=[
  {name:"Finanzamt/Steuern",keywords:["finanzamt","steuer","steuernummer","steuerbescheid","grundsteuer","einkommensteuer","kfz-steuer","hauptzollamt","elster","steuer-id"]},
  {name:"Wohnen/Vermieter",keywords:["miete","mieter","vermieter","wohnung","nebenkosten","betriebskosten","heizkosten","gewoge","hausverwaltung","techem","ista","hausgeld","eigentümer","stadtwerke","strom","gas","wasser","schornsteinfeger"]},
  {name:"Versicherung/Bank",keywords:["versicherung","versicherungsschein","police","beitragsanpassung","sparkasse","volksbank","bank","konto","kontoauszug","kredit","darlehen","depot","kreditkarte","axa","allianz","huk","schufa"]},
  {name:"Behörden/Sonstiges",keywords:["stadt","amt","behörde","familienkasse","kindergeld","rentenversicherung","kita","schule","bürgeramt","beitragsservice","rundfunk","telekom","vodafone","vertrag"]}
];
const DEFAULT_SETTINGS={categories:DEFAULT_CATEGORIES,lastBackup:null};
const S={docs:[],deleted:{},trash:[],settings:structuredClone(DEFAULT_SETTINGS),loaded:false,status:"alle",cat:"alle",group:"keine",year:null,sort:"datum",open:{},q:"",find:false,edit:null,scan:null,sel:null,shown:[],inbox:[]};

const $=s=>document.querySelector(s);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const dfmt=s=>{if(!s)return "";const [y,m,d]=s.split("-");return d+"."+m+"."+y};
const days=(a,b)=>Math.round((new Date(b+"T12:00:00")-new Date(a+"T12:00:00"))/864e5);
const eur=n=>(+n||0).toLocaleString("de-DE",{style:"currency",currency:"EUR"});
const fold=Letter.fold;
// Snackbar unten; optional mit Aktion, z. B. toast("Erledigt",{label:"Rückgängig",fn:()=>…})
function toast(msg,act){const t=$("#toast");t.textContent=msg;
  if(act){const b=document.createElement("button");b.type="button";b.className="tact";b.textContent=act.label;
    b.addEventListener("click",()=>{clearTimeout(toast.t);t.hidden=true;act.fn()});t.appendChild(b)}
  t.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>t.hidden=true,act?6000:2600)}
// Eingang-Leiste oben, wenn Scans warten
const catNames=()=>S.settings.categories.map(c=>c.name);
const docDate=d=>d.letterDate||(d.createdAt||"").slice(0,10)||today();
const live=()=>S.docs.filter(d=>!S.deleted[d.id]);

// Seit v54: kein Betrag mehr; die einzelne Notiz wird zum ersten Eintrag im Verlauf (Datum unbekannt). true = geändert
function cleanDoc(d){
  let c=false;if("amount" in d){c=d.amount!=null;delete d.amount}
  if("note" in d){if(d.note){d.notes=[...(d.notes||[]),{d:"",t:d.note}];c=true}delete d.note}
  return c;
}

/* ================= Suche (Volltext) ================= */
function hay(d){return fold([d.sender,d.subject,d.category,d.vgName,(d.tags||[]).join(" "),d.summary,d.refLabel,d.ref,(d.notes||[]).map(n=>n.t).join(" "),dfmt(d.letterDate),d.letterDate,d.text].join(" \n "))}
function matchQ(d,q){
  const words=fold(q).split(/\s+/).filter(Boolean);if(!words.length)return true;
  const h=hay(d),hc=h.replace(/[^a-z0-9]/g,"");
  return words.every(w=>h.includes(w)||(w.replace(/[^a-z0-9]/g,"").length>=4&&hc.includes(w.replace(/[^a-z0-9]/g,""))));
}
// Textstelle mit dem ersten Treffer zeigen (nur wenn der Treffer im erkannten Text liegt)
function snippet(d,q){
  const w=fold(q).split(/\s+/).filter(Boolean)[0];if(!w||!d.text)return "";
  const meta=fold([d.sender,d.subject,(d.tags||[]).join(" "),d.category].join(" "));if(meta.includes(w))return "";
  const t=d.text.replace(/\s+/g," "),ft=fold(t);const i=ft.indexOf(w);if(i<0)return "";
  // fold verändert die Länge (ä->ae): Position grob zurückrechnen
  let pos=0,acc=0;while(pos<t.length&&acc<i){acc+=fold(t[pos]).length;pos++}
  const a=Math.max(0,pos-50),b=Math.min(t.length,pos+w.length+70);
  let len=0,k=pos;while(k<t.length&&len<w.length){len+=fold(t[k]).length;k++}
  return (a>0?"… ":"")+esc(t.slice(a,pos))+"<mark>"+esc(t.slice(pos,k))+"</mark>"+esc(t.slice(k,b))+(b<t.length?" …":"");
}

/* ================= Liste ================= */
const ICON_LINK=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>`;
const thumbCache=new Map();
async function thumbUrl(d){
  if(!d.thumbId)return null;if(thumbCache.has(d.thumbId))return thumbCache.get(d.thumbId);
  const f=await dbGet("files",d.thumbId).catch(()=>null);if(!f)return null;const u=URL.createObjectURL(f.blob);thumbCache.set(d.thumbId,u);return u;
}
/* ================= Gruppierung ================= */
const GROUPS=[["keine","Ohne"],["kategorie","Kategorie"],["absender","Absender"],["vorgang","Vorgang"]];
try{localStorage.removeItem("grp")}catch{}
// Absender grob vereinheitlichen: Groß-/Kleinschreibung, Satzzeichen, Rechtsformen ignorieren
const LEGAL=new Set(["gmbh","mbh","ag","kg","kgaa","ohg","gbr","ug","se","ev","eg","co","und","haftungsbeschraenkt","vvag","ltd","inc"]);
function senderTokens(n){return fold(n).replace(/e\.\s*v\./g," ev ").replace(/&/g," und ").split(/[^a-z0-9]+/).filter(t=>t&&!LEGAL.has(t))}
// Ämter der Stadt gehören zusammen (v69, Entscheidung Olgun): „Stadt Duisburg, Amt …“, „Stadtverwaltung Duisburg“; ein bloßes „Standesamt“ nur, wenn Duisburg im Namen oder Brieftext steht
const STADT="Stadt Duisburg",STADT_KEY="stadt duisburg",AMT=/^(gesundheits|standes|buerger|ordnungs|jugend|sozial|bau|steuer|wohnungs|strassenverkehrs)amt\b/;
function isStadt(d){const n=fold(d.sender||"").trim();return /^stadt(verwaltung)? duisburg\b/.test(n)||AMT.test(n)&&(n.includes("duisburg")||fold(d.text||"").includes("duisburg"))}
function senderGroups(rows){
  const keyOf=new Map(),toks=new Map();
  for(const d of rows){const t=isStadt(d)?STADT_KEY.split(" "):senderTokens(d.sender||"");const k=t.join(" ");keyOf.set(d.id,k);if(k)toks.set(k,t)}
  // kürzere Schreibweise, die am Wortanfang übereinstimmt, übernimmt die längere (HUK-COBURG ⊂ HUK Coburg Versicherung)
  const keys=[...toks.keys()].sort((a,b)=>toks.get(a).length-toks.get(b).length||a.length-b.length),root=new Map();
  for(const k of keys){const t=toks.get(k);let r=k;
    for(const c of keys){const ct=toks.get(c);if(c===k||ct.length>=t.length||ct.join("").length<4)continue;if(ct.every((w,i)=>t[i]===w)){r=root.get(c)||c;break}}
    root.set(k,r)}
  const names=new Map();
  for(const d of rows){const k=keyOf.get(d.id);if(!k)continue;const r=root.get(k);const m=names.get(r)||new Map();const n=(d.sender||"").trim();m.set(n,(m.get(n)||0)+1);names.set(r,m)}
  const label=r=>r===STADT_KEY?STADT:[...names.get(r)].sort((a,b)=>b[1]-a[1]||a[0].length-b[0].length||(a[0]===a[0].toLowerCase())-(b[0]===b[0].toLowerCase()))[0][0];
  return d=>{const k=keyOf.get(d.id);if(!k)return {key:"",name:"Unbekannter Absender"};const r=root.get(k);return {key:r,name:label(r)}};
}
function groupRows(rows){
  const m=S.group;let gf,order;
  if(m==="kategorie"){gf=d=>({key:d.category||"",name:d.category||"Ohne Kategorie"});order=(a,b)=>!a.key-!b.key||a.name.localeCompare(b.name,"de")}
  else if(m==="absender"){gf=senderGroups(rows);order=(a,b)=>!a.key-!b.key||a.name.localeCompare(b.name,"de",{sensitivity:"base"})}
  else if(m==="vorgang"){gf=d=>d.vg?{key:d.vg,name:d.vgName||"Vorgang"}:{key:"",name:"Ohne Vorgang"};
    const last=new Map();for(const d of rows)if(d.vg&&docDate(d)>(last.get(d.vg)||""))last.set(d.vg,docDate(d));
    order=(a,b)=>!a.key-!b.key||(last.get(b.key)||"").localeCompare(last.get(a.key)||"")}
  const map=new Map();
  for(const d of rows){const g=gf(d);if(!map.has(g.key))map.set(g.key,{...g,docs:[]});map.get(g.key).docs.push(d)}
  const out=[...map.values()].sort(order);
  // Im Vorgang nach Datum aufsteigend: Brief, Antwort, Mahnung … der Reihe nach
  if(m==="vorgang")for(const g of out)if(g.key)g.docs.sort((a,b)=>docDate(a).localeCompare(docDate(b))||(a.createdAt||"").localeCompare(b.createdAt||""));
  return out;
}
const MONTHS=["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];
const N_NEW=3; // Zahl der neuesten Briefe als Seiten auf der Startseite
function grpSub(docs){return `${docs.length} Brief${docs.length===1?"":"e"}`}
const segHtml=docs=>`<div class="cseg">${docs.map(cardHtml).join("")}</div>`;
// Farbe der Statusleiste: Startseite, Jahr oder offene Absender-Schublade
function setThema(){document.querySelector("meta[name=theme-color]").content=S.edit?.mode==="absender"?"#19b89a":S.thema||"#fff3ee"}
const yearOf=d=>docDate(d).slice(0,4);
// Nach Datum: Überschrift je Jahr, das laufende Jahr braucht keine
function byYear(rows){
  const out=[];for(const d of rows){const k=yearOf(d);if(!out.length||out.at(-1).k!==k)out.push({k,docs:[]});out.at(-1).docs.push(d)}
  return out.map(x=>(x.k===today().slice(0,4)?"":`<h3 class="yh">${esc(x.k||"Ohne Datum")}</h3>`)+segHtml(x.docs)).join("");
}
// Reihenfolge der Liste (Knopf rechts über der Liste)
const SORTS=[["datum","Datum"],["absender","Absender"],["betreff","Betreff"]];
function sortRows(rows){const k={absender:d=>d.sender||"",betreff:d=>d.subject||""}[S.sort];
  return k?[...rows].sort((a,b)=>!k(a)-!k(b)||k(a).localeCompare(k(b),"de",{sensitivity:"base"})):rows}
const listHtml=rows=>S.sort==="datum"?byYear(rows):segHtml(sortRows(rows));
const listHead=t=>`<div class="lhead"><h2>${t}</h2><button type="button" class="btn link" data-sort><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 5v14M4 16l3 3 3-3M13 6h7M13 11h5M13 16h3"/></svg>${SORTS.find(s=>s[0]===S.sort)[1]}<span class="vh">, Reihenfolge ändern</span></button></div>`;
const allSelected=g=>!!S.sel&&g.docs.every(d=>S.sel.has(d.id));
// Erste Seite als Bild; ohne Vorschaubild angedeutete Textzeilen
function pageImg(d){const u=thumbCache.get(d.thumbId);return d.thumbId?`<img alt="" ${u?`src="${u}"`:`data-thumb="${d.thumbId}"`}>`:`<span class="noimg"><i></i><i></i><i></i><i></i><i></i></span>`}
async function loadThumbs(root){for(const img of root.querySelectorAll("img[data-thumb]")){
  const u=await thumbUrl({thumbId:img.dataset.thumb});if(u)img.src=u;else img.outerHTML=pageImg({});img.removeAttribute("data-thumb")}}
function pcardHtml(d){const on=S.sel?.has(d.id);
  return `<button type="button" class="pcard${on?" sel":""}" data-id="${d.id}"${S.sel?` aria-pressed="${!!on}"`:""}><span class="pg">${pageImg(d)}${d.fav?`<span class="fav on">${ICON_STAR}<span class="vh">Favorit</span></span>`:""}</span><span class="snd">${esc(d.sender||"Unbekannter Absender")}</span><span class="dt">${dshort(docDate(d))}</span></button>`}
// Startseite (v65): die neuesten Briefe als Seiten, darunter je Jahr eine Schublade; Antippen öffnet das Jahr als eigene Seite
function yearGroups(rows){const m=new Map();for(const d of rows){const k=yearOf(d);if(!m.has(k))m.set(k,{key:k,name:k,docs:[]});m.get(k).docs.push(d)}return [...m.values()]}
const DRAWER=["tuerkis","gelb","violett"];
function homeHtml(rows){
  S.groups=yearGroups(rows);S.shown=rows.slice(0,N_NEW).map(d=>d.id); // „Alle“ in der Auswahl meint nur die sichtbaren Briefe
  return `<h2 class="hh">Zuletzt</h2><div class="pcards">${rows.slice(0,N_NEW).map(pcardHtml).join("")}</div><h2 class="hh">Alle Briefe</h2>`
    +S.groups.map((g,n)=>`<button type="button" class="drawer ${DRAWER[n%3]}${allSelected(g)?" allsel":""}" data-grp="${esc(g.key)}" data-year="${esc(g.key)}"${S.sel?` aria-pressed="${allSelected(g)}"`:""}><span class="dy">${esc(g.key)}</span><i aria-hidden="true"></i><span class="dc">${grpSub(g.docs)}</span></button>`).join("");
}
// Geöffnete Schublade: Kopf in ihrer Farbe, Briefe nach Monaten
function yearHead(rows,color){
  $("#yhead").className="yhead "+color;
  $("#yhead").innerHTML=`<button type="button" class="iconbtn" data-yback aria-label="Zurück zur Startseite">${icon("back")}</button><h2>${esc(S.year)}</h2><span class="dc">${grpSub(rows)}</span><button type="button" class="iconbtn" data-sort aria-label="Sortiert nach ${SORTS.find(x=>x[0]===S.sort)[1]}, ändern"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 5v14M4 16l3 3 3-3M13 6h7M13 11h5M13 16h3"/></svg></button>`;
}
function yearHtml(rows){
  if(S.sort!=="datum")return segHtml(sortRows(rows));
  const out=[];for(const d of rows){const k=+docDate(d).slice(5,7);if(!out.length||out.at(-1).k!==k)out.push({k,docs:[]});out.at(-1).docs.push(d)}
  return out.map(x=>`<h3 class="yh">${MONTHS[x.k-1]||"Ohne Monat"}</h3>`+segHtml(x.docs)).join("");
}
function openYear(y){
  openYear.y=window.scrollY;S.year=y;S.sort="datum";try{history.pushState({jahr:y},"")}catch{}
  render();window.scrollTo(0,0);const l=$("#list");l.classList.remove("auf");void l.offsetWidth;l.classList.add("auf");
}
function closeYear(){if(!S.year)return;S.year=null;S.sort="datum";$("#list").classList.remove("auf");render();window.scrollTo(0,openYear.y||0)}
window.addEventListener("popstate",()=>{if(S.year&&!history.state)closeYear()});
$("#yhead").addEventListener("click",e=>{
  if(e.target.closest("[data-sort]"))return openSort();
  if(e.target.closest("[data-yback]")){if(S.sel)return endSel();history.state?.jahr?history.back():closeYear()}});
function openSort(){
  S.edit={mode:"sort",urls:[]};
  sheet("Sortieren nach",`<div class="mlist">${SORTS.map(([k,l])=>`<button type="button" class="mi" data-s="${k}" aria-pressed="${S.sort===k}">${l}</button>`).join("")}</div>`,BTN_X);
  $("#scrim").addEventListener("click",e=>{const x=e.target.closest("[data-s],[data-act=close]");if(!x)return;if(x.dataset.s)S.sort=x.dataset.s;closeSheet();render()});
}
const isGrpOpen=k=>!!S.q||(S.open[S.group]||[]).includes(k);
function toggleGrp(k){const l=new Set(S.open[S.group]||[]);l.has(k)?l.delete(k):l.add(k);S.open[S.group]=[...l];render()}
function selectGrp(k){
  const g=(S.groups||[]).find(x=>x.key===k);if(!g)return;const ids=g.docs.map(d=>d.id);
  if(!S.sel)startSel(null);
  const allOn=ids.every(id=>S.sel.has(id));ids.forEach(id=>allOn?S.sel.delete(id):S.sel.add(id));
  try{navigator.vibrate?.(25)}catch{}render();
}
const BTN_X=`<button type="button" class="iconbtn xbtn" data-act="close" aria-label="Schließen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
const ICON_CHEV=`<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>`;
const ICON_STAR=`<svg class="star" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>`;
// Kurzes Datum im laufenden Jahr und in der Jahresansicht, sonst mit Jahr
function dshort(s){if(!s)return "";const y=s.slice(0,4);return y===today().slice(0,4)?`${+s.slice(8,10)}. ${MONTHS[+s.slice(5,7)-1]?.slice(0,3)||""}${MONTHS[+s.slice(5,7)-1]?.length>4?".":""}`:dfmt(s)}
const ICON_MORE=`<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>`;
// Zeile in der Liste: Betreff, darunter Absender und Datum; rechts das Menü
function cardHtml(d){
  const sn=S.q?snippet(d,S.q):"",on=S.sel?.has(d.id),t=d.subject||"Ohne Betreff";
  return `<div class="card${on?" sel":""}" data-id="${d.id}"><button type="button" class="cm"${S.sel?` aria-pressed="${!!on}"`:""}>
      <span class="sbj"><span>${esc(t)}</span>${d.fav?`<span class="fav on">${ICON_STAR}<span class="vh">Favorit</span></span>`:""}</span>
      <span class="snd">${esc(d.sender||"Unbekannter Absender")} · ${dshort(docDate(d))}</span>
      ${sn?`<span class="hit">${sn}</span>`:""}
    </button>${S.sel?`<span class="tick" aria-hidden="true"></span>`:`<button type="button" class="iconbtn more" data-more aria-label="Aktionen: ${esc(t)}">${ICON_MORE}</button>`}</div>`;
}
function render(){
  if(!S.loaded)return;
  const all=live();
  S.vgN=new Map();for(const d of all)if(d.vg)S.vgN.set(d.vg,(S.vgN.get(d.vg)||0)+1);
  // Filter
  const cnt=f=>all.filter(f).length;
  const stF=(STS.find(s=>s[0]===S.status)||STS[0])[2],grL=(GROUPS.find(g=>g[0]===S.group)||GROUPS[0])[1];
  const nAct=(S.status==="fav")+(S.cat!=="alle")+(S.group!=="keine");
  $("#fBadge").hidden=!nAct;$("#fBadge").textContent=nAct;$("#btnFilter").setAttribute("aria-pressed",String(!!nAct));
  // Zeile mit aktiven Filtern (Start: alle Briefe): Status immer (damit klar ist, was die Liste zeigt), Rest nur wenn gesetzt
  $("#actChips").hidden=!!S.q||!!S.sel||!nAct;
  // Schublade offen? Leer geworden (letzter Brief gelöscht): zurück zur Startseite
  if(S.year&&!all.some(d=>yearOf(d)===S.year)){S.year=null;setTimeout(()=>{if(!S.year&&!winOpen()&&history.state?.jahr)history.back()},400)}
  const find=!!S.q||S.find,inYear=!!S.year&&!S.q&&S.group==="keine"&&S.status==="alle"&&S.cat==="alle";
  $("#srow").hidden=!find;$("#yhead").hidden=find||!inYear;$("#top").hidden=find||inYear;$("#btnAdd").hidden=!!S.sel||find;$("#qClear").hidden=!$("#q").value;
  $("#actChips").innerHTML=""
    +(S.status==="fav"?`<button type="button" class="chip on" data-f="fav" aria-label="Filter Favoriten entfernen">Favoriten<span class="x" aria-hidden="true">×</span></button>`:"")
    +(S.cat!=="alle"?`<button type="button" class="chip on" data-f="cat" aria-label="Kategorie ${esc(S.cat)} entfernen">${esc(S.cat)}<span class="x" aria-hidden="true">×</span></button>`:"")
    +(S.group!=="keine"?`<button type="button" class="chip on" data-f="group" aria-label="Gruppierung zurücksetzen">Nach ${grL}<span class="x" aria-hidden="true">×</span></button>`:"");
  if($("#fpBody"))$("#fpBody").innerHTML=filterBody(all,cnt,stF);
  // Liste
  let rows=all.filter(d=>(S.q?true:stF(d))&&(S.cat==="alle"||d.category===S.cat)&&matchQ(d,S.q));
  let yc="";if(inYear){const ys=[...new Set(rows.map(yearOf))].sort().reverse();yc=DRAWER[ys.indexOf(S.year)%3];rows=rows.filter(d=>yearOf(d)===S.year);yearHead(rows,yc)}
  S.thema={tuerkis:"#19b89a",gelb:"#ffc531",violett:"#5b3df5"}[find?"":yc]||"#fff3ee";setThema();
  rows.sort((a,b)=>docDate(b).localeCompare(docDate(a))||(b.createdAt||"").localeCompare(a.createdAt||""));
  S.shown=rows.map(d=>d.id);
  if(S.sel){const ids=new Set(all.map(d=>d.id));for(const id of [...S.sel])if(!ids.has(id))S.sel.delete(id)}
  updateSelBar();
  const list=$("#list");
  if(!all.length){list.innerHTML=`<div class="empty">Noch keine Dokumente.<br>Brief mit dem Drive-Scanner scannen und in „Dokumente/0 Eingang“ speichern. Dann unten rechts auf den Eingang tippen.</div>`;return}
  if(!rows.length){list.innerHTML=`<div class="empty">${S.q?"Nichts gefunden.":S.status==="fav"?"Noch keine Favoriten.<br>Brief nach rechts wischen oder das Menü rechts am Brief öffnen.":"Keine Dokumente in dieser Ansicht."}</div>`;return}
  let html="";S.groups=null;
  if(S.group==="keine")html=S.q?byYear(rows):inYear?yearHtml(rows):S.status!=="fav"&&S.cat==="alle"?homeHtml(rows):listHead(nBriefe(rows.length))+listHtml(rows);
  else{
    S.groups=groupRows(rows);
    for(const g of S.groups){
      if(S.group==="vorgang"&&!g.key){html+=`<h3 class="yh">Ohne Vorgang</h3>`+segHtml(g.docs);continue} // Briefe ohne Vorgang einzeln
      const open=isGrpOpen(g.key);
      html+=`<div class="gbox"><button type="button" class="grp${allSelected(g)?" allsel":""}" data-grp="${esc(g.key)}" aria-expanded="${open}"><span class="gt"><span class="gn">${esc(g.name)}</span><span class="c">${grpSub(g.docs)}</span></span>${ICON_CHEV}</button>${open?segHtml(g.docs):""}</div>`;
    }
  }
  list.innerHTML=html;loadThumbs(list);
}
/* ================= Filter (Panel von unten) ================= */
const STS=[["alle","Alle",()=>true],["fav","Favoriten",d=>!!d.fav]];
function filterBody(all,cnt,stF){
  const cats=["alle",...catNames()];
  return `<div class="sec fsec"><h3>Anzeigen</h3><div class="chips fwrap">${STS.map(([k,l,f])=>`<button type="button" class="chip" data-st="${k}" aria-pressed="${S.status===k}">${l}<span class="c">${cnt(f)}</span></button>`).join("")}</div></div>
   <div class="sec fsec"><h3>Kategorie</h3><div class="chips fwrap">${cats.map(c=>`<button type="button" class="chip" data-cat="${esc(c)}" aria-pressed="${S.cat===c}">${c==="alle"?"Alle":esc(c)}<span class="c">${cnt(d=>(c==="alle"||d.category===c)&&stF(d))}</span></button>`).join("")}</div></div>
   <div class="sec fsec"><h3>Gruppieren</h3><div class="chips fwrap">${GROUPS.map(([k,l])=>`<button type="button" class="chip" data-group="${k}" aria-pressed="${S.group===k}">${l}</button>`).join("")}</div></div>`;
}
function resetFilter(){S.status="alle";S.cat="alle";S.group="keine"}
function openFilter(){
  sheet("Filter",`<div id="fpBody"></div>`,`<button type="button" class="btn link" data-fp="reset">Zurücksetzen</button><button type="button" class="btn primary" data-fp="done">Fertig</button>`);
  const host=$("#scrim");
  host.addEventListener("click",e=>{
    const b=e.target.closest("[data-st],[data-cat],[data-group],[data-fp]");if(!b)return;
    if(b.dataset.fp==="done")return closeSheet();
    if(b.dataset.fp==="reset")resetFilter();
    else if(b.dataset.st)S.status=b.dataset.st;
    else if(b.dataset.cat)S.cat=b.dataset.cat;
    else if(b.dataset.group)S.group=b.dataset.group;
    render()});
  render();
}
$("#btnFilter").addEventListener("click",()=>openFilter());
$("#actChips").addEventListener("click",e=>{const b=e.target.closest("[data-f]");if(!b)return;const f=b.dataset.f;
  if(f==="open")return openFilter();
  if(f==="cat")S.cat="alle";else if(f==="group")S.group="keine";else if(f==="fav")S.status="alle";
  render()});
/* Mehrfachauswahl: langes Drücken startet die Auswahl, danach Antippen zum Hinzufügen/Entfernen */
const LP={t:null,x:0,y:0,fired:false};
$("#list").addEventListener("pointerdown",e=>{LP.fired=false;clearTimeout(LP.t);
  const g=e.target.closest("[data-grp]");if(g){LP.x=e.clientX;LP.y=e.clientY;LP.t=setTimeout(()=>{LP.fired=true;selectGrp(g.dataset.grp)},500);return}
  const b=e.target.closest(".card[data-id],.pcard[data-id]");if(!b||S.sel)return;
  LP.x=e.clientX;LP.y=e.clientY;LP.t=setTimeout(()=>{LP.fired=true;startSel(b.dataset.id)},500)});
$("#list").addEventListener("pointermove",e=>{if(LP.t&&Math.hypot(e.clientX-LP.x,e.clientY-LP.y)>10){clearTimeout(LP.t);LP.t=null}});
["pointerup","pointercancel"].forEach(ev=>$("#list").addEventListener(ev,()=>{clearTimeout(LP.t);LP.t=null}));
$("#list").addEventListener("contextmenu",e=>{const g=e.target.closest("[data-grp]");if(g){e.preventDefault();if(!LP.fired){clearTimeout(LP.t);LP.fired=true;selectGrp(g.dataset.grp)}return}
  const b=e.target.closest(".card[data-id],.pcard[data-id]");if(!b)return;e.preventDefault();
  if(!S.sel&&!LP.fired){clearTimeout(LP.t);LP.fired=true;startSel(b.dataset.id)}});
$("#list").addEventListener("click",e=>{
  const g=e.target.closest("[data-grp]");if(g){if(LP.fired){LP.fired=false;return}
    if(g.dataset.year)return S.sel?selectGrp(g.dataset.grp):openYear(g.dataset.year);
    return toggleGrp(g.dataset.grp)}
  if(e.target.closest("[data-sort]"))return openSort();
  const b=e.target.closest("[data-id]");if(!b)return;
  if(LP.fired){LP.fired=false;return}
  if(!S.sel&&e.target.closest("[data-more]"))return openMenu(b.dataset.id);
  if(S.sel){toggleSel(b.dataset.id);return}
  openView(b.dataset.id)});
/* Wischen nach rechts = Favorit an/aus (mit Rückgängig). Nur außerhalb der Mehrfachauswahl. */
const SW={id:null,x:0,y:0,dx:0,on:false,card:null,wrap:null,block:false};
async function setFav(d,on){d.fav=on;d.updatedAt=new Date().toISOString();await dbPut("docs",d);render();scheduleSync()}
async function toggleFav(id,after){
  const d=live().find(x=>x.id===id);if(!d)return;const old=!!d.fav;
  await setFav(d,!old);after?.();try{navigator.vibrate?.(15)}catch{}
  toast(old?"Favorit entfernt":"Als Favorit markiert",{label:"Rückgängig",fn:async()=>{await setFav(d,old);after?.()}});
}
function swipeEnd(){SW.id=null;SW.on=false;SW.card=null;SW.wrap=null}
$("#list").addEventListener("pointerdown",e=>{
  if(S.sel||e.pointerType==="mouse"&&e.button!==0)return;
  const c=e.target.closest(".card[data-id]");if(!c)return;
  const d=live().find(x=>x.id===c.dataset.id);if(!d)return;
  Object.assign(SW,{id:d.id,x:e.clientX,y:e.clientY,dx:0,on:false,card:c,wrap:null})});
$("#list").addEventListener("pointermove",e=>{
  if(!SW.id)return;const dx=e.clientX-SW.x,dy=e.clientY-SW.y;
  if(!SW.on){
    if(Math.abs(dy)>12&&Math.abs(dy)>Math.abs(dx))return swipeEnd();
    if(dx<12||dx<Math.abs(dy)*1.5)return;
    SW.on=true;clearTimeout(LP.t);LP.t=null;
    const w=document.createElement("div");w.className="swipe";w.innerHTML=`<span class="sw-l">${ICON_STAR}${live().find(x=>x.id===SW.id)?.fav?"Stern entfernen":"Favorit"}</span>`;
    SW.card.replaceWith(w);w.appendChild(SW.card);SW.wrap=w;
    try{SW.card.setPointerCapture(e.pointerId)}catch{}
  }
  SW.dx=Math.max(0,dx);SW.card.style.transform=`translateX(${SW.dx}px)`});
["pointerup","pointercancel"].forEach(ev=>$("#list").addEventListener(ev,e=>{
  if(!SW.on)return swipeEnd();
  const {card,wrap,id}=SW,go=ev==="pointerup"&&SW.dx>card.offsetWidth*.35;SW.block=true;setTimeout(()=>SW.block=false,350);
  wrap.classList.add("back");card.style.transform=go?`translateX(${card.offsetWidth}px)`:"";
  swipeEnd();
  setTimeout(()=>{if(go)toggleFav(id);else if(wrap.isConnected){wrap.replaceWith(card)}},200)}));
$("#list").addEventListener("click",e=>{if(SW.block){e.stopPropagation();e.preventDefault();SW.block=false}},true);
$("#btnAdd").addEventListener("click",()=>openInbox());
// Menü an einem Brief (drei Punkte)
const MI={fach:`<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M4 9h16M4 15h16M10.5 6h3M10.5 12h3M10.5 18h3"/>`,note:`<path d="M5 4h14v10l-6 6H5z"/><path d="M13 20v-6h6M8.5 8.5h7M8.5 12h3"/>`,open:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',share:'<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
  edit:'<path d="M4 20l1-4L16 5l3 3L8 19z"/>',sel:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l3 3 5-6"/>',del:'<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.1"/>',back:'<path d="M19 12H5M11 6l-6 6 6 6"/>',
  fav:'<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>'};
const icon=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MI[k]}</svg>`;
function openMenu(id){
  const d=live().find(x=>x.id===id);if(!d)return;S.edit={mode:"menu",urls:[]};
  sheet(d.subject||"Ohne Betreff",`<div class="mlist">${[["open","Öffnen"],["share","Teilen"],["fav",d.fav?"Favorit entfernen":"Als Favorit markieren"],["edit","Bearbeiten"],["sel","Mehrere auswählen"],["del","Löschen"]]
    .map(([k,l])=>`<button type="button" class="mi${k==="del"?" bad":""}" data-act="${k}">${icon(k)}${l}</button>`).join("")}</div>`,BTN_X,{sub:`${d.sender||"Unbekannter Absender"} · ${dshort(docDate(d))}`,left:`<span class="pg mpg">${pageImg(d)}</span>`});
  loadThumbs($("#scrim"));
  $("#scrim").addEventListener("click",async e=>{const b=e.target.closest("[data-act]");if(!b)return;const a=b.dataset.act;closeSheet();
    if(a==="open")return openView(id);if(a==="share")return shareDoc(d);if(a==="fav")return toggleFav(id);if(a==="edit")return openEdit(d);if(a==="sel")return startSel(id);
    if(a==="del"&&confirm("Dokument löschen? Die Datei in Google Drive kommt in den Papierkorb.")){await deleteDocs([d]);render();toast("Gelöscht");scheduleSync()}});
}
// Aktionen im Eingang: in Drive scannen, PDF vom Handy
const INBOX_ADD=`<div class="sec addrow"><button type="button" class="btn" data-add="scan"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/></svg>In Drive scannen</button><button type="button" class="btn" data-add="pdf"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 18v-6M9 15l3-3 3 3"/></svg>PDF vom Handy wählen</button></div>`;
$("#sheetHost").addEventListener("click",e=>{const b=e.target.closest("[data-add]");if(!b)return;closeSheet();
  if(b.dataset.add==="pdf"){const p=$("#pick");p.value="";p.onchange=()=>{const f=p.files[0];if(f)takeIncoming(f)};p.click();return}
  openInboxFolder()});
// Ordner „0 Eingang“ in Drive öffnen; dort „+ → Scannen“, der Scan landet direkt im Eingang
function openInboxFolder(){const id=S.settings.driveInboxId;
  if(!S.settings.driveLinked||!id)return toast("Erst in den Einstellungen mit Google Drive verbinden");
  window.open(`https://drive.google.com/drive/folders/${encodeURIComponent(id)}`,"_blank","noopener");toast("In Drive: „+“ und „Scannen“ tippen")}
$("#btnSettings").addEventListener("click",()=>openSettings());
function searchFor(t){S.find=true;S.q=t;$("#q").value=t;render();window.scrollTo(0,0)}
function closeSearch(){clearTimeout(closeSearch.t);S.find=false;S.q="";$("#q").value="";render()}
(()=>{const q=$("#q");
$("#btnSearch").addEventListener("click",()=>{S.find=true;render();q.focus()});
$("#qBack").addEventListener("click",closeSearch);
q.addEventListener("input",()=>{$("#qClear").hidden=!q.value;clearTimeout(closeSearch.t);closeSearch.t=setTimeout(()=>{S.q=q.value.trim();render()},150)});
$("#qClear").addEventListener("click",()=>{q.value="";S.q="";S.find=true;render();q.focus()});
q.addEventListener("keydown",e=>{if(e.key==="Escape")closeSearch();else if(e.key==="Enter")q.blur()});})();

import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, addDoc, onSnapshot, query, where, orderBy, limit, writeBatch, arrayUnion }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ROLE = { createur: "Créateur", gestionnaire: "Gestionnaire", agent: "Agent" };
const STATUTS = [["Libre", "libre"], ["Recherché", "recherche"], ["Incarcéré", "incarcere"]];
const slug = s => (STATUTS.find(x => x[0] === s) || ["", "libre"])[1];
const VEH_STATUTS = [["Normal", "libre"], ["Volé", "incarcere"], ["Recherché", "recherche"]];
const vslug = s => (VEH_STATUTS.find(x => x[0] === s) || ["", "libre"])[1];
const EMAIL_DOMAIN = "goldentown.rp"; // adresse fictive : l'identifiant devient identifiant@goldentown.rp
const BADGE = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" stroke-width="2"/><polygon points="16,6 18.8,13 26,13.4 20.4,18 22.3,25 16,21 9.7,25 11.6,18 6,13.4 13.2,13" fill="currentColor"/></svg>`;

/* ---------- Grades (du plus haut au plus bas) ---------- */
const GRADES = [
  ["Corps de direction", ["Directeur Général PN", "Directeur services actif", "Commissaire Général", "Commissaire Divisionnaire", "Commissaire de Police"]],
  ["Corps de commandement", ["Commandant Divisionnaire", "Commandant de police", "Capitaine de police", "OPJ de Police", "Lieutenant de Police", "Capitaine stagiaire"]],
  ["Corps d'encadrement", ["Major Exceptionnel", "Major de Police", "Brigadier Chef", "Brigadier", "Sous Brigadier", "Gardien de la Paix", "Élève Gardien de la Paix"]]
];
const LOWEST_GRADE = "Élève Gardien de la Paix"; // grade donné aux nouveaux inscrits (doit rester identique dans firestore.rules)
function gradeOptions(cur) {
  const all = GRADES.flatMap(([, g]) => g);
  const extra = cur && !all.includes(cur) ? `<option value="${esc(cur)}" selected>${esc(cur)} (actuel)</option>` : "";
  return extra + GRADES.map(([corps, list]) => `<optgroup label="${esc(corps)}">${list.map(g => `<option value="${esc(g)}"${g === cur ? " selected" : ""}>${esc(g)}</option>`).join("")}</optgroup>`).join("");
}

/* ---------- Code pénal : [nom, prison en minutes, amende en €] ---------- */
const CODE = [
  ["Infractions (amende seule)", [
    ["Défaut de permis", 0, 1000], ["Défaut d'assurance", 0, 1000], ["Outrage à agent", 0, 1000],
    ["Excès de vitesse de 10 km/h", 0, 1000], ["Excès de vitesse de 20 km/h", 0, 1000], ["Excès de vitesse de 30 km/h ou plus", 0, 1000],
    ["Conduite dangereuse", 0, 1000], ["Conduite à contresens", 0, 1000], ["Dégradation de biens publics", 0, 1000],
    ["Nuisance sonore", 0, 1000], ["Feu rouge ou stop non respecté", 0, 1000], ["Stationnement gênant", 0, 1000],
    ["Téléphone au volant", 0, 1000], ["Défaut de ceinture ou de casque", 0, 1000], ["Ivresse sur la voie publique", 0, 1000]]],
  ["Délits routiers", [
    ["Conduite sous alcool ou stupéfiants", 3, 2000], ["Refus d'obtempérer", 5, 2000], ["Délit de fuite", 5, 2000]]],
  ["Atteintes aux biens", [
    ["Vol", 5, 2000], ["Recel", 5, 2000], ["Vol de véhicule", 8, 3000], ["Braquage", 10, 4000], ["Braquage à main armée", 14, 6000]]],
  ["Atteintes aux personnes", [
    ["Menaces", 3, 2000], ["Agression", 5, 2000], ["Agression sur dépositaire de l'autorité publique", 10, 3000],
    ["Séquestration", 12, 4000], ["Homicide", 15, 7000], ["Homicide sur dépositaire de l'autorité publique", 18, 8000]]],
  ["Atteintes à l'autorité", [
    ["Rébellion", 5, 2000], ["Usurpation de fonction (faux policier)", 8, 3000], ["Corruption d'agent", 10, 4000]]],
  ["Prises d'otage", [
    ["Prise d'otage", 14, 5000], ["Prise d'otage sur dépositaire de l'autorité publique", 16, 6000],
    ["Prise d'otage avec homicide", 18, 7000], ["Prise d'otage avec homicide sur dépositaire de l'autorité publique", 20, 8000]]],
  ["Stupéfiants", [
    ["Possession de stupéfiants", 5, 2000], ["Trafic de stupéfiants", 12, 5000]]],
  ["Possession d'arme illégale", [
    ["Arme illégale, catégorie D (couteau, matraque, taser de contact)", 3, 2000],
    ["Arme illégale, catégorie C (fusil et carabine de chasse non déclarés)", 5, 3000],
    ["Arme illégale, catégorie B (pistolet semi-automatique, revolver)", 10, 4000],
    ["Arme illégale, catégorie A (arme automatique, fusil d'assaut, explosifs)", 15, 6000]]]
];
const MAX_PRISON = 20, MAX_RECID_AMENDE = 8000;
const FLAT = {}; CODE.forEach(([, items]) => items.forEach(it => { FLAT[it[0]] = it; }));
function calcPeine(it, tent, rec) {
  let p = it[1], a = it[2];
  if (tent) { p /= 2; a /= 2; }
  if (rec) { p = Math.min(p * 1.5, MAX_PRISON); a = Math.min(a * 1.5, MAX_RECID_AMENDE); }
  return { prison: Math.round(p * 10) / 10, amende: Math.round(a) };
}

let app, auth, db;
const agents = new Map(), records = new Map(), requests = new Map(), activity = new Map(), invites = new Map(), photos = new Map(),
  vehicles = new Map(), warrants = new Map(), reports = new Map(), promotions = new Map();
const loaded = { agents: false, records: false, requests: false, activity: false, invites: false, vehicles: false, warrants: false, reports: false, promotions: false };
let unsubs = [];
let me = null, tab = "fiches", selectedId = null, queryText = "", filter = "all", confirmKey = "";
let actPeriod = "30", actAgent = "all", vq = "", wq = "", rq = "";
let setupDone = null, settingUp = false, gateError = "";
let settings = { signupOpen: false, signupRole: "gestionnaire" }, announcement = null;

const isMgr = () => !!me && (me.role === "createur" || me.role === "gestionnaire");
const isCreateur = () => !!me && me.role === "createur";
const fmt = ts => ts ? new Date(ts).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "";
const fmtDay = ts => ts ? new Date(ts).toLocaleDateString("fr-FR") : "";
const euro = n => (Number(n) || 0).toLocaleString("fr-FR") + " €";
const norm = s => String(s || "").trim().toLowerCase();
const nrm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const normPlate = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const validId = s => /^[a-z0-9._-]{3,24}$/.test(s);
const toEmail = ident => ident + "@" + EMAIL_DOMAIN;
const recLabel = r => r.nom + " " + r.prenom + " (" + r.ref + ")";
const liveRecords = () => [...records.entries()].filter(([, r]) => !r.deleted);
const CODE_ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeCode() { const b = crypto.getRandomValues(new Uint8Array(12)); const c = [...b].map(x => CODE_ALPHA[x & 31]).join(""); return c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8); }
function normCode(s) { const c = String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); return c.length === 12 ? c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8) : ""; }
const loadingPhotos = new Set();

let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3500); }
function openModal(html) {
  $("#modal").innerHTML = `<div class="overlay" data-act="overlay"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const f = $("#modal input,#modal select,#modal textarea"); if (f) f.focus();
}
function closeModal() { $("#modal").innerHTML = ""; }
function errMsg(err) {
  const c = err && err.code;
  if (c === "permission-denied") return "Action non autorisée avec ton rôle.";
  if (c === "auth/invalid-credential" || c === "auth/wrong-password" || c === "auth/user-not-found" || c === "auth/invalid-login-credentials") return "Identifiant ou mot de passe incorrect.";
  if (c === "auth/email-already-in-use") return "Cet identifiant est déjà utilisé.";
  if (c === "auth/weak-password") return "Mot de passe trop faible (6 caractères minimum).";
  if (c === "auth/too-many-requests") return "Trop de tentatives. Réessaie dans quelques minutes.";
  if (c === "auth/network-request-failed" || c === "unavailable") return "Connexion impossible. Vérifie ton réseau.";
  return (err && err.message) || "Une erreur est survenue.";
}
function logAct(batch, action, label, n) {
  batch.set(doc(collection(db, "activity")), { ts: Date.now(), uid: me.uid, name: me.name, action, label: label || "", n: n || 1 });
}
function delBtn(key, act, id, label) {
  if (confirmKey === key) return `<button class="btn small danger" data-act="${act}" data-id="${esc(id)}">Confirmer</button><button class="btn small" data-act="cancel-key">Annuler</button>`;
  return `<button class="btn small danger" data-act="ask-key" data-key="${esc(key)}">${label || "Supprimer"}</button>`;
}

/* ---------- écran de connexion ---------- */
function renderGate(kind) {
  let body = "";
  if (kind === "config") body = `<h2>Configuration manquante</h2><p class="lead">Ouvre <span class="mono">firebase-config.js</span> et colle la configuration de ton projet Firebase (voir le README, étape 4).</p>`;
  else if (kind === "loading") body = `<h2>Connexion</h2><p class="lead">Ouverture de la base de dossiers…</p>`;
  else if (kind === "setup") body = `<h2>Premier lancement</h2><p class="lead">Tu es le créateur. Crée ton compte : il pourra ensuite ajouter un gestionnaire et les agents.</p>
    <form data-form="setup" autocomplete="off">
      <div class="field"><label for="s-ident">Identifiant</label><input id="s-ident" name="ident" required minlength="3" maxlength="24" autocapitalize="off" placeholder="ex. commandant.dupont"></div>
      <div class="field"><label for="s-name">Nom RP</label><input id="s-name" name="name" required maxlength="40" placeholder="ex. Cmdt. Marc Dupont"></div>
      <div class="field"><label for="s-pw">Mot de passe</label><input id="s-pw" name="pw" type="password" required minlength="6" autocomplete="new-password"></div>
      <p class="err form-err">${esc(gateError)}</p><button class="btn primary" type="submit">Créer le compte créateur</button></form>`;
  else if (kind === "join") body = `<h2>${settings.signupOpen ? "Créer mon compte" : "Rejoindre"}</h2><p class="lead">${settings.signupOpen ? "Choisis ton identifiant et ton mot de passe. Si on t'a donné un code d'invitation, entre-le aussi." : "Entre le code d'invitation reçu, puis choisis ton identifiant et ton mot de passe."}</p>
    <form data-form="join" autocomplete="off">
      <div class="field"><label for="j-code">Code d'invitation${settings.signupOpen ? " (facultatif)" : ""}</label><input id="j-code" name="code" ${settings.signupOpen ? "" : "required"} maxlength="20" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX"></div>
      <div class="field"><label for="j-ident">Identifiant</label><input id="j-ident" name="ident" required minlength="3" maxlength="24" autocapitalize="off" placeholder="ex. jean.martin"></div>
      <div class="field"><label for="j-name">Nom RP</label><input id="j-name" name="name" required maxlength="40" placeholder="ex. Gardien Jean Martin"></div>
      <div class="field"><label for="j-pw">Mot de passe</label><input id="j-pw" name="pw" type="password" required minlength="6" autocomplete="new-password"></div>
      <p class="err form-err">${esc(gateError)}</p><button class="btn primary" type="submit">Créer mon compte</button></form>
    <p class="sub2 gate-alt"><button type="button" class="linkbtn" data-act="gate-login">Retour à la connexion</button></p>`;
  else body = `<h2>Connexion</h2><p class="lead">Accès réservé aux membres des Forces de l'Ordre de Golden Town.</p>
    <form data-form="login"><div class="field"><label for="l-ident">Identifiant</label><input id="l-ident" name="ident" required autocomplete="username" autocapitalize="off"></div>
      <div class="field"><label for="l-pw">Mot de passe</label><input id="l-pw" name="pw" type="password" required autocomplete="current-password"></div>
      <p class="err form-err">${esc(gateError)}</p><button class="btn primary" type="submit">Se connecter</button></form>
    <p class="sub2 gate-alt">${settings.signupOpen ? 'Pas encore de compte ? <button type="button" class="linkbtn" data-act="gate-join">Créer mon compte</button>' : 'Nouveau ? <button type="button" class="linkbtn" data-act="gate-join">J\'ai un code d\'invitation</button>'}</p>`;
  $("#app").innerHTML = `<div class="top"><div class="wrap"><div class="brand">${BADGE}<div><h1>Forces de l'Ordre</h1><small>Golden Town · RP</small></div></div></div></div><div class="gate"><div class="card">${body}</div></div>`;
}
async function refreshSetup() {
  try { setupDone = (await getDoc(doc(db, "meta", "setup"))).exists(); } catch (e) { setupDone = true; }
  try { const s = await getDoc(doc(db, "meta", "settings")); settings = Object.assign({ signupOpen: false, signupRole: "gestionnaire" }, s.exists() ? s.data() : {}); } catch (e) { }
}

/* ---------- application ---------- */
function startApp() {
  tab = "fiches"; selectedId = null; confirmKey = ""; queryText = ""; filter = "all"; actAgent = "all";
  Object.keys(loaded).forEach(k => { loaded[k] = false; });
  renderShell();
  const onErr = e => toast(errMsg(e));
  const sub = (name, map, ref) => unsubs.push(onSnapshot(ref, snap => {
    map.clear(); snap.forEach(d => map.set(d.id, d.data())); loaded[name] = true; refreshData();
  }, onErr));
  sub("agents", agents, collection(db, "agents"));
  sub("records", records, collection(db, "records"));
  sub("requests", requests, isMgr() ? collection(db, "requests") : query(collection(db, "requests"), where("byUid", "==", me.uid)));
  sub("vehicles", vehicles, collection(db, "vehicles"));
  sub("warrants", warrants, collection(db, "warrants"));
  sub("reports", reports, query(collection(db, "reports"), orderBy("ts", "desc"), limit(300)));
  if (isCreateur()) sub("activity", activity, query(collection(db, "activity"), orderBy("ts", "desc"), limit(2000)));
  if (isMgr()) {
    sub("invites", invites, collection(db, "invites"));
    sub("promotions", promotions, query(collection(db, "promotions"), orderBy("ts", "desc"), limit(100)));
  }
  unsubs.push(onSnapshot(doc(db, "meta", "announcement"), s => { announcement = s.exists() ? s.data() : null; renderAnnonce(); }, onErr));
  unsubs.push(onSnapshot(doc(db, "meta", "settings"), s => { settings = Object.assign({ signupOpen: false, signupRole: "gestionnaire" }, s.exists() ? s.data() : {}); if (tab === "agents") updateAgents(); }, () => { }));
}
function teardown() {
  unsubs.forEach(u => u()); unsubs = [];
  [agents, records, requests, activity, invites, photos, vehicles, warrants, reports, promotions].forEach(m => m.clear());
  announcement = null; closeModal();
}
async function logout() { await signOut(auth); }

const TABS = () => {
  const t = [["fiches", "Casiers"], ["vehicules", "Véhicules"], ["mandats", "Mandats"], ["rapports", "Rapports"], ["demandes", "Demandes"]];
  if (isMgr()) t.push(["agents", "Agents"]);
  if (isCreateur()) t.push(["activite", "Activité"], ["corbeille", "Corbeille"]);
  return t;
};
const TABID = { vehicules: "veh", mandats: "war", rapports: "rep", demandes: "reqs", agents: "ag", activite: "act", corbeille: "cor" };
const TABFN = () => ({ fiches: () => { updateList(); updateDetail(); }, vehicules: updateVehicules, mandats: updateMandats, rapports: updateRapports, demandes: updateDemandes, agents: updateAgents, activite: updateActivite, corbeille: updateCorbeille });

function renderShell() {
  $("#app").innerHTML = `<div class="top"><div class="wrap"><div class="brand">${BADGE}<div><h1>Forces de l'Ordre</h1><small>Golden Town · RP</small></div></div>
    <div class="who"><div><b>${esc(me.name)}</b><span>${esc(me.grade || ROLE[me.role])} · ${ROLE[me.role]}</span></div><button class="btn ghost small" data-act="logout">Déconnexion</button></div></div>
    <div class="tabs"><div class="wrap" role="tablist">${TABS().map(t => `<button class="tab" role="tab" data-act="tab" data-tab="${t[0]}" aria-selected="${t[0] === tab}">${t[1]}${t[0] === "demandes" ? '<span class="count" id="pendcount" hidden></span>' : ""}${t[0] === "mandats" ? '<span class="count red" id="warncount" hidden></span>' : ""}</button>`).join("")}</div></div></div>
    <div class="annonce" id="annonce" hidden></div>
    <main><div class="wrap" id="tabbody"></div></main>`;
  renderTab(); updateBadge(); renderAnnonce();
}
function renderTab() {
  if (!TABS().some(t => t[0] === tab)) tab = "fiches";
  document.querySelectorAll(".tab").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  const body = $("#tabbody"); if (!body) return;
  if (tab === "fiches") {
    body.innerHTML = `<div class="bar"><div class="grow"><input id="q" type="search" aria-label="Rechercher" placeholder="Rechercher un nom, un prénom ou un n° de dossier" value="${esc(queryText)}"></div>
      <select id="flt" style="width:auto" aria-label="Filtrer par statut"><option value="all">Tous les statuts</option>${STATUTS.map(s => `<option value="${s[0]}"${filter === s[0] ? " selected" : ""}>${s[0]}</option>`).join("")}</select>
      ${isMgr() ? '<button class="btn primary" data-act="new-fiche">Nouvelle fiche</button>' : ""}</div>
      <div class="panes"><div class="panel list" id="list"></div><div class="panel" id="detail"></div></div><input type="file" id="photo-in" accept="image/*" hidden>`;
  } else body.innerHTML = `<div id="${TABID[tab]}"></div>`;
  TABFN()[tab]();
}
function updateBadge() {
  const p = $("#pendcount"); if (p) { const n = [...requests.values()].filter(r => r.statut === "attente").length; p.textContent = n; p.hidden = !n; }
  const w = $("#warncount"); if (w) { const n = activeWarrants().length; w.textContent = n; w.hidden = !n; }
}
function refreshData() {
  if (!me) return;
  const a = agents.get(me.uid);
  if (loaded.agents && !a) { logout(); return; }
  if (a) {
    const prevRole = me.role;
    me = Object.assign({ uid: me.uid }, a);
    if (me.role !== prevRole) { renderShell(); return; }
    const w = $(".who span"); if (w) w.textContent = (me.grade || ROLE[me.role]) + " · " + ROLE[me.role];
  }
  updateBadge();
  const fn = TABFN()[tab]; if (fn) fn();
}
function openFiche(id) { closeModal(); tab = "fiches"; selectedId = id; confirmKey = ""; renderTab(); if (window.innerWidth <= 820) { const d = $("#detail"); if (d) d.scrollIntoView({ block: "start" }); } }

/* ---------- annonce ---------- */
function renderAnnonce() {
  const el = $("#annonce"); if (!el || !me) return;
  const t = announcement && announcement.text ? announcement.text : "";
  const edit = isCreateur() ? `<button class="btn small" data-act="edit-annonce">${t ? "Modifier" : "Ajouter une annonce"}</button>` : "";
  el.hidden = !t && !edit;
  el.innerHTML = (t || edit) ? `<div class="wrap"><div class="annonce-in"><div class="grow"><b>Annonce</b>${t ? `<div class="annonce-text">${esc(t)}</div><div class="sub2">${esc(announcement.by || "")} · ${fmt(announcement.ts)}</div>` : '<div class="sub2">Aucune annonce pour le moment.</div>'}</div>${edit}</div></div>` : "";
}

/* ---------- casiers ---------- */
function activeWarrants() { return [...warrants.entries()].filter(([, w]) => w.statut === "actif").map(([id, w]) => Object.assign({ id }, w)); }
function updateList() {
  const el = $("#list"); if (!el) return;
  const q = queryText.trim().toLowerCase();
  const wset = new Set(activeWarrants().map(w => w.recordId).filter(Boolean));
  const live = liveRecords();
  const items = live.map(([id, r]) => Object.assign({}, r, { id })).filter(r => (filter === "all" || r.statut === filter) && (!q || (r.nom + " " + r.prenom + " " + r.ref).toLowerCase().includes(q))).sort((a, b) => (a.nom || "").localeCompare(b.nom || "", "fr"));
  if (!loaded.records) { el.innerHTML = '<div class="empty">Chargement des dossiers…</div>'; return; }
  if (!live.length) { el.innerHTML = `<div class="empty"><b>Aucun casier enregistré</b>${isMgr() ? "Ouvre la première fiche avec « Nouvelle fiche »." : "Les dossiers apparaîtront ici dès qu'un gestionnaire les aura créés."}</div>`; return; }
  if (!items.length) { el.innerHTML = '<div class="empty"><b>Aucun résultat</b>Essaie un autre nom ou un autre statut.</div>'; return; }
  el.innerHTML = items.map(r => `<button class="item" data-act="select" data-id="${esc(r.id)}" aria-current="${r.id === selectedId}"><div class="nm">${esc(r.nom)} ${esc(r.prenom)}</div><div class="meta"><span class="mono">${esc(r.ref)} · ${(r.infractions || []).length} infr.</span><span>${wset.has(r.id) ? '<span class="pill recherche">Mandat</span> ' : ""}<span class="pill ${slug(r.statut)}">${esc(r.statut)}</span></span></div></button>`).join("");
}
function infRow(i, mg) {
  const mods = [i.tentative ? "tentative" : "", i.recidive ? "récidive" : ""].filter(Boolean).join(", ");
  const peine = i.prison ? i.prison + " min de prison" : (i.peine || "");
  return `<div class="inf"><div class="d mono">${esc(i.date || "")}</div><div><div class="nature">${esc(i.nature)}${mods ? ` <span class="sub2">(${mods})</span>` : ""}</div>${i.desc ? `<p>${esc(i.desc)}</p>` : ""}${peine ? `<p>Peine : ${esc(peine)}</p>` : ""}<p class="sub2">Saisi par ${esc(i.agent || "—")}</p></div><div class="amt mono">${i.amende ? euro(i.amende) : "—"}</div>${mg ? `<div class="x"><button class="btn small danger" data-act="del-inf" data-iid="${esc(i.id)}">Retirer</button></div>` : ""}</div>`;
}
function infListHtml(inf, mg) {
  const groups = [];
  inf.forEach(i => { const k = i.proc || i.id, g = groups[groups.length - 1]; if (g && g.k === k) g.items.push(i); else groups.push({ k, items: [i] }); });
  return groups.map(g => {
    let h = g.items.map(i => infRow(i, mg)).join("");
    if (g.items.length > 1) {
      const p = g.items.reduce((s, i) => s + (Number(i.prison) || 0), 0), a = g.items.reduce((s, i) => s + (Number(i.amende) || 0), 0);
      h += `<div class="cumul"><span>Cumul de la procédure</span><span class="mono">${Math.min(p, MAX_PRISON)} min · ${euro(a)}</span></div>`;
    }
    return h;
  }).join("");
}
function updateDetail() {
  const el = $("#detail"); if (!el) return;
  const r = records.get(selectedId);
  if (!r || r.deleted) { el.innerHTML = '<div class="empty"><b>Aucun dossier ouvert</b>Choisis un nom dans la liste pour afficher son casier.</div>'; return; }
  const inf = (r.infractions || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const total = inf.reduce((s, i) => s + (Number(i.amende) || 0), 0);
  const mg = isMgr();
  const ws = activeWarrants().filter(w => w.recordId === selectedId);
  const vs = [...vehicles.values()].filter(v => v.recordId === selectedId);
  el.innerHTML = `<div class="detail"><div class="dhead"><div class="dleft">${photoHtml(r)}<div><div class="mono">${esc(r.ref)}</div><h2>${esc(r.nom)} ${esc(r.prenom)}</h2></div></div><span class="pill ${slug(r.statut)}">${esc(r.statut)}</span></div>
    ${ws.map(w => `<div class="warnbar"><b>Mandat de recherche actif</b><div>${esc(w.motif)}</div><div class="sub2">Émis par ${esc(w.createdBy)} · ${fmt(w.createdAt)}</div></div>`).join("")}
    <dl class="facts"><div><dt>Naissance</dt><dd>${esc(r.naissance || "Non renseignée")}</dd></div><div><dt>Infractions</dt><dd>${inf.length}</dd></div>
    <div><dt>Dossier ouvert par</dt><dd>${esc(r.createdBy || "—")}${r.createdAt ? `<div class="sub2">${fmt(r.createdAt)}</div>` : ""}</dd></div>
    <div><dt>Dernière modification</dt><dd>${r.updatedBy ? esc(r.updatedBy) + `<div class="sub2">${fmt(r.updatedAt)}</div>` : "—"}</dd></div></dl>
    ${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ""}
    ${vs.length ? `<div class="sect"><h3>Véhicules</h3></div><div class="vlinks">${vs.map(v => `<span class="plate">${esc(v.plaque)}</span> <span class="sub2">${esc([v.modele, v.couleur].filter(Boolean).join(" · "))}</span>`).join("<br>")}</div>` : ""}
    <div class="sect"><h3>Casier judiciaire</h3>${mg ? '<button class="btn small primary" data-act="add-inf">Ajouter au casier</button>' : ""}</div>
    ${inf.length ? infListHtml(inf, mg) + `<div class="total"><span>Total des amendes</span><span class="mono">${euro(total)}</span></div>` : '<div class="empty">Casier vierge.</div>'}
    ${mg ? `<div class="sect"><h3>Gestion du dossier</h3></div><div class="acts"><button class="btn" data-act="edit-fiche">Modifier la fiche</button><button class="btn" data-act="photo-pick">${r.hasPhoto ? "Changer la photo" : "Ajouter une photo"}</button>${r.hasPhoto ? '<button class="btn" data-act="photo-del">Retirer la photo</button>' : ""}${confirmKey === "fiche:" + selectedId ? '<button class="btn danger" data-act="confirm-del">Mettre à la corbeille</button><button class="btn" data-act="cancel-key">Annuler</button>' : `<button class="btn danger" data-act="ask-key" data-key="fiche:${esc(selectedId)}">Supprimer la fiche</button>`}</div>` : ""}</div>`;
}
function photoHtml(r) {
  const c = photos.get(selectedId);
  if (!r.hasPhoto) return '<div class="photo ph">Pas de photo</div>';
  if (c && c.ts === (r.photoTs || 0)) return c.data ? `<img class="photo" src="${esc(c.data)}" alt="Photo de ${esc(r.prenom)} ${esc(r.nom)}">` : '<div class="photo ph">Photo indisponible</div>';
  loadPhoto(selectedId, r.photoTs || 0);
  return '<div class="photo ph">Chargement…</div>';
}
async function loadPhoto(id, ts) {
  const key = id + ":" + ts; if (loadingPhotos.has(key)) return; loadingPhotos.add(key);
  let data = null;
  try { const s = await getDoc(doc(db, "photos", id)); if (s.exists()) data = s.data().data; } catch (e) { }
  photos.set(id, { ts, data }); loadingPhotos.delete(key);
  if (selectedId === id) updateDetail();
}
function fileToThumb(file) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const W = 240, H = 320, k = Math.max(W / img.width, H / img.height);
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
      g.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k);
      URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Image illisible. Utilise un fichier JPG, PNG ou WebP.")); };
    img.src = url;
  });
}
async function uploadPhoto(file) {
  const id = selectedId, r = records.get(id); if (!file || !r) return;
  const data = await fileToThumb(file), ts = Date.now(), batch = writeBatch(db);
  batch.set(doc(db, "photos", id), { data, by: me.name, ts });
  batch.update(doc(db, "records", id), { hasPhoto: true, photoTs: ts, updatedBy: me.name, updatedByUid: me.uid, updatedAt: ts });
  logAct(batch, "fiche_modifiee", recLabel(r));
  await batch.commit(); photos.set(id, { ts, data }); updateDetail(); toast("Photo enregistrée.");
}
function findDups(nom, prenom, excludeId) {
  const a = nrm(nom), b = nrm(prenom); if (!a || !b) return [];
  return liveRecords().filter(([id, r]) => id !== excludeId && ((nrm(r.nom) === a && nrm(r.prenom) === b) || (nrm(r.nom) === b && nrm(r.prenom) === a)));
}
function updateDupHint() {
  const h = $("#dup-hint"), f = $("#f-nom"); if (!h || !f) return;
  const form = f.closest("form");
  const d = form.dataset.id ? [] : findDups($("#f-nom").value, $("#f-prenom").value);
  h.innerHTML = d.length ? `<div class="dup"><b>Attention, cette personne a déjà une fiche :</b>${d.map(([id, r]) => `<button type="button" class="linkbtn" data-act="open-fiche" data-id="${esc(id)}">${esc(recLabel(r))}</button>`).join("")}</div>` : "";
}
function ficheForm(r) {
  r = r || {};
  openModal(`<h2>${r.ref ? "Modifier la fiche" : "Nouvelle fiche"}</h2><form data-form="fiche" data-id="${esc(r.id || "")}">
    <div class="row2"><div class="field"><label for="f-nom">Nom</label><input id="f-nom" name="nom" required maxlength="40" value="${esc(r.nom || "")}"></div><div class="field"><label for="f-prenom">Prénom</label><input id="f-prenom" name="prenom" required maxlength="40" value="${esc(r.prenom || "")}"></div></div>
    <div id="dup-hint"></div>
    <div class="row2"><div class="field"><label for="f-naiss">Date de naissance</label><input id="f-naiss" name="naissance" maxlength="30" placeholder="JJ/MM/AAAA" value="${esc(r.naissance || "")}"></div><div class="field"><label for="f-statut">Statut</label><select id="f-statut" name="statut">${STATUTS.map(s => `<option${(r.statut || "Libre") === s[0] ? " selected" : ""}>${s[0]}</option>`).join("")}</select></div></div>
    <div class="field"><label for="f-notes">Notes</label><textarea id="f-notes" name="notes" maxlength="1000" placeholder="Signes distinctifs, véhicule connu, remarques…">${esc(r.notes || "")}</textarea></div>
    <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Enregistrer</button></div></form>`);
}

/* ---------- formulaire d'infraction (code pénal) ---------- */
function codeOptions() {
  return '<option value="">Choisir une infraction…</option>' + CODE.map(([cat, items]) =>
    `<optgroup label="${esc(cat)}">${items.map(it => `<option value="${esc(it[0])}">${esc(it[0])} — ${it[1] ? it[1] + " min · " : ""}${euro(it[2])}</option>`).join("")}</optgroup>`).join("") +
    '<option value="__autre">Autre (hors code pénal)</option>';
}
function lineHtml() {
  return `<div class="line"><div class="field"><span class="lbl">Infraction</span><select class="l-code" aria-label="Infraction">${codeOptions()}</select></div>
    <div class="field l-custom" hidden><span class="lbl">Nature (hors code pénal)</span><input class="l-nature" maxlength="60" aria-label="Nature de l'infraction"></div>
    <div class="mods"><label class="chk"><input type="checkbox" class="l-tent"> Tentative (moitié)</label><label class="chk"><input type="checkbox" class="l-rec"> Récidive (+50 %)</label><button type="button" class="btn small danger l-del" data-act="del-line">Retirer la ligne</button></div>
    <div class="row2"><div class="field"><span class="lbl">Prison (min)</span><input type="number" class="l-prison" min="0" step="0.5" value="0" aria-label="Prison en minutes"></div><div class="field"><span class="lbl">Amende (€)</span><input type="number" class="l-amende" min="0" step="1" value="0" aria-label="Amende en euros"></div></div>
    <p class="sub2 l-hint"></p></div>`;
}
function infForm() {
  openModal(`<h2>Ajouter au casier</h2><form data-form="infraction" data-id="${esc(selectedId)}">
    <div class="field"><label for="i-date">Date des faits</label><input id="i-date" name="date" maxlength="30" placeholder="JJ/MM/AAAA" required></div>
    <div id="lines">${lineHtml()}</div>
    <button type="button" class="btn small" data-act="add-line">+ Autre infraction (même procédure)</button>
    <div id="ftotal"></div>
    <div class="field"><label for="i-desc">Notes</label><textarea id="i-desc" name="desc" maxlength="600" placeholder="Lieu, circonstances, véhicule…"></textarea></div>
    <p class="sub2">Rappels : pour un même acte, retiens uniquement la forme la plus grave. Complicité : même peine que l'auteur. Toute arme ou drogue illégale est confisquée. Les cases prison et amende restent modifiables.</p>
    <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Ajouter au casier</button></div></form>`);
  updateFormTotals();
}
function recalcLine(line, fromSelect) {
  const code = line.querySelector(".l-code").value;
  line.querySelector(".l-custom").hidden = code !== "__autre";
  const rec = line.querySelector(".l-rec"), hint = line.querySelector(".l-hint");
  if (fromSelect) {
    const r = records.get(selectedId);
    const prior = !!code && code !== "__autre" && !!r && (r.infractions || []).some(i => i.nature === code);
    rec.checked = prior;
    hint.textContent = prior ? "Déjà au casier : récidive appliquée (tu peux la décocher)." : "";
  }
  const it = FLAT[code];
  if (it) {
    const c = calcPeine(it, line.querySelector(".l-tent").checked, rec.checked);
    line.querySelector(".l-prison").value = c.prison;
    line.querySelector(".l-amende").value = c.amende;
  }
  updateFormTotals();
}
function updateFormTotals() {
  const t = $("#ftotal"); if (!t) return;
  const lines = [...document.querySelectorAll("#lines .line")];
  const p = lines.reduce((s, l) => s + (Number(l.querySelector(".l-prison").value) || 0), 0);
  const a = lines.reduce((s, l) => s + (Number(l.querySelector(".l-amende").value) || 0), 0);
  t.innerHTML = `<span>Prison cumulée${p > MAX_PRISON ? " (plafonnée à " + MAX_PRISON + " min)" : ""}</span><span class="mono">${Math.min(p, MAX_PRISON)} min</span><span>Amendes</span><span class="mono">${euro(a)}</span>`;
}

/* ---------- véhicules ---------- */
function ownerDatalist() { return `<datalist id="fiche-list">${liveRecords().map(([, r]) => `<option value="${esc(recLabel(r))}">`).join("")}</datalist>`; }
function matchOwner(label) { const x = String(label || "").trim(); const f = liveRecords().find(([, r]) => recLabel(r) === x); return f ? { id: f[0], name: f[1].nom + " " + f[1].prenom } : { id: "", name: x }; }
function updateVehicules() {
  const el = $("#veh"); if (!el) return;
  if (!el.dataset.ready) {
    el.dataset.ready = "1";
    el.innerHTML = `<div class="bar"><div class="grow"><input id="vq" type="search" aria-label="Rechercher un véhicule" placeholder="Rechercher une plaque, un modèle ou un propriétaire" value="${esc(vq)}"></div>${isMgr() ? '<button class="btn primary" data-act="new-veh">Ajouter un véhicule</button>' : ""}</div><div class="panel" id="vlist"></div>`;
  }
  const q = nrm(vq);
  const list = [...vehicles.entries()].map(([id, v]) => Object.assign({ id }, v)).filter(v => !q || nrm(v.plaque + v.modele + v.owner + v.couleur).includes(q)).sort((a, b) => (a.plaque || "").localeCompare(b.plaque || ""));
  $("#vlist").innerHTML = !loaded.vehicules && !loaded.vehicles ? '<div class="empty">Chargement…</div>' : !vehicles.size ? `<div class="empty"><b>Aucun véhicule enregistré</b>${isMgr() ? "Ajoute un véhicule avec sa plaque pour le retrouver lors d'un contrôle." : ""}</div>` : !list.length ? '<div class="empty"><b>Aucun résultat</b>Vérifie la plaque ou le nom.</div>' :
    list.map(v => `<div class="req"><div class="top2"><span><span class="plate">${esc(v.plaque)}</span> <b>${esc(v.modele || "Modèle inconnu")}</b>${v.couleur ? " · " + esc(v.couleur) : ""}</span><span class="pill ${vslug(v.statut)}">${esc(v.statut || "Normal")}</span></div>
      <div class="sub">Propriétaire : ${v.recordId && records.has(v.recordId) ? `<button class="linkbtn" data-act="open-fiche" data-id="${esc(v.recordId)}">${esc(v.owner)}</button>` : esc(v.owner || "inconnu")}</div>${v.notes ? `<p>${esc(v.notes)}</p>` : ""}
      ${isMgr() ? `<div class="acts"><button class="btn small" data-act="edit-veh" data-id="${esc(v.id)}">Modifier</button>${delBtn("veh:" + v.id, "del-veh", v.id)}</div>` : ""}</div>`).join("");
}
function vehForm(v) {
  v = v || {};
  openModal(`<h2>${v.plaque ? "Modifier le véhicule" : "Ajouter un véhicule"}</h2><form data-form="vehicule" data-id="${esc(v.id || "")}">
    <div class="row2"><div class="field"><label for="v-plaque">Plaque</label><input id="v-plaque" name="plaque" required maxlength="12" value="${esc(v.plaque || "")}" ${v.id ? "readonly" : ""} placeholder="AB-123-CD"></div><div class="field"><label for="v-statut">Statut</label><select id="v-statut" name="statut">${VEH_STATUTS.map(s => `<option${(v.statut || "Normal") === s[0] ? " selected" : ""}>${s[0]}</option>`).join("")}</select></div></div>
    <div class="row2"><div class="field"><label for="v-modele">Modèle</label><input id="v-modele" name="modele" maxlength="40" value="${esc(v.modele || "")}"></div><div class="field"><label for="v-couleur">Couleur</label><input id="v-couleur" name="couleur" maxlength="30" value="${esc(v.couleur || "")}"></div></div>
    <div class="field"><label for="v-owner">Propriétaire</label><input id="v-owner" name="owner" list="fiche-list" maxlength="80" value="${esc(v.recordId && records.get(v.recordId) ? recLabel(records.get(v.recordId)) : (v.owner || ""))}" placeholder="Tape un nom pour choisir une fiche">${ownerDatalist()}</div>
    <div class="field"><label for="v-notes">Notes</label><textarea id="v-notes" name="notes" maxlength="400"></textarea></div>
    <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Enregistrer</button></div></form>`);
  if (v.notes) $("#v-notes").value = v.notes;
}

/* ---------- mandats ---------- */
function updateMandats() {
  const el = $("#war"); if (!el) return;
  if (!el.dataset.ready) {
    el.dataset.ready = "1";
    el.innerHTML = `<div class="bar"><div class="grow"><input id="wq" type="search" aria-label="Rechercher un mandat" placeholder="Rechercher un nom ou un motif" value="${esc(wq)}"></div>${isMgr() ? '<button class="btn primary" data-act="new-war">Émettre un mandat</button>' : ""}</div><div id="wbody"></div>`;
  }
  const q = nrm(wq);
  const all = [...warrants.entries()].map(([id, w]) => Object.assign({ id }, w)).filter(w => !q || nrm(w.cible + w.motif).includes(q)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const act = all.filter(w => w.statut === "actif"), clos = all.filter(w => w.statut !== "actif").slice(0, 30);
  const row = w => `<div class="req"><div class="top2"><b>${w.recordId && records.has(w.recordId) ? `<button class="linkbtn" data-act="open-fiche" data-id="${esc(w.recordId)}">${esc(w.cible)}</button>` : esc(w.cible)}</b><span class="pill ${w.statut === "actif" ? "recherche" : "libre"}">${w.statut === "actif" ? "Actif" : "Clos"}</span></div>
    <p>${esc(w.motif)}</p><div class="sub">Émis par ${esc(w.createdBy)} · ${fmt(w.createdAt)}${w.statut !== "actif" ? " · clos par " + esc(w.closedBy || "?") + " le " + fmt(w.closedAt) : ""}</div>
    ${isMgr() ? `<div class="acts">${w.statut === "actif" ? `<button class="btn small primary" data-act="close-war" data-id="${esc(w.id)}">Clôturer</button>` : ""}${isCreateur() ? delBtn("war:" + w.id, "del-war", w.id) : ""}</div>` : ""}</div>`;
  $("#wbody").innerHTML = !loaded.warrants ? '<div class="panel empty">Chargement…</div>' :
    `<h2 class="h2s" style="margin-top:0">Mandats actifs (${act.length})</h2><div class="panel">${act.length ? act.map(row).join("") : '<div class="empty">Aucun mandat actif.</div>'}</div>` +
    (clos.length ? `<h2 class="h2s">Mandats clos</h2><div class="panel">${clos.map(row).join("")}</div>` : "");
}
function warForm() {
  openModal(`<h2>Émettre un mandat de recherche</h2><form data-form="mandat">
    <div class="field"><label for="w-cible">Personne recherchée</label><input id="w-cible" name="cible" list="fiche-list" required maxlength="80" placeholder="Tape un nom pour choisir une fiche, ou un nom libre">${ownerDatalist()}</div>
    <div class="field"><label for="w-motif">Motif</label><textarea id="w-motif" name="motif" required maxlength="500" placeholder="Faits reprochés, description, dernière position connue…"></textarea></div>
    <p class="sub2">Pense aussi à passer le statut de la fiche sur « Recherché ».</p>
    <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Émettre le mandat</button></div></form>`);
}

/* ---------- rapports d'intervention ---------- */
const REPORT_TYPES = ["Contrôle routier", "Interpellation", "Perquisition", "Patrouille", "Course-poursuite", "Prise d'otage", "Autre"];
function updateRapports() {
  const el = $("#rep"); if (!el) return;
  if (!el.dataset.ready) {
    el.dataset.ready = "1";
    el.innerHTML = `<div class="bar"><div class="grow"><input id="rq" type="search" aria-label="Rechercher un rapport" placeholder="Rechercher un lieu, une personne ou un agent" value="${esc(rq)}"></div><button class="btn primary" data-act="new-rep">Nouveau rapport</button></div><div class="panel" id="rlist"></div>`;
  }
  const q = nrm(rq);
  const list = [...reports.entries()].map(([id, r]) => Object.assign({ id }, r)).filter(r => !q || nrm(r.type + r.lieu + r.personnes + r.resume + r.by).includes(q));
  $("#rlist").innerHTML = !loaded.reports ? '<div class="empty">Chargement…</div>' : !reports.size ? '<div class="empty"><b>Aucun rapport</b>Chaque agent peut rédiger un rapport après une intervention.</div>' : !list.length ? '<div class="empty"><b>Aucun résultat</b></div>' :
    list.map(r => `<div class="req"><div class="top2"><b>${esc(r.type)}${r.lieu ? " · " + esc(r.lieu) : ""}</b><span class="sub">${esc(r.date || fmtDay(r.ts))}</span></div>
      <div class="sub">Rédigé par ${esc(r.by)} · ${fmt(r.ts)}</div>${r.personnes ? `<p><b>Personnes :</b> ${esc(r.personnes)}</p>` : ""}
      <details><summary>Lire le rapport</summary><p class="pre">${esc(r.resume)}</p></details>${isMgr() ? `<div class="acts">${delBtn("rep:" + r.id, "del-rep", r.id)}</div>` : ""}</div>`).join("");
}
function repForm() {
  openModal(`<h2>Nouveau rapport d'intervention</h2><form data-form="rapport">
    <div class="row2"><div class="field"><label for="r-type">Type</label><select id="r-type" name="type">${REPORT_TYPES.map(t => `<option>${esc(t)}</option>`).join("")}</select></div><div class="field"><label for="r-date">Date</label><input id="r-date" name="date" maxlength="30" value="${fmtDay(Date.now())}"></div></div>
    <div class="field"><label for="r-lieu">Lieu</label><input id="r-lieu" name="lieu" maxlength="80" placeholder="ex. Pillbox Hill, Route 68"></div>
    <div class="field"><label for="r-pers">Personnes impliquées</label><input id="r-pers" name="personnes" maxlength="200" placeholder="Noms des suspects, victimes, agents présents"></div>
    <div class="field"><label for="r-resume">Résumé</label><textarea id="r-resume" name="resume" required maxlength="2000" placeholder="Ce qui s'est passé, dans l'ordre."></textarea></div>
    <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Enregistrer le rapport</button></div></form>`);
}

/* ---------- demandes ---------- */
function updateDemandes() {
  const el = $("#reqs"); if (!el) return;
  const all = [...requests.entries()].map(([id, r]) => Object.assign({}, r, { id })).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const card = r => `<div class="req"><div class="top2"><b>${esc(r.type)} · ${esc(r.cible)}</b><span class="pill ${r.statut === "attente" ? "attente" : r.statut === "acceptee" ? "acceptee" : "refusee"}">${r.statut === "attente" ? "En attente" : r.statut === "acceptee" ? "Acceptée" : "Refusée"}</span></div>
    ${r.details ? `<p>${esc(r.details)}</p>` : ""}<div class="sub">Demandé par ${esc(r.byName)} · ${fmt(r.ts)}</div>
    ${r.statut !== "attente" ? `<div class="sub">${r.statut === "acceptee" ? "Acceptée" : "Refusée"} par ${esc(r.decidedBy)} · ${fmt(r.decidedAt)}${r.note ? " — " + esc(r.note) : ""}</div>` : ""}
    ${r.statut === "attente" && isMgr() ? `<div class="acts"><button class="btn small primary" data-act="decide" data-id="${esc(r.id)}" data-d="acceptee">Accepter</button><button class="btn small danger" data-act="decide" data-id="${esc(r.id)}" data-d="refusee">Refuser</button></div>` : ""}</div>`;
  const pend = all.filter(r => r.statut === "attente"), done = all.filter(r => r.statut !== "attente");
  el.innerHTML = `<div class="bar"><div class="grow"><b>${isMgr() ? "Demandes de casier de tous les agents" : "Mes demandes de casier"}</b></div><button class="btn primary" data-act="new-demande">Nouvelle demande</button></div>` +
    (!loaded.requests ? '<div class="panel empty">Chargement…</div>' : !all.length ? '<div class="panel empty"><b>Aucune demande</b>Une demande permet de faire ouvrir ou mettre à jour un casier par le créateur ou un gestionnaire.</div>' :
      `<h2 class="h2s">En attente (${pend.length})</h2><div class="panel">${pend.length ? pend.map(card).join("") : '<div class="empty">Rien en attente.</div>'}</div>` +
      (done.length ? `<h2 class="h2s">Traitées</h2><div class="panel">${done.map(card).join("")}</div>` : ""));
}

/* ---------- agents, invitations, inscription libre, grades ---------- */
function updateAgents() {
  const el = $("#ag"); if (!el) return;
  const list = [...agents.entries()].map(([uid, a]) => Object.assign({}, a, { uid })).sort((a, b) => (a.name || "").localeCompare(b.name || "", "fr"));
  if (!el.dataset.ready) {
    el.dataset.ready = "1";
    el.innerHTML = `<div class="panes"><div><h2 class="h2s" style="margin-top:0">Comptes</h2><div class="panel" id="aglist"></div>
      <h2 class="h2s">Promotions récentes</h2><div class="panel" id="promlist"></div></div>
      <div>${isCreateur() ? `<h2 class="h2s" style="margin-top:0">Inscription libre</h2><div class="panel detail" id="signup"></div><h2 class="h2s">Inviter des recrues</h2>` : `<h2 class="h2s" style="margin-top:0">Inviter des recrues</h2>`}<div class="panel detail">
        <p class="sub2" style="margin-top:0">Génère un code par recrue et envoie-le-lui. Elle crée elle-même son compte sur l'écran de connexion avec « J'ai un code d'invitation ». Chaque code ne marche qu'une seule fois.</p>
        <div class="row2"><div class="field"><label for="inv-role">Rôle de la recrue</label><select id="inv-role"><option value="gestionnaire">Gestionnaire (modifie les casiers, traite les demandes)</option><option value="agent">Agent (consulte, fait des demandes)</option></select></div>
        <div class="field" style="align-self:end"><button type="button" class="btn primary" data-act="gen-invite">Générer un code</button></div></div>
        <div id="invlist"></div></div>
      <h2 class="h2s">Créer un compte à la main</h2><div class="panel detail"><form data-form="agent" autocomplete="off">
      <div class="row2"><div class="field"><label for="a-ident">Identifiant</label><input id="a-ident" name="ident" required minlength="3" maxlength="24" autocapitalize="off"></div><div class="field"><label for="a-name">Nom RP</label><input id="a-name" name="name" required maxlength="40"></div></div>
      <div class="row2"><div class="field"><label for="a-grade">Grade</label><select id="a-grade" name="grade">${gradeOptions(LOWEST_GRADE)}</select></div><div class="field"><label for="a-role">Rôle</label><select id="a-role" name="role"><option value="agent">Agent (consulte, fait des demandes)</option>${isCreateur() ? '<option value="gestionnaire">Gestionnaire (gère casiers et demandes)</option>' : ""}</select></div></div>
      <div class="field"><label for="a-pw">Mot de passe</label><input id="a-pw" name="pw" type="text" required minlength="6" autocomplete="off"></div>
      <p class="sub2">Pour changer un mot de passe, supprime le compte puis recrée-le avec un autre identifiant.</p><p class="err form-err"></p><button class="btn primary" type="submit">Créer le compte</button></form></div></div></div>`;
  }
  $("#aglist").innerHTML = list.map(a => `<div class="req"><div class="top2"><b>${esc(a.name)}</b><span class="pill attente">${ROLE[a.role]}</span></div><div class="sub"><span class="mono">${esc(a.ident || "")}</span> · ${esc(a.grade || "")}</div>${isCreateur() ? `<div class="acts"><button class="btn small" data-act="promote" data-id="${esc(a.uid)}">Changer le grade</button>${a.role !== "createur" ? `<button class="btn small" data-act="set-role" data-id="${esc(a.uid)}" data-role="${a.role === "agent" ? "gestionnaire" : "agent"}">${a.role === "agent" ? "Passer gestionnaire" : "Passer agent"}</button><button class="btn small danger" data-act="del-agent" data-id="${esc(a.uid)}">Supprimer le compte</button>` : ""}</div>` : ""}</div>`).join("") || '<div class="empty">Aucun compte.</div>';
  const pr = [...promotions.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 15);
  $("#promlist").innerHTML = !loaded.promotions ? '<div class="empty">Chargement…</div>' : pr.length ? pr.map(p => `<div class="req"><div class="top2"><span><b>${esc(p.name)}</b> : ${esc(p.from || "—")} → <b>${esc(p.to)}</b></span><span class="sub">${fmt(p.ts)}</span></div><div class="sub">Par ${esc(p.by)}${p.note ? " — " + esc(p.note) : ""}</div></div>`).join("") : '<div class="empty">Aucune promotion enregistrée.</div>';
  renderSignup(); renderInvites();
}
function renderSignup() {
  const el = $("#signup"); if (!el) return;
  el.innerHTML = `<p class="sub2" style="margin-top:0">Quand c'est ouvert, toute personne qui a le lien du site peut créer son compte seule, sans code. Ferme les inscriptions quand tu ne recrutes plus.</p>
    <div class="row2"><div class="field"><label for="su-role">Rôle donné aux inscrits</label><select id="su-role"><option value="gestionnaire"${settings.signupRole === "gestionnaire" ? " selected" : ""}>Gestionnaire (modifie les casiers)</option><option value="agent"${settings.signupRole === "agent" ? " selected" : ""}>Agent (consulte, fait des demandes)</option></select></div>
    <div class="field" style="align-self:end"><button type="button" class="btn ${settings.signupOpen ? "danger" : "primary"}" data-act="toggle-signup">${settings.signupOpen ? "Fermer les inscriptions" : "Ouvrir les inscriptions"}</button></div></div>
    <p><span class="pill ${settings.signupOpen ? "acceptee" : "refusee"}">${settings.signupOpen ? "Inscriptions ouvertes" : "Inscriptions fermées"}</span></p>`;
}
function renderInvites() {
  const el = $("#invlist"); if (!el) return;
  if (!loaded.invites) { el.innerHTML = '<p class="sub2">Chargement…</p>'; return; }
  const list = [...invites.entries()].map(([code, v]) => Object.assign({}, v, { code })).sort((a, b) => (a.used ? 1 : 0) - (b.used ? 1 : 0) || (b.ts || 0) - (a.ts || 0)).slice(0, 40);
  el.innerHTML = list.length ? '<div class="panel" style="margin-top:6px">' + list.map(v => `<div class="req"><div class="top2"><span class="mono code">${esc(v.code)}</span><span class="pill ${v.used ? "acceptee" : "attente"}">${v.used ? "Utilisé" : "Libre"}</span></div>
    <div class="sub">${ROLE[v.role] || esc(v.role)} · créé par ${esc(v.createdBy || "?")} · ${fmt(v.ts)}${v.used ? " · utilisé par " + esc(v.usedByName || "?") + " le " + fmt(v.usedAt) : ""}</div>
    ${v.used ? "" : `<div class="acts"><button class="btn small primary" data-act="copy-invite" data-code="${esc(v.code)}">Copier le message</button><button class="btn small danger" data-act="del-invite" data-code="${esc(v.code)}">Supprimer</button></div>`}</div>`).join("") + '</div>' : '<p class="sub2">Aucun code pour l\'instant.</p>';
}
function promoForm(uid) {
  const a = agents.get(uid); if (!a) return;
  openModal(`<h2>Changer le grade</h2><p class="sub2" style="margin-top:0">${esc(a.name)} · grade actuel : ${esc(a.grade || "aucun")}</p><form data-form="promotion" data-id="${esc(uid)}">
    <div class="field"><label for="p-grade">Nouveau grade</label><select id="p-grade" name="grade">${gradeOptions(a.grade)}</select></div>
    <div class="field"><label for="p-note">Note (facultatif)</label><input id="p-note" name="note" maxlength="120" placeholder="ex. Promu pour son investissement"></div>
    <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Valider</button></div></form>`);
}

/* ---------- activité (créateur) ---------- */
function actText(a) {
  const l = esc(a.label || ""), n = a.n || 1;
  switch (a.action) {
    case "fiche_creee": return `a créé la fiche <b>${l}</b>`;
    case "fiche_modifiee": return `a modifié la fiche <b>${l}</b>`;
    case "infraction_ajoutee": return `a ajouté ${n} infraction${n > 1 ? "s" : ""} à <b>${l}</b>`;
    case "infraction_retiree": return `a retiré une infraction de <b>${l}</b>`;
    case "fiche_supprimee": return `a mis à la corbeille la fiche <b>${l}</b>`;
    case "fiche_restauree": return `a restauré la fiche <b>${l}</b>`;
    case "demande_traitee": return `a traité la demande <b>${l}</b>`;
    case "vehicule_ajoute": return `a ajouté le véhicule <b>${l}</b>`;
    case "mandat_emis": return `a émis un mandat contre <b>${l}</b>`;
    case "mandat_clos": return `a clôturé le mandat contre <b>${l}</b>`;
    case "rapport_cree": return `a rédigé un rapport : <b>${l}</b>`;
    default: return esc(a.action || "");
  }
}
function updateActivite() {
  const el = $("#act"); if (!el) return;
  if (!el.dataset.ready) {
    el.dataset.ready = "1";
    el.innerHTML = `<div class="bar"><div class="grow"><b>Activité des agents</b><div class="sub2">Pour suivre l'investissement de chacun (promotions, rappels à l'ordre).</div></div>
      <select id="act-period" style="width:auto" aria-label="Période"><option value="7">7 derniers jours</option><option value="30">30 derniers jours</option><option value="all">Depuis le début</option></select></div><div id="actbody"></div>`;
    $("#act-period").value = actPeriod;
  }
  const body = $("#actbody");
  if (!loaded.activity) { body.innerHTML = '<div class="panel empty">Chargement…</div>'; return; }
  const since = actPeriod === "all" ? 0 : Date.now() - Number(actPeriod) * 86400000;
  const entries = [...activity.values()].filter(a => (a.ts || 0) >= since).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const stats = new Map();
  const blank = (name, grade, known) => ({ name, grade, known, cree: 0, modif: 0, inf: 0, rap: 0, dem: 0, last: 0 });
  agents.forEach((a, uid) => stats.set(uid, blank(a.name, a.grade || ROLE[a.role], true)));
  entries.forEach(a => {
    let s = stats.get(a.uid); if (!s) { s = blank((a.name || "?") + " (compte supprimé)", "", false); stats.set(a.uid, s); }
    if (a.action === "fiche_creee") s.cree++;
    else if (a.action === "fiche_modifiee") s.modif++;
    else if (a.action === "infraction_ajoutee") s.inf += a.n || 1;
    else if (a.action === "rapport_cree") s.rap++;
    else if (a.action === "demande_traitee") s.dem++;
    if ((a.ts || 0) > s.last) s.last = a.ts;
  });
  const rows = [...stats.entries()].map(([uid, s]) => Object.assign({ uid }, s, { total: s.cree + s.modif + s.inf + s.rap + s.dem }))
    .sort((a, b) => b.total - a.total || (a.name || "").localeCompare(b.name || "", "fr"));
  const journal = entries.filter(a => actAgent === "all" || a.uid === actAgent).slice(0, 100);
  const who = actAgent === "all" ? null : stats.get(actAgent);
  body.innerHTML = `<div class="panel tblwrap"><table class="tbl"><thead><tr><th>Agent</th><th>Fiches créées</th><th>Fiches modifiées</th><th>Infractions</th><th>Rapports</th><th>Demandes</th><th>Total</th><th>Dernière activité</th><th></th></tr></thead><tbody>` +
    rows.map(r => `<tr><td><button class="linkbtn" data-act="act-filter" data-uid="${esc(r.uid)}">${esc(r.name)}</button><div class="sub2">${esc(r.grade || "")}</div></td><td>${r.cree}</td><td>${r.modif}</td><td>${r.inf}</td><td>${r.rap}</td><td>${r.dem}</td><td class="tot">${r.total}</td><td>${r.last ? fmt(r.last) : "—"}</td><td>${r.known ? `<button class="btn small" data-act="promote" data-id="${esc(r.uid)}">Grade</button>` : ""}</td></tr>`).join("") +
    `</tbody></table></div><p class="sub2" style="margin:8px 2px 0">Le total additionne fiches créées, fiches modifiées, infractions ajoutées, rapports et demandes traitées. Clique sur un nom pour voir son journal. Les 2 000 dernières actions sont prises en compte.</p>
    <div class="sect"><h3>${who ? "Journal de " + esc(who.name) : "Journal"}</h3>${who ? '<button class="btn small" data-act="act-clear">Voir tout le monde</button>' : ""}</div>
    <div class="panel">${journal.length ? journal.map(a => `<div class="req"><div class="top2"><span><b>${esc(a.name)}</b> ${actText(a)}</span><span class="sub">${fmt(a.ts)}</span></div></div>`).join("") : '<div class="empty"><b>Aucune action</b>Rien sur cette période.</div>'}</div>`;
}

/* ---------- corbeille (créateur) ---------- */
const TRASH_DAYS = 30;
function updateCorbeille() {
  const el = $("#cor"); if (!el) return;
  if (!loaded.records) { el.innerHTML = '<div class="panel empty">Chargement…</div>'; return; }
  const old = [...records.entries()].filter(([, r]) => r.deleted && Date.now() - (r.deletedAt || 0) > TRASH_DAYS * 86400000);
  if (old.length && !el.dataset.purging) {
    el.dataset.purging = "1";
    const batch = writeBatch(db);
    old.slice(0, 200).forEach(([id, r]) => { batch.delete(doc(db, "records", id)); if (r.hasPhoto) batch.delete(doc(db, "photos", id)); });
    batch.commit().then(() => toast(old.length + " fiche(s) de plus de " + TRASH_DAYS + " jours supprimée(s) définitivement.")).catch(() => { }).finally(() => { el.dataset.purging = ""; });
  }
  const list = [...records.entries()].filter(([, r]) => r.deleted).map(([id, r]) => Object.assign({ id }, r)).sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  el.innerHTML = `<div class="bar"><div class="grow"><b>Corbeille</b><div class="sub2">Les fiches supprimées restent ici ${TRASH_DAYS} jours, puis disparaissent définitivement à l'ouverture de cet onglet.</div></div></div>
    <div class="panel">${list.length ? list.map(r => { const days = Math.max(0, TRASH_DAYS - Math.floor((Date.now() - (r.deletedAt || 0)) / 86400000)); return `<div class="req"><div class="top2"><b>${esc(r.nom)} ${esc(r.prenom)}</b><span class="mono">${esc(r.ref)}</span></div>
      <div class="sub">${(r.infractions || []).length} infraction(s) · supprimée par ${esc(r.deletedBy || "?")} le ${fmt(r.deletedAt)} · encore ${days} jour(s)</div>
      <div class="acts"><button class="btn small primary" data-act="restore-fiche" data-id="${esc(r.id)}">Restaurer</button>${delBtn("purge:" + r.id, "purge-fiche", r.id, "Supprimer définitivement")}</div></div>`; }).join("") : '<div class="empty"><b>Corbeille vide</b></div>'}</div>`;
}

/* ---------- actions ---------- */
const handlers = {
  async setup(fd) {
    const ident = norm(fd.ident); if (!validId(ident)) throw new Error("Identifiant : 3 à 24 caractères (lettres, chiffres, . _ -).");
    await refreshSetup(); if (setupDone) throw new Error("Le site est déjà configuré. Utilise la connexion.");
    settingUp = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, toEmail(ident), fd.pw);
      const uid = cred.user.uid;
      const profile = { ident, name: fd.name.trim(), grade: GRADES[0][1][0], role: "createur", ts: Date.now() };
      const batch = writeBatch(db);
      batch.set(doc(db, "meta", "setup"), { uid, ts: Date.now() });
      batch.set(doc(db, "agents", uid), profile);
      await batch.commit();
      me = Object.assign({ uid }, profile); setupDone = true; settingUp = false;
      startApp();
    } catch (e) { settingUp = false; gateError = errMsg(e); try { if (auth.currentUser) await auth.currentUser.delete(); } catch (x) { } throw e; }
  },
  async join(fd) {
    const ident = norm(fd.ident); if (!validId(ident)) throw new Error("Identifiant : 3 à 24 caractères (lettres, chiffres, . _ -).");
    const name = fd.name.trim(), rawCode = String(fd.code || "").trim();
    await refreshSetup();
    let code = "", role, invRef = null;
    if (rawCode) {
      code = normCode(rawCode); if (!code) throw new Error("Le code d'invitation doit contenir 12 caractères (XXXX-XXXX-XXXX).");
      invRef = doc(db, "invites", code); const inv = await getDoc(invRef);
      if (!inv.exists() || inv.data().used) throw new Error("Code d'invitation invalide ou déjà utilisé.");
      role = inv.data().role;
    } else {
      if (!settings.signupOpen) throw new Error("Les inscriptions sont fermées : demande un code d'invitation.");
      role = settings.signupRole;
    }
    settingUp = true; let cred;
    try { cred = await createUserWithEmailAndPassword(auth, toEmail(ident), fd.pw); } catch (e) { settingUp = false; throw e; }
    const uid = cred.user.uid;
    const profile = code ? { ident, name, grade: LOWEST_GRADE, role, invite: code, ts: Date.now() } : { ident, name, grade: LOWEST_GRADE, role, open: true, ts: Date.now() };
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "agents", uid), profile);
      if (invRef) batch.update(invRef, { used: true, usedBy: uid, usedByName: name, usedAt: Date.now() });
      await batch.commit();
    } catch (e) { settingUp = false; try { await cred.user.delete(); } catch (x) { } throw e; }
    me = Object.assign({ uid }, profile); settingUp = false; startApp();
  },
  async login(fd) {
    gateError = "";
    await signInWithEmailAndPassword(auth, toEmail(norm(fd.ident)), fd.pw);
  },
  async fiche(fd, ds, form) {
    const nom = fd.nom.trim(), prenom = fd.prenom.trim(); if (!nom || !prenom) throw new Error("Le nom et le prénom sont obligatoires.");
    if (!ds.id && findDups(nom, prenom).length && form.dataset.dupok !== "1") {
      form.dataset.dupok = "1"; const b = form.querySelector("[type=submit]"); if (b) b.textContent = "Créer quand même";
      throw new Error("Une fiche existe déjà pour cette personne (voir ci-dessus). Clique sur « Créer quand même » si c'est bien une autre personne.");
    }
    const body = { nom, prenom, naissance: fd.naissance.trim(), statut: fd.statut, notes: fd.notes.trim() };
    const batch = writeBatch(db);
    if (ds.id) {
      const old = records.get(ds.id) || {};
      batch.update(doc(db, "records", ds.id), Object.assign(body, { updatedBy: me.name, updatedByUid: me.uid, updatedAt: Date.now() }));
      logAct(batch, "fiche_modifiee", recLabel({ nom, prenom, ref: old.ref || ds.id }));
      await batch.commit(); toast("Fiche mise à jour.");
    } else {
      let ref; do { ref = "GT-" + (Math.floor(Math.random() * 90000) + 10000); } while (records.has(ref.toLowerCase()));
      batch.set(doc(db, "records", ref.toLowerCase()), Object.assign(body, { ref, infractions: [], createdBy: me.name, createdByUid: me.uid, createdAt: Date.now() }));
      logAct(batch, "fiche_creee", recLabel({ nom, prenom, ref }));
      await batch.commit(); selectedId = ref.toLowerCase(); toast("Fiche " + ref + " créée.");
    }
    closeModal();
  },
  async infraction(fd, ds, form) {
    const r = records.get(ds.id); if (!r) throw new Error("Dossier introuvable.");
    const date = fd.date.trim(), ts = Date.now(), proc = "p" + ts.toString(36);
    const items = [...form.querySelectorAll(".line")].map((l, k) => {
      const code = l.querySelector(".l-code").value;
      const nature = code === "__autre" ? l.querySelector(".l-nature").value.trim() : code;
      if (!nature) throw new Error("Choisis une infraction sur chaque ligne (ou retire la ligne vide).");
      return { id: "i" + ts.toString(36) + k + Math.floor(Math.random() * 1000), proc, ts, date, nature,
        prison: Number(l.querySelector(".l-prison").value) || 0, amende: Number(l.querySelector(".l-amende").value) || 0,
        tentative: l.querySelector(".l-tent").checked, recidive: l.querySelector(".l-rec").checked,
        desc: fd.desc.trim(), agent: me.name, agentUid: me.uid };
    });
    const batch = writeBatch(db);
    batch.update(doc(db, "records", ds.id), { infractions: arrayUnion(...items), updatedBy: me.name, updatedByUid: me.uid, updatedAt: ts });
    logAct(batch, "infraction_ajoutee", recLabel(r), items.length);
    await batch.commit(); closeModal(); toast(items.length > 1 ? "Infractions ajoutées." : "Infraction ajoutée.");
  },
  async vehicule(fd, ds) {
    const plate = normPlate(fd.plaque); if (plate.length < 2) throw new Error("Indique la plaque du véhicule.");
    const ow = matchOwner(fd.owner), now = Date.now();
    const body = { plaque: fd.plaque.trim().toUpperCase(), modele: fd.modele.trim(), couleur: fd.couleur.trim(), owner: ow.name, recordId: ow.id, statut: fd.statut, notes: fd.notes.trim() };
    const batch = writeBatch(db);
    if (ds.id) batch.update(doc(db, "vehicles", ds.id), Object.assign(body, { updatedBy: me.name, updatedAt: now }));
    else {
      if (vehicles.has(plate)) throw new Error("Cette plaque est déjà enregistrée.");
      batch.set(doc(db, "vehicles", plate), Object.assign(body, { createdBy: me.name, createdAt: now }));
      logAct(batch, "vehicule_ajoute", body.plaque + (body.modele ? " · " + body.modele : ""));
    }
    await batch.commit(); closeModal(); toast("Véhicule enregistré.");
  },
  async mandat(fd) {
    const ow = matchOwner(fd.cible); if (!ow.name) throw new Error("Indique la personne recherchée.");
    const batch = writeBatch(db);
    batch.set(doc(collection(db, "warrants")), { cible: ow.name, recordId: ow.id, motif: fd.motif.trim(), statut: "actif", createdBy: me.name, createdByUid: me.uid, createdAt: Date.now() });
    logAct(batch, "mandat_emis", ow.name);
    await batch.commit(); closeModal(); toast("Mandat émis.");
  },
  async rapport(fd) {
    const resume = fd.resume.trim(); if (!resume) throw new Error("Écris un résumé de l'intervention.");
    const body = { type: fd.type, date: fd.date.trim(), lieu: fd.lieu.trim(), personnes: fd.personnes.trim(), resume, by: me.name, byUid: me.uid, ts: Date.now() };
    const batch = writeBatch(db);
    batch.set(doc(collection(db, "reports")), body);
    logAct(batch, "rapport_cree", body.type + (body.lieu ? " · " + body.lieu : ""));
    await batch.commit(); closeModal(); toast("Rapport enregistré.");
  },
  async demande(fd) {
    if (!fd.cible.trim()) throw new Error("Indique la personne concernée.");
    await addDoc(collection(db, "requests"), { type: fd.type, cible: fd.cible.trim(), details: fd.details.trim(), statut: "attente", byUid: me.uid, byName: me.name, ts: Date.now() });
    closeModal(); toast("Demande envoyée.");
  },
  async decision(fd, ds) {
    const q = requests.get(ds.id) || {};
    const batch = writeBatch(db);
    batch.update(doc(db, "requests", ds.id), { statut: ds.d, note: fd.note.trim(), decidedBy: me.name, decidedAt: Date.now() });
    logAct(batch, "demande_traitee", (q.type || "") + " · " + (q.cible || ""));
    await batch.commit(); closeModal(); toast(ds.d === "acceptee" ? "Demande acceptée." : "Demande refusée.");
  },
  async promotion(fd, ds) {
    const a = agents.get(ds.id); if (!a) throw new Error("Compte introuvable.");
    if (fd.grade === a.grade) throw new Error("C'est déjà son grade.");
    const batch = writeBatch(db);
    batch.update(doc(db, "agents", ds.id), { grade: fd.grade });
    batch.set(doc(collection(db, "promotions")), { uid: ds.id, name: a.name, from: a.grade || "", to: fd.grade, by: me.name, note: fd.note.trim(), ts: Date.now() });
    await batch.commit(); closeModal(); toast("Grade modifié.");
  },
  async annonce(fd) {
    await setDoc(doc(db, "meta", "announcement"), { text: fd.text.trim(), by: me.name, ts: Date.now() });
    closeModal(); toast(fd.text.trim() ? "Annonce publiée." : "Annonce retirée.");
  },
  async agent(fd, ds, form) {
    const ident = norm(fd.ident); if (!validId(ident)) throw new Error("Identifiant : 3 à 24 caractères (lettres, chiffres, . _ -).");
    const role = isCreateur() ? fd.role : "agent";
    // Deuxième instance Firebase : crée le compte sans déconnecter le créateur
    const sec = initializeApp(firebaseConfig, "secondary-" + Date.now());
    let uid;
    try {
      const sa = getAuth(sec);
      const cred = await createUserWithEmailAndPassword(sa, toEmail(ident), fd.pw);
      uid = cred.user.uid; await signOut(sa);
    } finally { await deleteApp(sec); }
    await setDoc(doc(db, "agents", uid), { ident, name: fd.name.trim(), grade: fd.grade || LOWEST_GRADE, role, ts: Date.now() });
    form.reset(); toast("Compte " + ident + " créé.");
  }
};
document.addEventListener("submit", async e => {
  const f = e.target.closest("form[data-form]"); if (!f) return; e.preventDefault();
  const btn = f.querySelector("[type=submit]"), errEl = f.querySelector(".form-err"); if (errEl) errEl.textContent = "";
  if (btn) btn.disabled = true;
  try { await handlers[f.dataset.form](Object.fromEntries(new FormData(f)), f.dataset, f); }
  catch (err) { const m = errMsg(err); if (errEl) errEl.textContent = m; else toast(m); }
  finally { if (btn) btn.disabled = false; }
});
document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "q") { queryText = t.value; updateList(); }
  else if (t.id === "vq") { vq = t.value; updateVehicules(); }
  else if (t.id === "wq") { wq = t.value; updateMandats(); }
  else if (t.id === "rq") { rq = t.value; updateRapports(); }
  else if (t.id === "f-nom" || t.id === "f-prenom") {
    const form = t.closest("form"); form.dataset.dupok = "";
    if (!form.dataset.id) { const b = form.querySelector("[type=submit]"); if (b) b.textContent = "Enregistrer"; }
    updateDupHint();
  }
  else if (t.classList && (t.classList.contains("l-prison") || t.classList.contains("l-amende"))) updateFormTotals();
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "flt") { filter = t.value; updateList(); }
  else if (t.id === "act-period") { actPeriod = t.value; updateActivite(); }
  else if (t.id === "photo-in") { const f = t.files && t.files[0]; t.value = ""; if (f) uploadPhoto(f).catch(err => toast(errMsg(err))); }
  else if (t.id === "su-role") setDoc(doc(db, "meta", "settings"), { signupOpen: !!settings.signupOpen, signupRole: t.value }).then(() => toast("Rôle des inscrits modifié.")).catch(err => toast(errMsg(err)));
  else if (t.classList && t.classList.contains("l-code")) recalcLine(t.closest(".line"), true);
  else if (t.classList && (t.classList.contains("l-tent") || t.classList.contains("l-rec"))) recalcLine(t.closest(".line"), false);
});
document.addEventListener("click", async e => {
  const t = e.target.closest("[data-act]"); if (!t) return;
  const act = t.dataset.act, id = t.dataset.id;
  if (act === "overlay") { if (e.target === t) closeModal(); return; }
  try {
    if (act === "close") closeModal();
    else if (act === "logout") await logout();
    else if (act === "tab") { tab = t.dataset.tab; confirmKey = ""; renderTab(); }
    else if (act === "select") { selectedId = id; confirmKey = ""; updateList(); updateDetail(); if (window.innerWidth <= 820) $("#detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
    else if (act === "open-fiche") openFiche(id);
    else if (act === "ask-key") { confirmKey = t.dataset.key; refreshData(); }
    else if (act === "cancel-key") { confirmKey = ""; refreshData(); }
    else if (act === "new-fiche") ficheForm();
    else if (act === "edit-fiche") ficheForm(Object.assign({}, records.get(selectedId), { id: selectedId }));
    else if (act === "add-inf") infForm();
    else if (act === "add-line") { $("#lines").insertAdjacentHTML("beforeend", lineHtml()); updateFormTotals(); }
    else if (act === "del-line") { const ls = document.querySelectorAll("#lines .line"); if (ls.length > 1) { t.closest(".line").remove(); updateFormTotals(); } }
    else if (act === "del-inf") {
      const r = records.get(selectedId), batch = writeBatch(db);
      batch.update(doc(db, "records", selectedId), { infractions: (r.infractions || []).filter(i => i.id !== t.dataset.iid), updatedBy: me.name, updatedByUid: me.uid, updatedAt: Date.now() });
      logAct(batch, "infraction_retiree", recLabel(r)); await batch.commit(); toast("Infraction retirée.");
    }
    else if (act === "confirm-del") {
      const fid = selectedId, r = records.get(fid), batch = writeBatch(db);
      batch.update(doc(db, "records", fid), { deleted: true, deletedAt: Date.now(), deletedBy: me.name, deletedByUid: me.uid });
      logAct(batch, "fiche_supprimee", recLabel(r));
      await batch.commit(); selectedId = null; confirmKey = ""; toast("Fiche mise à la corbeille.");
    }
    else if (act === "restore-fiche") {
      const r = records.get(id), batch = writeBatch(db);
      batch.update(doc(db, "records", id), { deleted: false, restoredBy: me.name, restoredAt: Date.now() });
      logAct(batch, "fiche_restauree", recLabel(r)); await batch.commit(); toast("Fiche restaurée.");
    }
    else if (act === "purge-fiche") {
      const r = records.get(id), batch = writeBatch(db);
      batch.delete(doc(db, "records", id)); if (r && r.hasPhoto) batch.delete(doc(db, "photos", id));
      await batch.commit(); photos.delete(id); confirmKey = ""; toast("Fiche supprimée définitivement.");
    }
    else if (act === "photo-pick") $("#photo-in").click();
    else if (act === "photo-del") {
      const fid = selectedId, r = records.get(fid), batch = writeBatch(db);
      batch.delete(doc(db, "photos", fid));
      batch.update(doc(db, "records", fid), { hasPhoto: false, updatedBy: me.name, updatedByUid: me.uid, updatedAt: Date.now() });
      logAct(batch, "fiche_modifiee", recLabel(r)); await batch.commit(); photos.delete(fid); toast("Photo retirée.");
    }
    else if (act === "new-veh") vehForm();
    else if (act === "edit-veh") vehForm(Object.assign({ id }, vehicles.get(id)));
    else if (act === "del-veh") { await deleteDoc(doc(db, "vehicles", id)); confirmKey = ""; toast("Véhicule supprimé."); }
    else if (act === "new-war") warForm();
    else if (act === "close-war") {
      const w = warrants.get(id), batch = writeBatch(db);
      batch.update(doc(db, "warrants", id), { statut: "clos", closedBy: me.name, closedAt: Date.now() });
      logAct(batch, "mandat_clos", w ? w.cible : ""); await batch.commit(); toast("Mandat clôturé.");
    }
    else if (act === "del-war") { await deleteDoc(doc(db, "warrants", id)); confirmKey = ""; toast("Mandat supprimé."); }
    else if (act === "new-rep") repForm();
    else if (act === "del-rep") { await deleteDoc(doc(db, "reports", id)); confirmKey = ""; toast("Rapport supprimé."); }
    else if (act === "edit-annonce") openModal(`<h2>Annonce</h2><form data-form="annonce"><div class="field"><label for="an-text">Message affiché à tous en haut du site</label><textarea id="an-text" name="text" maxlength="500" placeholder="Laisse vide pour retirer l'annonce."></textarea></div><p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Publier</button></div></form>`);
    else if (act === "promote") promoForm(id);
    else if (act === "gate-join") { gateError = ""; renderGate("join"); }
    else if (act === "gate-login") { gateError = ""; renderGate("login"); }
    else if (act === "gen-invite") { const code = makeCode(); await setDoc(doc(db, "invites", code), { role: $("#inv-role").value, used: false, createdBy: me.name, createdByUid: me.uid, ts: Date.now() }); toast("Code créé : " + code); }
    else if (act === "copy-invite") {
      const msg = "Code d'invitation Golden Town RP : " + t.dataset.code + "\nOuvre " + location.origin + location.pathname + " , clique sur « J'ai un code d'invitation » et crée ton compte.";
      try { await navigator.clipboard.writeText(msg); toast("Message copié."); } catch (x) { toast("Copie impossible : note le code " + t.dataset.code); }
    }
    else if (act === "del-invite") { await deleteDoc(doc(db, "invites", t.dataset.code)); toast("Code supprimé."); }
    else if (act === "toggle-signup") { await setDoc(doc(db, "meta", "settings"), { signupOpen: !settings.signupOpen, signupRole: $("#su-role").value }); toast(!settings.signupOpen ? "Inscriptions ouvertes." : "Inscriptions fermées."); }
    else if (act === "set-role") { await updateDoc(doc(db, "agents", id), { role: t.dataset.role }); toast("Rôle modifié."); }
    else if (act === "del-agent") { await deleteDoc(doc(db, "agents", id)); toast("Compte retiré. Il n'a plus aucun accès."); }
    else if (act === "act-filter") { actAgent = t.dataset.uid; updateActivite(); }
    else if (act === "act-clear") { actAgent = "all"; updateActivite(); }
    else if (act === "new-demande") openModal(`<h2>Nouvelle demande de casier</h2><form data-form="demande"><div class="field"><label for="d-type">Type de demande</label><select id="d-type" name="type"><option>Ouverture de casier</option><option>Ajout d'infraction</option><option>Mise à jour de statut</option><option>Consultation de casier</option></select></div>
      <div class="field"><label for="d-cible">Personne concernée</label><input id="d-cible" name="cible" required maxlength="80" placeholder="Nom et prénom (ou n° de dossier)"></div>
      <div class="field"><label for="d-details">Détails</label><textarea id="d-details" name="details" maxlength="600" placeholder="Faits, lieu, date, motif de la demande…"></textarea></div>
      <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Envoyer</button></div></form>`);
    else if (act === "decide") openModal(`<h2>${t.dataset.d === "acceptee" ? "Accepter la demande" : "Refuser la demande"}</h2><form data-form="decision" data-id="${esc(id)}" data-d="${esc(t.dataset.d)}"><div class="field"><label for="n-note">Message pour le demandeur (facultatif)</label><textarea id="n-note" name="note" maxlength="300"></textarea></div>
      <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Valider</button></div></form>`);
  } catch (err) { toast(errMsg(err)); }
});

/* ---------- démarrage ---------- */
function init() {
  if (Object.values(firebaseConfig).some(v => !v || String(v).includes("COLLE_ICI"))) { renderGate("config"); return; }
  renderGate("loading");
  app = initializeApp(firebaseConfig); auth = getAuth(app); db = getFirestore(app);
  onAuthStateChanged(auth, async user => {
    if (settingUp) return;
    if (!user) {
      teardown(); me = null; await refreshSetup();
      renderGate(setupDone ? "login" : "setup"); return;
    }
    try {
      const s = await getDoc(doc(db, "agents", user.uid));
      if (!s.exists()) { gateError = "Ce compte n'est pas autorisé. Demande au créateur de t'ajouter."; await signOut(auth); return; }
      me = Object.assign({ uid: user.uid }, s.data()); startApp();
    } catch (e) { gateError = errMsg(e); await signOut(auth); }
  });
}
init();

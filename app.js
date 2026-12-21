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
const EMAIL_DOMAIN = "goldentown.rp"; // adresse fictive : l'identifiant devient identifiant@goldentown.rp
const BADGE = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" stroke-width="2"/><polygon points="16,6 18.8,13 26,13.4 20.4,18 22.3,25 16,21 9.7,25 11.6,18 6,13.4 13.2,13" fill="currentColor"/></svg>`;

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
const agents = new Map(), records = new Map(), requests = new Map(), activity = new Map();
const loaded = { agents: false, records: false, requests: false, activity: false };
let unsubs = [];
let me = null, tab = "fiches", selectedId = null, queryText = "", filter = "all", confirmDel = null;
let actPeriod = "30", actAgent = "all";
let setupDone = null, settingUp = false, gateError = "";

const isMgr = () => !!me && (me.role === "createur" || me.role === "gestionnaire");
const fmt = ts => ts ? new Date(ts).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "";
const euro = n => (Number(n) || 0).toLocaleString("fr-FR") + " €";
const norm = s => String(s || "").trim().toLowerCase();
const validId = s => /^[a-z0-9._-]{3,24}$/.test(s);
const toEmail = ident => ident + "@" + EMAIL_DOMAIN;
const recLabel = r => r.nom + " " + r.prenom + " (" + r.ref + ")";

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
  else body = `<h2>Connexion</h2><p class="lead">Accès réservé aux membres des Forces de l'Ordre de Golden Town.</p>
    <form data-form="login"><div class="field"><label for="l-ident">Identifiant</label><input id="l-ident" name="ident" required autocomplete="username" autocapitalize="off"></div>
      <div class="field"><label for="l-pw">Mot de passe</label><input id="l-pw" name="pw" type="password" required autocomplete="current-password"></div>
      <p class="err form-err">${esc(gateError)}</p><button class="btn primary" type="submit">Se connecter</button></form>`;
  $("#app").innerHTML = `<div class="top"><div class="wrap"><div class="brand">${BADGE}<div><h1>Forces de l'Ordre</h1><small>Golden Town · RP</small></div></div></div></div><div class="gate"><div class="card">${body}</div></div>`;
}
async function refreshSetup() {
  try { setupDone = (await getDoc(doc(db, "meta", "setup"))).exists(); }
  catch (e) { setupDone = true; }
}

/* ---------- application ---------- */
function startApp() {
  tab = "fiches"; selectedId = null; confirmDel = null; queryText = ""; filter = "all"; actAgent = "all";
  loaded.agents = loaded.records = loaded.requests = loaded.activity = false;
  renderShell();
  const onErr = e => toast(errMsg(e));
  const sub = (name, map, ref) => unsubs.push(onSnapshot(ref, snap => {
    map.clear(); snap.forEach(d => map.set(d.id, d.data())); loaded[name] = true; refreshData();
  }, onErr));
  sub("agents", agents, collection(db, "agents"));
  sub("records", records, collection(db, "records"));
  sub("requests", requests, isMgr() ? collection(db, "requests") : query(collection(db, "requests"), where("byUid", "==", me.uid)));
  if (me.role === "createur") sub("activity", activity, query(collection(db, "activity"), orderBy("ts", "desc"), limit(2000)));
}
function teardown() { unsubs.forEach(u => u()); unsubs = []; agents.clear(); records.clear(); requests.clear(); activity.clear(); closeModal(); }
async function logout() { await signOut(auth); }

function renderShell() {
  const tabs = [["fiches", "Casiers"], ["demandes", "Demandes"]];
  if (isMgr()) tabs.push(["agents", "Agents"]);
  if (me.role === "createur") tabs.push(["activite", "Activité"]);
  $("#app").innerHTML = `<div class="top"><div class="wrap"><div class="brand">${BADGE}<div><h1>Forces de l'Ordre</h1><small>Golden Town · RP</small></div></div>
    <div class="who"><div><b>${esc(me.name)}</b><span>${esc(me.grade || ROLE[me.role])} · ${ROLE[me.role]}</span></div><button class="btn ghost small" data-act="logout">Déconnexion</button></div></div>
    <div class="tabs"><div class="wrap" role="tablist">${tabs.map(t => `<button class="tab" role="tab" data-act="tab" data-tab="${t[0]}" aria-selected="${t[0] === tab}">${t[1]}${t[0] === "demandes" ? '<span class="count" id="pendcount" hidden></span>' : ""}</button>`).join("")}</div></div></div>
    <main><div class="wrap" id="tabbody"></div></main>`;
  renderTab(); updateBadge();
}
function renderTab() {
  document.querySelectorAll(".tab").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  const body = $("#tabbody"); if (!body) return;
  if (tab === "fiches") {
    body.innerHTML = `<div class="bar"><div class="grow"><input id="q" type="search" aria-label="Rechercher" placeholder="Rechercher un nom, un prénom ou un n° de dossier" value="${esc(queryText)}"></div>
      <select id="flt" style="width:auto" aria-label="Filtrer par statut"><option value="all">Tous les statuts</option>${STATUTS.map(s => `<option value="${s[0]}"${filter === s[0] ? " selected" : ""}>${s[0]}</option>`).join("")}</select>
      ${isMgr() ? '<button class="btn primary" data-act="new-fiche">Nouvelle fiche</button>' : ""}</div>
      <div class="panes"><div class="panel list" id="list"></div><div class="panel" id="detail"></div></div>`;
    updateList(); updateDetail();
  } else if (tab === "demandes") { body.innerHTML = '<div id="reqs"></div>'; updateDemandes(); }
  else if (tab === "agents" && isMgr()) { body.innerHTML = '<div id="ag"></div>'; updateAgents(); }
  else if (tab === "activite" && me.role === "createur") { body.innerHTML = '<div id="act"></div>'; updateActivite(); }
}
function updateBadge() {
  const el = $("#pendcount"); if (!el) return;
  const n = [...requests.values()].filter(r => r.statut === "attente").length;
  el.textContent = n; el.hidden = !n;
}
function refreshData() {
  if (!me) return;
  const a = agents.get(me.uid);
  if (loaded.agents && !a) { logout(); return; }
  if (a) me = Object.assign({ uid: me.uid }, a);
  updateBadge();
  if (tab === "fiches") { updateList(); updateDetail(); }
  else if (tab === "demandes") updateDemandes();
  else if (tab === "agents") updateAgents();
  else if (tab === "activite") updateActivite();
}

/* ---------- casiers ---------- */
function updateList() {
  const el = $("#list"); if (!el) return;
  const q = queryText.trim().toLowerCase();
  const items = [...records.entries()].map(([id, r]) => Object.assign({}, r, { id })).filter(r => (filter === "all" || r.statut === filter) && (!q || (r.nom + " " + r.prenom + " " + r.ref).toLowerCase().includes(q))).sort((a, b) => (a.nom || "").localeCompare(b.nom || "", "fr"));
  if (!loaded.records) { el.innerHTML = '<div class="empty">Chargement des dossiers…</div>'; return; }
  if (!records.size) { el.innerHTML = `<div class="empty"><b>Aucun casier enregistré</b>${isMgr() ? "Ouvre la première fiche avec « Nouvelle fiche »." : "Les dossiers apparaîtront ici dès qu'un gestionnaire les aura créés."}</div>`; return; }
  if (!items.length) { el.innerHTML = '<div class="empty"><b>Aucun résultat</b>Essaie un autre nom ou un autre statut.</div>'; return; }
  el.innerHTML = items.map(r => `<button class="item" data-act="select" data-id="${esc(r.id)}" aria-current="${r.id === selectedId}"><div class="nm">${esc(r.nom)} ${esc(r.prenom)}</div><div class="meta"><span class="mono">${esc(r.ref)} · ${(r.infractions || []).length} infr.</span><span class="pill ${slug(r.statut)}">${esc(r.statut)}</span></div></button>`).join("");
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
  if (!r) { el.innerHTML = '<div class="empty"><b>Aucun dossier ouvert</b>Choisis un nom dans la liste pour afficher son casier.</div>'; return; }
  const inf = (r.infractions || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const total = inf.reduce((s, i) => s + (Number(i.amende) || 0), 0);
  const mg = isMgr();
  el.innerHTML = `<div class="detail"><div class="dhead"><div><div class="mono">${esc(r.ref)}</div><h2>${esc(r.nom)} ${esc(r.prenom)}</h2></div><span class="pill ${slug(r.statut)}">${esc(r.statut)}</span></div>
    <dl class="facts"><div><dt>Naissance</dt><dd>${esc(r.naissance || "Non renseignée")}</dd></div><div><dt>Infractions</dt><dd>${inf.length}</dd></div>
    <div><dt>Dossier ouvert par</dt><dd>${esc(r.createdBy || "—")}${r.createdAt ? `<div class="sub2">${fmt(r.createdAt)}</div>` : ""}</dd></div>
    <div><dt>Dernière modification</dt><dd>${r.updatedBy ? esc(r.updatedBy) + `<div class="sub2">${fmt(r.updatedAt)}</div>` : "—"}</dd></div></dl>
    ${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ""}
    <div class="sect"><h3>Casier judiciaire</h3>${mg ? '<button class="btn small primary" data-act="add-inf">Ajouter au casier</button>' : ""}</div>
    ${inf.length ? infListHtml(inf, mg) + `<div class="total"><span>Total des amendes</span><span class="mono">${euro(total)}</span></div>` : '<div class="empty">Casier vierge.</div>'}
    ${mg ? `<div class="sect"><h3>Gestion du dossier</h3></div><div class="acts"><button class="btn" data-act="edit-fiche">Modifier la fiche</button>${confirmDel === selectedId ? '<button class="btn danger" data-act="confirm-del">Confirmer la suppression</button><button class="btn" data-act="cancel-del">Annuler</button>' : '<button class="btn danger" data-act="ask-del">Supprimer la fiche</button>'}</div>` : ""}</div>`;
}
function ficheForm(r) {
  r = r || {};
  openModal(`<h2>${r.ref ? "Modifier la fiche" : "Nouvelle fiche"}</h2><form data-form="fiche" data-id="${esc(r.id || "")}">
    <div class="row2"><div class="field"><label for="f-nom">Nom</label><input id="f-nom" name="nom" required maxlength="40" value="${esc(r.nom || "")}"></div><div class="field"><label for="f-prenom">Prénom</label><input id="f-prenom" name="prenom" required maxlength="40" value="${esc(r.prenom || "")}"></div></div>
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

/* ---------- agents ---------- */
function updateAgents() {
  const el = $("#ag"); if (!el) return;
  const list = [...agents.entries()].map(([uid, a]) => Object.assign({}, a, { uid })).sort((a, b) => (a.name || "").localeCompare(b.name || "", "fr"));
  if (!el.dataset.ready) {
    el.dataset.ready = "1";
    el.innerHTML = `<div class="panes"><div><h2 class="h2s" style="margin-top:0">Comptes</h2><div class="panel" id="aglist"></div></div>
      <div><h2 class="h2s" style="margin-top:0">Créer un compte</h2><div class="panel detail"><form data-form="agent" autocomplete="off">
      <div class="row2"><div class="field"><label for="a-ident">Identifiant</label><input id="a-ident" name="ident" required minlength="3" maxlength="24" autocapitalize="off"></div><div class="field"><label for="a-name">Nom RP</label><input id="a-name" name="name" required maxlength="40"></div></div>
      <div class="row2"><div class="field"><label for="a-grade">Grade</label><input id="a-grade" name="grade" maxlength="40" value="Agent"></div><div class="field"><label for="a-role">Rôle</label><select id="a-role" name="role"><option value="agent">Agent (consulte, fait des demandes)</option>${me.role === "createur" ? '<option value="gestionnaire">Gestionnaire (gère casiers et demandes)</option>' : ""}</select></div></div>
      <div class="field"><label for="a-pw">Mot de passe</label><input id="a-pw" name="pw" type="text" required minlength="6" autocomplete="off"></div>
      <p class="sub2">Transmets le mot de passe à la personne en privé. Pour changer un mot de passe, supprime le compte puis recrée-le avec un autre identifiant.</p><p class="err form-err"></p><button class="btn primary" type="submit">Créer le compte</button></form></div></div></div>`;
  }
  $("#aglist").innerHTML = list.map(a => `<div class="req"><div class="top2"><b>${esc(a.name)}</b><span class="pill attente">${ROLE[a.role]}</span></div><div class="sub"><span class="mono">${esc(a.ident || "")}</span> · ${esc(a.grade || "")}</div>${me.role === "createur" && a.role !== "createur" ? `<div class="acts"><button class="btn small danger" data-act="del-agent" data-id="${esc(a.uid)}">Supprimer le compte</button></div>` : ""}</div>`).join("") || '<div class="empty">Aucun compte.</div>';
}

/* ---------- activité (créateur) ---------- */
function actText(a) {
  const l = esc(a.label || ""), n = a.n || 1;
  switch (a.action) {
    case "fiche_creee": return `a créé la fiche <b>${l}</b>`;
    case "fiche_modifiee": return `a modifié la fiche <b>${l}</b>`;
    case "infraction_ajoutee": return `a ajouté ${n} infraction${n > 1 ? "s" : ""} à <b>${l}</b>`;
    case "infraction_retiree": return `a retiré une infraction de <b>${l}</b>`;
    case "fiche_supprimee": return `a supprimé la fiche <b>${l}</b>`;
    case "demande_traitee": return `a traité la demande <b>${l}</b>`;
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
  const blank = (name, grade) => ({ name, grade, cree: 0, modif: 0, inf: 0, dem: 0, last: 0 });
  agents.forEach((a, uid) => stats.set(uid, blank(a.name, a.grade || ROLE[a.role])));
  entries.forEach(a => {
    let s = stats.get(a.uid); if (!s) { s = blank((a.name || "?") + " (compte supprimé)", ""); stats.set(a.uid, s); }
    if (a.action === "fiche_creee") s.cree++;
    else if (a.action === "fiche_modifiee") s.modif++;
    else if (a.action === "infraction_ajoutee") s.inf += a.n || 1;
    else if (a.action === "demande_traitee") s.dem++;
    if ((a.ts || 0) > s.last) s.last = a.ts;
  });
  const rows = [...stats.entries()].map(([uid, s]) => Object.assign({ uid }, s, { total: s.cree + s.modif + s.inf + s.dem }))
    .sort((a, b) => b.total - a.total || (a.name || "").localeCompare(b.name || "", "fr"));
  const journal = entries.filter(a => actAgent === "all" || a.uid === actAgent).slice(0, 100);
  const who = actAgent === "all" ? null : stats.get(actAgent);
  body.innerHTML = `<div class="panel tblwrap"><table class="tbl"><thead><tr><th>Agent</th><th>Fiches créées</th><th>Fiches modifiées</th><th>Infractions</th><th>Demandes</th><th>Total</th><th>Dernière activité</th></tr></thead><tbody>` +
    rows.map(r => `<tr><td><button class="linkbtn" data-act="act-filter" data-uid="${esc(r.uid)}">${esc(r.name)}</button><div class="sub2">${esc(r.grade || "")}</div></td><td>${r.cree}</td><td>${r.modif}</td><td>${r.inf}</td><td>${r.dem}</td><td class="tot">${r.total}</td><td>${r.last ? fmt(r.last) : "—"}</td></tr>`).join("") +
    `</tbody></table></div><p class="sub2" style="margin:8px 2px 0">Le total additionne fiches créées, fiches modifiées, infractions ajoutées et demandes traitées. Clique sur un nom pour voir son journal. Les 2 000 dernières actions sont prises en compte.</p>
    <div class="sect"><h3>${who ? "Journal de " + esc(who.name) : "Journal"}</h3>${who ? '<button class="btn small" data-act="act-clear">Voir tout le monde</button>' : ""}</div>
    <div class="panel">${journal.length ? journal.map(a => `<div class="req"><div class="top2"><span><b>${esc(a.name)}</b> ${actText(a)}</span><span class="sub">${fmt(a.ts)}</span></div></div>`).join("") : '<div class="empty"><b>Aucune action</b>Rien sur cette période. Le suivi commence à partir de cette mise à jour du site.</div>'}</div>`;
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
      const profile = { ident, name: fd.name.trim(), grade: "Commandant", role: "createur", ts: Date.now() };
      const batch = writeBatch(db);
      batch.set(doc(db, "meta", "setup"), { uid, ts: Date.now() });
      batch.set(doc(db, "agents", uid), profile);
      await batch.commit();
      me = Object.assign({ uid }, profile); setupDone = true; settingUp = false;
      startApp();
    } catch (e) { settingUp = false; gateError = errMsg(e); try { if (auth.currentUser) await auth.currentUser.delete(); } catch (x) { } throw e; }
  },
  async login(fd) {
    gateError = "";
    await signInWithEmailAndPassword(auth, toEmail(norm(fd.ident)), fd.pw);
  },
  async fiche(fd, ds) {
    const nom = fd.nom.trim(), prenom = fd.prenom.trim(); if (!nom || !prenom) throw new Error("Le nom et le prénom sont obligatoires.");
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
  async agent(fd, ds, form) {
    const ident = norm(fd.ident); if (!validId(ident)) throw new Error("Identifiant : 3 à 24 caractères (lettres, chiffres, . _ -).");
    const role = me.role === "createur" ? fd.role : "agent";
    // Deuxième instance Firebase : crée le compte sans déconnecter le créateur
    const sec = initializeApp(firebaseConfig, "secondary-" + Date.now());
    let uid;
    try {
      const sa = getAuth(sec);
      const cred = await createUserWithEmailAndPassword(sa, toEmail(ident), fd.pw);
      uid = cred.user.uid; await signOut(sa);
    } finally { await deleteApp(sec); }
    await setDoc(doc(db, "agents", uid), { ident, name: fd.name.trim(), grade: fd.grade.trim() || "Agent", role, ts: Date.now() });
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
  else if (t.classList && (t.classList.contains("l-prison") || t.classList.contains("l-amende"))) updateFormTotals();
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "flt") { filter = t.value; updateList(); }
  else if (t.id === "act-period") { actPeriod = t.value; updateActivite(); }
  else if (t.classList && t.classList.contains("l-code")) recalcLine(t.closest(".line"), true);
  else if (t.classList && (t.classList.contains("l-tent") || t.classList.contains("l-rec"))) recalcLine(t.closest(".line"), false);
});
document.addEventListener("click", async e => {
  const t = e.target.closest("[data-act]"); if (!t) return;
  const act = t.dataset.act;
  if (act === "overlay") { if (e.target === t) closeModal(); return; }
  try {
    if (act === "close") closeModal();
    else if (act === "logout") await logout();
    else if (act === "tab") { tab = t.dataset.tab; renderTab(); }
    else if (act === "select") { selectedId = t.dataset.id; confirmDel = null; updateList(); updateDetail(); if (window.innerWidth <= 820) $("#detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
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
    else if (act === "ask-del") { confirmDel = selectedId; updateDetail(); }
    else if (act === "cancel-del") { confirmDel = null; updateDetail(); }
    else if (act === "confirm-del") {
      const id = selectedId, r = records.get(id), batch = writeBatch(db);
      batch.delete(doc(db, "records", id)); logAct(batch, "fiche_supprimee", recLabel(r));
      await batch.commit(); selectedId = null; confirmDel = null; toast("Fiche supprimée.");
    }
    else if (act === "act-filter") { actAgent = t.dataset.uid; updateActivite(); }
    else if (act === "act-clear") { actAgent = "all"; updateActivite(); }
    else if (act === "new-demande") openModal(`<h2>Nouvelle demande de casier</h2><form data-form="demande"><div class="field"><label for="d-type">Type de demande</label><select id="d-type" name="type"><option>Ouverture de casier</option><option>Ajout d'infraction</option><option>Mise à jour de statut</option><option>Consultation de casier</option></select></div>
      <div class="field"><label for="d-cible">Personne concernée</label><input id="d-cible" name="cible" required maxlength="80" placeholder="Nom et prénom (ou n° de dossier)"></div>
      <div class="field"><label for="d-details">Détails</label><textarea id="d-details" name="details" maxlength="600" placeholder="Faits, lieu, date, motif de la demande…"></textarea></div>
      <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Envoyer</button></div></form>`);
    else if (act === "decide") openModal(`<h2>${t.dataset.d === "acceptee" ? "Accepter la demande" : "Refuser la demande"}</h2><form data-form="decision" data-id="${esc(t.dataset.id)}" data-d="${esc(t.dataset.d)}"><div class="field"><label for="n-note">Message pour le demandeur (facultatif)</label><textarea id="n-note" name="note" maxlength="300"></textarea></div>
      <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Valider</button></div></form>`);
    else if (act === "del-agent") { await deleteDoc(doc(db, "agents", t.dataset.id)); toast("Compte retiré. Il n'a plus aucun accès."); }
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

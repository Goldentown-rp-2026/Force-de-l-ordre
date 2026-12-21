import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, addDoc, onSnapshot, query, where, writeBatch, arrayUnion }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ROLE = { createur: "Créateur", gestionnaire: "Gestionnaire", agent: "Agent" };
const STATUTS = [["Libre", "libre"], ["Recherché", "recherche"], ["Incarcéré", "incarcere"]];
const slug = s => (STATUTS.find(x => x[0] === s) || ["", "libre"])[1];
const NATURES = ["Excès de vitesse", "Refus d'obtempérer", "Conduite sans permis", "Vol", "Cambriolage", "Trafic", "Violence", "Port d'arme illégal", "Trouble à l'ordre public", "Fuite après accident"];
const EMAIL_DOMAIN = "goldentown.rp"; // adresse fictive : l'identifiant devient identifiant@goldentown.rp
const BADGE = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" stroke-width="2"/><polygon points="16,6 18.8,13 26,13.4 20.4,18 22.3,25 16,21 9.7,25 11.6,18 6,13.4 13.2,13" fill="currentColor"/></svg>`;

let app, auth, db;
const agents = new Map(), records = new Map(), requests = new Map();
const loaded = { agents: false, records: false, requests: false };
let unsubs = [];
let me = null, tab = "fiches", selectedId = null, queryText = "", filter = "all", confirmDel = null;
let setupDone = null, settingUp = false, gateError = "";

const isMgr = () => !!me && (me.role === "createur" || me.role === "gestionnaire");
const fmt = ts => ts ? new Date(ts).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "";
const euro = n => (Number(n) || 0).toLocaleString("fr-FR") + " €";
const norm = s => String(s || "").trim().toLowerCase();
const validId = s => /^[a-z0-9._-]{3,24}$/.test(s);
const toEmail = ident => ident + "@" + EMAIL_DOMAIN;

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
  tab = "fiches"; selectedId = null; confirmDel = null; queryText = ""; filter = "all";
  loaded.agents = loaded.records = loaded.requests = false;
  renderShell();
  const onErr = e => toast(errMsg(e));
  const sub = (name, map, ref) => unsubs.push(onSnapshot(ref, snap => {
    map.clear(); snap.forEach(d => map.set(d.id, d.data())); loaded[name] = true; refreshData();
  }, onErr));
  sub("agents", agents, collection(db, "agents"));
  sub("records", records, collection(db, "records"));
  sub("requests", requests, isMgr() ? collection(db, "requests") : query(collection(db, "requests"), where("byUid", "==", me.uid)));
}
function teardown() { unsubs.forEach(u => u()); unsubs = []; agents.clear(); records.clear(); requests.clear(); closeModal(); }
async function logout() { await signOut(auth); }

function renderShell() {
  const tabs = [["fiches", "Casiers"], ["demandes", "Demandes"]]; if (isMgr()) tabs.push(["agents", "Agents"]);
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
  if (tab === "fiches") { updateList(); updateDetail(); } else if (tab === "demandes") updateDemandes(); else if (tab === "agents") updateAgents();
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
function updateDetail() {
  const el = $("#detail"); if (!el) return;
  const r = records.get(selectedId);
  if (!r) { el.innerHTML = '<div class="empty"><b>Aucun dossier ouvert</b>Choisis un nom dans la liste pour afficher son casier.</div>'; return; }
  const inf = (r.infractions || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const total = inf.reduce((s, i) => s + (Number(i.amende) || 0), 0);
  const mg = isMgr();
  el.innerHTML = `<div class="detail"><div class="dhead"><div><div class="mono">${esc(r.ref)}</div><h2>${esc(r.nom)} ${esc(r.prenom)}</h2></div><span class="pill ${slug(r.statut)}">${esc(r.statut)}</span></div>
    <dl class="facts"><div><dt>Naissance</dt><dd>${esc(r.naissance || "Non renseignée")}</dd></div><div><dt>Infractions</dt><dd>${inf.length}</dd></div><div><dt>Dossier ouvert par</dt><dd>${esc(r.createdBy || "—")}</dd></div></dl>
    ${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ""}
    <div class="sect"><h3>Casier judiciaire</h3>${mg ? '<button class="btn small primary" data-act="add-inf">Ajouter une infraction</button>' : ""}</div>
    ${inf.length ? inf.map(i => `<div class="inf"><div class="d mono">${esc(i.date || "")}</div><div><div class="nature">${esc(i.nature)}</div>${i.desc ? `<p>${esc(i.desc)}</p>` : ""}${i.peine ? `<p>Peine : ${esc(i.peine)}</p>` : ""}<p class="sub2">Saisi par ${esc(i.agent || "—")}</p></div><div class="amt mono">${i.amende ? euro(i.amende) : "—"}</div>${mg ? `<div class="x"><button class="btn small danger" data-act="del-inf" data-iid="${esc(i.id)}">Retirer</button></div>` : ""}</div>`).join("") + `<div class="total"><span>Total des amendes</span><span class="mono">${euro(total)}</span></div>` : '<div class="empty">Casier vierge.</div>'}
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
function infForm() {
  openModal(`<h2>Ajouter une infraction</h2><form data-form="infraction" data-id="${esc(selectedId)}">
    <div class="row2"><div class="field"><label for="i-date">Date des faits</label><input id="i-date" name="date" maxlength="30" placeholder="JJ/MM/AAAA" required></div><div class="field"><label for="i-nature">Nature</label><input id="i-nature" name="nature" list="natures" required maxlength="60"><datalist id="natures">${NATURES.map(n => `<option value="${esc(n)}">`).join("")}</datalist></div></div>
    <div class="field"><label for="i-desc">Description</label><textarea id="i-desc" name="desc" maxlength="600"></textarea></div>
    <div class="row2"><div class="field"><label for="i-amende">Amende (€)</label><input id="i-amende" name="amende" type="number" min="0" step="1"></div><div class="field"><label for="i-peine">Peine</label><input id="i-peine" name="peine" maxlength="80" placeholder="ex. 3 jours de garde à vue"></div></div>
    <p class="err form-err"></p><div class="mfoot"><button class="btn" type="button" data-act="close">Annuler</button><button class="btn primary" type="submit">Ajouter au casier</button></div></form>`);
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
    if (ds.id) { await updateDoc(doc(db, "records", ds.id), Object.assign(body, { updatedBy: me.name, updatedAt: Date.now() })); toast("Fiche mise à jour."); }
    else {
      let ref; do { ref = "GT-" + (Math.floor(Math.random() * 90000) + 10000); } while (records.has(ref.toLowerCase()));
      await setDoc(doc(db, "records", ref.toLowerCase()), Object.assign(body, { ref, infractions: [], createdBy: me.name, createdAt: Date.now() }));
      selectedId = ref.toLowerCase(); toast("Fiche " + ref + " créée.");
    }
    closeModal();
  },
  async infraction(fd, ds) {
    const inf = { id: "i" + Date.now().toString(36) + Math.floor(Math.random() * 1000), ts: Date.now(), date: fd.date.trim(), nature: fd.nature.trim(), desc: fd.desc.trim(), amende: Number(fd.amende) || 0, peine: fd.peine.trim(), agent: me.name };
    await updateDoc(doc(db, "records", ds.id), { infractions: arrayUnion(inf) }); closeModal(); toast("Infraction ajoutée.");
  },
  async demande(fd) {
    if (!fd.cible.trim()) throw new Error("Indique la personne concernée.");
    await addDoc(collection(db, "requests"), { type: fd.type, cible: fd.cible.trim(), details: fd.details.trim(), statut: "attente", byUid: me.uid, byName: me.name, ts: Date.now() });
    closeModal(); toast("Demande envoyée.");
  },
  async decision(fd, ds) {
    await updateDoc(doc(db, "requests", ds.id), { statut: ds.d, note: fd.note.trim(), decidedBy: me.name, decidedAt: Date.now() });
    closeModal(); toast(ds.d === "acceptee" ? "Demande acceptée." : "Demande refusée.");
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
document.addEventListener("input", e => { if (e.target.id === "q") { queryText = e.target.value; updateList(); } });
document.addEventListener("change", e => { if (e.target.id === "flt") { filter = e.target.value; updateList(); } });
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
    else if (act === "del-inf") { const r = records.get(selectedId); await updateDoc(doc(db, "records", selectedId), { infractions: (r.infractions || []).filter(i => i.id !== t.dataset.iid) }); toast("Infraction retirée."); }
    else if (act === "ask-del") { confirmDel = selectedId; updateDetail(); }
    else if (act === "cancel-del") { confirmDel = null; updateDetail(); }
    else if (act === "confirm-del") { const id = selectedId; await deleteDoc(doc(db, "records", id)); selectedId = null; confirmDel = null; toast("Fiche supprimée."); }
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

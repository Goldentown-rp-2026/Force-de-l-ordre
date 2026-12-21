# Forces de l'Ordre de Golden Town (site RP)

Site de jeu de rôle : connexion par identifiant et mot de passe, casiers judiciaires fictifs partagés, demandes de casier. Tout est fictif et signalé « Serveur RP ».

Le site est statique (HTML, CSS, JS) et utilise **Firebase** (gratuit) pour les comptes et la base de données. Les droits sont appliqués côté serveur par `firestore.rules`.

## Les rôles

| Rôle | Peut faire |
|---|---|
| Créateur (toi) | Tout : comptes (agents et gestionnaires), casiers, demandes |
| Gestionnaire | Casiers, demandes, création de comptes agents |
| Agent | Consulter les casiers, envoyer des demandes et voir leur réponse |

## Mise en ligne, étape par étape

### 1. Créer le projet Firebase
1. Va sur https://console.firebase.google.com et connecte-toi avec un compte Google.
2. « Créer un projet », donne-lui un nom (ex. `golden-town-rp`). Google Analytics n'est pas nécessaire.

### 2. Activer les comptes
1. Menu **Authentification** > « Commencer » > onglet **Sign-in method**.
2. Active **E-mail/Mot de passe** (laisse « Lien par e-mail » désactivé).

Le site transforme chaque identifiant en adresse fictive `identifiant@goldentown.rp`. Personne n'a besoin d'une vraie adresse e-mail.

### 3. Créer la base et coller les règles
1. Menu **Firestore Database** > « Créer une base de données », choisis une région en Europe (ex. `eur3` ou `europe-west1`), mode **production**.
2. Onglet **Règles** : remplace tout le contenu par celui du fichier `firestore.rules`, puis **Publier**.

### 4. Récupérer la configuration
1. Roue dentée > **Paramètres du projet** > « Vos applications » > icône **Web** (`</>`).
2. Donne un nom, ne coche pas l'hébergement Firebase, puis copie les valeurs `apiKey`, `authDomain`, `projectId` et `appId`.
3. Colle-les dans `firebase-config.js` à la place de `COLLE_ICI`.

Ces valeurs ne sont pas secrètes : la sécurité vient des règles de l'étape 3.

### 5. Mettre le site en ligne (GitHub Pages, gratuit)
1. Crée un compte sur https://github.com, puis un dépôt **public** (ex. `golden-town`).
2. Envoie-y tous les fichiers de ce dossier (bouton « Add file » > « Upload files »).
3. Dépôt > **Settings** > **Pages** > Source : « Deploy from a branch », branche `main`, dossier `/ (root)` > Save.
4. Après une minute, le site est sur `https://TON-PSEUDO.github.io/golden-town/`.

### 6. Autoriser le domaine dans Firebase
Console Firebase > **Authentification** > **Settings** > **Domaines autorisés** > « Ajouter un domaine » : `TON-PSEUDO.github.io`. Sans ça, la connexion est refusée.

### 7. Premier lancement
1. Ouvre ton site **en premier** : l'écran « Premier lancement » apparaît. Crée ton compte créateur.
2. Va dans l'onglet **Agents** : crée le compte de ton gestionnaire, puis ceux des agents. Transmets-leur identifiant et mot de passe en privé.
3. Tant que tu n'as pas fait cette étape, la première personne qui ouvre le site peut devenir créateur. Fais-la donc tout de suite après la mise en ligne.

## Google

- Pour que Google connaisse ton site : https://search.google.com/search-console > ajoute ton adresse > « Demander une indexation ».
- Comme le site demande une connexion, Google ne verra que la page d'accueil (le titre et la description de `index.html`), jamais les casiers. C'est voulu.
- Une adresse `github.io` peut être remplacée par un nom de domaine à toi (environ 10 €/an) dans Settings > Pages > Custom domain.

## Limites à connaître

- Supprimer un agent retire tous ses accès, mais son identifiant reste « pris ». Pour un nouveau mot de passe, recrée un compte avec un autre identifiant.
- Pas de récupération de mot de passe par e-mail (les adresses sont fictives).
- Offre gratuite Firebase : largement suffisante pour un serveur RP (50 000 lectures par jour).
- Ce site ne doit contenir que des personnages et faits imaginaires : aucune vraie personne, aucun vrai casier.

## Contenu du dossier

- `index.html`, `style.css`, `app.js` : le site
- `firebase-config.js` : à remplir (étape 4)
- `firestore.rules` : règles de sécurité (étape 3)
- `robots.txt` : autorise l'indexation de la page d'accueil

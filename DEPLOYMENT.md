# Deploiement Vercel + Render

## 1. Render: backend API

Creer un nouveau **Web Service** Render depuis le repo GitHub.

Parametres:

- Root Directory: `server`
- Runtime: `Node`
- Build Command: `npm install`
- Start Command: `npm start`

Variables d'environnement Render:

```env
NODE_ENV=production
MONGODB_URI=mongodb+srv://...
JWT_SECRET=...
CLIENT_URL=https://ton-site.vercel.app
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
```

Apres deploiement, tester:

```text
https://ton-api.onrender.com/api/health
```

## 2. Vercel: frontend

Creer un nouveau projet Vercel depuis le meme repo GitHub.

Parametres:

- Root Directory: `client`
- Framework Preset: `Vite`
- Build Command: `npm run build`
- Output Directory: `dist`

Variable d'environnement Vercel:

```env
VITE_API_URL=https://ton-api.onrender.com/api
```

## 3. Connexion finale

Quand Vercel donne l'URL du site, revenir dans Render et mettre:

```env
CLIENT_URL=https://ton-site.vercel.app
```

Puis redeployer l'API.

## Nettoyage des photos Cloudinary

La suppression d'un produit enregistre d'abord ses photos dans la collection MongoDB
`imagecleanupjobs`, puis retire le produit. Le serveur traite ces taches en arriere-plan
et demande aussi l'invalidation du cache CDN Cloudinary. Les photos encore referencees
par un produit sont conservees.

En cas d'echec, la tache reste en base : nouvelle tentative apres 30 secondes, puis
delais croissants jusqu'a une heure maximum entre tentatives. Le worker verifie la file
toutes les 30 secondes et reprend les taches au demarrage, y compris apres un redeploiement.
Il nettoie aussi les anciennes photos remplacees lors d'une modification du produit.

Le backend doit etre actif pour traiter la file : si Render suspend le service, les
tentatives reprennent a son reveil. Aucun service ni variable supplementaire n'est requis.
Les images deja orphelines avant ce changement ne sont pas retrouvees automatiquement.

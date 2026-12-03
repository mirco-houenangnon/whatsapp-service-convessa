# 🚀 Instructions de déploiement VPS - Fix QR Code

## 🎯 Problème

Le QR code ne s'affiche pas car les variables `VITE_SOCKET_URL` et `VITE_API_BASE_URL` ne sont pas définies lors du build Docker du frontend.

## ✅ Solution complète

### Sur votre machine locale

Les fichiers ont été déplacés dans le dépôt backend. Commitez et pushez :

```bash
cd /home/houndokinnou/Documents/projets/convessa_service/backend

git add SOLUTION_QR.md FIX_QR_RAPIDE.md INSTRUCTIONS_VPS.md .env.vps redeploy.sh diagnostic.sh
git commit -m "fix: ajout instructions et scripts pour fix QR code (variables VITE_*)"
git push origin main
```

### Sur le VPS

#### 1. Créer le fichier `.env` racine

```bash
# Se placer à la RACINE du projet (là où se trouve docker-compose.yml)
cd /chemin/vers/convessa_service

# Créer le fichier .env
nano .env
```

Contenu du fichier `.env` :
```bash
# Variables pour le build frontend Docker
VITE_API_BASE_URL=https://convessa.epac-uac-optica-chapter.bj
VITE_SOCKET_URL=https://convessa.epac-uac-optica-chapter.bj
```

Enregistrer : `Ctrl+O`, `Entrée`, `Ctrl+X`

#### 2. Vérifier le fichier

```bash
cat .env
# Doit afficher les 2 lignes VITE_*
```

#### 3. Reconstruire le frontend

```bash
# Arrêter les conteneurs
docker compose down

# Reconstruire le frontend sans cache (force la prise en compte des nouvelles variables)
docker compose build --no-cache frontend

# Redémarrer tous les services
docker compose up -d
```

#### 4. Vérifier que ça fonctionne

```bash
# Vérifier que les variables ont été passées au build
docker compose logs frontend | grep -i vite

# Suivre les logs backend en temps réel
docker compose logs -f backend
```

Ouvrir le navigateur :
1. Aller sur https://convessa.epac-uac-optica-chapter.bj
2. Se connecter
3. Aller dans **Sessions**
4. Ouvrir la console développeur (F12)
5. Cliquer sur **"Connecter votre WhatsApp"**

Dans la console, vous devriez voir :
```
Socket.io connecté: <un-id>
[Socket] tenant_qr { tenantId: "...", qrCode: "data:image/png;base64,..." }
```

Le QR code doit s'afficher dans la modal.

## 🔧 Scripts de dépannage (sur le VPS)

### Diagnostic automatique

```bash
cd /chemin/vers/convessa_service/backend
./diagnostic.sh
```

### Redéploiement complet

```bash
cd /chemin/vers/convessa_service/backend
./redeploy.sh
```

## 📋 Checklist de dépannage

Si le QR ne s'affiche toujours pas :

- [ ] Le fichier `.env` existe bien à la **racine** (pas dans backend/ ni frontend/)
- [ ] Le fichier `.env` contient bien `VITE_SOCKET_URL=https://...`
- [ ] Vous avez fait `docker compose build --no-cache frontend` après avoir créé le `.env`
- [ ] Les conteneurs sont bien UP : `docker compose ps`
- [ ] Socket.io se connecte dans la console du navigateur
- [ ] Le backend génère bien le QR : `docker compose logs backend | grep "QR généré"`

## 🐛 Problèmes fréquents

### "Socket.io connect_error" dans la console

**Cause** : Le frontend ne peut pas se connecter au backend via Socket.io

**Solutions** :
1. Vérifier que `VITE_SOCKET_URL` est bien défini dans `.env` racine
2. Vérifier que vous avez rebuild le frontend après avoir créé `.env`
3. Vérifier que Nginx proxy bien `/socket.io/` : `docker compose logs frontend`

### Le QR n'apparaît jamais même si Socket.io est connecté

**Cause** : Baileys ne génère pas le QR

**Solutions** :
1. Vérifier les logs backend : `docker compose logs backend | grep -i baileys`
2. Vérifier que la base de données est accessible
3. Supprimer la session Baileys corrompue :
   ```bash
   docker compose exec backend ls -la /app/sessions/
   docker compose exec backend rm -rf /app/sessions/<tenantId>
   docker compose restart backend
   ```

### Le build Docker échoue

**Cause** : Problème dans le Dockerfile ou manque de ressources

**Solution** :
```bash
# Nettoyer les images Docker
docker system prune -a

# Reconstruire from scratch
docker compose build --no-cache --pull

# Si échec, vérifier les logs de build
docker compose build frontend 2>&1 | tee build.log
```

## 📞 Support

Si le problème persiste :

1. Exécuter le diagnostic : `./diagnostic.sh > diagnostic.txt`
2. Collecter les logs : `docker compose logs backend > backend.log`
3. Vérifier la console du navigateur (F12 → Console → Screenshot)
4. Envoyer ces 3 éléments avec une description du problème

## 📚 Explication technique

**Pourquoi le `.env` racine est nécessaire ?**

1. Le `docker-compose.yml` lit ce fichier automatiquement
2. Il passe les variables `VITE_*` comme `--build-arg` au Dockerfile du frontend
3. Le Dockerfile les convertit en `ENV` pour que Vite les intègre au build
4. Vite remplace toutes les occurrences de `import.meta.env.VITE_*` dans le code par les vraies valeurs
5. Le bundle final contient `const SOCKET_URL = "https://convessa..."`

**Pourquoi rebuild est obligatoire ?**

Les variables Vite sont "baked in" au moment du build, pas lues au runtime. Si vous changez `.env` sans rebuild, l'ancien bundle (avec les anciennes valeurs) continue de tourner.

**Pourquoi `--no-cache` ?**

Docker met en cache les layers du Dockerfile. Si la ligne `ARG VITE_SOCKET_URL` n'a pas changé dans le Dockerfile, Docker peut utiliser le cache même si la *valeur* de la variable a changé. `--no-cache` force une reconstruction complète.

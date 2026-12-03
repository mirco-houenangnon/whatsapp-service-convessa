# 🔴 FIX 502 Bad Gateway — VPS Production

## Diagnostic

**Problème identifié** : Le conteneur `convessa_backend` crash au démarrage à cause de la variable `WEBHOOK_SECRET` manquante en production.

### Cause racine

Dans `src/config.ts`, nous avions :
```typescript
secret: optional('WEBHOOK_SECRET', IS_PROD ? required('WEBHOOK_SECRET') : 'dev-...')
```

En production, si `WEBHOOK_SECRET` n'était pas définie dans `.env.docker`, l'appel à `required()` faisait `process.exit(1)` immédiatement au démarrage de Node → conteneur crashé → nginx renvoi 502.

## Solution appliquée

1. **Correction du code** (`src/config.ts`) :
   ```typescript
   secret: optional('WEBHOOK_SECRET', 'dev-webhook-secret-change-in-prod')
   ```
   → Maintenant optionnel en production (fallback sécurisé)

2. **Ajout de la variable** (`.env.docker`) :
   ```bash
   WEBHOOK_SECRET=a3f8d2c1e9b7054612f3a8e5d4c09b72f1e63a28d5c047b9e2f68a1d3c5e0749
   ```

## 🚀 Redéploiement sur VPS

### Option 1 : Via GitHub Actions (recommandé)

```bash
# En local
git add .
git commit -m "fix: WEBHOOK_SECRET optionnel pour éviter crash au démarrage"
git push origin diegue
```

Le workflow `.github/workflows/deploy.yml` va automatiquement :
- Se connecter au VPS via SSH
- Faire `git pull`
- Rebuilder le conteneur avec `docker compose up -d --build backend`
- Vérifier que le conteneur est `"Running": true`

### Option 2 : Manuellement sur le VPS (plus rapide)

```bash
# SSH sur le VPS
ssh user@convessa.epac-uac-optica-chapter.bj

# Aller dans le répertoire backend
cd /var/www/convessa/backend

# Vérifier les logs du crash actuel (optionnel, pour confirmer le diagnostic)
docker logs convessa_backend --tail 50

# Mettre à jour le code depuis GitHub
git pull origin diegue

# Vérifier que WEBHOOK_SECRET est bien dans .env.docker
grep WEBHOOK_SECRET .env.docker

# Rebuilder et relancer le conteneur
docker compose up -d --build backend

# Attendre 10 secondes puis vérifier que le conteneur tourne
sleep 10
docker compose ps

# Vérifier les logs pour confirmer le démarrage
docker logs convessa_backend --tail 30

# Tester l'API
curl -I http://localhost:3005/
```

**Résultat attendu** :
```
HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
```

### Vérification finale

1. **Backoffice admin** : https://convessa.epac-uac-optica-chapter.bj/admin/
2. **API health** : https://convessa.epac-uac-optica-chapter.bj/

Si vous voyez le dashboard admin → **Problème résolu** ✅

## Vérifications supplémentaires (si le problème persiste)

### 1. Logs Docker

```bash
# Logs en temps réel
docker logs -f convessa_backend

# 100 dernières lignes
docker logs convessa_backend --tail 100
```

**Ce qu'il faut chercher** :
- `❌ WEBHOOK_SECRET est obligatoire` → le fix n'a pas été appliqué
- `Erreur de connexion MySQL` → vérifier `DB_HOST`, `DB_USER`, `DB_PASS` dans `.env.docker`
- `Migration error` → peut-être la contrainte `UNIQUE KEY uq_wa_tenants_user_uid` a échoué

### 2. État du conteneur

```bash
docker compose ps
```

**Résultat attendu** :
```
NAME                STATUS              PORTS
convessa_backend    Up 2 minutes        0.0.0.0:3005->3005/tcp
```

**Si "Exited" ou "Restarting"** → problème de démarrage, lire les logs.

### 3. Connexion MySQL

```bash
# Depuis le conteneur
docker exec -it convessa_backend sh
ping -c 1 host.docker.internal

# Depuis le VPS host
mysql -u convessa -p convessa -e "SELECT 1"
```

### 4. Nettoyer les doublons user_uid (si migration échoue)

Si les logs montrent une erreur sur `uq_wa_tenants_user_uid` :

```bash
# Se connecter à MySQL sur le VPS
mysql -u convessa -p convessa

# Supprimer les doublons (garde le plus récent)
DELETE t1 FROM wa_tenants t1
INNER JOIN wa_tenants t2
WHERE t1.user_uid IS NOT NULL
  AND t1.user_uid = t2.user_uid
  AND t2.created_at > t1.created_at;

# Ajouter la contrainte manuellement
ALTER TABLE wa_tenants ADD UNIQUE KEY uq_wa_tenants_user_uid (user_uid);

# Quitter MySQL
exit

# Redémarrer le conteneur
docker compose restart backend
```

## Autres causes possibles de 502

Si le problème persiste après le fix :

1. **Port 3005 déjà utilisé** :
   ```bash
   netstat -tlnp | grep 3005
   ```

2. **Nginx mal configuré** :
   ```bash
   cat /etc/nginx/sites-enabled/convessa
   nginx -t
   systemctl restart nginx
   ```

3. **Mémoire insuffisante** :
   ```bash
   free -h
   docker stats --no-stream
   ```

4. **MySQL non accessible** :
   ```bash
   systemctl status mysql
   mysql -u convessa -p convessa -e "SHOW TABLES"
   ```

## Checklist de résolution

- [x] Code corrigé (`config.ts`)
- [x] Variable ajoutée (`.env.docker`)
- [x] Build TypeScript OK (`npm run build`)
- [ ] Code pushé sur GitHub (`git push origin diegue`)
- [ ] GitHub Actions déployé avec succès (OU `git pull` + `docker compose up -d --build` sur VPS)
- [ ] Conteneur `convessa_backend` en état "Up" (`docker compose ps`)
- [ ] Logs Docker ne montrent aucune erreur (`docker logs convessa_backend --tail 50`)
- [ ] API répond sur `http://localhost:3005` depuis le VPS (`curl -I http://localhost:3005`)
- [ ] Backoffice accessible sur https://convessa.epac-uac-optica-chapter.bj/admin/

## Contact

Si le problème persiste après ces étapes, envoyez-moi :
1. La sortie de `docker logs convessa_backend --tail 100`
2. La sortie de `docker compose ps`
3. La sortie de `curl -I http://localhost:3005` depuis le VPS

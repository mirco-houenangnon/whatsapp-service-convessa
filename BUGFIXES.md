# Corrections de bugs critiques — v2.1.0

Date : 3 décembre 2024

---

## 🐛 Bug 1 : Sessions déconnectées après redémarrage serveur

### Symptôme
La majorité des sessions tenant affichaient "Déconnecté" dans le dashboard admin, même si elles avaient été connectées avant. Les utilisateurs ne savaient pas comment reconnecter.

### Cause racine
`TenantManager.restoreSessions()` ne restaurait que les sessions avec `status = 'connected'`. Quand une session se déconnectait temporairement (erreur réseau), son statut passait immédiatement à `'disconnected'` en DB, puis un timer de reconnexion démarrait en mémoire (1s → 2s → 4s...). **Si le serveur redémarrait pendant ce cycle**, le timer était perdu et la session restait bloquée en `'disconnected'` pour toujours.

### Correction
1. `restoreSessions()` restaure maintenant **`'connected'` ET `'disconnected'`** (exclut seulement `'revoked'` et `'pending_qr'`)
2. Utilisation de `Promise.allSettled()` au lieu de `.catch()` isolés pour mieux loguer les échecs
3. Logs détaillés : `X OK, Y échecs`

**Fichier modifié** : `src/whatsapp/TenantManager.ts` lignes 85-120

---

## 🐛 Bug 2 : Quota compté AVANT l'envoi (et en double)

### Symptôme
- Les messages échoués consommaient quand même le quota
- Le quota se vidait 2× plus vite que prévu

### Cause racine
`incrementMessagesSent()` était appelé **deux fois** :
1. **Ligne ~375** : AVANT `dispatchInBackground()` — dès la requête HTTP (mauvais)
2. **Ligne ~225** : DANS `dispatchInBackground().then()` — après confirmation Baileys (correct)

Résultat : chaque message comptait double. Les échecs (qui n'entraient jamais dans `.then()`) comptaient quand même 1 unité.

### Correction
Suppression de l'appel prématuré (ligne ~375). Le quota est maintenant incrémenté **uniquement après succès** dans `dispatchInBackground().then()`.

**Fichier modifié** : `src/api/routes/send.ts` lignes 350-390

---

## 🐛 Bug 3 : Vulnérabilité double compte (revoked)

### Symptôme
Un utilisateur avec une session révoquée (`status = 'revoked'`) pouvait créer un nouveau compte via Google Auth, créant un doublon dans `wa_tenants` avec le même `user_uid`.

### Cause racine (3 failles)
1. **`getTenantByUserUid()` excluait `'revoked'`** du `WHERE status IN (...)` → requête renvoyait `null` pour ces users
2. **Pas de contrainte UNIQUE sur `user_uid`** dans le schéma DB → rien n'empêchait les doublons au niveau base
3. **Le nettoyage de migration** ne supprimait que les `'disconnected'`, pas les `'revoked'`

### Correction
1. **`getTenantByUserUid()` simplifié** : plus de filtre `IN (...)`, cherche ALL statuts (lignes 115-120 de `TenantStore.ts`)
2. **Route `POST /tenants` bloque maintenant `'revoked'`** avec erreur `403 SESSION_REVOKED` (lignes 36-45 de `tenants.ts`)
3. **Contrainte DB `UNIQUE KEY uq_wa_tenants_user_uid`** ajoutée (ligne ~380 de `migrations.ts`)
4. **Nettoyage de doublons AVANT ajout de la contrainte** (tous statuts, pas seulement `disconnected`)

**Fichiers modifiés** :
- `src/db/TenantStore.ts` lignes 115-120
- `src/api/routes/tenants.ts` lignes 25-70
- `src/db/migrations.ts` lignes 365-385

---

## 🛡️ Garanties après correction

| Problème | Avant | Après |
|----------|-------|-------|
| Sessions bloquées en "Déconnecté" | ✗ Oui, après chaque restart | ✅ Non, reconnexion auto |
| Quota sur messages échoués | ✗ Oui, compté quand même | ✅ Non, seulement si envoyé |
| Quota double | ✗ Oui, ×2 | ✅ Non, ×1 |
| Double compte `'revoked'` | ✗ Possible | ✅ Bloqué (app + DB) |
| Double compte autres providers | ✗ Possible | ✅ Impossible (UNIQUE) |

---

## 🚀 Déploiement

### Avant redémarrage

1. **Nettoyer les doublons existants** (automatique via migration au démarrage)
2. **Ajouter la contrainte UNIQUE** (automatique via migration)
3. **Vérifier qu'aucun doublon `user_uid` ne reste** :

```sql
SELECT user_uid, COUNT(*) as cnt
FROM wa_tenants
WHERE user_uid IS NOT NULL
GROUP BY user_uid
HAVING cnt > 1;
```

Si des doublons existent encore, la migration échouera. Les supprimer manuellement en gardant le plus récent :

```sql
DELETE t1 FROM wa_tenants t1
INNER JOIN wa_tenants t2
WHERE t1.user_uid IS NOT NULL
  AND t1.user_uid = t2.user_uid
  AND t2.created_at > t1.created_at;
```

### Après redémarrage

1. Vérifier les logs : `Restauration des sessions tenant (connected + disconnected)...`
2. Vérifier le dashboard : les sessions `'disconnected'` doivent progressivement repasser à `'connected'`
3. Tester la création de compte avec un `user_uid` existant → doit refuser

---

## 📊 Impact utilisateurs

- **Sessions restaurées** : Les utilisateurs actuellement bloqués en "Déconnecté" se reconnecteront automatiquement au prochain restart
- **Quota corrigé** : Le quota reflétera désormais le nombre RÉEL de messages envoyés (pas les échecs, pas de double comptage)
- **Sécurité renforcée** : Impossible de créer plusieurs comptes avec le même compte Google/Firebase

---

## ✅ Tests recommandés

### Test 1 : Restauration des sessions déconnectées
1. Arrêter le serveur avec 2-3 sessions connectées
2. En DB, mettre manuellement `status = 'disconnected'` sur une session
3. Redémarrer le serveur
4. Vérifier les logs : la session `'disconnected'` doit être restaurée
5. Après 2-5 secondes, vérifier le dashboard : elle doit repasser `'connected'`

### Test 2 : Quota correct sur échec
1. Envoyer un message vers un numéro invalide (ex: `11111111111`)
2. Vérifier `messages_sent` AVANT l'envoi : noter la valeur X
3. Attendre l'échec (webhook `message.failed` ou polling)
4. Vérifier `messages_sent` APRÈS : doit toujours être X (pas X+1)

### Test 3 : Double compte bloqué
1. Créer un compte via Google Auth avec email `test@example.com`
2. En DB, passer son statut à `'revoked'` : `UPDATE wa_tenants SET status='revoked' WHERE user_uid='...'`
3. Tenter de créer un NOUVEAU compte via Google avec le même email
4. Doit recevoir erreur `403 SESSION_REVOKED`
5. Vérifier en DB : toujours 1 seule ligne pour ce `user_uid`

---

**Version** : 2.1.0  
**Auteur** : Convessa Dev Team  
**Priorité** : CRITIQUE — Déployer en production dès que possible

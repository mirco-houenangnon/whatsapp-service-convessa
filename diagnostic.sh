#!/bin/bash
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# Script de diagnostic Convessa - Problème QR code
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

set +e  # Ne pas arrêter en cas d'erreur

DOMAIN="convessa.epac-uac-optica-chapter.bj"

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🔍 Diagnostic Convessa - Problème QR Code"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 1. STATUT DES CONTENEURS
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 1. Statut des conteneurs Docker ━━━"
docker compose ps
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 2. VARIABLES D'ENVIRONNEMENT
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 2. Variables d'environnement ━━━"
echo ""
echo "📄 Fichier .env racine :"
if [ -f ".env" ]; then
    grep -E "VITE_API_BASE_URL|VITE_SOCKET_URL" .env || echo "❌ Variables VITE non trouvées"
else
    echo "❌ Fichier .env racine introuvable"
fi
echo ""

echo "📄 Fichier backend/.env.docker :"
if [ -f "backend/.env.docker" ]; then
    grep -E "BRIDGE_API_KEY|ENABLE_DASHBOARD|NODE_ENV" backend/.env.docker || echo "❌ Variables backend non trouvées"
else
    echo "❌ Fichier backend/.env.docker introuvable"
fi
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 3. CONNEXION SOCKET.IO
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 3. Test de connexion Socket.io ━━━"
echo ""
echo "📡 Vérification de l'endpoint Socket.io..."
SOCKET_STATUS=$(curl -s -o /dev/null -w "%{http_code}" "https://${DOMAIN}/socket.io/")
if [ "$SOCKET_STATUS" = "000" ]; then
    echo "❌ Socket.io inaccessible (connexion refusée)"
elif [ "$SOCKET_STATUS" = "400" ] || [ "$SOCKET_STATUS" = "200" ]; then
    echo "✅ Socket.io accessible (HTTP $SOCKET_STATUS)"
else
    echo "⚠️  Socket.io répond avec HTTP $SOCKET_STATUS"
fi
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 4. LOGS BACKEND - SOCKET.IO
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 4. Logs backend - Socket.io (20 dernières lignes) ━━━"
docker compose logs --tail=20 backend | grep -i "socket\|client connecté\|qr" || echo "❌ Aucun log Socket.io trouvé"
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 5. LOGS BACKEND - QR CODE
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 5. Logs backend - QR Code (20 dernières lignes) ━━━"
docker compose logs --tail=50 backend | grep -i "qr\|baileys\|tenant" || echo "❌ Aucun log QR trouvé"
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 6. TEST API /tenants/me
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 6. Test API /tenants/me (nécessite un token Firebase) ━━━"
echo ""
echo "⚠️  Pour tester l'endpoint QR, vous devez :"
echo "   1. Vous connecter sur https://${DOMAIN}"
echo "   2. Ouvrir la console développeur (F12)"
echo "   3. Exécuter : localStorage.getItem('firebaseToken')"
echo "   4. Copier le token"
echo "   5. Exécuter :"
echo ""
echo "      curl -H 'Authorization: Bearer <VOTRE_TOKEN>' \\"
echo "           https://${DOMAIN}/api/v1/tenants/me"
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 7. VÉRIFICATION NGINX
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 7. Configuration Nginx frontend (WebSocket) ━━━"
docker compose exec -T frontend grep -A5 "location /socket.io/" /etc/nginx/conf.d/default.conf 2>/dev/null || \
    echo "⚠️  Impossible de vérifier la config Nginx (conteneur non accessible ou config différente)"
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# 8. SESSIONS BAILEYS
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━ 8. Sessions Baileys stockées ━━━"
docker compose exec -T backend ls -la /app/sessions/ 2>/dev/null || \
    echo "⚠️  Impossible de lister les sessions (conteneur non accessible ou dossier vide)"
echo ""

# ═══════════════════════════════════════════════════════════════════════════════
# RÉSUMÉ
# ═══════════════════════════════════════════════════════════════════════════════
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ Diagnostic terminé"
echo ""
echo "📋 Checklist de dépannage :"
echo "   [ ] Les conteneurs backend et frontend sont UP"
echo "   [ ] VITE_SOCKET_URL est défini dans .env racine"
echo "   [ ] Socket.io répond (HTTP 200 ou 400 sur /socket.io/)"
echo "   [ ] Les logs backend montrent 'Client connecté' quand on ouvre la page"
echo "   [ ] Les logs backend montrent 'QR généré' après clic sur 'Scanner QR'"
echo ""
echo "🔧 Actions recommandées si le QR ne s'affiche pas :"
echo "   1. Redéployer avec : ./redeploy.sh"
echo "   2. Vérifier les logs en temps réel : docker compose logs -f backend"
echo "   3. Ouvrir la console du navigateur (F12) et chercher des erreurs"
echo "   4. Vérifier que Socket.io se connecte dans la console : 'Socket.io connecté'"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

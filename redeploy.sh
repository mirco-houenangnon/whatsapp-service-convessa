#!/bin/bash
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# Script de redéploiement Convessa
# Reconstruit et redémarre les conteneurs avec les nouvelles variables d'env
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

set -e  # Arrêter en cas d'erreur

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🔄 Redéploiement Convessa"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# 1. Arrêter les conteneurs
echo ""
echo "📦 Arrêt des conteneurs..."
docker compose down

# 2. Reconstruire le frontend (car les variables VITE_* changent)
echo ""
echo "🔨 Reconstruction du frontend (prise en compte des variables VITE_*)..."
docker compose build --no-cache frontend

# 3. Redémarrer tous les services
echo ""
echo "🚀 Redémarrage des services..."
docker compose up -d

# 4. Attendre que les services soient prêts
echo ""
echo "⏳ Attente du démarrage des services (30s)..."
sleep 30

# 5. Vérifier le statut
echo ""
echo "✅ Statut des conteneurs :"
docker compose ps

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ Redéploiement terminé !"
echo ""
echo "📋 Vérifications recommandées :"
echo "   • Logs backend :  docker compose logs -f backend"
echo "   • Logs frontend : docker compose logs -f frontend"
echo "   • Tester Socket.io dans la console du navigateur (F12)"
echo ""
echo "🌐 Accès :"
echo "   • Frontend : https://convessa.epac-uac-optica-chapter.bj"
echo "   • Admin :    https://convessa.epac-uac-optica-chapter.bj/admin"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

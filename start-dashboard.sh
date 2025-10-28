#!/bin/bash

# Script de démarrage du dashboard des offres d'emploi

echo "🚀 Démarrage du Dashboard des Offres d'Emploi"
echo "=============================================="

# Vérifier que Node.js est installé
if ! command -v node &> /dev/null; then
    echo "❌ Node.js n'est pas installé"
    exit 1
fi

# Vérifier que le fichier relevant-urls.json existe
if [ ! -f "relevant-urls.json" ]; then
    echo "⚠️  Fichier relevant-urls.json non trouvé"
    echo "   Le dashboard sera vide jusqu'à la première exécution du crawler"
fi

# Vérifier que le fichier dashboard.html existe
if [ ! -f "dashboard.html" ]; then
    echo "❌ Fichier dashboard.html non trouvé"
    exit 1
fi

# Définir le port (par défaut 3000)
PORT=${DASHBOARD_PORT:-3000}
HOST=${DASHBOARD_HOST:-localhost}

echo "📊 Configuration:"
echo "   - Port: $PORT"
echo "   - Host: $HOST"
echo "   - Dashboard: http://$HOST:$PORT/dashboard"
echo ""

# Démarrer le serveur
echo "🌐 Démarrage du serveur..."
node serve-dashboard.js

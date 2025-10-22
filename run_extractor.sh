#!/bin/bash
# Script de lancement du service d'extraction Trafilatura
# Active automatiquement l'environnement virtuel

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ -d "$SCRIPT_DIR/venv" ]; then
    source "$SCRIPT_DIR/venv/bin/activate"
    echo "🚀 Démarrage du service d'extraction sur http://localhost:8001"
    python extractor_service.py
else
    echo "❌ Environnement virtuel non trouvé"
    echo "Créez-le avec: python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt"
    exit 1
fi


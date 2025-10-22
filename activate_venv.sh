#!/bin/bash
# Script d'activation de l'environnement virtuel Python
# Usage: source activate_venv.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ -d "$SCRIPT_DIR/venv" ]; then
    source "$SCRIPT_DIR/venv/bin/activate"
    echo "✅ Environnement virtuel activé"
    echo "📦 Python: $(which python)"
    echo "Pour désactiver: deactivate"
else
    echo "❌ Environnement virtuel non trouvé"
    echo "Créez-le avec: python3 -m venv venv"
    exit 1
fi


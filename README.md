# Job Search Crawler

Outil automatisé de recherche d'opportunités d'emploi en Belgique utilisant Google Custom Search (CSE), Trafilatura pour l'extraction de contenu, et OpenRouter (modèle Qwen) pour l'analyse et la synthèse des résultats.

## 📋 Fonctionnement

1. **Chargement de la configuration** : les variables d'environnement sont lues depuis un fichier `.env` (voir `env.example`).
2. **Lecture des requêtes** : `JOB_SEARCH_QUERIES` contient la liste des requêtes à exécuter séquentiellement.
3. **Recherche Google CSE** : pour chaque requête, tous les résultats disponibles sont collectés en respectant les paramètres régionaux belges (`gl`, `cr`, `googlehost`, `lr`) et une restriction de fraîcheur basée sur `JOB_SEARCH_RECENCY_DAYS`.
4. **Extraction de contenu** : chaque résultat est envoyé au service d'extraction afin de récupérer le contenu principal (Trafilatura). Les URLs sont ensuite retirées du texte.
5. **Analyse LLM page par page** : le contenu nettoyé est injecté dans un prompt défini dans `prompt.example.json` (personnalisable) et soumis à OpenRouter (modèle Qwen). La consigne impose une réponse concise, en un seul paragraphe.
6. **Synthèse finale** : toutes les réponses individuelles sont regroupées et un dernier prompt demande au modèle de proposer une sélection finale.
7. **Journalisation** : les étapes sont loggées via `utils/logger` avec support des émojis et mode verbose.

## 📁 Structure du projet

```
job-search/
├── job_search_crawler.js      # Script principal Node.js
├── extractor_service.py        # Service d'extraction Trafilatura (FastAPI)
├── utils/
│   └── logger.js              # Module de journalisation
├── package.json               # Dépendances Node.js
├── requirements.txt           # Dépendances Python
├── env.example                # Template de configuration
├── prompt.example.json        # Prompts LLM personnalisables
├── .gitignore                # Exclusions git (.env, node_modules, etc.)
└── README.md                 # Cette documentation
```

## 🚀 Installation

### Prérequis

- **Node.js** (v16+)
- **Python** (3.9+)
- **Clés API** :
  - Google Custom Search Engine (API Key + CX)
  - OpenRouter API Key

### 1. Installation des dépendances Node.js

```bash
npm install
```

### 2. Installation des dépendances Python

```bash
pip install -r requirements.txt
# ou avec un environnement virtuel
python -m venv venv
source venv/bin/activate  # Linux/Mac
# venv\Scripts\activate   # Windows
pip install -r requirements.txt
```

### 3. Configuration

Créez votre fichier `.env` à partir du template :

```bash
cp env.example .env
```

Éditez `.env` et renseignez vos clés API :

```env
JOB_SEARCH_QUERIES=["emploi data analyst Belgique", "offre AI engineer Bruxelles"]
JOB_SEARCH_GOOGLE_CSE_API_KEY=votre-cle-google
JOB_SEARCH_GOOGLE_CSE_CX=votre-cse-id
OPENROUTER_API_KEY=sk-or-votre-cle-openrouter
```

## ▶️ Utilisation

### 1. Démarrer le service d'extraction (terminal 1)

```bash
python extractor_service.py
```

Le service démarre sur `http://localhost:8001`

### 2. Lancer le crawler (terminal 2)

```bash
node job_search_crawler.js
# ou
npm start
```

## 🔧 Configuration avancée

### Variables d'environnement disponibles

| Variable | Description | Défaut |
|----------|-------------|--------|
| `JOB_SEARCH_QUERIES` | Requêtes à exécuter (JSON array) | Obligatoire |
| `JOB_SEARCH_GOOGLE_CSE_API_KEY` | Clé API Google CSE | Obligatoire |
| `JOB_SEARCH_GOOGLE_CSE_CX` | ID du Custom Search Engine | Obligatoire |
| `OPENROUTER_API_KEY` | Clé API OpenRouter | Obligatoire |
| `JOB_SEARCH_LANGUAGE` | Langue de recherche | `fr` |
| `JOB_SEARCH_COUNTRY_CODE` | Code pays | `BE` |
| `JOB_SEARCH_REGION` | Région Google | `be` |
| `JOB_SEARCH_RECENCY_DAYS` | Fraîcheur des résultats (jours) | `30` |
| `JOB_SEARCH_MAX_RESULTS` | Nombre max de résultats par requête | `10` |
| `JOB_SEARCH_MODEL` | Modèle LLM OpenRouter | `qwen/qwen2.5-72b-instruct` |
| `JOB_SEARCH_TEMPERATURE` | Température du modèle | `0.2` |
| `JOB_SEARCH_MAX_TOKENS` | Tokens max par réponse | `600` |
| `VERBOSE_LOG` | Active les logs détaillés | `true` |

### Personnalisation des prompts

Modifiez `prompt.example.json` ou créez votre propre fichier et référencez-le via :

```env
JOB_SEARCH_PROMPT_FILE=./mon_prompt_custom.json
```

## 📊 Exemple de sortie

```
🚀 Lancement du Job Search Crawler
📝 2 requête(s) à traiter

🔍 Requête: "emploi data analyst Belgique"
   🔗 10 résultat(s) récupéré(s)
   ▶️ Analyse du résultat 1/10: Data Analyst - Brussels
      📥 Extraction via Trafilatura...
      ✅ Résumé LLM généré
   ...
   ✅ Synthèse finale pour "emploi data analyst Belgique":
   [Synthèse générée par le LLM]
```

## 🛠️ Dépannage

### Le service d'extraction ne démarre pas

```bash
# Vérifier que le port 8001 est libre
lsof -i :8001
# Installer les dépendances Python manquantes
pip install -r requirements.txt --force-reinstall
```

### Erreur "Aucune clé Google CSE détectée"

Vérifiez que votre `.env` contient bien :
```env
JOB_SEARCH_GOOGLE_CSE_API_KEY=...
JOB_SEARCH_GOOGLE_CSE_CX=...
```

### Quota Google CSE dépassé

Ajoutez des clés supplémentaires pour rotation automatique :
```env
JOB_SEARCH_GOOGLE_CSE_API_KEY_2=...
JOB_SEARCH_GOOGLE_CSE_CX_2=...
```

## 📝 License

ISC

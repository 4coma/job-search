# Job Search Crawler

Outil automatisé de recherche d'opportunités d'emploi en Belgique utilisant Google Custom Search (CSE), Trafilatura pour l'extraction de contenu, et OpenRouter (modèle Qwen) pour l'analyse et la synthèse des résultats.

## 📋 Fonctionnement

1. **Chargement de la configuration** : les variables d'environnement sont lues depuis un fichier `.env` (voir `env.example`).
2. **Lecture des requêtes** : Les requêtes sont chargées depuis `queries.json` (ou fallback sur `JOB_SEARCH_QUERIES` dans `.env`).
3. **Chargement du profil et exclusions** : Le profil du candidat (`profile.json`) et les critères d'exclusion (`exclusions.json`) sont chargés pour filtrer les offres.
4. **Recherche Google CSE** : pour chaque requête, tous les résultats disponibles sont collectés en respectant les paramètres régionaux belges (`gl`, `cr`, `googlehost`, `lr`) et une restriction de fraîcheur basée sur `JOB_SEARCH_RECENCY_DAYS`.
5. **Extraction de contenu** : chaque résultat est envoyé au service d'extraction afin de récupérer le contenu principal (Trafilatura). Les URLs sont ensuite retirées du texte.
6. **Analyse LLM page par page** : le contenu nettoyé est injecté dans un prompt défini dans `prompts.json` avec le profil du candidat et les critères d'exclusion. Le LLM (via OpenRouter) évalue la pertinence de l'offre.
7. **Synthèse finale** : toutes les analyses individuelles sont regroupées et un dernier prompt demande au modèle de proposer une sélection finale adaptée au profil.
8. **Journalisation** : les étapes sont loggées via `utils/logger` avec support des émojis et mode verbose.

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
├── queries.json               # Requêtes de recherche
├── prompts.json               # Prompts LLM personnalisables
├── profile.json               # Profil du candidat (catégories de postes recherchés)
├── exclusions.json            # Critères d'exclusion (stages, doctorat, etc.)
├── activate_venv.sh           # Script d'activation du venv
├── run_extractor.sh           # Script de lancement du service Python
├── .gitignore                # Exclusions git (.env, node_modules, venv, etc.)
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

⚠️ **Important** : Sur les systèmes Linux récents (Ubuntu 23+, Debian 12+), l'environnement Python système est protégé. Utilisez obligatoirement un environnement virtuel.

```bash
# Créer l'environnement virtuel
python3 -m venv venv

# Activer l'environnement virtuel
source venv/bin/activate  # Linux/Mac
# venv\Scripts\activate   # Windows

# Installer les dépendances
pip install -r requirements.txt
```

💡 **Astuce** : Vous pouvez utiliser le script d'aide :
```bash
source activate_venv.sh
```

### 3. Configuration

Créez votre fichier `.env` à partir du template :

```bash
cp env.example .env
```

Éditez `.env` et renseignez vos clés API :

```env
JOB_SEARCH_GOOGLE_CSE_API_KEY=votre-cle-google
JOB_SEARCH_GOOGLE_CSE_CX=votre-cse-id
OPENROUTER_API_KEY=sk-or-votre-cle-openrouter
```

Les requêtes de recherche sont définies dans `queries.json`, le profil du candidat dans `profile.json`, et les critères d'exclusion dans `exclusions.json`.

## ▶️ Utilisation

### 1. Démarrer le service d'extraction (terminal 1)

```bash
# Option 1: Avec le script d'aide (recommandé)
./run_extractor.sh

# Option 2: Manuellement
source venv/bin/activate
python extractor_service.py
```

Le service démarre sur `http://localhost:8002`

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
| **Fichiers de configuration** | | |
| `JOB_SEARCH_QUERIES_FILE` | Fichier des requêtes | `./queries.json` |
| `JOB_SEARCH_PROMPT_FILE` | Fichier des prompts | `./prompts.json` |
| `JOB_SEARCH_PROFILE_FILE` | Fichier du profil candidat | `./profile.json` |
| `JOB_SEARCH_EXCLUSIONS_FILE` | Fichier des exclusions | `./exclusions.json` |
| **Clés API** | | |
| `JOB_SEARCH_GOOGLE_CSE_API_KEY` | Clé API Google CSE | Obligatoire |
| `JOB_SEARCH_GOOGLE_CSE_CX` | ID du Custom Search Engine | Obligatoire |
| `OPENROUTER_API_KEY` | Clé API OpenRouter | Obligatoire |
| **Paramètres de recherche** | | |
| `JOB_SEARCH_LANGUAGE` | Langue de recherche | `fr` |
| `JOB_SEARCH_COUNTRY_CODE` | Code pays | `BE` |
| `JOB_SEARCH_REGION` | Région Google | `be` |
| `JOB_SEARCH_RECENCY_DAYS` | Fraîcheur des résultats (jours) | `30` |
| `JOB_SEARCH_MAX_RESULTS` | Nombre max de résultats par requête | `10` |
| **LLM** | | |
| `JOB_SEARCH_MODEL` | Modèle LLM OpenRouter | `qwen/qwen-2.5-72b-instruct` |
| `JOB_SEARCH_TEMPERATURE` | Température du modèle | `0.2` |
| `JOB_SEARCH_MAX_TOKENS` | Tokens max par réponse | `600` |
| **Logs** | | |
| `VERBOSE_LOG` | Active les logs détaillés | `true` |

### Personnalisation de la recherche

#### Modifier les requêtes de recherche

Éditez `queries.json` :

```json
{
  "queries": [
    "\"offre d'emploi\" \"data analyst\" Belgique",
    "\"offre d'emploi\" \"product owner\" Belgique"
  ]
}
```

#### Définir votre profil

Éditez `profile.json` pour décrire les types de postes recherchés :

```json
{
  "profils_potentiels": [
    {
      "categorie": "Analyse de données",
      "intitules_exemples": ["Data analyst", "Data steward"],
      "contextes": ["Banques", "Instituts de recherche"],
      "pourquoi": "Rigueur méthodologique et sens du contexte"
    }
  ]
}
```

#### Définir les critères d'exclusion

Éditez `exclusions.json` pour filtrer les offres non pertinentes :

```json
{
  "exclusions": [
    "\"nécessité d'avoir un doctorat\"",
    "\"l'offre porte sur un stage\"",
    "\"junior developer\""
  ]
}
```

#### Personnaliser les prompts LLM

Modifiez `prompts.json` ou créez votre propre fichier et référencez-le via :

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

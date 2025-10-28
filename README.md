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
    "\"junior developer\"",
    "\"la page concerne une formation\"",
    "\"la page concerne un cours\""
  ]
}
```

**Note** : Les pages de formation, cours, tutoriels et certifications sont automatiquement exclues par le système, en plus des critères définis ici.

#### Personnaliser les prompts LLM

Modifiez `prompts.json` ou créez votre propre fichier et référencez-le via :

```env
JOB_SEARCH_PROMPT_FILE=./mon_prompt_custom.json
```

## 📊 Résultats et Rapports

### Fichiers générés

À la fin de chaque exécution, le crawler génère automatiquement 3 fichiers dans le dossier `results/` :

1. **`job-search-results-YYYY-MM-DD.json`** : Fichier JSON structuré complet contenant :
   - Métadonnées de l'exécution (date, configuration, profil, exclusions)
   - **Synthèse globale croisant tous les résultats**
   - Log d'exécution détaillé avec timestamps au format belge
   - Résultats par requête avec toutes les étapes du raisonnement
   - Analyses LLM complètes pour chaque offre

2. **`job-search-report-YYYY-MM-DD.txt`** : Rapport texte formaté lisible avec :
   - **Synthèse globale en tête de rapport**
   - Synthèses structurées par requête (avec URLs des offres pertinentes)
   - Liste des offres analysées
   - Statistiques d'exécution

3. **`job-search-report-YYYY-MM-DD.md`** : Rapport Markdown avec la même structure, facile à consulter sur GitHub

### Synthèse Globale

À la fin de l'exécution, une synthèse globale est générée qui croise TOUS les résultats de toutes les requêtes. Cette synthèse produit :
- Un panorama du marché de l'emploi identifié
- Les catégories d'opportunités regroupées
- Les TOP 10-15 meilleures opportunités tous secteurs confondus avec URLs
- Les tendances et insights (compétences recherchées, secteurs actifs)
- Des recommandations d'actions prioritaires

### Structure du JSON

```json
{
  "metadata": {
    "execution_date": "22/10/2025 17:30:45",
    "total_queries": 22,
    "profile": { ... },
    "exclusions": [ ... ],
    "configuration": { ... }
  },
  "execution_log": [
    {
      "timestamp": "22/10/2025 17:30:45",
      "type": "START",
      "message": "Lancement du Job Search Crawler",
      "data": { ... }
    }
  ],
  "results": [
    {
      "query": "offre emploi data analyst Belgique",
      "start_time": "22/10/2025 17:30:45",
      "end_time": "22/10/2025 17:32:10",
      "duration_seconds": 85.23,
      "analyses": [ ... ],
      "detailed_analyses": [
        {
          "index": 1,
          "url": "...",
          "title": "...",
          "steps": [
            { "step": "extraction_start", "timestamp": "22/10/2025 17:30:46" },
            { "step": "extraction_success", "timestamp": "22/10/2025 17:30:47", "content_length": 5234 },
            { "step": "llm_analysis_start", "timestamp": "22/10/2025 17:30:47" },
            { "step": "llm_analysis_success", "timestamp": "22/10/2025 17:30:52" }
          ],
          "llm_summary": "...",
          "status": "success"
        }
      ],
      "final_summary": "...",
      "status": "success"
    }
  ]
}
```

## 📊 Exemple de sortie

```
🚀 Lancement du Job Search Crawler
📅 Démarrage: 22/10/2025 17:30:45
📝 22 requête(s) à traiter

🔍 Requête: "emploi data analyst Belgique"
   🔗 30 résultat(s) récupéré(s)
   ▶️ Analyse du résultat 1/30: Data Analyst - Brussels
      📥 Extraction via Trafilatura...
      ✅ Analyse terminée en 3.42s
   ...
   ✅ Synthèse finale pour "emploi data analyst Belgique":
   
   1. APERÇU GÉNÉRAL
   [Résumé des opportunités trouvées]
   
   2. OFFRES PERTINENTES SÉLECTIONNÉES
   - Data Analyst - SPF Justice (Bruxelles)
     URL: https://...
     Pertinence: Correspond au profil gouvernance de données...
   
   3. CONCLUSION
   [Recommandation]

📅 Fin: 22/10/2025 17:45:23
✅ Flux terminé en 892.5s

🌐 Génération de la synthèse globale croisant tous les résultats...
📊 SYNTHÈSE GLOBALE:

# SYNTHÈSE GLOBALE DE LA RECHERCHE D'EMPLOI

## 1. PANORAMA DU MARCHÉ
[Vue d'ensemble des 180 opportunités identifiées]

## 2. CATÉGORIES D'OPPORTUNITÉS IDENTIFIÉES
[Opportunités regroupées par type]

## 3. TOP RECOMMANDATIONS
[15 meilleures opportunités avec URLs]
...

📄 Résultats JSON sauvegardés: results/job-search-results-2025-10-22.json
📝 Rapport texte sauvegardé: results/job-search-report-2025-10-22.txt
📋 Rapport Markdown sauvegardé: results/job-search-report-2025-10-22.md
```

## 🌐 Dashboard Web

### Visualisation des offres pertinentes

Le système inclut un dashboard web pour visualiser les offres d'emploi pertinentes avec alertes de deadline :

```bash
# Démarrer le dashboard
./start-dashboard.sh

# Ou manuellement
node serve-dashboard.js

# Port personnalisé
DASHBOARD_PORT=3001 node serve-dashboard.js
```

**Accès** : http://localhost:3000/dashboard

### Fonctionnalités du dashboard

- 🎨 **Codes couleur** selon la proximité des deadlines :
  - 🔴 Rouge : < 3 jours (urgent)
  - 🟠 Orange : < 7 jours (bientôt)
  - 🟢 Vert : < 15 jours (normal)
  - 🔵 Bleu : > 15 jours (lointain)
  - ⚫ Gris : sans deadline
  - 🔴 Expirées : deadlines dépassées
- 📊 **Statistiques** en temps réel (total, urgentes, bientôt, postulées, expirées)
- 🔍 **Filtres** par statut et recherche textuelle
- ➕ **Ajout manuel** d'offres d'emploi
- ✏️ **Édition** des titres et deadlines
- 🗑️ **Suppression** d'offres
- ✅ **Marquage "postulée"** (exclut des stats d'urgence)
- 🔄 **Actualisation** automatique toutes les 30 secondes
- 📱 **Design responsive**

### Base de données des URLs pertinentes

Le crawler maintient automatiquement une base de données locale des URLs pertinentes dans `relevant-urls.json` :

```json
{
  "updated_at": "2025-10-24T11:48:16.970Z",
  "urls": [
    {
      "url": "https://jobs.ethias.be/fr/jobs/data-analyst-2279",
      "added_at": "22/10/2025 10:30:15",
      "deadline": "2025-10-25T23:59:59.000Z",
      "title": "Data Analyst - Ethias",
      "applied": false,
      "deleted": false
    }
  ]
}
```

**Fonctionnalités :**
- ✅ **Déduplication automatique** : évite de re-analyser les URLs déjà jugées pertinentes
- ✅ **Enrichissement progressif** : ajoute titre et date d'ajout automatiquement
- ✅ **Gestion des deadlines** : vous pouvez compléter manuellement les deadlines
- ✅ **Format belge** : toutes les dates au format DD/MM/YYYY HH:MM:SS
- ✅ **Migration automatique** : conversion des anciens formats vers le nouveau
- ✅ **Ajout manuel** : formulaire pour ajouter des offres manuellement
- ✅ **Édition en ligne** : modification des titres et deadlines
- ✅ **Marquage "postulée"** : suivi des candidatures
- ✅ **Détection d'expiration** : alertes pour les deadlines dépassées
- ✅ **Sauvegarde automatique** : modifications persistées en temps réel

### Migration des URLs existantes

Si vous avez déjà des URLs dans `relevant-urls.json`, migrez-les au nouveau format :

```bash
node migrate-urls.js
```

Cette commande :
- ✅ Convertit toutes les URLs au nouveau format enrichi
- ✅ Crée un backup automatique
- ✅ Préserve les données existantes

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

### Dashboard ne se charge pas

**Erreur** : Le dashboard affiche "Erreur de chargement"

**Solution** : Vérifiez que le fichier `relevant-urls.json` existe et est accessible. Le dashboard a besoin de ce fichier pour fonctionner.

### Port dashboard déjà utilisé

**Erreur** : `Port 3000 déjà utilisé`

**Solution** : Utilisez un port différent :
```bash
DASHBOARD_PORT=3001 node serve-dashboard.js
```

### Fonctionnalités avancées du dashboard

#### Ajout manuel d'offres
- Cliquez sur le bouton **"➕ Ajouter"** dans la barre de filtres
- Remplissez le formulaire avec titre, URL et deadline (optionnel)
- Validation automatique des URLs dupliquées

#### Gestion des offres
- **✏️ Édition** : Cliquez sur l'icône crayon pour modifier titre et deadline
- **🗑️ Suppression** : Cliquez sur l'icône poubelle pour supprimer définitivement
- **✅ Marquage "postulée"** : Cliquez sur l'icône check pour marquer comme candidature envoyée

#### Codes couleur et statuts
- **🔴 Rouge** : < 3 jours (urgent) - nécessite action immédiate
- **🟠 Orange** : < 7 jours (bientôt) - à traiter rapidement  
- **🟢 Vert** : < 15 jours (normal) - délai confortable
- **🔵 Bleu** : > 15 jours (lointain) - pas d'urgence
- **⚫ Gris** : sans deadline - à compléter manuellement
- **🔴 Expirées** : deadlines dépassées - plus d'action possible
- **✅ Postulées** : candidature envoyée - exclues des stats d'urgence

## 📝 License

ISC

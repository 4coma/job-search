#!/usr/bin/env node

/**
 * 🕵️‍♀️ JOB SEARCH CRAWLER
 *
 * Flux séquentiel inspiré des modules `train/` pour explorer des offres d'emploi.
 * - Requêtes définies dans `JOB_SEARCH_QUERIES`
 * - Recherche Google CSE (paramétrage Belgique + fraîcheur)
 * - Extraction du bloc principal via Trafilatura (microservice async extractor)
 * - Nettoyage du contenu (suppression des URLs)
 * - Analyse LLM (OpenRouter + Qwen) avec prompts JSON
 * - Synthèse finale par requête
 */

const path = require('path');
const fs = require('fs');
const axios = require('axios');
const moment = require('moment');
const { performance } = require('perf_hooks');
const OpenAI = require('openai');

// Charger la configuration locale (spécifique au dossier job-search)
require('dotenv').config({ path: path.join(__dirname, '.env') });

const logger = require('./utils/logger');

class JobSearchCrawler {
    constructor() {
        logger.setModule('JOB_SEARCH');
        logger.showVerboseStatus();

        this.results = [];
        this.detailedResults = []; // Résultats détaillés avec tout le raisonnement
        this.executionLog = []; // Log structuré de l'exécution
        this.relevantUrlDbPath = this.resolveRelevantUrlDbPath();
        this.relevantUrlSet = this.loadRelevantUrls();
        const decisions = this.loadUrlDecisions();
        this.userDeletedUrlSet = decisions.userDeleted;
        this.systemExcludedUrlSet = decisions.systemExcluded;

        this.googleKeys = this.detectGoogleCseKeys();
        if (this.googleKeys.length === 0) {
            throw new Error('Aucune clé Google CSE détectée (JOB_SEARCH_GOOGLE_CSE_API_KEY / GOOGLE_CSE_API_KEY)');
        }
        this.googleKeyIndex = 0;

        this.queries = this.loadQueries();
        // Test mode: limit to 1 query if --test-mode=true
        this.testMode = process.argv.some(arg => arg === '--test-mode' || arg === '--test-mode=true');
        if (this.testMode && this.queries.length > 1) {
            this.queries = this.queries.slice(0, 1);
            logger.main('🧪 Test mode activé: traitement limité à 1 requête');
        }
        logger.main(`📝 ${this.queries.length} requête(s) à traiter`);

        this.promptConfig = this.loadPromptConfig();
        this.profile = this.loadProfile();
        this.exclusions = this.loadExclusions();

        this.extractorServiceUrl = process.env.JOB_SEARCH_EXTRACTOR_URL
            || process.env.EXTRACTOR_SERVICE_URL
            || 'http://localhost:8002';

        this.language = (process.env.JOB_SEARCH_LANGUAGE || 'fr').toLowerCase();
        this.region = (process.env.JOB_SEARCH_REGION || 'be').toLowerCase();
        this.countryCode = (process.env.JOB_SEARCH_COUNTRY_CODE || 'BE').toUpperCase();
        this.recencyDays = Math.max(1, parseInt(process.env.JOB_SEARCH_RECENCY_DAYS || '30', 10));
        this.maxResultsPerQuery = Math.min(100, Math.max(1, parseInt(process.env.JOB_SEARCH_MAX_RESULTS || '10', 10)));
        this.googleDelayMs = Math.max(0, parseInt(process.env.JOB_SEARCH_GOOGLE_SLEEP_MS || '1000', 10));

        this.openrouterApiKey = process.env.OPENROUTER_API_KEY;
        if (!this.openrouterApiKey) {
            throw new Error('OPENROUTER_API_KEY manquant dans la configuration job-search');
        }
        
        // Modèle pour classification rapide (Gemma)
        this.classifierModel = process.env.JOB_SEARCH_CLASSIFIER_MODEL || 'google/gemma-2-9b-it';
        this.classifierTemperature = parseFloat(process.env.JOB_SEARCH_CLASSIFIER_TEMPERATURE ?? '0.1');
        if (Number.isNaN(this.classifierTemperature)) {
            this.classifierTemperature = 0.1;
        }
        this.classifierMaxTokens = parseInt(process.env.JOB_SEARCH_CLASSIFIER_MAX_TOKENS ?? '300', 10);
        if (Number.isNaN(this.classifierMaxTokens) || this.classifierMaxTokens <= 0) {
            this.classifierMaxTokens = 300;
        }
        
        // Modèle pour analyse approfondie (Qwen)
        this.llmModel = process.env.JOB_SEARCH_MODEL || 'qwen/qwen-2.5-72b-instruct';
        this.temperature = parseFloat(process.env.JOB_SEARCH_TEMPERATURE ?? '0.2');
        if (Number.isNaN(this.temperature)) {
            this.temperature = 0.2;
        }

        this.maxTokens = parseInt(process.env.JOB_SEARCH_MAX_TOKENS ?? '600', 10);
        if (Number.isNaN(this.maxTokens) || this.maxTokens <= 0) {
            this.maxTokens = 600;
        }
        
        // Limite de tokens pour le contenu extrait
        this.maxContentTokens = parseInt(process.env.JOB_SEARCH_MAX_CONTENT_TOKENS ?? '4000', 10);
        if (Number.isNaN(this.maxContentTokens) || this.maxContentTokens <= 0) {
            this.maxContentTokens = 4000;
        }

        this.openRouterClient = new OpenAI({
            apiKey: this.openrouterApiKey,
            baseURL: 'https://openrouter.ai/api/v1'
        });

        logger.verboseWithEmoji('🌍', `Paramètres régionaux: gl=${this.region}, cr=country${this.countryCode}, lr=lang_${this.language}`);
        logger.verboseWithEmoji('🕒', `Restriction de fraîcheur: ${this.recencyDays} jour(s)`);
        logger.verboseWithEmoji('🔑', `${this.googleKeys.length} clé(s) Google CSE détectée(s)`);
        logger.verboseWithEmoji('🤖', `Phase 1 (Classification): ${this.classifierModel}`);
        logger.verboseWithEmoji('🤖', `Phase 2 (Analyse): ${this.llmModel}`);
        logger.verboseWithEmoji('✂️', `Limite contenu: ~${this.maxContentTokens} tokens`);
    }

    /**
     * 🔑 Détection dynamique des clés Google CSE (version job-search)
     */
    detectGoogleCseKeys() {
        const keys = [];

        const primaryKey = process.env.JOB_SEARCH_GOOGLE_CSE_API_KEY || process.env.GOOGLE_CSE_API_KEY;
        const primaryCx = process.env.JOB_SEARCH_GOOGLE_CSE_CX || process.env.GOOGLE_CSE_CX;
        if (primaryKey && primaryCx) {
            keys.push({ apiKey: primaryKey, cseId: primaryCx, name: 'Google CSE #1' });
        }

        let index = 2;
        while (true) {
            const apiKey = process.env[`JOB_SEARCH_GOOGLE_CSE_API_KEY_${index}`] || process.env[`GOOGLE_CSE_API_KEY_${index}`];
            const cseId = process.env[`JOB_SEARCH_GOOGLE_CSE_CX_${index}`] || process.env[`GOOGLE_CSE_CX_${index}`];
            if (!apiKey || !cseId) {
                break;
            }
            keys.push({ apiKey, cseId, name: `Google CSE #${index}` });
            index += 1;
        }

        return keys;
    }

    rotateGoogleKey() {
        this.googleKeyIndex = (this.googleKeyIndex + 1) % this.googleKeys.length;
    }

    get currentGoogleKey() {
        return this.googleKeys[this.googleKeyIndex];
    }

    /**
     * 💽 Définition et chargement de la petite DB locale des URLs pertinentes
     */
    resolveRelevantUrlDbPath() {
        const customPath = process.env.JOB_SEARCH_RELEVANT_DB_FILE;
        const defaultPath = path.join(__dirname, 'relevant-urls.json');
        try {
            return customPath && customPath.trim().length > 0
                ? (path.isAbsolute(customPath) ? customPath : path.join(__dirname, customPath))
                : defaultPath;
        } catch (_) {
            return defaultPath;
        }
    }

    loadRelevantUrls() {
        try {
            if (fs.existsSync(this.relevantUrlDbPath)) {
                const raw = fs.readFileSync(this.relevantUrlDbPath, 'utf-8');
                const parsed = JSON.parse(raw);
                
                // Support ancien format (array simple) et nouveau format (objets avec métadonnées)
                let urls = [];
                if (Array.isArray(parsed?.urls)) {
                    urls = parsed.urls;
                } else if (Array.isArray(parsed)) {
                    urls = parsed;
                }
                
                // Convertir en Set pour les URLs uniquement (pour la logique de déduplication)
                const urlSet = new Set();
                urls.forEach(item => {
                    if (typeof item === 'string') {
                        urlSet.add(item);
                    } else if (item && typeof item === 'object' && item.url) {
                        urlSet.add(item.url);
                    }
                });
                
                logger.verboseWithEmoji('💾', `DB d'URLs pertinentes chargée (${urlSet.size})`);
                return urlSet;
            }
        } catch (error) {
            logger.warn(`Impossible de charger la DB d'URLs pertinentes (${this.relevantUrlDbPath}): ${error.message}`);
        }
        return new Set();
    }

    loadUrlDecisions() {
        const defaults = { userDeleted: new Set(), systemExcluded: new Set() };
        try {
            if (!fs.existsSync(this.relevantUrlDbPath)) return defaults;
            const raw = fs.readFileSync(this.relevantUrlDbPath, 'utf-8');
            const parsed = JSON.parse(raw);
            const userDeleted = new Set((parsed.user_deleted || []).map(e => e.url).filter(Boolean));
            const systemExcluded = new Set((parsed.system_excluded || []).map(e => e.url).filter(Boolean));
            logger.verboseWithEmoji('🧹', `Décisions chargées (supprimées: ${userDeleted.size}, exclues: ${systemExcluded.size})`);
            return { userDeleted, systemExcluded };
        } catch (e) {
            return defaults;
        }
    }

    enrichRelevantUrl(url, title, justification, deadline) {
        try {
            // Charger les données existantes
            let existingData = { urls: [], user_deleted: [], system_excluded: [] };
            if (fs.existsSync(this.relevantUrlDbPath)) {
                try {
                    const raw = fs.readFileSync(this.relevantUrlDbPath, 'utf-8');
                    const parsed = JSON.parse(raw);
                    if (parsed && Array.isArray(parsed.urls)) existingData.urls = parsed.urls;
                    if (parsed && Array.isArray(parsed.user_deleted)) existingData.user_deleted = parsed.user_deleted;
                    if (parsed && Array.isArray(parsed.system_excluded)) existingData.system_excluded = parsed.system_excluded;
                } catch (e) {
                    // Ignorer les erreurs de parsing
                }
            }

            // Trouver l'URL existante ou créer une nouvelle entrée
            let urlEntry = null;
            for (let i = 0; i < existingData.urls.length; i++) {
                const item = existingData.urls[i];
                if (typeof item === 'string' && item === url) {
                    // Convertir l'ancien format en nouveau
                    existingData.urls[i] = { 
                        url: url, 
                        added_at: logger.getTimestampBelgian(), 
                        deadline: null, 
                        title: title || null 
                    };
                    urlEntry = existingData.urls[i];
                    break;
                } else if (item && typeof item === 'object' && item.url === url) {
                    urlEntry = item;
                    break;
                }
            }

            // Si pas trouvé, ajouter une nouvelle entrée
            if (!urlEntry) {
                urlEntry = { 
                    url: url, 
                    added_at: logger.getTimestampBelgian(), 
                    deadline: null, 
                    title: title || null 
                };
                existingData.urls.push(urlEntry);
            }

            // Mettre à jour les champs si fournis
            if (title && !urlEntry.title) urlEntry.title = title;
            if (justification && !urlEntry.justification) urlEntry.justification = justification;
            if (deadline && !urlEntry.deadline) urlEntry.deadline = deadline;

            // Sauvegarder
            const payload = {
                updated_at: new Date().toISOString(),
                urls: existingData.urls,
                user_deleted: existingData.user_deleted,
                system_excluded: existingData.system_excluded
            };
            
            fs.writeFileSync(this.relevantUrlDbPath, JSON.stringify(payload, null, 2), 'utf-8');
            logger.verboseWithEmoji('💾', `URL enrichie: ${url}`);
        } catch (error) {
            logger.warn(`Échec d'enrichissement de l'URL ${url}: ${error.message}`);
        }
    }

    persistRelevantUrls() {
        try {
            // Charger les données existantes pour préserver les métadonnées
            let existingData = { urls: [], user_deleted: [], system_excluded: [] };
            if (fs.existsSync(this.relevantUrlDbPath)) {
                try {
                    const raw = fs.readFileSync(this.relevantUrlDbPath, 'utf-8');
                    const parsed = JSON.parse(raw);
                    if (parsed && Array.isArray(parsed.urls)) existingData.urls = parsed.urls;
                    if (parsed && Array.isArray(parsed.user_deleted)) existingData.user_deleted = parsed.user_deleted;
                    if (parsed && Array.isArray(parsed.system_excluded)) existingData.system_excluded = parsed.system_excluded;
                } catch (e) {
                    // Ignorer les erreurs de parsing, on repart de zéro
                }
            }

            // Créer un Map pour tracker les URLs existantes avec leurs métadonnées
            const urlMap = new Map();
            existingData.urls.forEach(item => {
                if (typeof item === 'string') {
                    urlMap.set(item, { url: item, added_at: null, deadline: null, title: null });
                } else if (item && typeof item === 'object' && item.url) {
                    urlMap.set(item.url, item);
                }
            });

            // Ajouter les nouvelles URLs du Set
            this.relevantUrlSet.forEach(url => {
                if (!urlMap.has(url)) {
                    urlMap.set(url, { 
                        url: url, 
                        added_at: logger.getTimestampBelgian(), 
                        deadline: null, 
                        title: null 
                    });
                }
            });

            const payload = {
                updated_at: new Date().toISOString(),
                urls: Array.from(urlMap.values()),
                user_deleted: existingData.user_deleted,
                system_excluded: existingData.system_excluded
            };
            
            fs.writeFileSync(this.relevantUrlDbPath, JSON.stringify(payload, null, 2), 'utf-8');
        } catch (error) {
            logger.warn(`Échec d'écriture de la DB d'URLs pertinentes: ${error.message}`);
        }
    }

    persistSystemExcluded(url, title, reasonLine) {
        try {
            let data = { urls: [], user_deleted: [], system_excluded: [] };
            if (fs.existsSync(this.relevantUrlDbPath)) {
                try {
                    data = JSON.parse(fs.readFileSync(this.relevantUrlDbPath, 'utf-8')) || data;
                } catch (_) { /* ignore */ }
            }
            if (!Array.isArray(data.system_excluded)) data.system_excluded = [];
            const exists = data.system_excluded.some(e => e.url === url);
            if (!exists) {
                data.system_excluded.push({
                    url,
                    title: title || null,
                    reason: reasonLine || null,
                    excluded_at: new Date().toISOString()
                });
            }
            fs.writeFileSync(this.relevantUrlDbPath, JSON.stringify({
                updated_at: new Date().toISOString(),
                urls: Array.isArray(data.urls) ? data.urls : [],
                user_deleted: Array.isArray(data.user_deleted) ? data.user_deleted : [],
                system_excluded: data.system_excluded
            }, null, 2), 'utf-8');
            this.systemExcludedUrlSet.add(url);
        } catch (e) {
            logger.warn(`Impossible d'enregistrer l'exclusion système pour ${url}: ${e.message}`);
        }
    }

    /**
     * 📥 Lecture des requêtes à partir du fichier queries.json ou JOB_SEARCH_QUERIES
     */
    loadQueries() {
        // Priorité au fichier queries.json
        const queriesFile = process.env.JOB_SEARCH_QUERIES_FILE || './queries.json';
        const resolvedPath = path.isAbsolute(queriesFile)
            ? queriesFile
            : path.join(__dirname, queriesFile);

        if (fs.existsSync(resolvedPath)) {
            logger.verboseWithEmoji('📂', `Chargement des requêtes depuis ${queriesFile}`);
            const raw = fs.readFileSync(resolvedPath, 'utf-8');
            try {
                const parsed = JSON.parse(raw);
                if (parsed.queries && Array.isArray(parsed.queries)) {
                    return parsed.queries.map(q => q.trim()).filter(q => q.length > 0);
                }
            } catch (error) {
                throw new Error(`Impossible de parser ${queriesFile}: ${error.message}`);
            }
        }

        // Fallback sur JOB_SEARCH_QUERIES dans .env
        const raw = process.env.JOB_SEARCH_QUERIES;
        if (!raw) {
            throw new Error('Aucune requête trouvée. Créez queries.json ou définissez JOB_SEARCH_QUERIES dans .env');
        }

        let queries = [];
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                queries = parsed;
            } else if (typeof parsed === 'string' && parsed.trim().length > 0) {
                queries = [parsed];
            }
        } catch (error) {
            // Format libre: séparateurs virgule / point-virgule / retour à la ligne
            queries = raw
                .split(/[\n;,]/)
                .map(q => q.trim())
                .filter(q => q.length > 0);
        }

        queries = queries.map(q => q.trim()).filter(q => q.length > 0);
        if (queries.length === 0) {
            throw new Error('Aucune requête valide détectée');
        }

        return queries;
    }

    /**
     * 📄 Chargement du fichier de prompts JSON
     */
    loadPromptConfig() {
        const promptFile = process.env.JOB_SEARCH_PROMPT_FILE || './prompts.json';
        const resolvedPath = path.isAbsolute(promptFile)
            ? promptFile
            : path.join(__dirname, promptFile);

        if (!fs.existsSync(resolvedPath)) {
            throw new Error(`Fichier de prompt introuvable: ${resolvedPath}`);
        }

        const raw = fs.readFileSync(resolvedPath, 'utf-8');
        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch (error) {
            throw new Error(`Impossible de parser le prompt JSON (${resolvedPath}): ${error.message}`);
        }

        if (!parsed.page_analysis || !parsed.final_ranking) {
            throw new Error('Le fichier de prompt doit contenir les sections "page_analysis" et "final_ranking"');
        }

        return parsed;
    }

    /**
     * 📄 Chargement du profil du candidat
     */
    loadProfile() {
        const profileFile = process.env.JOB_SEARCH_PROFILE_FILE || './profile.json';
        const resolvedPath = path.isAbsolute(profileFile)
            ? profileFile
            : path.join(__dirname, profileFile);

        if (!fs.existsSync(resolvedPath)) {
            logger.warn(`Fichier de profil introuvable: ${resolvedPath}. Aucun profil utilisé.`);
            return '';
        }

        const raw = fs.readFileSync(resolvedPath, 'utf-8');
        try {
            const parsed = JSON.parse(raw);
            // Formatage du profil pour l'inclure dans les prompts
            return JSON.stringify(parsed, null, 2);
        } catch (error) {
            logger.warn(`Impossible de parser le profil JSON: ${error.message}`);
            return '';
        }
    }

    /**
     * 📄 Chargement des critères d'exclusion
     */
    loadExclusions() {
        const exclusionsFile = process.env.JOB_SEARCH_EXCLUSIONS_FILE || './exclusions.json';
        const resolvedPath = path.isAbsolute(exclusionsFile)
            ? exclusionsFile
            : path.join(__dirname, exclusionsFile);

        if (!fs.existsSync(resolvedPath)) {
            logger.warn(`Fichier d'exclusions introuvable: ${resolvedPath}. Aucune exclusion appliquée.`);
            return '';
        }

        const raw = fs.readFileSync(resolvedPath, 'utf-8');
        try {
            const parsed = JSON.parse(raw);
            if (parsed.exclusions && Array.isArray(parsed.exclusions)) {
                return parsed.exclusions.join('\n');
            }
            return '';
        } catch (error) {
            logger.warn(`Impossible de parser les exclusions JSON: ${error.message}`);
            return '';
        }
    }

    /**
     * 🧠 Lancement du flux principal
     */
    async run() {
        const startTime = performance.now();
        const startDate = logger.getTimestampBelgian();
        
        this.logExecution('START', 'Lancement du Job Search Crawler', { 
            queries_count: this.queries.length,
            profile_loaded: !!this.profile,
            exclusions_loaded: !!this.exclusions
        });
        
        logger.main('🚀 Lancement du Job Search Crawler');
        logger.main(`📅 Démarrage: ${startDate}`);

        for (const query of this.queries) {
            logger.main(`\n🔍 Requête: "${query}"`);
            try {
                const result = await this.processQuery(query);
                if (result) {
                    this.results.push(result);
                }
            } catch (error) {
                logger.error(`Erreur lors du traitement de "${query}": ${error.message}`);
                this.logExecution('ERROR', `Erreur sur requête: ${query}`, { error: error.message });
            }
        }

        const duration = ((performance.now() - startTime) / 1000).toFixed(1);
        const endDate = logger.getTimestampBelgian();
        
        this.logExecution('END', `Flux terminé en ${duration}s`, { 
            duration_seconds: parseFloat(duration),
            queries_processed: this.results.length
        });
        
        logger.success(`Flux terminé en ${duration}s`);
        logger.main(`📅 Fin: ${endDate}`);

        // Mode minimal: pas de synthèse globale ni rapports texte/Markdown

        // Sauvegarde des résultats
        await this.saveResults();

        return this.results;
    }

    /**
     * 📊 Log structuré de l'exécution
     */
    logExecution(type, message, data = {}) {
        const entry = {
            timestamp: logger.getTimestampBelgian(),
            timestamp_iso: new Date().toISOString(),
            type,
            message,
            data
        };
        this.executionLog.push(entry);
    }

    /**
     * 🔄 Traitement séquentiel d'une requête
     */
    async processQuery(query) {
        const queryStartTime = performance.now();
        const queryStartDate = logger.getTimestampBelgian();
        
        this.logExecution('QUERY_START', `Début traitement requête: ${query}`, { query });
        
        const searchResults = await this.fetchGoogleResults(query);
        logger.main(`   🔗 ${searchResults.length} résultat(s) récupéré(s)`);
        
        this.logExecution('SEARCH_RESULTS', `Résultats Google CSE récupérés`, { 
            query, 
            results_count: searchResults.length 
        });

        if (searchResults.length === 0) {
            logger.warn(`   Aucun résultat SERP pour "${query}"`);
            this.logExecution('QUERY_EMPTY', `Aucun résultat pour: ${query}`, { query });
            return null;
        }

        // ÉTAPE 1 : Filtrer les URLs déjà connues (pertinentes, supprimées, exclues)
        const newUrls = searchResults.filter(r => {
            const url = r.link;
            if (this.relevantUrlSet.has(url)) {
                logger.verbose(`   ⏭️ URL déjà pertinente: ${url}`);
                return false;
            }
            if (this.userDeletedUrlSet.has(url)) {
                logger.verbose(`   ⏭️ URL supprimée par utilisateur: ${url}`);
                return false;
            }
            if (this.systemExcludedUrlSet.has(url)) {
                logger.verbose(`   ⏭️ URL exclue par système: ${url}`);
                return false;
            }
            return true;
        });

        logger.main(`   📋 ${newUrls.length}/${searchResults.length} URLs nouvelles à classifier`);

        if (newUrls.length === 0) {
            logger.warn(`   Aucune nouvelle URL à analyser pour "${query}"`);
            this.logExecution('QUERY_NO_NEW_URLS', `Aucune nouvelle URL pour: ${query}`, { query });
            
            // Retourner quand même un résultat avec les URLs déjà connues
            const queryDuration = ((performance.now() - queryStartTime) / 1000).toFixed(2);
            const queryEndDate = logger.getTimestampBelgian();
            
            const queryResult = {
                query,
                start_time: queryStartDate,
                end_time: queryEndDate,
                duration_seconds: parseFloat(queryDuration),
                search_results_count: searchResults.length,
                successful_analyses_count: 0,
                urls: {
                    all_retrieved: searchResults.map(r => ({
                        url: r.link,
                        title: r.title,
                        snippet: r.snippet
                    })),
                    filtered_by_system: searchResults.filter(r => this.systemExcludedUrlSet.has(r.link)).map(r => ({
                        url: r.link,
                        title: r.title,
                        reason: 'system_excluded'
                    })),
                    filtered_by_user: searchResults.filter(r => this.userDeletedUrlSet.has(r.link)).map(r => ({
                        url: r.link,
                        title: r.title,
                        reason: 'user_deleted'
                    })),
                    already_relevant: searchResults.filter(r => this.relevantUrlSet.has(r.link)).map(r => ({
                        url: r.link,
                        title: r.title,
                        reason: 'already_relevant'
                    })),
                    classified_by_gemma: [],
                    analyzed_by_qwen: []
                },
                analyses: [],
                detailed_analyses: [],
                final_summary: null,
                status: 'no_new_urls'
            };
            
            this.detailedResults.push(queryResult);
            return queryResult;
        }

        // ÉTAPE 2 : Classification rapide avec Gemma (Phase 1)
        logger.main(`   🤖 Phase 1: Classification avec ${this.classifierModel}...`);
        const classifiedUrls = await this.classifySerpResults(query, newUrls);
        
        // Filtrer les URLs qui ont été validées par Gemma
        const urlsToAnalyze = newUrls.filter(r => classifiedUrls.includes(r.link));
        
        logger.main(`   📊 ${urlsToAnalyze.length}/${newUrls.length} URLs classifiées comme offres d'emploi`);

        if (urlsToAnalyze.length === 0) {
            logger.warn(`   Aucune URL classifiée comme offre d'emploi pour "${query}"`);
            this.logExecution('QUERY_NO_CLASSIFIED_URLS', `Aucune URL classifiée pour: ${query}`, { query });
        }

        // ÉTAPE 3 : Analyse approfondie avec Qwen (Phase 2)
        const analyses = [];
        const detailedAnalyses = [];
        
        for (const [index, result] of urlsToAnalyze.entries()) {
            logger.main(`   ▶️ Phase 2: Analyse approfondie ${index + 1}/${urlsToAnalyze.length}: ${result.title || result.link}`);
            
            const pageStartTime = performance.now();
            const pageAnalysis = {
                index: index + 1,
                url: result.link,
                title: result.title,
                snippet: result.snippet,
                timestamp: logger.getTimestampBelgian(),
                steps: []
            };

            try {
                // Étape 1 : Extraction du contenu
                pageAnalysis.steps.push({ step: 'extraction_start', timestamp: logger.getTimestampBelgian() });
                const content = await this.extractMainContent(result.link);
                
                if (!content) {
                    logger.warn('      Contenu vide après extraction, saut du résultat');
                    pageAnalysis.steps.push({ 
                        step: 'extraction_failed', 
                        timestamp: logger.getTimestampBelgian(),
                        reason: 'empty_content'
                    });
                    pageAnalysis.status = 'skipped_empty_content';
                    detailedAnalyses.push(pageAnalysis);
                    continue;
                }

                pageAnalysis.steps.push({ 
                    step: 'extraction_success', 
                    timestamp: logger.getTimestampBelgian(),
                    content_length: content.length
                });
                pageAnalysis.extracted_content_preview = content.substring(0, 500);

                // Heuristique d'extraction de deadline côté crawler
                const extractedDeadline = this.extractDeadlineFromContent(content);

                // Étape 2 : Analyse LLM (décision minimaliste)
                pageAnalysis.steps.push({ step: 'llm_analysis_start', timestamp: logger.getTimestampBelgian() });
                const decision = await this.analyzePageWithLLM(query, result, content);
                
                if (!decision) {
                    logger.warn('      Résumé LLM vide, saut du résultat');
                    pageAnalysis.steps.push({ 
                        step: 'llm_analysis_failed', 
                        timestamp: logger.getTimestampBelgian(),
                        reason: 'empty_summary'
                    });
                    pageAnalysis.status = 'skipped_empty_summary';
                    detailedAnalyses.push(pageAnalysis);
                    continue;
                }

                const pageDuration = ((performance.now() - pageStartTime) / 1000).toFixed(2);
                pageAnalysis.steps.push({ 
                    step: 'llm_analysis_success', 
                    timestamp: logger.getTimestampBelgian(),
                    summary_length: (typeof decision.raw === 'string' ? decision.raw.length : 0),
                    duration_seconds: parseFloat(pageDuration)
                });
                pageAnalysis.llm_decision = decision;
                pageAnalysis.status = 'success';
                pageAnalysis.total_duration_seconds = parseFloat(pageDuration);

                logger.verbose(`      ✅ Analyse terminée en ${pageDuration}s`);

                if (decision.keep) {
                analyses.push({
                    url: result.link,
                    title: result.title,
                        justification: decision.justification || null,
                        deadline: decision.deadline || null
                    });
                }
                
                detailedAnalyses.push(pageAnalysis);
                
                if (decision.keep) {
                    if (!this.relevantUrlSet.has(result.link)) {
                        this.relevantUrlSet.add(result.link);
                        
                        // Enrichir la DB avec les métadonnées minimales
                        const finalDeadline = decision.deadline || extractedDeadline || null;
                        this.enrichRelevantUrl(result.link, result.title, decision.justification || null, finalDeadline);
                        
                        this.logExecution('RELEVANT_URL_SAVED', 'URL marquée pertinente et sauvegardée', {
                            url: result.link,
                            title: result.title || null
                        });
                        logger.verboseWithEmoji('📌', 'URL pertinente sauvegardée dans la DB locale');
                    }
                } else {
                    // Persister l'exclusion pour éviter un retraitement futur
                    this.persistSystemExcluded(result.link, result.title, decision.reason || null);
                }
                
            } catch (error) {
                logger.warn(`      Erreur sur ${result.link}: ${error.message}`);
                pageAnalysis.steps.push({ 
                    step: 'error', 
                    timestamp: logger.getTimestampBelgian(),
                    error: error.message
                });
                pageAnalysis.status = 'error';
                pageAnalysis.error = error.message;
                detailedAnalyses.push(pageAnalysis);
            }
        }

        // Résumé minimal de la requête (pas de synthèse LLM)
        const queryDuration = ((performance.now() - queryStartTime) / 1000).toFixed(2);
        const queryEndDate = logger.getTimestampBelgian();
        
        this.logExecution('QUERY_END', `Fin traitement requête: ${query}`, { 
            query,
            duration_seconds: parseFloat(queryDuration),
            analyses_count: analyses.length
        });

        const queryResult = {
            query,
            start_time: queryStartDate,
            end_time: queryEndDate,
            duration_seconds: parseFloat(queryDuration),
            search_results_count: searchResults.length,
            successful_analyses_count: analyses.length,
            urls: {
                all_retrieved: searchResults.map(r => ({
                    url: r.link,
                    title: r.title,
                    snippet: r.snippet
                })),
                filtered_by_system: searchResults.filter(r => this.systemExcludedUrlSet.has(r.link)).map(r => ({
                    url: r.link,
                    title: r.title,
                    reason: 'system_excluded'
                })),
                filtered_by_user: searchResults.filter(r => this.userDeletedUrlSet.has(r.link)).map(r => ({
                    url: r.link,
                    title: r.title,
                    reason: 'user_deleted'
                })),
                already_relevant: searchResults.filter(r => this.relevantUrlSet.has(r.link)).map(r => ({
                    url: r.link,
                    title: r.title,
                    reason: 'already_relevant'
                })),
                new_urls: newUrls.map(r => ({
                    url: r.link,
                    title: r.title,
                    snippet: r.snippet
                })),
                classified_by_gemma: urlsToAnalyze.map(r => ({
                    url: r.link,
                    title: r.title,
                    snippet: r.snippet,
                    model: this.classifierModel
                })),
                rejected_by_gemma: newUrls.filter(r => !classifiedUrls.includes(r.link)).map(r => ({
                    url: r.link,
                    title: r.title,
                    reason: 'not_job_offer'
                })),
                analyzed_by_qwen: detailedAnalyses.map(analysis => ({
                    url: analysis.url,
                    title: analysis.title,
                    status: analysis.status,
                    decision: analysis.decision,
                    justification: analysis.justification,
                    reason: analysis.reason
                }))
            },
            analyses: analyses,
            detailed_analyses: detailedAnalyses,
            final_summary: null,
            status: 'success'
        };
        
        this.detailedResults.push(queryResult);
        return queryResult;
    }

    /**
     * 🔎 Recherche Google CSE avec paramètres belges + fraîcheur
     */
    async fetchGoogleResults(query) {
        const results = [];
        const seenLinks = new Set();
        let startIndex = 1;

        while (results.length < this.maxResultsPerQuery) {
            const maxPerCall = Math.min(10, this.maxResultsPerQuery - results.length);
            const params = this.buildGoogleParams(query, startIndex, maxPerCall);

            let data;
            try {
                data = await this.callGoogleCse(params);
            } catch (error) {
                logger.error(`   Erreur Google CSE: ${error.message}`);
                break;
            }

            const items = data.items || [];
            if (items.length === 0) {
                break;
            }

            for (const item of items) {
                if (!item.link || seenLinks.has(item.link)) {
                    continue;
                }

                seenLinks.add(item.link);
                results.push({
                    title: item.title || null,
                    link: item.link,
                    snippet: item.snippet || item.htmlSnippet || '',
                    displayLink: item.displayLink || null,
                    publishedAt: this.extractPublishedDate(item),
                    rawItem: item
                });
            }

            if (!data.queries || !data.queries.nextPage) {
                break;
            }

            startIndex += items.length;

            if (results.length < this.maxResultsPerQuery && this.googleDelayMs > 0) {
                await this.delay(this.googleDelayMs);
            }
        }

        return results.slice(0, this.maxResultsPerQuery);
    }

    buildGoogleParams(query, start, num) {
        const now = moment();
        const startDate = moment().subtract(this.recencyDays, 'days');
        const sort = `date:r:${startDate.format('YYYYMMDD')}:${now.format('YYYYMMDD')}`;

        return {
            key: this.currentGoogleKey.apiKey,
            cx: this.currentGoogleKey.cseId,
            q: `${query} -site:indeed.com -site:jooble.org -site:stepstone.be -site:ifapme.be -formation -cours -stage`, // Exclure Indeed, Jooble, StepStone, IFAPME, formations
            num,
            start,
            gl: this.region,
            googlehost: `google.${this.region}`,
            cr: `country${this.countryCode}`,
            lr: `lang_${this.language}`,
            safe: 'off',
            dateRestrict: `d${this.recencyDays}`,
            sort
        };
    }

    async callGoogleCse(params) {
        let attempts = 0;
        const maxAttempts = this.googleKeys.length;

        while (attempts < maxAttempts) {
            const keyInfo = this.currentGoogleKey;
            try {
                const response = await axios.get('https://www.googleapis.com/customsearch/v1', {
                    params,
                    timeout: 15000
                });
                return response.data;
            } catch (error) {
                const status = error.response?.status;
                if (status === 429 || status === 403) {
                    logger.warn(`   Clé ${keyInfo.name} limitée (${status}). Rotation...`);
                    this.rotateGoogleKey();
                    params.key = this.currentGoogleKey.apiKey;
                    params.cx = this.currentGoogleKey.cseId;
                    attempts += 1;
                    await this.delay(1500);
                } else {
                    throw error;
                }
            }
        }

        throw new Error('Toutes les clés Google CSE sont en limitation ou ont échoué');
    }

    extractPublishedDate(item) {
        try {
            const metatags = item.pagemap?.metatags || [];
            const dateFields = ['article:published_time', 'date', 'dc.date', 'pubdate'];
            for (const tag of metatags) {
                for (const field of dateFields) {
                    if (tag[field]) {
                        return tag[field];
                    }
                }
            }
        } catch (error) {
            // Ignorer les erreurs silencieusement
        }
        return null;
    }

    /**
     * 📄 Extraction du contenu principal via Trafilatura
     */
    async extractMainContent(url) {
        // BYPASS Indeed et Jooble qui bloquent tout
        if (url.includes('indeed.com') || url.includes('jooble.org')) {
            logger.verbose(`      🚫 Bypass Indeed/Jooble (403): ${url}`);
            return null;
        }
        
        logger.verbose(`      📥 Extraction via Trafilatura: ${url}`);
        try {
            const response = await axios.post(`${this.extractorServiceUrl}/extract`, {
                url,
                file_type: 'html',
                language: this.language
            }, {
                timeout: 60000
            });

            const content = response.data?.content;
            if (!content || typeof content !== 'string') {
                logger.verbose(`      ⚠️ Contenu vide ou invalide: ${url}`);
                return null;
            }

            logger.verbose(`      ✅ Contenu extrait (${content.length} chars): ${url}`);
            return this.cleanExtractedContent(content);
        } catch (error) {
            throw new Error(error.response?.data?.error || error.message);
        }
    }

    cleanExtractedContent(content) {
        const withoutUrls = content
            .replace(/https?:\/\/[^\s)]+/gi, '')
            .replace(/www\.[^\s)]+/gi, '')
            .replace(/(?:mailto:|tel:)[^\s)]+/gi, '');

        return withoutUrls
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .replace(/ +/g, ' ')
            .trim();
    }

    // Tentative d'extraction d'une deadline à partir du contenu extrait
    extractDeadlineFromContent(content) {
        try {
            if (!content || typeof content !== 'string') return null;
            const monthMap = {
                'janvier': '01', 'février': '02', 'fevrier': '02', 'mars': '03', 'avril': '04', 'mai': '05',
                'juin': '06', 'juillet': '07', 'août': '08', 'aout': '08', 'septembre': '09',
                'octobre': '10', 'novembre': '11', 'décembre': '12', 'decembre': '12'
            };
            const text = content.replace(/\s+/g, ' ');

            // Chercher d'abord autour de mots-clés
            const kw = '(?:date limite|deadline|postuler avant|cl[ôo]ture|candidatures? jusqu(?:’|\')?au|jusqu(?:’|\')?au)';
            const dateIso = /(\d{4})-(\d{2})-(\d{2})/i;
            const dateSlash = /(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/i;
            const dateWords = new RegExp('(\\d{1,2})\\s+(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|d[ée]cembre)\\s+(\\d{4})', 'i');

            const windowRegex = new RegExp(kw + '[^\n]{0,120}?(?:(' + dateIso.source + ')|(' + dateSlash.source + ')|(' + dateWords.source + '))', 'i');
            const m = text.match(windowRegex);
            if (m) {
                const iso = m[2] ? { y: m[3], mo: m[4], d: m[5] } : null;
                const sl = m[6] ? { d: m[7], mo: m[8], y: m[9] } : null;
                const wd = m[10] ? { d: m[11], mo: m[12], y: m[13] } : null;
                if (iso) return `${iso.y}-${iso.mo}-${iso.d}`;
                if (sl) {
                    const d = String(sl.d).padStart(2, '0');
                    const mo = String(sl.mo).padStart(2, '0');
                    return `${sl.y}-${mo}-${d}`;
                }
                if (wd) {
                    const mo = monthMap[wd.mo.toLowerCase()];
                    if (mo) {
                        const d = String(wd.d).padStart(2, '0');
                        return `${wd.y}-${mo}-${d}`;
                    }
                }
            }

            // Sinon, tenter une date ISO simple dans le texte
            const m2 = text.match(dateIso);
            if (m2) return `${m2[1]}-${m2[2]}-${m2[3]}`;
        } catch (_) {}
        return null;
    }

    /**
     * 🔍 Classification rapide des URLs SERP avec Gemma (Phase 1)
     * Analyse un lot d'URLs pour déterminer lesquelles sont des offres d'emploi
     */
    async classifySerpResults(query, searchResults) {
        logger.verbose(`   🤖 Classification SERP avec ${this.classifierModel}...`);
        
        const systemMessage = this.promptConfig.serp_classification?.system || 
            'Tu es un classificateur qui détermine si une URL est une offre d\'emploi.';
        
        // Construire le tableau de candidats au format demandé
        const candidates = searchResults.map(r => ({
            url: r.link,
            title: r.title || '',
            snippet: r.snippet || ''
        }));
        
        const candidatesText = JSON.stringify(candidates, null, 2);
        
        const userMessage = this.renderTemplate(
            this.promptConfig.serp_classification?.user_template || '',
            {
                query,
                profile: this.profile || '',
                exclusions: this.exclusions || '',
                candidates: candidatesText
            }
        );
        
        this.logExecution('LLM_CLASSIFICATION_START', 'Début classification SERP', {
            query,
            model: this.classifierModel,
            candidates_count: candidates.length
        });
        
        try {
            const response = await this.openRouterClient.chat.completions.create({
                model: this.classifierModel,
                messages: [
                    { role: 'system', content: systemMessage },
                    { role: 'user', content: userMessage }
                ],
                temperature: this.classifierTemperature,
                max_tokens: this.classifierMaxTokens
            });
            
            const raw = response.choices?.[0]?.message?.content?.trim();
            logger.verbose(`   🤖 Réponse classificateur: "${raw}"`);
            
            if (!raw) {
                logger.warn(`   ⚠️ Réponse classificateur vide`);
                return [];
            }
            
            // Parser le tableau JSON
            let validatedUrls = [];
            try {
                // Essayer d'extraire un tableau JSON de la réponse
                const jsonMatch = raw.match(/\[[\s\S]*\]/);
                if (jsonMatch) {
                    validatedUrls = JSON.parse(jsonMatch[0]);
                    if (!Array.isArray(validatedUrls)) {
                        validatedUrls = [];
                    }
                } else {
                    logger.warn(`   ⚠️ Pas de tableau JSON trouvé dans la réponse`);
                }
            } catch (parseError) {
                logger.warn(`   ⚠️ Erreur parsing JSON: ${parseError.message}`);
                validatedUrls = [];
            }
            
            logger.main(`   ✅ Classification: ${validatedUrls.length}/${candidates.length} URLs retenues`);
            
            this.logExecution('LLM_CLASSIFICATION_END', 'Fin classification SERP', {
                query,
                validated_count: validatedUrls.length,
                total_count: candidates.length
            });
            
            return validatedUrls;
            
        } catch (error) {
            logger.error(`   ❌ Erreur classification: ${error.message}`);
            this.logExecution('LLM_CLASSIFICATION_ERROR', 'Erreur classification SERP', {
                query,
                error: error.message
            });
            // En cas d'erreur, retourner toutes les URLs pour ne pas bloquer
            return searchResults.map(r => r.link);
        }
    }

    /**
     * ✂️ Tronque le contenu pour respecter la limite de tokens
     * Estimation simple : ~4 caractères = 1 token
     */
    truncateContent(content, maxTokens) {
        if (!content) return '';
        const maxChars = maxTokens * 4; // Estimation conservative
        if (content.length <= maxChars) return content;
        
        const truncated = content.substring(0, maxChars);
        logger.verbose(`      ✂️ Contenu tronqué: ${content.length} → ${truncated.length} chars (~${maxTokens} tokens)`);
        return truncated + '\n\n[... contenu tronqué pour respecter la limite de tokens ...]';
    }

    /**
     * 🤖 Analyse LLM approfondie d'une page avec Qwen (Phase 2)
     */
    async analyzePageWithLLM(query, result, content) {
        const systemMessage = this.promptConfig.page_analysis.system ||
            'Tu évalues si une page est pertinente. Réponds UNE LIGNE.';

        // Tronquer le contenu si nécessaire
        const truncatedContent = this.truncateContent(content, this.maxContentTokens);

        const templateData = {
            query,
            url: result.link,
            title: result.title || '',
            snippet: result.snippet || '',
            content: truncatedContent,
            profile: this.profile,
            exclusions: this.exclusions
        };

        const userTemplate = this.promptConfig.page_analysis.user_template || '{{content}}';
        const userMessage = this.renderTemplate(userTemplate, templateData);

        const fullSystemMessage = `${systemMessage}\nRéponds en français, UNE LIGNE.`;
        const fullUserMessage = userMessage;

        const response = await this.openRouterClient.chat.completions.create({
            model: this.llmModel,
            messages: [
                { role: 'system', content: fullSystemMessage },
                { role: 'user', content: fullUserMessage }
            ],
            temperature: this.temperature,
            max_tokens: this.maxTokens
        });

        const raw = response.choices?.[0]?.message?.content?.trim();
        logger.verbose(`      🤖 Réponse LLM: "${raw}"`);
        if (!raw) {
            logger.warn(`      ⚠️ Réponse LLM vide`);
            return null;
        }

        // 1) JSON-friendly path: {"keep":true/false, "deadline":"YYYY-MM-DD", "reason"|"justification":"..."}
        if (raw.startsWith('{')) {
            try {
                const obj = JSON.parse(raw);
                if (typeof obj.keep === 'boolean') {
                    return {
                        keep: !!obj.keep,
                        justification: obj.keep ? (obj.justification || obj.reason || null) : undefined,
                        reason: !obj.keep ? (obj.reason || obj.justification || 'non_pertinent') : undefined,
                        deadline: obj.deadline || null,
                        raw
                    };
                }
            } catch (_) { /* fallthrough */ }
        }

        // 2) Robust text parsing: accept common French/English variants
        const normalize = (s) => s
            .normalize('NFD').replace(/\p{Diacritic}/gu, '') // remove accents
            .replace(/[\t\r]/g, ' ')
            .trim();
        const norm = normalize(raw).toUpperCase();

        const POS = /(\bKEEP\b|\bPERTINENT\b|\bRELEVANT\b|\bOK\b|\bCONSERVER\b|\bGARDER\b|\bRETENIR\b)/i;
        const NEG = /(\bEXCLU\w*\b|\bEXCLURE\b|\bNON\s+PERTINENT\b|\bIRRELEVANT\b|\bHORS\s+PERIMETRE\b)/i;
        const DEADLINE_RE = /DEADLINE\s*[:\-]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}(?:T[^\s]+Z)?)/i;

        // Extract deadline anywhere
        const deadlineMatch = raw.match(DEADLINE_RE);
        const deadline = deadlineMatch ? deadlineMatch[1] : null;

        if (POS.test(norm)) {
            // Extract justification after first ':' or '-' following the positive token
            let justification = raw;
            const sepIdx = raw.indexOf(':') >= 0 ? raw.indexOf(':') : raw.indexOf('-');
            if (sepIdx >= 0) justification = raw.slice(sepIdx + 1).split('|')[0];
            return { keep: true, justification: justification?.trim() || null, deadline, raw };
        }
        if (NEG.test(norm)) {
            // Extract reason similarly
            let reason = raw;
            const sepIdx = raw.indexOf(':') >= 0 ? raw.indexOf(':') : raw.indexOf('-');
            if (sepIdx >= 0) reason = raw.slice(sepIdx + 1);
            return { keep: false, reason: reason?.trim() || 'non_pertinent', raw };
        }

        // Fallback: if line contains clear denial words like "EXCLU" or "NON" separately
        if (/\bNON\b/i.test(norm)) {
            return { keep: false, reason: 'non', raw };
        }
        // Last resort: treat as KEEP if it looks affirmative with a URL present
        if (/\bOUI\b|\bYES\b/i.test(norm)) {
            return { keep: true, justification: raw, deadline, raw };
        }

        return { keep: false, reason: 'format_inattendu', raw };
    }

    /**
     * 🧾 Synthèse finale d'une requête
     */
    async generateFinalSummary(query, analyses) {
        const systemMessage = this.promptConfig.final_ranking.system ||
            'Tu synthétises plusieurs résumés pour produire une shortlist exploitable.';

        const analysesText = analyses.map((entry, index) => (
            `Résultat ${index + 1} : ${entry.title || entry.url}\nURL: ${entry.url}\nRésumé : ${entry.summary}`
        )).join('\n\n');

        const userTemplate = this.promptConfig.final_ranking.user_template || '{{analyses}}';
        const allowedUrls = analyses.map(a => a.url).filter(Boolean).join('\n');
        const userMessage = this.renderTemplate(userTemplate, {
            query,
            analyses: analysesText,
            profile: this.profile,
            allowed_urls: allowedUrls
        });

        const fullSystemMessage = `${systemMessage}\n\nRéponds en français, de manière structurée.`;
        const fullUserMessage = userMessage;

        const response = await this.openRouterClient.chat.completions.create({
            model: this.llmModel,
            messages: [
                { role: 'system', content: fullSystemMessage },
                { role: 'user', content: fullUserMessage }
            ],
            temperature: Math.min(this.temperature, 0.4),
            max_tokens: 1200
        });

        let summary = response.choices?.[0]?.message?.content?.trim() || null;

        // Sanitize: strip any links not in allowed set
        if (summary) {
            try {
                const allowedSet = new Set(analyses.map(a => a.url));
                summary = this.sanitizeSummaryLinks(summary, allowedSet);
            } catch (_) {}
        }
        return summary;
    }

    /**
     * 🌐 Synthèse globale croisant tous les résultats
     */
    async generateGlobalSummary() { return null; }

    /**
     * 🧰 Utilitaires
     */
    renderTemplate(template, data) {
        return template.replace(/{{\s*([^}]+)\s*}}/g, (match, key) => {
            const value = data[key.trim()];
            return value !== undefined && value !== null ? String(value) : '';
        });
    }

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // Remplace les liens Markdown dont l'URL n'est pas autorisée par un texte non cliquable
    sanitizeSummaryLinks(text, allowedSet) {
        if (!text) return text;
        const linkRegex = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;
        return text.replace(linkRegex, (match, label, href) => {
            if (allowedSet.has(href)) return match; // ok
            // Not allowed → rendre non cliquable et annoter
            return `${label} (URL non listée)`;
        });
    }

    /**
     * 📋 Collecte toutes les URLs traitées par toutes les requêtes
     */
    getAllProcessedUrls() {
        const allUrls = [];
        
        this.detailedResults.forEach(result => {
            if (result.urls) {
                // URLs récupérées
                if (result.urls.all_retrieved) {
                    result.urls.all_retrieved.forEach(urlInfo => {
                        allUrls.push({
                            url: urlInfo.url,
                            title: urlInfo.title,
                            query: result.query,
                            status: this.getUrlStatus(urlInfo.url, result.urls)
                        });
                    });
                }
                
                // URLs filtrées par le système
                if (result.urls.filtered_by_system) {
                    result.urls.filtered_by_system.forEach(urlInfo => {
                        allUrls.push({
                            url: urlInfo.url,
                            title: urlInfo.title,
                            query: result.query,
                            status: 'system_excluded'
                        });
                    });
                }
                
                // URLs filtrées par l'utilisateur
                if (result.urls.filtered_by_user) {
                    result.urls.filtered_by_user.forEach(urlInfo => {
                        allUrls.push({
                            url: urlInfo.url,
                            title: urlInfo.title,
                            query: result.query,
                            status: 'user_deleted'
                        });
                    });
                }
                
                // URLs déjà pertinentes
                if (result.urls.already_relevant) {
                    result.urls.already_relevant.forEach(urlInfo => {
                        allUrls.push({
                            url: urlInfo.url,
                            title: urlInfo.title,
                            query: result.query,
                            status: 'already_relevant'
                        });
                    });
                }
            }
        });
        
        return allUrls;
    }
    
    /**
     * 🔍 Détermine le statut d'une URL dans les résultats
     */
    getUrlStatus(url, urlsData) {
        if (urlsData.filtered_by_system && urlsData.filtered_by_system.some(u => u.url === url)) {
            return 'system_excluded';
        }
        if (urlsData.filtered_by_user && urlsData.filtered_by_user.some(u => u.url === url)) {
            return 'user_deleted';
        }
        if (urlsData.already_relevant && urlsData.already_relevant.some(u => u.url === url)) {
            return 'already_relevant';
        }
        if (urlsData.analyzed && urlsData.analyzed.some(u => u.url === url)) {
            const analyzed = urlsData.analyzed.find(u => u.url === url);
            return analyzed.status || 'analyzed';
        }
        return 'retrieved';
    }

    /**
     * 💾 Sauvegarde des résultats en JSON et génération du rapport
     */
    async saveResults() {
        const timestamp = moment().format('YYYY-MM-DD-HHmmss');
        const outputDir = path.join(__dirname, 'results');
        
        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }

        // Fichier JSON minimal
        const jsonOutput = {
            metadata: {
                execution_date: logger.getTimestampBelgian(),
                execution_date_iso: new Date().toISOString(),
                total_queries: this.queries.length,
                successful_queries: this.detailedResults.filter(r => r.status === 'success').length,
                profile: this.profile ? JSON.parse(this.profile) : null,
                exclusions: this.exclusions ? this.exclusions.split('\n') : [],
                configuration: {
                    language: this.language,
                    region: this.region,
                    country_code: this.countryCode,
                    recency_days: this.recencyDays,
                    max_results_per_query: this.maxResultsPerQuery,
                    llm_model: this.llmModel,
                    temperature: this.temperature,
                    max_tokens: this.maxTokens
                }
            },
            global_summary: null,
            execution_log: this.executionLog,
            results: this.detailedResults.map(r => ({
                query: r.query,
                start_time: r.start_time,
                end_time: r.end_time,
                duration_seconds: r.duration_seconds,
                search_results_count: r.search_results_count,
                successful_analyses_count: r.successful_analyses_count,
                urls: r.urls, // URLs détaillées avec filtrage
                analyses: r.analyses,
                detailed_analyses: r.detailed_analyses
            })),
            all_processed_urls: this.getAllProcessedUrls()
        };

        const jsonPath = path.join(outputDir, `job-search-results-${timestamp}.json`);
        fs.writeFileSync(jsonPath, JSON.stringify(jsonOutput, null, 2), 'utf-8');
        logger.success(`📄 Résultats JSON sauvegardés: ${jsonPath}`);

        // Rapports texte/Markdown désactivés en mode minimal
    }

    /**
     * 📄 Génération du rapport texte
     */
    generateTextReport(data) {
        let report = '';
        report += '═'.repeat(80) + '\n';
        report += '  JOB SEARCH CRAWLER - RAPPORT D\'EXÉCUTION\n';
        report += '═'.repeat(80) + '\n\n';
        
        report += `📅 Date d'exécution: ${data.metadata.execution_date}\n`;
        report += `🔍 Nombre de requêtes: ${data.metadata.total_queries}\n`;
        report += `✅ Requêtes réussies: ${data.metadata.successful_queries}\n`;
        report += `🤖 Modèle LLM: ${data.metadata.configuration.llm_model}\n`;
        report += `🌍 Région: ${data.metadata.configuration.country_code} (${data.metadata.configuration.language})\n\n`;

        // Synthèse globale
        if (data.global_summary) {
            report += '═'.repeat(80) + '\n';
            report += '  SYNTHÈSE GLOBALE - VUE D\'ENSEMBLE\n';
            report += '═'.repeat(80) + '\n\n';
            report += data.global_summary + '\n\n';
        }

        report += '═'.repeat(80) + '\n';
        report += '  RÉSULTATS DÉTAILLÉS PAR REQUÊTE\n';
        report += '═'.repeat(80) + '\n\n';

        for (const result of data.results) {
            report += `\n🔍 REQUÊTE: "${result.query}"\n`;
            report += `   ⏱️  Durée: ${result.duration_seconds}s\n`;
            report += `   📊 Résultats Google: ${result.search_results_count}\n`;
            report += `   ✅ Analyses réussies: ${result.successful_analyses_count || 0}\n`;
            report += `   📅 Période: ${result.start_time} → ${result.end_time}\n\n`;

            if (result.final_summary) {
                report += `   📝 SYNTHÈSE:\n`;
                report += `   ${result.final_summary.replace(/\n/g, '\n   ')}\n\n`;
            }

            if (result.analyses && result.analyses.length > 0) {
                report += `   📋 OFFRES ANALYSÉES (${result.analyses.length}):\n\n`;
                result.analyses.forEach((analysis, idx) => {
                    report += `   ${idx + 1}. ${analysis.title || 'Sans titre'}\n`;
                    report += `      🔗 ${analysis.url}\n`;
                    report += `      💬 ${analysis.summary.substring(0, 200)}${analysis.summary.length > 200 ? '...' : ''}\n\n`;
                });
            }

            report += '─'.repeat(80) + '\n';
        }

        report += '\n' + '═'.repeat(80) + '\n';
        report += '  FIN DU RAPPORT\n';
        report += '═'.repeat(80) + '\n';

        return report;
    }

    /**
     * 📋 Génération du rapport Markdown
     */
    generateMarkdownReport(data) {
        let md = '';
        md += '# 🎯 Job Search Crawler - Rapport d\'Exécution\n\n';
        
        md += '## 📊 Informations Générales\n\n';
        md += `- **Date d'exécution**: ${data.metadata.execution_date}\n`;
        md += `- **Nombre de requêtes**: ${data.metadata.total_queries}\n`;
        md += `- **Requêtes réussies**: ${data.metadata.successful_queries}\n`;
        md += `- **Modèle LLM**: ${data.metadata.configuration.llm_model}\n`;
        md += `- **Région**: ${data.metadata.configuration.country_code} (${data.metadata.configuration.language})\n`;
        md += `- **Fraîcheur**: ${data.metadata.configuration.recency_days} jours\n\n`;

        // Synthèse globale
        if (data.global_summary) {
            md += '---\n\n';
            md += '## 🌐 SYNTHÈSE GLOBALE - Vue d\'Ensemble\n\n';
            md += data.global_summary + '\n\n';
        }

        md += '---\n\n';
        md += '## 🔍 Résultats Détaillés par Requête\n\n';

        for (const result of data.results) {
            md += `### 📌 "${result.query}"\n\n`;
            md += `- ⏱️ **Durée**: ${result.duration_seconds}s\n`;
            md += `- 📊 **Résultats Google**: ${result.search_results_count}\n`;
            md += `- ✅ **Analyses réussies**: ${result.successful_analyses_count || 0}\n`;
            md += `- 📅 **Période**: ${result.start_time} → ${result.end_time}\n\n`;

            if (result.final_summary) {
                md += '#### 📝 Synthèse\n\n';
                md += `${result.final_summary}\n\n`;
            }

            if (result.analyses && result.analyses.length > 0) {
                md += `#### 📋 Offres Analysées (${result.analyses.length})\n\n`;
                result.analyses.forEach((analysis, idx) => {
                    md += `**${idx + 1}. ${analysis.title || 'Sans titre'}**\n\n`;
                    // Afficher l'URL comme texte du lien pour plus de clarté
                    md += `🔗 [${analysis.url}](${analysis.url})\n\n`;
                    md += `💬 *Analyse*: ${analysis.summary}\n\n`;
                    md += '---\n\n';
                });
            } else {
                md += '*Aucune offre exploitable pour cette requête.*\n\n';
            }

            md += '\n';
        }

        return md;
    }
}

if (require.main === module) {
    (async () => {
        try {
            const crawler = new JobSearchCrawler();
            await crawler.run();
            process.exit(0);
        } catch (error) {
            logger.error(error.message);
            process.exit(1);
        }
    })();
}

module.exports = JobSearchCrawler;

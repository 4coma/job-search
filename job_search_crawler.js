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

        this.googleKeys = this.detectGoogleCseKeys();
        if (this.googleKeys.length === 0) {
            throw new Error('Aucune clé Google CSE détectée (JOB_SEARCH_GOOGLE_CSE_API_KEY / GOOGLE_CSE_API_KEY)');
        }
        this.googleKeyIndex = 0;

        this.queries = this.loadQueries();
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
        this.llmModel = process.env.JOB_SEARCH_MODEL || 'qwen/qwen-2.5-72b-instruct';
        this.temperature = parseFloat(process.env.JOB_SEARCH_TEMPERATURE ?? '0.2');
        if (Number.isNaN(this.temperature)) {
            this.temperature = 0.2;
        }

        this.maxTokens = parseInt(process.env.JOB_SEARCH_MAX_TOKENS ?? '600', 10);
        if (Number.isNaN(this.maxTokens) || this.maxTokens <= 0) {
            this.maxTokens = 600;
        }

        this.openRouterClient = new OpenAI({
            apiKey: this.openrouterApiKey,
            baseURL: 'https://openrouter.ai/api/v1'
        });

        logger.verboseWithEmoji('🌍', `Paramètres régionaux: gl=${this.region}, cr=country${this.countryCode}, lr=lang_${this.language}`);
        logger.verboseWithEmoji('🕒', `Restriction de fraîcheur: ${this.recencyDays} jour(s)`);
        logger.verboseWithEmoji('🔑', `${this.googleKeys.length} clé(s) Google CSE détectée(s)`);
        logger.verboseWithEmoji('🤖', `Modèle LLM: ${this.llmModel}`);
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
        logger.main('🚀 Lancement du Job Search Crawler');

        for (const query of this.queries) {
            logger.main(`\n🔍 Requête: "${query}"`);
            try {
                const result = await this.processQuery(query);
                if (result) {
                    this.results.push(result);
                }
            } catch (error) {
                logger.error(`Erreur lors du traitement de "${query}": ${error.message}`);
            }
        }

        const duration = ((performance.now() - startTime) / 1000).toFixed(1);
        logger.success(`Flux terminé en ${duration}s`);

        return this.results;
    }

    /**
     * 🔄 Traitement séquentiel d'une requête
     */
    async processQuery(query) {
        const searchResults = await this.fetchGoogleResults(query);
        logger.main(`   🔗 ${searchResults.length} résultat(s) récupéré(s)`);

        if (searchResults.length === 0) {
            logger.warn(`   Aucun résultat SERP pour "${query}"`);
            return null;
        }

        const analyses = [];
        for (const [index, result] of searchResults.entries()) {
            logger.main(`   ▶️ Analyse du résultat ${index + 1}/${searchResults.length}: ${result.title || result.link}`);

            try {
                const content = await this.extractMainContent(result.link);
                if (!content) {
                    logger.warn('      Contenu vide après extraction, saut du résultat');
                    continue;
                }

                const summary = await this.analyzePageWithLLM(query, result, content);
                if (!summary) {
                    logger.warn('      Résumé LLM vide, saut du résultat');
                    continue;
                }

                analyses.push({
                    url: result.link,
                    title: result.title,
                    summary
                });
            } catch (error) {
                logger.warn(`      Erreur sur ${result.link}: ${error.message}`);
            }
        }

        if (analyses.length === 0) {
            logger.warn(`   Aucun résumé exploitable pour "${query}"`);
            return { query, analyses: [], finalSummary: null };
        }

        const finalSummary = await this.generateFinalSummary(query, analyses);

        logger.success(`   Synthèse finale pour "${query}":\n${finalSummary}`);

        return { query, analyses, finalSummary };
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
            q: query,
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
                return null;
            }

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

    /**
     * 🤖 Analyse LLM d'une page
     */
    async analyzePageWithLLM(query, result, content) {
        const systemMessage = this.promptConfig.page_analysis.system ||
            'Tu es un assistant qui résume des pages web pour identifier rapidement les informations clés.';

        const templateData = {
            query,
            url: result.link,
            title: result.title || '',
            snippet: result.snippet || '',
            content,
            profile: this.profile,
            exclusions: this.exclusions
        };

        const userTemplate = this.promptConfig.page_analysis.user_template || '{{content}}';
        const userMessage = this.renderTemplate(userTemplate, templateData);

        const fullSystemMessage = `${systemMessage}\n\nTu dois répondre en français, dans un seul paragraphe concis.`;
        const fullUserMessage = `${userMessage}\n\nContraintes de réponse : résume uniquement l'essentiel en un paragraphe unique et synthétique.`;

        const response = await this.openRouterClient.chat.completions.create({
            model: this.llmModel,
            messages: [
                { role: 'system', content: fullSystemMessage },
                { role: 'user', content: fullUserMessage }
            ],
            temperature: this.temperature,
            max_tokens: this.maxTokens
        });

        const summary = response.choices?.[0]?.message?.content?.trim();
        return summary || null;
    }

    /**
     * 🧾 Synthèse finale d'une requête
     */
    async generateFinalSummary(query, analyses) {
        const systemMessage = this.promptConfig.final_ranking.system ||
            'Tu synthétises plusieurs résumés pour produire une shortlist exploitable.';

        const analysesText = analyses.map((entry, index) => (
            `Résultat ${index + 1} : ${entry.title || entry.url}\nRésumé : ${entry.summary}`
        )).join('\n\n');

        const userTemplate = this.promptConfig.final_ranking.user_template || '{{analyses}}';
        const userMessage = this.renderTemplate(userTemplate, {
            query,
            analyses: analysesText,
            profile: this.profile
        });

        const fullSystemMessage = `${systemMessage}\n\nRéponds en français, en restant bref.`;
        const fullUserMessage = `${userMessage}\n\nContraintes de réponse : fournis une synthèse finale en un unique paragraphe, en allant à l'essentiel.`;

        const response = await this.openRouterClient.chat.completions.create({
            model: this.llmModel,
            messages: [
                { role: 'system', content: fullSystemMessage },
                { role: 'user', content: fullUserMessage }
            ],
            temperature: Math.min(this.temperature, 0.4),
            max_tokens: this.maxTokens
        });

        return response.choices?.[0]?.message?.content?.trim() || null;
    }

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

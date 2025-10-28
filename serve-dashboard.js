const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const logger = require('./utils/logger');
logger.setModule('DASHBOARD_SERVER');

const PORT = process.env.DASHBOARD_PORT || 3000;
const RELEVANT_URLS_DB = path.join(__dirname, 'relevant-urls.json');
const RESULTS_DIR = path.join(__dirname, 'results');

// État de l'exécution
let executionState = {
    isRunning: false,
    process: null,
    startTime: null,
    currentQuery: null,
    progress: 0,
    totalQueries: 0
};

const server = http.createServer((req, res) => {
    logger.verbose(`Requête reçue: ${req.method} ${req.url}`);

    // Set CORS headers for all responses
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    // API Status
    if (req.url === '/api/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 
            status: 'ok', 
            timestamp: new Date().toISOString(),
            execution: executionState
        }));
        return;
    }

    // URLs pertinentes
    if (req.url === '/relevant-urls.json' && req.method === 'GET') {
        fs.readFile(RELEVANT_URLS_DB, (err, data) => {
            if (err) {
                logger.error(`Erreur de lecture de ${RELEVANT_URLS_DB}: ${err.message}`);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Impossible de lire le fichier des URLs pertinentes.' }));
                return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(data);
        });
        return;
    }

    // Sauvegarde URLs pertinentes
    if (req.url === '/relevant-urls.json' && (req.method === 'POST' || req.method === 'PUT')) {
        let body = '';
        req.on('data', chunk => {
            body += chunk.toString();
        });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const relevantUrlDbPath = path.join(__dirname, 'relevant-urls.json');
    
                // Charger l'état existant pour préserver l'historique
                let existing = { urls: [], user_deleted: [], system_excluded: [] };
                if (fs.existsSync(relevantUrlDbPath)) {
                    try {
                        existing = JSON.parse(fs.readFileSync(relevantUrlDbPath, 'utf-8')) || existing;
                        if (!Array.isArray(existing.urls)) existing.urls = [];
                        if (!Array.isArray(existing.user_deleted)) existing.user_deleted = [];
                        if (!Array.isArray(existing.system_excluded)) existing.system_excluded = [];
                    } catch (_) { /* ignore parse errors */ }
                }
    
                const incomingUrls = Array.isArray(data.urls) ? data.urls : [];
    
                // Déterminer les URLs supprimées par l'utilisateur
                const beforeSet = new Set(existing.urls.map(u => (typeof u === 'string' ? u : u.url)).filter(Boolean));
                const afterSet = new Set(incomingUrls.map(u => (typeof u === 'string' ? u : u.url)).filter(Boolean));
    
                const removed = Array.from(beforeSet).filter(u => !afterSet.has(u));
                const existingByUrl = new Map(existing.urls.map(u => [typeof u === 'string' ? u : u.url, u]));
                const userDeletedSet = new Set(existing.user_deleted.map(e => e.url));
    
                for (const urlStr of removed) {
                    if (!userDeletedSet.has(urlStr)) {
                        const prev = existingByUrl.get(urlStr) || {};
                        existing.user_deleted.push({
                            url: urlStr,
                            title: prev.title || null,
                            deleted_at: new Date().toISOString()
                        });
                        userDeletedSet.add(urlStr);
                    }
                }
    
                const payload = {
                    updated_at: new Date().toISOString(),
                    urls: incomingUrls,
                    user_deleted: existing.user_deleted,
                    system_excluded: existing.system_excluded
                };
    
                fs.writeFileSync(relevantUrlDbPath, JSON.stringify(payload, null, 2), 'utf-8');
    
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, message: 'Données sauvegardées', removed: removed.length }));
    
                logger.success(`💾 Données mises à jour: ${incomingUrls.length} URLs (supprimées: ${removed.length})`);
            } catch (e) {
                logger.error(`Erreur lors de la sauvegarde: ${e.message}`);
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Requête JSON invalide.' }));
            }
        });
        return;
    }

    // Liste des résultats par date
    if (req.url === '/api/results') {
        try {
            const files = fs.readdirSync(RESULTS_DIR)
                .filter(file => file.startsWith('job-search-results-') && file.endsWith('.json'))
                .map(file => {
                    const filePath = path.join(RESULTS_DIR, file);
                    const stats = fs.statSync(filePath);
                    const content = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
                    return {
                        filename: file,
                        date: content.metadata.execution_date,
                        date_iso: content.metadata.execution_date_iso,
                        total_queries: content.metadata.total_queries,
                        successful_queries: content.metadata.successful_queries,
                        all_processed_urls: content.all_processed_urls || [],
                        size: stats.size,
                        modified: stats.mtime
                    };
                })
                .sort((a, b) => new Date(b.date_iso) - new Date(a.date_iso));

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(files));
        } catch (error) {
            logger.error(`Erreur lors de la lecture des résultats: ${error.message}`);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Erreur lors de la lecture des résultats' }));
        }
        return;
    }

    // Détails d'un résultat spécifique
    if (req.url.startsWith('/api/results/')) {
        const filename = req.url.replace('/api/results/', '');
        const filePath = path.join(RESULTS_DIR, filename);
        
        if (!fs.existsSync(filePath)) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Fichier non trouvé' }));
            return;
        }

        try {
            const content = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(content));
        } catch (error) {
            logger.error(`Erreur lors de la lecture du fichier ${filename}: ${error.message}`);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Erreur lors de la lecture du fichier' }));
        }
        return;
    }

    // Exécution du script
    if (req.url === '/api/execute' && req.method === 'POST') {
        if (executionState.isRunning) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Une exécution est déjà en cours' }));
            return;
        }

        let body = '';
        req.on('data', chunk => {
            body += chunk.toString();
        });
        req.on('end', () => {
            try {
                const { testMode = false } = JSON.parse(body || '{}');
                
                executionState.isRunning = true;
                executionState.startTime = new Date().toISOString();
                executionState.progress = 0;
                executionState.currentQuery = null;
                executionState.logs = []; // Stocker les logs

                const args = ['job_search_crawler.js'];
                if (testMode) {
                    args.push('--test-mode');
                }

                const child = spawn('node', args, {
                    cwd: __dirname,
                    stdio: ['pipe', 'pipe', 'pipe']
                });

                executionState.process = child;

                child.stdout.on('data', (data) => {
                    const logLine = data.toString().trim();
                    if (logLine) {
                        executionState.logs.push({
                            timestamp: new Date().toISOString(),
                            type: 'stdout',
                            message: logLine
                        });
                        
                        // Parser le progrès depuis les logs
                        if (logLine.includes('Requête:')) {
                            const match = logLine.match(/Requête: "(.+?)"/);
                            if (match) {
                                executionState.currentQuery = match[1];
                            }
                        }
                        
                        // Parser le nombre de requêtes
                        const queryMatch = logLine.match(/(\d+) requête\(s\) à traiter/);
                        if (queryMatch) {
                            executionState.totalQueries = parseInt(queryMatch[1]);
                        }
                        
                        // Parser le progrès
                        const progressMatch = logLine.match(/▶️ Analyse du résultat (\d+)\/(\d+)/);
                        if (progressMatch) {
                            const current = parseInt(progressMatch[1]);
                            const total = parseInt(progressMatch[2]);
                            executionState.progress = Math.round((current / total) * 100);
                        }
                    }
                });

                child.stderr.on('data', (data) => {
                    const logLine = data.toString().trim();
                    if (logLine) {
                        executionState.logs.push({
                            timestamp: new Date().toISOString(),
                            type: 'stderr',
                            message: logLine
                        });
                        logger.error(`Erreur script: ${logLine}`);
                    }
                });

                child.on('close', (code) => {
                    executionState.isRunning = false;
                    executionState.process = null;
                    executionState.progress = 100;
                    executionState.logs.push({
                        timestamp: new Date().toISOString(),
                        type: 'system',
                        message: `Script terminé avec le code ${code}`
                    });
                    logger.main(`Script terminé avec le code ${code}`);
                });

                child.on('error', (error) => {
                    executionState.isRunning = false;
                    executionState.process = null;
                    executionState.logs.push({
                        timestamp: new Date().toISOString(),
                        type: 'error',
                        message: `Erreur: ${error.message}`
                    });
                    logger.error(`Erreur lors de l'exécution: ${error.message}`);
                });

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ 
                    success: true, 
                    message: 'Exécution démarrée',
                    testMode 
                }));

            } catch (error) {
                executionState.isRunning = false;
                logger.error(`Erreur lors du démarrage: ${error.message}`);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Erreur lors du démarrage' }));
            }
        });
        return;
    }

    // Arrêt de l'exécution
    if (req.url === '/api/stop' && req.method === 'POST') {
        if (!executionState.isRunning) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Aucune exécution en cours' }));
            return;
        }

        try {
            if (executionState.process) {
                executionState.process.kill('SIGTERM');
                executionState.logs.push({
                    timestamp: new Date().toISOString(),
                    type: 'system',
                    message: 'Arrêt demandé par l\'utilisateur'
                });
            }
            
            executionState.isRunning = false;
            executionState.process = null;
            executionState.progress = 0;
            executionState.currentQuery = null;

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, message: 'Exécution arrêtée' }));
        } catch (error) {
            logger.error(`Erreur lors de l'arrêt: ${error.message}`);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Erreur lors de l\'arrêt' }));
        }
        return;
    }

    // Récupération des logs d'exécution
    if (req.url === '/api/logs' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            logs: executionState.logs || [],
            isRunning: executionState.isRunning,
            currentQuery: executionState.currentQuery,
            progress: executionState.progress,
            totalQueries: executionState.totalQueries
        }));
        return;
    }

    // Configuration - Lecture
    if (req.url.startsWith('/api/config/') && req.method === 'GET') {
        const configType = req.url.replace('/api/config/', '');
        const fileMap = {
            'profile': 'profile.json',
            'queries': 'queries.json',
            'exclusions': 'exclusions.json'
        };

        const filename = fileMap[configType];
        if (!filename) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Type de configuration non trouvé' }));
            return;
        }

        const filePath = path.join(__dirname, filename);
        if (!fs.existsSync(filePath)) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Fichier de configuration non trouvé' }));
            return;
        }

        try {
            const content = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(content));
        } catch (error) {
            logger.error(`Erreur lors de la lecture de ${filename}: ${error.message}`);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Erreur lors de la lecture du fichier' }));
        }
        return;
    }

    // Configuration - Sauvegarde
    if (req.url.startsWith('/api/config/') && req.method === 'POST') {
        const configType = req.url.replace('/api/config/', '');
        const fileMap = {
            'profile': 'profile.json',
            'queries': 'queries.json',
            'exclusions': 'exclusions.json'
        };

        const filename = fileMap[configType];
        if (!filename) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Type de configuration non trouvé' }));
            return;
        }

        let body = '';
        req.on('data', chunk => {
            body += chunk.toString();
        });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const filePath = path.join(__dirname, filename);
                
                // Créer un backup
                if (fs.existsSync(filePath)) {
                    const backupPath = `${filePath}.backup.${Date.now()}`;
                    fs.copyFileSync(filePath, backupPath);
                }

                fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
                
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, message: 'Configuration sauvegardée' }));
                
                logger.success(`Configuration ${configType} sauvegardée`);
            } catch (error) {
                logger.error(`Erreur lors de la sauvegarde de ${filename}: ${error.message}`);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Erreur lors de la sauvegarde' }));
            }
        });
        return;
    }

    // Fichiers statiques
    let filePath = '.' + req.url;
    if (filePath === './') {
        filePath = './dashboard.html';
    } else if (filePath === './dashboard') {
        filePath = './dashboard.html';
    }

    const extname = String(path.extname(filePath)).toLowerCase();
    const mimeTypes = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.png': 'image/png',
        '.jpg': 'image/jpg',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
    };

    const contentType = mimeTypes[extname] || 'application/octet-stream';

    fs.readFile(filePath, (error, content) => {
        if (error) {
            if (error.code == 'ENOENT') {
                res.writeHead(404, { 'Content-Type': 'text/html' });
                res.end('<h1>404 - Page non trouvée</h1>');
            } else {
                res.writeHead(500);
                res.end('Erreur serveur: ' + error.code);
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content, 'utf-8');
        }
    });
});

server.listen(PORT, () => {
    logger.success(`✅ 🚀 Dashboard démarré sur http://localhost:${PORT}`);
    logger.main(`📌 📊 Accès au dashboard: http://localhost:${PORT}/dashboard`);
    logger.main(`📌 📄 API status: http://localhost:${PORT}/api/status`);
    logger.main(`📌 📋 URLs pertinentes: http://localhost:${PORT}/relevant-urls.json`);
    logger.main(`📌 \n💡 Pour arrêter le serveur: Ctrl+C`);
}).on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        logger.error(`❌ Le port ${PORT} est déjà utilisé. Veuillez choisir un autre port ou arrêter le processus.`);
        process.exit(1);
    } else {
        logger.error(`Erreur de démarrage du serveur: ${err.message}`);
        process.exit(1);
    }
});

process.on('SIGINT', () => {
    logger.info(`📌 \n🛑 Arrêt du serveur dashboard...`);
    if (executionState.isRunning && executionState.process) {
        executionState.process.kill('SIGTERM');
    }
    server.close(() => {
        logger.success(`✅ Serveur arrêté`);
        process.exit(0);
    });
});
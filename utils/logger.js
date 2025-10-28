/**
 * 📝 Logger Module
 * Module de journalisation simple avec support des émojis et niveaux de verbosité
 */

const fs = require('fs');
const path = require('path');

class Logger {
    constructor() {
        this.module = 'MAIN';
        this.isVerbose = process.env.VERBOSE_LOG === 'true';
        this.enableAutoSave = process.env.ENABLE_LOG_AUTOSAVE === 'true';
        this.logs = [];
    }

    setModule(moduleName) {
        this.module = moduleName;
    }

    showVerboseStatus() {
        if (this.isVerbose) {
            this.main('🔊 Mode verbose activé');
        }
    }

    getTimestamp() {
        const now = new Date();
        return now.toISOString();
    }

    getTimestampBelgian() {
        const now = new Date();
        const day = String(now.getDate()).padStart(2, '0');
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const year = now.getFullYear();
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const seconds = String(now.getSeconds()).padStart(2, '0');
        return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
    }

    formatMessage(level, message, emoji = '') {
        const timestamp = this.getTimestamp();
        const prefix = emoji ? `${emoji} ` : '';
        const formatted = `[${timestamp}] [${this.module}] [${level}] ${prefix}${message}`;
        return formatted;
    }

    log(level, message, emoji = '', consoleMethod = 'log') {
        const formatted = this.formatMessage(level, message, emoji);
        console[consoleMethod](formatted);
        
        this.logs.push({
            timestamp: this.getTimestamp(),
            module: this.module,
            level,
            message,
            emoji
        });

        if (this.enableAutoSave && this.logs.length % 10 === 0) {
            this.saveLogs();
        }
    }

    main(message) {
        this.log('INFO', message, '📌', 'log');
    }

    success(message) {
        this.log('SUCCESS', message, '✅', 'log');
    }

    warn(message) {
        this.log('WARN', message, '⚠️', 'warn');
    }

    error(message) {
        this.log('ERROR', message, '❌', 'error');
    }

    verbose(message) {
        if (this.isVerbose) {
            this.log('VERBOSE', message, '🔍', 'log');
        }
    }

    verboseWithEmoji(emoji, message) {
        if (this.isVerbose) {
            this.log('VERBOSE', message, emoji, 'log');
        }
    }

    debug(message) {
        if (this.isVerbose) {
            this.log('DEBUG', message, '🐛', 'log');
        }
    }

    saveLogs(outputPath = null) {
        if (!outputPath) {
            const logsDir = path.join(__dirname, '..', 'logs');
            if (!fs.existsSync(logsDir)) {
                fs.mkdirSync(logsDir, { recursive: true });
            }
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            outputPath = path.join(logsDir, `log-${timestamp}.json`);
        }

        try {
            fs.writeFileSync(outputPath, JSON.stringify(this.logs, null, 2), 'utf-8');
            console.log(`📝 Logs sauvegardés dans ${outputPath}`);
        } catch (error) {
            console.error(`❌ Erreur lors de la sauvegarde des logs: ${error.message}`);
        }
    }

    clearLogs() {
        this.logs = [];
    }
}

// Instance singleton
const logger = new Logger();

module.exports = logger;


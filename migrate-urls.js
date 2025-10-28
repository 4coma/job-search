#!/usr/bin/env node

/**
 * Script de migration pour convertir les URLs existantes au nouveau format enrichi
 */

const fs = require('fs');
const path = require('path');

// Import du logger
const logger = require('./utils/logger');
logger.setModule('MIGRATION');

function migrateRelevantUrls() {
    const relevantUrlDbPath = path.join(__dirname, 'relevant-urls.json');
    
    try {
        if (!fs.existsSync(relevantUrlDbPath)) {
            logger.warn('Fichier relevant-urls.json non trouvé');
            return;
        }

        const raw = fs.readFileSync(relevantUrlDbPath, 'utf-8');
        const data = JSON.parse(raw);
        
        if (!Array.isArray(data.urls)) {
            logger.warn('Format de données invalide');
            return;
        }

        let hasChanges = false;
        const migratedUrls = data.urls.map(item => {
            // Si c'est déjà au nouveau format, on garde
            if (typeof item === 'object' && item.url) {
                return item;
            }
            
            // Si c'est une string (ancien format), on convertit
            if (typeof item === 'string') {
                hasChanges = true;
                return {
                    url: item,
                    added_at: null, // On ne peut pas deviner la date d'ajout
                    deadline: null,
                    title: null
                };
            }
            
            return item;
        });

        if (hasChanges) {
            const payload = {
                updated_at: new Date().toISOString(),
                urls: migratedUrls
            };
            
            // Sauvegarde de backup
            const backupPath = relevantUrlDbPath + '.backup.' + Date.now();
            fs.writeFileSync(backupPath, raw, 'utf-8');
            logger.success(`Backup créé: ${backupPath}`);
            
            // Sauvegarde du nouveau format
            fs.writeFileSync(relevantUrlDbPath, JSON.stringify(payload, null, 2), 'utf-8');
            logger.success(`Migration terminée: ${migratedUrls.length} URLs traitées`);
            
            // Afficher le résumé
            const convertedCount = migratedUrls.filter(item => 
                typeof item === 'object' && item.url && !item.added_at
            ).length;
            
            logger.main(`📊 Résumé de la migration:`);
            logger.main(`   - URLs converties: ${convertedCount}`);
            logger.main(`   - URLs déjà au nouveau format: ${migratedUrls.length - convertedCount}`);
            logger.main(`   - Total: ${migratedUrls.length}`);
            
        } else {
            logger.main('✅ Toutes les URLs sont déjà au nouveau format');
        }

    } catch (error) {
        logger.error(`Erreur lors de la migration: ${error.message}`);
    }
}

if (require.main === module) {
    logger.main('🔄 Début de la migration des URLs...');
    migrateRelevantUrls();
    logger.main('✅ Migration terminée');
}

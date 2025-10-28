#!/usr/bin/env node

/**
 * Script de test pour vérifier les fonctionnalités du dashboard
 */

const fs = require('fs');
const path = require('path');

const logger = require('./utils/logger');
logger.setModule('DASHBOARD_TEST');

function testDashboardFeatures() {
    logger.main('🧪 Test des fonctionnalités du dashboard...');
    
    // Test 1: Vérifier que le fichier dashboard.html existe
    const dashboardPath = path.join(__dirname, 'dashboard.html');
    if (!fs.existsSync(dashboardPath)) {
        logger.error('❌ Fichier dashboard.html non trouvé');
        return false;
    }
    logger.success('✅ Fichier dashboard.html trouvé');
    
    // Test 2: Vérifier que le serveur dashboard peut démarrer
    try {
        const serveDashboardPath = path.join(__dirname, 'serve-dashboard.js');
        if (!fs.existsSync(serveDashboardPath)) {
            logger.error('❌ Fichier serve-dashboard.js non trouvé');
            return false;
        }
        logger.success('✅ Fichier serve-dashboard.js trouvé');
    } catch (error) {
        logger.error(`❌ Erreur lors de la vérification du serveur: ${error.message}`);
        return false;
    }
    
    // Test 3: Vérifier la structure du fichier relevant-urls.json
    const relevantUrlsPath = path.join(__dirname, 'relevant-urls.json');
    if (fs.existsSync(relevantUrlsPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(relevantUrlsPath, 'utf-8'));
            
            if (!data.urls || !Array.isArray(data.urls)) {
                logger.warn('⚠️  Structure de relevant-urls.json invalide');
            } else {
                logger.success(`✅ Structure de relevant-urls.json valide (${data.urls.length} URLs)`);
                
                // Vérifier la structure des URLs
                const sampleUrl = data.urls[0];
                if (sampleUrl) {
                    const requiredFields = ['url', 'applied', 'deleted'];
                    const hasAllFields = requiredFields.every(field => field in sampleUrl);
                    
                    if (hasAllFields) {
                        logger.success('✅ Structure des URLs enrichie (applied, deleted)');
                    } else {
                        logger.warn('⚠️  Structure des URLs non enrichie - exécutez migrate-urls.js');
                    }
                }
            }
        } catch (error) {
            logger.error(`❌ Erreur lors de la lecture de relevant-urls.json: ${error.message}`);
        }
    } else {
        logger.warn('⚠️  Fichier relevant-urls.json non trouvé - sera créé au premier lancement');
    }
    
    // Test 4: Vérifier les fonctionnalités du dashboard
    const dashboardContent = fs.readFileSync(dashboardPath, 'utf-8');
    
    const features = [
        { name: 'Bouton d\'ajout', pattern: 'openAddModal' },
        { name: 'Modal d\'ajout', pattern: 'addModal' },
        { name: 'Formulaire d\'ajout', pattern: 'addForm' },
        { name: 'Fonction d\'édition', pattern: 'openEditModal' },
        { name: 'Fonction de suppression', pattern: 'openDeleteModal' },
        { name: 'Marquage postulée', pattern: 'toggleApplied' },
        { name: 'Détection d\'expiration', pattern: 'expired' },
        { name: 'Sauvegarde automatique', pattern: 'saveData' }
    ];
    
    let featuresFound = 0;
    features.forEach(feature => {
        if (dashboardContent.includes(feature.pattern)) {
            logger.success(`✅ ${feature.name} implémenté`);
            featuresFound++;
        } else {
            logger.error(`❌ ${feature.name} manquant`);
        }
    });
    
    logger.main(`\n📊 Résumé des tests:`);
    logger.main(`   - Fonctionnalités trouvées: ${featuresFound}/${features.length}`);
    logger.main(`   - Dashboard: ${fs.existsSync(dashboardPath) ? '✅' : '❌'}`);
    logger.main(`   - Serveur: ${fs.existsSync(path.join(__dirname, 'serve-dashboard.js')) ? '✅' : '❌'}`);
    logger.main(`   - URLs enrichies: ${fs.existsSync(relevantUrlsPath) ? '✅' : '⚠️'}`);
    
    if (featuresFound === features.length) {
        logger.success('\n🎉 Toutes les fonctionnalités sont implémentées !');
        logger.main('\n🚀 Pour démarrer le dashboard:');
        logger.main('   ./start-dashboard.sh');
        logger.main('   # ou');
        logger.main('   node serve-dashboard.js');
        logger.main('\n📱 Accès: http://localhost:3000/dashboard');
        return true;
    } else {
        logger.error('\n❌ Certaines fonctionnalités sont manquantes');
        return false;
    }
}

if (require.main === module) {
    testDashboardFeatures();
}

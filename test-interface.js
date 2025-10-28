const http = require('http');

async function testInterface() {
    console.log('🧪 Test de l\'interface complète...\n');
    
    // Test 1: Status API
    console.log('1. Test API Status...');
    try {
        const response = await fetch('http://localhost:3000/api/status');
        const data = await response.json();
        console.log('✅ API Status:', data.status);
        console.log('   Exécution en cours:', data.execution.isRunning);
    } catch (error) {
        console.log('❌ Erreur API Status:', error.message);
    }
    
    // Test 2: Configuration Prompts
    console.log('\n2. Test Configuration Prompts...');
    try {
        const response = await fetch('http://localhost:3000/api/config/prompts');
        const data = await response.json();
        console.log('✅ Prompts chargés:', Object.keys(data).length, 'sections');
        console.log('   - page_analysis:', !!data.page_analysis);
        console.log('   - final_ranking:', !!data.final_ranking);
        console.log('   - global_summary:', !!data.global_summary);
        console.log('   - serp_screen:', !!data.serp_screen);
    } catch (error) {
        console.log('❌ Erreur Configuration:', error.message);
    }
    
    // Test 3: Configuration Profile
    console.log('\n3. Test Configuration Profile...');
    try {
        const response = await fetch('http://localhost:3000/api/config/profile');
        const data = await response.json();
        console.log('✅ Profile chargé:', data.profils_potentiels?.length || 0, 'profils');
    } catch (error) {
        console.log('❌ Erreur Profile:', error.message);
    }
    
    // Test 4: Configuration Queries
    console.log('\n4. Test Configuration Queries...');
    try {
        const response = await fetch('http://localhost:3000/api/config/queries');
        const data = await response.json();
        console.log('✅ Queries chargées:', data.queries?.length || 0, 'requêtes');
    } catch (error) {
        console.log('❌ Erreur Queries:', error.message);
    }
    
    // Test 5: Configuration Exclusions
    console.log('\n5. Test Configuration Exclusions...');
    try {
        const response = await fetch('http://localhost:3000/api/config/exclusions');
        const data = await response.json();
        console.log('✅ Exclusions chargées:', data.exclusions?.length || 0, 'critères');
    } catch (error) {
        console.log('❌ Erreur Exclusions:', error.message);
    }
    
    // Test 6: Résultats
    console.log('\n6. Test Résultats...');
    try {
        const response = await fetch('http://localhost:3000/api/results');
        const data = await response.json();
        console.log('✅ Résultats trouvés:', data.length, 'exécutions');
        if (data.length > 0) {
            console.log('   Dernier:', data[0].date, '-', data[0].total_queries, 'requêtes');
        }
    } catch (error) {
        console.log('❌ Erreur Résultats:', error.message);
    }
    
    // Test 7: URLs pertinentes
    console.log('\n7. Test URLs pertinentes...');
    try {
        const response = await fetch('http://localhost:3000/relevant-urls.json');
        const data = await response.json();
        console.log('✅ URLs pertinentes:', data.urls?.length || 0, 'offres');
    } catch (error) {
        console.log('❌ Erreur URLs:', error.message);
    }
    
    console.log('\n🎉 Tests terminés !');
    console.log('\n📱 Interface disponible sur: http://localhost:3000/dashboard');
    console.log('🔧 Configuration: http://localhost:3000/dashboard (onglet Configuration)');
    console.log('📊 Résultats: http://localhost:3000/dashboard (onglet Résultats)');
    console.log('🚀 Exécution: http://localhost:3000/dashboard (onglet Exécution)');
}

// Polyfill pour fetch en Node.js
if (typeof fetch === 'undefined') {
    global.fetch = require('node-fetch');
}

testInterface().catch(console.error);

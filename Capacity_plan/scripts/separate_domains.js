const { pool } = require('../config/db.config');

async function separateDomains() {
  try {
    console.log('Disabling normalization rules that merge Data, Integrations, and Carrier Feeds...');

    const [result] = await pool.query(`
      UPDATE Domain_Normalization_Rules
      SET is_active = 0
      WHERE source_domain IN ('Data', 'Integrations', 'Carrier Feeds')
        AND target_domain = 'Data & Integrations'
    `);

    console.log(`✓ Disabled ${result.affectedRows} normalization rule(s)`);

    // Verify the change
    const [rules] = await pool.query(`
      SELECT source_domain, target_domain, is_active, notes
      FROM Domain_Normalization_Rules
      WHERE source_domain IN ('Data', 'Integrations', 'Carrier Feeds')
    `);

    console.log('\nUpdated rules:');
    rules.forEach(rule => {
      console.log(`  ${rule.source_domain} -> ${rule.target_domain} (active: ${rule.is_active})`);
    });

    // Show currently active rules
    const [activeRules] = await pool.query(`
      SELECT source_domain, target_domain
      FROM Domain_Normalization_Rules
      WHERE is_active = 1
      ORDER BY priority DESC
    `);

    console.log('\nActive normalization rules:');
    activeRules.forEach(rule => {
      console.log(`  ${rule.source_domain} -> ${rule.target_domain}`);
    });

    console.log('\n✓ Data, Integrations, and Carrier Feeds will now be tracked as separate domains');
    console.log('\nNOTE: You need to recalculate capacity metrics for the changes to take effect.');

    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

separateDomains();

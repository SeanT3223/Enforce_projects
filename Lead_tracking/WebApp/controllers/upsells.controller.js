const pool = require('../config/db.config');

// Get all upsells
exports.findAll = async (req, res) => {
  try {
    console.log('Attempting to fetch data from Upsells table...');
    const [rows] = await pool.query(`
      SELECT * FROM Upsells 
      ORDER BY created_at DESC
    `);
    console.log('Upsells query result count:', rows.length);
    res.json(rows);
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get upsell by ID
exports.findOne = async (req, res) => {
  try {
    console.log('*** DEBUG: findOne called with ID:', req.params.id);
    
    const [rows] = await pool.query('SELECT * FROM Upsells WHERE id = ?', [req.params.id]);
    
    if (rows.length > 0) {
      res.json(rows[0]);
    } else {
      res.status(404).json({ message: 'Upsell record not found' });
    }
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ message: err.message });
  }
};

// Create new upsell
exports.create = async (req, res) => {
  try {
    const { Prospect_name, Source, Talent_module, Lead, Demo, Cosell } = req.body;
    
    console.log('*** DEBUG: Creating new upsell record');
    console.log('*** DEBUG: Data:', { Prospect_name, Source, Talent_module, Lead, Demo, Cosell });
    
    const [result] = await pool.query(
      'INSERT INTO Upsells (Prospect_name, Source, Talent_module, `Lead`, `Demo`, Cosell) VALUES (?, ?, ?, ?, ?, ?)',
      [Prospect_name, Source, Talent_module, Lead, Demo, Cosell]
    );
    
    console.log('*** DEBUG: Insert result:', result);
    
    res.json({
      message: 'Upsell record created successfully',
      id: result.insertId,
      affectedRows: result.affectedRows
    });
    
  } catch (err) {
    console.error('*** DEBUG: Error in create:', err);
    res.status(500).json({ 
      message: 'Database error: ' + err.message,
      error: err.code || 'UNKNOWN_ERROR'
    });
  }
};

// Update upsell
exports.update = async (req, res) => {
  try {
    const { Prospect_name, Source, Talent_module, Lead, Demo, Cosell } = req.body;
    const upsellId = req.params.id;
    
    console.log('*** DEBUG: Updating upsell record');
    console.log('*** DEBUG: Upsell ID:', upsellId);
    console.log('*** DEBUG: New data:', { Prospect_name, Source, Talent_module, Lead, Demo, Cosell });
    
    const [result] = await pool.query(
      'UPDATE Upsells SET Prospect_name = ?, Source = ?, Talent_module = ?, `Lead` = ?, `Demo` = ?, Cosell = ? WHERE id = ?',
      [Prospect_name, Source, Talent_module, Lead, Demo, Cosell, upsellId]
    );
    
    console.log('*** DEBUG: Update result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Upsell record not found' });
    }
    
    res.json({ 
      message: 'Upsell record updated successfully',
      affectedRows: result.affectedRows
    });
    
  } catch (err) {
    console.error('*** DEBUG: Error in update:', err);
    console.error('*** DEBUG: Error details:', {
      message: err.message,
      code: err.code,
      sqlMessage: err.sqlMessage,
      sqlState: err.sqlState,
      errno: err.errno
    });
    res.status(500).json({ 
      message: 'Database error: ' + err.message,
      error: err.code || 'UNKNOWN_ERROR',
      details: err.sqlMessage || 'No additional details'
    });
  }
};

// Delete upsell
exports.delete = async (req, res) => {
  try {
    const upsellId = req.params.id;
    
    console.log('*** DEBUG: Deleting upsell record with ID:', upsellId);
    
    // Simply delete the specific upsell record
    const [result] = await pool.query('DELETE FROM Upsells WHERE id = ?', [upsellId]);
    
    console.log('*** DEBUG: Delete result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Upsell record not found' });
    }
    
    res.json({ 
      message: 'Upsell record deleted successfully',
      affectedRows: result.affectedRows
    });
    
  } catch (err) {
    console.error('*** DEBUG: Error in delete:', err);
    res.status(500).json({ 
      message: 'Database error: ' + err.message,
      error: err.code || 'UNKNOWN_ERROR'
    });
  }
};

// Get upsells analytics/stats
exports.getStats = async (req, res) => {
  try {
    console.log('Fetching upsells statistics...');
    
    const [stats] = await pool.query(`
      SELECT 
        COUNT(*) as total_upsells,
        COUNT(CASE WHEN \`Lead\` = 1 THEN 1 END) as total_leads,
        COUNT(CASE WHEN \`Demo\` = 1 THEN 1 END) as total_demos,
        COUNT(CASE WHEN Cosell = 1 THEN 1 END) as total_cosells,
        COUNT(DISTINCT Source) as unique_sources,
        COUNT(DISTINCT Prospect_name) as unique_prospects,
        COUNT(CASE WHEN Talent_module IS NOT NULL AND Talent_module != '' THEN 1 END) as talent_modules_specified,
        COUNT(DISTINCT Talent_module) as unique_talent_modules,
        ROUND((COUNT(CASE WHEN \`Lead\` = 1 THEN 1 END) / COUNT(*)) * 100, 2) as lead_percentage,
        ROUND((COUNT(CASE WHEN \`Demo\` = 1 THEN 1 END) / COUNT(*)) * 100, 2) as demo_percentage,
        ROUND((COUNT(CASE WHEN Cosell = 1 THEN 1 END) / COUNT(*)) * 100, 2) as cosell_percentage
      FROM Upsells
    `);
    
    const [sourceBreakdown] = await pool.query(`
      SELECT 
        Source,
        COUNT(*) as count,
        COUNT(CASE WHEN \`Lead\` = 1 THEN 1 END) as leads,
        COUNT(CASE WHEN \`Demo\` = 1 THEN 1 END) as demos,
        COUNT(CASE WHEN Cosell = 1 THEN 1 END) as cosells
      FROM Upsells 
      GROUP BY Source 
      ORDER BY count DESC
    `);
    
    const [talentModuleBreakdown] = await pool.query(`
      SELECT 
        Talent_module,
        COUNT(*) as count,
        COUNT(CASE WHEN \`Lead\` = 1 THEN 1 END) as leads,
        COUNT(CASE WHEN \`Demo\` = 1 THEN 1 END) as demos,
        COUNT(CASE WHEN Cosell = 1 THEN 1 END) as cosells
      FROM Upsells 
      WHERE Talent_module IS NOT NULL AND Talent_module != ''
      GROUP BY Talent_module 
      ORDER BY count DESC
    `);
    
    console.log('Upsells stats result:', stats[0]);
    console.log('Source breakdown count:', sourceBreakdown.length);
    console.log('Talent module breakdown count:', talentModuleBreakdown.length);
    
    res.json({
      summary: stats[0],
      sourceBreakdown: sourceBreakdown,
      talentModuleBreakdown: talentModuleBreakdown
    });
    
  } catch (err) {
    console.error('Database error fetching upsells stats:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get all region mapping names for source dropdown
exports.getRegionNames = async (req, res) => {
  try {
    console.log('Fetching region mapping names for source dropdown...');
    const [rows] = await pool.query('SELECT name FROM Region_mapping ORDER BY name');
    
    console.log('Region names result count:', rows.length);
    res.json(rows.map(row => row.name));
  } catch (err) {
    console.error('Database error fetching region names:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get unique talent modules from upsells for dropdown reference
exports.getTalentModules = async (req, res) => {
  try {
    console.log('Fetching unique talent modules...');
    
    // First try to get from existing Upsells table
    const [rows] = await pool.query(`
      SELECT DISTINCT Talent_module 
      FROM Upsells 
      WHERE Talent_module IS NOT NULL AND Talent_module != '' 
      ORDER BY Talent_module
    `);
    
    console.log('Talent modules from Upsells table count:', rows.length);
    
    // If no data in Upsells table, return common talent modules
    if (rows.length === 0) {
      console.log('No talent modules found in Upsells table, returning default list...');
      const defaultTalentModules = [
        'Recruiting',
        'Performance',
        'Compensation',
        'Onboarding',
        'Document Management',
        'Learning',
        'Succession',
        'Engagement'
      ];
      res.json(defaultTalentModules);
    } else {
      res.json(rows.map(row => row.Talent_module));
    }
  } catch (err) {
    console.error('Database error fetching talent modules:', err);
    res.status(500).json({ message: err.message });
  }
};
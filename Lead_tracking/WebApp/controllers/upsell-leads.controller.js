const pool = require('../config/db.config');

// Get all upsell leads
exports.findAll = async (req, res) => {
  try {
    console.log('Attempting to fetch data from Upsell_leads table...');
    const [rows] = await pool.query(`
      SELECT * FROM Upsell_leads 
      ORDER BY created_at DESC
    `);
    console.log('Upsell leads query result count:', rows.length);
    res.json(rows);
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get upsell lead by ID
exports.findOne = async (req, res) => {
  try {
    console.log('*** DEBUG: findOne called with ID:', req.params.id);
    
    const [rows] = await pool.query('SELECT * FROM Upsell_leads WHERE id = ?', [req.params.id]);
    
    if (rows.length > 0) {
      res.json(rows[0]);
    } else {
      res.status(404).json({ message: 'Upsell lead record not found' });
    }
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ message: err.message });
  }
};

// Create new upsell lead
exports.create = async (req, res) => {
  try {
    const { Prospect_name, Source, Talent_module, Status } = req.body;
    
    console.log('*** DEBUG: Creating new upsell lead record');
    console.log('*** DEBUG: Data:', { Prospect_name, Source, Talent_module, Status });
    
    const [result] = await pool.query(
      'INSERT INTO Upsell_leads (Prospect_name, Source, Talent_module, Status) VALUES (?, ?, ?, ?)',
      [Prospect_name, Source, Talent_module, Status]
    );
    
    console.log('*** DEBUG: Insert result:', result);
    
    res.json({
      message: 'Upsell lead record created successfully',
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

// Update upsell lead
exports.update = async (req, res) => {
  try {
    const { Prospect_name, Source, Talent_module, Status } = req.body;
    const leadId = req.params.id;
    
    console.log('*** DEBUG: Updating upsell lead record');
    console.log('*** DEBUG: Lead ID:', leadId);
    console.log('*** DEBUG: New data:', { Prospect_name, Source, Talent_module, Status });
    
    const [result] = await pool.query(
      'UPDATE Upsell_leads SET Prospect_name = ?, Source = ?, Talent_module = ?, Status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [Prospect_name, Source, Talent_module, Status, leadId]
    );
    
    console.log('*** DEBUG: Update result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Upsell lead record not found' });
    }
    
    res.json({ 
      message: 'Upsell lead record updated successfully',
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

// Delete upsell lead
exports.delete = async (req, res) => {
  try {
    const leadId = req.params.id;
    
    console.log('*** DEBUG: Deleting upsell lead record with ID:', leadId);
    
    // Simply delete the specific upsell lead record
    const [result] = await pool.query('DELETE FROM Upsell_leads WHERE id = ?', [leadId]);
    
    console.log('*** DEBUG: Delete result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Upsell lead record not found' });
    }
    
    res.json({ 
      message: 'Upsell lead record deleted successfully',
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

// Get upsell leads analytics/stats
exports.getStats = async (req, res) => {
  try {
    console.log('Fetching upsell leads statistics...');
    
    const [stats] = await pool.query(`
      SELECT 
        COUNT(*) as total_leads,
        COUNT(DISTINCT Prospect_name) as unique_prospects,
        COUNT(DISTINCT Source) as unique_sources,
        COUNT(DISTINCT Talent_module) as unique_talent_modules,
        COUNT(CASE WHEN Status IS NOT NULL AND Status != '' THEN 1 END) as leads_with_status,
        COUNT(CASE WHEN Talent_module IS NOT NULL AND Talent_module != '' THEN 1 END) as leads_with_talent_module
      FROM Upsell_leads
    `);
    
    const [sourceBreakdown] = await pool.query(`
      SELECT 
        Source,
        COUNT(*) as count
      FROM Upsell_leads 
      WHERE Source IS NOT NULL AND Source != ''
      GROUP BY Source 
      ORDER BY count DESC
    `);
    
    const [talentModuleBreakdown] = await pool.query(`
      SELECT 
        Talent_module,
        COUNT(*) as count
      FROM Upsell_leads 
      WHERE Talent_module IS NOT NULL AND Talent_module != ''
      GROUP BY Talent_module 
      ORDER BY count DESC
    `);

    const [statusBreakdown] = await pool.query(`
      SELECT 
        Status,
        COUNT(*) as count
      FROM Upsell_leads 
      WHERE Status IS NOT NULL AND Status != ''
      GROUP BY Status 
      ORDER BY count DESC
    `);
    
    console.log('Upsell leads stats result:', stats[0]);
    console.log('Source breakdown count:', sourceBreakdown.length);
    console.log('Talent module breakdown count:', talentModuleBreakdown.length);
    console.log('Status breakdown count:', statusBreakdown.length);
    
    res.json({
      summary: stats[0],
      sourceBreakdown: sourceBreakdown,
      talentModuleBreakdown: talentModuleBreakdown,
      statusBreakdown: statusBreakdown
    });
    
  } catch (err) {
    console.error('Database error fetching upsell leads stats:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get all region mapping names for source dropdown (reusing from upsells)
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
const pool = require('../config/db.config');

// Get all project pipeline records
exports.findAll = async (req, res) => {
  try {
    console.log('*** PROJECT PIPELINE API: Attempting to fetch data from Project_pipeline table...');
    console.log('*** PROJECT PIPELINE API: Request received at /api/project-pipeline');
    console.log('*** PROJECT PIPELINE API: Database pool status:', pool ? 'Connected' : 'Not connected');
    
    // First check if table exists
    const [tableCheck] = await pool.query(`
      SHOW TABLES LIKE 'Project_pipeline'
    `);
    
    if (tableCheck.length === 0) {
      console.log('*** PROJECT PIPELINE API: Table Project_pipeline does not exist!');
      return res.status(500).json({ 
        message: 'Table Project_pipeline does not exist in the database',
        error: 'MISSING_TABLE',
        table: 'Project_pipeline'
      });
    }
    
    console.log('*** PROJECT PIPELINE API: Table Project_pipeline exists, fetching data...');
    const [rows] = await pool.query(`
      SELECT * FROM Project_pipeline 
      ORDER BY created_at DESC
    `);
    console.log('*** PROJECT PIPELINE API: Query successful, result count:', rows.length);
    res.json(rows);
  } catch (err) {
    console.error('*** PROJECT PIPELINE API: Database error:', err);
    console.error('*** PROJECT PIPELINE API: Error details:', {
      message: err.message,
      code: err.code,
      sqlMessage: err.sqlMessage,
      table: 'Project_pipeline'
    });
    res.status(500).json({ 
      message: err.message,
      error: 'Database connection or table issue',
      table: 'Project_pipeline'
    });
  }
};

// Get project pipeline record by ID
exports.findOne = async (req, res) => {
  try {
    console.log('*** DEBUG: findOne called with ID:', req.params.id);
    
    const [rows] = await pool.query('SELECT * FROM Project_pipeline WHERE id = ?', [req.params.id]);
    
    if (rows.length > 0) {
      res.json(rows[0]);
    } else {
      res.status(404).json({ message: 'Project pipeline record not found' });
    }
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ message: err.message });
  }
};

// Create new project pipeline record
exports.create = async (req, res) => {
  try {
    const { Customer, Contact, Package_interest, Pipeline_status, Decision_timeline_start, Decision_timeline_end, Notes } = req.body;
    
    console.log('*** DEBUG: Creating new project pipeline record');
    console.log('*** DEBUG: Data:', { Customer, Contact, Package_interest, Pipeline_status, Decision_timeline_start, Decision_timeline_end, Notes });
    
    const [result] = await pool.query(
      'INSERT INTO Project_pipeline (Customer, Contact, Package_interest, Pipeline_status, Decision_timeline_start, Decision_timeline_end, Notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [Customer, Contact, Package_interest, Pipeline_status, Decision_timeline_start || null, Decision_timeline_end || null, Notes]
    );
    
    console.log('*** DEBUG: Insert result:', result);
    
    res.json({
      message: 'Project pipeline record created successfully',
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

// Update project pipeline record
exports.update = async (req, res) => {
  try {
    const { Customer, Contact, Package_interest, Pipeline_status, Decision_timeline_start, Decision_timeline_end, Notes } = req.body;
    const recordId = req.params.id;
    
    console.log('*** DEBUG: Updating project pipeline record');
    console.log('*** DEBUG: Record ID:', recordId);
    console.log('*** DEBUG: New data:', { Customer, Contact, Package_interest, Pipeline_status, Decision_timeline_start, Decision_timeline_end, Notes });
    
    const [result] = await pool.query(
      'UPDATE Project_pipeline SET Customer = ?, Contact = ?, Package_interest = ?, Pipeline_status = ?, Decision_timeline_start = ?, Decision_timeline_end = ?, Notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [Customer, Contact, Package_interest, Pipeline_status, Decision_timeline_start || null, Decision_timeline_end || null, Notes, recordId]
    );
    
    console.log('*** DEBUG: Update result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Project pipeline record not found' });
    }
    
    res.json({ 
      message: 'Project pipeline record updated successfully',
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

// Delete project pipeline record
exports.delete = async (req, res) => {
  try {
    const recordId = req.params.id;
    
    console.log('*** DEBUG: Deleting project pipeline record with ID:', recordId);
    
    // Simply delete the specific pipeline record
    const [result] = await pool.query('DELETE FROM Project_pipeline WHERE id = ?', [recordId]);
    
    console.log('*** DEBUG: Delete result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Project pipeline record not found' });
    }
    
    res.json({ 
      message: 'Project pipeline record deleted successfully',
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

// Get project pipeline analytics/stats
exports.getStats = async (req, res) => {
  try {
    console.log('Fetching project pipeline statistics...');
    
    const [stats] = await pool.query(`
      SELECT 
        COUNT(*) as total_projects,
        COUNT(DISTINCT Customer) as unique_customers,
        COUNT(DISTINCT Package_interest) as unique_packages,
        COUNT(DISTINCT Pipeline_status) as unique_statuses,
        COUNT(CASE WHEN Decision_timeline_start IS NOT NULL THEN 1 END) as projects_with_start_date,
        COUNT(CASE WHEN Decision_timeline_end IS NOT NULL THEN 1 END) as projects_with_end_date,
        COUNT(CASE WHEN Notes IS NOT NULL AND Notes != '' THEN 1 END) as projects_with_notes
      FROM Project_pipeline
    `);
    
    const [statusBreakdown] = await pool.query(`
      SELECT 
        Pipeline_status,
        COUNT(*) as count
      FROM Project_pipeline 
      WHERE Pipeline_status IS NOT NULL AND Pipeline_status != ''
      GROUP BY Pipeline_status 
      ORDER BY count DESC
    `);
    
    const [packageBreakdown] = await pool.query(`
      SELECT 
        Package_interest,
        COUNT(*) as count
      FROM Project_pipeline 
      WHERE Package_interest IS NOT NULL AND Package_interest != ''
      GROUP BY Package_interest 
      ORDER BY count DESC
    `);

    const [customerBreakdown] = await pool.query(`
      SELECT 
        Customer,
        COUNT(*) as count
      FROM Project_pipeline 
      WHERE Customer IS NOT NULL AND Customer != ''
      GROUP BY Customer 
      ORDER BY count DESC
      LIMIT 10
    `);
    
    console.log('Project pipeline stats result:', stats[0]);
    console.log('Status breakdown count:', statusBreakdown.length);
    console.log('Package breakdown count:', packageBreakdown.length);
    console.log('Customer breakdown count:', customerBreakdown.length);
    
    res.json({
      summary: stats[0],
      statusBreakdown: statusBreakdown,
      packageBreakdown: packageBreakdown,
      customerBreakdown: customerBreakdown
    });
    
  } catch (err) {
    console.error('Database error fetching project pipeline stats:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get unique pipeline statuses for dropdown
exports.getPipelineStatuses = async (req, res) => {
  try {
    console.log('Fetching unique pipeline statuses...');
    const [rows] = await pool.query(`
      SELECT DISTINCT Pipeline_status 
      FROM Project_pipeline 
      WHERE Pipeline_status IS NOT NULL AND Pipeline_status != '' 
      ORDER BY Pipeline_status
    `);
    
    console.log('Pipeline statuses result count:', rows.length);
    res.json(rows.map(row => row.Pipeline_status));
  } catch (err) {
    console.error('Database error fetching pipeline statuses:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get unique package interests for dropdown (can also reference from prospects)
exports.getPackageInterests = async (req, res) => {
  try {
    console.log('Fetching unique package interests...');
    const [rows] = await pool.query(`
      SELECT DISTINCT Package_interest 
      FROM Project_pipeline 
      WHERE Package_interest IS NOT NULL AND Package_interest != '' 
      UNION
      SELECT DISTINCT Package_interest 
      FROM Dayforce_prospects 
      WHERE Package_interest IS NOT NULL AND Package_interest != ''
      ORDER BY Package_interest
    `);
    
    console.log('Package interests result count:', rows.length);
    res.json(rows.map(row => row.Package_interest));
  } catch (err) {
    console.error('Database error fetching package interests:', err);
    res.status(500).json({ message: err.message });
  }
};
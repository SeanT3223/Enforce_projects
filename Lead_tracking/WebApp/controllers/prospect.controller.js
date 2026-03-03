const pool = require('../config/db.config');

// Get all prospects with region mapping
exports.findAll = async (req, res) => {
  try {
    console.log('Attempting to fetch data from Dayforce_prospects table with region mapping...');
    const [rows] = await pool.query(`
      SELECT f.*, 
             r.name as region_name, 
             r.category as region_category
      FROM Dayforce_prospects f
      LEFT JOIN Region_mapping r ON (
        TRIM(r.name) = TRIM(f.Dayforce_rep) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ' and ', 1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ' and ', -1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ', ', 1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ', ', -1))
      )
      ORDER BY f.Entry_id DESC
    `);
    
    // Remove duplicates based on Entry_id to ensure accurate counts
    const uniqueProspects = [];
    const seenIds = new Set();
    
    rows.forEach(row => {
      if (!seenIds.has(row.Entry_id)) {
        uniqueProspects.push(row);
        seenIds.add(row.Entry_id);
      }
    });
    
    console.log('Query result count:', rows.length, 'rows, unique prospects:', uniqueProspects.length);
    
    // Debug: Count how many have region mapping
    const mapped = uniqueProspects.filter(r => r.region_category !== null).length;
    const unmapped = uniqueProspects.length - mapped;
    console.log(`Region mapping: ${mapped} mapped, ${unmapped} unmapped out of ${uniqueProspects.length} total`);
    
    res.json(uniqueProspects);
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get prospect by ID
exports.findOne = async (req, res) => {
  try {
    console.log('*** DEBUG: findOne called with ID:', req.params.id);
    console.log('*** DEBUG: Using Entry_id in query');
    
    const [rows] = await pool.query('SELECT * FROM Dayforce_prospects WHERE Entry_id = ?', [req.params.id]);
    
    if (rows.length > 0) {
      res.json(rows[0]);
    } else {
      res.status(404).json({ message: 'Record not found' });
    }
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ message: err.message });
  }
};

// Update status
exports.updateStatus = async (req, res) => {
  try {
    const { Status } = req.body;
    const prospectId = req.params.id;
    
    console.log('*** DEBUG: updateStatus called');
    console.log('*** DEBUG: Prospect ID:', prospectId);
    console.log('*** DEBUG: New Status:', Status);
    
    // Check if the record exists using Entry_id
    const [existingRows] = await pool.query('SELECT Entry_id FROM Dayforce_prospects WHERE Entry_id = ?', [prospectId]);
    
    if (existingRows.length === 0) {
      return res.status(404).json({ message: `Prospect not found with Entry_id = ${prospectId}` });
    }
    
    // Update status field
    const [result] = await pool.query(
      'UPDATE Dayforce_prospects SET Status = ? WHERE Entry_id = ?',
      [Status, prospectId]
    );
    
    console.log('*** DEBUG: Update result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'No rows were updated. Check if the prospect exists.' });
    }
    
    res.json({ 
      message: 'Status updated successfully',
      affectedRows: result.affectedRows,
      updatedStatus: Status
    });
    
  } catch (err) {
    console.error('*** DEBUG: Error in updateStatus:', err);
    res.status(500).json({ 
      message: 'Database error: ' + err.message,
      error: err.code || 'UNKNOWN_ERROR'
    });
  }
};

// Get all sales organizations/regions
exports.findAllSalesOrgs = async (req, res) => {
  try {
    console.log('Fetching sales organizations/regions...');
    const [rows] = await pool.query('SELECT * FROM Region_mapping ORDER BY category, name');
    console.log('Sales org result count:', rows.length);
    res.json(rows);
  } catch (err) {
    console.error('Database error fetching sales orgs:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get prospects grouped by region
exports.findByRegion = async (req, res) => {
  try {
    console.log('Fetching prospects grouped by region...');
    const [rows] = await pool.query(`
      SELECT COALESCE(r.category, 'Unmapped') as region,
             f.Dayforce_rep as rep_name,
             COUNT(f.Entry_id) as total_leads,
             SUM(CASE WHEN f.Status = 'Accepted' THEN 1 ELSE 0 END) as converted_leads,
             ROUND(
               (SUM(CASE WHEN f.Status = 'Accepted' THEN 1 ELSE 0 END) / COUNT(f.Entry_id)) * 100, 2
             ) as conversion_rate
      FROM Dayforce_prospects f
      LEFT JOIN Region_mapping r ON (
        TRIM(r.name) = TRIM(f.Dayforce_rep) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ' and ', 1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ' and ', -1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ', ', 1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ', ', -1))
      )
      WHERE f.Dayforce_rep IS NOT NULL AND f.Dayforce_rep != ''
      GROUP BY COALESCE(r.category, 'Unmapped'), f.Dayforce_rep
      ORDER BY region, total_leads DESC
    `);
    console.log('Region stats result count:', rows.length);
    
    // Debug: Show which reps are mapped vs unmapped
    const mapped = rows.filter(r => r.region !== 'Unmapped');
    const unmapped = rows.filter(r => r.region === 'Unmapped');
    console.log('Mapped reps:', mapped.length, 'Unmapped reps:', unmapped.length);
    if (unmapped.length > 0) {
      console.log('Unmapped rep names:', unmapped.map(r => r.rep_name));
    }
    
    res.json(rows);
  } catch (err) {
    console.error('Database error fetching region stats:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get all region mapping names for dropdowns
exports.getRegionNames = async (req, res) => {
  try {
    console.log('Fetching region mapping names for dropdowns...');
    const [rows] = await pool.query('SELECT name FROM Region_mapping ORDER BY name');
    
    console.log('Region names result count:', rows.length);
    res.json(rows.map(row => row.name));
  } catch (err) {
    console.error('Database error fetching region names:', err);
    res.status(500).json({ message: err.message });
  }
};

// Create new prospect
exports.create = async (req, res) => {
  try {
    const {
      Dayforce_rep,
      Prospect_name,
      Service_interest,
      Package_interest,
      Submitter,
      Lead_received,
      Status = 'Pending'
    } = req.body;

    console.log('*** DEBUG: Creating new prospect record');
    console.log('*** DEBUG: Data:', { Dayforce_rep, Prospect_name, Service_interest, Package_interest, Submitter, Lead_received, Status });

    // Handle empty Lead_received date - convert empty string to NULL
    const processedLeadReceived = (Lead_received && Lead_received.trim() !== '') ? Lead_received : null;

    console.log('*** DEBUG: Processed Lead_received:', processedLeadReceived);

    const [result] = await pool.query(
      'INSERT INTO Dayforce_prospects (Dayforce_rep, Prospect_name, Service_interest, Package_interest, Submitter, Lead_received, Status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [Dayforce_rep, Prospect_name, Service_interest, Package_interest, Submitter, processedLeadReceived, Status]
    );
    
    console.log('*** DEBUG: Insert result:', result);
    
    res.json({
      message: 'Prospect created successfully',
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

// Update prospect
exports.update = async (req, res) => {
  try {
    const {
      Dayforce_rep,
      Prospect_name,
      Service_interest,
      Package_interest,
      Submitter,
      Lead_received,
      Status
    } = req.body;
    const prospectId = req.params.id;

    console.log('*** DEBUG: Updating prospect record');
    console.log('*** DEBUG: Prospect ID:', prospectId);
    console.log('*** DEBUG: Data:', { Dayforce_rep, Prospect_name, Service_interest, Package_interest, Submitter, Lead_received, Status });

    // Handle empty Lead_received date - convert empty string to NULL
    const processedLeadReceived = (Lead_received && Lead_received.trim() !== '') ? Lead_received : null;

    console.log('*** DEBUG: Processed Lead_received:', processedLeadReceived);

    const [result] = await pool.query(
      'UPDATE Dayforce_prospects SET Dayforce_rep = ?, Prospect_name = ?, Service_interest = ?, Package_interest = ?, Submitter = ?, Lead_received = ?, Status = ? WHERE Entry_id = ?',
      [Dayforce_rep, Prospect_name, Service_interest, Package_interest, Submitter, processedLeadReceived, Status, prospectId]
    );
    
    console.log('*** DEBUG: Update result:', result);
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Prospect not found' });
    }
    
    res.json({ 
      message: 'Prospect updated successfully',
      affectedRows: result.affectedRows
    });
    
  } catch (err) {
    console.error('*** DEBUG: Error in update:', err);
    res.status(500).json({ 
      message: 'Database error: ' + err.message,
      error: err.code || 'UNKNOWN_ERROR'
    });
  }
};

// Delete prospect
exports.delete = async (req, res) => {
  try {
    const prospectId = req.params.id;
    
    console.log('*** DEBUG: Deleting prospect record with Entry_id:', prospectId);
    
    // First, get the prospect name to clean up related records
    const [prospectRows] = await pool.query('SELECT Prospect_name FROM Dayforce_prospects WHERE Entry_id = ?', [prospectId]);
    
    if (prospectRows.length === 0) {
      return res.status(404).json({ message: 'Prospect not found' });
    }
    
    const prospectName = prospectRows[0].Prospect_name;
    console.log('*** DEBUG: Found prospect to delete:', prospectName);
    
    // Start transaction for data integrity
    await pool.query('START TRANSACTION');
    
    try {
      // Delete related upsells first
      const [upsellsResult] = await pool.query('DELETE FROM Upsells WHERE Prospect_name = ?', [prospectName]);
      console.log('*** DEBUG: Deleted related upsells:', upsellsResult.affectedRows);
      
      // Delete related upsell leads
      const [upsellLeadsResult] = await pool.query('DELETE FROM Upsell_leads WHERE Prospect_name = ?', [prospectName]);
      console.log('*** DEBUG: Deleted related upsell leads:', upsellLeadsResult.affectedRows);
      
      // Delete related project pipeline records
      const [pipelineResult] = await pool.query('DELETE FROM Project_pipeline WHERE Customer = ?', [prospectName]);
      console.log('*** DEBUG: Deleted related pipeline records:', pipelineResult.affectedRows);
      
      // Finally, delete the prospect
      const [result] = await pool.query('DELETE FROM Dayforce_prospects WHERE Entry_id = ?', [prospectId]);
      console.log('*** DEBUG: Deleted prospect:', result.affectedRows);
      
      // Commit transaction
      await pool.query('COMMIT');
      
      res.json({ 
        message: 'Prospect and all related records deleted successfully',
        affectedRows: result.affectedRows,
        relatedDeleted: {
          upsells: upsellsResult.affectedRows,
          upsellLeads: upsellLeadsResult.affectedRows,
          pipelineRecords: pipelineResult.affectedRows
        }
      });
      
    } catch (transactionError) {
      // Rollback on error
      await pool.query('ROLLBACK');
      throw transactionError;
    }
    
  } catch (err) {
    console.error('*** DEBUG: Error in delete:', err);
    res.status(500).json({ 
      message: 'Database error: ' + err.message,
      error: err.code || 'UNKNOWN_ERROR'
    });
  }
};

// Get all Dayforce prospects
exports.findAllDayforceProspects = async (req, res) => {
  try {
    console.log('Fetching Dayforce prospects...');
    const [rows] = await pool.query('SELECT * FROM Dayforce_prospects ORDER BY id DESC');
    console.log('Dayforce prospects result count:', rows.length);
    res.json(rows);
  } catch (err) {
    console.error('Database error fetching Dayforce prospects:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get representative heatmap data for analytics page
exports.getRepresentativeHeatmap = async (req, res) => {
  try {
    console.log('Fetching representative heatmap data for analytics page...');
    
    // First, get ALL representatives from Region_mapping table
    const [allReps] = await pool.query(`
      SELECT DISTINCT name, category 
      FROM Region_mapping 
      ORDER BY category, name
    `);
    
    // Then get prospects by representative with region mapping
    const [repData] = await pool.query(`
      SELECT 
        p.Dayforce_rep,
        p.Service_interest,
        p.Status,
        r.category as region_category
      FROM Dayforce_prospects p
      LEFT JOIN Region_mapping r ON TRIM(r.name) = TRIM(p.Dayforce_rep)
      WHERE p.Dayforce_rep IS NOT NULL AND p.Dayforce_rep != ''
    `);
    
    console.log('All reps from Region_mapping:', allReps.length);
    console.log('Prospect data rows:', repData.length);
    
    // Initialize all reps from Region_mapping table
    const repStats = {};
    allReps.forEach(rep => {
      repStats[rep.name] = {
        name: rep.name,
        region: rep.category || 'Unknown',
        totalProspects: 0,
        leads: 0,
        conversions: 0,
        demos: 0,
        cosells: 0,
        services: {},
        modules: {}
      };
    });
    
    // Process prospect data and add to existing rep stats
    repData.forEach(row => {
      // Handle cases where rep name contains " and " (multiple reps)
      const repNames = row.Dayforce_rep.split(' and ').map(name => name.trim());
      
      repNames.forEach(repName => {
        // Only process reps that exist in Region_mapping table
        if (!repStats[repName]) {
          console.log(`Skipping rep not in Region_mapping: ${repName}`);
          return;
        }
        
        // Split credit among multiple reps if applicable
        const weight = 1 / repNames.length;
        
        repStats[repName].totalProspects += weight;
        
        // Count conversions (prospects that became clients) - using Status instead of Converted_to_client
        if (row.Status === 'Accepted') {
          repStats[repName].conversions += weight;
        }
        
        // Track by service type
        const service = row.Service_interest || 'Unknown Service';
        if (!repStats[repName].services[service]) {
          repStats[repName].services[service] = 0;
        }
        repStats[repName].services[service] += weight;
        
        // For demo purposes, assume some prospects became leads/demos
        // This simulates the conversion funnel
        if (service.includes('Module Implementation') || service.includes('VIP')) {
          repStats[repName].leads += weight * 0.6; // 60% of these become leads
          repStats[repName].demos += weight * 0.3; // 30% become demos
        }
        if (service.includes('X-Ray') || service.includes('Package')) {
          repStats[repName].cosells += weight * 0.4; // 40% are cosell opportunities
        }
      });
    });
    
    // Convert to heatmap format and calculate metrics
    const heatmapData = [];
    Object.values(repStats).forEach(rep => {
      rep.totalUpsells = Math.round(rep.totalProspects * 10) / 10; // Using prospects as "upsells"
      rep.leads = Math.round(rep.leads * 10) / 10;
      rep.demos = Math.round(rep.demos * 10) / 10;
      rep.cosells = Math.round(rep.cosells * 10) / 10;
      rep.conversions = Math.round(rep.conversions * 10) / 10;
      
      // Calculate conversion rate (conversions to total prospects)
      rep.conversionRate = rep.totalProspects > 0 ? Math.round((rep.conversions / rep.totalProspects) * 100) : 0;
      
      // Round service counts and rename to modules for compatibility
      rep.modules = {};
      Object.keys(rep.services).forEach(service => {
        rep.modules[service] = Math.round(rep.services[service] * 10) / 10;
      });
      
      heatmapData.push(rep);
    });
    
    // Sort by total prospects descending, then by name for those with 0
    heatmapData.sort((a, b) => {
      if (b.totalUpsells !== a.totalUpsells) {
        return b.totalUpsells - a.totalUpsells;
      }
      return a.name.localeCompare(b.name);
    });
    
    const repsWithProspects = heatmapData.filter(rep => rep.totalProspects > 0).length;
    const repsWithoutProspects = heatmapData.length - repsWithProspects;
    
    console.log('Representative heatmap data calculated:', {
      totalReps: heatmapData.length,
      repsWithProspects: repsWithProspects,
      repsWithoutProspects: repsWithoutProspects,
      topRep: heatmapData[0]?.name || 'N/A'
    });
    
    res.json({
      representatives: heatmapData,
      totalRepresentatives: heatmapData.length,
      repsWithProspects: repsWithProspects,
      repsWithoutProspects: repsWithoutProspects
    });
    
  } catch (err) {
    console.error('Database error fetching representative heatmap data:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get lead aging analytics
exports.getLeadAgingAnalytics = async (req, res) => {
  try {
    console.log('Fetching lead aging analytics...');
    
    const [rows] = await pool.query(`
      SELECT 
        Entry_id,
        Prospect_name,
        Dayforce_rep,
        Service_interest,
        Lead_received,
        Status,
        r.category as region_category,
        DATEDIFF(CURDATE(), Lead_received) as days_old
      FROM Dayforce_prospects f
      LEFT JOIN Region_mapping r ON (
        TRIM(r.name) = TRIM(f.Dayforce_rep) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ' and ', 1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ' and ', -1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ', ', 1)) OR
        TRIM(r.name) = TRIM(SUBSTRING_INDEX(f.Dayforce_rep, ', ', -1))
      )
      WHERE Lead_received IS NOT NULL
      ORDER BY days_old DESC
    `);
    
    console.log('Lead aging query result count:', rows.length);
    
    // Calculate age buckets and statistics
    const agingData = {
      leads: rows,
      buckets: {
        fresh: { count: 0, converted: 0, leads: [] },      // 0-30 days (green)
        aging: { count: 0, converted: 0, leads: [] },      // 31-90 days (yellow) 
        stale: { count: 0, converted: 0, leads: [] }       // 90+ days (red)
      },
      summary: {
        total_leads: rows.length,
        average_age: 0,
        oldest_lead: null,
        conversion_by_age: {}
      }
    };
    
    let totalAge = 0;
    let oldestAge = 0;
    
    rows.forEach(lead => {
      const age = lead.days_old;
      const isConverted = lead.Status === 'Accepted';
      
      totalAge += age;
      if (age > oldestAge) {
        oldestAge = age;
        agingData.summary.oldest_lead = {
          name: lead.Prospect_name,
          rep: lead.Dayforce_rep,
          age: age,
          service: lead.Service_interest
        };
      }
      
      // Categorize by age bucket
      if (age <= 30) {
        agingData.buckets.fresh.count++;
        agingData.buckets.fresh.leads.push(lead);
        if (isConverted) agingData.buckets.fresh.converted++;
      } else if (age <= 90) {
        agingData.buckets.aging.count++;
        agingData.buckets.aging.leads.push(lead);
        if (isConverted) agingData.buckets.aging.converted++;
      } else {
        agingData.buckets.stale.count++;
        agingData.buckets.stale.leads.push(lead);
        if (isConverted) agingData.buckets.stale.converted++;
      }
    });
    
    agingData.summary.average_age = rows.length > 0 ? Math.round(totalAge / rows.length) : 0;
    
    // Calculate conversion rates by age bucket
    Object.keys(agingData.buckets).forEach(bucket => {
      const bucketData = agingData.buckets[bucket];
      bucketData.conversion_rate = bucketData.count > 0 
        ? Math.round((bucketData.converted / bucketData.count) * 100) 
        : 0;
    });
    
    console.log('Lead aging analytics processed:', {
      total: agingData.summary.total_leads,
      fresh: agingData.buckets.fresh.count,
      aging: agingData.buckets.aging.count, 
      stale: agingData.buckets.stale.count,
      averageAge: agingData.summary.average_age
    });
    
    res.json(agingData);
  } catch (err) {
    console.error('Database error fetching lead aging analytics:', err);
    res.status(500).json({ message: err.message });
  }
};
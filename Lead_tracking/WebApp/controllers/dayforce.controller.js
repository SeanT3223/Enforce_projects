const pool = require('../config/db.config');

// Get Dayforce analytics for talent module upsells
exports.getTalentModuleAnalytics = async (req, res) => {
  try {
    console.log('Fetching Dayforce talent module analytics...');
    
    // Get all upsells with region mapping for Dayforce reps
    // Handle cases where Source contains multiple reps separated by ", " or " and "
    const [upsellsWithRegions] = await pool.query(`
      SELECT 
        u.*,
        r1.name as region_name,
        r1.category as region_category,
        r2.name as region_name_2,
        r2.category as region_category_2,
        r3.name as region_name_3,
        r3.category as region_category_3,
        CASE 
          WHEN r1.name IS NOT NULL OR r2.name IS NOT NULL OR r3.name IS NOT NULL THEN 'Dayforce'
          WHEN LOWER(TRIM(u.Source)) = 'enforce' THEN 'Enforce'
          ELSE 'Other'
        END as source_type
      FROM Upsells u
      -- Check first rep (before comma or " and ")
      LEFT JOIN Region_mapping r1 ON (
        TRIM(r1.name) = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(u.Source, ',', 1), ' and ', 1))
      )
      -- Check second rep (after comma, or between " and " and next comma)
      LEFT JOIN Region_mapping r2 ON (
        (u.Source LIKE '%,%' AND TRIM(r2.name) = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(u.Source, ',', 2), ',', -1))) OR
        (u.Source LIKE '% and %' AND NOT u.Source LIKE '%,%' AND TRIM(r2.name) = TRIM(SUBSTRING_INDEX(u.Source, ' and ', -1)))
      )
      -- Check third rep (handle cases like "Rep1 and Rep2, Rep3")
      LEFT JOIN Region_mapping r3 ON (
        u.Source LIKE '% and %' AND u.Source LIKE '%,%' AND 
        TRIM(r3.name) = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(u.Source, ' and ', -1), ',', 1))
      )
      WHERE u.Talent_module IS NOT NULL AND u.Talent_module != ''
    `);
    
    // Calculate talent module breakdown by type
    const talentModuleStats = {};
    const sourceTypeStats = { Dayforce: 0, Enforce: 0, Other: 0 };
    const regionalStats = {};
    
    upsellsWithRegions.forEach(upsell => {
      const module = upsell.Talent_module;
      const sourceType = upsell.source_type;
      
      // Handle multiple regions from multiple reps
      const regions = [];
      if (upsell.region_category) regions.push(upsell.region_category);
      if (upsell.region_category_2 && upsell.region_category_2 !== upsell.region_category) {
        regions.push(upsell.region_category_2);
      }
      if (upsell.region_category_3 && 
          upsell.region_category_3 !== upsell.region_category && 
          upsell.region_category_3 !== upsell.region_category_2) {
        regions.push(upsell.region_category_3);
      }
      
      // Initialize talent module stats if not exists
      if (!talentModuleStats[module]) {
        talentModuleStats[module] = {
          total: 0,
          dayforce_sourced: 0,
          enforce_sourced: 0,
          other_sourced: 0,
          leads: 0,
          demos: 0,
          cosells: 0,
          regions: {}
        };
      }
      
      // Update talent module stats
      talentModuleStats[module].total++;
      if (sourceType === 'Dayforce') {
        talentModuleStats[module].dayforce_sourced++;
        
        // Track regional distribution for Dayforce sourced leads
        // If multiple regions, distribute the count proportionally
        regions.forEach(regionCategory => {
          if (regionCategory) {
            const weight = 1 / regions.length; // Split evenly between regions
            
            if (!talentModuleStats[module].regions[regionCategory]) {
              talentModuleStats[module].regions[regionCategory] = 0;
            }
            talentModuleStats[module].regions[regionCategory] += weight;
            
            // Global regional stats for Dayforce sourced
            if (!regionalStats[regionCategory]) {
              regionalStats[regionCategory] = 0;
            }
            regionalStats[regionCategory] += weight;
          }
        });
      } else if (sourceType === 'Enforce') {
        talentModuleStats[module].enforce_sourced++;
      } else {
        talentModuleStats[module].other_sourced++;
      }
      
      // Track conversion metrics
      if (upsell.Lead) talentModuleStats[module].leads++;
      if (upsell.Demo) talentModuleStats[module].demos++;
      if (upsell.Cosell) talentModuleStats[module].cosells++;
      
      // Global source type stats
      sourceTypeStats[sourceType]++;
    });
    
    // Calculate percentages for each talent module and round regional counts
    Object.keys(talentModuleStats).forEach(module => {
      const stats = talentModuleStats[module];
      stats.dayforce_percentage = stats.total > 0 ? Math.round((stats.dayforce_sourced / stats.total) * 100) : 0;
      stats.enforce_percentage = stats.total > 0 ? Math.round((stats.enforce_sourced / stats.total) * 100) : 0;
      
      // Round regional counts to handle fractional splits
      Object.keys(stats.regions).forEach(region => {
        stats.regions[region] = Math.round(stats.regions[region] * 10) / 10; // Round to 1 decimal place
      });
    });
    
    // Round global regional stats
    Object.keys(regionalStats).forEach(region => {
      regionalStats[region] = Math.round(regionalStats[region] * 10) / 10; // Round to 1 decimal place
    });
    
    // Calculate global percentages
    const totalUpsells = sourceTypeStats.Dayforce + sourceTypeStats.Enforce + sourceTypeStats.Other;
    const globalPercentages = {
      dayforce_percentage: totalUpsells > 0 ? Math.round((sourceTypeStats.Dayforce / totalUpsells) * 100) : 0,
      enforce_percentage: totalUpsells > 0 ? Math.round((sourceTypeStats.Enforce / totalUpsells) * 100) : 0,
      other_percentage: totalUpsells > 0 ? Math.round((sourceTypeStats.Other / totalUpsells) * 100) : 0
    };
    
    console.log('Talent module analytics calculated:', {
      totalModuleTypes: Object.keys(talentModuleStats).length,
      totalUpsells: totalUpsells,
      dayforceSourced: sourceTypeStats.Dayforce,
      enforceSourced: sourceTypeStats.Enforce
    });
    
    res.json({
      talentModuleStats: talentModuleStats,
      sourceTypeStats: sourceTypeStats,
      globalPercentages: globalPercentages,
      regionalStats: regionalStats,
      totalUpsells: totalUpsells
    });
    
  } catch (err) {
    console.error('Database error fetching Dayforce talent module analytics:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get representative heatmap data for Dayforce upsells
exports.getRepresentativeHeatmap = async (req, res) => {
  try {
    console.log('Fetching Dayforce representative heatmap data...');
    
    // Get upsells by representative with region mapping
    const [repData] = await pool.query(`
      SELECT 
        u.Source,
        u.Talent_module,
        u.Lead,
        u.Demo,
        u.Cosell,
        r1.name as rep_name_1,
        r1.category as region_category_1,
        r2.name as rep_name_2,
        r2.category as region_category_2,
        r3.name as rep_name_3,
        r3.category as region_category_3,
        CASE 
          WHEN r1.name IS NOT NULL OR r2.name IS NOT NULL OR r3.name IS NOT NULL THEN 'Dayforce'
          WHEN LOWER(TRIM(u.Source)) = 'enforce' THEN 'Enforce'
          ELSE 'Other'
        END as source_type
      FROM Upsells u
      LEFT JOIN Region_mapping r1 ON (
        TRIM(r1.name) = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(u.Source, ',', 1), ' and ', 1))
      )
      LEFT JOIN Region_mapping r2 ON (
        (u.Source LIKE '%,%' AND TRIM(r2.name) = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(u.Source, ',', 2), ',', -1))) OR
        (u.Source LIKE '% and %' AND NOT u.Source LIKE '%,%' AND TRIM(r2.name) = TRIM(SUBSTRING_INDEX(u.Source, ' and ', -1)))
      )
      LEFT JOIN Region_mapping r3 ON (
        u.Source LIKE '% and %' AND u.Source LIKE '%,%' AND 
        TRIM(r3.name) = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(u.Source, ' and ', -1), ',', 1))
      )
      WHERE u.Talent_module IS NOT NULL AND u.Talent_module != ''
    `);
    
    // Process data to create heatmap structure
    const heatmapData = [];
    const repStats = {};
    
    repData.forEach(upsell => {
      // Extract all representatives from this upsell
      const reps = [];
      if (upsell.rep_name_1) reps.push({ name: upsell.rep_name_1, region: upsell.region_category_1 });
      if (upsell.rep_name_2) reps.push({ name: upsell.rep_name_2, region: upsell.region_category_2 });
      if (upsell.rep_name_3) reps.push({ name: upsell.rep_name_3, region: upsell.region_category_3 });
      
      // Only process Dayforce representatives
      if (upsell.source_type === 'Dayforce' && reps.length > 0) {
        reps.forEach(rep => {
          if (!repStats[rep.name]) {
            repStats[rep.name] = {
              name: rep.name,
              region: rep.region,
              totalUpsells: 0,
              leads: 0,
              demos: 0,
              cosells: 0,
              modules: {}
            };
          }
          
          // Split credit among multiple reps
          const weight = 1 / reps.length;
          
          repStats[rep.name].totalUpsells += weight;
          if (upsell.Lead) repStats[rep.name].leads += weight;
          if (upsell.Demo) repStats[rep.name].demos += weight;
          if (upsell.Cosell) repStats[rep.name].cosells += weight;
          
          // Track by module
          if (!repStats[rep.name].modules[upsell.Talent_module]) {
            repStats[rep.name].modules[upsell.Talent_module] = 0;
          }
          repStats[rep.name].modules[upsell.Talent_module] += weight;
        });
      }
    });
    
    // Convert to heatmap format and round values
    Object.values(repStats).forEach(rep => {
      rep.totalUpsells = Math.round(rep.totalUpsells * 10) / 10;
      rep.leads = Math.round(rep.leads * 10) / 10;
      rep.demos = Math.round(rep.demos * 10) / 10;
      rep.cosells = Math.round(rep.cosells * 10) / 10;
      rep.conversionRate = rep.totalUpsells > 0 ? Math.round((rep.leads / rep.totalUpsells) * 100) : 0;
      
      // Round module counts
      Object.keys(rep.modules).forEach(module => {
        rep.modules[module] = Math.round(rep.modules[module] * 10) / 10;
      });
      
      heatmapData.push(rep);
    });
    
    // Sort by total upsells descending
    heatmapData.sort((a, b) => b.totalUpsells - a.totalUpsells);
    
    console.log('Representative heatmap data calculated:', {
      totalReps: heatmapData.length,
      topRep: heatmapData[0]?.name || 'N/A'
    });
    
    res.json({
      representatives: heatmapData,
      totalRepresentatives: heatmapData.length
    });
    
  } catch (err) {
    console.error('Database error fetching representative heatmap data:', err);
    res.status(500).json({ message: err.message });
  }
};

// Get summary statistics for Dayforce dashboard
exports.getSummaryStats = async (req, res) => {
  try {
    console.log('Fetching Dayforce summary statistics...');
    
    // Get total talent modules upsold
    const [talentModuleCount] = await pool.query(`
      SELECT COUNT(*) as total_talent_modules_upsold
      FROM Upsells 
      WHERE Talent_module IS NOT NULL AND Talent_module != ''
    `);
    
    // Get co-sell leads generated
    const [cosellCount] = await pool.query(`
      SELECT COUNT(*) as total_cosells
      FROM Upsells 
      WHERE Cosell = 1
    `);
    
    // Get top performing module
    const [topModule] = await pool.query(`
      SELECT 
        Talent_module,
        COUNT(*) as count
      FROM Upsells 
      WHERE Talent_module IS NOT NULL AND Talent_module != ''
      GROUP BY Talent_module 
      ORDER BY count DESC 
      LIMIT 1
    `);
    
    // Get upsell success rate (percentage of upsells that became leads)
    const [successRate] = await pool.query(`
      SELECT 
        COUNT(*) as total_upsells,
        COUNT(CASE WHEN \`Lead\` = 1 THEN 1 END) as successful_leads
      FROM Upsells 
      WHERE Talent_module IS NOT NULL AND Talent_module != ''
    `);
    
    const upsellSuccessRate = successRate[0].total_upsells > 0 
      ? Math.round((successRate[0].successful_leads / successRate[0].total_upsells) * 100)
      : 0;
    
    // Get co-sell conversion rate (percentage of cosells that became demos)
    const [cosellConversion] = await pool.query(`
      SELECT 
        COUNT(CASE WHEN Cosell = 1 THEN 1 END) as total_cosells,
        COUNT(CASE WHEN Cosell = 1 AND \`Demo\` = 1 THEN 1 END) as converted_cosells
      FROM Upsells 
      WHERE Talent_module IS NOT NULL AND Talent_module != ''
    `);
    
    const cosellConversionRate = cosellConversion[0].total_cosells > 0 
      ? Math.round((cosellConversion[0].converted_cosells / cosellConversion[0].total_cosells) * 100)
      : 0;
    
    res.json({
      totalTalentModulesUpsold: talentModuleCount[0].total_talent_modules_upsold,
      totalCosellLeads: cosellCount[0].total_cosells,
      topPerformingModule: topModule[0]?.Talent_module || 'N/A',
      upsellSuccessRate: upsellSuccessRate,
      cosellConversionRate: cosellConversionRate,
      customerSatisfactionNPS: 9.1 // Fixed NPS score based on customer polling
    });
    
  } catch (err) {
    console.error('Database error fetching Dayforce summary stats:', err);
    res.status(500).json({ message: err.message });
  }
};
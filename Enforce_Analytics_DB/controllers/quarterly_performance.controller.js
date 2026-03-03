const pool = require('../config/db.config');

/**
 * QUARTERLY PERFORMANCE RANKING SYSTEM
 *
 * Purpose: Evaluate consultant performance for quarterly reviews using fair bell curve distribution
 *
 * Metrics (Weighted):
 * 1. Billable Hours (30%) - Average billable hours per week
 * 2. Task Completion (30%) - Number of tasks completed (tickets + Kantata tasks weighted equally)
 * 3. Estimate Accuracy (25%) - How close actual hours are to estimates (prevents "fake work")
 * 4. Efficiency (15%) - Hours per task completed
 *
 * Bell Curve Distribution (Z-score based):
 * - Tier 5 (Exceptional): Z > 1.5 (top ~10%)
 * - Tier 4 (High Performer): 0.5 < Z <= 1.5 (~20%)
 * - Tier 3 (Standard): -0.5 <= Z <= 0.5 (~40%)
 * - Tier 2 (Below Standard): -1.5 <= Z < -0.5 (~20%)
 * - Tier 1 (Needs Improvement): Z < -1.5 (bottom ~10%)
 */

/**
 * Get quarterly date ranges
 * @param {string} year - Year (e.g., "2025")
 * @param {string} quarter - Quarter (e.g., "Q1", "Q2", "Q3", "Q4")
 * @returns {Object} Start and end dates for the quarter
 */
function getQuarterDates(year, quarter) {
  const y = parseInt(year);
  const quarters = {
    'Q1': { start: new Date(y, 0, 1), end: new Date(y, 2, 31, 23, 59, 59) },
    'Q2': { start: new Date(y, 3, 1), end: new Date(y, 5, 30, 23, 59, 59) },
    'Q3': { start: new Date(y, 6, 1), end: new Date(y, 8, 30, 23, 59, 59) },
    'Q4': { start: new Date(y, 9, 1), end: new Date(y, 11, 31, 23, 59, 59) }
  };

  if (!quarters[quarter]) {
    throw new Error(`Invalid quarter: ${quarter}. Use Q1, Q2, Q3, or Q4`);
  }

  return quarters[quarter];
}

/**
 * Calculate consultant performance metrics for a quarter
 * Combines Freshdesk tickets + Kantata tasks + Time entries
 */
async function calculateQuarterlyMetrics(startDate, endDate) {
  console.log(`\n🔄 Calculating quarterly metrics from ${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}`);

  // Get active consultants
  const [activeConsultants] = await pool.query(`
    SELECT consultant_name, email, domain, utilization_percentage
    FROM Consultant_Activity
    WHERE is_active = 1
    ORDER BY consultant_name ASC
  `);

  console.log(`📊 Active consultants: ${activeConsultants.length}`);

  // Get tickets updated in the quarter for better performance
  const [allTickets] = await pool.query(
    `SELECT * FROM All_tickets WHERE Updated_at >= ? AND Updated_at <= ?`,
    [startDate, endDate]
  );

  // Get tasks updated in the quarter for better performance
  const [allTasks] = await pool.query(
    `SELECT * FROM Mavenlink_Tasks WHERE updated_at >= ? AND updated_at <= ?`,
    [startDate, endDate]
  );

  // Get time entries for the quarter (BILLABLE ONLY)
  const [timeEntries] = await pool.query(`
    SELECT * FROM Mavenlink_Time_Entries
    WHERE date_performed >= ? AND date_performed <= ?
      AND billable = 'Yes'
  `, [startDate, endDate]);

  console.log(`📊 Billable time entries in quarter: ${timeEntries.length}`);

  // Initialize consultant metrics
  const consultantMetrics = new Map();

  activeConsultants.forEach(consultant => {
    consultantMetrics.set(consultant.consultant_name, {
      name: consultant.consultant_name,
      email: consultant.email,
      domain: consultant.domain,

      // Task completion metrics
      ticketsClosed: 0,
      tasksCompleted: 0,
      totalItemsCompleted: 0,

      // Hours metrics
      totalBillableHours: 0,
      avgHoursPerWeek: 0,

      // Estimate accuracy metrics
      ticketsWithEstimates: [],
      tasksWithEstimates: [],
      estimateAccuracyScore: 0,
      avgEstimateVariance: 0,

      // Efficiency
      hoursPerItem: 0,

      // Raw data for debugging
      tickets: [],
      tasks: [],
      timeEntriesCount: 0
    });
  });

  // STEP 1: Count tickets closed in quarter
  console.log(`\n📋 STEP 1: Processing Freshdesk Tickets`);

  allTickets.forEach(ticket => {
    if (!ticket.Agent || !consultantMetrics.has(ticket.Agent)) return;

    const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;

    // Ticket was closed during the quarter
    if (ticket.Status === 'Closed' && updatedAt &&
        updatedAt >= startDate && updatedAt <= endDate) {

      const consultant = consultantMetrics.get(ticket.Agent);
      consultant.ticketsClosed++;
      consultant.totalItemsCompleted++;
      consultant.tickets.push(ticket);

      // Track estimate accuracy if both estimate and actual exist
      const estimate = parseFloat(ticket.Hours_Estimate) || null;
      const actual = parseFloat(ticket.Actual_hours) || 0;

      if (estimate !== null && estimate > 0 && actual > 0) {
        consultant.ticketsWithEstimates.push({
          id: ticket.Ticket_id,
          estimate: estimate,
          actual: actual,
          variance: actual - estimate,
          variancePercent: ((actual - estimate) / estimate) * 100
        });
      }
    }
  });

  // STEP 2: Count Kantata tasks completed in quarter (with proportional multi-owner attribution)
  console.log(`\n📋 STEP 2: Processing Kantata Tasks`);

  // First, build a map of task hours by consultant
  const taskHoursByConsultant = new Map(); // task_id -> Map(consultant_name -> hours)

  timeEntries.forEach(entry => {
    if (!entry.task_id || !entry.user_name) return;

    if (!taskHoursByConsultant.has(entry.task_id)) {
      taskHoursByConsultant.set(entry.task_id, new Map());
    }

    const consultantHours = taskHoursByConsultant.get(entry.task_id);
    const currentHours = consultantHours.get(entry.user_name) || 0;
    consultantHours.set(entry.user_name, currentHours + (parseFloat(entry.hours) || 0));
  });

  allTasks.forEach(task => {
    if (!task.Owner) return;

    // Check if task was completed in the quarter
    if (task.Status === 'Completed') {
      const dueDate = task.Due_Date ? new Date(task.Due_Date) : null;

      // If no due date, we can't determine when it was completed - skip
      if (!dueDate) return;

      // Task was completed during the quarter (using due date as proxy)
      if (dueDate >= startDate && dueDate <= endDate) {

        // Handle multi-owner tasks (comma-separated)
        const ownerNames = task.Owner.split(',').map(name => name.trim());

        // Get total hours logged to this task by all consultants in our active list
        const taskHours = taskHoursByConsultant.get(task.Task_id);
        const totalTaskHours = taskHours ?
          Array.from(taskHours.values()).reduce((sum, h) => sum + h, 0) : 0;

        // Distribute credit based on hours worked
        if (taskHours && totalTaskHours > 0) {
          // Proportional attribution based on billable hours logged
          taskHours.forEach((hours, consultantName) => {
            if (!consultantMetrics.has(consultantName)) return;

            const consultant = consultantMetrics.get(consultantName);
            const proportion = hours / totalTaskHours;

            consultant.tasksCompleted += proportion; // Fractional credit!
            consultant.totalItemsCompleted += proportion;

            // Store task with proportion info
            consultant.tasks.push({
              ...task,
              proportionOfWork: proportion,
              hoursWorked: hours,
              totalTaskHours: totalTaskHours,
              isMultiOwner: taskHours.size > 1
            });

            console.log(`  👥 Task ${task.Task_id}: ${consultantName} gets ${(proportion * 100).toFixed(1)}% credit (${hours.toFixed(1)}h / ${totalTaskHours.toFixed(1)}h)`);

            // Track estimate accuracy if both estimate and billable hours exist
            const estimate = parseFloat(task['Task Est. Hours']) || null;
            const actual = parseFloat(task['Billable hours']) || 0;

            if (estimate !== null && estimate > 0 && actual > 0) {
              consultant.tasksWithEstimates.push({
                id: task.Task_id,
                title: task.Task_title,
                estimate: estimate,
                actual: actual,
                variance: actual - estimate,
                variancePercent: ((actual - estimate) / estimate) * 100,
                proportionOfWork: proportion
              });
            }
          });
        } else {
          // Fallback: No time entries, split evenly among listed owners
          const creditPerOwner = 1 / ownerNames.length;

          ownerNames.forEach(ownerName => {
            if (!consultantMetrics.has(ownerName)) return;

            const consultant = consultantMetrics.get(ownerName);
            consultant.tasksCompleted += creditPerOwner;
            consultant.totalItemsCompleted += creditPerOwner;

            consultant.tasks.push({
              ...task,
              proportionOfWork: creditPerOwner,
              hoursWorked: 0,
              totalTaskHours: 0,
              isMultiOwner: ownerNames.length > 1,
              attributionMethod: 'even-split-no-time-entries'
            });

            console.log(`  ⚠️  Task ${task.Task_id}: ${ownerName} gets ${(creditPerOwner * 100).toFixed(1)}% credit (no time entries, split evenly)`);
          });
        }
      }
    }
  });

  // STEP 3: Calculate billable hours from time entries
  console.log(`\n⏰ STEP 3: Processing Time Entries`);

  timeEntries.forEach(entry => {
    if (!entry.user_name || !consultantMetrics.has(entry.user_name)) return;

    const consultant = consultantMetrics.get(entry.user_name);
    const hours = parseFloat(entry.hours) || 0;

    consultant.totalBillableHours += hours;
    consultant.timeEntriesCount++;
  });

  // STEP 4: Calculate derived metrics
  console.log(`\n🧮 STEP 4: Calculating Derived Metrics`);

  // Calculate weeks in quarter
  const quarterLengthMs = endDate - startDate;
  const weeksInQuarter = quarterLengthMs / (1000 * 60 * 60 * 24 * 7);

  consultantMetrics.forEach((consultant, name) => {
    // Average billable hours per week
    consultant.avgHoursPerWeek = weeksInQuarter > 0
      ? parseFloat((consultant.totalBillableHours / weeksInQuarter).toFixed(2))
      : 0;

    // Hours per item completed
    consultant.hoursPerItem = consultant.totalItemsCompleted > 0
      ? parseFloat((consultant.totalBillableHours / consultant.totalItemsCompleted).toFixed(2))
      : 0;

    // Estimate accuracy score (lower variance is better)
    const allEstimates = [
      ...consultant.ticketsWithEstimates,
      ...consultant.tasksWithEstimates
    ];

    if (allEstimates.length > 0) {
      // Calculate average absolute percentage variance
      const totalAbsVariance = allEstimates.reduce((sum, item) => {
        return sum + Math.abs(item.variancePercent);
      }, 0);

      consultant.avgEstimateVariance = parseFloat((totalAbsVariance / allEstimates.length).toFixed(2));

      // Convert to score (0-100, where 100 is perfect estimation)
      // Variance of 0% = 100 points, 100% variance = 0 points
      const maxVariance = 100; // Cap at 100% variance
      const clampedVariance = Math.min(consultant.avgEstimateVariance, maxVariance);
      consultant.estimateAccuracyScore = parseFloat((100 - clampedVariance).toFixed(2));
    } else {
      consultant.avgEstimateVariance = 0;
      consultant.estimateAccuracyScore = 50; // Neutral score if no estimates available
    }
  });

  // Convert to array and remove consultants with no activity
  const metricsArray = Array.from(consultantMetrics.values())
    .filter(c => c.totalItemsCompleted > 0 || c.totalBillableHours > 0);

  console.log(`\n✅ Calculated metrics for ${metricsArray.length} consultants with activity`);

  return metricsArray;
}

/**
 * Calculate Z-score for a value given mean and standard deviation
 */
function calculateZScore(value, mean, stdDev) {
  if (stdDev === 0) return 0;
  return (value - mean) / stdDev;
}

/**
 * Calculate mean and standard deviation for an array of values
 */
function calculateStats(values) {
  if (values.length === 0) return { mean: 0, stdDev: 0 };

  const mean = values.reduce((sum, val) => sum + val, 0) / values.length;

  const variance = values.reduce((sum, val) => {
    return sum + Math.pow(val - mean, 2);
  }, 0) / values.length;

  const stdDev = Math.sqrt(variance);

  return { mean, stdDev };
}

/**
 * Assign tier based on Z-score
 */
function assignTier(zScore) {
  if (zScore > 1.5) return { tier: 5, label: 'Exceptional', color: '#10b981' };
  if (zScore > 0.5) return { tier: 4, label: 'High Performer', color: '#3b82f6' };
  if (zScore >= -0.5) return { tier: 3, label: 'Standard', color: '#6b7280' };
  if (zScore >= -1.5) return { tier: 2, label: 'Below Standard', color: '#f59e0b' };
  return { tier: 1, label: 'Needs Improvement', color: '#ef4444' };
}

/**
 * Calculate bell curve rankings for all consultants
 */
function calculateBellCurveRankings(consultants) {
  console.log(`\n📊 Calculating bell curve rankings for ${consultants.length} consultants`);

  // Extract metric values
  const hoursPerWeekValues = consultants.map(c => c.avgHoursPerWeek);
  const itemsCompletedValues = consultants.map(c => c.totalItemsCompleted);
  const accuracyScores = consultants.map(c => c.estimateAccuracyScore);
  const efficiencyValues = consultants.map(c => c.hoursPerItem);

  // Calculate stats for each metric
  const hoursStats = calculateStats(hoursPerWeekValues);
  const itemsStats = calculateStats(itemsCompletedValues);
  const accuracyStats = calculateStats(accuracyScores);

  // For efficiency (hours per item), LOWER is better, so we invert the Z-score
  const efficiencyStats = calculateStats(efficiencyValues);

  console.log(`📈 Hours/Week: μ=${hoursStats.mean.toFixed(2)}, σ=${hoursStats.stdDev.toFixed(2)}`);
  console.log(`📈 Items: μ=${itemsStats.mean.toFixed(2)}, σ=${itemsStats.stdDev.toFixed(2)}`);
  console.log(`📈 Accuracy: μ=${accuracyStats.mean.toFixed(2)}, σ=${accuracyStats.stdDev.toFixed(2)}`);
  console.log(`📈 Efficiency: μ=${efficiencyStats.mean.toFixed(2)}, σ=${efficiencyStats.stdDev.toFixed(2)}`);

  // Calculate Z-scores and weighted composite scores
  consultants.forEach(consultant => {
    // Calculate individual Z-scores
    const hoursZScore = calculateZScore(consultant.avgHoursPerWeek, hoursStats.mean, hoursStats.stdDev);
    const itemsZScore = calculateZScore(consultant.totalItemsCompleted, itemsStats.mean, itemsStats.stdDev);
    const accuracyZScore = calculateZScore(consultant.estimateAccuracyScore, accuracyStats.mean, accuracyStats.stdDev);

    // Invert efficiency Z-score (lower hours/item is better)
    const efficiencyZScore = -calculateZScore(consultant.hoursPerItem, efficiencyStats.mean, efficiencyStats.stdDev);

    // Weighted composite Z-score
    const compositeZScore = (
      (hoursZScore * 0.30) +      // 30% weight on billable hours
      (itemsZScore * 0.30) +      // 30% weight on task completion
      (accuracyZScore * 0.25) +   // 25% weight on estimate accuracy
      (efficiencyZScore * 0.15)   // 15% weight on efficiency
    );

    // Assign tier
    const tierInfo = assignTier(compositeZScore);

    // Store scores
    consultant.scores = {
      hours: {
        value: consultant.avgHoursPerWeek,
        zScore: parseFloat(hoursZScore.toFixed(3)),
        weight: 0.30
      },
      items: {
        value: consultant.totalItemsCompleted,
        zScore: parseFloat(itemsZScore.toFixed(3)),
        weight: 0.30
      },
      accuracy: {
        value: consultant.estimateAccuracyScore,
        zScore: parseFloat(accuracyZScore.toFixed(3)),
        weight: 0.25
      },
      efficiency: {
        value: consultant.hoursPerItem,
        zScore: parseFloat(efficiencyZScore.toFixed(3)),
        weight: 0.15,
        note: 'Lower is better (inverted Z-score)'
      },
      composite: {
        zScore: parseFloat(compositeZScore.toFixed(3)),
        tier: tierInfo.tier,
        tierLabel: tierInfo.label,
        tierColor: tierInfo.color
      }
    };
  });

  // Sort by composite Z-score (highest first)
  consultants.sort((a, b) => b.scores.composite.zScore - a.scores.composite.zScore);

  // Assign ranks
  consultants.forEach((consultant, index) => {
    consultant.rank = index + 1;
  });

  return consultants;
}

/**
 * Main endpoint: Get quarterly performance rankings
 */
exports.getQuarterlyPerformance = async (req, res) => {
  try {
    const { year = '2025', quarter = 'Q3' } = req.query;

    console.log(`\n🎯 Getting quarterly performance for ${year} ${quarter}`);

    // Get quarter dates
    const { start, end } = getQuarterDates(year, quarter);

    // Calculate metrics
    const consultants = await calculateQuarterlyMetrics(start, end);

    // Apply bell curve rankings
    const rankedConsultants = calculateBellCurveRankings(consultants);

    // Calculate tier distribution
    const tierDistribution = {
      tier5: rankedConsultants.filter(c => c.scores.composite.tier === 5).length,
      tier4: rankedConsultants.filter(c => c.scores.composite.tier === 4).length,
      tier3: rankedConsultants.filter(c => c.scores.composite.tier === 3).length,
      tier2: rankedConsultants.filter(c => c.scores.composite.tier === 2).length,
      tier1: rankedConsultants.filter(c => c.scores.composite.tier === 1).length,
    };

    res.json({
      success: true,
      period: {
        year,
        quarter,
        startDate: start.toISOString().split('T')[0],
        endDate: end.toISOString().split('T')[0]
      },
      summary: {
        totalConsultants: rankedConsultants.length,
        avgHoursPerWeek: parseFloat((rankedConsultants.reduce((sum, c) => sum + c.avgHoursPerWeek, 0) / rankedConsultants.length).toFixed(2)),
        totalItemsCompleted: rankedConsultants.reduce((sum, c) => sum + c.totalItemsCompleted, 0),
        avgEstimateAccuracy: parseFloat((rankedConsultants.reduce((sum, c) => sum + c.estimateAccuracyScore, 0) / rankedConsultants.length).toFixed(2)),
        tierDistribution
      },
      consultants: rankedConsultants,
      methodology: {
        description: 'Bell curve ranking using Z-scores across 4 weighted metrics',
        weights: {
          billableHours: '30% - Average billable hours per week',
          taskCompletion: '30% - Total items completed (tickets + tasks)',
          estimateAccuracy: '25% - Estimate vs actual variance (lower is better)',
          efficiency: '15% - Hours per item (lower is better)'
        },
        tiers: {
          tier5: 'Exceptional (Z > 1.5, ~10%)',
          tier4: 'High Performer (0.5 < Z <= 1.5, ~20%)',
          tier3: 'Standard (-0.5 <= Z <= 0.5, ~40%)',
          tier2: 'Below Standard (-1.5 <= Z < -0.5, ~20%)',
          tier1: 'Needs Improvement (Z < -1.5, ~10%)'
        }
      }
    });

  } catch (err) {
    console.error('❌ Error in getQuarterlyPerformance:', err);
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
};

/**
 * Get individual consultant's quarterly performance details
 */
exports.getConsultantQuarterlyDetails = async (req, res) => {
  try {
    const { name } = req.params;
    const { year = '2025', quarter = 'Q3' } = req.query;

    console.log(`\n👤 Getting quarterly details for ${name} (${year} ${quarter})`);

    // Get quarter dates
    const { start, end } = getQuarterDates(year, quarter);

    // Calculate all metrics
    const consultants = await calculateQuarterlyMetrics(start, end);

    // Find specific consultant
    const consultant = consultants.find(c => c.name === name);

    if (!consultant) {
      return res.status(404).json({
        success: false,
        message: `Consultant "${name}" not found or had no activity in ${year} ${quarter}`
      });
    }

    // Apply rankings to get peer comparison
    const rankedConsultants = calculateBellCurveRankings(consultants);
    const rankedConsultant = rankedConsultants.find(c => c.name === name);

    // Get detailed time entries for this consultant
    const [timeEntriesDetailed] = await pool.query(`
      SELECT
        date_performed,
        hours,
        project_name,
        task_name,
        notes,
        billable
      FROM Mavenlink_Time_Entries
      WHERE user_name = ?
        AND date_performed >= ?
        AND date_performed <= ?
      ORDER BY date_performed DESC
    `, [name, start, end]);

    res.json({
      success: true,
      period: {
        year,
        quarter,
        startDate: start.toISOString().split('T')[0],
        endDate: end.toISOString().split('T')[0]
      },
      consultant: rankedConsultant,
      peerComparison: {
        rank: rankedConsultant.rank,
        totalConsultants: rankedConsultants.length,
        percentile: parseFloat((((rankedConsultants.length - rankedConsultant.rank + 1) / rankedConsultants.length) * 100).toFixed(1))
      },
      detailedBreakdown: {
        tickets: rankedConsultant.tickets || [],
        tasks: rankedConsultant.tasks || [],
        timeEntries: timeEntriesDetailed,
        summary: {
          totalTickets: rankedConsultant.ticketsClosed,
          totalTasks: rankedConsultant.tasksCompleted,
          totalTimeEntries: timeEntriesDetailed.length,
          totalBillableHours: rankedConsultant.totalBillableHours,
          avgHoursPerWeek: rankedConsultant.avgHoursPerWeek
        }
      }
    });

  } catch (err) {
    console.error('❌ Error in getConsultantQuarterlyDetails:', err);
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
};

module.exports = exports;

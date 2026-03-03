const mysql = require('mysql2/promise');
require('dotenv').config();
const ticketAllocation = require('./ticket_proportional_allocation');
const contractAllocation = require('./ticket_contract_allocation');

// Create database pools directly in controller to avoid import issues
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 20,
  queueLimit: 0
});

const vipTrackingPool = mysql.createPool({
  host: process.env.VIP_DB_HOST || process.env.DB_HOST,
  user: process.env.VIP_DB_USER || process.env.DB_USER,
  password: process.env.VIP_DB_PASSWORD || process.env.DB_PASSWORD,
  database: 'VIP_Tracking',
  port: process.env.VIP_DB_PORT || process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

console.log('🔧 SIMPLE Controller: Database pools created');

/**
 * Calculate working days (Monday-Friday) in a given month
 * Per Project_Plan: Available = (Consultants) × (8 hours/day) × (Working days in month) × 1.00
 */
function getWorkingDaysInMonth(year, month) {
  const daysInMonth = new Date(year, month, 0).getDate();
  let workingDays = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(year, month - 1, day);
    const dayOfWeek = date.getDay();
    // Monday = 1, Friday = 5
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      workingDays++;
    }
  }
  return workingDays;
}

class CapacityController {

  // Simple working VIP metrics endpoint
  static async getClaudeVipMetricsFixed(req, res) {
    console.log('🚀 SIMPLE VIP METRICS - WORKING VERSION');
    console.log('Query params:', req.query);

    try {
      const { month, days, workableOnly, unworkableOnly } = req.query;
      const targetMonth = month || new Date().toISOString().slice(0, 7);
      const [targetYear, targetMonthNum] = targetMonth.split('-').map(Number);
      const timeHorizonDays = parseInt(days) || 30; // Default to 30 days if not specified
      const isWorkableOnly = workableOnly === 'true';
      const isUnworkableOnly = unworkableOnly === 'true';

      console.log(`⏰ Time Horizon: ${timeHorizonDays} days from today`);
      const filterLabel = isWorkableOnly ? 'Workable Only' : isUnworkableOnly ? 'Unworkable Only' : 'All Work';
      console.log(`🔧 Work Filter: ${filterLabel}`);

      // Calculate working days for this month (Monday-Friday only)
      const workingDaysInMonth = getWorkingDaysInMonth(targetYear, targetMonthNum);
      const standardCapacityPerConsultant = workingDaysInMonth * 8; // 8 hours per working day
      const billableCapacityPerConsultant = Math.round(standardCapacityPerConsultant * 1.00); // 100% availability target

      console.log(`📅 ${targetMonth}: ${workingDaysInMonth} working days → ${standardCapacityPerConsultant}h standard, ${billableCapacityPerConsultant}h billable (100%)`);

      // Determine if this is a past month (for showing actual vs expected)
      const currentMonth = new Date().toISOString().slice(0, 7);
      const isPastMonth = targetMonth < currentMonth;
      const isFutureMonth = targetMonth > currentMonth;

      console.log(`🔍 Getting capacity metrics for ${targetMonth}${isPastMonth ? ' (PAST MONTH - will show actuals)' : isFutureMonth ? ' (FUTURE MONTH - using current month projections)' : ''}`);

      // Domain normalization function - keep Data and Integrations separate
      function normalizeDomain(domain) {
        if (!domain) return 'Unassigned';
        // Map Carrier Feeds and Integration (singular) to Integrations
        if (domain === 'Carrier Feeds' || domain === 'Integration') {
          return 'Integrations';
        }
        // Merge GL with General Ledger
        if (domain === 'GL') {
          return 'General Ledger';
        }
        // Rename "General" to avoid confusion with "General Ledger"
        if (domain === 'General') {
          return 'Core HR';
        }
        // Merge PM with Project Management
        if (domain === 'PM') {
          return 'Project Management';
        }
        return domain;
      }

      // Parse domain from task_name (same function as utilization-projected for consistency)
      function parseDomain(taskName) {
        if (!taskName) return null;
        const normalized = taskName.toUpperCase();

        if (normalized.includes('BENEFIT')) return 'Benefits';
        if (normalized.includes('PAYROLL') || normalized.includes('PR-')) return 'Payroll';
        if (normalized.includes('WFM') || normalized.includes('WORKFORCE')) return 'WFM';
        if (normalized.includes('INTEGRATION') || normalized.includes('API') || normalized.includes('CARRIER')) return 'Integrations';
        if (normalized.includes('REPORT')) return 'Reporting';
        if (normalized.includes('DATA')) return 'Data';
        if (normalized.includes('GL') || normalized.includes('GENERAL LEDGER')) return 'General Ledger';
        if (normalized.includes('ACA') || normalized.includes('AFFORD')) return 'ACA';
        if (normalized.includes('TALENT') || normalized.includes('RECRUIT') || normalized.includes('HIRING')) return 'Talent';
        if (normalized.includes('CORE HR') || normalized.includes('CORE-HR') || normalized.includes('HR ')) return 'Core HR';
        if (normalized.includes('PROJECT') || normalized.includes('PM ') || normalized.includes('MANAGEMENT')) return 'Project Management';
        if (normalized.includes('ADMIN')) return 'Administrative';

        return null;
      }

      // 1. Get VIP expected hours by domain from time entries
      console.log('📊 Querying VIP expected hours by domain (from time entries)...');
      const [vipMonthlyResults] = await pool.query('CALL CalculateVIPExpectedHoursByDomain()');
      const vipMonthlyData = vipMonthlyResults[0];

      // Process monthly data to calculate expected hours using weighted formula
      // Expected = (LastMonth × 40%) + (Avg3Month × 30%) + (Max3Month × 30%)
      const domainTimeSeries = {};
      vipMonthlyData.forEach(row => {
        const normalizedDomain = normalizeDomain(row.domain);
        if (normalizedDomain && normalizedDomain !== null) {
          if (!domainTimeSeries[normalizedDomain]) {
            domainTimeSeries[normalizedDomain] = [];
          }
          domainTimeSeries[normalizedDomain].push({
            month: row.month,
            hours: parseFloat(row.total_hours)
          });
        }
      });

      const domainDataEnriched = [];
      Object.keys(domainTimeSeries).sort().forEach(domain => {
        const data = domainTimeSeries[domain].sort((a, b) => b.month.localeCompare(a.month));

        if (data.length < 3) {
          console.log(`⚠️  ${domain}: Insufficient data (${data.length} months), skipping`);
          return;
        }

        const recent3 = data.slice(0, 3);
        const lastMonth = recent3[0].hours;
        const avg3Month = recent3.reduce((sum, d) => sum + d.hours, 0) / 3;
        const max3Month = Math.max(...recent3.map(d => d.hours));
        const expectedHours = (lastMonth * 0.4) + (avg3Month * 0.3) + (max3Month * 0.3);

        // Calculate percentage based on total expected VIP hours
        const totalExpectedHours = Object.keys(domainTimeSeries)
          .filter(d => domainTimeSeries[d].length >= 3)
          .reduce((sum, d) => {
            const data = domainTimeSeries[d].sort((a, b) => b.month.localeCompare(a.month));
            const recent3 = data.slice(0, 3);
            const last = recent3[0].hours;
            const avg3 = recent3.reduce((sum, d) => sum + d.hours, 0) / 3;
            const max3 = Math.max(...recent3.map(d => d.hours));
            return sum + ((last * 0.4) + (avg3 * 0.3) + (max3 * 0.3));
          }, 0);

        const percentage = (expectedHours / totalExpectedHours) * 100;

        domainDataEnriched.push({
          domain: domain,
          ticket_count: 0, // Not using ticket count anymore
          total_actual_hours: lastMonth,
          percentage: percentage,
          stats: {
            last_month_hours: lastMonth,
            avg_3_month_hours: avg3Month,
            max_3_month_hours: max3Month,
            expected_hours: expectedHours,
            months_tracked: data.length
          }
        });
      });

      console.log(`✅ Got ${domainDataEnriched.length} domains with VIP expected hours`);

      // For future months without historical data, use current month's expected values
      let currentMonthExpectedValues = null;
      if (isFutureMonth) {
        console.log(`📊 Fetching current month (${currentMonth}) expected values for future month projection...`);
        const [currentMonthResults] = await pool.query('CALL CalculateVIPExpectedHoursByDomain()');
        const currentMonthData = currentMonthResults[0];

        const currentMonthTimeSeries = {};
        currentMonthData.forEach(row => {
          const normalizedDomain = normalizeDomain(row.domain);
          if (normalizedDomain) {
            if (!currentMonthTimeSeries[normalizedDomain]) {
              currentMonthTimeSeries[normalizedDomain] = [];
            }
            currentMonthTimeSeries[normalizedDomain].push({
              month: row.month,
              hours: parseFloat(row.total_hours)
            });
          }
        });

        currentMonthExpectedValues = {};
        Object.keys(currentMonthTimeSeries).forEach(domain => {
          const data = currentMonthTimeSeries[domain].sort((a, b) => b.month.localeCompare(a.month));
          if (data.length >= 3) {
            const recent3 = data.slice(0, 3);
            const lastMonth = recent3[0].hours;
            const avg3Month = recent3.reduce((sum, d) => sum + d.hours, 0) / 3;
            const max3Month = Math.max(...recent3.map(d => d.hours));
            currentMonthExpectedValues[domain] = (lastMonth * 0.4) + (avg3Month * 0.3) + (max3Month * 0.3);
          }
        });

        console.log(`✅ Stored ${Object.keys(currentMonthExpectedValues).length} domain expected values from current month`);
      }

      // Add domains from Consultant_Activity that don't have VIP time entries yet
      // This ensures all active domains show up even if they have 0 VIP hours
      const [allActiveDomains] = await pool.query(`
        SELECT DISTINCT domain
        FROM Consultant_Activity
        WHERE is_active = 1
        AND domain IS NOT NULL
        AND domain != ''
      `);

      allActiveDomains.forEach(row => {
        const normalizedDomain = normalizeDomain(row.domain);
        if (normalizedDomain && normalizedDomain !== null) {
          // Check if this domain already exists in domainDataEnriched
          const exists = domainDataEnriched.find(d => d.domain === normalizedDomain);
          if (!exists) {
            console.log(`⚠️  Adding domain "${normalizedDomain}" with 0 VIP hours (has consultants but no VIP time entries)`);
            domainDataEnriched.push({
              domain: normalizedDomain,
              ticket_count: 0,
              total_actual_hours: 0,
              percentage: 0, // Will get a fair share based on consultants
              stats: null // No historical data yet
            });
          }
        }
      });

      console.log(`✅ Total domains including those without VIP history: ${domainDataEnriched.length}`);

      // 1b. If past month, get ACTUAL hours for comparison
      let actualVipHoursByDomain = {};
      let actualTaskHoursByDomain = {};

      if (isPastMonth) {
        console.log(`📊 Getting ACTUAL hours for ${targetMonth} (past month)...`);

        // Get actual VIP ticket hours for the target month
        const [actualVipResults] = await pool.query(`
          SELECT
            domain,
            SUM(hours) as actual_hours
          FROM (
            SELECT
              COALESCE(
                ca.domain,
                CASE
                  WHEN LOWER(mte.task_name) LIKE '%wfm%' OR LOWER(mte.task_name) LIKE '%workforce%' THEN 'WFM'
                  WHEN LOWER(mte.task_name) LIKE '%reporting%' OR LOWER(mte.task_name) LIKE '%report%' THEN 'Reporting'
                  WHEN LOWER(mte.task_name) LIKE '%payroll%' OR LOWER(mte.task_name) LIKE '%pay %' THEN 'Payroll'
                  WHEN LOWER(mte.task_name) LIKE '%benefit%' OR LOWER(mte.task_name) LIKE '%enrollment%' THEN 'Benefits'
                  WHEN LOWER(mte.task_name) LIKE '%talent%' OR LOWER(mte.task_name) LIKE '%recruiting%' THEN 'Talent'
                  WHEN LOWER(mte.task_name) LIKE '%core hr%' OR LOWER(mte.task_name) LIKE '%hr %' THEN 'Core HR'
                  WHEN LOWER(mte.task_name) LIKE '%integration%' OR LOWER(mte.task_name) LIKE '%api%' THEN 'Integrations'
                  WHEN LOWER(mte.task_name) LIKE '%data%' THEN 'Data'
                  WHEN LOWER(mte.task_name) LIKE '%gl %' OR LOWER(mte.task_name) LIKE '%general ledger%' THEN 'General Ledger'
                  WHEN LOWER(mte.task_name) LIKE '%carrier%' OR LOWER(mte.task_name) LIKE '%cf %' THEN 'Integrations'
                  ELSE 'Other'
                END
              ) as domain,
              mte.hours
            FROM Mavenlink_Time_Entries mte
            LEFT JOIN Consultant_Activity ca ON mte.user_name COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
            WHERE (mte.project_name LIKE '%VIP%' OR mte.project_name LIKE '%TAM%' OR mte.project_name LIKE '%Technical Account%')
            AND DATE_FORMAT(mte.date_performed, '%Y-%m') = ?
          ) as derived
          GROUP BY domain
        `, [targetMonth]);

        actualVipResults.forEach(row => {
          const normalizedDomain = normalizeDomain(row.domain);
          if (normalizedDomain && normalizedDomain !== null) {
            actualVipHoursByDomain[normalizedDomain] = (actualVipHoursByDomain[normalizedDomain] || 0) + parseFloat(row.actual_hours);
          }
        });

        // Get actual task hours for the target month
        const [actualTaskResults] = await pool.query(`
          SELECT
            COALESCE(ca.domain, 'Unassigned') as domain,
            SUM(mte.hours) as actual_hours
          FROM Mavenlink_Time_Entries mte
          LEFT JOIN Consultant_Activity ca ON mte.user_name COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE (mte.business_group IS NULL OR mte.business_group NOT IN ('VIP', 'MAS'))
          AND DATE_FORMAT(mte.date_performed, '%Y-%m') = ?
          GROUP BY domain
        `, [targetMonth]);

        actualTaskResults.forEach(row => {
          const normalizedDomain = normalizeDomain(row.domain);
          if (normalizedDomain && normalizedDomain !== null) {
            actualTaskHoursByDomain[normalizedDomain] = (actualTaskHoursByDomain[normalizedDomain] || 0) + parseFloat(row.actual_hours);
          }
        });

        console.log(`✅ Got actual hours for ${targetMonth}: VIP=${Math.round(Object.values(actualVipHoursByDomain).reduce((a,b) => a+b, 0))}h, Tasks=${Math.round(Object.values(actualTaskHoursByDomain).reduce((a,b) => a+b, 0))}h`);
      }

      // 1d. Get open ticket counts and hours remaining per DOMAIN (same pattern as consultants)
      console.log('🎫 Getting open ticket counts and hours remaining per domain...');

      // Define ticket status exclusions/inclusions based on work filter
      const unworkableTicketStatuses = ['Pending Meeting', 'Waiting on Third Party', 'On Hold', 'Contract Hold', 'Future Start', 'Waiting on Customer', 'Unresponsive', 'Completed'];
      let excludedTicketStatusesDomain, includedTicketStatusesDomain;

      console.log(`🔍 Filter values - workableOnly: ${workableOnly}, unworkableOnly: ${unworkableOnly}`);
      console.log(`🔍 Filter booleans - isWorkableOnly: ${isWorkableOnly}, isUnworkableOnly: ${isUnworkableOnly}`);

      if (isUnworkableOnly) {
        // Unworkable Only: ONLY show these statuses
        console.log('🔍 Using UNWORKABLE filter');
        includedTicketStatusesDomain = unworkableTicketStatuses;
        excludedTicketStatusesDomain = [];
      } else if (isWorkableOnly) {
        // Workable Only: exclude unworkable statuses + Closed
        console.log('🔍 Using WORKABLE filter');
        excludedTicketStatusesDomain = ['Closed', ...unworkableTicketStatuses];
        includedTicketStatusesDomain = null;
      } else {
        // All Work: only exclude Closed
        console.log('🔍 Using ALL WORK filter');
        excludedTicketStatusesDomain = ['Closed'];
        includedTicketStatusesDomain = null;
      }

      // Build query based on filter type
      let domainTicketQuery, domainTicketParams;

      if (isUnworkableOnly) {
        // Unworkable Only: use IN clause for included statuses
        const ticketStatusPlaceholdersDomain = includedTicketStatusesDomain.map(() => '?').join(', ');
        domainTicketQuery = `
          SELECT
            at.Type as domain_name,
            COUNT(*) as open_ticket_count,
            SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as total_hours_remaining
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status IN (${ticketStatusPlaceholdersDomain})
          AND at.deleted_at IS NULL
          AND at.Type IS NOT NULL
          AND at.Type != ''
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          GROUP BY at.Type
        `;
        domainTicketParams = includedTicketStatusesDomain;
      } else {
        // All Work or Workable Only: use NOT IN clause for excluded statuses
        const ticketStatusPlaceholdersDomain = excludedTicketStatusesDomain.map(() => '?').join(', ');
        domainTicketQuery = `
          SELECT
            at.Type as domain_name,
            COUNT(*) as open_ticket_count,
            SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as total_hours_remaining
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status NOT IN (${ticketStatusPlaceholdersDomain})
          AND at.deleted_at IS NULL
          AND at.Type IS NOT NULL
          AND at.Type != ''
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          GROUP BY at.Type
        `;
        domainTicketParams = excludedTicketStatusesDomain;
      }

      const [domainTicketStats] = await pool.query(domainTicketQuery, domainTicketParams);

      console.log(`🔍 Domain ticket query returned ${domainTicketStats.length} domains with tickets`);
      console.log(`🔍 Total domain tickets (from query): ${domainTicketStats.reduce((sum, d) => sum + parseInt(d.open_ticket_count), 0)}, Total hours: ${domainTicketStats.reduce((sum, d) => sum + parseFloat(d.total_hours_remaining), 0).toFixed(1)}h`);

      // Build lookup for open ticket stats per domain (same pattern as consultants)
      const domainOpenTickets = {};
      domainTicketStats.forEach(row => {
        const domain = normalizeDomain(row.domain_name);
        if (domain) {
          domainOpenTickets[domain] = {
            count: parseInt(row.open_ticket_count) || 0,
            hoursRemaining: parseFloat(row.total_hours_remaining) || 0
          };
        }
      });

      console.log(`✅ Got open ticket stats for ${domainTicketStats.length} domains`);

      // 1c. Get historical VIP/MAS hours by domain (from January 2025 to current month, expanding window)
      // Using SAME query approach as utilization-projected endpoint for consistency
      // Key differences from old approach:
      // - Uses business_group IN ('VIP', 'MAS') instead of project_name LIKE '%VIP%'
      // - Excludes current incomplete month
      // - Parses domain from task_name using parseDomain function
      // - FIXED START DATE: January 1, 2025 (expanding window, not rolling 12 months)
      console.log('📊 Getting historical VIP/MAS hours by domain (from Jan 2025, excluding current month)...');

      // FIXED START DATE: January 1, 2025 - this creates an expanding window
      // As time passes, more months of data will be included
      const timeEntryLookbackDate = new Date('2025-01-01');

      // Calculate first day of current month to exclude incomplete month data
      const currentMonthStart = new Date();
      currentMonthStart.setDate(1);
      currentMonthStart.setHours(0, 0, 0, 0);

      console.log(`📅 Time entries filtered: ${timeEntryLookbackDate.toISOString().slice(0, 10)} to ${currentMonthStart.toISOString().slice(0, 10)} (excluding current month, FIXED start: Jan 2025)`);

      const [historicalVipHoursRaw] = await pool.query(`
        SELECT
          user_name,
          task_name,
          hours,
          date_performed,
          business_group
        FROM Mavenlink_Time_Entries
        WHERE business_group IN ('VIP', 'MAS')
          AND task_name IS NOT NULL
          AND task_name != ''
          AND hours > 0
          AND date_performed >= ?
          AND date_performed < ?
        ORDER BY date_performed ASC
      `, [timeEntryLookbackDate, currentMonthStart]);

      console.log(`Found ${historicalVipHoursRaw.length} VIP/MAS time entries in lookback period`);

      // Group hours by domain AND by consultant using parseDomain function (same as utilization-projected)
      const domainHistoricalVipTotals = {};
      const consultantHistoricalVipTotals = {}; // NEW: Track by consultant for historical contribution allocation
      let totalVipMasHours = 0;

      historicalVipHoursRaw.forEach(entry => {
        const domain = parseDomain(entry.task_name);
        const normalizedDomain = normalizeDomain(domain);
        const consultant = entry.user_name;
        const hours = parseFloat(entry.hours) || 0;

        // Track domain hours (skip unassigned)
        if (normalizedDomain && normalizedDomain !== 'Unassigned') {
          domainHistoricalVipTotals[normalizedDomain] = (domainHistoricalVipTotals[normalizedDomain] || 0) + hours;
        }

        // Track consultant hours (include all consultants with VIP/MAS entries)
        if (consultant) {
          consultantHistoricalVipTotals[consultant] = (consultantHistoricalVipTotals[consultant] || 0) + hours;
        }

        totalVipMasHours += hours;
      });

      // Log domain distribution (matching utilization-projected format)
      console.log('📊 Domain distribution from VIP/MAS time entries:');
      Object.keys(domainHistoricalVipTotals).forEach(domain => {
        const hours = domainHistoricalVipTotals[domain];
        const percentage = totalVipMasHours > 0 ? (hours / totalVipMasHours * 100).toFixed(1) : 0;
        console.log(`  ${domain}: ${percentage}% (${hours.toFixed(1)}h)`);
      });

      // Log consultant distribution
      console.log('👥 Consultant distribution from VIP/MAS time entries:');
      const sortedConsultants = Object.entries(consultantHistoricalVipTotals)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10); // Top 10 for logging
      sortedConsultants.forEach(([consultant, hours]) => {
        const percentage = totalVipMasHours > 0 ? (hours / totalVipMasHours * 100).toFixed(1) : 0;
        console.log(`  ${consultant}: ${percentage}% (${hours.toFixed(1)}h)`);
      });
      if (Object.keys(consultantHistoricalVipTotals).length > 10) {
        console.log(`  ... and ${Object.keys(consultantHistoricalVipTotals).length - 10} more consultants`);
      }

      console.log(`✅ Got historical VIP/MAS hours for ${Object.keys(domainHistoricalVipTotals).length} domains and ${Object.keys(consultantHistoricalVipTotals).length} consultants (total: ${totalVipMasHours.toFixed(1)}h)`);

      // 1b. Get consultant primary domains for task assignment (tasks without domains will use consultant's primary)
      console.log('👥 Getting consultant primary domains...');
      const [consultantDomainsForTasks] = await pool.query(`
        SELECT consultant_name, domain
        FROM Consultant_Activity
        WHERE is_active = 1
      `);

      const consultantPrimaryDomain = {};
      consultantDomainsForTasks.forEach(ca => {
        const normalizedDomain = normalizeDomain(ca.domain);
        if (normalizedDomain) {
          consultantPrimaryDomain[ca.consultant_name] = normalizedDomain;
        }
      });
      console.log(`✅ Got primary domains for ${Object.keys(consultantPrimaryDomain).length} consultants`);

      // 2. Get ALL tasks for proportional allocation based on time horizon
      // IMPORTANT: Only include tasks with ALL required fields filled in for data integrity
      // TIME HORIZON LOGIC:
      // - Due date must be in the future (> today)
      // - Start date must be within horizon OR before today (to capture ongoing work)
      const today = new Date();
      today.setHours(0, 0, 0, 0); // Normalize to start of day
      const horizonEndDate = new Date(today);
      horizonEndDate.setDate(horizonEndDate.getDate() + timeHorizonDays);

      const todayStr = today.toISOString().split('T')[0];
      const horizonEndStr = horizonEndDate.toISOString().split('T')[0];

      // Define ticket status exclusions/inclusions for workable filter (used throughout the function)
      let excludedTicketStatuses, includedTicketStatuses;

      if (isUnworkableOnly) {
        // Unworkable Only: ONLY show these statuses
        includedTicketStatuses = unworkableTicketStatuses;
        excludedTicketStatuses = [];
      } else if (isWorkableOnly) {
        // Workable Only: exclude unworkable statuses + Closed
        excludedTicketStatuses = ['Closed', ...unworkableTicketStatuses];
        includedTicketStatuses = null;
      } else {
        // All Work: only exclude Closed
        excludedTicketStatuses = ['Closed'];
        includedTicketStatuses = null;
      }

      // Names are now standardized across all systems
      const nameAliasesReverse = {};

      console.log(`📅 Querying tasks within time horizon: ${todayStr} to ${horizonEndStr} (${timeHorizonDays} days)`);

      // First, check for tasks with missing data to diagnose issues
      const [incompleteTasks] = await pool.query(`
        SELECT
          mt.Owner,
          COUNT(*) as task_count,
          SUM(CASE WHEN mt.Start_Date IS NULL OR mt.Start_Date = '' THEN 1 ELSE 0 END) as missing_start_date,
          SUM(CASE WHEN mt.Due_Date IS NULL OR mt.Due_Date = '' THEN 1 ELSE 0 END) as missing_due_date,
          SUM(CASE WHEN mt.Domain IS NULL OR mt.Domain = '' THEN 1 ELSE 0 END) as missing_domain,
          SUM(CASE WHEN mt.\`Task Est. Hours\` IS NULL OR mt.\`Task Est. Hours\` = '' OR mt.\`Task Est. Hours\` <= 0 THEN 1 ELSE 0 END) as missing_hours
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        WHERE mt.Owner IS NOT NULL
        AND mt.Owner != ''
        AND LOWER(mt.Status) NOT IN ('complete', 'done', 'completed', 'closed')
        AND ph.is_active = 1
        AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
        GROUP BY mt.Owner
        HAVING missing_start_date > 0 OR missing_due_date > 0 OR missing_domain > 0 OR missing_hours > 0
      `);

      if (incompleteTasks.length > 0) {
        console.log(`⚠️  WARNING: Found ${incompleteTasks.length} consultants with incomplete task data:`);
        incompleteTasks.forEach(row => {
          console.log(`   ${row.Owner}: ${row.task_count} tasks (Missing: Start=${row.missing_start_date}, Due=${row.missing_due_date}, Domain=${row.missing_domain}, Hours=${row.missing_hours})`);
        });
      }

      // Use EXACT same query logic as validation page to ensure consistency
      // Task must have Due_Date > today (due after today, has remaining work) AND Start_Date <= horizon end (starts within planning window)

      // Define task status exclusions/inclusions for workable filter (for task hours query)
      const unworkableTaskStatuses = ['needs info', 'unresponsive customer', 'on hold'];
      let excludedTaskStatusesHours, includedTaskStatusesHours, taskStatusConditionsHours;

      if (isUnworkableOnly) {
        // Unworkable Only: ONLY show these statuses
        includedTaskStatusesHours = unworkableTaskStatuses;
        taskStatusConditionsHours = includedTaskStatusesHours.map(() => 'LOWER(mt.Status) = ?').join(' OR ');
        taskStatusConditionsHours = `(${taskStatusConditionsHours})`;
      } else if (isWorkableOnly) {
        // Workable Only: exclude unworkable statuses + completed statuses
        excludedTaskStatusesHours = ['complete', 'done', 'completed', 'closed', ...unworkableTaskStatuses];
        taskStatusConditionsHours = excludedTaskStatusesHours.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
        includedTaskStatusesHours = null;
      } else {
        // All Work: only exclude completed statuses
        excludedTaskStatusesHours = ['complete', 'done', 'completed', 'closed'];
        taskStatusConditionsHours = excludedTaskStatusesHours.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
        includedTaskStatusesHours = null;
      }

      const [rawTasks] = await pool.query(`
        SELECT
          mt.Owner as owner_field,
          mt.Start_Date,
          mt.Due_Date,
          mt.Domain,
          CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
          'regular' as task_type
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        LEFT JOIN Consultant_Activity ca ON
          mt.Owner COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE mt.Owner IS NOT NULL
        AND mt.Owner != ''
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND ${taskStatusConditionsHours}
        AND ph.is_active = 1
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
        AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
      `, [...(isUnworkableOnly ? includedTaskStatusesHours : excludedTaskStatusesHours), todayStr, horizonEndStr]);
      console.log(`✅ Got ${rawTasks.length} regular tasks for monthly allocation calculation`);

      // PIPELINE PROJECTS: Query projection tasks that don't require owners
      // These are forecast/projection projects that should be attributed to domains regardless of ownership
      // Projects with status = 'Pipeline' in Project_hours are treated as projection tasks
      const [pipelineTasks] = await pool.query(`
        SELECT
          mt.Owner as owner_field,
          mt.Start_Date,
          mt.Due_Date,
          mt.Domain,
          mt.\`Project Name\` as project_name,
          CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
          'pipeline' as task_type
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        WHERE ph.status = 'Pipeline'
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND mt.Domain IS NOT NULL
        AND mt.Domain != ''
        AND ${taskStatusConditionsHours}
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
      `, [...(isUnworkableOnly ? includedTaskStatusesHours : excludedTaskStatusesHours), todayStr, horizonEndStr]);
      console.log(`✅ Got ${pipelineTasks.length} pipeline/projection tasks (domain-attributed, no owner required)`);

      if (pipelineTasks.length > 0) {
        // Group by project for logging
        const projectCounts = {};
        pipelineTasks.forEach(t => {
          projectCounts[t.project_name] = (projectCounts[t.project_name] || 0) + 1;
        });
        console.log('📊 Pipeline tasks by project:', Object.entries(projectCounts).map(([name, count]) => `${name}: ${count}`).join(', '));
      }

      // Log sample of raw tasks to see domains
      if (rawTasks.length > 0) {
        console.log('🔍 Sample raw tasks:', rawTasks.slice(0, 5).map(t => ({
          owner: t.owner_field,
          domain: t.Domain,
          remaining_hours: t.remaining_hours,
          hasStartDate: !!t.Start_Date,
          hasDueDate: !!t.Due_Date
        })));
      }

      // Names are now standardized across all systems
      const nameAliases = {};

      // Split multi-owner tasks and distribute hours evenly
      const allTasks = [];
      rawTasks.forEach(task => {
        // Split owner field by comma to handle multiple owners
        const owners = task.owner_field.split(',').map(name => name.trim());
        const ownerCount = owners.length;

        // Create a separate task entry for each owner with split hours
        owners.forEach(ownerName => {
          // Normalize "Waiting for Assignment" variations to consistent format
          let normalizedName = nameAliases[ownerName] || ownerName;
          if (normalizedName.toLowerCase() === 'waiting for assignment') {
            normalizedName = 'Waiting For Assignment';
          }

          // Split hours evenly among all owners
          const splitEstimatedHours = parseFloat(task.estimated_hours) / ownerCount;
          const splitActualHours = parseFloat(task.actual_hours) / ownerCount;
          const splitRemainingHours = parseFloat(task.remaining_hours) / ownerCount;

          allTasks.push({
            consultant: normalizedName,
            Start_Date: task.Start_Date,
            Due_Date: task.Due_Date,
            Domain: task.Domain, // Preserve original domain field
            estimated_hours: splitEstimatedHours,
            actual_hours: splitActualHours,
            remaining_hours: splitRemainingHours,
            is_part_owner: ownerCount > 1,
            owner_count: ownerCount,
            original_owner_field: task.owner_field,
            task_type: 'regular'
          });

          if (ownerCount > 1) {
            console.log(`👥 Split task "${task.owner_field}" → ${normalizedName} gets ${splitRemainingHours.toFixed(1)}h (1/${ownerCount} of ${task.remaining_hours}h)`);
          } else if (nameAliases[ownerName]) {
            console.log(`🔄 Mapping "${ownerName}" → "${normalizedName}"`);
          }
        });
      });

      // Add pipeline/projection tasks - these are domain-attributed without requiring individual owners
      // They will be included in domain totals but not assigned to specific consultants
      pipelineTasks.forEach(task => {
        // For pipeline tasks, if there's a real owner (not "Waiting for Assignment"), split like regular tasks
        // If no owner or "Waiting for Assignment", attribute directly to domain
        const ownerField = task.owner_field ? task.owner_field.trim() : '';
        const isUnassigned = !ownerField || ownerField.toLowerCase() === 'waiting for assignment';

        if (!isUnassigned) {
          const owners = ownerField.split(',').map(name => name.trim()).filter(n => n && n.toLowerCase() !== 'waiting for assignment');
          if (owners.length > 0) {
            const ownerCount = owners.length;
            owners.forEach(ownerName => {
              const normalizedName = nameAliases[ownerName] || ownerName;
              const splitRemainingHours = parseFloat(task.remaining_hours) / ownerCount;
              allTasks.push({
                consultant: normalizedName,
                Start_Date: task.Start_Date,
                Due_Date: task.Due_Date,
                Domain: task.Domain,
                estimated_hours: parseFloat(task.estimated_hours) / ownerCount,
                actual_hours: parseFloat(task.billable_hours) / ownerCount,
                remaining_hours: splitRemainingHours,
                is_part_owner: ownerCount > 1,
                owner_count: ownerCount,
                original_owner_field: task.owner_field,
                task_type: 'pipeline',
                project_name: task.project_name
              });
            });
          } else {
            // All owners were "Waiting for Assignment" - use that as the consultant name
            allTasks.push({
              consultant: 'Waiting For Assignment', // Pseudo-consultant for unassigned pipeline tasks
              Start_Date: task.Start_Date,
              Due_Date: task.Due_Date,
              Domain: task.Domain,
              estimated_hours: parseFloat(task.estimated_hours),
              actual_hours: parseFloat(task.billable_hours),
              remaining_hours: parseFloat(task.remaining_hours),
              is_part_owner: false,
              owner_count: 1,
              original_owner_field: task.owner_field,
              task_type: 'pipeline',
              project_name: task.project_name
            });
          }
        } else {
          // No owner or "Waiting for Assignment" - use pseudo-consultant name
          allTasks.push({
            consultant: 'Waiting For Assignment', // Pseudo-consultant for unassigned pipeline tasks
            Start_Date: task.Start_Date,
            Due_Date: task.Due_Date,
            Domain: task.Domain,
            estimated_hours: parseFloat(task.estimated_hours),
            actual_hours: parseFloat(task.billable_hours),
            remaining_hours: parseFloat(task.remaining_hours),
            is_part_owner: false,
            owner_count: 1,
            original_owner_field: task.owner_field,
            task_type: 'pipeline',
            project_name: task.project_name
          });
        }
      });

      const regularTaskCount = allTasks.filter(t => t.task_type === 'regular').length;
      const pipelineTaskCount = allTasks.filter(t => t.task_type === 'pipeline').length;
      console.log(`📊 Expanded to ${allTasks.length} task assignments (${regularTaskCount} regular + ${pipelineTaskCount} pipeline) after splitting multi-owner tasks`);

      // Helper function to parse date string in local timezone (avoids UTC offset issues)
      function parseLocalDate(dateInput) {
        if (!dateInput) return null;
        // If it's already a Date object from MySQL, extract the date parts and create local date
        // This avoids timezone issues where UTC midnight becomes previous day in local timezone
        if (dateInput instanceof Date) {
          // Use UTC values to get the actual date components MySQL stored
          const year = dateInput.getUTCFullYear();
          const month = dateInput.getUTCMonth();
          const day = dateInput.getUTCDate();
          return new Date(year, month, day);
        }
        // If it's a string like "2025-12-15", parse as local date
        if (typeof dateInput === 'string' && dateInput.match(/^\d{4}-\d{2}-\d{2}$/)) {
          const [year, month, day] = dateInput.split('-').map(Number);
          return new Date(year, month - 1, day);
        }
        return new Date(dateInput);
      }

      // Helper functions for working days calculation
      function getWorkingDays(startDate, endDate) {
        if (!startDate || !endDate) return 0;
        const start = parseLocalDate(startDate);
        const end = parseLocalDate(endDate);
        if (start > end) return 0;
        let workingDays = 0;
        const current = new Date(start);
        while (current <= end) {
          const dayOfWeek = current.getDay();
          if (dayOfWeek !== 0 && dayOfWeek !== 6) workingDays++;
          current.setDate(current.getDate() + 1);
        }
        return workingDays;
      }

      function getWorkingDaysInMonthRange(year, month, rangeStart, rangeEnd) {
        if (!rangeStart || !rangeEnd) return 0;
        const monthStart = new Date(year, month - 1, 1);
        const monthEnd = new Date(year, month, 0);
        const overlapStart = new Date(Math.max(monthStart, parseLocalDate(rangeStart)));
        const overlapEnd = new Date(Math.min(monthEnd, parseLocalDate(rangeEnd)));
        if (overlapStart > overlapEnd) return 0;
        return getWorkingDays(overlapStart, overlapEnd);
      }

      // Calculate hours per consultant AND per domain using TIME HORIZON proportional allocation
      // NEW LOGIC: Allocate based on working days from TODAY through the time horizon
      const consultantMonthlyHours = {};
      const consultantDomainMonthlyHours = {}; // consultant -> domain -> hours
      const pipelineDomainHours = {}; // Track pipeline/projection hours separately by domain

      for (const task of allTasks) {
        const consultant = task.consultant;
        const isPipelineTask = task.task_type === 'pipeline';
        const isUnownedPipeline = consultant === 'Waiting For Assignment';

        // For DOMAIN aggregation: ONLY use task.Domain (no fallback to consultant primary domain)
        // This ensures domains only show work explicitly tagged to them
        const taskDomain = task.Domain ? normalizeDomain(task.Domain) : null;

        // Skip tasks without a domain, but allow unowned pipeline tasks (they only need domain)
        if (!taskDomain) continue;
        if (!consultant && !isUnownedPipeline) continue;

        const taskStartDate = parseLocalDate(task.Start_Date);
        const taskDueDate = parseLocalDate(task.Due_Date);

        // Calculate working days from TODAY (or task start if later) through EARLIER of (due date, horizon end)
        // This represents the portion of work that falls within our planning horizon
        const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
        const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;

        const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

        if (workingDaysInHorizon <= 0) {
          // No working days in horizon, skip this task
          continue;
        }

        // CRITICAL FIX: Calculate proportion based on REMAINING task duration, not original duration
        // If task has already started (today > start date), we need to account for behind-schedule work
        let relevantTaskDuration;
        if (taskStartDate <= today) {
          // Task already in progress - use REMAINING duration (today to due date)
          // This ensures behind-schedule tasks get full remaining hours allocated
          relevantTaskDuration = getWorkingDays(today, taskDueDate);
        } else {
          // Task hasn't started yet - use total duration
          relevantTaskDuration = getWorkingDays(task.Start_Date, task.Due_Date);
        }

        if (relevantTaskDuration === 0) {
          // No valid date range, skip this task
          continue;
        }

        if (workingDaysInHorizon > 0) {
          // Calculate proportion: (working days in horizon) / (relevant task duration)
          // For in-progress tasks, this will be based on remaining time, not original duration
          const proportion = workingDaysInHorizon / relevantTaskDuration;
          // Ensure remaining_hours is never negative (if task is over budget, treat as 0)
          const remainingHours = Math.max(0, parseFloat(task.remaining_hours || 0));
          // MATCH VALIDATION PAGE: Round to 1 decimal place for consistency
          const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

          // Handle unowned pipeline tasks differently - they contribute to domain totals AND "Waiting For Assignment" pseudo-consultant
          if (isUnownedPipeline) {
            // Track pipeline hours by domain
            if (!pipelineDomainHours[taskDomain]) {
              pipelineDomainHours[taskDomain] = 0;
            }
            pipelineDomainHours[taskDomain] += allocatedHours;

            // ALSO track hours for "Waiting For Assignment" pseudo-consultant so it shows in the table
            if (!consultantMonthlyHours[consultant]) {
              consultantMonthlyHours[consultant] = 0;
            }
            consultantMonthlyHours[consultant] += allocatedHours;

            // Track by domain for "Waiting For Assignment" as well
            if (!consultantDomainMonthlyHours[consultant]) {
              consultantDomainMonthlyHours[consultant] = {};
            }
            if (!consultantDomainMonthlyHours[consultant][taskDomain]) {
              consultantDomainMonthlyHours[consultant][taskDomain] = 0;
            }
            consultantDomainMonthlyHours[consultant][taskDomain] += allocatedHours;

            // Log pipeline task allocations
            if (allocatedHours > 0) {
              console.log(`  🔮 Pipeline task (${task.project_name}): ${allocatedHours.toFixed(1)}h allocated to ${taskDomain} for "Waiting For Assignment" (${workingDaysInHorizon}/${relevantTaskDuration} days)`);
            }
          } else {
            // Regular task or pipeline task with owner - attribute to consultant
            if (!consultantMonthlyHours[consultant]) {
              consultantMonthlyHours[consultant] = 0;
            }
            consultantMonthlyHours[consultant] += allocatedHours;

            // Track by domain (only for tasks with explicit domain)
            if (!consultantDomainMonthlyHours[consultant]) {
              consultantDomainMonthlyHours[consultant] = {};
            }
            if (!consultantDomainMonthlyHours[consultant][taskDomain]) {
              consultantDomainMonthlyHours[consultant][taskDomain] = 0;
            }
            consultantDomainMonthlyHours[consultant][taskDomain] += allocatedHours;

            // Log Example Consultant task allocations specifically for debugging
            if (consultant === 'Example Consultant') {
              console.log(`  📊 Example Consultant task: ${allocatedHours.toFixed(1)}h allocated (${workingDaysInHorizon}/${relevantTaskDuration} days, ${remainingHours}h remaining, domain: ${taskDomain})`);
            }

            // Log other large allocations for debugging
            if (allocatedHours > 20 && consultant !== 'Example Consultant') {
              console.log(`  📊 ${consultant} - ${taskDomain}: ${allocatedHours.toFixed(1)}h allocated (${workingDaysInHorizon}/${relevantTaskDuration} days in horizon)`);
            }
          }
        }
      }

      console.log(`📊 Processed ${allTasks.length} task entries (after multi-owner splitting)`);
      console.log(`🔍 consultantMonthlyHours has ${Object.keys(consultantMonthlyHours).length} consultants`);

      // Log pipeline domain hours
      const totalPipelineHours = Object.values(pipelineDomainHours).reduce((sum, h) => sum + h, 0);
      if (totalPipelineHours > 0) {
        console.log(`🔮 Pipeline/Projection hours by domain: ${Object.entries(pipelineDomainHours).map(([d, h]) => `${d}: ${h.toFixed(1)}h`).join(', ')}`);
        console.log(`🔮 Total pipeline hours: ${totalPipelineHours.toFixed(1)}h`);
      }

      // Check if Example Consultant has task hours
      if (consultantMonthlyHours['Example Consultant']) {
        console.log(`✅ Example Consultant has ${consultantMonthlyHours['Example Consultant'].toFixed(1)}h in consultantMonthlyHours`);
      } else {
        console.log(`⚠️ WARNING: Example Consultant has NO hours in consultantMonthlyHours (his tasks may not be in the time horizon or missing required fields)`);
      }

      // Check "Waiting For Assignment" hours
      if (consultantMonthlyHours['Waiting For Assignment']) {
        console.log(`✅ "Waiting For Assignment" has ${consultantMonthlyHours['Waiting For Assignment'].toFixed(1)}h in consultantMonthlyHours`);
      }

      // Show a sample of what's in consultantDomainMonthlyHours
      const sampleConsultants = Object.keys(consultantDomainMonthlyHours).slice(0, 3);
      if (sampleConsultants.length > 0) {
        console.log('🔍 Sample consultantDomainMonthlyHours:');
        sampleConsultants.forEach(c => {
          console.log(`   ${c}:`, consultantDomainMonthlyHours[c]);
        });
      }

      // Show domain totals from OLD approach (consultant aggregation) - FOR COMPARISON ONLY
      // NOTE: This is NO LONGER USED for domain calculations. Domain task hours are now calculated
      // directly from tasks using validation page logic (see lines ~1212-1257)
      const domainTotalsFromTasks = {};
      Object.keys(consultantDomainMonthlyHours).forEach(consultant => {
        Object.keys(consultantDomainMonthlyHours[consultant]).forEach(domain => {
          if (!domainTotalsFromTasks[domain]) domainTotalsFromTasks[domain] = 0;
          domainTotalsFromTasks[domain] += consultantDomainMonthlyHours[consultant][domain];
        });
      });
      console.log('🔍 Total task hours by domain (OLD consultant aggregation - for comparison only):');
      Object.keys(domainTotalsFromTasks).sort().forEach(domain => {
        console.log(`   ${domain}: ${Math.round(domainTotalsFromTasks[domain])}h`);
      });

      // 2b. PROPORTIONAL TICKET ALLOCATION - Apply same logic as tasks
      console.log('\n🎫 === PROPORTIONAL TICKET ALLOCATION ===');

      // NOTE: excludedTicketStatuses and nameAliasesReverse are defined earlier and reused here

      // Fetch tickets with dates for proportional allocation
      const ticketsForAllocation = await ticketAllocation.fetchTicketsForProportionalAllocation(
        pool,
        excludedTicketStatuses,
        today,
        horizonEndDate,
        includedTicketStatuses  // Pass included statuses for unworkable filter
      );

      // Apply proportional allocation
      const {
        consultantTicketHours,
        consultantDomainTicketHours,
        consultantRemainingHours, // hours remaining per consultant for pool allocation
        domainRemainingHours, // hours remaining per domain for domain pool allocation
        totalRemainingHours, // total hours remaining across all tickets
        ticketAllocationDetails
      } = ticketAllocation.allocateTicketsProportionally(
        ticketsForAllocation,
        today,
        horizonEndDate,
        normalizeDomain,
        nameAliasesReverse
      );

      console.log('✅ Proportional ticket allocation complete');
      console.log(`   - Consultants with ticket hours: ${Object.keys(consultantTicketHours).length}`);
      console.log(`   - Total allocated ticket hours: ${Object.values(consultantTicketHours).reduce((sum, h) => sum + h, 0).toFixed(1)}h`);
      console.log(`   - Total hours remaining (for pool): ${totalRemainingHours.toFixed(1)}h`);
      console.log(`   - Consultants with remaining hours: ${Object.keys(consultantRemainingHours).length}`);
      console.log(`   - Domains with remaining hours: ${Object.keys(domainRemainingHours).length}`);

      // Show ticket hours by domain (aggregated from consultant-domain breakdown)
      const domainTotalsFromTickets = {};
      Object.keys(consultantDomainTicketHours).forEach(consultant => {
        Object.keys(consultantDomainTicketHours[consultant]).forEach(domain => {
          if (!domainTotalsFromTickets[domain]) domainTotalsFromTickets[domain] = 0;
          domainTotalsFromTickets[domain] += consultantDomainTicketHours[consultant][domain];
        });
      });
      console.log('🔍 Proportionally allocated ticket hours by domain:');
      Object.keys(domainTotalsFromTickets).sort().forEach(domain => {
        console.log(`   ${domain}: ${Math.round(domainTotalsFromTickets[domain])}h`);
      });

      // 2c. Calculate VIP/MAS Utilization Rate for consultant pool allocation
      // This determines how much of the contracted hours are typically used (~80%)
      console.log('\n📊 === VIP/MAS UTILIZATION RATE CALCULATION ===');
      console.log('📈 Using historical data from Jan 2025 (excluding current month) for utilization calculation');

      // Query utilization from Monthly_Hours_Tracking (from Jan 2025, excluding current incomplete month)
      // FIXED START DATE: January 2025 - expanding window to match historical VIP hours calculation
      const [utilizationDataForPool] = await vipTrackingPool.query(`
        SELECT
          CONCAT(mht.Year, '-', LPAD(mht.Month, 2, '0')) as month,
          SUM(mht.Allocated_Hours) as total_contracted,
          SUM(mht.Used_Hours) as total_used
        FROM Monthly_Hours_Tracking mht
        WHERE CONCAT(mht.Year, '-', LPAD(mht.Month, 2, '0')) >= '2025-01'
          AND ((mht.Year < YEAR(CURDATE()))
           OR (mht.Year = YEAR(CURDATE()) AND mht.Month < MONTH(CURDATE())))
        GROUP BY mht.Year, mht.Month
        ORDER BY mht.Year ASC, mht.Month ASC
      `);

      console.log(`Found ${utilizationDataForPool.length} months of utilization data for pool calculation`);

      // Calculate weighted average utilization rate (recent months weighted higher)
      let weightedUtilizationSum = 0;
      let totalUtilizationWeight = 0;
      const utilizationRatesByMonth = [];
      let totalContractedHoursSum = 0;
      let totalUsedHoursSum = 0;

      utilizationDataForPool.forEach((monthData, idx) => {
        const contracted = parseFloat(monthData.total_contracted) || 0;
        const used = parseFloat(monthData.total_used) || 0;
        const utilization = contracted > 0 ? used / contracted : 0;

        totalContractedHoursSum += contracted;
        totalUsedHoursSum += used;

        utilizationRatesByMonth.push({
          month: monthData.month,
          contracted: contracted,
          used: used,
          utilization: utilization
        });

        // Apply linear weighting (most recent month gets highest weight)
        const weight = idx + 1;
        weightedUtilizationSum += utilization * weight;
        totalUtilizationWeight += weight;
      });

      const overallUtilizationRate = totalUtilizationWeight > 0 ? weightedUtilizationSum / totalUtilizationWeight : 0.8;
      console.log(`📈 Overall VIP/MAS Utilization Rate: ${(overallUtilizationRate * 100).toFixed(1)}% (weighted average across ${utilizationDataForPool.length} months)`);

      // Store for later use in consultant projected hours calculation
      const utilizationPoolData = {
        overallUtilizationRate,
        totalContractedHours: totalContractedHoursSum,
        totalUsedHours: totalUsedHoursSum,
        monthsAnalyzed: utilizationDataForPool.length,
        monthlyBreakdown: utilizationRatesByMonth
      };

      // 3. Get consultant data from Consultant_Activity table (proper source of truth)
      // Domain allocation is calculated dynamically from open tickets later
      console.log('👥 Building consultant breakdown with monthly allocated hours...');
      const [consultantActivity] = await pool.query(`
        SELECT
          consultant_name,
          domain,
          utilization_percentage
        FROM Consultant_Activity
        WHERE is_active = 1
        ORDER BY consultant_name
      `);


      const consultantData = consultantActivity
        .map(ca => ({
          consultant: ca.consultant_name,
          domain: normalizeDomain(ca.domain),
          total_hours: consultantMonthlyHours[ca.consultant_name] || 0,
          utilization_percentage: ca.utilization_percentage
        }))
        .filter(ca => ca.domain !== null); // Filter out null domains (e.g., "General")

      console.log(`✅ Got ${consultantData.length} consultants from Consultant_Activity table with domains`);

      // SPECIAL CASE: Add "Waiting For Assignment" as a pseudo-consultant
      // This is a placeholder for unassigned tasks - it should appear in the capacity table
      // but with 0 availability (no real person). Its hours still contribute to domain workload.
      const waitingForAssignmentName = 'Waiting For Assignment';
      const waitingTasks = allTasks.filter(t => t.consultant === waitingForAssignmentName);
      if (waitingTasks.length > 0) {
        // Determine primary domain from tasks (the domain with most hours)
        const domainHours = {};
        waitingTasks.forEach(t => {
          const domain = normalizeDomain(t.Domain) || 'Unassigned'; // Use uppercase Domain to match task field
          domainHours[domain] = (domainHours[domain] || 0) + (parseFloat(t.remaining_hours) || 0);
        });
        const primaryDomain = Object.entries(domainHours)
          .sort((a, b) => b[1] - a[1])[0]?.[0] || 'Unassigned';

        // Calculate total hours for this pseudo-consultant
        const totalWaitingHours = waitingTasks.reduce((sum, t) => sum + (parseFloat(t.remaining_hours) || 0), 0);

        consultantData.push({
          consultant: waitingForAssignmentName,
          domain: primaryDomain,
          total_hours: totalWaitingHours,
          utilization_percentage: 0, // No utilization target for placeholder
          isWaitingForAssignment: true // Flag for special handling
        });
        console.log(`✅ Added "Waiting For Assignment" pseudo-consultant with ${waitingTasks.length} tasks (${Math.round(totalWaitingHours)}h), primary domain: ${primaryDomain}`);
      }

      // Create consultant name set for filtering tasks
      const consultantNames = new Set(consultantData.map(c => c.consultant));

      // Filter allTasks to only include consultants in consultantData (active, non-excluded consultants)
      const allTasksBeforeFilter = allTasks.length;
      const allTasksFiltered = allTasks.filter(task => consultantNames.has(task.consultant));
      console.log(`📊 Filtered tasks to ${allTasksFiltered.length} from active consultants (excluded ${allTasksBeforeFilter - allTasksFiltered.length} tasks from excluded/missing consultants)`);

      // Replace allTasks with filtered version
      allTasks.length = 0;
      allTasks.push(...allTasksFiltered);

      // Check if Example Consultant is in the list
      const danCrosby = consultantData.find(c => c.consultant === 'Example Consultant');
      if (danCrosby) {
        console.log(`✅ Example Consultant found in Consultant_Activity: domain=${danCrosby.domain}`);
      } else {
        console.log(`⚠️ WARNING: Example Consultant NOT found in Consultant_Activity table or is inactive/excluded!`);
      }

      // 3a. Get active ticket distribution per consultant to detect secondary domains
      // IMPORTANT: Only include tickets with ALL required fields filled in for data integrity
      console.log('🎫 Analyzing active tickets to detect secondary domains...');
      const [ticketDistribution] = await pool.query(`
        SELECT
          at.Agent as consultant_name,
          at.Type as domain,
          COUNT(*) as ticket_count,
          SUM(CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2))) as estimated_hours
        FROM All_tickets at
        INNER JOIN Consultant_Activity ca ON at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE at.Status NOT IN ('Complete', 'Resolved', 'Closed')
        AND at.deleted_at IS NULL
        AND at.Agent IS NOT NULL
        AND at.Agent != ''
        AND at.Type IS NOT NULL
        AND at.Type != ''
        AND at.\`Hours Estimate\` IS NOT NULL
        AND at.\`Hours Estimate\` != ''
        AND CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) > 0
        AND at.Actual_hours IS NOT NULL
        GROUP BY at.Agent, at.Type
        ORDER BY at.Agent, estimated_hours DESC
      `);

      // 3b. NEW: Get open ticket counts and hours remaining per consultant (all statuses except Closed)
      console.log('🎫 Getting open ticket counts and hours remaining per consultant...');

      // NOTE: excludedTicketStatuses/includedTicketStatuses is defined earlier in the function
      let consultantTicketQuery, consultantTicketParams;

      if (isUnworkableOnly) {
        // Unworkable Only: use IN clause
        const ticketStatusPlaceholders = includedTicketStatuses.map(() => '?').join(', ');
        consultantTicketQuery = `
          SELECT
            at.Agent as consultant_name,
            COUNT(*) as open_ticket_count,
            SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as total_hours_remaining
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON
            at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status IN (${ticketStatusPlaceholders})
          AND at.deleted_at IS NULL
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          GROUP BY at.Agent
        `;
        consultantTicketParams = includedTicketStatuses;
      } else {
        // All Work or Workable Only: use NOT IN clause
        const ticketStatusPlaceholders = excludedTicketStatuses.map(() => '?').join(', ');
        consultantTicketQuery = `
          SELECT
            at.Agent as consultant_name,
            COUNT(*) as open_ticket_count,
            SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as total_hours_remaining
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON
            at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status NOT IN (${ticketStatusPlaceholders})
          AND at.deleted_at IS NULL
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          GROUP BY at.Agent
        `;
        consultantTicketParams = excludedTicketStatuses;
      }

      const [openTicketStats] = await pool.query(consultantTicketQuery, consultantTicketParams);

      // Build lookup for open ticket stats
      // Apply name aliases to handle mismatches (e.g., "Samuel Taylor" in tickets vs "Sam Taylor" in Consultant_Activity)
      // NOTE: nameAliasesReverse is defined earlier in the function
      const consultantOpenTickets = {};
      openTicketStats.forEach(row => {
        // Apply reverse name alias if needed (convert DB name to Consultant_Activity name)
        const consultantName = nameAliasesReverse[row.consultant_name] || row.consultant_name;
        consultantOpenTickets[consultantName] = {
          count: parseInt(row.open_ticket_count) || 0,
          hoursRemaining: parseFloat(row.total_hours_remaining) || 0
        };
      });

      console.log(`✅ Got open ticket stats for ${openTicketStats.length} consultants`);
      console.log(`🔍 Total consultant tickets: ${openTicketStats.reduce((sum, c) => sum + parseInt(c.open_ticket_count), 0)}, Total hours: ${openTicketStats.reduce((sum, c) => sum + parseFloat(c.total_hours_remaining), 0).toFixed(1)}h`);

      // Check for consultants with tickets but no domain (filtered out from consultantData)
      const consultantsWithTicketsButNoDomain = openTicketStats.filter(row => {
        const consultantName = nameAliasesReverse[row.consultant_name] || row.consultant_name;
        return !consultantNames.has(consultantName);
      });
      if (consultantsWithTicketsButNoDomain.length > 0) {
        console.log(`⚠️ WARNING: ${consultantsWithTicketsButNoDomain.length} consultants have tickets but are not in consultantData (no domain or excluded):`);
        consultantsWithTicketsButNoDomain.forEach(c => {
          console.log(`   - ${c.consultant_name}: ${c.open_ticket_count} tickets, ${c.total_hours_remaining}h`);
        });
      }

      // 3b2. NEW: Get ticket counts per consultant per domain (for ticket-count-based allocation)
      // This is used to allocate projected hours based on ticket count share within each domain
      console.log('🎫 Getting ticket counts per consultant per domain (for allocation)...');

      let consultantDomainTicketQuery, consultantDomainTicketParams;

      if (isUnworkableOnly) {
        // Unworkable Only: use IN clause
        const ticketStatusPlaceholders = includedTicketStatuses.map(() => '?').join(', ');
        consultantDomainTicketQuery = `
          SELECT
            at.Agent as consultant_name,
            at.Type as domain,
            COUNT(*) as ticket_count
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON
            at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status IN (${ticketStatusPlaceholders})
          AND at.deleted_at IS NULL
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          AND at.Type IS NOT NULL
          AND at.Type != ''
          GROUP BY at.Agent, at.Type
        `;
        consultantDomainTicketParams = includedTicketStatuses;
      } else {
        // All Work or Workable Only: use NOT IN clause
        const ticketStatusPlaceholders = excludedTicketStatuses.map(() => '?').join(', ');
        consultantDomainTicketQuery = `
          SELECT
            at.Agent as consultant_name,
            at.Type as domain,
            COUNT(*) as ticket_count
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON
            at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status NOT IN (${ticketStatusPlaceholders})
          AND at.deleted_at IS NULL
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          AND at.Type IS NOT NULL
          AND at.Type != ''
          GROUP BY at.Agent, at.Type
        `;
        consultantDomainTicketParams = excludedTicketStatuses;
      }

      const [consultantDomainTicketStats] = await pool.query(consultantDomainTicketQuery, consultantDomainTicketParams);

      // Build nested lookup: consultant -> domain -> ticket count
      // Also track total tickets per domain for share calculation
      const consultantDomainTicketCounts = {}; // consultant -> domain -> count
      const domainTotalTicketCounts = {}; // domain -> total count

      consultantDomainTicketStats.forEach(row => {
        const consultantName = nameAliasesReverse[row.consultant_name] || row.consultant_name;
        const domain = normalizeDomain(row.domain);
        const count = parseInt(row.ticket_count) || 0;

        // Initialize consultant if needed
        if (!consultantDomainTicketCounts[consultantName]) {
          consultantDomainTicketCounts[consultantName] = {};
        }
        // Add to consultant's domain count (accumulate in case of domain normalization merging)
        if (!consultantDomainTicketCounts[consultantName][domain]) {
          consultantDomainTicketCounts[consultantName][domain] = 0;
        }
        consultantDomainTicketCounts[consultantName][domain] += count;

        // Add to domain total
        if (!domainTotalTicketCounts[domain]) {
          domainTotalTicketCounts[domain] = 0;
        }
        domainTotalTicketCounts[domain] += count;
      });

      const totalTicketsAcrossAllDomains = Object.values(domainTotalTicketCounts).reduce((sum, c) => sum + c, 0);
      console.log(`✅ Got ticket counts by consultant and domain: ${Object.keys(consultantDomainTicketCounts).length} consultants, ${Object.keys(domainTotalTicketCounts).length} domains`);
      console.log(`🔍 Total tickets across all domains: ${totalTicketsAcrossAllDomains}`);
      console.log('🔍 Domain ticket counts:', Object.keys(domainTotalTicketCounts).sort().map(d => `${d}: ${domainTotalTicketCounts[d]}`).join(', '));

      // 3c. NEW: Get future (incomplete) task counts per consultant
      console.log('📋 Getting future task counts per consultant...');

      // Define task status exclusions/inclusions for workable filter
      let excludedTaskStatuses, includedTaskStatuses, taskStatusConditions;

      if (isUnworkableOnly) {
        // Unworkable Only: ONLY show these statuses
        includedTaskStatuses = unworkableTaskStatuses;
        taskStatusConditions = includedTaskStatuses.map(() => 'LOWER(mt.Status) = ?').join(' OR ');
        taskStatusConditions = `(${taskStatusConditions})`;
      } else if (isWorkableOnly) {
        // Workable Only: exclude unworkable statuses + completed
        excludedTaskStatuses = ['complete', 'done', 'completed', 'closed', ...unworkableTaskStatuses];
        taskStatusConditions = excludedTaskStatuses.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
      } else {
        // All Work: only exclude completed
        excludedTaskStatuses = ['complete', 'done', 'completed', 'closed'];
        taskStatusConditions = excludedTaskStatuses.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
      }

      const [futureTaskStats] = await pool.query(`
        SELECT
          mt.Owner as owner_field,
          COUNT(*) as task_count
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        LEFT JOIN Consultant_Activity ca ON mt.Owner COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE mt.Owner IS NOT NULL
        AND mt.Owner != ''
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND ${taskStatusConditions}
        AND ph.is_active = 1
        AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
        GROUP BY mt.Owner
      `, [...(isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses), todayStr, horizonEndStr]);

      // Build lookup for future task counts (handling multi-owner tasks)
      const consultantFutureTasks = {};
      futureTaskStats.forEach(row => {
        const owners = row.owner_field.split(',').map(name => name.trim());
        const countPerOwner = row.task_count / owners.length; // Split count among owners
        owners.forEach(ownerName => {
          const normalizedName = nameAliases[ownerName] || ownerName;
          // Only include consultants that are in consultantData (non-excluded, active)
          if (consultantNames.has(normalizedName)) {
            consultantFutureTasks[normalizedName] = (consultantFutureTasks[normalizedName] || 0) + countPerOwner;
          }
        });
      });

      const totalConsultantTaskCount = Object.values(consultantFutureTasks).reduce((sum, count) => sum + count, 0);
      console.log(`✅ Got future task counts for ${Object.keys(consultantFutureTasks).length} consultants`);
      console.log(`🔍 Total consultant tasks (unrounded): ${totalConsultantTaskCount}`);
      console.log(`🔍 Total consultant tasks (rounded): ${Math.round(totalConsultantTaskCount)}`);

      // 3d. NEW: Get future (incomplete) task counts per domain
      console.log('📋 Getting future task counts per domain...');

      // Use same task status exclusions/inclusions as consultant query
      let taskStatusConditionsDomain;
      if (isUnworkableOnly) {
        taskStatusConditionsDomain = includedTaskStatuses.map(() => 'LOWER(mt.Status) = ?').join(' OR ');
        taskStatusConditionsDomain = `(${taskStatusConditionsDomain})`;
      } else {
        taskStatusConditionsDomain = excludedTaskStatuses.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
      }

      // Query uses SAME filters as validation page (validation.controller.simple.js lines 943-975)
      const [futureTaskStatsByDomain] = await pool.query(`
        SELECT
          mt.Domain,
          mt.Owner as owner_field,
          COUNT(*) as task_count
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        WHERE mt.Owner IS NOT NULL
        AND mt.Owner != ''
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND ${taskStatusConditionsDomain}
        AND ph.is_active = 1
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
        AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
        GROUP BY mt.Domain, mt.Owner
      `, [...(isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses), todayStr, horizonEndStr]);

      // Build lookup for future task counts per domain (filtering by domain in JS like validation page)
      const domainFutureTasks = {};
      futureTaskStatsByDomain.forEach(row => {
        // Filter by domain in JS (same as validation page line 1134)
        if (!row.Domain || row.Domain === '') return;
        const domain = normalizeDomain(row.Domain);
        if (domain) {
          // Count ALL tasks in domain
          domainFutureTasks[domain] = (domainFutureTasks[domain] || 0) + row.task_count;
        }
      });

      // Add pipeline task counts to domain totals (validation page includes pipeline tasks in count)
      pipelineTasks.forEach(task => {
        const domain = normalizeDomain(task.Domain);
        if (domain) {
          domainFutureTasks[domain] = (domainFutureTasks[domain] || 0) + 1;
        }
      });

      const totalDomainTaskCount = Object.values(domainFutureTasks).reduce((sum, count) => sum + count, 0);
      console.log(`✅ Got future task counts for ${Object.keys(domainFutureTasks).length} domains (including pipeline tasks)`);
      console.log(`🔍 Total domain tasks (unrounded): ${totalDomainTaskCount}`);
      console.log(`🔍 Total domain tasks (rounded): ${Math.round(totalDomainTaskCount)}`);

      // Build secondary domain mapping for each consultant
      const consultantDomainSplits = {};

      consultantData.forEach(consultant => {
        // Get all domains this consultant has active tickets in
        const consultantTickets = ticketDistribution.filter(
          t => t.consultant_name === consultant.consultant
        );

        if (consultantTickets.length === 0) {
          // No active tickets - use primary domain only
          consultantDomainSplits[consultant.consultant] = [{
            domain: consultant.domain,
            ticketCount: 0,
            estimatedHours: 0,
            percentage: 100,
            isPrimary: true
          }];
          return;
        }

        // Calculate total hours across all domains
        const totalTicketHours = consultantTickets.reduce(
          (sum, t) => sum + parseFloat(t.estimated_hours || 0), 0
        );

        // Calculate percentage for each domain
        const domainSplits = consultantTickets.map(ticket => {
          const normalizedDomain = normalizeDomain(ticket.domain);
          const hours = parseFloat(ticket.estimated_hours || 0);
          const percentage = totalTicketHours > 0 ? (hours / totalTicketHours) * 100 : 0;
          const isPrimary = normalizedDomain === consultant.domain;

          return {
            domain: normalizedDomain,
            ticketCount: ticket.ticket_count,
            estimatedHours: Math.round(hours),
            percentage: Math.round(percentage * 100) / 100,
            isPrimary: isPrimary
          };
        });

        // Filter out domains with less than 10% of work (below threshold)
        const significantDomains = domainSplits.filter(d => d.percentage >= 10);

        // If primary domain not in tickets, add it with 0%
        if (!significantDomains.some(d => d.isPrimary)) {
          significantDomains.unshift({
            domain: consultant.domain,
            ticketCount: 0,
            estimatedHours: 0,
            percentage: 0,
            isPrimary: true
          });
        }

        // Normalize percentages to sum to 100%
        const totalPercentage = significantDomains.reduce((sum, d) => sum + d.percentage, 0);
        if (totalPercentage > 0) {
          significantDomains.forEach(d => {
            d.percentage = Math.round((d.percentage / totalPercentage) * 1000) / 10;
          });
        }

        consultantDomainSplits[consultant.consultant] = significantDomains;
      });

      console.log('✅ Secondary domain analysis complete');
      console.log('Sample splits:', Object.entries(consultantDomainSplits)
        .slice(0, 3)
        .map(([name, splits]) => `${name}: ${splits.map(s => `${s.domain}(${s.percentage}%)`).join(', ')}`)
      );

      // 3. Get basic project data (filtered by Project_hours to exclude VIP projects)
      console.log('📁 Querying project data with VIP filtering...');
      const [projectData] = await pool.query(`
        SELECT
          mt.\`Project Name\` as project,
          COUNT(*) as task_count,
          SUM(CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2))) as total_hours,
          ph.Hours_budget,
          ph.Hours_billed,
          (ph.Hours_budget - ph.Hours_billed) as remaining_budget_hours,
          ph.completion_percentage
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        WHERE mt.\`Project Name\` IS NOT NULL
        AND mt.\`Project Name\` != ''
        AND LOWER(mt.Status) NOT IN ('complete', 'done', 'completed', 'closed')
        AND ph.is_active = 1
        GROUP BY mt.\`Project Name\`, ph.Hours_budget, ph.Hours_billed, ph.completion_percentage
        ORDER BY total_hours DESC
      `);
      console.log(`✅ Got ${projectData.length} projects (no limit applied)`);

      // 4. Get VIP tracking data from live Clients_Table
      console.log('💎 Querying VIP tracking data...');

      const [vipData] = await vipTrackingPool.query(`
        SELECT
          SUM(Monthly_Hours) as total_available_hours,
          COUNT(*) as client_count,
          SUM(Monthly_Hours) as total_monthly_hours,
          SUM(Hours_Rollover_Allowed) as total_rollover_hours
        FROM Clients_Table
        WHERE Monthly_Hours IS NOT NULL
        AND (On_Hold IS NULL OR On_Hold = 0)
        AND Monthly_Hours > 0
      `);

      const totalVipHours = parseFloat(vipData[0]?.total_available_hours || 0);
      const vipClientCount = parseInt(vipData[0]?.client_count || 0);
      const totalMonthlyHours = parseFloat(vipData[0]?.total_monthly_hours || 0);
      const totalRolloverHours = parseFloat(vipData[0]?.total_rollover_hours || 0);
      console.log(`✅ Got VIP data: ${totalVipHours}h from ${vipClientCount} clients`);

      // 5. Get PTO data for the TIME HORIZON (not just target month)
      console.log(`🏖️ Querying PTO data for time horizon: ${todayStr} to ${horizonEndStr}`);

      const [ptoData] = await pool.query(`
        SELECT
          consultant_name,
          SUM(hours) as pto_hours
        FROM PTO_Calendar
        WHERE pto_date >= ? AND pto_date <= ?
        GROUP BY consultant_name
      `, [todayStr, horizonEndStr]);

      // Create PTO lookup map
      const ptoHoursByConsultant = {};
      ptoData.forEach(row => {
        ptoHoursByConsultant[row.consultant_name] = parseFloat(row.pto_hours || 0);
      });
      console.log(`✅ Got PTO data for ${ptoData.length} consultants in time horizon (${timeHorizonDays} days)`);
      console.log('PTO hours by consultant:', ptoHoursByConsultant);

      // 5a2. Get DETAILED PTO data with dates for validation pages
      const [ptoDetailedData] = await pool.query(`
        SELECT
          consultant_name,
          pto_date,
          hours,
          notes
        FROM PTO_Calendar
        WHERE pto_date >= ? AND pto_date <= ?
        ORDER BY pto_date ASC, consultant_name ASC
      `, [todayStr, horizonEndStr]);

      // Format PTO dates for display
      const upcomingPTO = ptoDetailedData.map(row => ({
        consultant: row.consultant_name,
        date: row.pto_date ? new Date(row.pto_date).toISOString().split('T')[0] : null,
        hours: parseFloat(row.hours || 8),
        notes: row.notes || ''
      }));
      console.log(`📅 Got ${upcomingPTO.length} upcoming PTO entries for validation display`);

      // 5b. Get Company Holidays for the TIME HORIZON (not just target month)
      console.log(`🎉 Querying company holidays for time horizon: ${todayStr} to ${horizonEndStr}`);
      const [holidayData] = await pool.query(`
        SELECT
          holiday_name,
          holiday_date,
          hours_off
        FROM Company_Holidays
        WHERE holiday_date >= ? AND holiday_date <= ?
      `, [todayStr, horizonEndStr]);

      // Calculate total holiday hours in the time horizon
      const totalHolidayHours = holidayData.reduce((sum, row) => sum + parseFloat(row.hours_off || 0), 0);
      console.log(`✅ Found ${holidayData.length} holidays totaling ${totalHolidayHours} hours in time horizon (${timeHorizonDays} days)`);
      if (holidayData.length > 0) {
        console.log('Holidays:', holidayData.map(h => `${h.holiday_name} (${h.holiday_date})`).join(', '));
      }

      // Format holidays for validation display
      const upcomingHolidays = holidayData.map(row => ({
        name: row.holiday_name,
        date: row.holiday_date ? new Date(row.holiday_date).toISOString().split('T')[0] : null,
        hours: parseFloat(row.hours_off || 8)
      }));

      // Calculate working days in the time horizon for capacity calculation
      const workingDaysInHorizon = getWorkingDays(today, horizonEndDate);
      const horizonTotalCapacity = workingDaysInHorizon * 8; // 8 hours per working day
      const horizonBillableCapacity = Math.round(horizonTotalCapacity * 1.00); // 100% availability target

      console.log(`📅 Time Horizon Capacity: ${workingDaysInHorizon} working days → ${horizonTotalCapacity}h total, ${horizonBillableCapacity}h billable (100%)`)

      // 6. Calculate domain allocations using VIP time entry data
      const domainAllocations = domainDataEnriched.map(domain => {
        // WORST-CASE SCENARIO: allocated VIP hours based on domain percentage
        const worstCaseHours = Math.round((domain.percentage / 100) * totalVipHours);

        // EXPECTED SCENARIO: weighted formula from actual time entries
        // Expected = (LastMonth × 40%) + (Avg3Month × 30%) + (Max3Month × 30%)
        // For future months without historical data, use current month's expected values
        let rawExpectedHours;
        if (domain.stats) {
          // Has historical data - use it
          rawExpectedHours = Math.round(domain.stats.expected_hours);
        } else if (isFutureMonth && currentMonthExpectedValues && currentMonthExpectedValues[domain.domain]) {
          // Future month without historical data - use current month's expected
          rawExpectedHours = Math.round(currentMonthExpectedValues[domain.domain]);
          console.log(`   📅 ${domain.domain}: Using current month expected (${rawExpectedHours}h) for future month`);
        } else {
          // No data at all - fall back to worst-case
          rawExpectedHours = worstCaseHours;
        }
        const expectedHours = Math.min(rawExpectedHours, worstCaseHours); // Never exceed allocated hours

        // PEAK SCENARIO: max of last 3 months (capacity tested), capped at worst-case
        const rawPeakHours = domain.stats ? Math.round(domain.stats.max_3_month_hours) : null;
        const peakHours = rawPeakHours ? Math.min(rawPeakHours, worstCaseHours) : null;

        return {
          domain: domain.domain,
          ticketCount: domain.ticket_count,
          percentage: domain.percentage,
          worstCaseHours: worstCaseHours,
          expectedHours: expectedHours,
          peakHours: peakHours,
          allocatedHours: worstCaseHours, // Legacy field for backwards compatibility

          // Time entry usage statistics
          usageStats: domain.stats ? {
            lastMonthHours: domain.stats.last_month_hours,
            avg3MonthHours: domain.stats.avg_3_month_hours,
            max3MonthHours: domain.stats.max_3_month_hours,
            expectedHours: domain.stats.expected_hours,
            monthsTracked: domain.stats.months_tracked,
            calculationMethod: 'Weighted: 40%+30%+30% from VIP time entries'
          } : null
        };
      });

      // 6. Format consultant breakdown (with utilization percentages, PTO, and domain splits)
      // First pass: build consultant objects without ticket hours
      const consultantBreakdown = consultantData.map((consultant, index) => {
        // USE NEW CALCULATION: Get task hours from our time horizon allocation
        const taskHoursFromAllocation = consultantMonthlyHours[consultant.consultant] || 0;
        const roundedTaskHours = Math.round(taskHoursFromAllocation * 100) / 100;

        const ptoHours = ptoHoursByConsultant[consultant.consultant] || 0;
        const holidayHours = totalHolidayHours; // Same for all consultants

        // Calculate available capacity based on TIME HORIZON working days
        // Available = Working days in horizon × 8 hours/day × 100% - PTO - Holidays
        // NOTE: Task hours are NOT subtracted - available is the total capacity to work
        // SPECIAL CASE: "Waiting For Assignment" is a placeholder - not a real person, so 0 availability
        const isWaitingForAssignment = consultant.consultant === 'Waiting For Assignment';
        const availableCapacity = isWaitingForAssignment ? 0 : (horizonBillableCapacity - ptoHours - holidayHours);

        // Get domain split for this consultant (calculated from open tickets)
        const domainSplit = consultantDomainSplits[consultant.consultant] || [];
        const primaryDomain = normalizeDomain(consultant.domain || 'Unassigned');
        const secondaryDomains = domainSplit.filter(d => !d.isPrimary && d.percentage >= 10);
        const hasSecondaryDomains = secondaryDomains.length > 0;

        // Calculate remaining capacity after tasks and tickets for additional work
        const remainingCapacityForTickets = Math.max(0, availableCapacity - roundedTaskHours);

        // Build multi-domain allocation array from ticket-based domain splits
        const domainAllocations = domainSplit.map(ds => ({
          domain: ds.domain,
          percentage: ds.percentage,
          hours: remainingCapacityForTickets * (ds.percentage / 100),
          isPrimary: ds.isPrimary
        }));

        // Get open ticket and task counts for this consultant
        const openTicketData = consultantOpenTickets[consultant.consultant] || { count: 0, hoursRemaining: 0 };
        const futureTaskCount = consultantFutureTasks[consultant.consultant] || 0; // Keep fractional for multi-owner tasks

        return {
          consultant: consultant.consultant,
          primaryDomain: primaryDomain,
          domainSplit: domainSplit, // Full domain breakdown with percentages (from ticket analysis)
          secondaryDomains: secondaryDomains, // Only secondary domains (excludes primary)
          hasSecondaryDomains: hasSecondaryDomains,
          ticketAllocation: domainAllocations, // Capacity allocated to each domain for ticket work
          // Open ticket statistics
          openTicketCount: openTicketData.count,
          openTicketHoursRemaining: Math.round(openTicketData.hoursRemaining * 100) / 100,
          // Future task count
          futureTaskCount: futureTaskCount,
          ticketHours: 0, // Will be calculated after domain expected hours are determined
          taskHours: roundedTaskHours, // Task hours from time horizon allocation
          totalHours: roundedTaskHours, // Will be updated with tickets + tasks
          rawHours: Math.round(consultant.total_hours), // Original hours from Consultant_Activity (legacy field)
          utilizationPercentage: consultant.utilization_percentage,
          ptoHours: Math.round(ptoHours), // PTO hours for this month
          holidayHours: Math.round(holidayHours), // Company holiday hours for this month
          availableCapacity: Math.round(availableCapacity), // Capacity after PTO and Holidays deduction
          availableForTickets: Math.round(remainingCapacityForTickets), // Remaining capacity specifically for tickets
          isOverAllocated: isWaitingForAssignment ? false : (roundedTaskHours > availableCapacity), // Will be recalculated after tickets added
          isWaitingForAssignment: isWaitingForAssignment, // Flag for special display handling
          rank: index + 1
        };
      });

      // 7. Calculate proper VIP allocation for domains based on VIP_Tracking data
      console.log('🎯 Calculating domain VIP allocation from VIP_Tracking...');

      // totalVipHours already extracted earlier at line 377

      // Get actual work done by consultants in LAST 3 MONTHS from BOTH Mavenlink_Tasks and All_tickets
      // This determines which domains each consultant works in AND their percentage of work in each domain
      console.log('📊 Querying consultant work by domain from last 3 months (Tasks + Tickets)...');
      const threeMonthsAgo = new Date(targetYear, targetMonthNum - 4, 1);
      const threeMonthsAgoStr = `${threeMonthsAgo.getFullYear()}-${String(threeMonthsAgo.getMonth() + 1).padStart(2, '0')}-01`;

      // Query 1: Get work from Mavenlink_Tasks (billable hours by consultant and domain)
      const [taskWork] = await pool.query(`
        SELECT
          mt.Owner as consultant,
          mt.Domain,
          SUM(CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as hours_worked
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        LEFT JOIN Consultant_Activity ca ON mt.Owner COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE mt.Owner IS NOT NULL
          AND mt.Owner != ''
          AND mt.Domain IS NOT NULL
          AND mt.Domain != ''
          AND mt.Due_Date >= ?
          AND mt.\`Billable hours\` > 0
          AND ph.is_active = 1
          AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
        GROUP BY mt.Owner, mt.Domain
      `, [threeMonthsAgoStr]);

      // Query 2: Get work from All_tickets (count tickets by Agent and determine domain from Group/Tags/Type)
      const [ticketWork] = await pool.query(`
        SELECT
          at.Agent as consultant,
          at.\`Group\` as domain_indicator,
          COUNT(*) as ticket_count
        FROM All_tickets at
        INNER JOIN Consultant_Activity ca ON at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE at.Agent IS NOT NULL
          AND at.Agent != ''
          AND at.\`Group\` IS NOT NULL
          AND at.\`Group\` != ''
          AND at.created_at >= ?
        GROUP BY at.Agent, at.\`Group\`
      `, [threeMonthsAgoStr]);

      // Build map of consultants -> domains with hours worked and percentage
      const consultantWorkedDomains = {};
      const consultantDomainHoursMap = {};
      const consultantTotalHours = {};
      taskWork.forEach(row => {
        const consultant = row.consultant.trim();
        const domain = normalizeDomain(row.Domain);
        if (!consultantWorkedDomains[consultant]) {
          consultantWorkedDomains[consultant] = new Set();
        }
        consultantWorkedDomains[consultant].add(domain);
      });

      console.log(`📊 Found work for ${Object.keys(consultantWorkedDomains).length} consultants across domains in ${threeMonthsAgoStr}`);

      // Calculate consultant count, PTO hours, AND Holiday hours per domain
      // CHANGED: Calculate task hours DIRECTLY using validation page logic (no consultant aggregation)
      const domainTaskHours = {}; // Will be populated directly from tasks grouped by assignedDomain
      const domainPipelineHours = {}; // Track pipeline/projection hours separately by domain
      const domainPipelineCount = {}; // Track pipeline/projection task count by domain
      const domainConsultantCount = {};
      const domainPTOHours = {};
      const domainHolidayHours = {};

      // STEP 1: Calculate domain task hours directly (VALIDATION PAGE APPROACH)
      // This matches validation.controller.simple.js lines 638-775 logic:
      // - Process ALL tasks regardless of consultant
      // - Assign each task to domain using: task.Domain || consultant.primaryDomain || 'Unassigned'
      // - Calculate proportional allocated_hours based on time horizon
      // - Sum allocated_hours by assignedDomain
      // This ensures main page and validation page show identical numbers
      console.log('🔄 Calculating domain task hours using validation page logic...');

      // Build consultant primary domain lookup
      const consultantPrimaryDomainMap = {};
      consultantData.forEach(c => {
        consultantPrimaryDomainMap[c.consultant] = normalizeDomain(c.domain || 'Unassigned');
      });

      // DEBUG: Show which consultants have Benefits as primary domain
      const benefitsConsultants = Object.keys(consultantPrimaryDomainMap).filter(c => consultantPrimaryDomainMap[c] === 'Benefits');
      console.log(`🔍 Consultants with Benefits as primary domain: ${benefitsConsultants.join(', ')} (${benefitsConsultants.length} total)`);

      // Process ALL tasks and assign them to domains
      // IMPORTANT: ONLY include tasks with explicit Domain field (no fallback)
      // This matches consultant validation logic - incomplete data is excluded
      for (const task of allTasks) {
        const consultant = task.consultant;
        const taskDomain = task.Domain ? normalizeDomain(task.Domain) : null;

        // SKIP tasks without explicit Domain field (data quality requirement)
        // Same as consultant logic: incomplete data is not included
        if (!taskDomain) continue;

        // Calculate allocated hours for this task
        const taskStartDate = parseLocalDate(task.Start_Date);
        const taskDueDate = parseLocalDate(task.Due_Date);

        const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
        const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;
        const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

        if (workingDaysInHorizon <= 0) continue;

        // CRITICAL FIX: Calculate proportion based on REMAINING task duration, not original duration
        let relevantTaskDuration;
        if (taskStartDate <= today) {
          // Task already in progress - use REMAINING duration (today to due date)
          relevantTaskDuration = getWorkingDays(today, taskDueDate);
        } else {
          // Task hasn't started yet - use total duration
          relevantTaskDuration = getWorkingDays(task.Start_Date, task.Due_Date);
        }

        if (relevantTaskDuration === 0) continue;

        if (workingDaysInHorizon > 0) {
          const proportion = workingDaysInHorizon / relevantTaskDuration;
          const remainingHours = Math.max(0, parseFloat(task.remaining_hours || 0));
          const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

          // Only count tasks with allocatedHours > 0 (validation page logic)
          if (allocatedHours > 0) {
            // Initialize domain tracking objects if needed
            if (!domainTaskHours[taskDomain]) {
              domainTaskHours[taskDomain] = 0;
              domainPipelineHours[taskDomain] = 0;
              domainPipelineCount[taskDomain] = 0;
              domainConsultantCount[taskDomain] = 0;
              domainPTOHours[taskDomain] = 0;
              domainHolidayHours[taskDomain] = 0;
            }

            // Track pipeline tasks separately from regular tasks
            // Use fractional count for multi-owner tasks (1/owner_count) for consistency
            const taskCountIncrement = task.owner_count > 1 ? (1 / task.owner_count) : 1;
            if (task.task_type === 'pipeline') {
              domainPipelineHours[taskDomain] += allocatedHours;
              domainPipelineCount[taskDomain] += taskCountIncrement;
            } else {
              domainTaskHours[taskDomain] += allocatedHours;
            }
          }
        }
      }

      console.log('✅ Domain task hours calculated directly from tasks (validation page logic):',
        Object.keys(domainTaskHours).map(d => `${d}: ${Math.round(domainTaskHours[d] * 100) / 100}h`).join(', '));

      // Log pipeline hours separately
      const totalPipelineHoursCalculated = Object.values(domainPipelineHours).reduce((sum, h) => sum + h, 0);
      if (totalPipelineHoursCalculated > 0) {
        console.log('🔮 Domain pipeline/projection hours:',
          Object.keys(domainPipelineHours).filter(d => domainPipelineHours[d] > 0).map(d => `${d}: ${Math.round(domainPipelineHours[d] * 100) / 100}h`).join(', '));
      }

      // DEBUG: Show detailed Benefits calculation
      if (domainTaskHours['Benefits']) {
        const benefitsTasks = allTasks.filter(t => {
          const taskDomain = t.Domain ? normalizeDomain(t.Domain) : null;
          return taskDomain === 'Benefits';
        });
        console.log(`🔍 BENEFITS DOMAIN: ${Math.round(domainTaskHours['Benefits'] * 100) / 100}h from NEW direct calculation`);
        console.log(`🔍 Total tasks in allTasks: ${allTasks.length}`);
        console.log(`🔍 Benefits tasks found (explicit Domain field only): ${benefitsTasks.length}`);
        console.log(`🔍 Benefits tasks WITH allocatedHours > 0: ${benefitsTasks.filter(t => {
          const taskStartDate = parseLocalDate(t.Start_Date);
          const taskDueDate = parseLocalDate(t.Due_Date);
          const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
          const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;
          const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);
          if (workingDaysInHorizon <= 0) return false;
          // Use remaining duration for in-progress tasks
          let relevantTaskDuration;
          if (taskStartDate <= today) {
            relevantTaskDuration = getWorkingDays(today, taskDueDate);
          } else {
            relevantTaskDuration = getWorkingDays(t.Start_Date, t.Due_Date);
          }
          if (relevantTaskDuration === 0) return false;
          const proportion = workingDaysInHorizon / relevantTaskDuration;
          const remainingHours = Math.max(0, parseFloat(t.remaining_hours || 0));
          const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);
          return allocatedHours > 0;
        }).length}`);
      }

      // STEP 1.5: Get ticket counts by consultant AND domain for proportional allocation
      // UPDATED: Now gets ticket COUNT instead of raw hours remaining for contract-based weighted allocation
      console.log('🎫 Getting ticket counts by consultant and domain for hybrid proportional allocation...');

      let proportionalTicketQuery, proportionalTicketParams;

      if (isUnworkableOnly) {
        // Unworkable Only: use IN clause
        const ticketStatusPlaceholdersProportional = includedTicketStatuses.map(() => '?').join(', ');
        proportionalTicketQuery = `
          SELECT
            at.Agent as consultant,
            at.Type as domain,
            COUNT(*) as ticket_count,
            SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as ticket_hours_remaining
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON
            at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status IN (${ticketStatusPlaceholdersProportional})
            AND at.deleted_at IS NULL
            AND at.Agent IS NOT NULL
            AND at.Agent != ''
            AND at.Type IS NOT NULL
            AND at.Type != ''
          GROUP BY at.Agent, at.Type
        `;
        proportionalTicketParams = includedTicketStatuses;
      } else {
        // All Work or Workable Only: use NOT IN clause
        const ticketStatusPlaceholdersProportional = excludedTicketStatuses.map(() => '?').join(', ');
        proportionalTicketQuery = `
          SELECT
            at.Agent as consultant,
            at.Type as domain,
            COUNT(*) as ticket_count,
            SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as ticket_hours_remaining
          FROM All_tickets at
          INNER JOIN Consultant_Activity ca ON
            at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Status NOT IN (${ticketStatusPlaceholdersProportional})
            AND at.deleted_at IS NULL
            AND at.Agent IS NOT NULL
            AND at.Agent != ''
            AND at.Type IS NOT NULL
            AND at.Type != ''
          GROUP BY at.Agent, at.Type
        `;
        proportionalTicketParams = excludedTicketStatuses;
      }

      const [ticketHoursByConsultantDomain] = await pool.query(proportionalTicketQuery, proportionalTicketParams);

      // STEP 1.5a: Fetch ticket type averages for contract-based weighted allocation
      console.log('📊 Fetching ticket type averages for hybrid availability allocation...');
      let ticketTypeAveragesForAllocation = {};
      try {
        const [avgRows] = await pool.query(`
          SELECT ticket_type, avg_hours_per_ticket, closed_ticket_count
          FROM Ticket_Type_Averages
          WHERE closed_ticket_count > 0
        `);
        avgRows.forEach(row => {
          // Normalize the ticket type to match how domain names are normalized elsewhere
          const normalizedType = normalizeDomain(row.ticket_type);
          // If multiple raw types map to same normalized domain, use the one with more data
          if (!ticketTypeAveragesForAllocation[normalizedType] ||
              ticketTypeAveragesForAllocation[normalizedType].closedCount < parseInt(row.closed_ticket_count || 0)) {
            ticketTypeAveragesForAllocation[normalizedType] = {
              avgHours: parseFloat(row.avg_hours_per_ticket) || 2.0, // default 2h
              closedCount: parseInt(row.closed_ticket_count) || 0
            };
          }
        });
        console.log(`✅ Got ticket type averages for ${Object.keys(ticketTypeAveragesForAllocation).length} domains`);
      } catch (err) {
        console.log('⚠️ Could not fetch ticket type averages, using default 2h per ticket:', err.message);
      }

      // Build lookup: consultantTicketDomainData[consultant][domain] = { count, weightedValue, hoursRemaining }
      // HYBRID APPROACH: Use contract-based weighted ticket values for availability allocation
      const consultantTicketDomainData = {};
      ticketHoursByConsultantDomain.forEach(row => {
        const consultantName = nameAliasesReverse[row.consultant] || row.consultant;
        const domainName = normalizeDomain(row.domain);
        const ticketCount = parseInt(row.ticket_count || 0);
        const hoursRemaining = parseFloat(row.ticket_hours_remaining || 0);

        // Get avg hours for this domain from ticket type averages (default to 2h if not found)
        const avgHoursForDomain = ticketTypeAveragesForAllocation[domainName]
          ? ticketTypeAveragesForAllocation[domainName].avgHours
          : 2.0;

        // Calculate weighted value using contract-based formula
        const weightedValue = avgHoursForDomain * ticketCount;

        if (!consultantTicketDomainData[consultantName]) {
          consultantTicketDomainData[consultantName] = {};
        }
        consultantTicketDomainData[consultantName][domainName] = {
          count: ticketCount,
          weightedValue: weightedValue,
          hoursRemaining: hoursRemaining,
          avgHoursPerTicket: avgHoursForDomain
        };
      });

      // For backwards compatibility, also create the old format lookup (will be used in work hour calculation)
      const consultantTicketDomainHours = {};
      Object.keys(consultantTicketDomainData).forEach(consultant => {
        consultantTicketDomainHours[consultant] = {};
        Object.keys(consultantTicketDomainData[consultant]).forEach(domain => {
          // Use weighted value for availability allocation (contract-based)
          consultantTicketDomainHours[consultant][domain] = consultantTicketDomainData[consultant][domain].weightedValue;
        });
      });

      console.log(`✅ Got ticket data for ${Object.keys(consultantTicketDomainData).length} consultants across domains (using contract-based weighted values)`);

      // Log sample weighted values for verification
      const sampleTicketConsultants = Object.keys(consultantTicketDomainData).slice(0, 3);
      sampleTicketConsultants.forEach(consultant => {
        const domains = consultantTicketDomainData[consultant];
        if (domains) {
          Object.entries(domains).forEach(([domain, data]) => {
            if (data) {
              const avgHrs = (data.avgHoursPerTicket || 0).toFixed(2);
              const weightedVal = (data.weightedValue || 0).toFixed(1);
              const rawHrs = (data.hoursRemaining || 0).toFixed(1);
              console.log(`   📊 ${consultant} → ${domain}: ${data.count || 0} tickets × ${avgHrs}h = ${weightedVal}h weighted (raw: ${rawHrs}h)`);
            }
          });
        }
      });

      // STEP 2: Calculate PROPORTIONAL capacity allocation by domain based on work hours (TASKS + TICKETS)
      // This allocates consultant capacity proportionally across domains based on task + ticket hours
      const domainCapacityAllocation = {}; // Will store fractional FTE per domain
      const consultantDomainCapacityAllocation = {}; // NEW: Track each consultant's capacity allocation per domain

      consultantData.forEach(consultant => {
        const ptoHours = ptoHoursByConsultant[consultant.consultant] || 0;
        // SPECIAL CASE: "Waiting For Assignment" is a placeholder - not a real person, so 0 availability
        // This must match the consultant breakdown calculation (line 1720)
        const isWaitingForAssignment = consultant.consultant === 'Waiting For Assignment';
        const consultantAvailableCapacity = isWaitingForAssignment ? 0 : (horizonBillableCapacity - ptoHours - totalHolidayHours);

        // Get task hours by domain for this consultant
        const domainTaskHours = consultantDomainMonthlyHours[consultant.consultant] || {};
        // Get ticket hours by domain for this consultant
        const domainTicketHours = consultantTicketDomainHours[consultant.consultant] || {};

        // Combine task and ticket hours by domain
        const domainTotalHours = {};
        // Add task hours
        Object.keys(domainTaskHours).forEach(domain => {
          domainTotalHours[domain] = (domainTotalHours[domain] || 0) + domainTaskHours[domain];
        });
        // Add ticket hours
        Object.keys(domainTicketHours).forEach(domain => {
          domainTotalHours[domain] = (domainTotalHours[domain] || 0) + domainTicketHours[domain];
        });

        const totalHoursForConsultant = Object.values(domainTotalHours).reduce((sum, hours) => sum + hours, 0);

        // If consultant has work hours (tasks + tickets), allocate capacity proportionally
        if (totalHoursForConsultant > 0) {
          // Initialize consultant's domain allocation tracking
          if (!consultantDomainCapacityAllocation[consultant.consultant]) {
            consultantDomainCapacityAllocation[consultant.consultant] = {};
          }

          Object.keys(domainTotalHours).forEach(domain => {
            const hoursInDomain = domainTotalHours[domain];
            const proportion = hoursInDomain / totalHoursForConsultant;

            // Initialize domain if needed
            if (!domainCapacityAllocation[domain]) {
              domainTaskHours[domain] = domainTaskHours[domain] || 0;
              domainCapacityAllocation[domain] = 0;
              domainPTOHours[domain] = 0;
              domainHolidayHours[domain] = 0;
              domainConsultantCount[domain] = 0; // Will track fractional FTE
            }

            // Allocate capacity proportionally
            const allocatedCapacity = consultantAvailableCapacity * proportion;
            domainCapacityAllocation[domain] += allocatedCapacity;
            domainPTOHours[domain] += ptoHours * proportion;
            domainHolidayHours[domain] += totalHolidayHours * proportion;
            domainConsultantCount[domain] += proportion; // Track as fractional FTE

            // NEW: Track this consultant's allocation to this domain
            consultantDomainCapacityAllocation[consultant.consultant][domain] = {
              allocatedCapacity: Math.round(allocatedCapacity * 100) / 100,
              proportion: Math.round(proportion * 1000) / 10, // percentage with 1 decimal
              workHours: Math.round(hoursInDomain * 100) / 100,
              taskHours: Math.round((domainTaskHours[domain] || 0) * 100) / 100,
              ticketHours: Math.round((domainTicketHours[domain] || 0) * 100) / 100
            };

            const taskHrs = domainTaskHours[domain] || 0;
            const ticketHrs = domainTicketHours[domain] || 0;
            console.log(`   ${consultant.consultant}: ${domain} gets ${(proportion * 100).toFixed(1)}% of capacity (${allocatedCapacity.toFixed(1)}h of ${consultantAvailableCapacity.toFixed(1)}h) - ${taskHrs.toFixed(1)}h tasks + ${ticketHrs.toFixed(1)}h tickets = ${hoursInDomain.toFixed(1)}h total`);
          });
        } else {
          // No task hours - assign to primary domain only
          const primaryDomain = normalizeDomain(consultant.domain || 'Unassigned');
          if (!domainCapacityAllocation[primaryDomain]) {
            domainTaskHours[primaryDomain] = domainTaskHours[primaryDomain] || 0;
            domainCapacityAllocation[primaryDomain] = 0;
            domainPTOHours[primaryDomain] = 0;
            domainHolidayHours[primaryDomain] = 0;
            domainConsultantCount[primaryDomain] = 0;
          }
          domainCapacityAllocation[primaryDomain] += consultantAvailableCapacity;
          domainPTOHours[primaryDomain] += ptoHours;
          domainHolidayHours[primaryDomain] += totalHolidayHours;
          domainConsultantCount[primaryDomain] += 1;

          // NEW: Track this consultant's full allocation to primary domain
          if (!consultantDomainCapacityAllocation[consultant.consultant]) {
            consultantDomainCapacityAllocation[consultant.consultant] = {};
          }
          consultantDomainCapacityAllocation[consultant.consultant][primaryDomain] = {
            allocatedCapacity: Math.round(consultantAvailableCapacity * 100) / 100,
            proportion: 100,
            workHours: 0,
            taskHours: 0,
            ticketHours: 0
          };
        }
      });

      console.log('📊 Domain task hours calculated (Data and Integrations separate):', domainTaskHours);
      console.log('👥 Domain consultant FTE counts (Data and Integrations separate):',
        Object.keys(domainConsultantCount).map(d => `${d}: ${domainConsultantCount[d].toFixed(2)} FTE`).join(', '));
      console.log('⚡ Domain capacity allocation (proportional):',
        Object.keys(domainCapacityAllocation).map(d => `${d}: ${Math.round(domainCapacityAllocation[d])}h`).join(', '));
      console.log('🔍 Sample consultantDomainMonthlyHours:', Object.keys(consultantDomainMonthlyHours).slice(0, 3).map(c => ({
        consultant: c,
        domains: consultantDomainMonthlyHours[c]
      })));

      // Normalize domain allocations - keep Data and Integrations separate
      const mergedDomainAllocations = [];

      domainAllocations.forEach(domain => {
        const normalizedDomain = normalizeDomain(domain.domain);

        // Skip null domains (filtered out like "General")
        if (normalizedDomain === null) {
          return;
        }

        mergedDomainAllocations.push({
          domain: normalizedDomain,
          ticketCount: domain.ticketCount,
          percentage: parseFloat(domain.percentage),
          stats: domain.usageStats ? {
            last_month_hours: domain.usageStats.lastMonthHours,
            avg_3_month_hours: domain.usageStats.avg3MonthHours,
            max_3_month_hours: domain.usageStats.max3MonthHours,
            expected_hours: domain.usageStats.expectedHours,
            months_tracked: domain.usageStats.monthsTracked
          } : null
        });
      });

      // Format domain breakdown with proper VIP allocation AND task hours
      console.log('🔧 Building domain breakdown from merged allocations...');
      console.log('Merged domain allocations:', mergedDomainAllocations.map(d => d.domain));
      console.log('Available task hours by domain:', Object.keys(domainTaskHours));
      console.log('Available consultant counts by domain:', Object.keys(domainConsultantCount));

      const domainBreakdown = mergedDomainAllocations.map(domain => {
        const domainVipHours = Math.round((domain.percentage / 100) * totalVipHours);
        const domainTasks = Math.round((domainTaskHours[domain.domain] || 0) * 100) / 100; // Round to 1 decimal place
        const consultantCount = domainConsultantCount[domain.domain] || 0; // Now represents fractional FTE
        const domainPTO = Math.round(domainPTOHours[domain.domain] || 0);
        const domainHolidays = Math.round(domainHolidayHours[domain.domain] || 0);
        // Use PROPORTIONAL capacity allocation (already includes PTO/holiday deductions)
        const capacityBudget = Math.round(domainCapacityAllocation[domain.domain] || 0);

        // Get expected hours from VIP time entry stats, capped at allocated VIP hours
        const domainStats = domain.stats;
        let rawExpectedTicketHours;
        if (domainStats) {
          // Has historical data - use it
          rawExpectedTicketHours = Math.round(domainStats.expected_hours);
        } else if (isFutureMonth && currentMonthExpectedValues && currentMonthExpectedValues[domain.domain]) {
          // Future month without historical data - use current month's expected
          rawExpectedTicketHours = Math.round(currentMonthExpectedValues[domain.domain]);
        } else {
          // No data at all - fall back to worst-case
          rawExpectedTicketHours = domainVipHours;
        }
        const expectedTicketHours = Math.min(rawExpectedTicketHours, domainVipHours); // Never exceed allocated

        const rawPeakTicketHours = domainStats ? Math.round(domainStats.max_3_month_hours) : null;
        const peakTicketHours = rawPeakTicketHours ? Math.min(rawPeakTicketHours, domainVipHours) : null;

        // Get actual hours for past months
        const actualTicketHours = isPastMonth ? Math.round(actualVipHoursByDomain[domain.domain] || 0) : null;
        const actualTaskHours = isPastMonth ? Math.round(actualTaskHoursByDomain[domain.domain] || 0) : null;
        const actualTotalHours = isPastMonth ? (actualTicketHours + actualTaskHours) : null;

        // Calculate variance (only for past months)
        const ticketVariance = isPastMonth && actualTicketHours ? actualTicketHours - expectedTicketHours : null;
        const taskVariance = isPastMonth && actualTaskHours ? actualTaskHours - domainTasks : null;
        const ticketAccuracy = isPastMonth && actualTicketHours && expectedTicketHours ? Math.round((actualTicketHours / expectedTicketHours) * 100) : null;

        // Get open ticket stats for this domain (same pattern as consultants)
        const ticketData = domainOpenTickets[domain.domain] || { count: 0, hoursRemaining: 0 };
        const ticketCapacity = capacityBudget - domainVipHours - domainTasks; // Remaining capacity for tickets after VIP and tasks
        const ticketUtilization = ticketCapacity > 0 ? Math.round((ticketData.hoursRemaining / ticketCapacity) * 100) : 0;
        const overbooked = ticketData.hoursRemaining > ticketCapacity;
        const overbookedBy = Math.max(0, Math.round(ticketData.hoursRemaining - ticketCapacity));

        // Get PROPORTIONAL ticket hours for this domain (aggregated from consultant-domain breakdown)
        const proportionalDomainTicketHours = domainTotalsFromTickets[domain.domain] || 0;

        console.log(`📊 ${domain.domain}: VIP=${domainVipHours}h (worst-case), Expected=${expectedTicketHours}h${isPastMonth ? `, Actual=${actualTicketHours}h` : ''}, Tasks=${domainTasks}h${isPastMonth ? `, ActualTasks=${actualTaskHours}h` : ''}, OpenTickets=${Math.round(ticketData.hoursRemaining)}h (${Math.round(proportionalDomainTicketHours)}h in horizon), Consultants=${consultantCount}, PTO=${domainPTO}h, Holidays=${domainHolidays}h, Budget=${capacityBudget}h`);

        return {
          domain: domain.domain,
          ticketHours: Math.round(proportionalDomainTicketHours * 100) / 100, // PROPORTIONAL: ticket hours in time horizon (1 decimal)
          expectedTicketHours: expectedTicketHours, // EXPECTED: weighted formula (recommended)
          actualTicketHours: actualTicketHours, // ACTUAL: for past months only
          peakTicketHours: peakTicketHours, // PEAK: max of last 3 months
          taskHours: domainTasks, // Task hours from consultants in this domain (time horizon allocated)
          actualTaskHours: actualTaskHours, // ACTUAL task hours: for past months only
          totalHours: Math.round((proportionalDomainTicketHours + domainTasks + (domainPipelineHours[domain.domain] || 0)) * 100) / 100, // PROPORTIONAL tickets + tasks + pipeline (1 decimal)
          expectedTotalHours: expectedTicketHours + domainTasks + (domainPipelineHours[domain.domain] || 0), // Expected tickets + tasks + pipeline
          actualTotalHours: actualTotalHours, // ACTUAL total: for past months only
          consultantCount: consultantCount,
          ptoHours: domainPTO, // Total PTO hours for domain
          holidayHours: domainHolidays, // Total Holiday hours for domain
          capacityBudget: capacityBudget, // Available capacity after PTO and Holidays deduction
          ticketCount: domain.ticketCount,
          percentage: domain.percentage,
          // NEW: Open ticket stats (same pattern as consultants)
          ticketDemand: {
            count: ticketData.count,
            hoursRemaining: Math.round(ticketData.hoursRemaining * 100) / 100
          },
          // NEW: Task count for this domain
          openTicketCount: ticketData.count, // Number of open tickets
          futureTaskCount: domainFutureTasks[domain.domain] || 0, // Number of future tasks
          // NEW: Pipeline/Projection data (separate from regular tasks)
          pipelineHours: Math.round((domainPipelineHours[domain.domain] || 0) * 100) / 100,
          pipelineTaskCount: domainPipelineCount[domain.domain] || 0,
          ticketCapacity: Math.round(ticketCapacity),
          ticketUtilization: ticketUtilization,
          overbooked: overbooked,
          overbookedBy: overbookedBy,
          // Variance tracking (past months only)
          ticketVariance: ticketVariance,
          taskVariance: taskVariance,
          ticketAccuracy: ticketAccuracy,
          isPastMonth: isPastMonth
        };
      });

      // Add domains that have task hours or consultants but no VIP tickets
      Object.keys(domainTaskHours).forEach(domainName => {
        if (!domainBreakdown.find(d => d.domain === domainName)) {
          const consultantCount = domainConsultantCount[domainName] || 0; // Fractional FTE
          const domainPTO = Math.round(domainPTOHours[domainName] || 0);
          const domainHolidays = Math.round(domainHolidayHours[domainName] || 0);
          // Use PROPORTIONAL capacity allocation
          const capacityBudget = Math.round(domainCapacityAllocation[domainName] || 0);

          // Try to get stats for this domain from enriched data
          const domainWithStats = domainDataEnriched.find(d => d.domain === domainName);
          const expectedTicketHours = domainWithStats?.stats ? Math.round(domainWithStats.stats.expected_hours) : 0;
          const peakTicketHours = domainWithStats?.stats ? Math.round(domainWithStats.stats.max_3_month_hours) : null;

          // Get open ticket stats for this domain (same pattern as consultants)
          const ticketData = domainOpenTickets[domainName] || { count: 0, hoursRemaining: 0 };
          const taskHours = Math.round(domainTaskHours[domainName] * 100) / 100; // Round to 1 decimal place
          const ticketCapacity = capacityBudget - taskHours; // Remaining capacity for tickets after tasks
          const ticketUtilization = ticketCapacity > 0 ? Math.round((ticketData.hoursRemaining / ticketCapacity) * 100) : 0;
          const overbooked = ticketData.hoursRemaining > ticketCapacity;
          const overbookedBy = Math.max(0, Math.round(ticketData.hoursRemaining - ticketCapacity));

          // Get PROPORTIONAL ticket hours for this domain (project-only domain)
          const proportionalDomainTicketHours = domainTotalsFromTickets[domainName] || 0;

          const pipelineHoursForDomain = domainPipelineHours[domainName] || 0;
          domainBreakdown.push({
            domain: domainName,
            ticketHours: Math.round(proportionalDomainTicketHours * 100) / 100, // PROPORTIONAL: ticket hours in time horizon (1 decimal)
            vipMaxTicketHours: 0, // No VIP allocation for this domain (project work only)
            expectedTicketHours: expectedTicketHours,
            peakTicketHours: peakTicketHours,
            taskHours: taskHours,
            totalHours: Math.round((proportionalDomainTicketHours + taskHours + pipelineHoursForDomain) * 100) / 100, // PROPORTIONAL tickets + tasks + pipeline (1 decimal)
            expectedTotalHours: expectedTicketHours + taskHours + pipelineHoursForDomain,
            consultantCount: consultantCount,
            ptoHours: domainPTO,
            holidayHours: domainHolidays,
            capacityBudget: capacityBudget,
            ticketCount: 0,
            percentage: 0,
            // NEW: Open ticket stats (same pattern as consultants)
            ticketDemand: {
              count: ticketData.count,
              hoursRemaining: Math.round(ticketData.hoursRemaining * 100) / 100
            },
            // NEW: Task count for this domain
            openTicketCount: ticketData.count, // Number of open tickets
            futureTaskCount: domainFutureTasks[domainName] || 0, // Number of future tasks
            // NEW: Pipeline/Projection data (separate from regular tasks)
            pipelineHours: Math.round((domainPipelineHours[domainName] || 0) * 100) / 100,
            pipelineTaskCount: domainPipelineCount[domainName] || 0,
            ticketCapacity: Math.round(ticketCapacity),
            ticketUtilization: ticketUtilization,
            overbooked: overbooked,
            overbookedBy: overbookedBy
          });
        }
      });

      // 7b. Allocate expected ticket hours to consultants based on historical VIP work
      console.log('🎯 Allocating expected ticket hours to consultants...');

      // Build lookup for domain expected ticket hours
      const domainExpectedTickets = {};
      domainBreakdown.forEach(domain => {
        domainExpectedTickets[domain.domain] = domain.expectedTicketHours || 0;
      });

      // IMPORTANT: Create deep copies of breakdowns BEFORE applying proportional allocation
      // These will be used for the "Original" tables showing all remaining hours
      const consultantBreakdownOriginal = JSON.parse(JSON.stringify(consultantBreakdown));
      const domainBreakdownOriginal = JSON.parse(JSON.stringify(domainBreakdown));

      // Apply ORIGINAL (non-proportional) ticket hours to original breakdowns
      consultantBreakdownOriginal.forEach(consultant => {
        const originalTicketHours = consultant.openTicketHoursRemaining || 0;
        consultant.ticketHours = Math.round(originalTicketHours * 100) / 100;
        consultant.totalHours = consultant.ticketHours + consultant.taskHours;
        consultant.isOverAllocated = consultant.totalHours > consultant.availableCapacity;
      });

      domainBreakdownOriginal.forEach(domain => {
        // Use the original ticket data stored in the domain
        const ticketData = domainOpenTickets[domain.domain] || { count: 0, hoursRemaining: 0 };
        domain.ticketHours = Math.round(ticketData.hoursRemaining * 100) / 100;
        domain.totalHours = Math.round((ticketData.hoursRemaining + domain.taskHours) * 100) / 100;
      });

      // Use PROPORTIONAL ticket hours (allocated based on time horizon, like tasks)
      consultantBreakdown.forEach(consultant => {
        // Get proportionally allocated ticket hours for this consultant (from time horizon)
        const proportionalTicketHours = consultantTicketHours[consultant.consultant] || 0;
        // Keep original for reference
        const originalTicketHours = consultant.openTicketHoursRemaining || 0;

        console.log(`   ${consultant.consultant}: ${Math.round(proportionalTicketHours)}h PROPORTIONAL (from ${consultant.openTicketCount} tickets, ${Math.round(originalTicketHours)}h total remaining)`);

        // Update consultant with PROPORTIONAL ticket hours
        consultant.ticketHours = Math.round(proportionalTicketHours * 100) / 100;
        consultant.totalHours = consultant.ticketHours + consultant.taskHours;
        consultant.isOverAllocated = consultant.totalHours > consultant.availableCapacity;
      });

      console.log(`✅ Allocated ticket hours to ${consultantBreakdown.length} consultants`);

      // 7c. NEW CONTRACT-BASED ALLOCATION: Calculate projected ticket hours
      // Uses: 100% of contracted hours × (Avg Hours per Ticket Type × Open Ticket Count)
      // This replaces the old historical contribution method
      console.log('\n📊 === CONTRACT-BASED TICKET HOURS ALLOCATION ===');
      console.log('📋 New Logic: Allocates contracted hours based on Avg Hours × Open Ticket Count per Domain');

      // Get contract-based allocation data
      let contractAllocationData;
      try {
        contractAllocationData = await contractAllocation.calculateContractBasedAllocation(
          pool,
          vipTrackingPool,
          excludedTicketStatuses,
          includedTicketStatuses,
          normalizeDomain,
          timeHorizonDays
        );
        console.log('✅ Contract-based allocation calculated successfully');
      } catch (contractError) {
        console.error('⚠️ Error calculating contract-based allocation:', contractError.message);
        // Fall back to using contracted hours without ticket type averages
        contractAllocationData = {
          success: false,
          allocation: { totalAllocatedHours: totalMonthlyHours, domainAllocations: {} },
          contractData: { totalContractedHours: totalMonthlyHours },
          ticketTypeAverages: {}
        };
      }

      // Extract key data from contract allocation
      const { allocation: contractAlloc, contractData, ticketTypeAverages } = contractAllocationData;
      const projectedTotalTicketHours = contractAlloc.totalAllocatedHours || totalMonthlyHours;
      const projectionMultiplier = timeHorizonDays / 30; // For reference/display

      console.log(`\n💰 CONTRACT-BASED ALLOCATION SUMMARY:`);
      console.log(`   Total Contracted Hours: ${contractData.totalContractedHours}h/month`);
      console.log(`   Active Clients: ${contractData.activeClientCount}`);
      console.log(`   Ticket Type Averages Loaded: ${Object.keys(ticketTypeAverages).length} types`);
      console.log(`   Projected Total Ticket Hours: ${projectedTotalTicketHours}h`);

      // Build domain projected pools from contract allocation
      const domainProjectedPools = {}; // domain -> projected hours pool for that domain
      Object.entries(contractAlloc.domainAllocations || {}).forEach(([domain, data]) => {
        domainProjectedPools[domain] = data.allocatedHours || 0;
        console.log(`   ${domain}: ${data.allocatedHours}h (${data.openTicketCount} tickets × ${data.avgHoursPerTicket.toFixed(2)}h avg)`);
      });

      // Calculate historical hours for comparison (keep for backward compatibility)
      const totalHistoricalVipHours = Object.values(domainHistoricalVipTotals).reduce((sum, h) => sum + h, 0);
      let historicalHoursForActiveDomainsOnly = 0;
      Object.keys(domainHistoricalVipTotals).forEach(domain => {
        const domainTicketCount = domainTotalTicketCounts[domain] || 0;
        if (domainTicketCount > 0) {
          historicalHoursForActiveDomainsOnly += domainHistoricalVipTotals[domain];
        }
      });

      // Now distribute each domain's pool to consultants based on their ticket count share in that domain
      console.log('\n🎯 Distributing domain pools to consultants based on ticket count share:');

      // Track consultant projected hours and their domain breakdown
      const consultantProjectedFromDomains = {}; // consultant -> total projected hours
      const consultantDomainBreakdown = {}; // consultant -> { domain -> { tickets, share, hours } }
      let totalTicketCountForActiveConsultants = 0;

      // For each consultant, calculate their share of each domain's pool
      consultantBreakdown.forEach(consultant => {
        const consultantName = consultant.consultant;
        const consultantDomains = consultantDomainTicketCounts[consultantName] || {};

        consultantProjectedFromDomains[consultantName] = 0;
        consultantDomainBreakdown[consultantName] = {};

        let consultantTotalTickets = 0;
        Object.keys(consultantDomains).forEach(domain => {
          const ticketsInDomain = consultantDomains[domain] || 0;
          const totalTicketsInDomain = domainTotalTicketCounts[domain] || 0;
          const domainPool = domainProjectedPools[domain] || 0;

          consultantTotalTickets += ticketsInDomain;

          if (totalTicketsInDomain > 0 && domainPool > 0) {
            const share = ticketsInDomain / totalTicketsInDomain;
            const hoursFromDomain = Math.round(domainPool * share * 100) / 100;

            consultantProjectedFromDomains[consultantName] += hoursFromDomain;
            consultantDomainBreakdown[consultantName][domain] = {
              tickets: ticketsInDomain,
              totalTickets: totalTicketsInDomain,
              share: Math.round(share * 1000) / 10, // percentage
              domainPool: domainPool,
              hours: hoursFromDomain
            };
          }
        });

        totalTicketCountForActiveConsultants += consultantTotalTickets;
      });

      // Apply calculated values to consultant breakdown
      let sumProjectedHours = 0;
      consultantBreakdown.forEach(consultant => {
        const consultantName = consultant.consultant;
        const projectedTicketHours = Math.round((consultantProjectedFromDomains[consultantName] || 0) * 100) / 100;

        // Get consultant's total tickets across all domains
        const consultantDomains = consultantDomainTicketCounts[consultantName] || {};
        const consultantTotalTickets = Object.values(consultantDomains).reduce((sum, c) => sum + c, 0);
        const overallTicketShare = totalTicketCountForActiveConsultants > 0 ? consultantTotalTickets / totalTicketCountForActiveConsultants : 0;

        // Also track remaining hours for reference
        const consultantRemaining = consultantRemainingHours[consultant.consultant] || 0;
        const remainingShare = totalRemainingHours > 0 ? consultantRemaining / totalRemainingHours : 0;

        // Store the projected hours using TICKET COUNT allocation
        consultant.projectedTicketHours = projectedTicketHours;
        consultant.ticketCount = consultantTotalTickets; // Consultant's total ticket count
        consultant.ticketShare = Math.round(overallTicketShare * 1000) / 10; // Overall ticket count share (for display)
        consultant.domainTicketBreakdown = consultantDomainBreakdown[consultantName]; // Breakdown by domain
        consultant.estimatedTicketHours = Math.round(consultantRemaining * 100) / 100; // Hours remaining (for reference)
        consultant.estimatedShare = Math.round(remainingShare * 1000) / 10; // Remaining share (for reference)
        consultant.projectedTotalHours = consultant.projectedTicketHours + consultant.taskHours;
        consultant.isProjectedOverAllocated = consultant.projectedTotalHours > consultant.availableCapacity;

        sumProjectedHours += projectedTicketHours;

        if (consultantTotalTickets > 0) {
          const domainBreakdownStr = Object.keys(consultantDomainBreakdown[consultantName] || {})
            .map(d => `${d}: ${consultantDomainBreakdown[consultantName][d].hours}h`)
            .join(', ');
          console.log(`   ${consultantName}: ${projectedTicketHours}h projected from ${consultantTotalTickets} tickets (${domainBreakdownStr})`);
        }
      });

      // ALSO apply ticket-count allocation fields to consultantBreakdownOriginal
      // This ensures both breakdowns have the same ticket-count data for validation pages
      consultantBreakdownOriginal.forEach(consultant => {
        const consultantName = consultant.consultant;
        const projectedTicketHours = Math.round((consultantProjectedFromDomains[consultantName] || 0) * 100) / 100;
        const consultantDomains = consultantDomainTicketCounts[consultantName] || {};
        const consultantTotalTickets = Object.values(consultantDomains).reduce((sum, c) => sum + c, 0);
        const overallTicketShare = totalTicketCountForActiveConsultants > 0 ? consultantTotalTickets / totalTicketCountForActiveConsultants : 0;

        consultant.projectedTicketHours = projectedTicketHours;
        consultant.ticketCount = consultantTotalTickets;
        consultant.ticketShare = Math.round(overallTicketShare * 1000) / 10;
        consultant.domainTicketBreakdown = consultantDomainBreakdown[consultantName];
      });

      // Store pool metadata for response - now using CONTRACT-BASED allocation
      const projectedHoursPoolData = {
        totalProjectedTicketHours: projectedTotalTicketHours,
        sumConsultantProjectedHours: Math.round(sumProjectedHours * 100) / 100,
        totalTickets: totalTicketCountForActiveConsultants,
        // Contract-based allocation data (NEW)
        allocationMethod: 'contract_based', // New method identifier
        contractedHoursTotal: contractData.totalContractedHours,
        activeClientCount: contractData.activeClientCount,
        ticketTypeAveragesLoaded: Object.keys(ticketTypeAverages).length,
        // Keep these for backward compatibility
        utilizationRate: Math.round(overallUtilizationRate * 1000) / 10, // Historical utilization for reference
        vipCapacity: totalMonthlyHours,
        rolloverHoursExcluded: totalRolloverHours,
        projectionMultiplier: Math.round(projectionMultiplier * 100) / 100,
        timeHorizonDays: timeHorizonDays,
        domainPools: domainProjectedPools,
        // Contract allocation details for UI display
        contractAllocation: contractAlloc.domainAllocations || {},
        ticketTypeAverages: ticketTypeAverages || {},
        consultantsWithTickets: consultantBreakdown.filter(c => (c.ticketCount || 0) > 0).length,
        consultantsWithRemainingHours: Object.keys(consultantRemainingHours).length
      };

      console.log(`\n📊 VERIFICATION - Pool Distribution:`);
      console.log(`   Pool Total: ${projectedTotalTicketHours}h`);
      console.log(`   Sum of Consultant Projected Hours: ${sumProjectedHours.toFixed(1)}h`);
      console.log(`   Difference: ${Math.abs(projectedTotalTicketHours - sumProjectedHours).toFixed(1)}h`);
      console.log(`✅ Projected hours allocated to ${consultantBreakdown.filter(c => (c.ticketCount || 0) > 0).length} consultants based on ticket count per domain`);

      // 7d. Calculate projected ticket hours for DOMAINS using CONTRACT-BASED ALLOCATION
      // Uses: Avg Hours per Ticket Type × Open Ticket Count per Domain
      console.log('\n📊 === DOMAIN PROJECTED HOURS ALLOCATION (Contract-Based) ===');
      console.log(`💰 Using 100% contracted hours: ${contractData.totalContractedHours}h`);
      console.log(`📋 Allocation: Avg Hours per Type × Open Ticket Count per Domain`);

      // Apply contract-based allocation to domain breakdown
      console.log('\n🎯 Distributing projected hours to domains based on contract allocation:');
      domainBreakdown.forEach(domain => {
        const domainTicketCount = domainTotalTicketCounts[domain.domain] || 0;
        const contractDomainData = (contractAlloc.domainAllocations || {})[domain.domain] || {};

        // Get contract-based projected hours for this domain
        const projectedDomainTicketHours = contractDomainData.allocatedHours || domainProjectedPools[domain.domain] || 0;
        const avgHoursPerTicket = contractDomainData.avgHoursPerTicket || 0;
        const hasHistoricalAvg = contractDomainData.hasHistoricalData || false;

        // Also track remaining hours for reference (legacy)
        const domainRemaining = domainRemainingHours[domain.domain] || 0;
        const remainingShare = totalRemainingHours > 0 ? domainRemaining / totalRemainingHours : 0;

        // Historical data for reference/comparison
        const domainHistoricalHours = domainHistoricalVipTotals[domain.domain] || 0;
        const historicalShare = (domainTicketCount > 0 && historicalHoursForActiveDomainsOnly > 0)
          ? domainHistoricalHours / historicalHoursForActiveDomainsOnly : 0;

        // Store projected hours using CONTRACT-BASED allocation
        domain.projectedTicketHours = projectedDomainTicketHours;
        domain.ticketCount = domainTicketCount;
        domain.avgHoursPerTicket = Math.round(avgHoursPerTicket * 100) / 100;
        domain.hasHistoricalAvg = hasHistoricalAvg;
        domain.hoursRemaining = Math.round(domainRemaining * 100) / 100;
        domain.remainingShare = Math.round(remainingShare * 1000) / 10;
        domain.historicalHours = Math.round(domainHistoricalHours * 100) / 100;
        domain.historicalShare = Math.round(historicalShare * 1000) / 10;

        // Update ticketHours to use projected value
        domain.ticketHours = projectedDomainTicketHours;
        domain.totalHours = Math.round((projectedDomainTicketHours + domain.taskHours) * 100) / 100;

        // Add calculation formula for display
        domain.allocationFormula = `${domainTicketCount} tickets × ${avgHoursPerTicket.toFixed(2)}h avg = ${projectedDomainTicketHours}h`;

        if (projectedDomainTicketHours > 0) {
          const dataSource = hasHistoricalAvg ? 'historical' : 'default';
          console.log(`   ${domain.domain}: ${projectedDomainTicketHours}h (${domainTicketCount} tickets × ${avgHoursPerTicket.toFixed(2)}h avg [${dataSource}])`);
        }
      });

      // Calculate total projected hours
      const totalDomainProjectedHours = domainBreakdown.reduce((sum, d) => sum + (d.projectedTicketHours || 0), 0);
      const totalConsultantProjectedHours = consultantBreakdown.reduce((sum, c) => sum + (c.projectedTicketHours || 0), 0);

      console.log(`\n✅ Projected hours allocated to ${domainBreakdown.filter(d => d.projectedTicketHours > 0).length} domains based on contract allocation`);
      console.log(`\n📊 TOTALS VERIFICATION:`);
      console.log(`   Contracted Hours Pool: ${contractData.totalContractedHours}h`);
      console.log(`   Sum of domain projected hours: ${totalDomainProjectedHours.toFixed(1)}h`);
      console.log(`   Sum of consultant projected hours: ${totalConsultantProjectedHours.toFixed(1)}h`);
      console.log(`   Calculation Method: Avg Hours per Ticket Type × Open Ticket Count`);

      // Update pool metadata with domain info
      projectedHoursPoolData.domainsWithHistoricalHours = Object.keys(domainHistoricalVipTotals).length;
      projectedHoursPoolData.totalHistoricalVipHours = totalHistoricalVipHours;

      // 8. Calculate summary data
      const totalHours = consultantBreakdown.reduce((sum, c) => sum + (parseFloat(c.totalHours) || 0), 0);
      const totalDomainHours = domainBreakdown.reduce((sum, d) => sum + (parseFloat(d.totalHours) || 0), 0);

      console.log(`✅ Returning data for ${targetMonth}: ${domainDataEnriched.length} domains, ${consultantData.length} consultants, ${projectData.length} projects`);
      console.log(`📊 Total hours: ${totalHours}, Total domain hours: ${totalDomainHours}`);

      // 9. Return real database data
      res.json({
        success: true,
        data: {
          targetMonth: targetMonth,
          domainAllocations: domainAllocations,
          consultantBreakdown: consultantBreakdown,
          domainBreakdown: domainBreakdown,
          consultantBreakdownOriginal: consultantBreakdownOriginal,
          domainBreakdownOriginal: domainBreakdownOriginal,
          consultantDomainCapacityAllocation: consultantDomainCapacityAllocation, // NEW: Per-consultant domain capacity allocation
          vipTrackingData: {
            totalAvailableHours: Math.round(totalVipHours),
            monthlyHours: Math.round(totalMonthlyHours),
            rolloverHours: Math.round(totalRolloverHours),
            clientCount: vipClientCount
          },
          kantataProjectCapacity: projectData.map(p => ({
            projectName: p.project,
            activeTasks: p.task_count,
            teamMembers: Math.ceil(p.task_count / 3), // Estimate
            totalEstimatedHours: Math.round(p.total_hours),
            remainingHours: Math.round(p.total_hours * 0.7), // Estimate 70% remaining
            completionPercentage: 30 // Estimate
          })),
          kantataSummary: {
            activeTasks: projectData.reduce((sum, p) => sum + p.task_count, 0),
            taskOwners: consultantData.length,
            activeProjects: projectData.length,
            totalEstimatedHours: Math.round(consultantData.reduce((sum, c) => sum + c.total_hours, 0)),
            totalLoggedHours: Math.round(consultantData.reduce((sum, c) => sum + c.total_hours * 0.3, 0)),
            totalRemainingHours: Math.round(consultantData.reduce((sum, c) => sum + c.total_hours * 0.7, 0))
          },
          summary: {
            targetMonth: targetMonth,
            timeHorizonDays: timeHorizonDays,
            workingDaysInHorizon: workingDaysInHorizon,
            horizonStartDate: todayStr,
            horizonEndDate: horizonEndStr,
            totalAvailableHours: Math.round(totalVipHours),
            totalAllocatedHours: totalDomainHours,
            totalTeamMembers: consultantBreakdown.length,
            averageHoursPerTeamMember: consultantBreakdown.length > 0 ?
              Math.round(totalHours / consultantBreakdown.length) : 0,
            capacityCalculation: `Time Horizon: ${workingDaysInHorizon} working days × 8h/day × 100% = ${horizonBillableCapacity}h per consultant`,
            // Pipeline/Projection totals for transparency
            totalPipelineHours: Math.round(Object.values(domainPipelineHours).reduce((sum, h) => sum + h, 0) * 100) / 100,
            totalPipelineTaskCount: Object.values(domainPipelineCount).reduce((sum, c) => sum + c, 0),
            totalTaskHours: Math.round(Object.values(domainTaskHours).reduce((sum, h) => sum + h, 0) * 100) / 100
          },
          // NEW: Projected Hours Pool based on hours remaining share
          projectedHoursPool: projectedHoursPoolData,
          // NEW: Utilization rate data for reference
          utilizationData: {
            overallUtilizationRate: Math.round(overallUtilizationRate * 1000) / 10,
            monthsAnalyzed: utilizationPoolData.monthsAnalyzed,
            totalContractedHours: utilizationPoolData.totalContractedHours,
            totalUsedHours: utilizationPoolData.totalUsedHours,
            monthlyBreakdown: utilizationPoolData.monthlyBreakdown.slice(-6) // Last 6 months for reference
          },
          // NEW: Upcoming PTO and Holidays for validation pages
          upcomingPTO: upcomingPTO,
          upcomingHolidays: upcomingHolidays,
          totalHolidayHours: totalHolidayHours
        }
      });

    } catch (error) {
      console.error('❌ Error in simple VIP metrics:', error);
      res.status(500).json({
        success: false,
        error: error.message,
        stack: error.stack
      });
    }
  }

  // Simplified versions of other endpoints
  static async testQuery(req, res) {
    try {
      res.json({
        success: true,
        message: "Simple controller test endpoint working"
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }

  static async getCapacityMetrics(req, res) {
    try {
      res.json({
        success: true,
        message: "Use /api/capacity/vip-metrics for capacity data",
        redirectTo: "/api/capacity/vip-metrics"
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }

  static async getAllocationTrends(req, res) {
    try {
      res.json({
        success: true,
        message: "Allocation trends - simplified version",
        data: {
          trends: [{
            date: new Date().toISOString().split('T')[0],
            tasksCreated: 10,
            activeConsultants: 15,
            activeProjects: 8,
            hoursLogged: 120
          }]
        }
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }

  static async getConsultantList(req, res) {
    try {
      res.json({
        success: true,
        message: "Use /api/capacity/vip-metrics for consultant data",
        data: {
          consultants: [],
          summary: { message: "Consultant data available in vip-metrics endpoint" }
        }
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }

  static async getConsultantDetails(req, res) {
    try {
      res.json({
        success: true,
        message: "Consultant details - simplified version",
        data: {
          consultant: req.params.consultant || "Unknown",
          message: "Detailed consultant data available in main dashboard"
        }
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }

  static async debugDb(req, res) {
    try {
      const [result] = await pool.query('SELECT 1 as test');
      res.json({
        success: true,
        message: 'Simple controller database connection working',
        result: result
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }

  // Debug endpoint to check PTO data for a specific consultant
  static async debugPTO(req, res) {
    try {
      const { consultant, days } = req.query;
      const timeHorizonDays = parseInt(days) || 30;

      // Calculate date range
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const horizonEnd = new Date(today);
      horizonEnd.setDate(horizonEnd.getDate() + timeHorizonDays);

      const todayStr = today.toISOString().split('T')[0];
      const horizonEndStr = horizonEnd.toISOString().split('T')[0];

      // Get all PTO entries for the consultant (if specified) or all
      let ptoQuery = `
        SELECT consultant_name, pto_date, hours
        FROM PTO_Calendar
        WHERE pto_date >= ? AND pto_date <= ?
      `;
      const ptoParams = [todayStr, horizonEndStr];

      if (consultant) {
        ptoQuery += ` AND consultant_name LIKE ?`;
        ptoParams.push(`%${consultant}%`);
      }
      ptoQuery += ` ORDER BY consultant_name, pto_date ASC`;

      const [ptoEntries] = await pool.query(ptoQuery, ptoParams);

      // Get company holidays
      const [holidays] = await pool.query(`
        SELECT holiday_name, holiday_date, hours_off
        FROM Company_Holidays
        WHERE holiday_date >= ? AND holiday_date <= ?
        ORDER BY holiday_date ASC
      `, [todayStr, horizonEndStr]);

      const totalHolidayHours = holidays.reduce((sum, h) => sum + parseFloat(h.hours_off || 0), 0);

      // Calculate working days
      let workingDays = 0;
      const current = new Date(today);
      while (current <= horizonEnd) {
        const dayOfWeek = current.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6) workingDays++;
        current.setDate(current.getDate() + 1);
      }

      // Group PTO by consultant
      const ptoByConsultant = {};
      ptoEntries.forEach(p => {
        if (!ptoByConsultant[p.consultant_name]) {
          ptoByConsultant[p.consultant_name] = { entries: [], totalHours: 0 };
        }
        ptoByConsultant[p.consultant_name].entries.push({
          date: p.pto_date,
          hours: p.hours
        });
        ptoByConsultant[p.consultant_name].totalHours += parseFloat(p.hours || 0);
      });

      // Calculate capacity for each consultant
      const baseCapacity = workingDays * 8;
      const consultantCapacity = {};
      Object.keys(ptoByConsultant).forEach(name => {
        const ptoHours = ptoByConsultant[name].totalHours;
        consultantCapacity[name] = {
          baseCapacity: baseCapacity,
          ptoHours: ptoHours,
          holidayHours: totalHolidayHours,
          availableCapacity: baseCapacity - ptoHours - totalHolidayHours
        };
      });

      res.json({
        success: true,
        dateRange: { start: todayStr, end: horizonEndStr, days: timeHorizonDays },
        workingDays: workingDays,
        baseCapacity: baseCapacity,
        holidays: {
          count: holidays.length,
          totalHours: totalHolidayHours,
          entries: holidays
        },
        ptoByConsultant: ptoByConsultant,
        consultantCapacity: consultantCapacity,
        summary: {
          consultantsWithPTO: Object.keys(ptoByConsultant).length,
          totalPTOEntries: ptoEntries.length
        }
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  }

  // Simplified stubs for other methods
  static async createConsultantActivityTable(req, res) {
    res.json({ success: true, message: "Method simplified" });
  }

  static async testDomainAllocation(req, res) {
    res.json({ success: true, message: "Method simplified" });
  }

  static async auditConsultantAssignments(req, res) {
    res.json({ success: true, message: "Method simplified" });
  }

  // NEW: Validation endpoint for capacity hour breakdowns
  static async getCapacityValidation(req, res) {
    console.log('🔍 CAPACITY VALIDATION REQUEST');
    console.log('Query params:', req.query);

    try {
      const { month, type, consultant, domain } = req.query;
      const targetMonth = month || new Date().toISOString().slice(0, 7);

      console.log(`🔍 Getting validation data for ${targetMonth} - Type: ${type}, Consultant: ${consultant}, Domain: ${domain}`);

      const validationData = {};

      // 1. VIP HOURS ALLOCATION BREAKDOWN (Show domain/consultant allocation)
      if (!type || type === 'vip') {
        console.log('💎 Getting VIP allocation breakdown...');

        // Get total VIP hours from VIP_Tracking (Monthly_Hours only, excluding rollover)
        const [totalVipData] = await vipTrackingPool.query(`
          SELECT
            SUM(Monthly_Hours) as total_vip_hours,
            COUNT(*) as total_clients
          FROM Clients_Table
          WHERE Monthly_Hours IS NOT NULL
          AND (On_Hold IS NULL OR On_Hold = 0)
          AND Monthly_Hours > 0
        `);

        const totalVipHours = totalVipData[0]?.total_vip_hours || 0;
        const totalClients = totalVipData[0]?.total_clients || 0;

        // If filtering by domain, show allocation for that domain
        if (domain) {
          // Get domain percentage from All_tickets
          const [domainPercentage] = await pool.query(`
            SELECT
              COUNT(*) * 100.0 / (SELECT COUNT(*) FROM All_tickets WHERE Type IS NOT NULL AND Type != '') as percentage
            FROM All_tickets
            WHERE Type = ?
          `, [domain]);

          const domainPercent = parseFloat(domainPercentage[0]?.percentage || 0);
          const allocatedHours = Math.round((domainPercent / 100) * totalVipHours);
          const percentFormatted = domainPercent.toFixed(1);

          validationData.vipHours = {
            summary: {
              totalVipHours: totalVipHours,
              totalClients: totalClients,
              domainPercentage: percentFormatted,
              allocatedToDomain: allocatedHours
            },
            breakdown: [{
              allocation_type: 'Domain Allocation',
              target: domain,
              percentage: percentFormatted,
              allocated_hours: allocatedHours,
              explanation: `${percentFormatted}% of total VIP hours allocated to ${domain} domain`
            }],
            explanation: `${allocatedHours} VIP hours allocated to ${domain} domain (${percentFormatted}% of ${totalVipHours} total VIP hours)`
          };
        }
        // If filtering by consultant, show allocation for that consultant
        else if (consultant) {
          // Get consultant's domains and calculate allocation
          const [consultantDomains] = await pool.query(`
            SELECT
              mt.Domain,
              COUNT(*) as task_count,
              COUNT(*) * 100.0 / (SELECT COUNT(*) FROM Mavenlink_Tasks WHERE Owner = ? AND Domain IS NOT NULL) as domain_percentage
            FROM Mavenlink_Tasks mt
            INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name            WHERE mt.Owner = ?
            AND mt.Domain IS NOT NULL
            AND ph.is_active = 1
            GROUP BY mt.Domain
            ORDER BY task_count DESC
          `, [consultant, consultant]);

          let totalAllocatedToConsultant = 0;
          const consultantAllocation = [];

          for (const consultantDomain of consultantDomains) {
            // Get domain percentage from tickets
            const [domainPercentage] = await pool.query(`
              SELECT
                COUNT(*) * 100.0 / (SELECT COUNT(*) FROM All_tickets WHERE Type IS NOT NULL AND Type != '') as percentage
              FROM All_tickets
              WHERE Type = ?
          `, [consultantDomain.Domain]);

            // Get count of active consultants in this domain
            const [domainConsultantCount] = await pool.query(`
              SELECT COUNT(DISTINCT consultant_name) as consultant_count
              FROM Consultant_Activity
              WHERE domain = ?
            `, [consultantDomain.Domain]);

            const domainPercent = parseFloat(domainPercentage[0]?.percentage || 0);
            const domainVipHours = Math.round((domainPercent / 100) * totalVipHours);
            const percentFormatted = domainPercent.toFixed(1);
            const consultantsInDomain = parseInt(domainConsultantCount[0]?.consultant_count || 1);

            // Calculate consultant's fair share of domain hours based on number of consultants in domain
            const consultantShare = Math.round(domainVipHours / consultantsInDomain);
            totalAllocatedToConsultant += consultantShare;

            consultantAllocation.push({
              allocation_type: 'Consultant Domain Share',
              target: `${consultant} - ${consultantDomain.Domain}`,
              domain: consultantDomain.Domain,
              domain_percentage: percentFormatted,
              consultant_tasks: consultantDomain.task_count,
              allocated_hours: consultantShare,
              consultants_in_domain: consultantsInDomain,
              explanation: `${consultantShare}h from ${consultantDomain.Domain} domain (${domainVipHours}h ÷ ${consultantsInDomain} consultants, ${consultantDomain.task_count} tasks)`
            });
          }

          validationData.vipHours = {
            summary: {
              totalVipHours: totalVipHours,
              totalClients: totalClients,
              allocatedToConsultant: totalAllocatedToConsultant,
              domainsWorked: consultantDomains.length
            },
            breakdown: consultantAllocation,
            explanation: `${totalAllocatedToConsultant} VIP hours allocated to ${consultant} across ${consultantDomains.length} domains`
          };
        }
        // General case - show overall allocation
        else {
          validationData.vipHours = {
            summary: {
              totalVipHours: totalVipHours,
              totalClients: totalClients,
              allocationMethod: 'Domain-based percentage allocation'
            },
            breakdown: [{
              allocation_type: 'Overall VIP Capacity',
              target: 'All Domains',
              allocated_hours: totalVipHours,
              explanation: `${totalVipHours} total VIP hours from ${totalClients} clients, allocated to domains based on ticket distribution percentages`
            }],
            explanation: `${totalVipHours} total VIP hours distributed across domains based on historical ticket volume percentages`
          };
        }
      }

      // 2. MAVENLINK TASK HOURS BREAKDOWN
      if (!type || type === 'tasks') {
        console.log('📋 Getting Mavenlink task hours breakdown...');

        let taskQuery = `
          SELECT
            mt.task_title,
            mt.\`Project Name\` as project_name,
            mt.Owner as owner_field,
            CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
            COALESCE(time_logged.actual_hours, 0) as actual_hours,
            GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - COALESCE(time_logged.actual_hours, 0)) as remaining_hours,
            mt.Status,
            mt.Start_Date,
            mt.Due_Date,
            mt.Task_id
          FROM Mavenlink_Tasks mt
          INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name          LEFT JOIN (
            SELECT
              task_id,
              SUM(COALESCE(hours, 0)) as actual_hours
            FROM Mavenlink_Time_Entries
            GROUP BY task_id
          ) time_logged ON mt.task_id = time_logged.task_id
          WHERE mt.Owner IS NOT NULL
          AND mt.Owner != ''
          AND LOWER(mt.Status) NOT IN ('complete', 'done', 'completed', 'closed')
          AND ph.is_active = 1
        `;

        const queryParams = [];

        // Filter by consultant if specified (must handle multi-owner case)
        if (consultant) {
          taskQuery += ` AND (mt.Owner = ? OR mt.Owner LIKE CONCAT(?, ',%') OR mt.Owner LIKE CONCAT('%,', ?) OR mt.Owner LIKE CONCAT('%,', ?, ',%'))`;
          queryParams.push(consultant, consultant, consultant, consultant);
        }

        // Filter by domain if specified
        if (domain) {
          taskQuery += ` AND mt.Domain = ?`;
          queryParams.push(domain);
        }

        taskQuery += ` ORDER BY remaining_hours DESC, mt.Due_Date ASC`;

        const [rawTaskBreakdown] = await pool.query(taskQuery, queryParams);

        // Name alias mapping (Kantata name → Consultant_Activity name)
        const nameAliases = {};

        // Split multi-owner tasks and distribute hours evenly
        const taskBreakdown = [];
        for (const task of rawTaskBreakdown) {
          const owners = task.owner_field.split(',').map(name => name.trim());
          const ownerCount = owners.length;

          // If filtering by consultant, only create entries for that consultant
          const ownersToProcess = consultant
            ? owners.filter(owner => {
                const normalized = nameAliases[owner] || owner;
                return normalized === consultant;
              })
            : owners;

          for (const ownerName of ownersToProcess) {
            const normalizedName = nameAliases[ownerName] || ownerName;

            // Split hours evenly among all owners
            const splitEstimatedHours = parseFloat(task.estimated_hours) / ownerCount;
            const splitActualHours = parseFloat(task.actual_hours) / ownerCount;
            const splitRemainingHours = parseFloat(task.remaining_hours) / ownerCount;

            // Get utilization percentage for this consultant
            const [consultantInfo] = await pool.query(
              'SELECT utilization_percentage FROM Consultant_Activity WHERE consultant_name = ?',
              [normalizedName]
            );

            taskBreakdown.push({
              task_title: ownerCount > 1 ? `${task.task_title} (${ownerCount} owners)` : task.task_title,
              project_name: task.project_name,
              assigned_consultant: normalizedName,
              original_owner_field: task.owner_field,
              owner_count: ownerCount,
              estimated_hours: splitEstimatedHours,
              actual_hours: splitActualHours,
              remaining_hours: splitRemainingHours,
              Status: task.Status,
              Start_Date: task.Start_Date,
              Due_Date: task.Due_Date,
              Task_id: task.Task_id,
              utilization_percentage: consultantInfo[0]?.utilization_percentage || 80.00
            });
          }
        }

        // Helper function to parse date string in local timezone (avoids UTC offset issues)
        function parseLocalDate(dateInput) {
          if (!dateInput) return null;
          // If it's already a Date object from MySQL, extract the date parts and create local date
          // This avoids timezone issues where UTC midnight becomes previous day in local timezone
          if (dateInput instanceof Date) {
            // Use UTC values to get the actual date components MySQL stored
            const year = dateInput.getUTCFullYear();
            const month = dateInput.getUTCMonth();
            const day = dateInput.getUTCDate();
            return new Date(year, month, day);
          }
          if (typeof dateInput === 'string' && dateInput.match(/^\d{4}-\d{2}-\d{2}$/)) {
            const [year, month, day] = dateInput.split('-').map(Number);
            return new Date(year, month - 1, day);
          }
          return new Date(dateInput);
        }

        // Helper function to calculate working days between dates (Mon-Fri, excluding weekends)
        function getWorkingDays(startDate, endDate) {
          if (!startDate || !endDate) return 0;

          const start = parseLocalDate(startDate);
          const end = parseLocalDate(endDate);

          if (start > end) return 0;

          let workingDays = 0;
          const current = new Date(start);

          while (current <= end) {
            const dayOfWeek = current.getDay();
            if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Not Sunday (0) or Saturday (6)
              workingDays++;
            }
            current.setDate(current.getDate() + 1);
          }

          return workingDays;
        }

        // Helper function to get working days in a specific month within a date range
        function getWorkingDaysInMonthRange(year, month, rangeStart, rangeEnd) {
          if (!rangeStart || !rangeEnd) return 0;

          const monthStart = new Date(year, month - 1, 1);
          const monthEnd = new Date(year, month, 0); // Last day of month

          // Find overlap between month and task range
          const overlapStart = new Date(Math.max(monthStart, parseLocalDate(rangeStart)));
          const overlapEnd = new Date(Math.min(monthEnd, parseLocalDate(rangeEnd)));

          if (overlapStart > overlapEnd) return 0;

          return getWorkingDays(overlapStart, overlapEnd);
        }

        // Add proportional allocation to each task
        const tasksWithAllocation = taskBreakdown.map(task => {
          const startDate = task.Start_Date;
          const dueDate = task.Due_Date;
          const estimatedHours = parseFloat(task.estimated_hours) || 0;
          const remainingHours = parseFloat(task.remaining_hours) || 0;

          // CRITICAL FIX: For behind-schedule tasks, use remaining duration not total duration
          const today = new Date();
          const taskStartDate = parseLocalDate(startDate);
          const taskDueDate = parseLocalDate(dueDate);

          // Determine relevant task duration
          let relevantStartDate = startDate;
          let relevantTaskDuration;

          if (taskStartDate <= today && taskDueDate >= today) {
            // Task is in progress - use remaining duration (today to due date)
            relevantStartDate = today.toISOString().split('T')[0];
            relevantTaskDuration = getWorkingDays(today, dueDate);
          } else {
            // Task hasn't started yet or already ended - use total duration
            relevantTaskDuration = getWorkingDays(startDate, dueDate);
          }

          // If no valid date range, assign all hours to current month
          if (relevantTaskDuration === 0 || !startDate || !dueDate) {
            const currentMonth = new Date().getMonth() + 1;
            const currentYear = new Date().getFullYear();

            return {
              ...task,
              totalWorkingDays: 0,
              monthlyAllocation: [{
                year: currentYear,
                month: currentMonth,
                workingDays: 0,
                estimatedHours: estimatedHours,
                remainingHours: remainingHours,
                percentage: 100,
                note: 'No date range - assigned to current month'
              }],
              hasValidDates: false
            };
          }

          // Calculate allocation for each month in the REMAINING range (from relevant start to due date)
          const monthlyAllocation = [];
          const startYear = parseLocalDate(relevantStartDate).getFullYear();
          const startMonth = parseLocalDate(relevantStartDate).getMonth() + 1;
          const endYear = parseLocalDate(dueDate).getFullYear();
          const endMonth = parseLocalDate(dueDate).getMonth() + 1;

          for (let year = startYear; year <= endYear; year++) {
            const monthStart = (year === startYear) ? startMonth : 1;
            const monthEnd = (year === endYear) ? endMonth : 12;

            for (let month = monthStart; month <= monthEnd; month++) {
              const workingDaysInMonth = getWorkingDaysInMonthRange(year, month, relevantStartDate, dueDate);

              if (workingDaysInMonth > 0) {
                const percentage = (workingDaysInMonth / relevantTaskDuration) * 100;
                const allocatedEstimated = (estimatedHours * workingDaysInMonth) / relevantTaskDuration;
                const allocatedRemaining = (remainingHours * workingDaysInMonth) / relevantTaskDuration;

                monthlyAllocation.push({
                  year: year,
                  month: month,
                  workingDays: workingDaysInMonth,
                  estimatedHours: Math.round(allocatedEstimated * 100) / 100, // Round to 1 decimal
                  remainingHours: Math.round(allocatedRemaining * 100) / 100,
                  percentage: Math.round(percentage * 100) / 100
                });
              }
            }
          }

          return {
            ...task,
            totalWorkingDays: relevantTaskDuration,
            monthlyAllocation: monthlyAllocation,
            hasValidDates: true
          };
        });

        // Filter tasks to only include those with hours allocated to the target month
        const [targetYear, targetMonthNum] = targetMonth.split('-').map(Number);

        const tasksForTargetMonth = tasksWithAllocation.filter(task => {
          // Check if task has allocation for the target month
          if (!task.monthlyAllocation || task.monthlyAllocation.length === 0) return false;

          return task.monthlyAllocation.some(allocation =>
            allocation.year === targetYear &&
            allocation.month === targetMonthNum &&
            allocation.remainingHours > 0
          );
        });

        // Update each task to show only the target month's allocation
        const tasksWithTargetMonthHours = tasksForTargetMonth.map(task => {
          const targetMonthAllocation = task.monthlyAllocation.find(
            allocation => allocation.year === targetYear && allocation.month === targetMonthNum
          );

          return {
            ...task,
            // Override totals with target month's allocated hours
            allocated_estimated_hours: targetMonthAllocation?.estimatedHours || 0,
            allocated_remaining_hours: targetMonthAllocation?.remainingHours || 0,
            allocated_working_days: targetMonthAllocation?.workingDays || 0,
            allocated_percentage: targetMonthAllocation?.percentage || 0,
            // Keep original totals for reference
            total_estimated_hours: task.estimated_hours,
            total_remaining_hours: task.remaining_hours
          };
        });

        // Calculate task totals with proper number handling (using target month allocated hours)
        const totalEstimatedHours = tasksWithTargetMonthHours.reduce((sum, task) => sum + (parseFloat(task.allocated_estimated_hours) || 0), 0);
        const totalActualHours = taskBreakdown.reduce((sum, task) => sum + (parseFloat(task.actual_hours) || 0), 0);
        const totalRemainingHours = tasksWithTargetMonthHours.reduce((sum, task) => sum + (parseFloat(task.allocated_remaining_hours) || 0), 0);

        const taskSummary = {
          totalTasks: tasksWithTargetMonthHours.length,
          totalEstimatedHours: Math.round(totalEstimatedHours * 100) / 100,
          totalActualHours: totalActualHours,
          totalRemainingHours: Math.round(totalRemainingHours * 100) / 100,
          uniqueConsultants: [...new Set(tasksWithTargetMonthHours.map(task => task.assigned_consultant))].length,
          uniqueProjects: [...new Set(tasksWithTargetMonthHours.map(task => task.project_name))].length,
          targetMonth: targetMonth
        };

        validationData.taskHours = {
          summary: taskSummary,
          breakdown: tasksWithTargetMonthHours,
          explanation: `Task hours come from ${taskSummary.totalTasks} active Mavenlink tasks across ${taskSummary.uniqueProjects} projects for ${targetMonth}, with ${totalRemainingHours.toFixed(1)} hours allocated to this month based on working days. Only tasks with work scheduled in ${targetMonth} are shown.`
        };
      }

      // 3. CONSULTANT-SPECIFIC BREAKDOWN
      if (consultant) {
        console.log(`👤 Getting detailed breakdown for consultant: ${consultant}`);

        // Get consultant's tickets (VIP/ticket work - no time tracking integration)
        // DATA QUALITY: Only include tickets with Type field filled in
        const [consultantTickets] = await pool.query(`
          SELECT
            at.Ticket_id as ticket_number,
            at.Subject as title,
            at.\`ETC Date\` as etc_date,
            at.Status as status,
            CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
            0 as actual_hours,
            CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as remaining_hours,
            at.Type as domain
          FROM All_tickets at
          WHERE at.Agent = ?
          AND at.Status NOT IN ('Complete', 'Resolved', 'Closed')
          AND at.Type IS NOT NULL
          AND at.Type != ''
          ORDER BY remaining_hours DESC, at.\`ETC Date\` ASC
        `, [consultant]);

        // Get consultant's tasks (filtered to this consultant only) - now includes monthly allocation
        const consultantTasks = validationData.taskHours?.breakdown?.filter(task => task.assigned_consultant === consultant) || [];

        // Get consultant's utilization info
        const [consultantInfo] = await pool.query(`
          SELECT
            consultant_name,
            domain,
            utilization_percentage,
            last_updated
          FROM Consultant_Activity
          WHERE consultant_name = ?
        `, [consultant]);

        // Calculate totals with proper number handling
        const ticketEstimatedHours = consultantTickets.reduce((sum, ticket) => sum + (parseFloat(ticket.estimated_hours) || 0), 0);
        const ticketRemainingHours = consultantTickets.reduce((sum, ticket) => sum + (parseFloat(ticket.remaining_hours) || 0), 0);
        const taskEstimatedHours = consultantTasks.reduce((sum, task) => sum + (parseFloat(task.estimated_hours) || 0), 0);
        const taskRemainingHours = consultantTasks.reduce((sum, task) => sum + (parseFloat(task.remaining_hours) || 0), 0);

        const consultantSummary = {
          tickets: {
            count: consultantTickets.length,
            totalEstimatedHours: ticketEstimatedHours,
            totalRemainingHours: ticketRemainingHours
          },
          tasks: {
            count: consultantTasks.length,
            totalEstimatedHours: taskEstimatedHours,
            totalRemainingHours: taskRemainingHours
          },
          utilizationInfo: consultantInfo[0] || null
        };

        validationData.consultantDetail = {
          consultant: consultant,
          summary: consultantSummary,
          tickets: consultantTickets,
          tasks: consultantTasks,
          explanation: `${consultant} has ${consultantSummary.tickets.count} open tickets (${ticketRemainingHours.toFixed(1)}h remaining) and ${consultantSummary.tasks.count} active tasks (${taskRemainingHours.toFixed(1)}h remaining). Utilization: ${consultantInfo[0]?.utilization_percentage || 80}%`
        };
      }

      // 4. DOMAIN-SPECIFIC BREAKDOWN
      if (domain) {
        console.log(`🎯 Getting detailed breakdown for domain: ${domain}`);

        // Get tickets for this domain (VIP/ticket work - no time tracking integration)
        // DATA QUALITY: Only include tickets with Type field filled in (already filtered by WHERE at.Type = ?)
        const [domainTickets] = await pool.query(`
          SELECT
            at.Agent as assigned_consultant,
            COUNT(*) as ticket_count,
            SUM(CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2))) as total_estimated_hours,
            SUM(CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2))) as total_remaining_hours
          FROM All_tickets at
          LEFT JOIN Consultant_Activity ca ON at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
          WHERE at.Type = ?
          AND at.Type IS NOT NULL
          AND at.Type != ''
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          AND at.Status NOT IN ('Complete', 'Resolved', 'Closed')
          GROUP BY at.Agent
          ORDER BY total_remaining_hours DESC
        `, [domain]);

        // Calculate domain totals with proper number handling
        const domainTotalEstimated = domainTickets.reduce((sum, consultant) => sum + (parseFloat(consultant.total_estimated_hours) || 0), 0);
        const domainTotalRemaining = domainTickets.reduce((sum, consultant) => sum + (parseFloat(consultant.total_remaining_hours) || 0), 0);

        const domainSummary = {
          totalTickets: domainTickets.reduce((sum, consultant) => sum + consultant.ticket_count, 0),
          totalEstimatedHours: domainTotalEstimated,
          totalRemainingHours: domainTotalRemaining,
          uniqueConsultants: domainTickets.length
        };

        validationData.domainDetail = {
          domain: domain,
          summary: domainSummary,
          consultantBreakdown: domainTickets,
          explanation: `${domain} domain has ${domainSummary.totalTickets} open tickets across ${domainSummary.uniqueConsultants} consultants, with ${domainTotalRemaining.toFixed(1)} hours of remaining work.`
        };
      }

      // 5. GET PTO DATA FOR TARGET MONTH
      console.log('🏖️ Getting PTO data for validation...');
      const [year, monthNum] = targetMonth.split('-').map(Number);
      const monthStart = new Date(year, monthNum - 1, 1);
      const monthEnd = new Date(year, monthNum, 0);

      let ptoQuery = `
        SELECT
          consultant_name,
          pto_date,
          hours,
          pto_type,
          event_title
        FROM PTO_Calendar
        WHERE pto_date >= ? AND pto_date <= ?
      `;
      const ptoParams = [monthStart, monthEnd];

      // Filter by consultant if specified
      if (consultant) {
        ptoQuery += ` AND consultant_name = ?`;
        ptoParams.push(consultant);
      }

      // Filter by domain if specified (need to join with Consultant_Activity)
      // NOTE: PTO_Calendar.consultant_name is utf8mb4_unicode_ci but Consultant_Activity.consultant_name is utf8mb4_0900_ai_ci
      if (domain) {
        ptoQuery += ` AND consultant_name COLLATE utf8mb4_0900_ai_ci IN (
          SELECT consultant_name FROM Consultant_Activity WHERE domain = ?
        )`;
        ptoParams.push(domain);
      }

      ptoQuery += ` ORDER BY pto_date ASC, consultant_name ASC`;

      const [ptoEntries] = await pool.query(ptoQuery, ptoParams);

      // Calculate PTO summary
      const ptoByConsultant = {};
      let totalPTOHours = 0;

      ptoEntries.forEach(entry => {
        if (!ptoByConsultant[entry.consultant_name]) {
          ptoByConsultant[entry.consultant_name] = {
            consultant: entry.consultant_name,
            totalHours: 0,
            entries: []
          };
        }
        ptoByConsultant[entry.consultant_name].totalHours += parseFloat(entry.hours);
        ptoByConsultant[entry.consultant_name].entries.push({
          date: entry.pto_date,
          hours: parseFloat(entry.hours),
          type: entry.pto_type,
          title: entry.event_title
        });
        totalPTOHours += parseFloat(entry.hours);
      });

      const ptoSummary = {
        totalPTOHours: Math.round(totalPTOHours * 100) / 100,
        totalConsultantsWithPTO: Object.keys(ptoByConsultant).length,
        totalPTODays: ptoEntries.length
      };

      validationData.ptoHours = {
        summary: ptoSummary,
        byConsultant: Object.values(ptoByConsultant),
        allEntries: ptoEntries.map(entry => ({
          consultant: entry.consultant_name,
          date: entry.pto_date,
          hours: parseFloat(entry.hours),
          type: entry.pto_type,
          title: entry.event_title
        })),
        explanation: `${ptoSummary.totalConsultantsWithPTO} consultant(s) have ${ptoSummary.totalPTOHours}h of PTO scheduled in ${targetMonth}, reducing available capacity by that amount.`
      };

      // 6. GET COMPANY HOLIDAYS FOR TARGET MONTH
      console.log('🎉 Getting Company Holidays for validation...');
      const [holidayEntries] = await pool.query(`
        SELECT
          holiday_name,
          holiday_date,
          hours_off,
          description
        FROM Company_Holidays
        WHERE holiday_date >= ? AND holiday_date <= ?
        ORDER BY holiday_date ASC
      `, [monthStart, monthEnd]);

      const totalHolidayHours = holidayEntries.reduce((sum, entry) => sum + parseFloat(entry.hours_off || 0), 0);

      validationData.holidayHours = {
        summary: {
          totalHolidayHours: Math.round(totalHolidayHours * 100) / 100,
          totalHolidays: holidayEntries.length
        },
        allEntries: holidayEntries.map(entry => ({
          name: entry.holiday_name,
          date: entry.holiday_date,
          hours: parseFloat(entry.hours_off),
          description: entry.description
        })),
        explanation: `${holidayEntries.length} company holiday(s) totaling ${totalHolidayHours}h in ${targetMonth}. All consultants lose this capacity.`
      };

      // 8. VIP CALCULATION BREAKDOWN (Show how expected/actual hours are calculated)
      console.log('📊 Getting VIP calculation breakdown...');

      const isPastMonth = targetMonth < new Date().toISOString().slice(0, 7);

      // Get historical VIP time entries for calculation
      const domainFilter = domain ? `AND COALESCE(ca.domain, 'Unassigned') = ?` : '';
      const consultantFilter = consultant ? `AND mte.user_name = ?` : '';
      const filterParams = [domain, consultant].filter(Boolean);

      const [vipTimeEntries] = await pool.query(`
        SELECT
          mte.date_performed,
          DATE_FORMAT(mte.date_performed, '%Y-%m') as month,
          COALESCE(ca.domain, 'Unassigned') as domain,
          mte.user_name as consultant,
          mte.task_name,
          mte.hours,
          mte.project_name
        FROM Mavenlink_Time_Entries mte
        LEFT JOIN Consultant_Activity ca ON mte.user_name COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE (mte.project_name LIKE '%VIP%' OR mte.project_name LIKE '%TAM%' OR mte.project_name LIKE '%Technical Account%')
        AND DATE_FORMAT(mte.date_performed, '%Y-%m') >= DATE_FORMAT(DATE_SUB(CONCAT(?, '-01'), INTERVAL 3 MONTH), '%Y-%m')
        AND DATE_FORMAT(mte.date_performed, '%Y-%m') <= ?
        ${domainFilter}
        ${consultantFilter}
        ORDER BY mte.date_performed DESC, mte.user_name ASC
      `, [targetMonth, targetMonth, ...filterParams].filter(v => v !== undefined));

      // Group by month for calculation
      const monthlyHours = {};
      vipTimeEntries.forEach(entry => {
        if (!monthlyHours[entry.month]) {
          monthlyHours[entry.month] = { hours: 0, entries: [] };
        }
        monthlyHours[entry.month].hours += parseFloat(entry.hours);
        monthlyHours[entry.month].entries.push({
          date: entry.date_performed,
          consultant: entry.consultant,
          domain: entry.domain,
          task: entry.task_name,
          project: entry.project_name,
          hours: parseFloat(entry.hours)
        });
      });

      // Calculate expected hours using weighted formula
      const monthKeys = Object.keys(monthlyHours).sort().reverse();
      const recent3Months = monthKeys.slice(0, 3);

      let calculationBreakdown = null;
      if (recent3Months.length >= 3) {
        const lastMonth = monthlyHours[recent3Months[0]].hours;
        const avg3Month = recent3Months.reduce((sum, m) => sum + monthlyHours[m].hours, 0) / 3;
        const max3Month = Math.max(...recent3Months.map(m => monthlyHours[m].hours));
        const expectedHours = (lastMonth * 0.4) + (avg3Month * 0.3) + (max3Month * 0.3);

        calculationBreakdown = {
          formula: 'Expected = (LastMonth × 40%) + (Avg3Month × 30%) + (Max3Month × 30%)',
          components: {
            lastMonth: {
              month: recent3Months[0],
              hours: Math.round(lastMonth * 100) / 100,
              weight: '40%',
              contribution: Math.round(lastMonth * 0.4 * 100) / 100,
              entryCount: monthlyHours[recent3Months[0]].entries.length
            },
            avg3Month: {
              months: recent3Months,
              hours: Math.round(avg3Month * 100) / 100,
              weight: '30%',
              contribution: Math.round(avg3Month * 0.3 * 100) / 100,
              breakdown: recent3Months.map(m => ({
                month: m,
                hours: Math.round(monthlyHours[m].hours * 100) / 100,
                entryCount: monthlyHours[m].entries.length
              }))
            },
            max3Month: {
              months: recent3Months,
              hours: Math.round(max3Month * 100) / 100,
              weight: '30%',
              contribution: Math.round(max3Month * 0.3 * 100) / 100,
              peakMonth: recent3Months.find(m => monthlyHours[m].hours === max3Month)
            }
          },
          expectedHours: Math.round(expectedHours * 100) / 100,
          historicalData: recent3Months.map(m => ({
            month: m,
            hours: Math.round(monthlyHours[m].hours * 100) / 100,
            entryCount: monthlyHours[m].entries.length,
            entries: monthlyHours[m].entries.slice(0, 50) // Limit to 50 most recent entries per month
          }))
        };
      }

      // If past month, get actual time entries for target month
      let actualBreakdown = null;
      if (isPastMonth && monthlyHours[targetMonth]) {
        actualBreakdown = {
          month: targetMonth,
          actualHours: Math.round(monthlyHours[targetMonth].hours * 100) / 100,
          entryCount: monthlyHours[targetMonth].entries.length,
          entries: monthlyHours[targetMonth].entries,
          explanation: `Actual VIP hours logged in ${targetMonth} based on time entries`
        };

        // Add comparison if we have expected hours
        if (calculationBreakdown) {
          actualBreakdown.comparison = {
            expected: calculationBreakdown.expectedHours,
            actual: actualBreakdown.actualHours,
            difference: Math.round((actualBreakdown.actualHours - calculationBreakdown.expectedHours) * 100) / 100,
            accuracy: Math.round((actualBreakdown.actualHours / calculationBreakdown.expectedHours) * 100)
          };
        }
      }

      // Get maximum potential hours (worst-case from VIP allocation)
      let maximumHoursBreakdown = null;
      if (validationData.vipHours) {
        maximumHoursBreakdown = {
          totalVipHours: validationData.vipHours.summary.totalVipHours || validationData.vipHours.summary.allocatedToDomain,
          explanation: domain
            ? `Maximum potential: ${validationData.vipHours.summary.allocatedToDomain}h allocated to ${domain} domain (${validationData.vipHours.summary.domainPercentage}% of total VIP hours)`
            : `Maximum potential: All ${validationData.vipHours.summary.totalVipHours}h of VIP capacity could be used (worst-case scenario)`,
          basis: 'Based on VIP client contract hours and ticket distribution'
        };
      }

      validationData.vipCalculationBreakdown = {
        targetMonth: targetMonth,
        isPastMonth: isPastMonth,
        maximumHours: maximumHoursBreakdown,
        expectedHours: calculationBreakdown,
        actualHours: actualBreakdown,
        explanation: isPastMonth
          ? 'Shows maximum potential hours, expected hours calculation (weighted formula), and actual logged hours for comparison'
          : 'Shows maximum potential hours and expected hours calculation (weighted formula) for planning'
      };

      console.log(`✅ Validation data compiled for ${targetMonth} (PTO: ${ptoSummary.totalPTODays} entries, Holidays: ${holidayEntries.length} holidays)`);

      res.json({
        success: true,
        targetMonth: targetMonth,
        filters: { type, consultant, domain },
        data: validationData,
        generated: new Date().toISOString(),
        message: "Capacity validation data - drill down into hour calculations"
      });

    } catch (err) {
      console.error('❌ Error getting validation data:', err);
      res.status(500).json({
        success: false,
        error: err.message,
        stack: err.stack
      });
    }
  }

  static async getTaskTimeline(req, res) {
    try {
      console.log('📅 Getting task timeline view for validation...');

      const { month, year, consultant, project } = req.query;

      // Default to current month if not specified
      const targetMonth = month || new Date().getMonth() + 1;
      const targetYear = year || new Date().getFullYear();

      console.log(`📊 Filtering tasks for ${targetYear}-${targetMonth.toString().padStart(2, '0')}`);

      let taskQuery = `
        SELECT
          mt.task_title,
          mt.\`Project Name\` as project_name,
          mt.Owner as assigned_consultant,
          mt.Assignees,
          mt.Domain,
          CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
          mt.Status,
          mt.Start_Date,
          mt.Due_Date,
          mt.Task_id,
          ph.completion_percentage as project_completion,
          ph.Hours_budget as project_budget,
          ph.Hours_billed as project_billed,
          COALESCE(ca.utilization_percentage, 80.00) as consultant_utilization
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        LEFT JOIN Consultant_Activity ca ON mt.Owner COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci        WHERE ph.is_active = 1
        AND mt.Owner IS NOT NULL
        AND mt.Owner != ''
        AND mt.Domain IS NOT NULL
        AND mt.Domain != ''
        AND LOWER(mt.Status) NOT IN ('complete', 'done', 'completed', 'closed')
      `;

      const queryParams = [];

      // Add filters
      if (consultant) {
        taskQuery += ` AND mt.Owner = ?`;
        queryParams.push(consultant);
      }

      if (project) {
        taskQuery += ` AND mt.\`Project Name\` LIKE ?`;
        queryParams.push(`%${project}%`);
      }

      // Filter by timeline - tasks that are active/relevant in the target month
      // Include tasks that:
      // 1. Have a due date in the target month
      // 2. Have a start date before/in target month and no due date (ongoing)
      // 3. Have start date in target month
      // 4. Have no dates but are active (fallback to current assignments)
      taskQuery += `
        AND (
          (mt.Due_Date LIKE '${targetYear}-${targetMonth.toString().padStart(2, '0')}%') OR
          (mt.Start_Date LIKE '${targetYear}-${targetMonth.toString().padStart(2, '0')}%') OR
          (mt.Start_Date <= '${targetYear}-${targetMonth.toString().padStart(2, '0')}-31' AND (mt.Due_Date IS NULL OR mt.Due_Date = '')) OR
          (mt.Start_Date IS NULL AND mt.Due_Date IS NULL)
        )
      `;

      taskQuery += ` ORDER BY mt.\`Project Name\`, mt.Owner, mt.task_title`;

      console.log(`🔍 Executing task timeline query with ${queryParams.length} parameters...`);

      const [tasks] = await pool.query(taskQuery, queryParams);

      console.log(`✅ Found ${tasks.length} tasks for timeline validation`);

      // Helper function to parse date string in local timezone (avoids UTC offset issues)
      function parseLocalDate(dateInput) {
        if (!dateInput) return null;
        // If it's already a Date object from MySQL, extract the date parts and create local date
        // This avoids timezone issues where UTC midnight becomes previous day in local timezone
        if (dateInput instanceof Date) {
          // Use UTC values to get the actual date components MySQL stored
          const year = dateInput.getUTCFullYear();
          const month = dateInput.getUTCMonth();
          const day = dateInput.getUTCDate();
          return new Date(year, month, day);
        }
        if (typeof dateInput === 'string' && dateInput.match(/^\d{4}-\d{2}-\d{2}$/)) {
          const [year, month, day] = dateInput.split('-').map(Number);
          return new Date(year, month - 1, day);
        }
        return new Date(dateInput);
      }

      // Helper functions for working days calculation
      function getWorkingDays(startDate, endDate) {
        if (!startDate || !endDate) return 0;

        const start = parseLocalDate(startDate);
        const end = parseLocalDate(endDate);
        let workingDays = 0;
        const current = new Date(start);

        while (current <= end) {
          const dayOfWeek = current.getDay();
          if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Not Sunday or Saturday
            workingDays++;
          }
          current.setDate(current.getDate() + 1);
        }
        return workingDays;
      }

      function getWorkingDaysInMonthRange(year, month, rangeStart, rangeEnd) {
        if (!rangeStart || !rangeEnd) return 0;

        const monthStart = new Date(year, month - 1, 1);
        const monthEnd = new Date(year, month, 0);
        const overlapStart = new Date(Math.max(monthStart, parseLocalDate(rangeStart)));
        const overlapEnd = new Date(Math.min(monthEnd, parseLocalDate(rangeEnd)));

        if (overlapStart > overlapEnd) return 0;
        return getWorkingDays(overlapStart, overlapEnd);
      }

      // Apply proportional allocation to each task
      const tasksWithAllocation = tasks.map(task => {
        const startDate = task.Start_Date;
        const dueDate = task.Due_Date;
        const estimatedHours = parseFloat(task.estimated_hours) || 0;
        const remainingHours = parseFloat(task.remaining_hours) || 0;

        // CRITICAL FIX: For behind-schedule tasks, use remaining duration not total duration
        const today = new Date();
        const taskStartDate = parseLocalDate(startDate);
        const taskDueDate = parseLocalDate(dueDate);

        // Determine relevant task duration
        let relevantStartDate = startDate;
        let relevantTaskDuration;

        if (taskStartDate <= today && taskDueDate >= today) {
          // Task is in progress - use remaining duration (today to due date)
          relevantStartDate = today.toISOString().split('T')[0];
          relevantTaskDuration = getWorkingDays(today, dueDate);
        } else {
          // Task hasn't started yet or already ended - use total duration
          relevantTaskDuration = getWorkingDays(startDate, dueDate);
        }

        // If no valid date range, assign all hours to current month
        if (relevantTaskDuration === 0 || !startDate || !dueDate) {
          const currentMonth = new Date().getMonth() + 1;
          const currentYear = new Date().getFullYear();

          return {
            ...task,
            totalWorkingDays: 0,
            monthlyAllocation: [{
              year: currentYear,
              month: currentMonth,
              workingDays: 0,
              estimatedHours: estimatedHours,
              remainingHours: remainingHours,
              percentage: 100,
              note: 'No date range - assigned to current month'
            }],
            hasValidDates: false
          };
        }

        // Calculate allocation for each month in the REMAINING range (from relevant start to due date)
        const monthlyAllocation = [];
        const startYear = parseLocalDate(relevantStartDate).getFullYear();
        const startMonth = parseLocalDate(relevantStartDate).getMonth() + 1;
        const endYear = parseLocalDate(dueDate).getFullYear();
        const endMonth = parseLocalDate(dueDate).getMonth() + 1;

        for (let year = startYear; year <= endYear; year++) {
          const monthStart = (year === startYear) ? startMonth : 1;
          const monthEnd = (year === endYear) ? endMonth : 12;

          for (let month = monthStart; month <= monthEnd; month++) {
            const workingDaysInMonth = getWorkingDaysInMonthRange(year, month, relevantStartDate, dueDate);

            if (workingDaysInMonth > 0) {
              const percentage = (workingDaysInMonth / relevantTaskDuration) * 100;
              const allocatedEstimated = (estimatedHours * workingDaysInMonth) / relevantTaskDuration;
              const allocatedRemaining = (remainingHours * workingDaysInMonth) / relevantTaskDuration;

              monthlyAllocation.push({
                year: year,
                month: month,
                workingDays: workingDaysInMonth,
                estimatedHours: Math.round(allocatedEstimated * 100) / 100, // Round to 1 decimal
                remainingHours: Math.round(allocatedRemaining * 100) / 100,
                percentage: Math.round(percentage * 100) / 100
              });
            }
          }
        }

        return {
          ...task,
          totalWorkingDays: relevantTaskDuration,
          monthlyAllocation: monthlyAllocation,
          hasValidDates: true
        };
      });

      // Organize tasks by project and consultant for easier validation
      const organizedTasks = {
        byProject: {},
        byConsultant: {},
        byStatus: {},
        summary: {
          totalTasks: tasksWithAllocation.length,
          totalEstimatedHours: 0,
          totalRemainingHours: 0,
          uniqueProjects: new Set(),
          uniqueConsultants: new Set(),
          tasksWithDueDates: 0,
          tasksWithoutDates: 0
        }
      };

      tasksWithAllocation.forEach(task => {
        // Update summary
        organizedTasks.summary.totalEstimatedHours += task.estimated_hours || 0;
        organizedTasks.summary.totalRemainingHours += task.remaining_hours || 0;
        organizedTasks.summary.uniqueProjects.add(task.project_name);
        organizedTasks.summary.uniqueConsultants.add(task.assigned_consultant);

        if (task.Due_Date) {
          organizedTasks.summary.tasksWithDueDates++;
        } else {
          organizedTasks.summary.tasksWithoutDates++;
        }

        // Organize by project
        if (!organizedTasks.byProject[task.project_name]) {
          organizedTasks.byProject[task.project_name] = {
            projectName: task.project_name,
            projectCompletion: task.project_completion,
            projectBudget: task.project_budget,
            projectBilled: task.project_billed,
            tasks: []
          };
        }
        organizedTasks.byProject[task.project_name].tasks.push(task);

        // Organize by consultant
        if (!organizedTasks.byConsultant[task.assigned_consultant]) {
          organizedTasks.byConsultant[task.assigned_consultant] = {
            consultantName: task.assigned_consultant,
            utilizationPercentage: task.consultant_utilization,
            isExcluded: task.is_consultant_excluded,
            tasks: []
          };
        }
        organizedTasks.byConsultant[task.assigned_consultant].tasks.push(task);

        // Organize by status
        if (!organizedTasks.byStatus[task.Status]) {
          organizedTasks.byStatus[task.Status] = [];
        }
        organizedTasks.byStatus[task.Status].push(task);
      });

      // Convert sets to counts
      organizedTasks.summary.uniqueProjects = organizedTasks.summary.uniqueProjects.size;
      organizedTasks.summary.uniqueConsultants = organizedTasks.summary.uniqueConsultants.size;

      res.json({
        success: true,
        filters: {
          month: targetMonth,
          year: targetYear,
          consultant: consultant || 'all',
          project: project || 'all'
        },
        timeline: `${targetYear}-${targetMonth.toString().padStart(2, '0')}`,
        data: organizedTasks,
        rawTasks: tasksWithAllocation, // Include task list with monthly allocation for detailed validation
        generated: new Date().toISOString(),
        message: `Task timeline for ${targetYear}-${targetMonth.toString().padStart(2, '0')}: showing ${tasksWithAllocation.length} tasks across ${organizedTasks.summary.uniqueProjects} projects for validation`
      });

    } catch (err) {
      console.error('❌ Error getting task timeline:', err);
      res.status(500).json({
        success: false,
        error: err.message,
        stack: err.stack
      });
    }
  }

  // Get capacity metrics grouped by Business Group
  static async getBusinessGroupMetrics(req, res) {
    console.log('🏢 Getting Business Group capacity metrics');

    try {
      const { month, days, workableOnly, unworkableOnly } = req.query;
      const targetMonth = month || new Date().toISOString().slice(0, 7);
      const timeHorizonDays = parseInt(days) || 30;
      const isWorkableOnly = workableOnly === 'true';
      const isUnworkableOnly = unworkableOnly === 'true';

      const filterLabel = isWorkableOnly ? 'Workable Only' : isUnworkableOnly ? 'Unworkable Only' : 'All Work';
      console.log(`🔍 Filter: ${filterLabel}`);

      // Business Group normalization function
      // - Maps abbreviations to full names (OPT→Optimization, IMP→Implementation)
      // - Filters out invalid/ignored groups (OBBBA, numeric values, VIP, MAS)
      // - Returns null for groups that should be excluded entirely
      function normalizeBusinessGroup(bg) {
        if (!bg || bg.trim() === '') return 'Unassigned';
        const trimmed = bg.trim().toUpperCase(); // Normalize to uppercase for comparison

        // Filter out invalid business groups (return null to exclude)
        // OBBBA is a data entry error that should be ignored
        // Numeric values (like "35000410263") are also invalid
        // VIP and MAS are handled separately as combined "VIP/MAS" row
        if (trimmed === 'OBBBA' || /^\d+$/.test(trimmed) || trimmed === 'VIP' || trimmed === 'MAS') {
          if (trimmed !== 'VIP' && trimmed !== 'MAS') {
            console.log(`🚫 Excluding invalid business group: "${bg}"`);
          }
          return null; // Signal to exclude this item
        }

        // Normalize abbreviations to full names (case-insensitive matching)
        const normalizations = {
          'OPT': 'Optimization',
          'IMP': 'Implementation',
          'OPTIMIZATION': 'Optimization',
          'IMPLEMENTATION': 'Implementation'
        };

        const normalized = normalizations[trimmed] || bg.trim(); // Preserve original case if no mapping

        // Debug log for OPT/IMP mappings
        if (trimmed === 'OPT' || trimmed === 'IMP') {
          console.log(`🔄 Normalizing business group: "${bg}" → "${normalized}"`);
        }

        return normalized;
      }

      // Calculate dates (use same logic as main metrics)
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const horizonEndDate = new Date(today);
      horizonEndDate.setDate(horizonEndDate.getDate() + timeHorizonDays);

      const todayStr = today.toISOString().split('T')[0];
      const horizonEndStr = horizonEndDate.toISOString().split('T')[0];

      console.log(`📅 Date range: ${todayStr} to ${horizonEndStr} (${timeHorizonDays} days)`);

      // Task status filtering - MUST MATCH vip-metrics query (lines 584-601)
      const unworkableTaskStatuses = ['needs info', 'unresponsive customer', 'on hold'];
      let excludedTaskStatuses, includedTaskStatuses, taskStatusConditions;

      if (isUnworkableOnly) {
        // Unworkable Only: ONLY show these statuses
        includedTaskStatuses = unworkableTaskStatuses;
        taskStatusConditions = includedTaskStatuses.map(() => 'LOWER(mt.Status) = ?').join(' OR ');
        taskStatusConditions = `(${taskStatusConditions})`;
        excludedTaskStatuses = null;
      } else if (isWorkableOnly) {
        // Workable Only: exclude unworkable statuses + completed statuses
        excludedTaskStatuses = ['complete', 'done', 'completed', 'closed', ...unworkableTaskStatuses];
        taskStatusConditions = excludedTaskStatuses.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
        includedTaskStatuses = null;
      } else {
        // All Work: only exclude completed statuses
        excludedTaskStatuses = ['complete', 'done', 'completed', 'closed'];
        taskStatusConditions = excludedTaskStatuses.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
        includedTaskStatuses = null;
      }

      const taskStatusParams = isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses;

      // Get raw tasks for PROPORTIONAL allocation
      // NOTE: Exclude VIP/MAS TASKS (same as consultant/domain tables)
      // VIP/MAS are exclusively handled through tickets, not tasks
      // But we still show VIP/MAS business groups via their tickets
      const [rawTasks] = await pool.query(`
        SELECT
          mt.Owner as owner_field,
          mt.Business_Group,
          mt.Domain,
          mt.Start_Date,
          mt.Due_Date,
          CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        WHERE mt.Owner IS NOT NULL
          AND mt.Owner != ''
          AND mt.Start_Date IS NOT NULL
          AND mt.Start_Date != ''
          AND mt.Due_Date IS NOT NULL
          AND mt.Due_Date != ''
          AND mt.\`Task Est. Hours\` IS NOT NULL
          AND mt.\`Task Est. Hours\` != ''
            AND ${taskStatusConditions}
          AND ph.is_active = 1
          AND mt.Due_Date > ?
          AND mt.Start_Date <= ?
          AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
      `, [...taskStatusParams, todayStr, horizonEndStr]);

      console.log(`✅ Got ${rawTasks.length} raw tasks for proportional allocation`);

      // Helper function to parse date string in local timezone (avoids UTC offset issues)
      function parseLocalDate(dateInput) {
        if (!dateInput) return null;
        // If it's already a Date object from MySQL, extract the date parts and create local date
        // This avoids timezone issues where UTC midnight becomes previous day in local timezone
        if (dateInput instanceof Date) {
          // Use UTC values to get the actual date components MySQL stored
          const year = dateInput.getUTCFullYear();
          const month = dateInput.getUTCMonth();
          const day = dateInput.getUTCDate();
          return new Date(year, month, day);
        }
        if (typeof dateInput === 'string' && dateInput.match(/^\d{4}-\d{2}-\d{2}$/)) {
          const [year, month, day] = dateInput.split('-').map(Number);
          return new Date(year, month - 1, day);
        }
        return new Date(dateInput);
      }

      // Helper function for working days (same as main method)
      function getWorkingDays(startDate, endDate) {
        if (!startDate || !endDate) return 0;
        const start = parseLocalDate(startDate);
        const end = parseLocalDate(endDate);
        if (start > end) return 0;
        let workingDays = 0;
        const current = new Date(start);
        while (current <= end) {
          const dayOfWeek = current.getDay();
          if (dayOfWeek !== 0 && dayOfWeek !== 6) workingDays++;
          current.setDate(current.getDate() + 1);
        }
        return workingDays;
      }

      // Split multi-owner tasks FIRST (SAME AS MAIN METHOD lines 596-631)
      // This ensures proper counting and hour allocation per owner
      const allTasksForBG = [];
      rawTasks.forEach(task => {
        const owners = task.owner_field.split(',').map(name => name.trim());
        const ownerCount = owners.length;

        // Create a separate task entry for each owner with split hours
        owners.forEach(ownerName => {
          const splitRemainingHours = parseFloat(task.remaining_hours) / ownerCount;

          allTasksForBG.push({
            consultant: ownerName,
            Business_Group: task.Business_Group,
            Domain: task.Domain,
            Start_Date: task.Start_Date,
            Due_Date: task.Due_Date,
            remaining_hours: splitRemainingHours,
            owner_count: ownerCount
          });
        });
      });

      console.log(`📊 Expanded to ${allTasksForBG.length} task assignments after splitting multi-owner tasks`);

      // Apply PROPORTIONAL allocation to tasks by business group
      const bgTaskHours = {};
      const bgTaskCounts = {};
      const bgConsultants = {};
      const allUniqueConsultants = new Set(); // Track ALL unique consultants across all BGs

      for (const task of allTasksForBG) {
        const bg = normalizeBusinessGroup(task.Business_Group);

        // Skip tasks with invalid/excluded business groups (null from normalizeBusinessGroup)
        if (bg === null) continue;

        // Skip tasks without a domain (SAME AS MAIN METHOD - line 672)
        // This ensures we only count tasks with explicit domain assignments
        if (!task.Domain) continue;

        const taskStartDate = parseLocalDate(task.Start_Date);
        const taskDueDate = parseLocalDate(task.Due_Date);

        // Calculate working days in horizon (same logic as main method)
        const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
        const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;
        const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

        if (workingDaysInHorizon <= 0) continue;

        // Calculate relevant task duration
        let relevantTaskDuration;
        if (taskStartDate <= today) {
          relevantTaskDuration = getWorkingDays(today, taskDueDate);
        } else {
          relevantTaskDuration = getWorkingDays(task.Start_Date, task.Due_Date);
        }

        if (relevantTaskDuration === 0) continue;

        // Calculate proportional allocation (hours already split per owner)
        const proportion = workingDaysInHorizon / relevantTaskDuration;
        const remainingHours = Math.max(0, parseFloat(task.remaining_hours || 0));
        const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

        // Aggregate hours and count by business group (only if allocation > 0)
        if (allocatedHours > 0) {
          bgTaskHours[bg] = (bgTaskHours[bg] || 0) + allocatedHours;
          bgTaskCounts[bg] = (bgTaskCounts[bg] || 0) + 1;

          // Track unique consultants per BG and globally
          if (!bgConsultants[bg]) bgConsultants[bg] = new Set();
          bgConsultants[bg].add(task.consultant);
          allUniqueConsultants.add(task.consultant); // Also track globally
        }
      }

      console.log(`✅ Allocated task hours across ${Object.keys(bgTaskHours).length} business groups`);

      // Get PROPORTIONALLY ALLOCATED ticket hours BY BUSINESS GROUP
      // Use ticket's `Group` field directly instead of mapping via consultant

      // Define ticket status filters (same as main capacity controller)
      const unworkableTicketStatuses = ['Pending Meeting', 'Waiting on Third Party', 'On Hold', 'Contract Hold', 'Future Start', 'Waiting on Customer', 'Unresponsive', 'Completed'];
      let excludedTicketStatuses, includedTicketStatuses;

      if (isUnworkableOnly) {
        // Unworkable Only: ONLY show these statuses
        includedTicketStatuses = unworkableTicketStatuses;
        excludedTicketStatuses = [];
      } else if (isWorkableOnly) {
        // Workable Only: exclude unworkable statuses + Closed
        excludedTicketStatuses = ['Closed', ...unworkableTicketStatuses];
        includedTicketStatuses = null;
      } else {
        // All Work: only exclude Closed
        excludedTicketStatuses = ['Closed'];
        includedTicketStatuses = null;
      }

      const ticketStatusPlaceholders = (isUnworkableOnly ? includedTicketStatuses : excludedTicketStatuses).map(() => '?').join(', ');
      const statusCondition = isUnworkableOnly ? `at.Status IN (${ticketStatusPlaceholders})` : `at.Status NOT IN (${ticketStatusPlaceholders})`;

      // Fetch tickets with Business Group for proportional allocation
      // NOTE: Match the same filters as ticket_proportional_allocation module for consistency
      // Requires: Created_at IS NOT NULL, ETC Date IS NOT NULL, Hours_remaining > 0
      const [rawTicketsForBG] = await pool.query(`
        SELECT
          at.Ticket_id,
          at.Agent as consultant_name,
          at.\`Group\` as business_group,
          at.Created_at,
          at.\`ETC Date\` as etc_date,
          GREATEST(0, COALESCE(at.Hours_remaining, 0)) as hours_remaining,
          at.Status
        FROM All_tickets at
        INNER JOIN Consultant_Activity ca ON
          at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE ${statusCondition}
          AND at.deleted_at IS NULL
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          AND at.Created_at IS NOT NULL
          AND at.\`ETC Date\` IS NOT NULL
          AND GREATEST(0, COALESCE(at.Hours_remaining, 0)) > 0
      `, (isUnworkableOnly ? includedTicketStatuses : excludedTicketStatuses));

      console.log(`✅ Fetched ${rawTicketsForBG.length} tickets for Business Group allocation`);

      // ============================================================
      // VIP/MAS PROJECTED HOURS CALCULATION
      // Use utilization rate × capacity × time horizon multiplier
      // (Same formula as domain page for consistency)
      // ============================================================
      console.log('📊 Calculating VIP/MAS projected hours using utilization-based formula...');

      // Step A: Get VIP/MAS utilization rate from monthly_hours_tracking (from Jan 2025)
      // FIXED START DATE: January 2025 - expanding window to match historical VIP hours calculation
      const [utilizationData] = await vipTrackingPool.query(`
        SELECT
          CONCAT(mht.Year, '-', LPAD(mht.Month, 2, '0')) as month,
          SUM(mht.Allocated_Hours) as total_contracted,
          SUM(mht.Used_Hours) as total_used
        FROM Monthly_Hours_Tracking mht
        WHERE CONCAT(mht.Year, '-', LPAD(mht.Month, 2, '0')) >= '2025-01'
          AND ((mht.Year < YEAR(CURDATE()))
           OR (mht.Year = YEAR(CURDATE()) AND mht.Month < MONTH(CURDATE())))
        GROUP BY mht.Year, mht.Month
        ORDER BY mht.Year ASC, mht.Month ASC
      `);

      // Calculate weighted average utilization rate (recent months weighted higher)
      let weightedUtilizationSum = 0;
      let totalWeight = 0;
      const monthlyUtilizationRates = [];

      utilizationData.forEach((monthData, idx) => {
        const contracted = parseFloat(monthData.total_contracted) || 0;
        const used = parseFloat(monthData.total_used) || 0;
        const utilization = contracted > 0 ? used / contracted : 0;

        monthlyUtilizationRates.push({
          month: monthData.month,
          contracted: contracted,
          used: used,
          utilization: utilization
        });

        // Apply linear weighting (most recent month gets highest weight)
        const weight = idx + 1;
        weightedUtilizationSum += utilization * weight;
        totalWeight += weight;
      });

      const vipMasUtilizationRate = totalWeight > 0 ? weightedUtilizationSum / totalWeight : 0;
      console.log(`📈 VIP/MAS Utilization Rate: ${(vipMasUtilizationRate * 100).toFixed(1)}% (weighted avg across ${utilizationData.length} months)`);

      // Step B: Get current VIP capacity from Clients_Table
      const [vipCapacity] = await vipTrackingPool.query(`
        SELECT SUM(Monthly_Hours) as total_monthly_hours
        FROM Clients_Table
        WHERE On_Hold IS NULL OR On_Hold = 0
      `);
      const currentVipCapacity = parseFloat(vipCapacity[0]?.total_monthly_hours || 0);
      console.log(`📦 Current VIP Capacity: ${currentVipCapacity}h/month`);

      // Step C: Calculate projected VIP/MAS hours for the time horizon
      const projectionMultiplier = timeHorizonDays / 30;
      const vipMasProjectedHours = currentVipCapacity * vipMasUtilizationRate * projectionMultiplier;
      console.log(`🎯 VIP/MAS Projected Hours: ${vipMasProjectedHours.toFixed(1)}h = ${currentVipCapacity}h × ${(vipMasUtilizationRate * 100).toFixed(1)}% × ${projectionMultiplier.toFixed(2)}`);

      // Count VIP and MAS tickets separately for reporting
      let vipTicketCount = 0;
      let masTicketCount = 0;
      const vipMasConsultants = new Set();

      for (const ticket of rawTicketsForBG) {
        const bg = ticket.business_group?.trim();
        if (bg === 'VIP') {
          vipTicketCount++;
          vipMasConsultants.add(ticket.consultant_name);
        } else if (bg === 'MAS') {
          masTicketCount++;
          vipMasConsultants.add(ticket.consultant_name);
        }
      }

      // Store VIP/MAS calculation breakdown for validation page
      const vipMasCalculation = {
        utilizationRate: vipMasUtilizationRate,
        currentCapacity: currentVipCapacity,
        projectionMultiplier: projectionMultiplier,
        projectedHours: vipMasProjectedHours,
        vipTicketCount: vipTicketCount,
        masTicketCount: masTicketCount,
        totalTicketCount: vipTicketCount + masTicketCount,
        consultantCount: vipMasConsultants.size,
        monthsAnalyzed: utilizationData.length,
        monthlyBreakdown: monthlyUtilizationRates.slice(-6) // Last 6 months for display
      };

      console.log(`📊 VIP/MAS: ${vipTicketCount} VIP tickets, ${masTicketCount} MAS tickets, ${vipMasConsultants.size} consultants`);

      // Apply proportional allocation directly to business groups
      // NOTE: VIP/MAS consultants will be added to allUniqueConsultants later (after it's created)
      // EXCLUDE VIP and MAS from individual allocation - they'll be combined
      const bgTicketHours = {};
      const bgTicketCount = {};
      const bgTicketConsultants = {};

      for (const ticket of rawTicketsForBG) {
        const bg = normalizeBusinessGroup(ticket.business_group);

        // Skip VIP and MAS - they are handled separately as combined "VIP/MAS" row
        if (ticket.business_group?.trim() === 'VIP' || ticket.business_group?.trim() === 'MAS') {
          continue;
        }

        // Skip tickets with invalid/excluded business groups (null from normalizeBusinessGroup)
        if (bg === null) continue;

        const ticketCreatedDate = new Date(ticket.Created_at);
        const ticketEtcDate = new Date(ticket.etc_date);
        const hoursRemaining = parseFloat(ticket.hours_remaining) || 0;

        // Calculate proportional allocation (same logic as ticketAllocation module)
        let allocatedHours;

        if (ticketEtcDate < today) {
          // Overdue ticket - all remaining hours go to current time horizon
          allocatedHours = hoursRemaining;
        } else {
          // Calculate working days in horizon
          const horizonStartForTicket = ticketCreatedDate > today ? ticketCreatedDate : today;
          const horizonEndForTicket = ticketEtcDate < horizonEndDate ? ticketEtcDate : horizonEndDate;
          const workingDaysInHorizon = getWorkingDays(horizonStartForTicket, horizonEndForTicket);

          if (workingDaysInHorizon <= 0) continue;

          // Calculate relevant ticket duration
          let relevantTicketDuration;
          if (ticketCreatedDate <= today) {
            relevantTicketDuration = getWorkingDays(today, ticketEtcDate);
          } else {
            relevantTicketDuration = getWorkingDays(ticketCreatedDate, ticketEtcDate);
          }

          if (relevantTicketDuration === 0) continue;

          // Calculate proportion and allocated hours
          const proportion = workingDaysInHorizon / relevantTicketDuration;
          allocatedHours = Math.max(0, Math.round(hoursRemaining * proportion * 100) / 100);
          allocatedHours = Math.min(allocatedHours, hoursRemaining);
        }

        // Only count and add hours if allocation > 0
        if (allocatedHours > 0) {
          bgTicketHours[bg] = (bgTicketHours[bg] || 0) + allocatedHours;
          bgTicketCount[bg] = (bgTicketCount[bg] || 0) + 1;

          // Track unique consultants per BG and globally
          if (!bgTicketConsultants[bg]) bgTicketConsultants[bg] = new Set();
          bgTicketConsultants[bg].add(ticket.consultant_name);
          allUniqueConsultants.add(ticket.consultant_name); // Also track globally
        }
      }

      console.log(`✅ Allocated ticket hours across ${Object.keys(bgTicketHours).length} business groups`);

      // Add VIP/MAS consultants to the global unique consultant set
      vipMasConsultants.forEach(c => allUniqueConsultants.add(c));

      // STEP 3: Calculate PROPORTIONAL capacity allocation by Business Group
      // This allocates consultant capacity proportionally based on their work distribution
      const bgCapacityAllocation = {}; // Allocated capacity per BG

      // Get consultant data for capacity calculation
      const [consultantCapacityData] = await pool.query(`
        SELECT consultant_name
        FROM Consultant_Activity
        WHERE is_active = 1
      `);

      // Get PTO data for the time horizon
      const [ptoData] = await pool.query(`
        SELECT
          consultant_name,
          SUM(hours) as pto_hours
        FROM PTO_Calendar
        WHERE pto_date >= ? AND pto_date <= ?
        GROUP BY consultant_name
      `, [todayStr, horizonEndStr]);

      const ptoHoursByConsultant = {};
      ptoData.forEach(row => {
        ptoHoursByConsultant[row.consultant_name] = parseFloat(row.pto_hours || 0);
      });

      // Get Company Holidays for the time horizon
      const [holidayData] = await pool.query(`
        SELECT
          holiday_name,
          holiday_date,
          hours_off
        FROM Company_Holidays
        WHERE holiday_date >= ? AND holiday_date <= ?
      `, [todayStr, horizonEndStr]);

      // Calculate total holiday hours in the time horizon
      const totalHolidayHours = holidayData.reduce((sum, row) => sum + parseFloat(row.hours_off || 0), 0);

      // Calculate working days and billable capacity for this horizon
      const workingDaysInHorizon = getWorkingDays(today, horizonEndDate);
      const horizonTotalCapacity = workingDaysInHorizon * 8; // 8 hours per working day
      const horizonBillableCapacity = Math.round(horizonTotalCapacity * 1.00); // 100% availability target

      consultantCapacityData.forEach(consultant => {
        const ptoHours = ptoHoursByConsultant[consultant.consultant_name] || 0;
        const consultantAvailableCapacity = horizonBillableCapacity - ptoHours - totalHolidayHours;

        // Get task hours by BG for this consultant (from allTasksForBG)
        const bgTaskHoursForConsultant = {};
        allTasksForBG.filter(t => t.consultant === consultant.consultant_name).forEach(task => {
          const bg = normalizeBusinessGroup(task.Business_Group);
          if (bg === null) return; // Skip invalid/excluded business groups
          if (!task.Domain) return; // Skip tasks without domain (same filter as allocation)

          const taskStartDate = parseLocalDate(task.Start_Date);
          const taskDueDate = parseLocalDate(task.Due_Date);
          const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
          const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;
          const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

          if (workingDaysInHorizon <= 0) return;

          let relevantTaskDuration;
          if (taskStartDate <= today) {
            relevantTaskDuration = getWorkingDays(today, taskDueDate);
          } else {
            relevantTaskDuration = getWorkingDays(task.Start_Date, task.Due_Date);
          }

          if (relevantTaskDuration === 0) return;

          const proportion = workingDaysInHorizon / relevantTaskDuration;
          const remainingHours = Math.max(0, parseFloat(task.remaining_hours || 0));
          const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

          bgTaskHoursForConsultant[bg] = (bgTaskHoursForConsultant[bg] || 0) + allocatedHours;
        });

        // Get ticket hours by BG for this consultant
        // NOW INCLUDE VIP/MAS for capacity allocation purposes
        const bgTicketHoursForConsultant = {};
        rawTicketsForBG.filter(t => t.consultant_name === consultant.consultant_name).forEach(ticket => {
          // For VIP/MAS tickets, track under 'VIP/MAS' combined key for capacity allocation
          const rawBg = ticket.business_group?.trim();
          let bg;
          if (rawBg === 'VIP' || rawBg === 'MAS') {
            bg = 'VIP/MAS'; // Combine VIP and MAS for capacity allocation
          } else {
            bg = normalizeBusinessGroup(ticket.business_group);
            if (bg === null) return; // Skip invalid/excluded business groups
          }

          const ticketCreatedDate = new Date(ticket.Created_at);
          const ticketEtcDate = new Date(ticket.etc_date);
          const hoursRemaining = parseFloat(ticket.hours_remaining) || 0;

          if (hoursRemaining <= 0) return;

          let allocatedHours;
          if (ticketEtcDate < today) {
            allocatedHours = hoursRemaining;
          } else {
            const horizonStartForTicket = ticketCreatedDate > today ? ticketCreatedDate : today;
            const horizonEndForTicket = ticketEtcDate < horizonEndDate ? ticketEtcDate : horizonEndDate;
            const workingDaysInHorizon = getWorkingDays(horizonStartForTicket, horizonEndForTicket);

            if (workingDaysInHorizon <= 0) return;

            let relevantTicketDuration;
            if (ticketCreatedDate <= today) {
              relevantTicketDuration = getWorkingDays(today, ticketEtcDate);
            } else {
              relevantTicketDuration = getWorkingDays(ticketCreatedDate, ticketEtcDate);
            }

            if (relevantTicketDuration === 0) return;

            const proportion = workingDaysInHorizon / relevantTicketDuration;
            allocatedHours = Math.max(0, Math.round(hoursRemaining * proportion * 100) / 100);
            allocatedHours = Math.min(allocatedHours, hoursRemaining);
          }

          bgTicketHoursForConsultant[bg] = (bgTicketHoursForConsultant[bg] || 0) + allocatedHours;
        });

        // Combine task and ticket hours for this consultant
        const bgTotalHoursForConsultant = {};
        Object.keys(bgTaskHoursForConsultant).forEach(bg => {
          bgTotalHoursForConsultant[bg] = (bgTotalHoursForConsultant[bg] || 0) + bgTaskHoursForConsultant[bg];
        });
        Object.keys(bgTicketHoursForConsultant).forEach(bg => {
          bgTotalHoursForConsultant[bg] = (bgTotalHoursForConsultant[bg] || 0) + bgTicketHoursForConsultant[bg];
        });

        const totalHoursForConsultant = Object.values(bgTotalHoursForConsultant).reduce((sum, h) => sum + h, 0);

        // Allocate capacity proportionally across Business Groups
        if (totalHoursForConsultant > 0) {
          Object.keys(bgTotalHoursForConsultant).forEach(bg => {
            const hoursInBG = bgTotalHoursForConsultant[bg];
            const proportion = hoursInBG / totalHoursForConsultant;
            const allocatedCapacity = consultantAvailableCapacity * proportion;

            bgCapacityAllocation[bg] = (bgCapacityAllocation[bg] || 0) + allocatedCapacity;
          });
        }
      });

      console.log(`✅ Calculated proportional capacity allocation for ${Object.keys(bgCapacityAllocation).length} business groups`);

      // Merge tasks and tickets data
      const businessGroupMap = new Map();

      // Add PROPORTIONAL task data
      Object.keys(bgTaskHours).forEach(bg => {
        businessGroupMap.set(bg, {
          businessGroup: bg,
          consultantCount: bgConsultants[bg] ? bgConsultants[bg].size : 0,
          taskCount: bgTaskCounts[bg] || 0,
          taskHours: Math.round(bgTaskHours[bg] * 100) / 100,
          ticketCount: 0,
          ticketHours: 0
        });
      });

      // Add PROPORTIONAL ticket data
      Object.keys(bgTicketHours).forEach(bg => {
        const existing = businessGroupMap.get(bg);
        if (existing) {
          existing.ticketCount = bgTicketCount[bg] || 0;
          existing.ticketHours = Math.round(bgTicketHours[bg] * 100) / 100;
        } else {
          businessGroupMap.set(bg, {
            businessGroup: bg,
            consultantCount: bgTicketConsultants[bg] ? bgTicketConsultants[bg].size : 0,
            taskCount: 0,
            taskHours: 0,
            ticketCount: bgTicketCount[bg] || 0,
            ticketHours: Math.round(bgTicketHours[bg] * 100) / 100
          });
        }
      });

      // Add COMBINED VIP/MAS row with PROJECTED HOURS (not raw ticket hours)
      // This uses the utilization rate × capacity × time horizon multiplier formula
      businessGroupMap.set('VIP/MAS', {
        businessGroup: 'VIP/MAS',
        consultantCount: vipMasCalculation.consultantCount,
        taskCount: 0, // VIP/MAS has no tasks (only tickets)
        taskHours: 0,
        ticketCount: vipMasCalculation.totalTicketCount,
        ticketHours: Math.round(vipMasCalculation.projectedHours * 100) / 100,
        // Include calculation breakdown for validation page
        isProjected: true,
        calculation: vipMasCalculation
      });

      console.log(`📊 Added VIP/MAS combined row: ${vipMasCalculation.projectedHours.toFixed(1)}h projected`);

      // Calculate totals and utilization with PROPORTIONAL capacity allocation
      const businessGroupBreakdown = Array.from(businessGroupMap.values()).map(bg => {
        const totalHours = bg.taskHours + bg.ticketHours;

        // Use PROPORTIONALLY ALLOCATED capacity (same as domains)
        const capacityBudget = Math.round(bgCapacityAllocation[bg.businessGroup] || 0);

        // Calculate percentage capacity: (total hours needed / capacity available) * 100
        // This matches domain calculation (line 1045 in index.html)
        const capacityPercentage = capacityBudget > 0 ?
          Math.round((totalHours / capacityBudget) * 100) : 0;

        return {
          ...bg,
          totalHours: Math.round(totalHours * 100) / 100,
          capacityBudget: capacityBudget,
          capacityPercentage: capacityPercentage
        };
      }).sort((a, b) => b.totalHours - a.totalHours);

      console.log(`✅ Found ${businessGroupBreakdown.length} business groups`);

      // Log unique consultant count
      console.log(`👥 Total unique consultants across all business groups: ${allUniqueConsultants.size}`);

      res.json({
        success: true,
        businessGroupBreakdown,
        vipMasCalculation, // Include calculation breakdown for validation page
        metadata: {
          timeHorizonDays,
          startDate: todayStr,
          endDate: horizonEndStr,
          totalGroups: businessGroupBreakdown.length,
          month: targetMonth,
          uniqueConsultantCount: allUniqueConsultants.size // Unique count (not duplicated across BGs)
        }
      });

    } catch (err) {
      console.error('❌ Error getting business group metrics:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  /**
   * Get Domain Projected Hours Based on Historical VIP/MAS
   *
   * This calculates projected ticket hours by domain based on historical patterns,
   * while using actual task data for task hours.
   */
  static async getDomainProjectedCapacity(req, res) {
    try {
      const { month, days, workableOnly, unworkableOnly, lookback } = req.query;
      const targetMonth = month || new Date().toISOString().slice(0, 7); // Default to current month
      const timeHorizonDays = parseInt(days) || 30;
      const isWorkableOnly = workableOnly === 'true';
      const isUnworkableOnly = unworkableOnly === 'true';
      const lookbackPeriods = parseInt(lookback) || 12; // Default to 12 periods (1 year)

      console.log(`\n🔥🔥🔥 DOMAIN PROJECTED CAPACITY ENDPOINT CALLED - ${targetMonth} (${timeHorizonDays} days, lookback: ${lookbackPeriods} periods) 🔥🔥🔥`);

      // Parse month
      const [targetYear, targetMonthNum] = targetMonth.split('-').map(Number);
      const workingDaysInMonth = getWorkingDaysInMonth(targetYear, targetMonthNum);

      // Step 1: Calculate Historical VIP/MAS Hours by Domain
      console.log('📈 Analyzing historical VIP/MAS hours by domain...');

      const [allTimeEntries] = await pool.query(`
        SELECT
          task_name,
          hours,
          date_performed,
          business_group,
          user_name,
          notes
        FROM Mavenlink_Time_Entries
        WHERE business_group IN ('VIP', 'MAS')
        AND task_name IS NOT NULL
        AND task_name != ''
        AND hours > 0
        ORDER BY date_performed ASC
      `);

      console.log(`Found ${allTimeEntries.length} VIP/MAS time entries`);

      // Track date range of time entries for validation
      const firstEntryDate = allTimeEntries.length > 0 ? allTimeEntries[0].date_performed : null;
      const lastEntryDate = allTimeEntries.length > 0 ? allTimeEntries[allTimeEntries.length - 1].date_performed : null;

      // Normalize domain names to match existing system
      function normalizeDomain(domain) {
        if (!domain) return null;
        // Map Carrier Feeds to Integrations (subdomain)
        if (domain === 'Carrier Feeds') {
          return 'Integrations';
        }
        // Merge GL with General Ledger
        if (domain === 'GL') {
          return 'General Ledger';
        }
        // Merge PM with Project Management
        if (domain === 'PM') {
          return 'Project Management';
        }
        // Filter out "General" (returns null to exclude)
        if (domain === 'General') {
          return null;
        }
        return domain;
      }

      // Parse domain from task_name (look for patterns like "WFM", "IT", "Database", etc.)
      function parseDomain(taskName) {
        if (!taskName) return null;

        const taskUpper = taskName.toUpperCase();

        // Common domain patterns - match existing domain names
        if (taskUpper.includes('WFM')) return 'WFM';
        if (taskUpper.includes('PAYROLL')) return 'Payroll';
        if (taskUpper.includes('BENEFITS')) return 'Benefits';
        if (taskUpper.includes('TALENT') || taskUpper.includes('RECRUITING')) return 'Talent';
        if (taskUpper.includes('REPORTING') || taskUpper.includes('REPORT')) return 'Reporting';
        if (taskUpper.includes('DATA')) return 'Data';
        if (taskUpper.includes('INTEGRATION') || taskUpper.includes('CARRIER FEED')) return 'Integrations';
        if (taskUpper.includes('PROJECT MANAG') || taskUpper.includes('PM')) return 'Project Management';
        if (taskUpper.includes('GENERAL LEDGER') || taskUpper.includes(' GL ')) return 'General Ledger';
        if (taskUpper.includes('CORE HR') || taskUpper.includes('HR')) return 'Core HR';
        if (taskUpper.includes('ADMIN')) return 'Administrative';

        // Don't create "General" or other unmapped domains
        return null;
      }

      // Group time entries into rolling 30-day periods by domain (ending on today)
      const periodsByDomain = {};
      const timeEntryCountByDomain = {}; // Track number of time entries per domain
      const timeEntryCountByPeriod = {}; // Track number of time entries per period per domain
      const periodsByDomainWithBusinessGroup = {}; // Track VIP/MAS breakdown per period
      const timeEntriesByPeriod = {}; // Store actual time entries per period per domain

      // Calculate rolling periods: most recent period ends today, previous periods go back 30 days each
      const todayDate = new Date();
      todayDate.setHours(0, 0, 0, 0);

      // Limit to 12 periods (1 year of historical data)
      const maxPeriods = 12;

      // Create period boundaries (rolling backwards from today)
      const periodBoundaries = [];
      for (let i = 0; i < maxPeriods; i++) {
        const periodEnd = new Date(todayDate);
        periodEnd.setDate(periodEnd.getDate() - (i * 30));
        const periodStart = new Date(periodEnd);
        periodStart.setDate(periodStart.getDate() - 29); // 30-day period (start + 29 days = 30 total)

        periodBoundaries.push({
          index: i,
          start: periodStart,
          end: periodEnd
        });
      }

      // DEBUG: Log first and last period boundaries
      console.log('🔍 PERIOD BOUNDARIES DEBUG:');
      console.log(`  Today: ${todayDate.toISOString().split('T')[0]}`);
      console.log(`  Total periods: ${periodBoundaries.length}`);
      if (periodBoundaries.length > 0) {
        console.log(`  Period 0 (most recent): ${periodBoundaries[0].start.toISOString().split('T')[0]} to ${periodBoundaries[0].end.toISOString().split('T')[0]}`);
        console.log(`  Period ${periodBoundaries.length - 1} (oldest): ${periodBoundaries[periodBoundaries.length - 1].start.toISOString().split('T')[0]} to ${periodBoundaries[periodBoundaries.length - 1].end.toISOString().split('T')[0]}`);
      }

      // Group entries by domain and period
      allTimeEntries.forEach(entry => {
        const rawDomain = parseDomain(entry.task_name);
        if (!rawDomain) return; // Skip entries that don't match known domains

        const domain = normalizeDomain(rawDomain);
        if (!domain) return; // Skip if normalized to null (like "General")

        const entryDate = new Date(entry.date_performed);

        // Find which period this entry belongs to
        let periodIndex = -1;
        for (let i = 0; i < periodBoundaries.length; i++) {
          const period = periodBoundaries[i];
          if (entryDate >= period.start && entryDate <= period.end) {
            periodIndex = i;
            break;
          }
        }

        if (periodIndex === -1) return; // Entry doesn't fall in any period

        if (!periodsByDomain[domain]) {
          periodsByDomain[domain] = {};
          timeEntryCountByDomain[domain] = 0;
          timeEntryCountByPeriod[domain] = {};
          periodsByDomainWithBusinessGroup[domain] = {};
          timeEntriesByPeriod[domain] = {};
        }
        if (!periodsByDomain[domain][periodIndex]) {
          periodsByDomain[domain][periodIndex] = 0;
          timeEntryCountByPeriod[domain][periodIndex] = 0;
          periodsByDomainWithBusinessGroup[domain][periodIndex] = { VIP: 0, MAS: 0 };
          timeEntriesByPeriod[domain][periodIndex] = [];
        }

        const hours = parseFloat(entry.hours);
        periodsByDomain[domain][periodIndex] += hours;
        timeEntryCountByDomain[domain]++;
        timeEntryCountByPeriod[domain][periodIndex]++;

        // Store the actual time entry details
        timeEntriesByPeriod[domain][periodIndex].push({
          date: entry.date_performed,
          taskName: entry.task_name,
          hours: hours,
          businessGroup: entry.business_group,
          agent: entry.user_name,
          notes: entry.notes
        });

        // Track VIP/MAS separately
        const businessGroup = entry.business_group;
        if (businessGroup === 'VIP' || businessGroup === 'MAS') {
          periodsByDomainWithBusinessGroup[domain][periodIndex][businessGroup] += hours;
        }
      });

      // Calculate average hours per 30-day period for each domain
      const domainAverages = {};
      // todayDate already defined above for period boundaries // Normalize to start of day

      Object.keys(periodsByDomain).forEach(domain => {
        const allPeriods = Object.values(periodsByDomain[domain]);
        const totalAllPeriods = allPeriods.reduce((sum, h) => sum + h, 0);

        // Build detailed period breakdown with VIP/MAS split using the rolling period boundaries
        const periodBreakdown = [];
        const completedPeriodHours = []; // Only periods with data (for averaging)
        const periodIndices = Object.keys(periodsByDomainWithBusinessGroup[domain] || {}).sort((a, b) => parseInt(a) - parseInt(b));

        periodIndices.forEach(periodIndex => {
          const idx = parseInt(periodIndex);
          const periodData = periodsByDomainWithBusinessGroup[domain][periodIndex];
          const periodTotal = periodsByDomain[domain][periodIndex];
          const periodEntryCount = timeEntryCountByPeriod[domain][periodIndex] || 0;
          const periodEntries = timeEntriesByPeriod[domain][periodIndex] || [];

          // Get the period boundaries from our rolling calculation
          const periodBoundary = periodBoundaries[idx];
          if (!periodBoundary) return;

          periodBreakdown.push({
            period: idx + 1,
            startDate: periodBoundary.start.toISOString().split('T')[0],
            endDate: periodBoundary.end.toISOString().split('T')[0],
            totalHours: Math.round(periodTotal * 100) / 100,
            vipHours: Math.round(periodData.VIP * 100) / 100,
            masHours: Math.round(periodData.MAS * 100) / 100,
            entryCount: periodEntryCount,
            entries: periodEntries.sort((a, b) => new Date(a.date) - new Date(b.date)) // Sort by date
          });

          // All rolling periods ending on or before today are included (period 0 ends today)
          completedPeriodHours.push(periodTotal);
        });

        // Apply lookback period filter: use only the most recent N COMPLETED periods for averaging
        const recentPeriods = completedPeriodHours.slice(-lookbackPeriods);
        const recentTotal = recentPeriods.reduce((sum, h) => sum + h, 0);

        // Calculate weighted average: give more weight to recent periods
        // Weight formula: most recent period gets weight N, previous gets N-1, etc.
        let weightedSum = 0;
        let totalWeight = 0;
        recentPeriods.forEach((hours, idx) => {
          const weight = idx + 1; // Index 0 (oldest in slice) gets weight 1, most recent gets highest weight
          weightedSum += hours * weight;
          totalWeight += weight;
        });
        const avgPer30Days = totalWeight > 0 ? weightedSum / totalWeight : 0;

        domainAverages[domain] = {
          avgPer30Days,
          periodCount: allPeriods.length, // Total periods available
          completedPeriodCount: completedPeriodHours.length, // Completed periods (excluding future)
          periodsUsedForAverage: recentPeriods.length, // Periods actually used for calculation
          totalHistoricalHours: totalAllPeriods, // Total across all periods
          recentPeriodHours: recentTotal, // Total for recent periods only
          timeEntryCount: timeEntryCountByDomain[domain] || 0,
          periodBreakdown: periodBreakdown, // All periods for validation display
          lookbackPeriods: lookbackPeriods // Document the lookback setting
        };

        console.log(`  ${domain}: ${avgPer30Days.toFixed(1)}h weighted avg/30days (using last ${recentPeriods.length}/${completedPeriodHours.length} completed periods with recency weighting, total: ${allPeriods.length} periods, ${timeEntryCountByDomain[domain]} entries)`);
      });

      // Step 1.5: Calculate NEW WORK RATE - Track ticket creation per period by domain
      console.log('📈 Analyzing new ticket creation rates by domain (Capacity Health Metrics)...');

      // Query all tickets with Created_at dates to track when work enters the system
      const [allTicketsWithCreationDate] = await pool.query(`
        SELECT
          at.Type as domain,
          at.Created_at,
          COALESCE(CAST(NULLIF(at.\`Hours Estimate\`, '') AS DECIMAL(10,2)), 20) as hours_estimated,
          at.Ticket_id,
          at.Status
        FROM All_tickets at
        WHERE at.Type IS NOT NULL
          AND at.Type != ''
          AND at.Created_at IS NOT NULL
          AND at.deleted_at IS NULL
        ORDER BY at.Created_at ASC
      `);

      console.log(`Found ${allTicketsWithCreationDate.length} tickets with creation dates for capacity health analysis`);

      // Group tickets by domain and period based on Created_at
      const ticketsCreatedByDomainAndPeriod = {};
      const ticketCreationsByPeriod = {}; // Detailed breakdown

      allTicketsWithCreationDate.forEach(ticket => {
        const domain = normalizeDomain(ticket.domain);
        if (!domain) return; // Skip unmapped domains

        const createdDate = new Date(ticket.Created_at);

        // Find which period this ticket was created in
        let periodIndex = -1;
        for (let i = 0; i < periodBoundaries.length; i++) {
          const period = periodBoundaries[i];
          if (createdDate >= period.start && createdDate <= period.end) {
            periodIndex = i;
            break;
          }
        }

        if (periodIndex === -1) return; // Ticket created outside our analysis window

        // Initialize tracking structures
        if (!ticketsCreatedByDomainAndPeriod[domain]) {
          ticketsCreatedByDomainAndPeriod[domain] = [];
        }
        if (!ticketCreationsByPeriod[domain]) {
          ticketCreationsByPeriod[domain] = {};
        }
        if (!ticketCreationsByPeriod[domain][periodIndex]) {
          ticketCreationsByPeriod[domain][periodIndex] = {
            period: periodIndex,
            startDate: periodBoundaries[periodIndex].start,
            endDate: periodBoundaries[periodIndex].end,
            ticketCount: 0,
            totalHours: 0,
            tickets: []
          };
        }

        const hoursEstimated = parseFloat(ticket.hours_estimated) || 20;

        // Track hours created in this period
        if (!ticketsCreatedByDomainAndPeriod[domain][periodIndex]) {
          ticketsCreatedByDomainAndPeriod[domain][periodIndex] = 0;
        }
        ticketsCreatedByDomainAndPeriod[domain][periodIndex] += hoursEstimated;

        // Track detailed breakdown
        ticketCreationsByPeriod[domain][periodIndex].ticketCount++;
        ticketCreationsByPeriod[domain][periodIndex].totalHours += hoursEstimated;
        ticketCreationsByPeriod[domain][periodIndex].tickets.push({
          ticketId: ticket.Ticket_id,
          createdDate: ticket.Created_at,
          hoursEstimated: hoursEstimated,
          status: ticket.Status
        });
      });

      // Calculate average new work rate per domain (weighted, like completion rate)
      const domainCapacityHealth = {};
      Object.keys(domainAverages).forEach(domain => {
        const creationPeriods = ticketsCreatedByDomainAndPeriod[domain] || [];

        // Get completed periods only (same logic as completion rate)
        const completedCreationPeriods = creationPeriods.filter((_hours, idx) => {
          const period = periodBoundaries[idx];
          return period.end <= todayDate;
        });

        // Apply same lookback window as completion rate
        const recentCreationPeriods = completedCreationPeriods.slice(-lookbackPeriods);

        // Calculate weighted average (same weighting as completion rate)
        let weightedCreationSum = 0;
        let totalCreationWeight = 0;
        recentCreationPeriods.forEach((hours, idx) => {
          const weight = idx + 1;
          weightedCreationSum += (hours || 0) * weight;
          totalCreationWeight += weight;
        });
        const avgNewWorkPer30Days = totalCreationWeight > 0 ? weightedCreationSum / totalCreationWeight : 0;

        // Get completion rate from domainAverages
        const completionRate = domainAverages[domain]?.avgPer30Days || 0;

        // Calculate NET HOUR FLUX
        const netFlux = avgNewWorkPer30Days - completionRate;

        // Get current backlog (will be calculated from vip-metrics response)
        // For now, we'll add it to the domain breakdown after vip-metrics call

        domainCapacityHealth[domain] = {
          newWorkRate: avgNewWorkPer30Days,
          completionRate: completionRate,
          netFlux: netFlux,
          creationPeriodCount: recentCreationPeriods.length,
          creationBreakdown: ticketCreationsByPeriod[domain] || {}
        };

        console.log(`  ${domain}: New Work Rate: ${avgNewWorkPer30Days.toFixed(1)}h/month, Completion Rate: ${completionRate.toFixed(1)}h/month, Net Flux: ${netFlux >= 0 ? '+' : ''}${netFlux.toFixed(1)}h/month`);
      });

      console.log('✅ Capacity health metrics calculated for all domains');

      // Step 2: Get VIP Capacity from Clients_Table (for growth tracking)
      const [vipCapacity] = await vipTrackingPool.query(`
        SELECT SUM(Monthly_Hours) as total_monthly_hours
        FROM Clients_Table
        WHERE On_Hold IS NULL OR On_Hold = 0
      `);
      const totalVIPCapacity = vipCapacity[0]?.total_monthly_hours || 0;
      console.log(`📦 Current VIP Capacity: ${totalVIPCapacity}h/month`);

      // Step 2.5: Get historical VIP capacity for scaling
      let capacityScalingFactor = 1.0;
      let historicalCapacity = null;
      let scalingApplied = false;

      try {
        // Calculate the date that corresponds to the start of our historical analysis window
        const historicalWindowDays = timeHorizonDays * 3; // Look back 3x the projection window
        const historicalDate = new Date();
        historicalDate.setDate(historicalDate.getDate() - historicalWindowDays);
        const historicalDateStr = historicalDate.toISOString().split('T')[0];

        console.log(`📊 Looking for historical capacity snapshot near ${historicalDateStr}...`);

        // Get the closest historical snapshot (within reasonable range)
        const [historicalSnapshot] = await vipTrackingPool.query(`
          SELECT snapshot_date, total_contract_hours
          FROM VIP_Capacity_History
          WHERE snapshot_date <= ?
          ORDER BY snapshot_date DESC
          LIMIT 1
        `, [historicalDateStr]);

        if (historicalSnapshot.length > 0) {
          historicalCapacity = historicalSnapshot[0].total_contract_hours;
          const snapshotDate = historicalSnapshot[0].snapshot_date;

          console.log(`📊 Historical capacity (${snapshotDate}): ${historicalCapacity}h/month`);

          // Calculate scaling factor if capacity has changed
          if (historicalCapacity > 0 && totalVIPCapacity !== historicalCapacity) {
            capacityScalingFactor = totalVIPCapacity / historicalCapacity;
            scalingApplied = true;

            const percentChange = ((capacityScalingFactor - 1) * 100).toFixed(1);
            console.log(`📈 Capacity changed by ${percentChange}% - applying scaling factor: ${capacityScalingFactor.toFixed(3)}x`);
          } else {
            console.log(`✅ No capacity change detected - no scaling needed`);
          }
        } else {
          console.log(`⚠️  No historical snapshot found - projections will not be scaled`);
        }
      } catch (err) {
        // If table doesn't exist yet, just continue without scaling
        console.log(`⚠️  VIP_Capacity_History table not found - projections will not be scaled`);
        console.log(`   Run /api/capacity/create-vip-capacity-history to enable capacity scaling`);
      }

      // Step 3: Project ticket hours based on time horizon and capacity scaling
      const projectionMultiplier = timeHorizonDays / 30;
      const projectedTicketsByDomain = {};

      Object.keys(domainAverages).forEach(domain => {
        // Base projection from historical average
        const baseProjection = domainAverages[domain].avgPer30Days * projectionMultiplier;

        // Apply capacity scaling if applicable
        const scaledProjection = baseProjection * capacityScalingFactor;

        projectedTicketsByDomain[domain] = scaledProjection;

        if (scalingApplied) {
          console.log(`  ${domain}: ${baseProjection.toFixed(1)}h → ${scaledProjection.toFixed(1)}h (scaled)`);
        }
      });

      // Step 3.5: Calculate domain capacity allocation (proportional based on work distribution)
      console.log('💼 Calculating proportional capacity allocation by domain...');

      const horizonBillableCapacity = workingDaysInMonth * 8 * 1.00;

      // Get PTO data
      const [ptoData] = await pool.query(`
        SELECT consultant_name, SUM(hours) as pto_hours
        FROM PTO_Calendar
        WHERE MONTH(pto_date) = ? AND YEAR(pto_date) = ?
        GROUP BY consultant_name
      `, [targetMonthNum, targetYear]);

      const ptoHoursByConsultant = {};
      ptoData.forEach(row => {
        ptoHoursByConsultant[row.consultant_name] = parseFloat(row.pto_hours) || 0;
      });

      // Get active consultants with their domains
      const [consultantActivity] = await pool.query(`
        SELECT
          consultant_name,
          domain,
          COALESCE(utilization_percentage, 100) as utilization_percentage
        FROM Consultant_Activity
        WHERE is_active = 1
        ORDER BY consultant_name
      `);

      const consultantList = consultantActivity
        .map(ca => ({
          consultant_name: ca.consultant_name,
          domain: normalizeDomain(ca.domain),
          utilization_percentage: ca.utilization_percentage || 100
        }))
        .filter(ca => ca.domain !== null); // Filter out null domains (e.g., "General")

      // Get task hours by consultant and domain
      const [consultantDomainWork] = await pool.query(`
        SELECT
          mt.Owner as consultant,
          mt.Domain,
          SUM(GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) -
                         CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)))) as task_hours
        FROM Mavenlink_Tasks mt
        WHERE mt.Status NOT IN ('completed', 'archived', 'complete', 'done', 'closed')
        AND mt.Domain IS NOT NULL
        AND mt.Domain != ''
        AND mt.Owner IS NOT NULL
        GROUP BY mt.Owner, mt.Domain
      `);

      const consultantDomainTaskHours = {};
      consultantDomainWork.forEach(row => {
        if (!consultantDomainTaskHours[row.consultant]) {
          consultantDomainTaskHours[row.consultant] = {};
        }
        const normalizedDomain = normalizeDomain(row.Domain);
        if (normalizedDomain) {
          consultantDomainTaskHours[row.consultant][normalizedDomain] = parseFloat(row.task_hours) || 0;
        }
      });

      // DEFERRED: Calculate proportional capacity allocation AFTER we have projected ticket hours
      // This will be done after Step 3 (projection) and Step 4 (task calculation)

      // Step 4: Get actual task hours (PROPORTIONAL - same logic as vip-metrics)
      const today = new Date();
      const horizonEnd = new Date(today);
      horizonEnd.setDate(horizonEnd.getDate() + timeHorizonDays);

      // Define unworkable task statuses
      const unworkableTaskStatuses = ['needs info', 'unresponsive customer', 'on hold'];
      let taskQuery, taskParams;

      if (isUnworkableOnly) {
        // Unworkable Only: ONLY show these statuses
        const statusPlaceholders = unworkableTaskStatuses.map(() => 'LOWER(Status) = ?').join(' OR ');
        taskQuery = `
          SELECT
            Task_id,
            Task_title,
            Owner,
            Domain,
            \`Task Est. Hours\`,
            \`Billable hours\`,
            Start_Date,
            Due_Date,
            Status
          FROM Mavenlink_Tasks
          WHERE (${statusPlaceholders})
          AND Status NOT IN ('completed', 'archived', 'complete', 'done', 'closed')
          AND Due_Date IS NOT NULL
          AND Due_Date <= ?
          AND Domain IS NOT NULL
          AND Domain != ''
        `;
        taskParams = [...unworkableTaskStatuses, horizonEnd.toISOString().split('T')[0]];
      } else if (isWorkableOnly) {
        // Workable Only: exclude unworkable statuses
        const statusConditions = unworkableTaskStatuses.map(() => 'LOWER(Status) != ?').join(' AND ');
        taskQuery = `
          SELECT
            Task_id,
            Task_title,
            Owner,
            Domain,
            \`Task Est. Hours\`,
            \`Billable hours\`,
            Start_Date,
            Due_Date,
            Status
          FROM Mavenlink_Tasks
          WHERE ${statusConditions}
          AND Status NOT IN ('completed', 'archived', 'complete', 'done', 'closed')
          AND Due_Date IS NOT NULL
          AND Due_Date <= ?
          AND Domain IS NOT NULL
          AND Domain != ''
        `;
        taskParams = [...unworkableTaskStatuses, horizonEnd.toISOString().split('T')[0]];
      } else {
        // All Work: only exclude completed statuses
        taskQuery = `
          SELECT
            Task_id,
            Task_title,
            Owner,
            Domain,
            \`Task Est. Hours\`,
            \`Billable hours\`,
            Start_Date,
            Due_Date,
            Status
          FROM Mavenlink_Tasks
          WHERE Status NOT IN ('completed', 'archived', 'complete', 'done', 'closed')
          AND Due_Date IS NOT NULL
          AND Due_Date <= ?
          AND Domain IS NOT NULL
          AND Domain != ''
        `;
        taskParams = [horizonEnd.toISOString().split('T')[0]];
      }

      const [tasks] = await pool.query(taskQuery, taskParams);

      console.log(`Found ${tasks.length} tasks for projection period`);

      // Helper function to parse date string in local timezone (avoids UTC offset issues)
      function parseLocalDate(dateInput) {
        if (!dateInput) return null;
        // If it's already a Date object from MySQL, extract the date parts and create local date
        // This avoids timezone issues where UTC midnight becomes previous day in local timezone
        if (dateInput instanceof Date) {
          // Use UTC values to get the actual date components MySQL stored
          const year = dateInput.getUTCFullYear();
          const month = dateInput.getUTCMonth();
          const day = dateInput.getUTCDate();
          return new Date(year, month, day);
        }
        if (typeof dateInput === 'string' && dateInput.match(/^\d{4}-\d{2}-\d{2}$/)) {
          const [year, month, day] = dateInput.split('-').map(Number);
          return new Date(year, month - 1, day);
        }
        return new Date(dateInput);
      }

      // Helper function to count working days (Mon-Fri) between two dates
      function getWorkingDays(startDate, endDate) {
        let count = 0;
        let current = parseLocalDate(startDate);
        const end = parseLocalDate(endDate);

        while (current <= end) {
          const dayOfWeek = current.getDay();
          if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Not Sunday or Saturday
            count++;
          }
          current.setDate(current.getDate() + 1);
        }

        return count;
      }

      // Calculate task hours by domain (PROPORTIONAL allocation)
      const taskHoursByDomain = {};
      tasks.forEach(task => {
        const rawDomain = task.Domain;
        if (!rawDomain) return; // Skip tasks without domain

        const domain = normalizeDomain(rawDomain);
        if (!domain) return; // Skip if normalized to null (like "General")

        const estimated = parseFloat(task['Task Est. Hours']) || 0;
        const billable = parseFloat(task['Billable hours']) || 0;
        const remainingHours = Math.max(0, estimated - billable);

        if (remainingHours === 0) return; // Skip completed tasks

        // Calculate proportional allocation based on task overlap with horizon
        const taskStartDate = parseLocalDate(task.Start_Date);
        const taskDueDate = parseLocalDate(task.Due_Date);

        // Determine the overlap period between task and horizon
        const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
        const horizonEndForTask = taskDueDate < horizonEnd ? taskDueDate : horizonEnd;

        // Calculate working days in horizon overlap
        const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

        if (workingDaysInHorizon <= 0) return; // No overlap with horizon

        // Calculate relevant task duration (use remaining duration for in-progress tasks)
        let relevantTaskDuration;
        if (taskStartDate <= today) {
          // Task already started - use remaining duration
          relevantTaskDuration = getWorkingDays(today, taskDueDate);
        } else {
          // Task not started - use full duration
          relevantTaskDuration = getWorkingDays(taskStartDate, taskDueDate);
        }

        if (relevantTaskDuration === 0) return;

        // Calculate proportional allocation
        const proportion = workingDaysInHorizon / relevantTaskDuration;
        const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

        if (allocatedHours > 0) {
          if (!taskHoursByDomain[domain]) {
            taskHoursByDomain[domain] = 0;
          }
          taskHoursByDomain[domain] += allocatedHours;
        }
      });

      console.log('✅ Task hours by domain (proportional):', Object.keys(taskHoursByDomain).map(d =>
        `${d}: ${Math.round(taskHoursByDomain[d] * 100) / 100}h`).join(', '));

      // Step 4.5: Calculate proportional capacity allocation (EXACT MATCH to vip-metrics logic)
      // Allocate consultant capacity based on BOTH task AND projected ticket hours
      console.log('💼 Calculating proportional capacity allocation by domain (tasks + projected tickets)...');

      // First, distribute projected ticket hours to consultants based on their historical VIP/MAS work
      // Query historical VIP/MAS time entries per consultant per domain
      const [historicalVipWork] = await pool.query(`
        SELECT
          user_name as consultant,
          UPPER(SUBSTRING_INDEX(task_name, '-', 1)) as domain_keyword,
          SUM(hours) as total_hours
        FROM Mavenlink_Time_Entries
        WHERE business_group IN ('VIP', 'MAS')
        AND user_name IS NOT NULL
        AND user_name != ''
        AND task_name IS NOT NULL
        AND task_name != ''
        GROUP BY user_name, domain_keyword
      `);

      // Build consultant ticket domain hours from historical patterns
      const consultantTicketDomainHours = {};
      historicalVipWork.forEach(row => {
        const consultant = row.consultant;
        // Use parseDomain to map the domain_keyword to actual domain
        const rawDomain = parseDomain(row.domain_keyword || '');
        if (!rawDomain) return;

        const domain = normalizeDomain(rawDomain);
        if (!domain) return;

        if (!consultantTicketDomainHours[consultant]) {
          consultantTicketDomainHours[consultant] = {};
        }
        consultantTicketDomainHours[consultant][domain] =
          (consultantTicketDomainHours[consultant][domain] || 0) + parseFloat(row.total_hours || 0);
      });

      // Calculate each consultant's proportion of work in each domain
      // Then distribute projected ticket hours accordingly
      const consultantProjectedTickets = {};
      Object.keys(consultantTicketDomainHours).forEach(consultant => {
        consultantProjectedTickets[consultant] = {};
        const domainHours = consultantTicketDomainHours[consultant];
        const totalHistoricalHours = Object.values(domainHours).reduce((sum, h) => sum + h, 0);

        if (totalHistoricalHours > 0) {
          Object.keys(domainHours).forEach(domain => {
            const proportion = domainHours[domain] / totalHistoricalHours;
            const projectedForDomain = projectedTicketsByDomain[domain] || 0;
            consultantProjectedTickets[consultant][domain] = projectedForDomain * proportion;
          });
        }
      });

      // Get holiday hours (same as vip-metrics)
      // Reuse today and horizonEnd already declared at line 4006-4007
      const todayStr = today.toISOString().split('T')[0];
      const horizonEndStr = horizonEnd.toISOString().split('T')[0];

      const [holidaysData] = await pool.query(`
        SELECT holiday_date, hours_off
        FROM Company_Holidays
        WHERE holiday_date >= ? AND holiday_date <= ?
      `, [todayStr, horizonEndStr]);

      const totalHolidayHours = holidaysData.reduce((sum, row) => sum + parseFloat(row.hours_off || 0), 0);

      // SIMPLIFIED APPROACH: Get the full domain breakdown from vip-metrics and just replace ticket hours
      // This ensures availability and task hours match exactly
      console.log('📊 Fetching domain breakdown from vip-metrics to ensure consistency...');

      const vipMetricsUrl = `/api/capacity/vip-metrics?month=${targetMonth}&days=${timeHorizonDays}&workableOnly=${workableOnly}&unworkableOnly=${unworkableOnly}`;

      let vipMetricsData;
      try {
        const http = require('http');
        vipMetricsData = await new Promise((resolve, reject) => {
          http.get(`http://localhost:5008${vipMetricsUrl}`, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
              try {
                resolve(JSON.parse(data));
              } catch (err) {
                reject(err);
              }
            });
          }).on('error', reject);
        });
      } catch (err) {
        console.error('❌ Could not fetch vip-metrics data:', err.message);
        throw new Error('Failed to fetch base capacity data from vip-metrics');
      }

      if (!vipMetricsData.success || !vipMetricsData.data || !vipMetricsData.data.domainBreakdown) {
        console.error('❌ Invalid vip-metrics response structure:', JSON.stringify(vipMetricsData, null, 2));
        throw new Error('Invalid response from vip-metrics endpoint');
      }

      console.log(`📊 Received ${vipMetricsData.data.domainBreakdown.length} domains from vip-metrics`);
      console.log('Sample domain data:', JSON.stringify(vipMetricsData.data.domainBreakdown[0], null, 2));

      // Use vip-metrics domain breakdown as base, replace only ticket_hours with projected values
      const domainBreakdown = vipMetricsData.data.domainBreakdown.map(domain => {
        const projectedTickets = projectedTicketsByDomain[domain.domain] || 0;
        const taskHours = domain.taskHours; // Keep original task hours from vip-metrics (camelCase!)
        const totalHours = projectedTickets + taskHours;
        const availability = domain.capacityBudget; // Keep original availability from vip-metrics (camelCase!)

        // Get capacity health metrics for this domain
        const healthMetrics = domainCapacityHealth[domain.domain] || {
          newWorkRate: 0,
          completionRate: 0,
          netFlux: 0,
          creationPeriodCount: 0,
          creationBreakdown: {}
        };

        // Calculate current backlog from vip-metrics (Hours_remaining on open tickets)
        const currentBacklog = domain.actualTicketHours || 0; // This represents current remaining work

        // Calculate Weeks of Backlog: (Current Backlog) / (Weekly Completion Rate)
        const weeklyCompletionRate = healthMetrics.completionRate / 4.33; // Convert monthly to weekly (avg 4.33 weeks/month)
        const weeksOfBacklog = weeklyCompletionRate > 0 ? currentBacklog / weeklyCompletionRate : 0;

        // Calculate capacity headroom: how much more work can we handle before net flux goes positive
        const capacityHeadroom = healthMetrics.completionRate - healthMetrics.newWorkRate; // Remaining capacity before oversold

        return {
          domain: domain.domain,
          ticket_hours: Math.round(projectedTickets * 100) / 100,
          actual_ticket_hours: domain.actualTicketHours || null, // Actual ticket hours from vip-metrics (for past months)
          task_hours: taskHours,
          total_hours: Math.round(totalHours * 100) / 100,
          availability: availability,
          utilization: availability > 0 ? (totalHours / availability * 100) : 0,
          historical_data: domainAverages[domain.domain] || null,
          capacity_health: {
            current_backlog: Math.round(currentBacklog * 100) / 100,
            new_work_rate: Math.round(healthMetrics.newWorkRate * 100) / 100,
            completion_rate: Math.round(healthMetrics.completionRate * 100) / 100,
            net_flux: Math.round(healthMetrics.netFlux * 100) / 100,
            weeks_of_backlog: Math.round(weeksOfBacklog * 100) / 100,
            capacity_headroom: Math.round(capacityHeadroom * 100) / 100,
            health_status: healthMetrics.netFlux > 50 ? 'critical' : healthMetrics.netFlux > 0 ? 'warning' : 'healthy',
            creation_breakdown: healthMetrics.creationBreakdown
          }
        };
      });

      // Sort by total hours descending
      domainBreakdown.sort((a, b) => b.total_hours - a.total_hours);

      console.log('✅ Domain breakdown created with projected ticket hours and vip-metrics availability/tasks');

      console.log(`✅ Projected capacity calculated for ${domainBreakdown.length} domains`);

      // Get PTO and Holidays for the time horizon (for validation display)
      // Note: todayStr and horizonEndStr already declared above

      const [ptoDetailedData] = await pool.query(`
        SELECT consultant_name, pto_date, hours, notes
        FROM PTO_Calendar
        WHERE pto_date >= ? AND pto_date <= ?
        ORDER BY pto_date ASC, consultant_name ASC
      `, [todayStr, horizonEndStr]);

      const upcomingPTO = ptoDetailedData.map(row => ({
        consultant: row.consultant_name,
        date: row.pto_date ? new Date(row.pto_date).toISOString().split('T')[0] : null,
        hours: parseFloat(row.hours || 8),
        notes: row.notes || ''
      }));

      const [holidayData] = await pool.query(`
        SELECT holiday_name, holiday_date, hours_off
        FROM Company_Holidays
        WHERE holiday_date >= ? AND holiday_date <= ?
        ORDER BY holiday_date ASC
      `, [todayStr, horizonEndStr]);

      const upcomingHolidays = holidayData.map(row => ({
        name: row.holiday_name,
        date: row.holiday_date ? new Date(row.holiday_date).toISOString().split('T')[0] : null,
        hours: parseFloat(row.hours_off || 8)
      }));

      res.json({
        success: true,
        data: {
          domains: domainBreakdown,
          meta: {
            timeHorizon: timeHorizonDays,
            projectionMultiplier,
            totalVIPCapacity,
            historicalVIPCapacity: historicalCapacity,
            capacityScalingFactor: capacityScalingFactor,
            scalingApplied: scalingApplied,
            workableFilter: isWorkableOnly ? 'workable' : isUnworkableOnly ? 'unworkable' : 'all',
            month,
            lookbackPeriods: lookbackPeriods,
            timeEntryDateRange: {
              firstDate: firstEntryDate,
              lastDate: lastEntryDate,
              totalEntries: allTimeEntries.length
            }
          },
          upcomingPTO: upcomingPTO,
          upcomingHolidays: upcomingHolidays
        }
      });

    } catch (err) {
      console.error('❌ Error getting domain projected capacity:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  /**
   * Utilization-Based Projected Capacity
   *
   * This endpoint calculates domain projections using ACTUAL client utilization rates
   * from monthly_hours_tracking instead of historical time entry patterns.
   *
   * Algorithm:
   * 1. Calculate overall VIP/MAS utilization rate from monthly_hours_tracking
   * 2. Determine domain distribution from historical VIP/MAS time entries
   * 3. Apply utilization rate to current contracted capacity
   * 4. Distribute projected hours across domains based on historical patterns
   * 5. Add actual task hours (same logic as domain-projected)
   */
  static async getUtilizationProjectedCapacity(req, res) {
    try {
      const { month, days, workableOnly, unworkableOnly, lookback } = req.query;
      const targetMonth = month || new Date().toISOString().slice(0, 7);
      const timeHorizonDays = parseInt(days) || 30;
      const isWorkableOnly = workableOnly === 'true';
      const isUnworkableOnly = unworkableOnly === 'true';
      const lookbackMonths = parseInt(lookback) || 12; // Lookback for utilization calc

      console.log(`\n💰💰💰 UTILIZATION PROJECTED CAPACITY ENDPOINT CALLED - ${targetMonth} (${timeHorizonDays} days, lookback: ${lookbackMonths} months) 💰💰💰`);

      // Helper function to normalize domain names
      function normalizeDomain(domain) {
        if (!domain) return null;
        // Map variations to canonical domain names
        if (domain === 'Carrier Feeds' || domain === 'Integration') return 'Integrations';
        if (domain === 'GL') return 'General Ledger';
        if (domain === 'General') return 'Core HR';
        if (domain === 'PM') return 'Project Management';
        // Return the domain as-is (no whitelist filtering - include ALL domains)
        return domain;
      }

      // Parse domain from task_name (same function as domain-projected)
      function parseDomain(taskName) {
        if (!taskName) return null;
        const normalized = taskName.toUpperCase();

        if (normalized.includes('BENEFIT')) return 'Benefits';
        if (normalized.includes('PAYROLL') || normalized.includes('PR-')) return 'Payroll';
        if (normalized.includes('WFM') || normalized.includes('WORKFORCE')) return 'WFM';
        if (normalized.includes('INTEGRATION') || normalized.includes('API') || normalized.includes('CARRIER')) return 'Integrations';
        if (normalized.includes('REPORT')) return 'Reporting';
        if (normalized.includes('DATA')) return 'Data';
        if (normalized.includes('GL') || normalized.includes('GENERAL LEDGER')) return 'General Ledger';
        if (normalized.includes('ACA') || normalized.includes('AFFORD')) return 'ACA';
        if (normalized.includes('TALENT') || normalized.includes('RECRUIT') || normalized.includes('HIRING')) return 'Talent';
        if (normalized.includes('CORE HR') || normalized.includes('CORE-HR') || normalized.includes('HR ')) return 'Core HR';
        if (normalized.includes('PROJECT') || normalized.includes('PM ') || normalized.includes('MANAGEMENT')) return 'Project Management';
        if (normalized.includes('ADMIN')) return 'Administrative';

        return null;
      }

      // STEP 1: Calculate VIP/MAS Utilization Rate from monthly_hours_tracking
      console.log('📊 Step 1: Calculating VIP/MAS utilization rate from monthly_hours_tracking...');
      console.log('📈 Using historical data from Jan 2025 (excluding current month) for utilization calculation');

      // FIXED START DATE: January 2025 - expanding window to match historical VIP hours calculation
      // Exclude current month as it's incomplete and would skew the weighted average
      // Use explicit year/month comparison to avoid string comparison issues
      const [utilizationData] = await vipTrackingPool.query(`
        SELECT
          CONCAT(mht.Year, '-', LPAD(mht.Month, 2, '0')) as month,
          SUM(mht.Allocated_Hours) as total_contracted,
          SUM(mht.Used_Hours) as total_used
        FROM Monthly_Hours_Tracking mht
        WHERE CONCAT(mht.Year, '-', LPAD(mht.Month, 2, '0')) >= '2025-01'
          AND ((mht.Year < YEAR(CURDATE()))
           OR (mht.Year = YEAR(CURDATE()) AND mht.Month < MONTH(CURDATE())))
        GROUP BY mht.Year, mht.Month
        ORDER BY mht.Year ASC, mht.Month ASC
      `);

      console.log(`📅 Excluding current month: ${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`);

      console.log(`Found ${utilizationData.length} months of utilization data`);

      // Debug: Log what months are being returned
      console.log('📊 Months in utilization data:');
      utilizationData.forEach(m => {
        console.log(`   ${m.month}: ${m.total_contracted}h contracted, ${m.total_used}h used`);
      });

      if (utilizationData.length === 0) {
        throw new Error('No utilization data found in Monthly_Hours_Tracking table');
      }

      // Calculate weighted average utilization rate (recent months weighted higher)
      let weightedUtilizationSum = 0;
      let totalWeight = 0;
      const monthlyUtilizationRates = [];

      utilizationData.forEach((monthData, idx) => {
        const contracted = parseFloat(monthData.total_contracted) || 0;
        const used = parseFloat(monthData.total_used) || 0;
        const utilization = contracted > 0 ? used / contracted : 0;

        monthlyUtilizationRates.push({
          month: monthData.month,
          contracted: contracted,
          used: used,
          utilization: utilization
        });

        // Apply linear weighting (most recent month gets highest weight)
        const weight = idx + 1;
        weightedUtilizationSum += utilization * weight;
        totalWeight += weight;
      });

      const overallUtilizationRate = totalWeight > 0 ? weightedUtilizationSum / totalWeight : 0;

      console.log(`📈 Overall VIP/MAS Utilization Rate: ${(overallUtilizationRate * 100).toFixed(1)}% (weighted average across ${utilizationData.length} months)`);

      // STEP 2: Calculate domain distribution from historical VIP/MAS time entries
      console.log('🗂️ Step 2: Calculating domain distribution from historical VIP/MAS work...');

      // FIXED START DATE: January 1, 2025 - this creates an expanding window
      // As time passes, more months of data will be included
      // This matches the vip-metrics endpoint for consistency
      const timeEntryLookbackDate = new Date('2025-01-01');

      // Calculate first day of current month to exclude incomplete month data
      const currentMonthStart = new Date();
      currentMonthStart.setDate(1);
      currentMonthStart.setHours(0, 0, 0, 0);

      const [timeEntries] = await pool.query(`
        SELECT
          user_name,
          task_name,
          hours,
          date_performed,
          business_group
        FROM Mavenlink_Time_Entries
        WHERE business_group IN ('VIP', 'MAS')
          AND task_name IS NOT NULL
          AND task_name != ''
          AND hours > 0
          AND date_performed >= ?
          AND date_performed < ?
        ORDER BY date_performed ASC
      `, [timeEntryLookbackDate, currentMonthStart]);

      console.log(`📅 Time entries filtered: ${timeEntryLookbackDate.toISOString().slice(0, 10)} to ${currentMonthStart.toISOString().slice(0, 10)} (excluding current month, FIXED start: Jan 2025)`);

      console.log(`Found ${timeEntries.length} VIP/MAS time entries in lookback period`);

      // Group hours by domain, by consultant, AND by month for validation
      const domainHours = {};
      const consultantHours = {}; // NEW: Track by consultant for historical contribution allocation
      const domainMonthlyHours = {}; // domain -> month -> hours
      const domainTimeEntries = {}; // domain -> array of entries for validation
      let totalVipMasHours = 0;

      timeEntries.forEach(entry => {
        const domain = parseDomain(entry.task_name);
        const normalizedDomain = normalizeDomain(domain);
        const consultant = entry.user_name;
        const hours = parseFloat(entry.hours) || 0;
        const month = entry.date_performed ? entry.date_performed.toISOString().slice(0, 7) : 'Unknown';

        // Total hours by domain (skip null domains)
        if (normalizedDomain) {
          domainHours[normalizedDomain] = (domainHours[normalizedDomain] || 0) + hours;
        }

        // Total hours by consultant (include all consultants)
        if (consultant) {
          consultantHours[consultant] = (consultantHours[consultant] || 0) + hours;
        }

        totalVipMasHours += hours;

        // Monthly breakdown by domain (only for non-null domains)
        if (normalizedDomain) {
          if (!domainMonthlyHours[normalizedDomain]) {
            domainMonthlyHours[normalizedDomain] = {};
          }
          domainMonthlyHours[normalizedDomain][month] = (domainMonthlyHours[normalizedDomain][month] || 0) + hours;

          // Store sample entries for validation (limit to 15 per domain to keep response fast)
          if (!domainTimeEntries[normalizedDomain]) {
            domainTimeEntries[normalizedDomain] = [];
          }
          if (domainTimeEntries[normalizedDomain].length < 15) {
            domainTimeEntries[normalizedDomain].push({
              task_name: entry.task_name,
              hours: hours,
              date: entry.date_performed ? entry.date_performed.toISOString().slice(0, 10) : 'Unknown',
              business_group: entry.business_group
            });
          }
        }
      });

      // Log consultant distribution
      console.log('👥 Consultant distribution from VIP/MAS time entries (top 10):');
      const sortedConsultants = Object.entries(consultantHours)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10);
      sortedConsultants.forEach(([consultant, hours]) => {
        const percentage = totalVipMasHours > 0 ? (hours / totalVipMasHours * 100).toFixed(1) : 0;
        console.log(`  ${consultant}: ${percentage}% (${hours.toFixed(1)}h)`);
      });
      if (Object.keys(consultantHours).length > 10) {
        console.log(`  ... and ${Object.keys(consultantHours).length - 10} more consultants`);
      }

      // Calculate domain distribution percentages
      const domainDistribution = {};
      Object.keys(domainHours).forEach(domain => {
        domainDistribution[domain] = domainHours[domain] / totalVipMasHours;
        console.log(`  ${domain}: ${(domainDistribution[domain] * 100).toFixed(1)}% (${domainHours[domain].toFixed(1)}h)`);
      });

      // STEP 3: Get current total VIP capacity
      console.log('📦 Step 3: Getting current VIP capacity...');

      const [vipCapacity] = await vipTrackingPool.query(`
        SELECT SUM(Monthly_Hours) as total_monthly_hours
        FROM Clients_Table
        WHERE On_Hold IS NULL OR On_Hold = 0
      `);
      const currentTotalCapacity = vipCapacity[0]?.total_monthly_hours || 0;

      console.log(`Current Total VIP Capacity: ${currentTotalCapacity}h/month`);

      // STEP 4: Project future hours by domain using utilization rate
      console.log('🎯 Step 4: Projecting future hours by domain...');

      const projectedTotalHours = currentTotalCapacity * overallUtilizationRate;
      const projectionMultiplier = timeHorizonDays / 30; // Scale to time horizon
      const projectedTicketsByDomain = {};

      Object.keys(domainDistribution).forEach(domain => {
        const domainShare = projectedTotalHours * domainDistribution[domain];
        const scaledProjection = domainShare * projectionMultiplier;
        projectedTicketsByDomain[domain] = scaledProjection;
        console.log(`  ${domain}: ${scaledProjection.toFixed(1)}h (${(domainDistribution[domain] * 100).toFixed(1)}% × ${projectedTotalHours.toFixed(1)}h × ${projectionMultiplier.toFixed(2)})`);
      });

      // STEP 5: Get task hours (SAME logic as vip-metrics for consistency)
      console.log('📋 Step 5: Calculating task hours (matching vip-metrics logic)...');

      const today = new Date();
      const todayStr = today.toISOString().split('T')[0];
      const horizonEnd = new Date(today);
      horizonEnd.setDate(horizonEnd.getDate() + timeHorizonDays);
      const horizonEndStr = horizonEnd.toISOString().split('T')[0];

      // Helper function to parse date string in local timezone (avoids UTC offset issues)
      function parseLocalDate(dateInput) {
        if (!dateInput) return null;
        // If it's already a Date object from MySQL, extract the date parts and create local date
        // This avoids timezone issues where UTC midnight becomes previous day in local timezone
        if (dateInput instanceof Date) {
          // Use UTC values to get the actual date components MySQL stored
          const year = dateInput.getUTCFullYear();
          const month = dateInput.getUTCMonth();
          const day = dateInput.getUTCDate();
          return new Date(year, month, day);
        }
        if (typeof dateInput === 'string' && dateInput.match(/^\d{4}-\d{2}-\d{2}$/)) {
          const [year, month, day] = dateInput.split('-').map(Number);
          return new Date(year, month - 1, day);
        }
        return new Date(dateInput);
      }

      // Helper function to count working days (Mon-Fri) between two dates
      function getWorkingDays(startDate, endDate) {
        if (!startDate || !endDate) return 0;
        const start = parseLocalDate(startDate);
        const end = parseLocalDate(endDate);
        if (start > end) return 0;
        let workingDays = 0;
        const current = new Date(start);
        while (current <= end) {
          const dayOfWeek = current.getDay();
          if (dayOfWeek !== 0 && dayOfWeek !== 6) workingDays++;
          current.setDate(current.getDate() + 1);
        }
        return workingDays;
      }

      // Build status filter conditions (same as vip-metrics)
      const excludedTaskStatuses = ['completed', 'cancelled', 'canceled', 'done', 'closed', 'resolved', 'needs info', 'unresponsive customer', 'on hold'];
      const includedTaskStatusesForUnworkable = ['needs info', 'unresponsive customer', 'on hold'];

      let taskStatusConditions;
      let taskStatusParams;

      if (isUnworkableOnly) {
        taskStatusConditions = includedTaskStatusesForUnworkable.map(() => 'LOWER(mt.Status) = ?').join(' OR ');
        taskStatusParams = includedTaskStatusesForUnworkable;
      } else {
        taskStatusConditions = excludedTaskStatuses.map(() => 'LOWER(mt.Status) != ?').join(' AND ');
        taskStatusParams = excludedTaskStatuses;
      }

      // Query tasks using same logic as vip-metrics (lines 549-576)
      const [rawTasks] = await pool.query(`
        SELECT
          mt.Owner as owner_field,
          mt.Start_Date,
          mt.Due_Date,
          mt.Domain,
          CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
          'regular' as task_type
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        WHERE mt.Owner IS NOT NULL
        AND mt.Owner != ''
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND (${taskStatusConditions})
        AND ph.is_active = 1
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
        AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
      `, [...taskStatusParams, todayStr, horizonEndStr]);

      console.log(`✅ Got ${rawTasks.length} regular tasks for allocation calculation`);

      // PIPELINE PROJECTS: Query projection tasks (status = 'Pipeline' in Project_hours)
      // These are forecast/projection projects that should be attributed to domains regardless of ownership
      const [pipelineTasks] = await pool.query(`
        SELECT
          mt.Owner as owner_field,
          mt.Start_Date,
          mt.Due_Date,
          mt.Domain,
          mt.\`Project Name\` as project_name,
          CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
          'pipeline' as task_type
        FROM Mavenlink_Tasks mt
        INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
        WHERE ph.status = 'Pipeline'
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND mt.Domain IS NOT NULL
        AND mt.Domain != ''
        AND (${taskStatusConditions})
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
      `, [...taskStatusParams, todayStr, horizonEndStr]);
      console.log(`✅ Got ${pipelineTasks.length} pipeline/projection tasks`);

      // Split multi-owner tasks (same as vip-metrics lines 594-628)
      const allTasks = [];
      rawTasks.forEach(task => {
        const owners = task.owner_field.split(',').map(name => name.trim());
        const ownerCount = owners.length;

        owners.forEach(ownerName => {
          // Normalize "Waiting for Assignment" variations to consistent format
          let normalizedName = ownerName;
          if (normalizedName.toLowerCase() === 'waiting for assignment') {
            normalizedName = 'Waiting For Assignment';
          }
          const splitRemainingHours = parseFloat(task.remaining_hours) / ownerCount;
          allTasks.push({
            consultant: normalizedName,
            Start_Date: task.Start_Date,
            Due_Date: task.Due_Date,
            Domain: task.Domain,
            remaining_hours: splitRemainingHours,
            task_type: 'regular',
            owner_count: ownerCount // Track for fractional counting
          });
        });
      });

      // Add pipeline tasks - if they have real owners, split; otherwise use "Waiting For Assignment"
      pipelineTasks.forEach(task => {
        const ownerField = task.owner_field ? task.owner_field.trim() : '';
        const isUnassigned = !ownerField || ownerField.toLowerCase() === 'waiting for assignment';

        if (!isUnassigned) {
          const owners = ownerField.split(',').map(name => name.trim()).filter(n => n && n.toLowerCase() !== 'waiting for assignment');
          if (owners.length > 0) {
            const ownerCount = owners.length;
            owners.forEach(ownerName => {
              allTasks.push({
                consultant: ownerName,
                Start_Date: task.Start_Date,
                Due_Date: task.Due_Date,
                Domain: task.Domain,
                remaining_hours: parseFloat(task.remaining_hours) / ownerCount,
                task_type: 'pipeline',
                project_name: task.project_name,
                owner_count: ownerCount // Track for fractional counting
              });
            });
          } else {
            // All owners were "Waiting for Assignment"
            allTasks.push({
              consultant: 'Waiting For Assignment',
              Start_Date: task.Start_Date,
              Due_Date: task.Due_Date,
              Domain: task.Domain,
              remaining_hours: parseFloat(task.remaining_hours),
              task_type: 'pipeline',
              project_name: task.project_name,
              owner_count: 1 // Single pseudo-owner
            });
          }
        } else {
          // No owner or "Waiting for Assignment"
          allTasks.push({
            consultant: 'Waiting For Assignment',
            Start_Date: task.Start_Date,
            Due_Date: task.Due_Date,
            Domain: task.Domain,
            remaining_hours: parseFloat(task.remaining_hours),
            task_type: 'pipeline',
            project_name: task.project_name,
            owner_count: 1 // Single pseudo-owner
          });
        }
      });

      const regularCount = allTasks.filter(t => t.task_type === 'regular').length;
      const pipelineCount = allTasks.filter(t => t.task_type === 'pipeline').length;
      console.log(`📊 Expanded to ${allTasks.length} task assignments (${regularCount} regular + ${pipelineCount} pipeline)`);

      // Calculate task hours by domain using proportional allocation (same as vip-metrics lines 1535-1581)
      // Also track by consultant for capacity allocation
      const taskHoursByDomain = {};
      const domainTaskCount = {};
      const taskHoursByConsultantDomain = {}; // NEW: consultant -> domain -> hours

      for (const task of allTasks) {
        const taskDomain = task.Domain ? normalizeDomain(task.Domain) : null;
        if (!taskDomain) continue;

        const taskStartDate = parseLocalDate(task.Start_Date);
        const taskDueDate = parseLocalDate(task.Due_Date);

        const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
        const horizonEndForTask = taskDueDate < horizonEnd ? taskDueDate : horizonEnd;
        const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

        if (workingDaysInHorizon <= 0) continue;

        let relevantTaskDuration;
        if (taskStartDate <= today) {
          relevantTaskDuration = getWorkingDays(today, taskDueDate);
        } else {
          relevantTaskDuration = getWorkingDays(task.Start_Date, task.Due_Date);
        }

        if (relevantTaskDuration === 0) continue;

        const proportion = workingDaysInHorizon / relevantTaskDuration;
        const remainingHours = Math.max(0, parseFloat(task.remaining_hours || 0));
        const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

        if (allocatedHours > 0) {
          if (!taskHoursByDomain[taskDomain]) {
            taskHoursByDomain[taskDomain] = 0;
            domainTaskCount[taskDomain] = 0;
          }
          taskHoursByDomain[taskDomain] += allocatedHours;
          // Use fractional count for multi-owner tasks (1/owner_count) for consistency
          const taskCountIncrement = task.owner_count > 1 ? (1 / task.owner_count) : 1;
          domainTaskCount[taskDomain] += taskCountIncrement;

          // Track by consultant for capacity allocation
          const taskConsultant = task.consultant || task.Consultant;
          if (taskConsultant) {
            if (!taskHoursByConsultantDomain[taskConsultant]) {
              taskHoursByConsultantDomain[taskConsultant] = {};
            }
            if (!taskHoursByConsultantDomain[taskConsultant][taskDomain]) {
              taskHoursByConsultantDomain[taskConsultant][taskDomain] = 0;
            }
            taskHoursByConsultantDomain[taskConsultant][taskDomain] += allocatedHours;
          }
        }
      }

      console.log('✅ Task hours by domain:', Object.keys(taskHoursByDomain).map(d =>
        `${d}: ${Math.round(taskHoursByDomain[d] * 100) / 100}h`).join(', '));
      console.log(`✅ Task hours tracked for ${Object.keys(taskHoursByConsultantDomain).length} consultants across domains`);

      // STEP 5b: Get actual open ticket counts by domain (same as vip-metrics)
      console.log('🎫 Step 5b: Getting open ticket counts by domain...');

      // Only exclude Closed status - all other tickets should be counted
      const excludedTicketStatuses = ['Closed'];
      const ticketStatusPlaceholders = excludedTicketStatuses.map(() => '?').join(', ');
      console.log(`   Excluding statuses: ${excludedTicketStatuses.join(', ')}`);

      const [domainTicketStats] = await pool.query(`
        SELECT
          at.Type as domain_name,
          COUNT(*) as open_ticket_count,
          SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as total_hours_remaining
        FROM All_tickets at
        INNER JOIN Consultant_Activity ca ON at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE at.Status NOT IN (${ticketStatusPlaceholders})
        AND at.deleted_at IS NULL
        AND at.Type IS NOT NULL
        AND at.Type != ''
        AND at.Agent IS NOT NULL
        AND at.Agent != ''
        GROUP BY at.Type
      `, excludedTicketStatuses);

      const domainOpenTickets = {};

      // STEP 5a.1: Fetch ticket type averages for contract-based allocation display
      console.log('📊 Step 5a.1: Fetching ticket type averages for contract-based allocation...');
      let ticketTypeAverages = {};
      try {
        const [avgRows] = await pool.query(`
          SELECT ticket_type, avg_hours_per_ticket, closed_ticket_count
          FROM Ticket_Type_Averages
          WHERE closed_ticket_count > 0
        `);
        avgRows.forEach(row => {
          ticketTypeAverages[row.ticket_type] = {
            avgHours: parseFloat(row.avg_hours_per_ticket) || 0,
            closedCount: parseInt(row.closed_ticket_count) || 0
          };
        });
        console.log(`✅ Got ticket type averages for ${Object.keys(ticketTypeAverages).length} domains`);
      } catch (err) {
        console.log('⚠️ Could not fetch ticket type averages (table may not exist):', err.message);
      }

      // Debug: Log raw domain values from database before normalization
      console.log('🔍 Raw domain stats from database:');
      domainTicketStats.forEach(row => {
        console.log(`   "${row.domain_name}": ${row.open_ticket_count} tickets, ${row.total_hours_remaining}h remaining`);
      });

      domainTicketStats.forEach(row => {
        const domain = normalizeDomain(row.domain_name);
        console.log(`   Normalizing "${row.domain_name}" -> "${domain}"`);
        if (domain) {
          // If domain already exists, add to it (handles multiple raw domains mapping to same normalized domain)
          if (!domainOpenTickets[domain]) {
            domainOpenTickets[domain] = { count: 0, hoursRemaining: 0 };
          }
          domainOpenTickets[domain].count += parseInt(row.open_ticket_count) || 0;
          domainOpenTickets[domain].hoursRemaining += parseFloat(row.total_hours_remaining) || 0;
        }
      });

      console.log('✅ Open ticket stats by domain (after normalization):', Object.keys(domainOpenTickets).map(d =>
        `${d}: ${domainOpenTickets[d].count} tickets, ${Math.round(domainOpenTickets[d].hoursRemaining)}h`).join(', '));

      // Calculate total remaining hours across all domains for proportional allocation
      const totalDomainRemainingHours = Object.values(domainOpenTickets).reduce((sum, d) => sum + d.hoursRemaining, 0);
      console.log(`📊 Total hours remaining across all domains: ${totalDomainRemainingHours.toFixed(1)}h`);

      // STEP 5c: Get ticket counts per consultant per domain (for ticket-count-based allocation)
      console.log('🎫 Step 5c: Getting ticket counts per consultant per domain (for allocation)...');

      const [consultantDomainTicketStats] = await pool.query(`
        SELECT
          at.Agent as consultant_name,
          at.Type as domain,
          COUNT(*) as ticket_count
        FROM All_tickets at
        INNER JOIN Consultant_Activity ca ON
          at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE at.Status NOT IN (${ticketStatusPlaceholders})
        AND at.deleted_at IS NULL
        AND at.Agent IS NOT NULL
        AND at.Agent != ''
        AND at.Type IS NOT NULL
        AND at.Type != ''
        GROUP BY at.Agent, at.Type
      `, excludedTicketStatuses);

      // Build nested lookup: consultant -> domain -> ticket count
      // Also track total tickets per domain for share calculation
      const consultantDomainTicketCounts = {}; // consultant -> domain -> count
      const domainTotalTicketCounts = {}; // domain -> total count

      consultantDomainTicketStats.forEach(row => {
        const consultantName = row.consultant_name;
        const domain = normalizeDomain(row.domain);
        const count = parseInt(row.ticket_count) || 0;

        // Initialize consultant if needed
        if (!consultantDomainTicketCounts[consultantName]) {
          consultantDomainTicketCounts[consultantName] = {};
        }
        // Add to consultant's domain count (accumulate in case of domain normalization merging)
        if (!consultantDomainTicketCounts[consultantName][domain]) {
          consultantDomainTicketCounts[consultantName][domain] = 0;
        }
        consultantDomainTicketCounts[consultantName][domain] += count;

        // Add to domain total
        if (!domainTotalTicketCounts[domain]) {
          domainTotalTicketCounts[domain] = 0;
        }
        domainTotalTicketCounts[domain] += count;
      });

      const totalTicketsAcrossAllDomains = Object.values(domainTotalTicketCounts).reduce((sum, c) => sum + c, 0);
      console.log(`✅ Got ticket counts by consultant and domain: ${Object.keys(consultantDomainTicketCounts).length} consultants, ${Object.keys(domainTotalTicketCounts).length} domains`);
      console.log(`🔍 Total tickets across all domains: ${totalTicketsAcrossAllDomains}`);
      console.log('🔍 Domain ticket counts:', Object.keys(domainTotalTicketCounts).sort().map(d => `${d}: ${domainTotalTicketCounts[d]}`).join(', '));

      // STEP 5c: Domain projections use HISTORICAL proportional allocation (based on past VIP/MAS hours contribution)
      // BUT: Only allocate to domains that have current tickets (to match vip-metrics logic)
      console.log('\n📊 === DOMAIN PROJECTIONS (Based on Historical Contribution - Active Domains Only) ===');

      // Calculate total historical hours ONLY for domains with current tickets (same as vip-metrics)
      let historicalHoursForActiveDomainsOnly = 0;
      Object.keys(domainHours).forEach(domain => {
        const domainTicketCount = domainTotalTicketCounts[domain] || 0;
        if (domainTicketCount > 0) {
          historicalHoursForActiveDomainsOnly += domainHours[domain];
        }
      });

      console.log(`📈 Projected Total Ticket Hours Pool: ${(projectedTotalHours * projectionMultiplier).toFixed(1)}h`);
      console.log(`   Formula: ${currentTotalCapacity}h (VIP capacity) × ${(overallUtilizationRate * 100).toFixed(1)}% (utilization) × ${projectionMultiplier.toFixed(2)} (${timeHorizonDays}-day horizon)`);
      console.log(`   Historical VIP/MAS Hours (all domains): ${totalVipMasHours.toFixed(1)}h`);
      console.log(`   Historical VIP/MAS Hours (domains with tickets only): ${historicalHoursForActiveDomainsOnly.toFixed(1)}h`);

      // RECALCULATE projectedTicketsByDomain using active domains only (matching vip-metrics logic)
      // This ensures the validation page shows the same values as the main page
      Object.keys(domainHours).forEach(domain => {
        const domainHistoricalHours = domainHours[domain] || 0;
        const domainTicketCount = domainTotalTicketCounts[domain] || 0;

        // Only allocate to domains WITH current tickets (same as vip-metrics)
        if (domainTicketCount > 0 && historicalHoursForActiveDomainsOnly > 0) {
          const historicalShare = domainHistoricalHours / historicalHoursForActiveDomainsOnly;
          const scaledProjection = projectedTotalHours * historicalShare * projectionMultiplier;
          projectedTicketsByDomain[domain] = Math.round(scaledProjection * 100) / 100;
          console.log(`  ${domain}: ${scaledProjection.toFixed(1)}h projected (${(historicalShare * 100).toFixed(1)}% of active domains, ${domainTicketCount} tickets)`);
        } else {
          // No current tickets = no allocation (set to 0)
          projectedTicketsByDomain[domain] = 0;
          if (domainHistoricalHours > 0) {
            console.log(`  ${domain}: 0h projected [0 tickets - no allocation]`);
          }
        }
      });

      console.log(`✅ Domain projections using historical contribution share (ACTIVE DOMAINS ONLY - matches vip-metrics)`);

      // STEP 6: Calculate domain capacity directly (no internal HTTP call to avoid cascading failures)
      console.log('📊 Step 6: Calculating domain capacity directly from database...');

      // Get consultant data for capacity calculation from Consultant_Activity table
      const [consultantsFromDB] = await pool.query(`
        SELECT
          consultant_name as consultant,
          domain
        FROM Consultant_Activity
        WHERE is_active = 1
      `);

      // SPECIAL CASE: Add "Waiting For Assignment" as a pseudo-consultant
      // This ensures its task hours contribute to domain calculations
      const consultants = [...consultantsFromDB];
      const waitingForAssignmentName = 'Waiting For Assignment';
      if (taskHoursByConsultantDomain[waitingForAssignmentName]) {
        // Get primary domain from task distribution
        const wfaTaskHours = taskHoursByConsultantDomain[waitingForAssignmentName];
        const wfaPrimaryDomain = Object.entries(wfaTaskHours)
          .sort((a, b) => b[1] - a[1])[0]?.[0] || 'Unassigned';
        consultants.push({
          consultant: waitingForAssignmentName,
          domain: wfaPrimaryDomain
        });
        console.log(`✅ Added "Waiting For Assignment" to domain capacity calculation, primary domain: ${wfaPrimaryDomain}`);
      }

      // Get PTO hours for each consultant in the time horizon (today/horizonEnd already defined above)
      // Use PTO_Calendar table (same as vip-metrics endpoint)
      console.log(`📅 Querying PTO data for time horizon: ${todayStr} to ${horizonEndStr}`);
      const [ptoData] = await pool.query(`
        SELECT
          consultant_name,
          SUM(hours) as pto_hours
        FROM PTO_Calendar
        WHERE pto_date >= ? AND pto_date <= ?
        GROUP BY consultant_name
      `, [todayStr, horizonEndStr]);

      const ptoHoursByConsultant = {};
      ptoData.forEach(row => {
        ptoHoursByConsultant[row.consultant_name] = parseFloat(row.pto_hours || 0);
      });
      console.log(`✅ Got PTO data for ${ptoData.length} consultants in time horizon`);

      // Get Company Holidays for the time horizon
      console.log(`🎉 Querying company holidays for time horizon: ${todayStr} to ${horizonEndStr}`);
      const [holidayData] = await pool.query(`
        SELECT
          holiday_name,
          holiday_date,
          hours_off
        FROM Company_Holidays
        WHERE holiday_date >= ? AND holiday_date <= ?
      `, [todayStr, horizonEndStr]);

      const totalHolidayHours = holidayData.reduce((sum, row) => sum + parseFloat(row.hours_off || 0), 0);
      console.log(`✅ Found ${holidayData.length} holidays totaling ${totalHolidayHours} hours in time horizon`);

      // Calculate working days in the time horizon (same as main page line 1471)
      const workingDaysInHorizon = getWorkingDays(today, horizonEnd);
      const horizonTotalCapacity = workingDaysInHorizon * 8; // 8 hours per working day
      const horizonBaseCapacityPerConsultant = Math.round(horizonTotalCapacity * 1.00); // 100% availability target

      // Build domain capacity using PROPORTIONAL ALLOCATION (same as main page vip-metrics)
      // Capacity is allocated based on actual work distribution (tasks + tickets), not just primary domain
      const domainCapacity = {};

      console.log('💼 Calculating PROPORTIONAL capacity allocation by domain (matching main page logic)...');

      // Query ACTUAL ticket hours remaining by consultant by domain (same as main page lines 1788-1818)
      // This is the key to matching the main page calculation exactly
      const [ticketHoursByConsultantDomainRows] = await pool.query(`
        SELECT
          at.Agent as consultant,
          at.Type as domain,
          SUM(GREATEST(0, COALESCE(at.Hours_remaining, 0))) as ticket_hours
        FROM All_tickets at
        INNER JOIN Consultant_Activity ca ON
          at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE at.Status NOT IN ('Closed')
          AND at.deleted_at IS NULL
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          AND at.Type IS NOT NULL
          AND at.Type != ''
        GROUP BY at.Agent, at.Type
      `);

      // Build lookup: consultantTicketDomainHours[consultant][domain] = hours
      const consultantTicketDomainHours = {};
      ticketHoursByConsultantDomainRows.forEach(row => {
        const consultantName = row.consultant;
        const domainName = normalizeDomain(row.domain);
        if (!consultantTicketDomainHours[consultantName]) {
          consultantTicketDomainHours[consultantName] = {};
        }
        consultantTicketDomainHours[consultantName][domainName] = parseFloat(row.ticket_hours || 0);
      });
      console.log(`✅ Got actual ticket hours for ${Object.keys(consultantTicketDomainHours).length} consultants across domains`);

      consultants.forEach(c => {
        const consultantName = c.consultant;
        const primaryDomain = normalizeDomain(c.domain);
        const consultantPTO = ptoHoursByConsultant[consultantName] || 0;
        // SPECIAL CASE: "Waiting For Assignment" is a placeholder - not a real person, so 0 availability
        const isWaitingForAssignment = consultantName === 'Waiting For Assignment';
        const consultantAvailableCapacity = isWaitingForAssignment ? 0 : Math.max(0, horizonBaseCapacityPerConsultant - consultantPTO - totalHolidayHours);

        // Get task hours by domain for this consultant
        const consultantTaskHours = taskHoursByConsultantDomain[consultantName] || {};

        // Get ACTUAL ticket hours remaining by domain for this consultant (same as main page)
        const consultantTicketHours = consultantTicketDomainHours[consultantName] || {};

        // Combine task and ticket hours by domain for this consultant
        const domainTotalHours = {};
        Object.keys(consultantTaskHours).forEach(domain => {
          domainTotalHours[domain] = (domainTotalHours[domain] || 0) + consultantTaskHours[domain];
        });
        Object.keys(consultantTicketHours).forEach(domain => {
          domainTotalHours[domain] = (domainTotalHours[domain] || 0) + consultantTicketHours[domain];
        });

        const totalHoursForConsultant = Object.values(domainTotalHours).reduce((sum, hrs) => sum + hrs, 0);

        // If consultant has work hours (tasks + tickets), allocate capacity proportionally
        if (totalHoursForConsultant > 0) {
          Object.keys(domainTotalHours).forEach(domain => {
            const hoursInDomain = domainTotalHours[domain];
            const proportion = hoursInDomain / totalHoursForConsultant;
            const allocatedCapacity = consultantAvailableCapacity * proportion;

            if (!domainCapacity[domain]) domainCapacity[domain] = 0;
            domainCapacity[domain] += allocatedCapacity;
          });
        } else {
          // No work hours - assign to primary domain only
          if (primaryDomain) {
            if (!domainCapacity[primaryDomain]) domainCapacity[primaryDomain] = 0;
            domainCapacity[primaryDomain] += consultantAvailableCapacity;
          }
        }
      });

      // Round capacity values
      Object.keys(domainCapacity).forEach(domain => {
        domainCapacity[domain] = Math.round(domainCapacity[domain]);
      });

      console.log('📊 Domain capacity calculated (PROPORTIONAL, after PTO/holiday deductions):', Object.keys(domainCapacity).map(d => `${d}: ${domainCapacity[d]}h`).join(', '));

      // STEP 7: Build domain breakdown with utilization-based projections
      console.log('🏗️ Step 7: Building domain breakdown with utilization-based projections...');

      // Get all domains that have either projected hours, task hours, tickets, or capacity
      const allDomains = new Set([
        ...Object.keys(projectedTicketsByDomain),
        ...Object.keys(taskHoursByDomain),
        ...Object.keys(domainCapacity),
        ...Object.keys(domainOpenTickets)
      ]);

      const domainBreakdown = Array.from(allDomains).map(domain => {
        const projectedTickets = projectedTicketsByDomain[domain] || 0;
        const taskHours = taskHoursByDomain[domain] || 0;
        const totalHours = projectedTickets + taskHours;
        const availability = domainCapacity[domain] || 0;
        const ticketData = domainOpenTickets[domain] || { count: 0, hoursRemaining: 0 };
        const taskCount = domainTaskCount[domain] || 0;
        const domainHistoricalHours = domainHours[domain] || 0;
        const domainTicketCount = domainTotalTicketCounts[domain] || 0;

        // Calculate historical share for this domain AMONG ACTIVE DOMAINS ONLY (matching vip-metrics)
        // Only domains with current tickets get a share - same logic as projection calculation
        const historicalShare = (domainTicketCount > 0 && historicalHoursForActiveDomainsOnly > 0)
          ? domainHistoricalHours / historicalHoursForActiveDomainsOnly
          : 0;
        // Also track remaining hours share for reference
        const remainingShare = totalDomainRemainingHours > 0 ? ticketData.hoursRemaining / totalDomainRemainingHours : 0;

        // Contract-based allocation data
        const avgHrsData = ticketTypeAverages[domain];
        const avgHoursPerTicket = avgHrsData ? avgHrsData.avgHours : null;
        const openTicketCount = ticketData.count;

        return {
          domain: domain,
          ticket_hours: Math.round(projectedTickets * 100) / 100,
          hours_remaining: Math.round(ticketData.hoursRemaining * 100) / 100, // Domain's total hours remaining
          remaining_share: Math.round(remainingShare * 1000) / 10, // Percentage with 1 decimal (for reference)
          historical_share: Math.round(historicalShare * 1000) / 10, // Historical contribution percentage (AMONG ACTIVE DOMAINS)
          historical_hours: Math.round(domainHistoricalHours * 100) / 100, // Total historical VIP/MAS hours
          task_hours: Math.round(taskHours * 100) / 100,
          total_hours: Math.round(totalHours * 100) / 100,
          availability: availability,
          utilization: availability > 0 ? (totalHours / availability * 100) : 0,
          open_ticket_count: ticketData.count,
          future_task_count: taskCount,
          // NEW: Contract-based allocation fields
          avgHoursPerTicket: avgHoursPerTicket,
          openTicketCount: openTicketCount,
          hasHistoricalAvg: !!avgHrsData,
          utilization_data: {
            // UPDATED: Use active domains only share (matching vip-metrics)
            domain_percentage: historicalShare * 100,
            historical_hours: domainHistoricalHours
          }
        };
      }).filter(d => d.total_hours > 0 || d.availability > 0); // Filter out empty domains

      domainBreakdown.sort((a, b) => b.total_hours - a.total_hours);

      console.log(`✅ Utilization-based capacity calculated for ${domainBreakdown.length} domains`);

      // STEP 8: Calculate consultant projected hours using ticket-count-based allocation (same as vip-metrics)
      console.log('\n📊 === CONSULTANT PROJECTED HOURS ALLOCATION (Based on Ticket Count per Domain) ===');

      // Calculate projected ticket hours pool
      const projectedTicketPool = Math.round(projectedTotalHours * projectionMultiplier * 100) / 100;
      console.log(`📈 Projected Total Ticket Hours Pool: ${projectedTicketPool}h`);

      // First, calculate domain pools based on historical contribution (ACTIVE DOMAINS ONLY - matching vip-metrics)
      const domainProjectedPools = {}; // domain -> projected hours pool for that domain

      console.log(`\n📊 Calculating domain pools based on historical contribution (ACTIVE DOMAINS ONLY):`);
      console.log(`   Total Historical VIP/MAS Hours (all domains): ${totalVipMasHours.toFixed(1)}h`);
      console.log(`   Historical VIP/MAS Hours (domains with tickets only): ${historicalHoursForActiveDomainsOnly.toFixed(1)}h`);

      Object.keys(domainHours).forEach(domain => {
        const domainHistoricalHours = domainHours[domain] || 0;
        const domainTicketCount = domainTotalTicketCounts[domain] || 0;

        // Only allocate pool to domains WITH current tickets (matching vip-metrics)
        if (domainTicketCount > 0 && historicalHoursForActiveDomainsOnly > 0) {
          const historicalShare = domainHistoricalHours / historicalHoursForActiveDomainsOnly;
          const domainPool = Math.round(projectedTicketPool * historicalShare * 100) / 100;
          domainProjectedPools[domain] = domainPool;
          if (domainPool > 0) {
            console.log(`   ${domain}: ${domainPool}h pool (${(historicalShare * 100).toFixed(1)}% of active domains, ${domainTicketCount} tickets)`);
          }
        } else {
          domainProjectedPools[domain] = 0;
        }
      });

      // Now distribute each domain's pool to consultants based on their ticket count share in that domain
      console.log('\n🎯 Distributing domain pools to consultants based on ticket count share:');

      // Track consultant projected hours and their domain breakdown
      const consultantProjectedFromDomains = {}; // consultant -> total projected hours
      const consultantDomainBreakdown = {}; // consultant -> { domain -> { tickets, share, hours } }
      let totalTicketCountForAllConsultants = 0;

      // For each consultant, calculate their share of each domain's pool
      Object.keys(consultantDomainTicketCounts).forEach(consultantName => {
        const consultantDomains = consultantDomainTicketCounts[consultantName] || {};

        consultantProjectedFromDomains[consultantName] = 0;
        consultantDomainBreakdown[consultantName] = {};

        let consultantTotalTickets = 0;
        Object.keys(consultantDomains).forEach(domain => {
          const ticketsInDomain = consultantDomains[domain] || 0;
          const totalTicketsInDomain = domainTotalTicketCounts[domain] || 0;
          const domainPool = domainProjectedPools[domain] || 0;

          consultantTotalTickets += ticketsInDomain;

          if (totalTicketsInDomain > 0 && domainPool > 0) {
            const share = ticketsInDomain / totalTicketsInDomain;
            const hoursFromDomain = Math.round(domainPool * share * 100) / 100;

            consultantProjectedFromDomains[consultantName] += hoursFromDomain;
            consultantDomainBreakdown[consultantName][domain] = {
              tickets: ticketsInDomain,
              totalTickets: totalTicketsInDomain,
              share: Math.round(share * 1000) / 10, // percentage
              domainPool: domainPool,
              hours: hoursFromDomain
            };
          }
        });

        totalTicketCountForAllConsultants += consultantTotalTickets;
      });

      // Build consultant distribution for the response using ticket-count allocation
      let sumConsultantProjectedHours = 0;
      const consultantDistribution = Object.keys(consultantDomainTicketCounts)
        .map(consultant => {
          const projectedHours = Math.round((consultantProjectedFromDomains[consultant] || 0) * 100) / 100;
          const consultantDomains = consultantDomainTicketCounts[consultant] || {};
          const totalTickets = Object.values(consultantDomains).reduce((sum, c) => sum + c, 0);
          const ticketShare = totalTicketCountForAllConsultants > 0 ? totalTickets / totalTicketCountForAllConsultants : 0;

          // Also track historical hours for reference
          const historicalHrs = consultantHours[consultant] || 0;
          const historicalShr = totalVipMasHours > 0 ? historicalHrs / totalVipMasHours : 0;

          sumConsultantProjectedHours += projectedHours;

          return {
            consultant,
            projectedHours: projectedHours,
            ticketCount: totalTickets,
            ticketShare: Math.round(ticketShare * 1000) / 10,
            domainTicketBreakdown: consultantDomainBreakdown[consultant] || {},
            historicalHours: Math.round(historicalHrs * 100) / 100,
            historicalShare: Math.round(historicalShr * 1000) / 10
          };
        })
        .filter(c => c.ticketCount > 0) // Only include consultants with tickets
        .sort((a, b) => b.projectedHours - a.projectedHours);

      console.log(`\n📊 VERIFICATION - Pool Distribution:`);
      console.log(`   Pool Total: ${projectedTicketPool}h`);
      console.log(`   Sum of Consultant Projected Hours: ${sumConsultantProjectedHours.toFixed(1)}h`);
      console.log(`   Difference: ${Math.abs(projectedTicketPool - sumConsultantProjectedHours).toFixed(1)}h`);
      console.log(`✅ Projected hours allocated to ${consultantDistribution.length} consultants based on ticket count per domain`);

      res.json({
        success: true,
        data: {
          domains: domainBreakdown,
          meta: {
            timeHorizon: timeHorizonDays,
            projectionMultiplier,
            currentTotalCapacity,
            overallUtilizationRate,
            projectedTotalHours,
            // NEW: Hours remaining based allocation info
            totalRemainingHours: Math.round(totalDomainRemainingHours * 100) / 100,
            projectedTicketPool: Math.round(projectedTotalHours * projectionMultiplier * 100) / 100,
            domainsWithRemainingHours: Object.keys(domainOpenTickets).filter(d => domainOpenTickets[d].hoursRemaining > 0).length,
            workableFilter: isWorkableOnly ? 'workable' : isUnworkableOnly ? 'unworkable' : 'all',
            month: targetMonth,
            lookbackMonths: utilizationData.length, // Actual months of data used (ALL available)
            totalContractedHours: monthlyUtilizationRates.reduce((sum, m) => sum + m.contracted, 0),
            totalUsedHours: monthlyUtilizationRates.reduce((sum, m) => sum + m.used, 0),
            utilizationBreakdown: monthlyUtilizationRates,
            domainDistribution: Object.keys(domainDistribution).map(d => ({
              domain: d,
              percentage: (domainDistribution[d] * 100).toFixed(1),
              hours: domainHours[d].toFixed(1),
              // Contract-based allocation data
              avgHoursPerTicket: ticketTypeAverages[d] ? ticketTypeAverages[d].avgHours : null,
              openTicketCount: domainOpenTickets[d] ? domainOpenTickets[d].count : 0,
              allocatedHours: projectedTicketsByDomain[d] || 0,
              weightedValue: ticketTypeAverages[d] && domainOpenTickets[d]
                ? ticketTypeAverages[d].avgHours * domainOpenTickets[d].count
                : null,
              // Monthly breakdown for this domain
              monthlyBreakdown: Object.keys(domainMonthlyHours[d] || {}).sort().map(month => ({
                month,
                hours: Math.round(domainMonthlyHours[d][month] * 100) / 100
              })),
              // Sample time entries for validation
              sampleEntries: domainTimeEntries[d] || []
            })),
            // NEW: Ticket type averages for validation display
            ticketTypeAverages: Object.keys(ticketTypeAverages).map(d => ({
              domain: d,
              avgHoursPerTicket: ticketTypeAverages[d].avgHours,
              closedTicketCount: ticketTypeAverages[d].closedCount
            })),
            totalHistoricalVipMasHours: historicalHoursForActiveDomainsOnly, // UPDATED: Now uses active domains only (matching vip-metrics)
            totalHistoricalVipMasHoursAllDomains: totalVipMasHours, // Reference: all domains' historical hours
            // NEW: Consultant ticket-count-based allocation (for validation page alignment with vip-metrics)
            consultantDistribution: consultantDistribution,
            consultantsWithTickets: consultantDistribution.length,
            sumConsultantProjectedHours: Math.round(sumConsultantProjectedHours * 100) / 100,
            totalTickets: totalTicketCountForAllConsultants,
            domainPools: domainProjectedPools
          },
          // NEW: Upcoming PTO and Holidays for validation display
          upcomingPTO: await (async () => {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const horizonEnd = new Date(today);
            horizonEnd.setDate(horizonEnd.getDate() + timeHorizonDays);
            const todayStr = today.toISOString().split('T')[0];
            const horizonEndStr = horizonEnd.toISOString().split('T')[0];

            const [ptoData] = await pool.query(`
              SELECT consultant_name, pto_date, hours, notes
              FROM PTO_Calendar
              WHERE pto_date >= ? AND pto_date <= ?
              ORDER BY pto_date ASC, consultant_name ASC
            `, [todayStr, horizonEndStr]);

            return ptoData.map(row => ({
              consultant: row.consultant_name,
              date: row.pto_date ? new Date(row.pto_date).toISOString().split('T')[0] : null,
              hours: parseFloat(row.hours || 8),
              notes: row.notes || ''
            }));
          })(),
          upcomingHolidays: await (async () => {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const horizonEnd = new Date(today);
            horizonEnd.setDate(horizonEnd.getDate() + timeHorizonDays);
            const todayStr = today.toISOString().split('T')[0];
            const horizonEndStr = horizonEnd.toISOString().split('T')[0];

            const [holidayData] = await pool.query(`
              SELECT holiday_name, holiday_date, hours_off
              FROM Company_Holidays
              WHERE holiday_date >= ? AND holiday_date <= ?
              ORDER BY holiday_date ASC
            `, [todayStr, horizonEndStr]);

            return holidayData.map(row => ({
              name: row.holiday_name,
              date: row.holiday_date ? new Date(row.holiday_date).toISOString().split('T')[0] : null,
              hours: parseFloat(row.hours_off || 8)
            }));
          })()
        }
      });

    } catch (err) {
      console.error('❌ Error getting utilization projected capacity:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  // Test endpoint to check Clients_Table schema
  static async checkClientsTableSchema(req, res) {
    try {
      // Get first row to see all columns
      const [rows] = await vipTrackingPool.query(`
        SELECT * FROM Clients_Table LIMIT 1
      `);

      if (rows.length > 0) {
        const columns = Object.keys(rows[0]);
        res.json({
          success: true,
          columns: columns,
          sampleData: rows[0]
        });
      } else {
        res.json({
          success: true,
          message: 'Table is empty',
          columns: []
        });
      }
    } catch (err) {
      console.error('❌ Error checking Clients_Table schema:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  // Test endpoint to check Monthly_Hours_Tracking schema
  static async checkMonthlyHoursSchema(req, res) {
    try {
      // Get first row to see all columns
      const [rows] = await vipTrackingPool.query(`
        SELECT * FROM Monthly_Hours_Tracking LIMIT 1
      `);

      if (rows.length > 0) {
        const columns = Object.keys(rows[0]);
        res.json({
          success: true,
          columns: columns,
          sampleData: rows[0]
        });
      } else {
        res.json({
          success: true,
          message: 'Table is empty',
          columns: []
        });
      }
    } catch (err) {
      console.error('❌ Error checking Monthly_Hours_Tracking schema:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  // Debug endpoint to check Monthly_Hours_Tracking data for a specific month
  static async checkMonthlyHoursData(req, res) {
    try {
      const { year, month } = req.query;

      // Get all data for the specified month, or all months summary if not specified
      let query, params;

      if (year && month) {
        query = `
          SELECT * FROM Monthly_Hours_Tracking
          WHERE Year = ? AND Month = ?
          ORDER BY Allocated_Hours DESC
        `;
        params = [year, month];
      } else {
        query = `
          SELECT
            Year,
            Month,
            COUNT(*) as row_count,
            SUM(Allocated_Hours) as total_allocated,
            SUM(Used_Hours) as total_used,
            ROUND(SUM(Used_Hours) / SUM(Allocated_Hours) * 100, 1) as utilization_pct
          FROM Monthly_Hours_Tracking
          GROUP BY Year, Month
          ORDER BY Year DESC, Month DESC
        `;
        params = [];
      }

      const [rows] = await vipTrackingPool.query(query, params);

      res.json({
        success: true,
        query: year && month ? `Year=${year}, Month=${month}` : 'All months summary',
        rowCount: rows.length,
        data: rows
      });
    } catch (err) {
      console.error('❌ Error checking Monthly_Hours_Tracking data:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  // Debug endpoint to check what utilization data the projection query returns
  static async debugUtilizationQuery(req, res) {
    try {
      // Run the EXACT same query as the utilization-projected endpoint
      // Uses explicit year/month comparison to avoid string comparison issues
      const [utilizationData] = await vipTrackingPool.query(`
        SELECT
          CONCAT(mht.Year, '-', LPAD(mht.Month, 2, '0')) as month,
          SUM(mht.Allocated_Hours) as total_contracted,
          SUM(mht.Used_Hours) as total_used
        FROM Monthly_Hours_Tracking mht
        WHERE (mht.Year < YEAR(CURDATE()))
           OR (mht.Year = YEAR(CURDATE()) AND mht.Month < MONTH(CURDATE()))
        GROUP BY mht.Year, mht.Month
        ORDER BY mht.Year ASC, mht.Month ASC
      `);

      // Also get what the current month filter evaluates to
      const [[currentMonthCheck]] = await vipTrackingPool.query(`
        SELECT DATE_FORMAT(CURDATE(), '%Y-%m') as current_month_filter,
               YEAR(CURDATE()) as current_year,
               MONTH(CURDATE()) as current_month
      `);

      res.json({
        success: true,
        currentMonthFilter: currentMonthCheck.current_month_filter,
        message: `Excluding months >= ${currentMonthCheck.current_month_filter}`,
        monthCount: utilizationData.length,
        months: utilizationData.map(m => ({
          month: m.month,
          contracted: parseFloat(m.total_contracted),
          used: parseFloat(m.total_used),
          utilization: parseFloat(m.total_contracted) > 0
            ? ((parseFloat(m.total_used) / parseFloat(m.total_contracted)) * 100).toFixed(1) + '%'
            : '0%'
        }))
      });
    } catch (err) {
      console.error('❌ Error in debug utilization query:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  // Create VIP_Capacity_History table and populate with current snapshot
  static async createVipCapacityHistory(req, res) {
    try {
      console.log('📦 Creating VIP_Capacity_History table...');

      // Create the table
      await vipTrackingPool.query(`
        CREATE TABLE IF NOT EXISTS VIP_Capacity_History (
          snapshot_date DATE PRIMARY KEY,
          total_contract_hours INT NOT NULL,
          active_client_count INT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          notes TEXT
        )
      `);

      console.log('✅ VIP_Capacity_History table created');

      // Get current capacity and insert as first snapshot
      const [capacityData] = await vipTrackingPool.query(`
        SELECT
          SUM(Monthly_Hours) as total_contract_hours,
          COUNT(*) as active_client_count
        FROM Clients_Table
        WHERE (On_Hold IS NULL OR On_Hold = 0)
      `);

      const totalContractHours = capacityData[0]?.total_contract_hours || 0;
      const activeClientCount = capacityData[0]?.active_client_count || 0;

      // Insert current snapshot (use current date)
      const today = new Date().toISOString().split('T')[0];
      await vipTrackingPool.query(`
        INSERT INTO VIP_Capacity_History (snapshot_date, total_contract_hours, active_client_count, notes)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          total_contract_hours = VALUES(total_contract_hours),
          active_client_count = VALUES(active_client_count)
      `, [today, totalContractHours, activeClientCount, 'Initial snapshot']);

      console.log(`✅ Current snapshot recorded: ${totalContractHours}h across ${activeClientCount} clients`);

      res.json({
        success: true,
        message: 'VIP_Capacity_History table created and populated',
        currentSnapshot: {
          date: today,
          total_contract_hours: totalContractHours,
          active_client_count: activeClientCount
        }
      });

    } catch (err) {
      console.error('❌ Error creating VIP_Capacity_History:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  // Endpoint to manually add a snapshot (for monthly snapshots)
  static async addVipCapacitySnapshot(req, res) {
    try {
      const { date, notes } = req.query;
      const snapshotDate = date || new Date().toISOString().split('T')[0];

      console.log(`📦 Adding VIP capacity snapshot for ${snapshotDate}...`);

      // Get current capacity
      const [capacityData] = await vipTrackingPool.query(`
        SELECT
          SUM(Monthly_Hours) as total_contract_hours,
          COUNT(*) as active_client_count
        FROM Clients_Table
        WHERE (On_Hold IS NULL OR On_Hold = 0)
      `);

      const totalContractHours = capacityData[0]?.total_contract_hours || 0;
      const activeClientCount = capacityData[0]?.active_client_count || 0;

      // Insert snapshot
      await vipTrackingPool.query(`
        INSERT INTO VIP_Capacity_History (snapshot_date, total_contract_hours, active_client_count, notes)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          total_contract_hours = VALUES(total_contract_hours),
          active_client_count = VALUES(active_client_count),
          notes = VALUES(notes)
      `, [snapshotDate, totalContractHours, activeClientCount, notes || 'Manual snapshot']);

      console.log(`✅ Snapshot recorded: ${totalContractHours}h across ${activeClientCount} clients`);

      res.json({
        success: true,
        message: 'Snapshot added successfully',
        snapshot: {
          date: snapshotDate,
          total_contract_hours: totalContractHours,
          active_client_count: activeClientCount
        }
      });

    } catch (err) {
      console.error('❌ Error adding VIP capacity snapshot:', err);
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }
}

module.exports = CapacityController;
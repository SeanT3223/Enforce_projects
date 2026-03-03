const CapacityController = require('./capacity.controller.simple');
const { pool: db } = require('../config/db.config');
const ticketAllocation = require('./ticket_proportional_allocation');

/**
 * Domain normalization function - MUST MATCH capacity.controller.simple.js exactly
 * This ensures ticket/task counts match between main page and validation page
 */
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

/**
 * GET /api/validation/consultant
 * Get detailed validation data for a specific consultant by calling main capacity API
 */
async function getConsultantValidation(req, res) {
  try {
    const { consultant, month, days, workableOnly, unworkableOnly, allocationType } = req.query;

    if (!consultant || !month) {
      return res.status(400).json({ error: 'Missing consultant or month parameter' });
    }

    const timeHorizonDays = parseInt(days) || 30;
    const isWorkableOnly = workableOnly === 'true';
    const isUnworkableOnly = unworkableOnly === 'true';
    const useProportional = allocationType === 'proportional';

    // Calculate working days for this month
    const [targetYear, targetMonthNum] = month.split('-').map(Number);
    const workingDaysInMonth = getWorkingDaysInMonth(targetYear, targetMonthNum);
    const standardCapacityPerConsultant = workingDaysInMonth * 8;
    const billableCapacityPerConsultant = Math.round(standardCapacityPerConsultant * 1.00);

    const filterLabel = isWorkableOnly ? 'Workable Only' : isUnworkableOnly ? 'Unworkable Only' : 'All Work';
    console.log(`\n🔍 Getting validation data for ${consultant} - ${month} (time horizon: ${timeHorizonDays} days, ${filterLabel}, ${useProportional ? 'PROPORTIONAL' : 'ORIGINAL'})`);

    // Create a mock request/response to call the capacity controller with time horizon
    const mockReq = { query: { month, days: timeHorizonDays, workableOnly, unworkableOnly } };
    let capacityData = null;
    let errorOccurred = null;

    const mockRes = {
      json: (response) => {
        // The controller returns {success: true, data: {...}}
        if (response.success && response.data) {
          capacityData = response.data;
        } else {
          capacityData = response;
        }
        console.log('✅ Got capacity data');
      },
      status: (code) => ({
        json: (data) => {
          errorOccurred = data.error || 'Error from capacity controller';
          console.log('❌ Error from capacity controller:', errorOccurred);
        }
      })
    };

    // Call the main capacity controller to get the data
    await CapacityController.getClaudeVipMetricsFixed(mockReq, mockRes);

    if (errorOccurred) {
      return res.status(500).json({ error: errorOccurred });
    }

    if (!capacityData) {
      return res.status(500).json({ error: 'Failed to get capacity data' });
    }

    // Use the appropriate breakdown based on allocation type
    const breakdownKey = useProportional ? 'consultantBreakdown' : 'consultantBreakdownOriginal';
    const domainBreakdownKey = useProportional ? 'domainBreakdown' : 'domainBreakdownOriginal';

    if (!capacityData[breakdownKey]) {
      console.log('❌ capacityData keys:', Object.keys(capacityData));
      return res.status(500).json({ error: `${breakdownKey} not found in capacity data` });
    }

    // Find this consultant in the capacity data
    const consultantData = capacityData[breakdownKey].find(c => c.consultant === consultant);

    if (!consultantData) {
      return res.status(404).json({ error: 'Consultant not found in capacity data' });
    }

    // Find domain data for this consultant
    const consultantDomains = consultantData.domainSplit && consultantData.domainSplit.length > 0
      ? consultantData.domainSplit.map(d => d.domain)
      : [consultantData.primaryDomain];

    const domainData = capacityData[domainBreakdownKey].filter(d => consultantDomains.includes(d.domain));

    // Get domain allocation data with usage stats for VIP calculations
    const domainAllocations = capacityData.vipTrackingData?.domainAllocations || [];
    const domainAllocationMap = {};
    domainAllocations.forEach(d => {
      domainAllocationMap[d.domain] = d;
    });

    // Get historical VIP/TAM/MAS hours for this consultant (from Jan 2025, excluding current month)
    // Domain classification matches main controller's parseDomain() function for consistency
    // FIXED START DATE: January 1, 2025 - expanding window to match main page
    const [vipRows] = await db.query(`
      SELECT
        DATE_FORMAT(mte.date_performed, '%Y-%m') as month,
        CASE
          WHEN LOWER(mte.task_name) LIKE '%benefit%' THEN 'Benefits'
          WHEN LOWER(mte.task_name) LIKE '%payroll%' OR LOWER(mte.task_name) LIKE '%pr-%' THEN 'Payroll'
          WHEN LOWER(mte.task_name) LIKE '%wfm%' OR LOWER(mte.task_name) LIKE '%workforce%' THEN 'WFM'
          WHEN LOWER(mte.task_name) LIKE '%integration%' OR LOWER(mte.task_name) LIKE '%api%' OR LOWER(mte.task_name) LIKE '%carrier%' THEN 'Integrations'
          WHEN LOWER(mte.task_name) LIKE '%report%' THEN 'Reporting'
          WHEN LOWER(mte.task_name) LIKE '%data%' THEN 'Data'
          WHEN LOWER(mte.task_name) LIKE '%gl %' OR LOWER(mte.task_name) LIKE '%general ledger%' THEN 'General Ledger'
          WHEN LOWER(mte.task_name) LIKE '%aca%' OR LOWER(mte.task_name) LIKE '%afford%' THEN 'ACA'
          WHEN LOWER(mte.task_name) LIKE '%talent%' OR LOWER(mte.task_name) LIKE '%recruit%' OR LOWER(mte.task_name) LIKE '%hiring%' THEN 'Talent'
          WHEN LOWER(mte.task_name) LIKE '%core hr%' OR LOWER(mte.task_name) LIKE '%core-hr%' OR LOWER(mte.task_name) LIKE '%hr %' THEN 'Core HR'
          WHEN LOWER(mte.task_name) LIKE '%project%' OR LOWER(mte.task_name) LIKE '%pm %' OR LOWER(mte.task_name) LIKE '%management%' THEN 'Project Management'
          WHEN LOWER(mte.task_name) LIKE '%admin%' THEN 'Administrative'
          ELSE 'Other'
        END as domain,
        SUM(mte.hours) as hours
      FROM Mavenlink_Time_Entries mte
      WHERE mte.user_name = ?
        AND mte.date_performed >= '2025-01-01'
        AND DATE_FORMAT(mte.date_performed, '%Y-%m') < ?
        AND mte.business_group IN ('VIP', 'MAS')
      GROUP BY month, domain
      ORDER BY month DESC
    `, [consultant, month]);

    // Get historical task hours for this consultant (last 12 COMPLETED months - excludes current month)
    // This shows ACTUAL completed task hours from past months for pattern analysis
    const [taskRows] = await db.query(`
      SELECT
        DATE_FORMAT(mt.Due_Date, '%Y-%m') as month,
        COUNT(DISTINCT mt.Task_id) as task_count,
        SUM(mt.\`Task Est. Hours\`) as total_hours
      FROM Mavenlink_Tasks mt
      WHERE mt.Due_Date >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
        AND DATE_FORMAT(mt.Due_Date, '%Y-%m') < ?
        AND mt.Owner = ?
      GROUP BY month
      ORDER BY month DESC
    `, [month, consultant]);

    // Get ALL open tickets for this consultant (not just current month)
    // These are the tickets shown in the main dashboard openTicketCount
    // DATA QUALITY: Only include tickets with Type field filled in
    const ticketQueryName = consultant;

    console.log(`🎫 Getting all open tickets for ${consultant}${ticketQueryName !== consultant ? ` (searching as "${ticketQueryName}")` : ''}...`);

    // Define ticket status exclusions/inclusions for workable filter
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

    // EXACT SAME QUERY STRUCTURE AS MAIN PAGE (capacity.controller.simple.js lines 1244-1257)
    // Main page: INNER JOIN Consultant_Activity, no Type filter
    // We add detail fields but keep same WHERE conditions
    const [openTickets] = await db.query(`
      SELECT
        at.Ticket_id,
        at.Subject as title,
        at.Type as domain,
        at.Company,
        at.Status,
        at.\`ETC Date\` as etc_date,
        CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        COALESCE(at.Actual_hours, 0) as actual_hours,
        COALESCE(at.Hours_remaining, 0) as hours_remaining,
        at.Priority,
        at.created_at
      FROM All_tickets at
      INNER JOIN Consultant_Activity ca ON
        at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
      WHERE at.Agent = ?
        AND ${statusCondition}
        AND at.deleted_at IS NULL
        AND at.Agent IS NOT NULL
        AND at.Agent != ''
      ORDER BY
        FIELD(at.Priority, 'Urgent', 'High', 'Normal', 'Low'),
        at.\`ETC Date\` ASC
    `, [ticketQueryName, ...(isUnworkableOnly ? includedTicketStatuses : excludedTicketStatuses)]);

    console.log(`📋 Found ${openTickets.length} open tickets for ${consultant}`);

    // Get detailed task information for current month to show calculations
    // REQUIREMENT: Task must have ALL of: Owner, Start_Date, Due_Date, Est. Hours
    // Note: Domain is optional - if NULL, task will use consultant's primary domain (per Project_Plan)

    // Name alias mapping (Consultant_Activity name → Mavenlink_Tasks name)
    // Consultant_Activity has: "Christopher King", "Sam Taylor"
    // Names are now standardized across all systems
    const kantataName = consultant;

    // Calculate time horizon dates (same as main controller)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const horizonEndDate = new Date(today);
    horizonEndDate.setDate(horizonEndDate.getDate() + timeHorizonDays);
    const todayStr = today.toISOString().split('T')[0];
    const horizonEndStr = horizonEndDate.toISOString().split('T')[0];

    console.log(`📋 Querying tasks for ${consultant}${kantataName !== consultant ? ` (searching as "${kantataName}")` : ''}`);
    console.log(`📅 Time horizon: ${todayStr} to ${horizonEndStr} (${timeHorizonDays} days)`);

    // Use same query logic as main page - only include tasks that overlap with time horizon
    // Task must have Due_Date > today (has remaining work) AND Start_Date <= horizon end (starts within planning window)

    // Define task status exclusions/inclusions for workable filter
    const unworkableTaskStatuses = ['needs info', 'unresponsive customer', 'on hold'];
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

    const [currentTaskDetails] = await db.query(`
      SELECT
        mt.Task_id,
        mt.Task_title as task_name,
        mt.\`Project Name\` as project_name,
        mt.Company AS Company,
        mt.Owner,
        mt.Domain,
        CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
        GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
        mt.Start_Date as start_date,
        mt.Due_Date as due_date,
        mt.Status as status
      FROM Mavenlink_Tasks mt
      INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
      WHERE (mt.Owner = ? OR mt.Owner LIKE ?)
        AND mt.Owner IS NOT NULL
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
      ORDER BY mt.Due_Date ASC
    `, [kantataName, `%${kantataName}%`, ...(isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses), todayStr, horizonEndStr]);

    console.log(`📋 Found ${currentTaskDetails.length} regular tasks for ${consultant} in time horizon`);

    // PIPELINE PROJECTS: Query projection tasks for this consultant (status = 'Pipeline' in Project_hours)
    console.log('🔮 Getting Pipeline/Projection tasks for consultant...');
    const [pipelineTaskDetails] = await db.query(`
      SELECT
        mt.Task_id,
        mt.Task_title as task_name,
        mt.\`Project Name\` as project_name,
        mt.Company AS Company,
        mt.Owner,
        mt.Domain,
        CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
        GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
        mt.Start_Date as start_date,
        mt.Due_Date as due_date,
        mt.Status as status,
        'pipeline' as task_type
      FROM Mavenlink_Tasks mt
      INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
      WHERE ph.status = 'Pipeline'
        AND (mt.Owner = ? OR mt.Owner LIKE ?)
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.Domain IS NOT NULL
        AND mt.Domain != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND ${taskStatusConditions}
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
      ORDER BY mt.Due_Date ASC
    `, [kantataName, `%${kantataName}%`, ...(isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses), todayStr, horizonEndStr]);

    console.log(`🔮 Found ${pipelineTaskDetails.length} Pipeline tasks for ${consultant}`);

    // Merge regular and pipeline tasks
    const allTaskDetails = [...currentTaskDetails, ...pipelineTaskDetails.map(t => ({ ...t, task_type: 'pipeline' }))];
    console.log(`📋 Total tasks for ${consultant}: ${allTaskDetails.length} (${currentTaskDetails.length} regular + ${pipelineTaskDetails.length} pipeline)`);

    // Process VIP data by month and domain
    const vipByMonth = {};
    const vipByDomain = {};
    let totalVipHours = 0;

    vipRows.forEach(row => {
      // Frontend expects byMonth[month] to BE the domain object, not {total, byDomain}
      if (!vipByMonth[row.month]) {
        vipByMonth[row.month] = {};
      }
      vipByMonth[row.month][row.domain] = row.hours;

      vipByDomain[row.domain] = (vipByDomain[row.domain] || 0) + row.hours;
      totalVipHours += row.hours;
    });

    // Process task data by month
    const tasksByMonth = {};
    let totalTaskHours = 0;

    taskRows.forEach(row => {
      tasksByMonth[row.month] = {
        taskCount: row.task_count,  // Frontend expects 'taskCount' not 'count'
        hours: row.total_hours || 0
      };
      totalTaskHours += row.total_hours || 0;
    });

    const vipMonthCount = Object.keys(vipByMonth).length || 1;
    const taskMonthCount = Object.keys(tasksByMonth).length || 1;

    // Calculate consultant-specific VIP stats per domain from historical data
    // This replaces the domain-level stats with actual consultant historical patterns
    const consultantVipStatsByDomain = {};

    Object.keys(vipByDomain).forEach(domain => {
      const domainMonthlyHours = [];

      // Collect monthly hours for this domain
      Object.keys(vipByMonth).forEach(monthKey => {
        if (vipByMonth[monthKey][domain]) {
          domainMonthlyHours.push(vipByMonth[monthKey][domain]);
        }
      });

      // Calculate stats from consultant's actual historical data
      const lastMonth = domainMonthlyHours.length > 0 ? domainMonthlyHours[0] : 0;
      const avg3Month = domainMonthlyHours.length > 0
        ? domainMonthlyHours.reduce((sum, h) => sum + h, 0) / domainMonthlyHours.length
        : 0;
      const max3Month = domainMonthlyHours.length > 0
        ? Math.max(...domainMonthlyHours)
        : 0;

      consultantVipStatsByDomain[domain] = {
        lastMonthHours: Math.round(lastMonth * 100) / 100,
        avg3MonthHours: Math.round(avg3Month * 100) / 100,
        max3MonthHours: Math.round(max3Month * 100) / 100
      };
    });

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

    // Calculate working days for task allocation (helper function)
    function getWorkingDays(startDate, endDate) {
      let count = 0;
      const current = parseLocalDate(startDate);
      const end = parseLocalDate(endDate);
      if (!current || !end) return 0;
      while (current <= end) {
        const dayOfWeek = current.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Not weekend
          count++;
        }
        current.setDate(current.getDate() + 1);
      }
      return count;
    }

    // STEP 1: Handle multi-owner tasks - split hours among owners like main controller does
    const expandedTasks = [];
    allTaskDetails.forEach(task => {
      // Split owner field by comma to handle multiple owners
      const owners = task.Owner.split(',').map(name => name.trim());
      const ownerCount = owners.length;

      // Create a separate task entry for each owner with split hours
      owners.forEach(ownerName => {
        const normalizedName = ownerName;

        // DATA QUALITY: Skip tasks with empty owner name
        if (!normalizedName || normalizedName.trim() === '') {
          return; // Skip this task - no valid owner
        }

        // STRICT DATA QUALITY: Exclude tasks without explicit Domain field
        if (!task.Domain || task.Domain.trim() === '') {
          return; // Skip this task - no valid domain
        }

        // Only include this task entry if the normalized name matches our consultant
        if (normalizedName === consultant) {
          expandedTasks.push({
            ...task,
            estimated_hours: parseFloat(task.estimated_hours) / ownerCount,
            billable_hours: parseFloat(task.billable_hours) / ownerCount,
            remaining_hours: parseFloat(task.remaining_hours) / ownerCount,
            is_split: ownerCount > 1,
            owner_count: ownerCount
          });
        }
      });
    });

    console.log(`📋 Expanded ${allTaskDetails.length} raw tasks to ${expandedTasks.length} task assignments for ${consultant} (after multi-owner splitting)`);

    // STEP 2: Process task details with allocation calculations using TIME HORIZON logic (same as main controller)
    const taskDetailsProcessed = expandedTasks.map(task => {
        // task.start_date and task.due_date are already Date objects from MySQL
        const taskStartDate = parseLocalDate(task.start_date);
        const taskDueDate = parseLocalDate(task.due_date);

        // Format dates for comparison
        const formatDate = (date) => {
          if (!date) return null;
          const d = parseLocalDate(date);
          return d.toISOString().split('T')[0];
        };

        const dueDateStr = formatDate(taskDueDate);
        const startDateStr = formatDate(taskStartDate);

        // Use remaining_hours (estimated - billable) per Project_Plan requirements
        // Ensure hours remaining is never negative (if task is over budget, show 0)
        const remainingHours = Math.max(0, parseFloat(task.remaining_hours) || 0);

        // TIME HORIZON ALLOCATION (same as main controller)
        // CRITICAL FIX: For behind-schedule tasks, use remaining duration not total duration
        const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
        const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;
        const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

        // Determine relevant task duration
        let relevantTaskDuration;
        if (taskStartDate <= today) {
          // Task already in progress - use REMAINING duration (today to due date)
          relevantTaskDuration = getWorkingDays(today, taskDueDate);
        } else {
          // Task hasn't started yet - use total duration
          relevantTaskDuration = getWorkingDays(taskStartDate, taskDueDate);
        }

        // Calculate proportional hours based on time horizon
        const proportion = relevantTaskDuration > 0 ? workingDaysInHorizon / relevantTaskDuration : 0;
        const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

        let workingDaysInMonth = workingDaysInHorizon;  // For backward compatibility with frontend
        let totalWorkingDays = relevantTaskDuration;

        return {
          taskId: task.Task_id,
          taskName: task.task_name,
          projectName: task.project_name,
          Company: task.Company,
          domain: task.Domain, // STRICT: Only use explicit Domain field, no fallback
          estimatedHours: parseFloat(task.estimated_hours),
          billableHours: parseFloat(task.billable_hours),
          remainingHours: remainingHours,
          startDate: startDateStr || 'Unknown',
          dueDate: dueDateStr,
          workingDaysInMonth,
          totalWorkingDays,
          allocatedHours,
          status: task.status,
          owner_count: task.owner_count || 1, // Preserve owner count for fractional counting
          task_type: task.task_type || 'regular' // Preserve task type (regular vs pipeline)
        };
      });

    // Format open tickets for response
    const openTicketsFormatted = openTickets.map(ticket => {
      const formatDate = (date) => {
        if (!date) return null;
        const d = parseLocalDate(date);
        return d.toISOString().split('T')[0];
      };

      const hoursRemaining = Math.max(0, parseFloat(ticket.hours_remaining) || 0);

      // Calculate allocated hours if using proportional allocation
      let allocatedHours = hoursRemaining; // Default: all hours

      if (useProportional && ticket.etc_date && ticket.created_at) {
        const ticketCreatedDate = parseLocalDate(ticket.created_at);
        const ticketEtcDate = parseLocalDate(ticket.etc_date);

        // Check if ticket is overdue
        if (ticketEtcDate < today) {
          // Overdue: allocate all remaining hours to current horizon
          allocatedHours = hoursRemaining;
        } else {
          // Calculate proportional allocation (MATCH main page logic exactly)
          const horizonStartForTicket = ticketCreatedDate > today ? ticketCreatedDate : today;
          const horizonEndForTicket = ticketEtcDate < horizonEndDate ? ticketEtcDate : horizonEndDate;

          const workingDaysInHorizon = ticketAllocation.getWorkingDays(horizonStartForTicket, horizonEndForTicket);

          // IMPORTANT: Skip tickets with no overlap with horizon (matches main page line 143-146)
          if (workingDaysInHorizon <= 0) {
            allocatedHours = 0;
          } else {
            // Calculate relevant ticket duration (matches main page line 148-155)
            const relevantTicketDuration = ticketCreatedDate <= today
              ? ticketAllocation.getWorkingDays(today, ticketEtcDate)
              : ticketAllocation.getWorkingDays(ticketCreatedDate, ticketEtcDate);

            if (relevantTicketDuration === 0) {
              allocatedHours = 0;
            } else {
              const proportion = workingDaysInHorizon / relevantTicketDuration;
              allocatedHours = Math.max(0, Math.round(hoursRemaining * proportion * 100) / 100);
              // Ensure allocated never exceeds remaining (can happen due to rounding)
              allocatedHours = Math.min(allocatedHours, hoursRemaining);
            }
          }
        }
      }

      return {
        ticketId: ticket.Ticket_id,
        title: ticket.title,
        Company: ticket.Company,
        domain: ticket.domain,
        status: ticket.Status, // Capital S - matches SQL column name
        priority: ticket.Priority,
        etcDate: formatDate(ticket.etc_date),
        createdAt: formatDate(ticket.created_at),
        estimatedHours: parseFloat(ticket.estimated_hours),
        actualHours: parseFloat(ticket.actual_hours),
        hoursRemaining: hoursRemaining,
        allocatedHours: allocatedHours // NEW: proportionally allocated hours in time horizon
      };
    });

    // Calculate total hours remaining on open tickets
    const totalTicketHoursRemaining = openTicketsFormatted.reduce((sum, t) => sum + t.hoursRemaining, 0);

    // Build the response using the EXACT numbers from the main capacity controller
    const response = {
      consultant: consultantData.consultant,
      targetMonth: month,
      allocationType: useProportional ? 'proportional' : 'original',
      workingDays: workingDaysInMonth,
      standardCapacityPerDay: 8,
      billableCapacity: billableCapacityPerConsultant,
      primaryDomain: consultantData.primaryDomain,
      domainSplit: consultantData.domainSplit || [],

      // NEW: All open tickets for this consultant
      openTickets: {
        count: openTicketsFormatted.length,
        totalHoursRemaining: Math.round(totalTicketHoursRemaining * 100) / 100,
        tickets: openTicketsFormatted
      },

      // Current month allocation - using exact values from main controller
      currentMonth: {
        ticketHours: consultantData.ticketHours,
        taskHours: consultantData.taskHours,
        totalHours: consultantData.totalHours,
        ticketAllocation: domainData.map(d => {
          const domainAlloc = domainAllocationMap[d.domain];
          const consultantDomainSplit = consultantData.domainSplit?.find(ds => ds.domain === d.domain);

          return {
            domain: d.domain,
            maxTicketHours: d.ticketHours, // Tickets (Max): worst-case if all VIP clients use full allocation
            domainExpectedTickets: d.expectedTicketHours, // Expected based on weighted formula
            // Consultant's historical hours in this domain (from our query)
            consultantHistoricalHours: vipByDomain[d.domain] || 0,
            // Total domain historical hours (all consultants)
            domainTotalHistorical: totalVipHours, // This should be domain-level, not consultant
            // Consultant's percentage of domain work
            percentage: vipByDomain[d.domain] && totalVipHours ? Math.round((vipByDomain[d.domain] / totalVipHours) * 100) : 0,
            // Consultant's allocated ticket hours for this domain
            allocatedHours: consultantDomainSplit?.estimatedHours || 0,
            // Add VIP calculation formula details from CONSULTANT'S historical data
            vipCalculation: {
              lastMonth: consultantVipStatsByDomain[d.domain]?.lastMonthHours || 0,
              avg3Month: consultantVipStatsByDomain[d.domain]?.avg3MonthHours || 0,
              max3Month: consultantVipStatsByDomain[d.domain]?.max3MonthHours || 0,
              formula: 'Expected = (LastMonth × 40%) + (Avg3Month × 30%) + (Max3Month × 30%)',
              calculation: consultantVipStatsByDomain[d.domain]
                ? `(${Math.round(consultantVipStatsByDomain[d.domain].lastMonthHours)}h × 40%) + (${Math.round(consultantVipStatsByDomain[d.domain].avg3MonthHours)}h × 30%) + (${Math.round(consultantVipStatsByDomain[d.domain].max3MonthHours)}h × 30%) = ${Math.round(consultantVipStatsByDomain[d.domain].lastMonthHours * 0.4)}h + ${Math.round(consultantVipStatsByDomain[d.domain].avg3MonthHours * 0.3)}h + ${Math.round(consultantVipStatsByDomain[d.domain].max3MonthHours * 0.3)}h = ${Math.round(consultantVipStatsByDomain[d.domain].lastMonthHours * 0.4 + consultantVipStatsByDomain[d.domain].avg3MonthHours * 0.3 + consultantVipStatsByDomain[d.domain].max3MonthHours * 0.3)}h`
                : 'N/A'
            }
          };
        }),
        taskDetails: taskDetailsProcessed.filter(t => t.task_type !== 'pipeline'),
        // Use fractional task count for consistency with main page (multi-owner tasks count as 1/owner_count)
        totalTaskCount: Math.round(taskDetailsProcessed.filter(t => t.task_type !== 'pipeline')
          .reduce((sum, t) => sum + (t.owner_count > 1 ? (1 / t.owner_count) : 1), 0)),
        pipelineTaskCount: Math.round(taskDetailsProcessed.filter(t => t.task_type === 'pipeline')
          .reduce((sum, t) => sum + (t.owner_count > 1 ? (1 / t.owner_count) : 1), 0))
      },

      // Pipeline/Projection hours breakdown (separate from regular tasks)
      pipelineHours: {
        total: Math.round(taskDetailsProcessed.filter(t => t.task_type === 'pipeline').reduce((sum, t) => sum + parseFloat(t.allocated_hours || 0), 0) * 100) / 100,
        // Use fractional task count for consistency with main page
        taskCount: Math.round(taskDetailsProcessed.filter(t => t.task_type === 'pipeline')
          .reduce((sum, t) => sum + (t.owner_count > 1 ? (1 / t.owner_count) : 1), 0)),
        byProject: (() => {
          const projectMap = {};
          taskDetailsProcessed.filter(t => t.task_type === 'pipeline').forEach(t => {
            if (!projectMap[t.project_name]) {
              projectMap[t.project_name] = { hours: 0, tasks: [] };
            }
            projectMap[t.project_name].hours += parseFloat(t.allocated_hours || 0);
            projectMap[t.project_name].tasks.push(t);
          });
          return Object.entries(projectMap).map(([project, data]) => ({
            project,
            hours: Math.round(data.hours * 100) / 100,
            taskCount: data.tasks.length,
            tasks: data.tasks
          }));
        })(),
        allTasks: taskDetailsProcessed.filter(t => t.task_type === 'pipeline')
      },

      // Historical VIP hours
      historicalVip: {
        byMonth: vipByMonth,
        byDomain: vipByDomain,
        total: Math.round(totalVipHours * 100) / 100,
        average: Math.round((totalVipHours / vipMonthCount) * 100) / 100
      },

      // Historical task hours
      historicalTasks: {
        byMonth: tasksByMonth,
        total: Math.round(totalTaskHours * 100) / 100,
        average: Math.round((totalTaskHours / taskMonthCount) * 100) / 100
      },

      // Capacity analysis - using exact values from main controller
      capacity: {
        standardCapacity: consultantData.availableCapacity + consultantData.ptoHours + consultantData.holidayHours, // Back-calculate from available
        ptoHours: consultantData.ptoHours,
        holidayHours: consultantData.holidayHours,
        availableCapacity: consultantData.availableCapacity,
        allocatedWork: consultantData.totalHours,
        utilization: consultantData.utilization,
        isOverAllocated: consultantData.isOverAllocated,
        buffer: consultantData.availableCapacity - consultantData.totalHours
      },

      // NEW: Projected ticket hours calculation data (for validation display)
      // Uses ticket-count-based allocation per domain
      projectedHoursData: {
        estimatedTicketHours: consultantData.estimatedTicketHours || 0,
        estimatedShare: consultantData.estimatedShare || 0,
        // Use projectedTicketHours if defined (even if 0), only fallback to ticketHours if truly missing
        projectedTicketHours: consultantData.projectedTicketHours !== undefined ? consultantData.projectedTicketHours : (consultantData.ticketHours || 0),
        ticketCount: consultantData.ticketCount || 0,
        ticketShare: consultantData.ticketShare || 0,
        domainTicketBreakdown: consultantData.domainTicketBreakdown || null
      },

      // NEW: Global projected hours pool data from main API
      projectedHoursPool: capacityData.projectedHoursPool || {},

      // NEW: Utilization data from main API
      utilizationData: capacityData.utilizationData || {},

      // NEW: Upcoming PTO and Holidays for display
      upcomingPTO: (capacityData.upcomingPTO || []).filter(p => p.consultant === consultant),
      upcomingHolidays: capacityData.upcomingHolidays || [],
      allUpcomingPTO: capacityData.upcomingPTO || [] // Include all for reference
    };

    res.json(response);

  } catch (error) {
    console.error('❌ Error in getConsultantValidation:', error);
    console.error('Error stack:', error.stack);
    res.status(500).json({ error: error.message || error.toString() || 'Unknown error' });
  }
}

/**
 * GET /api/validation/domain
 * Get detailed validation data for a specific domain by calling main capacity API
 */
async function getDomainValidation(req, res) {
  try {
    const { domain, month, days, workableOnly, unworkableOnly } = req.query;

    if (!domain || !month) {
      return res.status(400).json({ error: 'Missing domain or month parameter' });
    }

    const timeHorizonDays = parseInt(days) || 30;
    const isWorkableOnly = workableOnly === 'true';
    const isUnworkableOnly = unworkableOnly === 'true';

    // Calculate working days for this month
    const [targetYear, targetMonthNum] = month.split('-').map(Number);
    const workingDaysInMonth = getWorkingDaysInMonth(targetYear, targetMonthNum);
    const standardCapacityPerConsultant = workingDaysInMonth * 8;
    const billableCapacityPerConsultant = Math.round(standardCapacityPerConsultant * 1.00);

    const filterLabel = isWorkableOnly ? 'Workable Only' : isUnworkableOnly ? 'Unworkable Only' : 'All Work';
    console.log(`\n🔍 Getting validation data for ${domain} domain - ${month} (time horizon: ${timeHorizonDays} days, ${filterLabel})`);

    // Create a mock request/response to call the capacity controller with time horizon
    const mockReq = { query: { month, days: timeHorizonDays, workableOnly, unworkableOnly } };
    let capacityData = null;
    let errorOccurred = null;

    const mockRes = {
      json: (response) => {
        // The controller returns {success: true, data: {...}}
        if (response.success && response.data) {
          capacityData = response.data;
        } else {
          capacityData = response;
        }
        console.log('✅ Got capacity data for domain validation');
      },
      status: (code) => ({
        json: (data) => {
          errorOccurred = data.error || 'Error from capacity controller';
          console.log('❌ Error from capacity controller:', errorOccurred);
        }
      })
    };

    // Call the main capacity controller to get the data
    await CapacityController.getClaudeVipMetricsFixed(mockReq, mockRes);

    if (errorOccurred) {
      return res.status(500).json({ error: errorOccurred });
    }

    if (!capacityData) {
      return res.status(500).json({ error: 'Failed to get capacity data' });
    }

    // Find this domain in the capacity data
    const domainDataItem = capacityData.domainBreakdown.find(d => d.domain === domain);

    if (!domainDataItem) {
      return res.status(404).json({ error: 'Domain not found in capacity data' });
    }

    // Find consultants in this domain
    const consultantsInDomain = capacityData.consultantBreakdown.filter(c =>
      c.primaryDomain === domain ||
      (c.domainSplit && c.domainSplit.some(ds => ds.domain === domain))
    );

    // Get historical VIP/TAM/MAS hours for this domain (from Jan 2025, excluding current month)
    // FIXED START DATE: January 1, 2025 - expanding window to match main page
    // Domain classification uses CASE statement matching main controller's parseDomain() function
    const [vipRows] = await db.query(`
      SELECT
        DATE_FORMAT(mte.date_performed, '%Y-%m') as month,
        mte.user_name as consultant,
        SUM(mte.hours) as hours
      FROM Mavenlink_Time_Entries mte
      WHERE mte.date_performed >= '2025-01-01'
        AND DATE_FORMAT(mte.date_performed, '%Y-%m') < ?
        AND mte.business_group IN ('VIP', 'MAS')
        AND (
          CASE
            WHEN LOWER(mte.task_name) LIKE '%benefit%' THEN 'Benefits'
            WHEN LOWER(mte.task_name) LIKE '%payroll%' OR LOWER(mte.task_name) LIKE '%pr-%' THEN 'Payroll'
            WHEN LOWER(mte.task_name) LIKE '%wfm%' OR LOWER(mte.task_name) LIKE '%workforce%' THEN 'WFM'
            WHEN LOWER(mte.task_name) LIKE '%integration%' OR LOWER(mte.task_name) LIKE '%api%' OR LOWER(mte.task_name) LIKE '%carrier%' THEN 'Integrations'
            WHEN LOWER(mte.task_name) LIKE '%report%' THEN 'Reporting'
            WHEN LOWER(mte.task_name) LIKE '%data%' THEN 'Data'
            WHEN LOWER(mte.task_name) LIKE '%gl %' OR LOWER(mte.task_name) LIKE '%general ledger%' THEN 'General Ledger'
            WHEN LOWER(mte.task_name) LIKE '%aca%' OR LOWER(mte.task_name) LIKE '%afford%' THEN 'ACA'
            WHEN LOWER(mte.task_name) LIKE '%talent%' OR LOWER(mte.task_name) LIKE '%recruit%' OR LOWER(mte.task_name) LIKE '%hiring%' THEN 'Talent'
            WHEN LOWER(mte.task_name) LIKE '%core hr%' OR LOWER(mte.task_name) LIKE '%core-hr%' OR LOWER(mte.task_name) LIKE '%hr %' THEN 'Core HR'
            WHEN LOWER(mte.task_name) LIKE '%project%' OR LOWER(mte.task_name) LIKE '%pm %' OR LOWER(mte.task_name) LIKE '%management%' THEN 'Project Management'
            WHEN LOWER(mte.task_name) LIKE '%admin%' THEN 'Administrative'
            ELSE 'Other'
          END = ?
        )
      GROUP BY month, consultant
      ORDER BY month DESC, consultant
    `, [month, domain]);

    // Process VIP data
    const vipByMonth = {};
    const vipByConsultant = {};
    let totalVipHours = 0;

    vipRows.forEach(row => {
      if (!vipByMonth[row.month]) {
        vipByMonth[row.month] = { total: 0, byConsultant: {} };
      }
      vipByMonth[row.month].total += row.hours;
      vipByMonth[row.month].byConsultant[row.consultant] = row.hours;

      vipByConsultant[row.consultant] = (vipByConsultant[row.consultant] || 0) + row.hours;
      totalVipHours += row.hours;
    });

    const vipMonthCount = Object.keys(vipByMonth).length || 1;

    // Calculate time horizon dates (same as consultant validation)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const horizonEndDate = new Date(today);
    horizonEndDate.setDate(horizonEndDate.getDate() + timeHorizonDays);
    const todayStr = today.toISOString().split('T')[0];
    const horizonEndStr = horizonEndDate.toISOString().split('T')[0];

    console.log(`📅 Time horizon: ${todayStr} to ${horizonEndStr} (${timeHorizonDays} days)`);

    // Get consultant names for reference
    const consultantNames = consultantsInDomain.map(c => c.consultant);

    // Get ALL open tickets for this domain (any consultant, as long as ticket is in this domain)
    // DATA QUALITY: Only include tickets with Type field filled in (already filtered by WHERE at.Type = ?)
    console.log('🎫 Getting all open tickets for domain (by ticket Type)...');

    // Define ticket status exclusions/inclusions for workable filter (same as consultant validation)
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

    // EXACT SAME QUERY AS MAIN PAGE (capacity.controller.simple.js lines 378-391)
    // Just with detailed fields instead of COUNT(*), and filtered to specific domain after
    // Main page groups by at.Type then normalizes - we query all then filter by normalized domain
    const [allOpenTickets] = await db.query(`
      SELECT
        at.Ticket_id,
        at.Subject as title,
        at.Agent as consultant,
        at.Type as ticket_domain,
        at.Company,
        at.Status,
        at.\`ETC Date\` as etc_date,
        CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        COALESCE(at.Actual_hours, 0) as actual_hours,
        COALESCE(at.Hours_remaining, 0) as hours_remaining,
        at.Priority,
        at.created_at
      FROM All_tickets at
      INNER JOIN Consultant_Activity ca ON
        at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
      WHERE ${statusCondition}
        AND at.deleted_at IS NULL
        AND at.Type IS NOT NULL
        AND at.Type != ''
        AND at.Agent IS NOT NULL
        AND at.Agent != ''
      ORDER BY
        at.Agent,
        FIELD(at.Priority, 'Urgent', 'High', 'Normal', 'Low'),
        at.\`ETC Date\` ASC
    `, [...(isUnworkableOnly ? includedTicketStatuses : excludedTicketStatuses)]);

    // Filter to domain using same normalizeDomain logic as main page
    const openTickets = allOpenTickets.filter(ticket => {
      const normalizedType = normalizeDomain(ticket.ticket_domain);
      return normalizedType === domain;
    });

    console.log(`📋 Found ${openTickets.length} open tickets for ${domain} domain`);

    // Get task details for this domain within the time horizon
    // CHANGED: Query ALL tasks where Domain = domain (not filtered by consultant)
    let domainTasks = [];

    // Query ALL tasks within TIME HORIZON (same query as main dashboard)
    // Task must have Due_Date > today AND Start_Date <= horizon_end
    // We'll filter by domain after, using same logic as main dashboard

    // Define task status exclusions/inclusions for workable filter (same as consultant validation)
    const unworkableTaskStatuses = ['needs info', 'unresponsive customer', 'on hold'];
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

    const [taskRows] = await db.query(`
      SELECT
        mt.Task_id,
        mt.Task_title as task_name,
        mt.Owner as consultant,
        mt.\`Project Name\` as project_name,
        mt.Company AS Company,
        mt.Domain,
        CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
        GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
        mt.Start_Date as start_date,
        mt.Due_Date as due_date,
        mt.Status as status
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
        AND ${taskStatusConditions}
        AND ph.is_active = 1
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
        AND (mt.Business_Group IS NULL OR mt.Business_Group NOT IN ('VIP', 'MAS'))
      ORDER BY mt.Owner, mt.Due_Date
    `, [...(isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses), todayStr, horizonEndStr]);

    // PIPELINE PROJECTS: Query projection tasks (status = 'Pipeline' in Project_hours)
    // These are forecast/projection projects that should be attributed to domains regardless of ownership
    console.log('🔮 Getting Pipeline/Projection tasks...');
    const [pipelineTaskRows] = await db.query(`
      SELECT
        mt.Task_id,
        mt.Task_title as task_name,
        mt.Owner as consultant,
        mt.\`Project Name\` as project_name,
        mt.Company AS Company,
        mt.Domain,
        CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
        GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours,
        mt.Start_Date as start_date,
        mt.Due_Date as due_date,
        mt.Status as status,
        'pipeline' as task_type
      FROM Mavenlink_Tasks mt
      INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
      WHERE ph.status = 'Pipeline'
        AND mt.Start_Date IS NOT NULL
        AND mt.Start_Date != ''
        AND mt.Due_Date IS NOT NULL
        AND mt.Due_Date != ''
        AND mt.Domain IS NOT NULL
        AND mt.Domain != ''
        AND mt.\`Task Est. Hours\` IS NOT NULL
        AND mt.\`Task Est. Hours\` != ''
        AND ${taskStatusConditions}
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
      ORDER BY mt.\`Project Name\`, mt.Due_Date
    `, [...(isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses), todayStr, horizonEndStr]);

    console.log(`🔮 Found ${pipelineTaskRows.length} Pipeline/Projection tasks`);

    // Get consultant primary domains (for domain fallback logic)
    const [consultantDomainsForTasks] = await db.query(`
      SELECT consultant_name, domain
      FROM Consultant_Activity
      WHERE is_active = 1
    `);

    const consultantPrimaryDomain = {};
    consultantDomainsForTasks.forEach(ca => {
      if (ca.domain) {
        consultantPrimaryDomain[ca.consultant_name] = ca.domain;
      }
    });

    // Normalize domain function (same as main dashboard)
    function normalizeDomain(rawDomain) {
      if (!rawDomain) return 'Unassigned';
      // Map Carrier Feeds to Integrations
      if (rawDomain === 'Carrier Feeds') return 'Integrations';
      // Merge GL with General Ledger
      if (rawDomain === 'GL') return 'General Ledger';
      // Rename "General" to avoid confusion with "General Ledger"
      if (rawDomain === 'General') return 'Core HR';
      return rawDomain;
    }

    // Handle multi-owner tasks - split hours among owners like main controller does
    const expandedTasks = [];
    taskRows.forEach(task => {
      const owners = task.consultant.split(',').map(name => name.trim());
      const ownerCount = owners.length;

      owners.forEach(ownerName => {
        // Normalize "Waiting for Assignment" variations to consistent format
        let normalizedName = ownerName;
        if (normalizedName.toLowerCase() === 'waiting for assignment') {
          normalizedName = 'Waiting For Assignment';
        }

        // DATA QUALITY: Skip tasks with empty owner name (per Project_Plan requirements)
        if (!normalizedName || normalizedName.trim() === '') {
          return; // Skip this task - no valid owner
        }

        // Determine domain - ONLY use explicit Domain field (data quality requirement)
        // NO fallback to consultant primary domain - incomplete data is excluded
        const taskDomain = task.Domain ? normalizeDomain(task.Domain) : null;

        // SKIP tasks without explicit Domain field (same as capacity controller)
        if (!taskDomain) return;

        expandedTasks.push({
          ...task,
          consultant: normalizedName,
          assignedDomain: taskDomain, // Only explicit task domain (no fallback)
          estimated_hours: parseFloat(task.estimated_hours) / ownerCount,
          billable_hours: parseFloat(task.billable_hours) / ownerCount,
          remaining_hours: parseFloat(task.remaining_hours) / ownerCount,
          is_split: ownerCount > 1,
          owner_count: ownerCount
        });
      });
    });

    console.log(`📋 Expanded ${taskRows.length} raw tasks to ${expandedTasks.length} task assignments (after multi-owner splitting)`);

    // Add Pipeline/Projection tasks - these are domain-attributed and may or may not have individual owners
    // Note: "Waiting for Assignment" is treated as unassigned
    pipelineTaskRows.forEach(task => {
      const taskDomain = task.Domain ? normalizeDomain(task.Domain) : null;
      if (!taskDomain) return; // Skip tasks without domain

      const ownerField = task.consultant ? task.consultant.trim() : '';
      const isUnassigned = !ownerField || ownerField.toLowerCase() === 'waiting for assignment';

      if (!isUnassigned) {
        // Has owner(s) - split like regular tasks, filtering out "Waiting for Assignment"
        const owners = ownerField.split(',').map(name => name.trim()).filter(n => n && n.toLowerCase() !== 'waiting for assignment');
        if (owners.length > 0) {
          const ownerCount = owners.length;
          owners.forEach(ownerName => {
            // Normalize "Waiting for Assignment" variations to consistent format
            let normalizedOwner = ownerName;
            if (normalizedOwner.toLowerCase() === 'waiting for assignment') {
              normalizedOwner = 'Waiting For Assignment';
            }
            expandedTasks.push({
              ...task,
              consultant: normalizedOwner,
              assignedDomain: taskDomain,
              estimated_hours: parseFloat(task.estimated_hours) / ownerCount,
              billable_hours: parseFloat(task.billable_hours) / ownerCount,
              remaining_hours: parseFloat(task.remaining_hours) / ownerCount,
              is_split: ownerCount > 1,
              owner_count: ownerCount,
              task_type: 'pipeline'
            });
          });
        } else {
          // All owners were "Waiting for Assignment" - treat as unassigned
          expandedTasks.push({
            ...task,
            consultant: 'Waiting For Assignment',
            assignedDomain: taskDomain,
            estimated_hours: parseFloat(task.estimated_hours),
            billable_hours: parseFloat(task.billable_hours),
            remaining_hours: parseFloat(task.remaining_hours),
            is_split: false,
            owner_count: 1,
            task_type: 'pipeline'
          });
        }
      } else {
        // No owner or "Waiting for Assignment" - attribute to domain only
        expandedTasks.push({
          ...task,
          consultant: 'Waiting For Assignment',
          assignedDomain: taskDomain,
          estimated_hours: parseFloat(task.estimated_hours),
          billable_hours: parseFloat(task.billable_hours),
          remaining_hours: parseFloat(task.remaining_hours),
          is_split: false,
          owner_count: 1,
          task_type: 'pipeline'
        });
      }
    });

    console.log(`📋 Total expanded tasks (regular + pipeline): ${expandedTasks.length}`);

    // Filter to only tasks that belong to this domain (using same logic as main dashboard)
    domainTasks = expandedTasks.filter(task => task.assignedDomain === domain);

    const regularTaskCount = domainTasks.filter(t => t.task_type !== 'pipeline').length;
    const pipelineTaskCount = domainTasks.filter(t => t.task_type === 'pipeline').length;
    console.log(`🔍 Filtered to ${domainTasks.length} tasks in ${domain} domain (${regularTaskCount} regular + ${pipelineTaskCount} pipeline)`);

    // Count unique tasks BEFORE any allocated_hours filtering (to match main page count)
    // Main page counts ALL tasks in date range, not just those with allocated hours
    const uniqueTasksBeforeFilter = new Set();
    const uniquePipelineTasksBeforeFilter = new Set();
    domainTasks.forEach(task => {
      if (task.Task_id) {
        if (task.task_type === 'pipeline') {
          uniquePipelineTasksBeforeFilter.add(task.Task_id);
        } else {
          uniqueTasksBeforeFilter.add(task.Task_id);
        }
      }
    });
    const totalUniqueTasksBeforeFilter = uniqueTasksBeforeFilter.size + uniquePipelineTasksBeforeFilter.size;
    console.log(`📊 Unique tasks BEFORE allocated_hours filter: ${uniqueTasksBeforeFilter.size} regular + ${uniquePipelineTasksBeforeFilter.size} pipeline = ${totalUniqueTasksBeforeFilter} total`);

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

    // Helper function for working days calculation (same as consultant validation)
    function getWorkingDays(startDate, endDate) {
      let count = 0;
      const current = parseLocalDate(startDate);
      const end = parseLocalDate(endDate);
      if (!current || !end) return 0;
      while (current <= end) {
        const dayOfWeek = current.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Not weekend
          count++;
        }
        current.setDate(current.getDate() + 1);
      }
      return count;
    }

    // Calculate allocated hours for each task based on TIME HORIZON (same as consultant validation)
    domainTasks = domainTasks.map(task => {
      const taskStartDate = parseLocalDate(task.start_date);
      const taskDueDate = parseLocalDate(task.due_date);

      // Calculate working days within the time horizon
      const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
      const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;
      const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);

      // CRITICAL FIX: For behind-schedule tasks, use remaining duration not total duration
      let relevantTaskDuration;
      if (taskStartDate <= today) {
        // Task already in progress - use REMAINING duration (today to due date)
        relevantTaskDuration = getWorkingDays(today, taskDueDate);
      } else {
        // Task hasn't started yet - use total duration
        relevantTaskDuration = getWorkingDays(taskStartDate, taskDueDate);
      }

      // Calculate proportional hours based on time horizon
      const remainingHours = Math.max(0, parseFloat(task.remaining_hours || 0));
      const proportion = relevantTaskDuration > 0 ? workingDaysInHorizon / relevantTaskDuration : 0;
      const allocatedHours = Math.max(0, Math.round(remainingHours * proportion * 100) / 100);

      return {
        ...task,
        total_working_days: relevantTaskDuration,
        working_days_in_horizon: workingDaysInHorizon,
        allocated_hours: allocatedHours,
        remainingHours: remainingHours
      };
    });

    // Filter to only show tasks that have hours allocated to this time horizon
    domainTasks = domainTasks.filter(task => task.allocated_hours > 0);

    console.log(`📊 ${domainTasks.length} tasks have hours allocated in time horizon`);

    // Calculate domain VIP stats from validation query for consistent display
    const monthKeys = Object.keys(vipByMonth).sort().reverse(); // Most recent first
    const monthlyTotals = monthKeys.map(m => vipByMonth[m].total);

    const domainLastMonth = monthlyTotals.length > 0 ? monthlyTotals[0] : 0;
    const domainAvg3Month = monthlyTotals.length > 0
      ? monthlyTotals.reduce((sum, h) => sum + h, 0) / monthlyTotals.length
      : 0;
    const domainMax3Month = monthlyTotals.length > 0
      ? Math.max(...monthlyTotals)
      : 0;

    // Format open tickets for response (same as consultant validation)
    const openTicketsFormatted = openTickets.map(ticket => {
      const formatDate = (date) => {
        if (!date) return null;
        const d = parseLocalDate(date);
        return d.toISOString().split('T')[0];
      };

      const hoursRemaining = Math.max(0, parseFloat(ticket.hours_remaining) || 0);

      // Calculate allocated hours using proportional allocation
      let allocatedHours = hoursRemaining; // Default: all hours

      if (ticket.etc_date && ticket.created_at) {
        const ticketCreatedDate = parseLocalDate(ticket.created_at);
        const ticketEtcDate = parseLocalDate(ticket.etc_date);

        // Check if ticket is overdue
        if (ticketEtcDate < today) {
          // Overdue: allocate all remaining hours to current horizon
          allocatedHours = hoursRemaining;
        } else {
          // Calculate proportional allocation (MATCH main page logic exactly)
          const horizonStartForTicket = ticketCreatedDate > today ? ticketCreatedDate : today;
          const horizonEndForTicket = ticketEtcDate < horizonEndDate ? ticketEtcDate : horizonEndDate;

          const workingDaysInHorizon = ticketAllocation.getWorkingDays(horizonStartForTicket, horizonEndForTicket);

          // IMPORTANT: Skip tickets with no overlap with horizon (matches main page line 143-146)
          if (workingDaysInHorizon <= 0) {
            allocatedHours = 0;
          } else {
            // Calculate relevant ticket duration (matches main page line 148-155)
            const relevantTicketDuration = ticketCreatedDate <= today
              ? ticketAllocation.getWorkingDays(today, ticketEtcDate)
              : ticketAllocation.getWorkingDays(ticketCreatedDate, ticketEtcDate);

            if (relevantTicketDuration === 0) {
              allocatedHours = 0;
            } else {
              const proportion = workingDaysInHorizon / relevantTicketDuration;
              allocatedHours = Math.max(0, Math.round(hoursRemaining * proportion * 100) / 100);
              // Ensure allocated never exceeds remaining (can happen due to rounding)
              allocatedHours = Math.min(allocatedHours, hoursRemaining);
            }
          }
        }
      }

      return {
        ticketId: ticket.Ticket_id,
        title: ticket.title,
        Company: ticket.Company,
        consultant: ticket.consultant,
        ticketDomain: ticket.ticket_domain,
        status: ticket.Status, // Capital S - matches SQL column name
        priority: ticket.Priority,
        etcDate: formatDate(ticket.etc_date),
        createdAt: formatDate(ticket.created_at),
        estimatedHours: parseFloat(ticket.estimated_hours),
        actualHours: parseFloat(ticket.actual_hours),
        hoursRemaining: hoursRemaining,
        allocatedHours: allocatedHours // NEW: proportionally allocated hours in time horizon
      };
    });

    // Calculate total hours remaining on open tickets
    const totalTicketHoursRemaining = openTicketsFormatted.reduce((sum, t) => sum + t.hoursRemaining, 0);
    const totalTicketHoursAllocated = openTicketsFormatted.reduce((sum, t) => sum + t.allocatedHours, 0);

    console.log(`📊 VALIDATION PAGE - Domain ${domain} Ticket Allocation:`);
    console.log(`   - Total tickets: ${openTicketsFormatted.length}`);
    console.log(`   - Total remaining hours: ${totalTicketHoursRemaining.toFixed(1)}h`);
    console.log(`   - Total allocated hours (validation calc): ${totalTicketHoursAllocated.toFixed(1)}h`);
    console.log(`   - Time horizon: ${timeHorizonDays} days (${todayStr} to ${horizonEndStr})`);

    // Calculate total allocated task hours in time horizon
    const totalTaskHoursAllocated = domainTasks.reduce((sum, t) => sum + parseFloat(t.allocated_hours || 0), 0);

    // NEW: Build consultant breakdown for this domain
    const consultantBreakdown = {};

    // Aggregate tickets by consultant
    openTicketsFormatted.forEach(ticket => {
      if (!consultantBreakdown[ticket.consultant]) {
        consultantBreakdown[ticket.consultant] = {
          consultant: ticket.consultant,
          ticketCount: 0,
          ticketHours: 0,
          taskCount: 0,
          taskHours: 0
        };
      }
      consultantBreakdown[ticket.consultant].ticketCount++;
      consultantBreakdown[ticket.consultant].ticketHours += ticket.allocatedHours;
    });

    // Aggregate tasks by consultant
    // Use fractional counts for multi-owner tasks to match main page logic
    // Track unique tasks to count each task only ONCE per domain (matching main page logic)
    // Main page counts by unique (Domain, Owner) combinations, not by expanded consultant assignments
    const uniqueTasksInDomain = new Set();
    const uniquePipelineTasksInDomain = new Set();

    domainTasks.forEach(task => {
      if (!consultantBreakdown[task.consultant]) {
        consultantBreakdown[task.consultant] = {
          consultant: task.consultant,
          ticketCount: 0,
          ticketHours: 0,
          taskCount: 0,
          taskHours: 0
        };
      }
      // For multi-owner tasks, count as fraction (1/owner_count) for consultant-level breakdown
      const taskCountIncrement = task.owner_count > 1 ? (1 / task.owner_count) : 1;
      consultantBreakdown[task.consultant].taskCount += taskCountIncrement;
      consultantBreakdown[task.consultant].taskHours += parseFloat(task.allocated_hours || 0);

      // Track unique task IDs for domain-level totals
      if (task.Task_id) {
        if (task.task_type === 'pipeline') {
          uniquePipelineTasksInDomain.add(task.Task_id);
        } else {
          uniqueTasksInDomain.add(task.Task_id);
        }
      }
    });

    // Log for debugging
    console.log(`📊 Unique task counts for ${domain}: ${uniqueTasksInDomain.size} regular + ${uniquePipelineTasksInDomain.size} pipeline = ${uniqueTasksInDomain.size + uniquePipelineTasksInDomain.size} total`);

    // NEW: Use capacity allocation from main controller instead of recalculating
    // The main controller has already calculated the correct proportional allocation
    const consultantDomainCapacityAllocation = capacityData.consultantDomainCapacityAllocation || {};

    console.log(`\n📊 Using capacity allocation from main controller for ${domain} domain`);
    console.log(`   Capacity allocation data available for ${Object.keys(consultantDomainCapacityAllocation).length} consultants`);
    console.log(`   Consultants in allocation data:`, Object.keys(consultantDomainCapacityAllocation));

    // Debug: Show what domains each consultant has allocations for
    Object.keys(consultantDomainCapacityAllocation).forEach(consultantName => {
      const domains = Object.keys(consultantDomainCapacityAllocation[consultantName]);
      console.log(`   - ${consultantName}: ${domains.join(', ')}`);
    });

    // Convert to array and add totals + capacity allocation from main controller
    const consultantBreakdownArray = Object.values(consultantBreakdown).map(c => {
      const workInThisDomain = c.ticketHours + c.taskHours;

      // Names are now standardized across all systems
      const normalizedConsultantName = c.consultant;

      // Get the consultant's full data from main controller (includes total available capacity)
      // NOTE: Use full consultantBreakdown, not just consultantsInDomain, since consultants
      // may have work in this domain even if it's not their primary/secondary domain
      const consultantFullData = capacityData.consultantBreakdown.find(cf => cf.consultant === normalizedConsultantName);
      const totalAvailableCapacity = consultantFullData?.availableCapacity || 0;

      // Get the capacity allocation for this consultant in this domain from main controller
      // Use normalized name to match the main controller's data structure
      const capacityAllocation = consultantDomainCapacityAllocation[normalizedConsultantName]?.[domain] || null;

      let availabilityAllocated = 0;
      let percentInDomain = 0;
      let totalWorkAllDomains = workInThisDomain;

      if (capacityAllocation) {
        availabilityAllocated = capacityAllocation.allocatedCapacity;
        percentInDomain = capacityAllocation.proportion;
        totalWorkAllDomains = capacityAllocation.workHours > 0 ? Math.round((workInThisDomain / capacityAllocation.proportion) * 100 * 100) / 100 : workInThisDomain;

        console.log(`   ${c.consultant} (normalized: ${normalizedConsultantName}): ${availabilityAllocated}h capacity (${percentInDomain}% of their work), ${workInThisDomain}h in ${domain}`);
      } else {
        // No capacity allocation found - this consultant may have work here but not enough to allocate capacity
        // This can happen if they have tickets/tasks in this domain but it represents a tiny fraction of their total work
        console.log(`   ⚠️ ${c.consultant} (normalized: ${normalizedConsultantName}): No capacity allocation found. ${workInThisDomain}h work in ${domain} but may be below allocation threshold`);

        // If consultant has work but no allocation, calculate what % this work represents
        if (consultantFullData && workInThisDomain > 0) {
          const consultantTotalWork = consultantFullData.totalHours || 0;
          if (consultantTotalWork > 0) {
            percentInDomain = Math.round((workInThisDomain / consultantTotalWork) * 1000) / 10;
            console.log(`      Actual work distribution: ${workInThisDomain}h / ${consultantTotalWork}h total = ${percentInDomain}%`);
          }
        }
      }

      return {
        consultant: c.consultant,
        ticketCount: c.ticketCount,
        ticketHours: Math.round(c.ticketHours * 100) / 100,
        taskCount: c.taskCount,
        taskHours: Math.round(c.taskHours * 100) / 100,
        totalHours: Math.round(workInThisDomain * 100) / 100,
        totalWorkAllDomains: Math.round(totalWorkAllDomains * 100) / 100,
        percentInDomain: Math.round(percentInDomain * 100) / 100,
        availabilityAllocated: Math.round(availabilityAllocated * 100) / 100,
        totalAvailableCapacity: Math.round(totalAvailableCapacity * 100) / 100 // NEW: Total capacity for this consultant
      };
    }).sort((a, b) => b.totalHours - a.totalHours); // Sort by total hours descending

    // Build the response using exact values from main controller
    const response = {
      domain: domainDataItem.domain,
      targetMonth: month,
      timeHorizonDays: timeHorizonDays,
      workingDays: workingDaysInMonth,
      standardCapacityPerDay: 8,
      billableCapacityPerConsultant: billableCapacityPerConsultant,
      consultantCount: domainDataItem.consultantCount,

      // NEW: All open tickets for this domain
      openTickets: {
        count: openTicketsFormatted.length,
        totalHoursRemaining: Math.round(totalTicketHoursRemaining * 100) / 100,
        tickets: openTicketsFormatted
      },

      // Expected ticket hours - using CONSISTENT validation query data
      expectedTickets: {
        max: domainDataItem.ticketHours, // Tickets (Max): worst-case if all VIP clients use full allocation
        total: domainDataItem.expectedTicketHours,
        formula: 'Expected = (LastMonth × 40%) + (Avg3Month × 30%) + (Max3Month × 30%)',
        lastMonth: Math.round(domainLastMonth * 100) / 100,
        avg3Month: Math.round(domainAvg3Month * 100) / 100,
        max3Month: Math.round(domainMax3Month * 100) / 100,
        monthsUsed: monthKeys,
        calculation: monthKeys.length >= 3
          ? `(${Math.round(domainLastMonth)}h × 40%) + (${Math.round(domainAvg3Month)}h × 30%) + (${Math.round(domainMax3Month)}h × 30%) = ${Math.round(domainLastMonth * 0.4)}h + ${Math.round(domainAvg3Month * 0.3)}h + ${Math.round(domainMax3Month * 0.3)}h = ${Math.round(domainLastMonth * 0.4 + domainAvg3Month * 0.3 + domainMax3Month * 0.3)}h`
          : 'Insufficient historical data (need 3 months)'
      },

      // Historical VIP performance
      historicalVip: {
        byMonth: vipByMonth,
        total: Math.round(totalVipHours * 100) / 100,
        average: Math.round((totalVipHours / vipMonthCount) * 100) / 100
      },

      // Consultant ticket allocations - from consultant breakdown
      consultantTicketAllocations: consultantsInDomain.map(c => ({
        consultant: c.consultant,
        historicalVipHours: Math.round((vipByConsultant[c.consultant] || 0) * 100) / 100,
        percentage: totalVipHours > 0 ? Math.round(((vipByConsultant[c.consultant] || 0) / totalVipHours) * 100) : 0,
        allocatedTickets: c.ticketHours
      })),

      // Task hours breakdown - separate regular tasks from pipeline/projection tasks
      taskHours: {
        total: domainDataItem.taskHours, // From main controller aggregation (regular tasks only)
        actualTotal: Math.round(domainTasks.filter(t => t.task_type !== 'pipeline').reduce((sum, t) => sum + parseFloat(t.allocated_hours || 0), 0) * 100) / 100, // Direct query sum (regular only)
        discrepancy: Math.abs(domainDataItem.taskHours - Math.round(domainTasks.filter(t => t.task_type !== 'pipeline').reduce((sum, t) => sum + parseFloat(t.allocated_hours || 0), 0) * 100) / 100),
        byConsultant: consultantsInDomain.map(c => {
          const consultantTasks = domainTasks.filter(t => t.consultant === c.consultant && t.task_type !== 'pipeline');
          // Use fractional task count for consistency with main page
          const fractionalTaskCount = consultantTasks.reduce((sum, t) => sum + (t.owner_count > 1 ? (1 / t.owner_count) : 1), 0);
          return {
            consultant: c.consultant,
            taskCount: Math.round(fractionalTaskCount),
            estimatedHours: c.taskHours,
            tasks: consultantTasks
          };
        }),
        allTasks: domainTasks.filter(t => t.task_type !== 'pipeline')
      },

      // Pipeline/Projection hours breakdown (separate from regular tasks)
      pipelineHours: {
        total: Math.round(domainTasks.filter(t => t.task_type === 'pipeline').reduce((sum, t) => sum + parseFloat(t.allocated_hours || 0), 0) * 100) / 100,
        // Use fractional task count for consistency with main page
        taskCount: Math.round(domainTasks.filter(t => t.task_type === 'pipeline')
          .reduce((sum, t) => sum + (t.owner_count > 1 ? (1 / t.owner_count) : 1), 0)),
        byProject: (() => {
          const projectMap = {};
          domainTasks.filter(t => t.task_type === 'pipeline').forEach(t => {
            if (!projectMap[t.project_name]) {
              projectMap[t.project_name] = { hours: 0, tasks: [], fractionalCount: 0 };
            }
            projectMap[t.project_name].hours += parseFloat(t.allocated_hours || 0);
            projectMap[t.project_name].tasks.push(t);
            projectMap[t.project_name].fractionalCount += t.owner_count > 1 ? (1 / t.owner_count) : 1;
          });
          return Object.entries(projectMap).map(([project, data]) => ({
            project,
            hours: Math.round(data.hours * 100) / 100,
            taskCount: Math.round(data.fractionalCount),
            tasks: data.tasks
          }));
        })(),
        allTasks: domainTasks.filter(t => t.task_type === 'pipeline')
      }
    };

    // Log discrepancy if found
    const actualTotal = response.taskHours.actualTotal;
    const reportedTotal = response.taskHours.total;
    if (Math.abs(actualTotal - reportedTotal) > 0.5) {
      console.warn(`⚠️ TASK HOUR DISCREPANCY for ${domain}:`);
      console.warn(`   Main Controller Reports: ${reportedTotal}h`);
      console.warn(`   Direct Task Query Sums to: ${actualTotal}h`);
      console.warn(`   Difference: ${Math.round((actualTotal - reportedTotal) * 100) / 100}h`);
      console.warn(`   Tasks in validation query: ${domainTasks.length}`);
      console.warn(`   Consultants in domain: ${consultantsInDomain.length}`);
      console.warn(`   Consultant names: ${consultantsInDomain.map(c => c.consultant).join(', ')}`);

      // Show breakdown by consultant
      const consultantTaskSums = {};
      domainTasks.forEach(t => {
        consultantTaskSums[t.consultant] = (consultantTaskSums[t.consultant] || 0) + parseFloat(t.allocated_hours);
      });
      console.warn(`   Task hours by consultant from query:`);
      Object.keys(consultantTaskSums).forEach(name => {
        const mainControllerHours = consultantsInDomain.find(c => c.consultant === name)?.taskHours || 0;
        console.warn(`      ${name}: ${Math.round(consultantTaskSums[name] * 100) / 100}h (main controller says: ${mainControllerHours}h)`);
      });
    }

    response.capacity = {
        totalConsultants: domainDataItem.consultantCount,
        totalCapacity: domainDataItem.capacityBudget + domainDataItem.ptoHours + domainDataItem.holidayHours,
        allocatedWork: domainDataItem.expectedTotalHours,
        ticketHours: domainDataItem.expectedTicketHours,
        taskHours: domainDataItem.taskHours,
        utilization: Math.round((domainDataItem.expectedTotalHours / (domainDataItem.capacityBudget + domainDataItem.ptoHours + domainDataItem.holidayHours)) * 100),
        buffer: (domainDataItem.capacityBudget + domainDataItem.ptoHours + domainDataItem.holidayHours) - domainDataItem.expectedTotalHours,
        status: domainDataItem.expectedTotalHours <= (domainDataItem.capacityBudget + domainDataItem.ptoHours + domainDataItem.holidayHours) ? 'WITHIN_CAPACITY' : 'OVER_ALLOCATED'
    };

    // NEW: Add consultant breakdown showing how work is distributed
    response.consultantBreakdown = consultantBreakdownArray;

    // Add unique task count for comparison with main page
    // Use the BEFORE-filter counts to match main page (which counts all tasks in date range)
    response.uniqueTaskCount = {
      regular: uniqueTasksBeforeFilter.size,
      pipeline: uniquePipelineTasksBeforeFilter.size,
      total: totalUniqueTasksBeforeFilter,
      mainPageCount: domainDataItem.futureTaskCount || 0
    };

    // NEW: Upcoming PTO and Holidays for domain validation display
    // Filter PTO to consultants who have TASKS in this domain (not just primary domain consultants)
    // This includes anyone with tickets assigned to them in this domain
    const consultantsWithDomainTasks = [...new Set(domainTasks
      .map(t => t.consultant)
      .filter(name => name && name !== 'Waiting For Assignment')
    )];
    console.log(`📅 Consultants with tasks in ${domain} domain for PTO lookup:`, consultantsWithDomainTasks);

    response.upcomingPTO = (capacityData.upcomingPTO || []).filter(p => consultantsWithDomainTasks.includes(p.consultant));
    response.upcomingHolidays = capacityData.upcomingHolidays || [];
    response.allUpcomingPTO = capacityData.upcomingPTO || [];
    response.domainConsultants = consultantsWithDomainTasks; // For reference in frontend

    res.json(response);

  } catch (error) {
    console.error('❌ Error in getDomainValidation:', error);
    res.status(500).json({ error: error.message });
  }
}

/**
 * GET /api/validation/businessgroup
 * Get detailed validation data for a specific business group
 */
async function getBusinessGroupValidation(req, res) {
  try {
    const { businessGroup, month, days, workableOnly, unworkableOnly } = req.query;

    if (!businessGroup || !month) {
      return res.status(400).json({ error: 'Missing businessGroup or month parameter' });
    }

    const timeHorizonDays = parseInt(days) || 30;
    const isWorkableOnly = workableOnly === 'true';
    const isUnworkableOnly = unworkableOnly === 'true';

    const filterLabel = isWorkableOnly ? 'Workable Only' : isUnworkableOnly ? 'Unworkable Only' : 'All Work';
    console.log(`\n🔍 Getting validation data for ${businessGroup} business group - ${month} (time horizon: ${timeHorizonDays} days, ${filterLabel})`);

    // Special handling for VIP/MAS combined group - show calculation breakdown
    if (businessGroup === 'VIP/MAS') {
      console.log('📊 VIP/MAS validation - showing projected hours calculation breakdown');

      // Get VIP/MAS calculation data from business groups endpoint
      const bgMockReq = {
        query: {
          month: month,
          days: timeHorizonDays.toString(),
          workableOnly: workableOnly || 'false',
          unworkableOnly: unworkableOnly || 'false'
        }
      };

      let bgData = null;
      const bgMockRes = {
        json: (data) => { bgData = data; },
        status: (code) => ({
          json: (data) => {
            console.log('❌ Error from business group controller:', data.error);
          }
        })
      };

      await CapacityController.getBusinessGroupMetrics(bgMockReq, bgMockRes);

      if (!bgData || !bgData.vipMasCalculation) {
        return res.status(500).json({ error: 'Failed to get VIP/MAS calculation data' });
      }

      const calc = bgData.vipMasCalculation;

      // Also get the individual VIP and MAS tickets for the validation list
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const horizonEndDate = new Date(today);
      horizonEndDate.setDate(horizonEndDate.getDate() + timeHorizonDays);
      const todayStr = today.toISOString().split('T')[0];
      const horizonEndStr = horizonEndDate.toISOString().split('T')[0];

      // Define ticket status filters
      const unworkableTicketStatuses = ['Pending Meeting', 'Waiting on Third Party', 'On Hold', 'Contract Hold', 'Future Start', 'Waiting on Customer', 'Unresponsive', 'Completed'];
      let excludedStatuses, includedStatuses;

      if (isUnworkableOnly) {
        includedStatuses = unworkableTicketStatuses;
        excludedStatuses = null;
      } else if (isWorkableOnly) {
        excludedStatuses = ['Closed', ...unworkableTicketStatuses];
        includedStatuses = null;
      } else {
        excludedStatuses = ['Closed'];
        includedStatuses = null;
      }

      const statusPlaceholders = (isUnworkableOnly ? includedStatuses : excludedStatuses).map(() => '?').join(', ');
      const statusCond = isUnworkableOnly ? `at.Status IN (${statusPlaceholders})` : `at.Status NOT IN (${statusPlaceholders})`;

      const [vipMasTickets] = await db.query(`
        SELECT
          at.Ticket_id,
          at.Subject as title,
          at.Agent as consultant,
          at.Type as ticket_domain,
          at.\`Group\` as business_group,
          at.Company,
          at.Status,
          at.\`ETC Date\` as etc_date,
          at.Created_at,
          CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          COALESCE(at.Actual_hours, 0) as actual_hours,
          COALESCE(at.Hours_remaining, 0) as hours_remaining,
          at.Priority
        FROM All_tickets at
        INNER JOIN Consultant_Activity ca ON
          at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
        WHERE at.\`Group\` IN ('VIP', 'MAS')
          AND at.Agent IS NOT NULL
          AND at.Agent != ''
          AND ${statusCond}
          AND at.deleted_at IS NULL
          AND at.Created_at IS NOT NULL
          AND at.\`ETC Date\` IS NOT NULL
          AND GREATEST(0, COALESCE(at.Hours_remaining, 0)) > 0
        ORDER BY at.Agent, at.\`ETC Date\` ASC
      `, (isUnworkableOnly ? includedStatuses : excludedStatuses));

      console.log(`📋 Found ${vipMasTickets.length} VIP/MAS tickets`);

      // Group by consultant for display
      const ticketsByConsultant = {};
      vipMasTickets.forEach(t => {
        if (!ticketsByConsultant[t.consultant]) {
          ticketsByConsultant[t.consultant] = [];
        }
        ticketsByConsultant[t.consultant].push({
          ticketId: t.Ticket_id,
          title: t.title,
          company: t.Company,
          status: t.Status,
          priority: t.Priority,
          etcDate: t.etc_date,
          hoursRemaining: parseFloat(t.hours_remaining) || 0,
          businessGroup: t.business_group,
          domain: t.ticket_domain
        });
      });

      // NEW: Build domain distribution for VIP/MAS ticket hours allocation
      // Group tickets by domain and count for arithmetic display
      const domainTicketCounts = {};
      vipMasTickets.forEach(t => {
        const domain = t.ticket_domain || 'Unknown';
        if (!domainTicketCounts[domain]) {
          domainTicketCounts[domain] = { count: 0, tickets: [] };
        }
        domainTicketCounts[domain].count++;
        domainTicketCounts[domain].tickets.push(t.consultant);
      });

      // Get ticket type averages from database for arithmetic display
      let ticketTypeAverages = {};
      try {
        const [avgRows] = await db.query(`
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
      } catch (err) {
        console.log('⚠️ Could not fetch ticket type averages:', err.message);
      }

      // Calculate weighted values and allocation per domain
      const hoursPool = calc.currentCapacity * calc.projectionMultiplier;
      const domainDistribution = Object.keys(domainTicketCounts).map(domain => {
        const avgHrsData = ticketTypeAverages[domain];
        const avgHoursPerTicket = avgHrsData ? avgHrsData.avgHours : 2.0; // default 2h if not found
        const openTicketCount = domainTicketCounts[domain].count;
        const weightedValue = avgHoursPerTicket * openTicketCount;
        return {
          domain,
          avgHoursPerTicket,
          openTicketCount,
          weightedValue,
          hasHistoricalAvg: !!avgHrsData
        };
      });

      // Calculate total weighted value
      const totalWeightedValue = domainDistribution.reduce((sum, d) => sum + d.weightedValue, 0);

      // Add allocated hours to each domain
      domainDistribution.forEach(d => {
        d.share = totalWeightedValue > 0 ? (d.weightedValue / totalWeightedValue * 100) : 0;
        d.allocatedHours = totalWeightedValue > 0 ? (d.weightedValue / totalWeightedValue * hoursPool) : 0;
      });

      // Sort by allocated hours descending
      domainDistribution.sort((a, b) => b.allocatedHours - a.allocatedHours);

      // NEW: Build consultant allocation breakdown showing per-domain contribution
      const consultantDomainBreakdown = {};
      Object.keys(ticketsByConsultant).forEach(consultant => {
        const consultantTickets = ticketsByConsultant[consultant];
        consultantDomainBreakdown[consultant] = {
          consultant,
          totalTickets: consultantTickets.length,
          domains: {},
          projectedHours: 0
        };

        // Count tickets per domain for this consultant
        consultantTickets.forEach(ticket => {
          const domain = ticket.domain || 'Unknown';
          if (!consultantDomainBreakdown[consultant].domains[domain]) {
            consultantDomainBreakdown[consultant].domains[domain] = { count: 0 };
          }
          consultantDomainBreakdown[consultant].domains[domain].count++;
        });

        // Calculate projected hours from each domain
        Object.keys(consultantDomainBreakdown[consultant].domains).forEach(domain => {
          const domainData = domainDistribution.find(d => d.domain === domain);
          if (domainData) {
            const domainTotalTickets = domainTicketCounts[domain].count;
            const consultantTicketsInDomain = consultantDomainBreakdown[consultant].domains[domain].count;
            const hoursFromDomain = domainTotalTickets > 0
              ? (domainData.allocatedHours * consultantTicketsInDomain / domainTotalTickets)
              : 0;

            consultantDomainBreakdown[consultant].domains[domain] = {
              tickets: consultantTicketsInDomain,
              totalTickets: domainTotalTickets,
              domainPool: domainData.allocatedHours,
              share: domainTotalTickets > 0 ? (consultantTicketsInDomain / domainTotalTickets * 100) : 0,
              hours: Math.round(hoursFromDomain * 100) / 100
            };
            consultantDomainBreakdown[consultant].projectedHours += hoursFromDomain;
          }
        });

        consultantDomainBreakdown[consultant].projectedHours = Math.round(consultantDomainBreakdown[consultant].projectedHours * 100) / 100;
      });

      // Convert to array and sort by projected hours
      const consultantAllocation = Object.values(consultantDomainBreakdown)
        .sort((a, b) => b.projectedHours - a.projectedHours);

      return res.json({
        success: true,
        businessGroup: 'VIP/MAS',
        isProjected: true,
        calculation: {
          formula: 'Allocated Hours = (Avg Hours × Open Tickets) / Total Weighted × Contracted Hours',
          vipCapacity: calc.currentCapacity,
          utilizationRate: calc.utilizationRate,
          utilizationRatePercent: (calc.utilizationRate * 100).toFixed(1),
          projectionMultiplier: calc.projectionMultiplier,
          timeHorizonDays: timeHorizonDays,
          projectedHours: Math.round(calc.projectedHours * 100) / 100,
          hoursPool: Math.round(hoursPool * 100) / 100,
          totalWeightedValue: Math.round(totalWeightedValue * 100) / 100,
          monthsAnalyzed: calc.monthsAnalyzed,
          monthlyBreakdown: calc.monthlyBreakdown
        },
        summary: {
          vipTicketCount: calc.vipTicketCount,
          masTicketCount: calc.masTicketCount,
          totalTicketCount: calc.totalTicketCount,
          consultantCount: calc.consultantCount,
          projectedHours: Math.round(calc.projectedHours * 100) / 100
        },
        // NEW: Domain distribution for arithmetic display
        domainDistribution: domainDistribution,
        // NEW: Consultant allocation with per-domain breakdown
        consultantAllocation: consultantAllocation,
        ticketsByConsultant: ticketsByConsultant,
        metadata: {
          timeHorizonDays,
          month: month
        }
      });
    }

    // Get capacity data from main controller (includes all consultant data)
    let capacityData = null;
    let errorOccurred = null;

    const mockReq = {
      query: { month: month, days: timeHorizonDays.toString() }
    };

    const mockRes = {
      json: (data) => {
        capacityData = data;
      },
      status: (code) => ({
        json: (data) => {
          errorOccurred = data.error || 'Error from capacity controller';
          console.log('❌ Error from capacity controller:', errorOccurred);
        }
      })
    };

    // Call the main capacity controller to get full data (includes consultant breakdown)
    await CapacityController.getClaudeVipMetricsFixed(mockReq, mockRes);

    if (errorOccurred) {
      return res.status(500).json({ error: errorOccurred });
    }

    if (!capacityData) {
      console.log('❌ ERROR: No capacity data returned');
      return res.status(500).json({ error: 'Failed to get capacity data' });
    }

    console.log(`✅ Capacity data loaded successfully`);
    console.log(`   Keys in capacity data:`, Object.keys(capacityData));
    console.log(`   consultantBreakdown exists:`, !!capacityData.data?.consultantBreakdown);
    console.log(`   consultantBreakdown length:`, capacityData.data?.consultantBreakdown?.length || 0);

    if (capacityData.data?.consultantBreakdown && capacityData.data.consultantBreakdown.length > 0) {
      console.log(`   First 3 consultants:`, capacityData.data.consultantBreakdown.slice(0, 3).map(c => c.consultant));
    }

    // Debug: Check what business groups exist in the database
    const [businessGroupsInDB] = await db.query(`
      SELECT DISTINCT \`Group\` as business_group
      FROM All_tickets
      WHERE \`Group\` IS NOT NULL
        AND \`Group\` != ''
        AND deleted_at IS NULL
      ORDER BY \`Group\`
      LIMIT 20
    `);
    console.log(`\n🔍 Business groups found in All_tickets:`, businessGroupsInDB.map(bg => bg.business_group).join(', '));

    const [businessGroupsInTasks] = await db.query(`
      SELECT DISTINCT Business_Group
      FROM Mavenlink_Tasks
      WHERE Business_Group IS NOT NULL
        AND Business_Group != ''
      ORDER BY Business_Group
      LIMIT 20
    `);
    console.log(`🔍 Business groups found in Mavenlink_Tasks:`, businessGroupsInTasks.map(bg => bg.Business_Group).join(', '));
    console.log(`🔍 Searching for business group: "${businessGroup}"\n`);

    // Calculate time horizon dates
    const [targetYear, targetMonthNum] = month.split('-').map(Number);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const horizonEndDate = new Date(today);
    horizonEndDate.setDate(horizonEndDate.getDate() + timeHorizonDays);

    const todayStr = today.toISOString().split('T')[0];
    const horizonEndStr = horizonEndDate.toISOString().split('T')[0];

    // Define ticket status filters
    const unworkableTicketStatuses = ['Pending Meeting', 'Waiting on Third Party', 'On Hold', 'Contract Hold', 'Future Start', 'Waiting on Customer', 'Unresponsive', 'Completed'];
    let excludedTicketStatuses, includedTicketStatuses;

    if (isUnworkableOnly) {
      includedTicketStatuses = unworkableTicketStatuses;
      excludedTicketStatuses = null;
    } else if (isWorkableOnly) {
      excludedTicketStatuses = ['Closed', ...unworkableTicketStatuses];
      includedTicketStatuses = null;
    } else {
      excludedTicketStatuses = ['Closed'];
      includedTicketStatuses = null;
    }

    const ticketStatusPlaceholders = (isUnworkableOnly ? includedTicketStatuses : excludedTicketStatuses).map(() => '?').join(', ');
    const statusCondition = isUnworkableOnly ? `at.Status IN (${ticketStatusPlaceholders})` : `at.Status NOT IN (${ticketStatusPlaceholders})`;

    // Handle "Unassigned" business group - need to match NULL or empty strings in the database
    // Also handle normalized names (OPT→Optimization, IMP→Implementation)
    const businessGroupCondition = businessGroup === 'Unassigned'
      ? `(at.\`Group\` IS NULL OR at.\`Group\` = '')`
      : businessGroup === 'Optimization'
        ? `at.\`Group\` IN ('Optimization', 'OPT')`
        : businessGroup === 'Implementation'
          ? `at.\`Group\` IN ('Implementation', 'IMP')`
          : `at.\`Group\` = ?`;

    const businessGroupParams = (businessGroup === 'Unassigned' || businessGroup === 'Optimization' || businessGroup === 'Implementation')
      ? []
      : [businessGroup];

    // Query tickets for this business group
    const [openTickets] = await db.query(`
      SELECT
        at.Ticket_id,
        at.Subject as title,
        at.Agent as consultant,
        at.Type as ticket_domain,
        at.\`Group\` as business_group,
        at.Company,
        at.Status,
        at.\`ETC Date\` as etc_date,
        at.Created_at,
        CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        COALESCE(at.Actual_hours, 0) as actual_hours,
        COALESCE(at.Hours_remaining, 0) as hours_remaining,
        at.Priority
      FROM All_tickets at
      INNER JOIN Consultant_Activity ca ON
        at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
      WHERE ${businessGroupCondition}
        AND at.Agent IS NOT NULL
        AND at.Agent != ''
        AND ${statusCondition}
        AND at.deleted_at IS NULL
        AND at.Created_at IS NOT NULL
        AND at.\`ETC Date\` IS NOT NULL
        AND GREATEST(0, COALESCE(at.Hours_remaining, 0)) > 0
      ORDER BY
        at.Agent,
        FIELD(at.Priority, 'Urgent', 'High', 'Normal', 'Low'),
        at.\`ETC Date\` ASC
    `, [...businessGroupParams, ...(isUnworkableOnly ? includedTicketStatuses : excludedTicketStatuses)]);

    console.log(`📋 Found ${openTickets.length} open tickets for ${businessGroup} business group`);

    // Debug: Show sample tickets if any found
    if (openTickets.length > 0) {
      console.log(`   Sample tickets:`, openTickets.slice(0, 3).map(t => ({
        id: t.Ticket_id,
        consultant: t.consultant,
        business_group: t.business_group,
        domain: t.ticket_domain,
        hours: t.hours_remaining
      })));
    }

    // Query tasks for this business group
    const unworkableTaskStatuses = ['needs info', 'unresponsive customer', 'on hold'];
    let excludedTaskStatuses, includedTaskStatuses, taskStatusConditions;

    if (isUnworkableOnly) {
      includedTaskStatuses = unworkableTaskStatuses;
      const placeholders = includedTaskStatuses.map(() => '?').join(', ');
      taskStatusConditions = `LOWER(mt.Status) IN (${placeholders})`;
    } else if (isWorkableOnly) {
      excludedTaskStatuses = ['complete', 'done', 'completed', 'closed', ...unworkableTaskStatuses];
      const placeholders = excludedTaskStatuses.map(() => '?').join(', ');
      taskStatusConditions = `LOWER(mt.Status) NOT IN (${placeholders})`;
    } else {
      excludedTaskStatuses = ['complete', 'done', 'completed', 'closed'];
      const placeholders = excludedTaskStatuses.map(() => '?').join(', ');
      taskStatusConditions = `LOWER(mt.Status) NOT IN (${placeholders})`;
    }

    const taskStatusParams = isUnworkableOnly ? includedTaskStatuses : excludedTaskStatuses;

    // Handle "Unassigned" business group for tasks - need to match NULL or empty strings
    // Also handle normalized names (OPT→Optimization, IMP→Implementation)
    const taskBusinessGroupCondition = businessGroup === 'Unassigned'
      ? `(mt.Business_Group IS NULL OR mt.Business_Group = '')`
      : businessGroup === 'Optimization'
        ? `mt.Business_Group IN ('Optimization', 'OPT')`
        : businessGroup === 'Implementation'
          ? `mt.Business_Group IN ('Implementation', 'IMP')`
          : `mt.Business_Group = ?`;

    const taskBusinessGroupParams = (businessGroup === 'Unassigned' || businessGroup === 'Optimization' || businessGroup === 'Implementation')
      ? []
      : [businessGroup];

    // VIP and MAS business groups should only show tickets, not tasks (same filter as domain validation line 863)
    const [bgTasks] = await db.query(`
      SELECT
        mt.Owner,
        mt.Business_Group,
        mt.Domain,
        mt.task_title,
        mt.\`Project Name\` as project_name,
        mt.Company,
        mt.Start_Date,
        mt.Due_Date,
        mt.Status,
        CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2)) as billable_hours,
        GREATEST(0, CAST(COALESCE(NULLIF(mt.\`Task Est. Hours\`, ''), '0') AS DECIMAL(10,2)) - CAST(COALESCE(NULLIF(mt.\`Billable hours\`, ''), '0') AS DECIMAL(10,2))) as remaining_hours
      FROM Mavenlink_Tasks mt
      INNER JOIN Project_hours ph ON mt.\`Project Name\` = ph.Project_name
      WHERE ${taskBusinessGroupCondition}
        AND mt.Owner IS NOT NULL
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
      ORDER BY mt.Due_Date ASC, mt.task_title ASC
    `, [...taskBusinessGroupParams, ...taskStatusParams, todayStr, horizonEndStr]);

    console.log(`📋 Found ${bgTasks.length} regular tasks for ${businessGroup} business group`);

    // PIPELINE PROJECTS: Query projection tasks (status = 'Pipeline' in Project_hours)
    // Note: Pipeline tasks don't have business groups, so we query them separately and assign based on domain
    console.log('🔮 Getting Pipeline/Projection tasks...');
    const [bgPipelineTasks] = await db.query(`
      SELECT
        mt.Owner,
        'Pipeline' as Business_Group,
        mt.Domain,
        mt.task_title,
        mt.\`Project Name\` as project_name,
        mt.Company,
        mt.Start_Date,
        mt.Due_Date,
        mt.Status,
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
        AND ${taskStatusConditions}
        AND mt.Due_Date > ?
        AND mt.Start_Date <= ?
      ORDER BY mt.Due_Date ASC, mt.task_title ASC
    `, [...taskStatusParams, todayStr, horizonEndStr]);

    console.log(`🔮 Found ${bgPipelineTasks.length} Pipeline tasks`);

    // Merge regular and pipeline tasks
    const allBgTasks = [...bgTasks, ...bgPipelineTasks];
    console.log(`📋 Total tasks: ${allBgTasks.length} (${bgTasks.length} regular + ${bgPipelineTasks.length} pipeline)`);

    // Debug: Show sample tasks if any found
    if (allBgTasks.length > 0) {
      console.log(`   Sample tasks:`, allBgTasks.slice(0, 3).map(t => ({
        owner: t.Owner,
        business_group: t.Business_Group,
        domain: t.Domain,
        project: t.project_name,
        hours: t.remaining_hours
      })));
    }

    // Apply proportional allocation to tickets inline (same logic as ticket_proportional_allocation module)
    const ticketsInBG = [];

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

    openTickets.forEach(ticket => {
      const ticketCreatedDate = parseLocalDate(ticket.Created_at);
      const ticketEtcDate = parseLocalDate(ticket.etc_date);
      const hoursRemaining = parseFloat(ticket.hours_remaining) || 0;

      if (hoursRemaining <= 0) return;

      let allocatedHours;
      if (ticketEtcDate < today) {
        // Overdue ticket - all remaining hours go to current time horizon
        allocatedHours = hoursRemaining;
      } else {
        const horizonStartForTicket = ticketCreatedDate > today ? ticketCreatedDate : today;
        const horizonEndForTicket = ticketEtcDate < horizonEndDate ? ticketEtcDate : horizonEndDate;
        const workingDaysInHorizon = getWorkingDays(horizonStartForTicket, horizonEndForTicket);

        if (workingDaysInHorizon <= 0) return;

        const relevantTicketDuration = ticketCreatedDate <= today
          ? getWorkingDays(today, ticketEtcDate)
          : getWorkingDays(ticketCreatedDate, ticketEtcDate);

        if (relevantTicketDuration === 0) return;

        const proportion = workingDaysInHorizon / relevantTicketDuration;
        allocatedHours = Math.max(0, Math.round(hoursRemaining * proportion * 100) / 100);
        allocatedHours = Math.min(allocatedHours, hoursRemaining);
      }

      if (allocatedHours > 0) {
        ticketsInBG.push({
          ticketId: ticket.Ticket_id,
          consultant: ticket.consultant,
          title: ticket.title,
          Company: ticket.Company,
          status: ticket.Status,
          priority: ticket.Priority,
          etcDate: ticket.etc_date,
          estimatedHours: ticket.estimated_hours,
          actualHours: ticket.actual_hours,
          hoursRemaining: ticket.hours_remaining,
          allocatedHours: allocatedHours,
          consultant_name: ticket.consultant,
          business_group: ticket.business_group,
          ticket_domain: ticket.ticket_domain,
          Created_at: ticket.Created_at
        });
      }
    });

    // Apply proportional allocation to tasks (split multi-owner first)
    const tasksInBG = [];
    allBgTasks.forEach(task => {
      // Handle tasks with or without owners (Pipeline tasks may not have owners)
      const ownerField = task.Owner || '';
      const owners = ownerField ? ownerField.split(',').map(name => name.trim()).filter(n => n) : ['_PIPELINE_'];
      const ownerCount = Math.max(1, owners.length);

      owners.forEach(ownerName => {
        const splitRemainingHours = parseFloat(task.remaining_hours) / ownerCount;
        const taskStartDate = parseLocalDate(task.Start_Date);
        const taskDueDate = parseLocalDate(task.Due_Date);
        const horizonStartForTask = taskStartDate > today ? taskStartDate : today;
        const horizonEndForTask = taskDueDate < horizonEndDate ? taskDueDate : horizonEndDate;

        const workingDaysInHorizon = getWorkingDays(horizonStartForTask, horizonEndForTask);
        if (workingDaysInHorizon <= 0) return;

        const relevantTaskDuration = taskStartDate <= today
          ? getWorkingDays(today, taskDueDate)
          : getWorkingDays(taskStartDate, taskDueDate);

        if (relevantTaskDuration === 0) return;

        const proportion = workingDaysInHorizon / relevantTaskDuration;
        const allocatedHours = Math.max(0, Math.round(splitRemainingHours * proportion * 100) / 100);

        tasksInBG.push({
          task_name: task.task_title,
          consultant: ownerName,
          project_name: task.project_name,
          Company: task.Company,
          status: task.Status,
          start_date: task.Start_Date,
          due_date: task.Due_Date,
          estimated_hours: task.estimated_hours,
          billable_hours: task.billable_hours,
          remainingHours: task.remaining_hours,
          allocated_hours: allocatedHours,
          owner_count: ownerCount,
          Business_Group: task.Business_Group,
          Domain: task.Domain,
          task_type: task.task_type || 'regular'
        });
      });
    });

    console.log(`✅ Found ${tasksInBG.length} tasks and ${ticketsInBG.length} tickets for business group ${businessGroup}`);

    // Calculate totals
    const totalTaskHours = tasksInBG.reduce((sum, task) => sum + (parseFloat(task.allocatedHours) || 0), 0);
    const totalTicketHours = ticketsInBG.reduce((sum, ticket) => sum + (parseFloat(ticket.allocatedHours) || 0), 0);

    // Build consultant breakdown
    const consultantBreakdown = {};

    // Aggregate tasks by consultant (use allocated_hours for tasks - proportional allocation)
    // Use fractional counts for multi-owner tasks to match main page logic
    tasksInBG.forEach(task => {
      if (!task.consultant) return;
      if (!consultantBreakdown[task.consultant]) {
        consultantBreakdown[task.consultant] = {
          consultant: task.consultant,
          taskCount: 0,
          taskHours: 0,
          ticketCount: 0,
          ticketHours: 0,
          availabilityAllocated: 0
        };
      }
      // For multi-owner tasks, count as fraction (1/owner_count) to match main page
      const taskCountIncrement = task.owner_count > 1 ? (1 / task.owner_count) : 1;
      consultantBreakdown[task.consultant].taskCount += taskCountIncrement;
      consultantBreakdown[task.consultant].taskHours += parseFloat(task.allocated_hours || 0);
    });

    // Aggregate tickets by consultant (use allocatedHours for tickets - proportionally allocated within time horizon)
    ticketsInBG.forEach(ticket => {
      if (!ticket.consultant_name) return;
      if (!consultantBreakdown[ticket.consultant_name]) {
        consultantBreakdown[ticket.consultant_name] = {
          consultant: ticket.consultant_name,
          taskCount: 0,
          taskHours: 0,
          ticketCount: 0,
          ticketHours: 0,
          availabilityAllocated: 0
        };
      }
      consultantBreakdown[ticket.consultant_name].ticketCount++;
      consultantBreakdown[ticket.consultant_name].ticketHours += parseFloat(ticket.allocatedHours || 0);
    });

    // Build consultant metrics for business group validation
    // Unlike domain validation, we calculate everything directly here since business groups
    // aren't part of the main controller's capacity allocation
    console.log(`\n📊 Building capacity metrics for ${businessGroup} business group`);
    console.log(`   Business group has ${Object.keys(consultantBreakdown).length} consultants with work`);

    // Convert to array and add capacity allocation metrics (same pattern as domain validation)
    const consultantBreakdownArray = Object.values(consultantBreakdown).map(c => {
      const workInThisBG = c.ticketHours + c.taskHours;

      // Names are now standardized across all systems (same comment as domain validation)
      const normalizedConsultantName = c.consultant;

      // Get the consultant's full data from main controller (includes total available capacity)
      // NOTE: Use full consultantBreakdown (same pattern as domain validation line 1138)
      const consultantFullData = capacityData.data?.consultantBreakdown?.find(cf => cf.consultant === normalizedConsultantName);
      const totalAvailableCapacity = consultantFullData?.availableCapacity || 0;

      // For business groups, there's no pre-calculated capacity allocation from main controller
      // So we calculate it directly like domain validation does for unallocated consultants (lines 1161-1167)
      let availabilityAllocated = 0;
      let percentInBG = 0;
      let totalWorkAllBGs = workInThisBG;

      if (consultantFullData && workInThisBG > 0) {
        const consultantTotalWork = consultantFullData.totalHours || 0;
        if (consultantTotalWork > 0) {
          // Calculate what % this business group represents of consultant's total work
          percentInBG = Math.round((workInThisBG / consultantTotalWork) * 1000) / 10;
          totalWorkAllBGs = consultantTotalWork;

          // Calculate allocated capacity proportionally
          if (totalAvailableCapacity > 0) {
            availabilityAllocated = (workInThisBG / consultantTotalWork) * totalAvailableCapacity;
          }

          console.log(`   ${c.consultant}: ${availabilityAllocated.toFixed(1)}h capacity (${percentInBG}% of their work), ${workInThisBG.toFixed(1)}h in ${businessGroup}`);
        } else {
          console.log(`   ⚠️ ${c.consultant}: Zero total work in capacity data`);
        }
      } else {
        console.log(`   ⚠️ ${c.consultant} (normalized: ${normalizedConsultantName}): Not found in main capacity data or no work`);
      }

      return {
        consultant: c.consultant,
        ticketCount: c.ticketCount,
        ticketHours: Math.round(c.ticketHours * 100) / 100,
        taskCount: c.taskCount,
        taskHours: Math.round(c.taskHours * 100) / 100,
        totalHours: Math.round(workInThisBG * 100) / 100,
        totalWorkAllBusinessGroups: Math.round(totalWorkAllBGs * 100) / 100,
        percentInBusinessGroup: Math.round(percentInBG * 100) / 100,
        availabilityAllocated: Math.round(availabilityAllocated * 100) / 100,
        totalAvailableCapacity: Math.round(totalAvailableCapacity * 100) / 100
      };
    });

    const response = {
      success: true,
      businessGroup: businessGroup,
      month: month,
      timeHorizonDays: timeHorizonDays,
      filterLabel: filterLabel,
      consultantCount: consultantBreakdownArray.length,

      // Consultant breakdown matching domain validation structure
      consultantBreakdown: consultantBreakdownArray,

      // Open tickets matching domain validation structure
      openTickets: {
        count: ticketsInBG.length,
        totalHoursRemaining: Math.round(totalTicketHours * 100) / 100,
        tickets: ticketsInBG
      },

      // Task hours matching domain validation structure
      taskHours: {
        total: Math.round(totalTaskHours * 100) / 100,
        actualTotal: Math.round(totalTaskHours * 100) / 100,
        discrepancy: 0,
        allTasks: tasksInBG,
        count: tasksInBG.length
      },

      totalHours: Math.round((totalTaskHours + totalTicketHours) * 100) / 100,

      // NEW: Upcoming PTO and Holidays for business group validation display
      upcomingPTO: capacityData.upcomingPTO || [],
      upcomingHolidays: capacityData.upcomingHolidays || []
    };

    console.log(`✅ Returning validation data for ${businessGroup}:`, {
      tasks: response.taskHours.count,
      taskHours: response.taskHours.total,
      tickets: response.openTickets.count,
      ticketHours: response.openTickets.totalHoursRemaining,
      total: response.totalHours
    });

    res.json(response);

  } catch (error) {
    console.error('❌ Error in getBusinessGroupValidation:', error);
    res.status(500).json({ error: error.message });
  }
}

module.exports = {
  getConsultantValidation,
  getDomainValidation,
  getBusinessGroupValidation
};

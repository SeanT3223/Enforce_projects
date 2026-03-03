const pool = require('../config/db.config');

// Helper function to get quarter date ranges
function getQuarterDates(year, quarter) {
  const y = parseInt(year);
  const quarters = {
    'Q1': { start: new Date(y, 0, 1), end: new Date(y, 2, 31, 23, 59, 59) },
    'Q2': { start: new Date(y, 3, 1), end: new Date(y, 5, 30, 23, 59, 59) },
    'Q3': { start: new Date(y, 6, 1), end: new Date(y, 8, 30, 23, 59, 59) },
    'Q4': { start: new Date(y, 9, 1), end: new Date(y, 11, 31, 23, 59, 59) }
  };
  return quarters[quarter];
}

// Helper function to get month date ranges
function getMonthDates(year, month) {
  const y = parseInt(year);
  const m = parseInt(month) - 1; // JavaScript months are 0-indexed
  const lastDay = new Date(y, m + 1, 0).getDate();
  return {
    start: new Date(y, m, 1),
    end: new Date(y, m, lastDay, 23, 59, 59)
  };
}

// Helper function to get custom date range
function getCustomDates(startDateStr, endDateStr) {
  const [startYear, startMonth, startDay] = startDateStr.split('-').map(Number);
  const [endYear, endMonth, endDay] = endDateStr.split('-').map(Number);
  return {
    start: new Date(startYear, startMonth - 1, startDay),
    end: new Date(endYear, endMonth - 1, endDay, 23, 59, 59)
  };
}

// Main API endpoint
exports.getQuarterlyItemsCompletion = async (req, res) => {
  console.log('🚀 API CALLED: getQuarterlyItemsCompletion');
  console.log('Query params:', req.query);

  try {
    const { year = '2025', quarter, month, startDate: customStartDate, endDate: customEndDate } = req.query;

    // Determine date range based on parameters
    let dates;
    let periodLabel;

    if (customStartDate && customEndDate) {
      // Custom date range (for week selection)
      dates = getCustomDates(customStartDate, customEndDate);
      periodLabel = `${customStartDate} to ${customEndDate}`;
      console.log(`📅 Using custom date range: ${periodLabel}`);
    } else if (month) {
      // Month selection
      dates = getMonthDates(year, month);
      periodLabel = `Month ${month} ${year}`;
      console.log(`📅 Using month range: ${periodLabel}`);
    } else if (quarter) {
      // Quarter selection (default)
      dates = getQuarterDates(year, quarter);
      periodLabel = `${quarter} ${year}`;
      console.log(`📅 Using quarter range: ${periodLabel}`);
    } else {
      // Default to Q4 if no period specified
      dates = getQuarterDates(year, 'Q4');
      periodLabel = `Q4 ${year}`;
      console.log(`📅 Defaulting to Q4 ${year}`);
    }

    if (!dates) {
      console.error('❌ Invalid date range');
      return res.status(400).json({ success: false, error: 'Invalid date range' });
    }

    let { start: startDate, end: endDate } = dates;

    // Only count up to yesterday's date if we're currently in this quarter
    // (People typically haven't entered time for today yet)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(23, 59, 59, 999);

    // If today is within the quarter, use yesterday as the end date
    if (today >= startDate && today <= endDate) {
      endDate = yesterday;
      console.log(`📅 Date range: ${startDate.toISOString()} to ${endDate.toISOString()} (adjusted to yesterday)`);
    } else {
      console.log(`📅 Date range: ${startDate.toISOString()} to ${endDate.toISOString()}`);
    }

    // Get only data within the quarter date range for better performance
    const [activeConsultants] = await pool.query(
      `SELECT * FROM Consultant_Activity WHERE is_active = 1`
    );

    // Only get tickets updated in the quarter
    const [allTickets] = await pool.query(
      `SELECT * FROM All_tickets WHERE Updated_at >= ? AND Updated_at <= ?`,
      [startDate, endDate]
    );

    // Only get tasks updated in the quarter
    const [allTasks] = await pool.query(
      `SELECT * FROM Mavenlink_Tasks WHERE updated_at >= ? AND updated_at <= ?`,
      [startDate, endDate]
    );

    // Get ALL billable time entries (not filtered by date)
    // We need this because items completed in the quarter may have time billed in previous periods
    const [allBillableTimeEntries] = await pool.query(
      `SELECT * FROM Mavenlink_Time_Entries WHERE billable = 'Yes'`
    );

    // Also get time entries specifically within the quarter (for quarterly billable hours calculation)
    const [quarterlyTimeEntries] = await pool.query(
      `SELECT * FROM Mavenlink_Time_Entries
       WHERE billable = 'Yes'
       AND date_performed >= ? AND date_performed <= ?`,
      [startDate, endDate]
    );

    // Get non-billable time entries for the quarter
    // Simplified query - rely on user_name being populated in most entries
    const [nonBillableTimeEntries] = await pool.query(`
      SELECT *
      FROM Mavenlink_Time_Entries
      WHERE (billable != 'Yes' OR billable IS NULL)
      AND date_performed >= ? AND date_performed <= ?
      AND user_name IS NOT NULL AND user_name != ''
    `, [startDate, endDate]);

    console.log(`📊 Total data: ${allTickets.length} tickets, ${allTasks.length} tasks, ${allBillableTimeEntries.length} total billable time entries, ${quarterlyTimeEntries.length} quarterly billable time entries, ${nonBillableTimeEntries.length} non-billable time entries`);

    // DEBUG: Check what closed tickets exist in the quarter
    const closedTicketsInQuarter = allTickets.filter(t => {
      if (t.Status !== 'Closed') return false;
      if (!t.Updated_at) return false;
      const updated = new Date(t.Updated_at);
      return updated >= startDate && updated <= endDate;
    });
    console.log(`🎫 Found ${closedTicketsInQuarter.length} closed tickets in ${quarter} ${year}`);
    if (closedTicketsInQuarter.length > 0) {
      console.log('Sample:', closedTicketsInQuarter[0].Agent, closedTicketsInQuarter[0].Ticket_id, closedTicketsInQuarter[0].Updated_at);
    }

    // First, get all valid completed tasks in the quarter
    // NOTE: We don't check Owner field anymore - credit is based solely on billable hours
    const validCompletedTasks = allTasks.filter(t => {
      if (!t.Status || t.Status.toLowerCase() !== 'completed') return false;
      if (!t['Task Est. Hours'] || t['Task Est. Hours'].trim() === '' || parseFloat(t['Task Est. Hours']) <= 0) return false;
      if (!t.Start_Date || t.Start_Date.trim() === '') return false;
      if (!t.Due_Date || t.Due_Date.trim() === '') return false;
      if (!t.Domain || t.Domain.trim() === '') return false;
      if (!t.updated_at) return false;
      const updated = new Date(t.updated_at);
      return updated >= startDate && updated <= endDate;
    });

    console.log(`✅ Found ${validCompletedTasks.length} valid completed tasks in quarter (credit based on hours billed, not Owner field)`);

    // Get all valid closed tickets in the quarter (regardless of agent)
    const validClosedTickets = allTickets.filter(t => {
      if (t.Status !== 'Closed') return false;
      if (!t['Hours Estimate'] || t['Hours Estimate'].trim() === '' || parseFloat(t['Hours Estimate']) <= 0) return false;
      if (!t.Type || t.Type.trim() === '') return false;
      if (!t.Updated_at) return false;
      const updated = new Date(t.Updated_at);
      return updated >= startDate && updated <= endDate;
    });

    console.log(`✅ Found ${validClosedTickets.length} valid closed tickets in quarter`);

    // Domain benchmarks removed - performance scoring no longer used

    // Pre-index time entries for performance
    // We use TWO separate indexes:
    // 1. allBillableTimeEntries - for matching ALL hours ever billed to completed items
    // 2. quarterlyTimeEntries - for consultant's quarterly billable hours total

    // Index for quarterly billable hours by consultant (date-filtered)
    const quarterlyTimeEntriesByConsultant = {};
    quarterlyTimeEntries.forEach(te => {
      if (!quarterlyTimeEntriesByConsultant[te.user_name]) {
        quarterlyTimeEntriesByConsultant[te.user_name] = [];
      }
      quarterlyTimeEntriesByConsultant[te.user_name].push(te);
    });

    // Index ALL billable time entries by task and ticket (NOT date-filtered)
    // This ensures we capture ALL hours ever billed to items completed in the period
    const timeEntriesByTask = {};
    const timeEntriesByTicket = {};

    allBillableTimeEntries.forEach(te => {
      // Index by task
      if (te.task_id) {
        if (!timeEntriesByTask[te.task_id]) {
          timeEntriesByTask[te.task_id] = [];
        }
        timeEntriesByTask[te.task_id].push(te);
      }

      // Index by ticket (check notes for ticket numbers)
      if (te.notes) {
        validClosedTickets.forEach(ticket => {
          // Convert Ticket_id to string for comparison (in case it's stored as number)
          const ticketIdStr = String(ticket.Ticket_id);
          if (te.notes.includes(ticketIdStr)) {
            if (!timeEntriesByTicket[ticketIdStr]) {
              timeEntriesByTicket[ticketIdStr] = [];
            }
            timeEntriesByTicket[ticketIdStr].push(te);
          }
        });
      }
    });

    // Pre-index non-billable entries by consultant
    const nonBillableByConsultant = {};
    nonBillableTimeEntries.forEach(te => {
      if (!nonBillableByConsultant[te.user_name]) {
        nonBillableByConsultant[te.user_name] = [];
      }
      nonBillableByConsultant[te.user_name].push(te);
    });

    // Build metrics
    const consultants = activeConsultants.map(consultant => {
      const name = consultant.consultant_name;

      // Calculate ALL billable hours this quarter (from date-filtered quarterly entries)
      const quarterlyBillableHours = (quarterlyTimeEntriesByConsultant[name] || [])
        .reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

      // Calculate ALL non-billable hours this quarter (EXCLUDING PTO)
      const quarterlyNonBillableHours = (nonBillableByConsultant[name] || [])
        .filter(te => te.project_name !== 'zzNon-Billable | Vacation, Sick, Personal Time [PTO]')
        .reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

      // Debug logging for Rayven Perkins
      if (name === 'Rayven Perkins') {
        console.log(`\n=== ITEMS COMPLETION DEBUG: ${name} ===`);
        console.log(`Date range: ${startDate.toISOString()} to ${endDate.toISOString()}`);
        console.log(`Quarterly Billable Hours: ${quarterlyBillableHours}`);
        console.log(`Quarterly Non-Billable Hours: ${quarterlyNonBillableHours}`);

        const nbEntries = nonBillableByConsultant[name] || [];
        console.log(`Total non-billable entries in date range: ${nbEntries.length}`);
        console.log(`Sample non-billable projects:`, nbEntries.slice(0, 5).map(te => te.project_name));
      }

      // Calculate proportional ticket completion credit
      let ticketsCompletedCredit = 0;
      let ticketHours = 0;

      validClosedTickets.forEach(ticket => {
        // Use pre-indexed time entries for this ticket
        const ticketNum = String(ticket.Ticket_id);
        const ticketTimeEntries = timeEntriesByTicket[ticketNum] || [];

        const totalTicketHours = ticketTimeEntries.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

        // Get this consultant's time entries for this ticket
        const consultantTicketTime = ticketTimeEntries.filter(te => te.user_name === name);
        const consultantTicketHours = consultantTicketTime.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

        // Only give credit if they actually billed hours to this ticket
        if (consultantTicketHours > 0 && totalTicketHours > 0) {
          const proportion = consultantTicketHours / totalTicketHours;
          ticketsCompletedCredit += proportion;
          ticketHours += consultantTicketHours;

          // Debug logging for Alex Chapman
          if (name === 'Alex Chapman') {
            console.log(`🎫 ${name}: Ticket ${ticketNum} = ${consultantTicketHours.toFixed(2)}/${totalTicketHours.toFixed(2)} hrs = ${proportion.toFixed(3)} credit`);
          }
        }
      });

      if (name === 'Alex Chapman') {
        console.log(`✅ ${name} TICKET TOTAL: ${ticketsCompletedCredit.toFixed(3)} tickets completed`);
      }

      // Calculate proportional task completion credit
      let tasksCompletedCredit = 0;
      let taskHours = 0;

      validCompletedTasks.forEach(task => {
        // Use pre-indexed time entries for this task
        const taskTimeEntries = timeEntriesByTask[task.Task_id] || [];
        const totalTaskHours = taskTimeEntries.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

        // Get this consultant's time entries for this task
        const consultantTaskTime = taskTimeEntries.filter(te => te.user_name === name);
        const consultantTaskHours = consultantTaskTime.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

        // Only give credit if they actually billed hours to this task
        if (consultantTaskHours > 0 && totalTaskHours > 0) {
          const proportion = consultantTaskHours / totalTaskHours;
          tasksCompletedCredit += proportion;
          taskHours += consultantTaskHours;

          // Debug logging for Alex Chapman
          if (name === 'Alex Chapman') {
            console.log(`📊 ${name}: Task ${task.Task_id} = ${consultantTaskHours.toFixed(2)}/${totalTaskHours.toFixed(2)} hrs = ${proportion.toFixed(3)} credit`);
          } else if (proportion < 1 && proportion > 0) {
            console.log(`📊 ${name}: ${(proportion * 100).toFixed(1)}% credit for task ${task.Task_id} (${consultantTaskHours}/${totalTaskHours} hrs)`);
          }
        }
      });

      // Final summary for Alex Chapman
      if (name === 'Alex Chapman') {
        console.log(`✅ ${name} TASK TOTAL: ${tasksCompletedCredit.toFixed(3)} tasks completed`);
      }

      const totalItems = ticketsCompletedCredit + tasksCompletedCredit;
      const totalHours = ticketHours + taskHours;

      return {
        consultant_name: name,
        email: consultant.email,
        domain: consultant.domain,
        utilization_percentage: parseFloat(consultant.utilization_percentage || 0),
        tickets_completed: parseFloat(ticketsCompletedCredit.toFixed(2)),
        tasks_completed: parseFloat(tasksCompletedCredit.toFixed(2)),
        total_items: parseFloat(totalItems.toFixed(2)),
        hours_billed_to_tickets: parseFloat(ticketHours).toFixed(2),
        hours_billed_to_tasks: parseFloat(taskHours).toFixed(2),
        hours_billed_to_completed_items: parseFloat(totalHours).toFixed(2), // Hours directly tied to completed items
        total_quarterly_billable_hours: parseFloat(quarterlyBillableHours).toFixed(2), // ALL billable hours in quarter
        total_quarterly_nonbillable_hours: parseFloat(quarterlyNonBillableHours).toFixed(2), // ALL non-billable hours in quarter
        avg_hours_per_ticket: (ticketsCompletedCredit > 0 ? ticketHours / ticketsCompletedCredit : 0).toFixed(2),
        avg_hours_per_task: (tasksCompletedCredit > 0 ? taskHours / tasksCompletedCredit : 0).toFixed(2),
        hours_per_item: (totalItems > 0 ? totalHours / totalItems : 0).toFixed(2)
      };
    });

    // Performance scoring removed per user request

    // ============================================================================
    // CALCULATE POWER RANKINGS FOR EACH METRIC
    // ============================================================================
    // Rank consultants for each metric (1 = best, higher number = worse)
    // Higher is better: tickets_completed, tasks_completed, total_items, total_quarterly_billable_hours
    // Lower is better: hours_billed_to_completed_items, hours_per_item

    // Tickets Completed Rankings (higher is better)
    const ticketsRanked = [...consultants].sort((a, b) => b.tickets_completed - a.tickets_completed);
    ticketsRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_tickets_closed = index + 1;
    });

    // Tasks Completed Rankings (higher is better)
    const tasksRanked = [...consultants].sort((a, b) => b.tasks_completed - a.tasks_completed);
    tasksRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_tasks_completed = index + 1;
    });

    // Total Items Rankings (higher is better)
    const itemsRanked = [...consultants].sort((a, b) => b.total_items - a.total_items);
    itemsRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_total_items = index + 1;
    });

    // Hours Billed to Completed Items Rankings (lower is better)
    const hoursCompletedRanked = [...consultants].sort((a, b) =>
      parseFloat(a.hours_billed_to_completed_items) - parseFloat(b.hours_billed_to_completed_items)
    );
    hoursCompletedRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_hours_billed_to_completed_items = index + 1;
    });

    // Total Quarterly Billable Hours Rankings (higher is better)
    const quarterlyHoursRanked = [...consultants].sort((a, b) =>
      parseFloat(b.total_quarterly_billable_hours) - parseFloat(a.total_quarterly_billable_hours)
    );
    quarterlyHoursRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_total_quarterly_billable_hours = index + 1;
    });

    // Hours Per Item Rankings (lower is better)
    const hoursPerItemRanked = [...consultants].sort((a, b) =>
      parseFloat(a.hours_per_item) - parseFloat(b.hours_per_item)
    );
    hoursPerItemRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_hours_per_item = index + 1;
    });

    // Work Complexity Rankings (higher hours per item = higher complexity = better rank)
    const complexityRanked = [...consultants].sort((a, b) =>
      parseFloat(b.hours_per_item) - parseFloat(a.hours_per_item)
    );
    complexityRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_work_complexity = index + 1;
    });

    console.log('📊 Power Rankings Calculated');

    // ============================================================================
    // CALCULATE COMPLEXITY-ADJUSTED STATS
    // ============================================================================
    // Use team average hours/item to calculate how many items each consultant
    // would have completed at average complexity

    // Calculate global benchmarks
    let globalTotalHours = 0;
    let globalTotalItems = 0;

    consultants.forEach(consultant => {
      const hours = parseFloat(consultant.hours_billed_to_completed_items);
      const items = consultant.total_items;

      globalTotalHours += hours;
      globalTotalItems += items;
    });

    const globalAvgHoursPerItem = globalTotalItems > 0 ? globalTotalHours / globalTotalItems : 1;

    console.log('📊 Complexity-Adjusted Stats Benchmark:');
    console.log(`   Global Team Avg: ${globalAvgHoursPerItem.toFixed(2)} hrs/item`);

    consultants.forEach(consultant => {
      const hoursBilledToCompletedItems = parseFloat(consultant.hours_billed_to_completed_items);
      const totalQuarterlyBillableHours = parseFloat(consultant.total_quarterly_billable_hours);
      const items = consultant.total_items;
      const tickets = consultant.tickets_completed;
      const tasks = consultant.tasks_completed;

      // NEW APPROACH:
      // 1. Complexity-Adjusted Items = Hours Billed to Completed Items / Team Avg hrs/item
      //    Shows: "How many items would you have completed at average complexity?"
      const complexityAdjustedItems = globalAvgHoursPerItem > 0
        ? hoursBilledToCompletedItems / globalAvgHoursPerItem
        : 0;

      // 2. Potential Items = Total Billable Hours This Quarter / Team Avg hrs/item
      //    Shows: "How many items' worth of work did you bill this quarter?"
      const potentialItems = globalAvgHoursPerItem > 0
        ? totalQuarterlyBillableHours / globalAvgHoursPerItem
        : 0;

      // Proportionally split complexity-adjusted items into tickets and tasks
      const ticketRatio = items > 0 ? tickets / items : 0;
      const taskRatio = items > 0 ? tasks / items : 0;

      consultant.complexity_adjusted_tickets = parseFloat((complexityAdjustedItems * ticketRatio).toFixed(2));
      consultant.complexity_adjusted_tasks = parseFloat((complexityAdjustedItems * taskRatio).toFixed(2));
      consultant.complexity_adjusted_items = parseFloat(complexityAdjustedItems.toFixed(2));
      consultant.potential_items = parseFloat(potentialItems.toFixed(2));

      // Store the avg hours per item for display
      consultant.team_avg_hours_per_item = parseFloat(globalAvgHoursPerItem.toFixed(2));
    });

    // Calculate rankings for complexity-adjusted stats

    // Complexity-Adjusted Tickets Rankings (higher is better)
    const adjTicketsRanked = [...consultants].sort((a, b) => b.complexity_adjusted_tickets - a.complexity_adjusted_tickets);
    adjTicketsRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_complexity_adjusted_tickets = index + 1;
    });

    // Complexity-Adjusted Tasks Rankings (higher is better)
    const adjTasksRanked = [...consultants].sort((a, b) => b.complexity_adjusted_tasks - a.complexity_adjusted_tasks);
    adjTasksRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_complexity_adjusted_tasks = index + 1;
    });

    // Complexity-Adjusted Total Items Rankings (higher is better)
    const adjItemsRanked = [...consultants].sort((a, b) => b.complexity_adjusted_items - a.complexity_adjusted_items);
    adjItemsRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_complexity_adjusted_items = index + 1;
    });

    // Potential Items Rankings (higher is better)
    const potentialItemsRanked = [...consultants].sort((a, b) => b.potential_items - a.potential_items);
    potentialItemsRanked.forEach((consultant, index) => {
      const matchingConsultant = consultants.find(c => c.consultant_name === consultant.consultant_name);
      matchingConsultant.rank_potential_items = index + 1;
    });

    console.log('📊 Complexity-Adjusted Stats Calculated');

    const summary = {
      total_consultants: consultants.length,
      total_tickets_completed: parseFloat(consultants.reduce((s, c) => s + c.tickets_completed, 0).toFixed(2)),
      total_tasks_completed: parseFloat(consultants.reduce((s, c) => s + c.tasks_completed, 0).toFixed(2)),
      total_items: parseFloat(consultants.reduce((s, c) => s + c.total_items, 0).toFixed(2)),
      total_hours_billed_to_tickets: parseFloat(consultants.reduce((s, c) => s + parseFloat(c.hours_billed_to_tickets), 0).toFixed(1)),
      total_hours_billed_to_tasks: parseFloat(consultants.reduce((s, c) => s + parseFloat(c.hours_billed_to_tasks), 0).toFixed(1)),
      total_hours_billed_to_completed_items: parseFloat(consultants.reduce((s, c) => s + parseFloat(c.hours_billed_to_completed_items), 0).toFixed(1)),
      total_quarterly_billable_hours: parseFloat(consultants.reduce((s, c) => s + parseFloat(c.total_quarterly_billable_hours), 0).toFixed(1)),
      total_quarterly_nonbillable_hours: parseFloat(consultants.reduce((s, c) => s + parseFloat(c.total_quarterly_nonbillable_hours), 0).toFixed(1)),
      // Global benchmark for per-person complexity adjustment transparency
      global_avg_hours_per_item: parseFloat(globalAvgHoursPerItem.toFixed(2))
    };

    console.log(`✅ Returning ${consultants.length} consultants`);
    console.log(`📊 Summary: ${summary.total_tickets_completed} tickets, ${summary.total_tasks_completed} tasks`);

    res.json({
      success: true,
      data: {
        consultants,
        summary,
        period: {
          year,
          quarter: quarter || null,
          month: month || null,
          period_label: periodLabel,
          start_date: startDate.toISOString().split('T')[0],
          end_date: endDate.toISOString().split('T')[0]
        }
      }
    });

  } catch (error) {
    console.error('❌ ERROR:', error);
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getConsultantItemsDetails = async (req, res) => {
  try {
    const { name } = req.params;
    const { year = '2025', quarter, month, startDate: customStartDate, endDate: customEndDate } = req.query;

    // Determine date range based on parameters
    let dates;
    let periodLabel;

    if (customStartDate && customEndDate) {
      // Custom date range (for week selection)
      dates = getCustomDates(customStartDate, customEndDate);
      periodLabel = `${customStartDate} to ${customEndDate}`;
      console.log(`📅 Using custom date range: ${periodLabel}`);
    } else if (month) {
      // Month selection
      dates = getMonthDates(year, month);
      periodLabel = `Month ${month} ${year}`;
      console.log(`📅 Using month range: ${periodLabel}`);
    } else if (quarter) {
      // Quarter selection
      dates = getQuarterDates(year, quarter);
      periodLabel = `${quarter} ${year}`;
      console.log(`📅 Using quarter range: ${periodLabel}`);
    } else {
      // Default to Q4
      dates = getQuarterDates(year, 'Q4');
      periodLabel = `Q4 ${year}`;
      console.log(`📅 Defaulting to Q4 ${year}`);
    }

    if (!dates) {
      console.error('❌ Invalid date range');
      return res.status(400).json({ success: false, error: 'Invalid date range' });
    }

    let { start: startDate, end: endDate } = dates;

    // Only count up to yesterday's date if we're currently in this period
    // (People typically haven't entered time for today yet)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(23, 59, 59, 999);

    // If today is within the period, use yesterday as the end date
    if (today >= startDate && today <= endDate) {
      endDate = yesterday;
      console.log(`📅 Date range: ${startDate.toISOString()} to ${endDate.toISOString()} (adjusted to yesterday)`);
    } else {
      console.log(`📅 Date range: ${startDate.toISOString()} to ${endDate.toISOString()}`);
    }

    console.log(`Fetching details for ${name} - ${periodLabel}`);

    // Get consultant info
    const [consultantInfo] = await pool.query(
      `SELECT * FROM Consultant_Activity WHERE consultant_name = ? AND is_active = 1`,
      [name]
    );

    if (consultantInfo.length === 0) {
      return res.status(404).json({ success: false, error: 'Consultant not found' });
    }

    // Get only data within the quarter date range for better performance
    const [allTickets] = await pool.query(
      `SELECT * FROM All_tickets WHERE Updated_at >= ? AND Updated_at <= ?`,
      [startDate, endDate]
    );

    const [allTasks] = await pool.query(
      `SELECT * FROM Mavenlink_Tasks WHERE updated_at >= ? AND updated_at <= ?`,
      [startDate, endDate]
    );

    // Get ALL billable time entries (not filtered by date)
    // We need this because items completed in the quarter may have time billed in previous periods
    const [allBillableTimeEntries] = await pool.query(
      `SELECT * FROM Mavenlink_Time_Entries WHERE billable = 'Yes'`
    );

    // Get time entries specifically within the quarter (for quarterly billable hours calculation)
    const [quarterlyTimeEntries] = await pool.query(
      `SELECT * FROM Mavenlink_Time_Entries
       WHERE billable = 'Yes'
       AND date_performed >= ? AND date_performed <= ?`,
      [startDate, endDate]
    );

    // Get non-billable time entries for the quarter
    // Simplified query - rely on user_name being populated in most entries
    const [nonBillableTimeEntries] = await pool.query(`
      SELECT *
      FROM Mavenlink_Time_Entries
      WHERE (billable != 'Yes' OR billable IS NULL)
      AND date_performed >= ? AND date_performed <= ?
      AND user_name IS NOT NULL AND user_name != ''
    `, [startDate, endDate]);

    // Calculate ALL billable hours this quarter (from date-filtered quarterly entries)
    const quarterlyBillableHours = quarterlyTimeEntries
      .filter(te => te.user_name === name)
      .reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

    // Calculate ALL non-billable hours this quarter (EXCLUDING PTO, already filtered by date in SQL)
    const quarterlyNonBillableHours = nonBillableTimeEntries
      .filter(te => te.user_name === name && te.project_name !== 'zzNon-billable | Vacation, Sick, Personal Time [PTO]')
      .reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

    // Get non-billable time entries for this consultant in this quarter
    const consultantNonBillableEntries = nonBillableTimeEntries.filter(te => te.user_name === name);

    // Get all valid closed tickets in the quarter
    const validClosedTickets = allTickets.filter(t => {
      if (t.Status !== 'Closed') return false;
      if (!t['Hours Estimate'] || t['Hours Estimate'].trim() === '' || parseFloat(t['Hours Estimate']) <= 0) return false;
      if (!t.Type || t.Type.trim() === '') return false;
      if (!t.Updated_at) return false;
      const updated = new Date(t.Updated_at);
      return updated >= startDate && updated <= endDate;
    });

    // Pre-index ALL billable time entries by ticket for better performance
    // Using allBillableTimeEntries (not date-filtered) to capture ALL hours ever billed to completed items
    const timeEntriesByTicket = {};
    allBillableTimeEntries.forEach(te => {
      if (te.notes) {
        validClosedTickets.forEach(ticket => {
          // Convert Ticket_id to string for comparison (in case it's stored as number)
          const ticketIdStr = String(ticket.Ticket_id);
          if (te.notes.includes(ticketIdStr)) {
            if (!timeEntriesByTicket[ticketIdStr]) {
              timeEntriesByTicket[ticketIdStr] = [];
            }
            timeEntriesByTicket[ticketIdStr].push(te);
          }
        });
      }
    });

    // Calculate proportional ticket credit (same as main endpoint)
    const ticketsWithCredit = [];
    let ticketsCompletedCredit = 0;
    let ticketHours = 0;

    validClosedTickets.forEach(ticket => {
      // Use pre-indexed time entries for this ticket
      const ticketNum = String(ticket.Ticket_id);
      const ticketTimeEntries = timeEntriesByTicket[ticketNum] || [];

      const totalTicketHours = ticketTimeEntries.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

      // Get this consultant's time entries for this ticket
      const consultantTicketTime = ticketTimeEntries.filter(te => te.user_name === name);
      const consultantTicketHours = consultantTicketTime.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

      // Only include if they actually billed hours to this ticket
      if (consultantTicketHours > 0 && totalTicketHours > 0) {
        const proportion = consultantTicketHours / totalTicketHours;
        ticketsCompletedCredit += proportion;
        ticketHours += consultantTicketHours;

        // Add ticket with credit percentage for display
        ticketsWithCredit.push({
          ...ticket,
          credit_percentage: (proportion * 100).toFixed(1),
          consultant_hours: consultantTicketHours.toFixed(2),
          total_hours: totalTicketHours.toFixed(2)
        });
      }
    });

    // Get all valid completed tasks in the quarter (for proportional calculation)
    const validCompletedTasks = allTasks.filter(t => {
      if (!t.Status || t.Status.toLowerCase() !== 'completed') return false;
      if (!t['Task Est. Hours'] || t['Task Est. Hours'].trim() === '' || parseFloat(t['Task Est. Hours']) <= 0) return false;
      if (!t.Start_Date || t.Start_Date.trim() === '') return false;
      if (!t.Due_Date || t.Due_Date.trim() === '') return false;
      if (!t.Domain || t.Domain.trim() === '') return false;
      if (!t.updated_at) return false;
      const updated = new Date(t.updated_at);
      return updated >= startDate && updated <= endDate;
    });

    // Pre-index ALL billable time entries by task for better performance
    // Using allBillableTimeEntries (not date-filtered) to capture ALL hours ever billed to completed items
    const timeEntriesByTask = {};
    allBillableTimeEntries.forEach(te => {
      if (te.task_id) {
        if (!timeEntriesByTask[te.task_id]) {
          timeEntriesByTask[te.task_id] = [];
        }
        timeEntriesByTask[te.task_id].push(te);
      }
    });

    // Calculate proportional task credit and get tasks this consultant worked on
    const tasksWithCredit = [];
    let tasksCompletedCredit = 0;
    let taskHours = 0;

    validCompletedTasks.forEach(task => {
      // Use pre-indexed time entries for this task
      const taskTimeEntries = timeEntriesByTask[task.Task_id] || [];
      const totalTaskHours = taskTimeEntries.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

      // Get this consultant's time entries for this task
      const consultantTaskTime = taskTimeEntries.filter(te => te.user_name === name);
      const consultantTaskHours = consultantTaskTime.reduce((sum, te) => sum + parseFloat(te.hours || 0), 0);

      // Only include if they actually billed hours to this task
      if (consultantTaskHours > 0 && totalTaskHours > 0) {
        const proportion = consultantTaskHours / totalTaskHours;
        tasksCompletedCredit += proportion;
        taskHours += consultantTaskHours;

        // Add task with credit percentage for display
        tasksWithCredit.push({
          ...task,
          credit_percentage: (proportion * 100).toFixed(1),
          consultant_hours: consultantTaskHours.toFixed(2),
          total_hours: totalTaskHours.toFixed(2)
        });
      }
    });

    // Get ALL time entries for tasks and tickets this consultant worked on
    // Using allBillableTimeEntries to show ALL hours ever billed (not just within the quarter)
    const taskTime = allBillableTimeEntries.filter(te =>
      tasksWithCredit.map(t => t.Task_id).includes(te.task_id) && te.user_name === name
    );

    const ticketTime = allBillableTimeEntries.filter(te => {
      if (!te.notes || te.user_name !== name) return false;
      return ticketsWithCredit.some(ticket => te.notes.includes(String(ticket.Ticket_id)));
    });

    const totalItems = ticketsCompletedCredit + tasksCompletedCredit;
    const totalHours = ticketHours + taskHours;

    // Performance scoring removed per user request

    const summary = {
      tickets_completed: parseFloat(ticketsCompletedCredit.toFixed(2)),
      tasks_completed: parseFloat(tasksCompletedCredit.toFixed(2)),
      total_items: parseFloat(totalItems.toFixed(2)),
      hours_billed_to_tickets: ticketHours.toFixed(2),
      hours_billed_to_tasks: taskHours.toFixed(2),
      hours_billed_to_completed_items: totalHours.toFixed(2),
      total_quarterly_billable_hours: quarterlyBillableHours.toFixed(2),
      total_quarterly_nonbillable_hours: quarterlyNonBillableHours.toFixed(2),
      avg_hours_per_ticket: ticketsCompletedCredit > 0 ? (ticketHours / ticketsCompletedCredit).toFixed(2) : '0.00',
      avg_hours_per_task: tasksCompletedCredit > 0 ? (taskHours / tasksCompletedCredit).toFixed(2) : '0.00',
      hours_per_item: totalItems > 0 ? (totalHours / totalItems).toFixed(2) : '0.00'
    };

    res.json({
      success: true,
      data: {
        consultant: consultantInfo[0],
        summary,
        tickets: ticketsWithCredit,
        tasks: tasksWithCredit,
        ticket_time_entries: ticketTime,
        task_time_entries: taskTime,
        nonbillable_time_entries: consultantNonBillableEntries,
        quarter: {
          year,
          quarter: quarter || null,
          month: month || null,
          period_label: periodLabel,
          start_date: startDate.toISOString().split('T')[0],
          end_date: endDate.toISOString().split('T')[0]
        }
      }
    });

  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Ticket Proportional Allocation Module
 *
 * This module implements proportional allocation of ticket hours across time horizons
 * based on Created_at (start date) and ETC Date (due date).
 *
 * Logic matches task allocation:
 * - Calculate working days in time horizon
 * - Calculate remaining task duration
 * - Allocate proportionally: (days in horizon / total remaining days) * hours_remaining
 */

/**
 * Helper function to parse date string in local timezone (avoids UTC offset issues)
 */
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

/**
 * Calculate working days between two dates (Monday-Friday only, no holidays yet)
 */
function getWorkingDays(startDate, endDate) {
  if (!startDate || !endDate) return 0;
  const start = parseLocalDate(startDate);
  const end = parseLocalDate(endDate);
  if (start > end) return 0;

  let workingDays = 0;
  const current = new Date(start);
  while (current <= end) {
    const dayOfWeek = current.getDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) workingDays++; // Not Saturday or Sunday
    current.setDate(current.getDate() + 1);
  }
  return workingDays;
}

/**
 * Fetch all open tickets with proportional allocation data
 * @param {Object} pool - MySQL connection pool
 * @param {Array} excludedTicketStatuses - Status values to exclude (use NOT IN)
 * @param {Array} includedTicketStatuses - Status values to include (use IN) - if provided, excludedTicketStatuses is ignored
 * @param {Date} today - Current date
 * @param {Date} horizonEndDate - End of time horizon
 * @returns {Promise<Array>} Array of tickets with allocation data
 */
async function fetchTicketsForProportionalAllocation(pool, excludedTicketStatuses, today, horizonEndDate, includedTicketStatuses = null) {
  const todayStr = today.toISOString().split('T')[0];
  const horizonEndStr = horizonEndDate.toISOString().split('T')[0];

  console.log(`🎫 Fetching tickets for proportional allocation (${todayStr} to ${horizonEndStr})...`);

  // Build status condition based on whether we're including or excluding
  let statusCondition, statusParams;
  if (includedTicketStatuses && includedTicketStatuses.length > 0) {
    // Unworkable Only: use IN clause
    const ticketStatusPlaceholders = includedTicketStatuses.map(() => '?').join(', ');
    statusCondition = `at.Status IN (${ticketStatusPlaceholders})`;
    statusParams = includedTicketStatuses;
  } else {
    // All Work or Workable Only: use NOT IN clause
    const ticketStatusPlaceholders = excludedTicketStatuses.map(() => '?').join(', ');
    statusCondition = `at.Status NOT IN (${ticketStatusPlaceholders})`;
    statusParams = excludedTicketStatuses;
  }

  const [tickets] = await pool.query(`
    SELECT
      at.Ticket_id,
      at.Subject,
      at.Agent as consultant_name,
      at.Type as domain,
      at.Created_at,
      at.\`ETC Date\` as etc_date,
      GREATEST(0, COALESCE(at.Hours_remaining, 0)) as hours_remaining,
      CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as hours_estimated,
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
  `, statusParams);

  console.log(`✅ Fetched ${tickets.length} tickets with dates and remaining hours`);
  return tickets;
}

/**
 * Apply proportional allocation to tickets across time horizon
 * Same logic as task allocation
 *
 * @param {Array} tickets - Tickets to allocate
 * @param {Date} today - Current date
 * @param {Date} horizonEndDate - End of time horizon
 * @param {Function} normalizeDomain - Function to normalize domain names
 * @param {Object} nameAliasesReverse - Name alias mapping
 * @returns {Object} { consultantTicketHours, consultantDomainTicketHours, ticketAllocationDetails }
 */
function allocateTicketsProportionally(tickets, today, horizonEndDate, normalizeDomain, nameAliasesReverse) {
  console.log(`🎫 Applying proportional allocation to ${tickets.length} tickets...`);

  const consultantTicketHours = {}; // consultant -> total ticket hours in horizon
  const consultantDomainTicketHours = {}; // consultant -> domain -> ticket hours
  const consultantRemainingHours = {}; // consultant -> total hours remaining (for proportional pool allocation)
  const domainRemainingHours = {}; // domain -> total hours remaining (for domain pool allocation)
  const ticketAllocationDetails = []; // For debugging/validation

  let ticketsAllocated = 0;
  let ticketsSkipped = 0;
  let totalHoursAllocated = 0;
  let totalRemainingHours = 0; // Track total hours remaining across all tickets

  for (const ticket of tickets) {
    // Apply name alias
    const consultant = nameAliasesReverse[ticket.consultant_name] || ticket.consultant_name;
    const domain = ticket.domain ? normalizeDomain(ticket.domain) : null;

    if (!consultant || !domain) {
      ticketsSkipped++;
      continue;
    }

    const ticketCreatedDate = parseLocalDate(ticket.Created_at);
    const ticketEtcDate = parseLocalDate(ticket.etc_date);
    const hoursRemaining = parseFloat(ticket.hours_remaining) || 0;
    const hoursEstimated = parseFloat(ticket.hours_estimated) || 0;

    if (hoursRemaining <= 0) {
      ticketsSkipped++;
      continue;
    }

    // Track hours remaining for this consultant (for pool allocation)
    // Only tickets with remaining work count toward their share
    if (!consultantRemainingHours[consultant]) {
      consultantRemainingHours[consultant] = 0;
    }
    consultantRemainingHours[consultant] += hoursRemaining;
    totalRemainingHours += hoursRemaining;

    // Track hours remaining for this domain (for domain pool allocation)
    if (!domainRemainingHours[domain]) {
      domainRemainingHours[domain] = 0;
    }
    domainRemainingHours[domain] += hoursRemaining;

    // SPECIAL CASE: If ETC date is before today (OVERDUE), allocate ALL hours to current time horizon
    let allocatedHours;
    let workingDaysInHorizon;
    let relevantTicketDuration;
    let proportion;
    let isOverdue = false;

    if (ticketEtcDate < today) {
      // Overdue ticket - all remaining hours go to current time horizon
      isOverdue = true;
      allocatedHours = hoursRemaining;
      workingDaysInHorizon = 0; // N/A for overdue
      relevantTicketDuration = 0; // N/A for overdue
      proportion = 1.0; // 100% allocation
      console.log(`   🔴 OVERDUE ticket ${ticket.Ticket_id}: ETC=${ticket.etc_date} (before today), allocating ALL ${hoursRemaining}h`);
    } else {
      // Calculate working days in horizon (same logic as tasks)
      // Start = later of (ticket created date, today)
      // End = earlier of (ETC date, horizon end)
      const horizonStartForTicket = ticketCreatedDate > today ? ticketCreatedDate : today;
      const horizonEndForTicket = ticketEtcDate < horizonEndDate ? ticketEtcDate : horizonEndDate;

      workingDaysInHorizon = getWorkingDays(horizonStartForTicket, horizonEndForTicket);

      if (workingDaysInHorizon <= 0) {
        ticketsSkipped++;
        continue;
      }

      // Calculate REMAINING ticket duration (matches task logic)
      if (ticketCreatedDate <= today) {
        // Ticket already exists - use REMAINING duration (today to ETC date)
        relevantTicketDuration = getWorkingDays(today, ticketEtcDate);
      } else {
        // Ticket created in future - use total duration
        relevantTicketDuration = getWorkingDays(ticketCreatedDate, ticketEtcDate);
      }

      if (relevantTicketDuration === 0) {
        ticketsSkipped++;
        continue;
      }

      // Calculate proportion and allocated hours (matches task logic exactly)
      proportion = workingDaysInHorizon / relevantTicketDuration;
      allocatedHours = Math.max(0, Math.round(hoursRemaining * proportion * 10) / 10);
      // Ensure allocated never exceeds remaining (can happen due to rounding)
      allocatedHours = Math.min(allocatedHours, hoursRemaining);
    }

    if (allocatedHours > 0) {
      // Add to consultant total
      if (!consultantTicketHours[consultant]) {
        consultantTicketHours[consultant] = 0;
      }
      consultantTicketHours[consultant] += allocatedHours;

      // Add to consultant-domain breakdown
      if (!consultantDomainTicketHours[consultant]) {
        consultantDomainTicketHours[consultant] = {};
      }
      if (!consultantDomainTicketHours[consultant][domain]) {
        consultantDomainTicketHours[consultant][domain] = 0;
      }
      consultantDomainTicketHours[consultant][domain] += allocatedHours;

      ticketsAllocated++;
      totalHoursAllocated += allocatedHours;

      // Store details for validation
      ticketAllocationDetails.push({
        ticketId: ticket.Ticket_id,
        consultant,
        domain,
        createdAt: ticket.Created_at,
        etcDate: ticket.etc_date,
        hoursRemaining,
        isOverdue,
        workingDaysInHorizon,
        relevantTicketDuration,
        proportion: proportion.toFixed(3),
        allocatedHours
      });

      // Log large allocations for debugging
      if (allocatedHours > 10) {
        console.log(`  📊 ${consultant} - ${domain}: Ticket #${ticket.Ticket_id} allocated ${allocatedHours.toFixed(1)}h ${isOverdue ? '(OVERDUE - 100%)' : `(${workingDaysInHorizon}/${relevantTicketDuration} days)`}, ${hoursRemaining}h remaining`);
      }
    } else {
      ticketsSkipped++;
    }
  }

  console.log(`✅ Ticket Proportional Allocation Complete:`);
  console.log(`   - Tickets allocated: ${ticketsAllocated}`);
  console.log(`   - Tickets skipped: ${ticketsSkipped}`);
  console.log(`   - Total hours allocated: ${totalHoursAllocated.toFixed(1)}h`);
  console.log(`   - Total hours remaining: ${totalRemainingHours.toFixed(1)}h`);
  console.log(`   - Consultants with tickets: ${Object.keys(consultantTicketHours).length}`);
  console.log(`   - Consultants with remaining hours: ${Object.keys(consultantRemainingHours).length}`);
  console.log(`   - Domains with remaining hours: ${Object.keys(domainRemainingHours).length}`);

  // Log domain remaining hours breakdown
  console.log('🔍 Domain hours remaining breakdown:');
  Object.keys(domainRemainingHours).sort().forEach(domain => {
    console.log(`   ${domain}: ${domainRemainingHours[domain].toFixed(1)}h remaining`);
  });

  return {
    consultantTicketHours,
    consultantDomainTicketHours,
    consultantRemainingHours, // consultant -> total hours remaining (for pool allocation)
    domainRemainingHours, // domain -> total hours remaining (for domain pool allocation)
    totalRemainingHours, // sum of all hours remaining
    ticketAllocationDetails
  };
}

module.exports = {
  getWorkingDays,
  fetchTicketsForProportionalAllocation,
  allocateTicketsProportionally
};

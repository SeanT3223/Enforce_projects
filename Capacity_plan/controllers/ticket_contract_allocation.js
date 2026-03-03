/**
 * Ticket Contract-Based Allocation Module
 *
 * NEW ALLOCATION LOGIC (replaces proportional allocation for VIP capacity):
 * 1. Use 100% of contracted hours from Clients_Table.Monthly_Hours for each 30-day period
 * 2. Allocate hours based on: Average Hours per Ticket Type × Open Ticket Count per Type/Domain
 *
 * Time Horizons:
 * - 0-30 days: 100% of contracted hours
 * - 31-60 days: 100% of contracted hours
 * - 61-90 days: 100% of contracted hours
 * - 90+ days: 100% of contracted hours
 *
 * Allocation Formula:
 * For each domain: (Avg Hours for Domain Ticket Type × Open Tickets in Domain) / Total Weighted Tickets × Contracted Hours
 */

/**
 * Fetch total contracted hours from Clients_Table
 * @param {Object} vipTrackingPool - VIP_Tracking database connection pool
 * @returns {Promise<Object>} { totalContractedHours, activeClientCount, clientBreakdown }
 */
async function getContractedHours(vipTrackingPool) {
  console.log('💰 Fetching contracted hours from Clients_Table...');

  try {
    const [clients] = await vipTrackingPool.query(`
      SELECT
        Client_Name,
        \`Group\` as business_group,
        Monthly_Hours,
        On_Hold
      FROM Clients_Table
      WHERE Monthly_Hours > 0
        AND (On_Hold IS NULL OR On_Hold = 0 OR On_Hold = '')
    `);

    let totalContractedHours = 0;
    const clientBreakdown = [];

    if (clients && clients.length > 0) {
      clients.forEach(client => {
        const hours = parseFloat(client.Monthly_Hours) || 0;
        totalContractedHours += hours;
        clientBreakdown.push({
          name: client.Client_Name,
          group: client.business_group,
          monthlyHours: hours
        });
      });
    }

    console.log(`✅ Total contracted hours: ${totalContractedHours}h from ${clients ? clients.length : 0} active clients`);

    return {
      totalContractedHours,
      activeClientCount: clients ? clients.length : 0,
      clientBreakdown
    };
  } catch (error) {
    console.error('❌ Error fetching contracted hours:', error.message);
    return {
      totalContractedHours: 0,
      activeClientCount: 0,
      clientBreakdown: [],
      error: error.message
    };
  }
}

/**
 * Fetch average hours per ticket type from Ticket_Type_Averages table
 * @param {Object} pool - Enforce_Analytics database connection pool
 * @returns {Promise<Object>} Map of ticket_type -> avg_hours_per_ticket
 */
async function getTicketTypeAverages(pool) {
  console.log('📊 Fetching ticket type averages...');

  try {
    const [averages] = await pool.query(`
      SELECT
        ticket_type,
        avg_hours_per_ticket,
        closed_ticket_count,
        total_hours_billed
      FROM Ticket_Type_Averages
      WHERE closed_ticket_count > 0
    `);

    const avgByType = {};
    averages.forEach(row => {
      avgByType[row.ticket_type] = {
        avgHours: parseFloat(row.avg_hours_per_ticket) || 0,
        closedCount: parseInt(row.closed_ticket_count) || 0,
        totalHours: parseFloat(row.total_hours_billed) || 0
      };
    });

    console.log(`✅ Got averages for ${Object.keys(avgByType).length} ticket types`);

    // Log the averages
    Object.entries(avgByType).forEach(([type, data]) => {
      console.log(`   ${type}: ${data.avgHours.toFixed(2)}h avg (from ${data.closedCount} tickets)`);
    });

    return avgByType;
  } catch (error) {
    console.error('⚠️ Error fetching ticket type averages (table may not exist):', error.message);
    console.log('⚠️ Returning empty averages - run sync_ticket_type_averages.py --apply first');
    return {};
  }
}

/**
 * Fetch open ticket counts by domain/type
 * @param {Object} pool - Enforce_Analytics database connection pool
 * @param {Array} excludedStatuses - Ticket statuses to exclude
 * @param {Array} includedStatuses - Ticket statuses to include (for unworkable filter)
 * @param {Function} normalizeDomain - Function to normalize domain names
 * @returns {Promise<Object>} Map of domain -> { count, tickets }
 */
async function getOpenTicketsByDomain(pool, excludedStatuses, includedStatuses, normalizeDomain) {
  console.log('🎫 Fetching open tickets by domain...');

  try {
    let statusCondition, statusParams;

    if (includedStatuses && includedStatuses.length > 0) {
      // Unworkable Only: use IN clause
      const placeholders = includedStatuses.map(() => '?').join(', ');
      statusCondition = `at.Status IN (${placeholders})`;
      statusParams = includedStatuses;
    } else {
      // All Work or Workable Only: use NOT IN clause
      const placeholders = excludedStatuses.map(() => '?').join(', ');
      statusCondition = `at.Status NOT IN (${placeholders})`;
      statusParams = excludedStatuses;
    }

    const [tickets] = await pool.query(`
      SELECT
        at.Ticket_id,
        at.Type as ticket_type,
        at.Agent as consultant_name,
        at.Status
      FROM All_tickets at
      INNER JOIN Consultant_Activity ca ON
        at.Agent COLLATE utf8mb4_0900_ai_ci = ca.consultant_name COLLATE utf8mb4_0900_ai_ci
      WHERE ${statusCondition}
        AND at.deleted_at IS NULL
        AND at.Type IS NOT NULL
        AND at.Type != ''
        AND at.Agent IS NOT NULL
        AND at.Agent != ''
    `, statusParams);

    // Group by normalized domain
    const domainData = {};
    let totalTickets = 0;

    if (tickets && tickets.length > 0) {
      tickets.forEach(ticket => {
        const domain = normalizeDomain(ticket.ticket_type);
        if (!domain) return;

        if (!domainData[domain]) {
          domainData[domain] = {
            count: 0,
            tickets: [],
            consultants: new Set()
          };
        }

        domainData[domain].count++;
        domainData[domain].tickets.push({
          id: ticket.Ticket_id,
          type: ticket.ticket_type,
          consultant: ticket.consultant_name
        });
        domainData[domain].consultants.add(ticket.consultant_name);
        totalTickets++;
      });
    }

    // Convert Sets to arrays for serialization
    Object.keys(domainData).forEach(domain => {
      domainData[domain].consultants = Array.from(domainData[domain].consultants);
    });

    console.log(`✅ Found ${totalTickets} open tickets across ${Object.keys(domainData).length} domains`);

    // Log breakdown
    Object.entries(domainData)
      .sort((a, b) => b[1].count - a[1].count)
      .forEach(([domain, data]) => {
        console.log(`   ${domain}: ${data.count} tickets (${data.consultants.length} consultants)`);
      });

    return domainData;
  } catch (error) {
    console.error('❌ Error fetching open tickets by domain:', error.message);
    return {};
  }
}

/**
 * Calculate contracted hours allocation by domain
 *
 * Formula: For each domain, calculate weighted allocation based on:
 *   (Avg Hours per Ticket Type × Open Ticket Count) / Total Weighted Tickets × Contracted Hours
 *
 * @param {number} contractedHours - Total monthly contracted hours
 * @param {Object} ticketTypeAverages - Map of ticket_type -> { avgHours, closedCount }
 * @param {Object} openTicketsByDomain - Map of domain -> { count, tickets }
 * @param {number} defaultAvgHours - Default average if no data exists for a type (default: 2.0)
 * @returns {Object} Allocation details
 */
function calculateContractAllocation(contractedHours, ticketTypeAverages, openTicketsByDomain, defaultAvgHours = 2.0) {
  console.log('\n📊 === CONTRACT-BASED ALLOCATION CALCULATION ===');
  console.log(`💰 Total contracted hours: ${contractedHours}h`);
  console.log(`📋 Default avg hours per ticket (if no data): ${defaultAvgHours}h`);

  const domainAllocations = {};
  let totalWeightedTickets = 0;

  // First pass: calculate weighted ticket count for each domain
  // Weight = Avg Hours per Ticket Type × Open Ticket Count
  Object.entries(openTicketsByDomain).forEach(([domain, data]) => {
    const avgData = ticketTypeAverages[domain];
    const avgHours = avgData ? avgData.avgHours : defaultAvgHours;
    const hasHistoricalData = !!avgData;

    const weightedCount = avgHours * data.count;
    totalWeightedTickets += weightedCount;

    domainAllocations[domain] = {
      openTicketCount: data.count,
      avgHoursPerTicket: avgHours,
      hasHistoricalData,
      weightedTicketCount: weightedCount,
      consultants: data.consultants,
      allocatedHours: 0, // Will be calculated in second pass
      percentageOfTotal: 0 // Will be calculated in second pass
    };
  });

  console.log(`📊 Total weighted tickets: ${totalWeightedTickets.toFixed(2)}`);

  // Second pass: calculate allocated hours for each domain
  if (totalWeightedTickets > 0) {
    Object.keys(domainAllocations).forEach(domain => {
      const allocation = domainAllocations[domain];
      const proportion = allocation.weightedTicketCount / totalWeightedTickets;
      allocation.allocatedHours = Math.round(contractedHours * proportion * 100) / 100;
      allocation.percentageOfTotal = Math.round(proportion * 10000) / 100; // Two decimal places
    });
  }

  // Calculate totals
  const totalAllocatedHours = Object.values(domainAllocations)
    .reduce((sum, d) => sum + d.allocatedHours, 0);

  console.log('\n📊 Domain Allocations:');
  Object.entries(domainAllocations)
    .sort((a, b) => b[1].allocatedHours - a[1].allocatedHours)
    .forEach(([domain, data]) => {
      const dataSource = data.hasHistoricalData ? '(historical)' : '(default)';
      console.log(`   ${domain}: ${data.allocatedHours.toFixed(1)}h (${data.percentageOfTotal.toFixed(1)}%) - ` +
        `${data.openTicketCount} tickets × ${data.avgHoursPerTicket.toFixed(2)}h avg ${dataSource}`);
    });

  console.log(`\n✅ Total allocated: ${totalAllocatedHours.toFixed(1)}h of ${contractedHours}h contracted`);

  return {
    contractedHours,
    totalWeightedTickets,
    totalAllocatedHours,
    defaultAvgHoursUsed: defaultAvgHours,
    domainAllocations,
    calculationMethod: 'contract_based_avg_hours'
  };
}

/**
 * Main function to calculate contract-based ticket allocation
 * This replaces the proportional allocation for VIP capacity planning
 *
 * @param {Object} pool - Enforce_Analytics database connection pool
 * @param {Object} vipTrackingPool - VIP_Tracking database connection pool
 * @param {Array} excludedTicketStatuses - Ticket statuses to exclude
 * @param {Array} includedTicketStatuses - Ticket statuses to include (for unworkable filter)
 * @param {Function} normalizeDomain - Function to normalize domain names
 * @param {number} timeHorizonDays - Days in time horizon (30, 60, 90, etc.)
 * @returns {Promise<Object>} Complete allocation data
 */
async function calculateContractBasedAllocation(
  pool,
  vipTrackingPool,
  excludedTicketStatuses,
  includedTicketStatuses,
  normalizeDomain,
  timeHorizonDays = 30
) {
  console.log('\n🔄 === CONTRACT-BASED ALLOCATION (NEW LOGIC) ===');
  console.log(`⏰ Time Horizon: ${timeHorizonDays} days`);

  // 1. Get total contracted hours
  const contractData = await getContractedHours(vipTrackingPool);

  // 2. Get average hours per ticket type
  const ticketTypeAverages = await getTicketTypeAverages(pool);

  // 3. Get open tickets by domain
  const openTicketsByDomain = await getOpenTicketsByDomain(
    pool,
    excludedTicketStatuses,
    includedTicketStatuses,
    normalizeDomain
  );

  // 4. Calculate allocation
  // Each 30-day period gets 100% of contracted hours
  const periodsInHorizon = Math.ceil(timeHorizonDays / 30);
  console.log(`📅 Periods in horizon: ${periodsInHorizon} (${timeHorizonDays} days / 30)`);

  // For the current horizon, allocate contracted hours
  const allocation = calculateContractAllocation(
    contractData.totalContractedHours,
    ticketTypeAverages,
    openTicketsByDomain
  );

  // Build time horizon breakdown (each period gets same allocation)
  const timeHorizonBreakdown = [];
  for (let i = 0; i < 4; i++) {
    const periodStart = i * 30;
    const periodEnd = (i + 1) * 30;
    const isWithinHorizon = periodStart < timeHorizonDays;

    timeHorizonBreakdown.push({
      period: `${periodStart}-${periodEnd}d`,
      contractedHours: contractData.totalContractedHours,
      isActive: isWithinHorizon,
      domainAllocations: isWithinHorizon ? { ...allocation.domainAllocations } : null
    });
  }

  return {
    success: true,
    method: 'contract_based_allocation',
    description: 'Allocates contracted hours based on (Avg Hours per Ticket Type × Open Ticket Count)',
    timeHorizonDays,
    contractData,
    ticketTypeAverages,
    openTicketsByDomain,
    allocation,
    timeHorizonBreakdown,
    calculatedAt: new Date().toISOString()
  };
}

/**
 * Get allocation data formatted for domain breakdown display
 * @param {Object} allocationResult - Result from calculateContractBasedAllocation
 * @returns {Array} Array of domain objects with allocation data
 */
function formatDomainBreakdown(allocationResult) {
  const { allocation, contractData } = allocationResult;
  const domains = [];

  Object.entries(allocation.domainAllocations).forEach(([domain, data]) => {
    domains.push({
      domain,
      openTicketCount: data.openTicketCount,
      avgHoursPerTicket: data.avgHoursPerTicket,
      hasHistoricalData: data.hasHistoricalData,
      weightedTicketCount: data.weightedTicketCount,
      allocatedHours: data.allocatedHours,
      percentageOfTotal: data.percentageOfTotal,
      consultants: data.consultants,
      // Additional context
      totalContractedHours: contractData.totalContractedHours,
      calculationFormula: `${data.openTicketCount} tickets × ${data.avgHoursPerTicket.toFixed(2)}h avg = ${data.weightedTicketCount.toFixed(2)} weighted`
    });
  });

  // Sort by allocated hours descending
  domains.sort((a, b) => b.allocatedHours - a.allocatedHours);

  return domains;
}

module.exports = {
  getContractedHours,
  getTicketTypeAverages,
  getOpenTicketsByDomain,
  calculateContractAllocation,
  calculateContractBasedAllocation,
  formatDomainBreakdown
};

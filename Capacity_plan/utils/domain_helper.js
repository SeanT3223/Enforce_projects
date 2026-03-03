/**
 * Domain Helper Functions
 *
 * Provides centralized domain detection and normalization logic using:
 * 1. Mavenlink_Tasks.Domain (from Kantata)
 * 2. All_tickets.Domain (from Freshdesk with subdomain mapping)
 * 3. Task name pattern matching (VIP projects)
 * 4. Consultant_Activity table (consultant_name → fallback domain)
 */

// Define the 10 primary domains
const PRIMARY_DOMAINS = [
  'Integrations', 'WFM', 'Payroll', 'Data', 'Reporting',
  'Benefits', 'Talent', 'Project Management', 'Core HR', 'General Ledger'
];

/**
 * Normalize domain to ensure it matches one of the 10 primary domains
 */
function normalizeDomain(domain) {
  if (!domain) return 'Unassigned';

  // Check if already a primary domain (case-insensitive)
  const matchedDomain = PRIMARY_DOMAINS.find(pd =>
    pd.toLowerCase() === domain.toLowerCase()
  );

  if (matchedDomain) return matchedDomain;

  // Handle legacy/alternate names
  const legacyMapping = {
    'GL': 'General Ledger',
    'Carrier Feeds': 'Integrations',
    'Carrier Feed': 'Integrations'
  };

  return legacyMapping[domain] || domain;
}

/**
 * Get domain from VIP task name using simple pattern matching
 * VIP tasks often have domain name in the task title (e.g., "Payroll - Tax Setup")
 */
function getDomainFromTaskName(taskName) {
  if (!taskName) return null;

  // Check if task name contains any primary domain keyword
  const taskLower = taskName.toLowerCase();

  for (const domain of PRIMARY_DOMAINS) {
    if (taskLower.includes(domain.toLowerCase())) {
      return domain;
    }
  }

  // Check for common variations
  if (taskLower.includes('integration')) return 'Integrations';
  if (taskLower.includes('benefit')) return 'Benefits';
  if (taskLower.includes('hr') && !taskLower.includes('payroll')) return 'Core HR';
  if (taskLower.includes('gl') || taskLower.includes('general ledger')) return 'General Ledger';

  return null;
}

/**
 * Get domain for a time entry (4-tier priority system)
 * Priority 1: Kantata Mavenlink_Tasks.Domain field (most accurate, but only 15% coverage)
 * Priority 2: Freshdesk All_tickets.Type field (mapped primary domain, ~90% coverage)
 * Priority 3: Task name pattern matching (for VIP projects)
 * Priority 4: Consultant primary domain (fallback)
 */
async function getDomainForTimeEntry(pool, timeEntry) {
  let domain = null;

  // Priority 1: Try to get domain from Kantata task (Mavenlink_Tasks.Domain)
  if (timeEntry.task_id) {
    const [kantataTask] = await pool.query(
      'SELECT Domain FROM Mavenlink_Tasks WHERE Task_id = ? AND Domain IS NOT NULL AND Domain != ""',
      [timeEntry.task_id]
    );
    if (kantataTask.length > 0) {
      domain = kantataTask[0].Domain;
    }
  }

  // Priority 2: If no Kantata domain, try Freshdesk ticket domain (if this is ticket work)
  if (!domain && timeEntry.ticket_id) {
    const [ticket] = await pool.query(
      'SELECT Type FROM All_tickets WHERE Ticket_id = ? AND Type IS NOT NULL AND Type != ""',
      [timeEntry.ticket_id]
    );
    if (ticket.length > 0) {
      domain = ticket[0].Type;
    }
  }

  // Priority 3: Try VIP task name pattern matching
  if (!domain) {
    domain = getDomainFromTaskName(timeEntry.task_name);
  }

  // Priority 4: Get from consultant's primary domain
  if (!domain && timeEntry.user_name) {
    const [consultant] = await pool.query(
      'SELECT domain FROM Consultant_Activity WHERE consultant_name = ? AND is_active = 1',
      [timeEntry.user_name]
    );
    if (consultant.length > 0) {
      domain = consultant[0].domain;
    }
  }

  // Normalize the domain
  domain = normalizeDomain(domain);

  return domain;
}

/**
 * Batch process time entries to get domains (optimized for multiple entries)
 * Uses 4-tier priority system with bulk lookups for performance
 */
async function getDomainsForTimeEntries(pool, timeEntries) {
  // Priority 1: Get all unique task IDs and load Kantata task domains in bulk
  const taskIds = [...new Set(timeEntries.map(e => e.task_id).filter(Boolean))];
  const kantataTaskDomains = {};
  if (taskIds.length > 0) {
    const placeholders = taskIds.map(() => '?').join(',');
    const [kantataTasks] = await pool.query(
      `SELECT Task_id, Domain FROM Mavenlink_Tasks WHERE Task_id IN (${placeholders}) AND Domain IS NOT NULL AND Domain != ''`,
      taskIds
    );
    kantataTasks.forEach(t => {
      kantataTaskDomains[t.Task_id] = t.Domain;
    });
  }

  // Priority 2: Get all unique ticket IDs and load Freshdesk ticket domains in bulk
  const ticketIds = [...new Set(timeEntries.map(e => e.ticket_id).filter(Boolean))];
  const ticketDomains = {};
  if (ticketIds.length > 0) {
    const placeholders = ticketIds.map(() => '?').join(',');
    const [tickets] = await pool.query(
      `SELECT Ticket_id, Domain FROM All_tickets WHERE Ticket_id IN (${placeholders}) AND Domain IS NOT NULL AND Domain != ''`,
      ticketIds
    );
    tickets.forEach(t => {
      ticketDomains[t.Ticket_id] = t.Domain;
    });
  }

  // Priority 4: Get all unique consultant names and load consultant domains in bulk
  const consultantNames = [...new Set(timeEntries.map(e => e.user_name).filter(Boolean))];
  const consultantDomains = {};
  if (consultantNames.length > 0) {
    const placeholders = consultantNames.map(() => '?').join(',');
    const [consultants] = await pool.query(
      `SELECT consultant_name, domain FROM Consultant_Activity WHERE consultant_name IN (${placeholders}) AND is_active = 1`,
      consultantNames
    );
    consultants.forEach(c => {
      consultantDomains[c.consultant_name] = c.domain;
    });
  }

  // Process each time entry with 4-tier priority
  return timeEntries.map(timeEntry => {
    let domain = null;

    // Priority 1: Kantata task domain
    if (timeEntry.task_id) {
      domain = kantataTaskDomains[timeEntry.task_id];
    }

    // Priority 2: Freshdesk ticket domain
    if (!domain && timeEntry.ticket_id) {
      domain = ticketDomains[timeEntry.ticket_id];
    }

    // Priority 3: VIP task name pattern
    if (!domain) {
      domain = getDomainFromTaskName(timeEntry.task_name);
    }

    // Priority 4: Consultant domain
    if (!domain) {
      domain = consultantDomains[timeEntry.user_name];
    }

    // Normalize
    domain = normalizeDomain(domain);

    return {
      ...timeEntry,
      domain
    };
  });
}

/**
 * Get all active domains (returns the 10 primary domains)
 */
async function getAllActiveDomains(pool) {
  return PRIMARY_DOMAINS;
}

/**
 * Test domain detection (for debugging)
 */
async function testDomainDetection(pool, testCases) {
  console.log('\n🔍 Testing Domain Detection (4-Tier Priority System)...\n');
  console.log('Task Name'.padEnd(40) + 'Ticket ID'.padEnd(12) + 'Consultant'.padEnd(25) + 'Domain');
  console.log('='.repeat(100));

  for (const testCase of testCases) {
    const domain = await getDomainForTimeEntry(pool, testCase);
    console.log(
      (testCase.task_name || 'NULL').substring(0, 39).padEnd(40) +
      (testCase.ticket_id || 'N/A').toString().substring(0, 11).padEnd(12) +
      (testCase.user_name || 'NULL').substring(0, 24).padEnd(25) +
      domain
    );
  }
}

module.exports = {
  PRIMARY_DOMAINS,
  normalizeDomain,
  getDomainFromTaskName,
  getDomainForTimeEntry,
  getDomainsForTimeEntries,
  getAllActiveDomains,
  testDomainDetection
};

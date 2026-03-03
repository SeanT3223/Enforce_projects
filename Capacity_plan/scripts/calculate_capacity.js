/**
 * Bottom-Up Capacity Calculation System
 *
 * Philosophy: Start from individual work items assigned to consultants,
 * roll up to domains, then to company-wide capacity.
 *
 * This is a DYNAMIC system - it looks at current assignments, not historical predictions.
 */

const mysql = require('mysql2/promise');
require('dotenv').config();

const DB_CONFIG = {
    host: 'YOUR_DB_HOST',
    user: 'YOUR_DB_USER',
    password: 'YOUR_DB_PASSWORD',
    database: 'Enforce_Analytics',
    timezone: '+00:00'
};

// Time buckets for capacity planning
const TIME_BUCKETS = {
    IMMEDIATE: '0-30days',
    NEAR_TERM: '31-60days',
    QUARTERLY: '61-90days',
    FUTURE: '90+days'
};

/**
 * Get time bucket based on due date
 */
function getTimeBucket(dueDate) {
    if (!dueDate) return TIME_BUCKETS.FUTURE;

    const today = new Date();
    const due = new Date(dueDate);
    const daysUntilDue = Math.floor((due - today) / (1000 * 60 * 60 * 24));

    if (daysUntilDue <= 30) return TIME_BUCKETS.IMMEDIATE;
    if (daysUntilDue <= 60) return TIME_BUCKETS.NEAR_TERM;
    if (daysUntilDue <= 90) return TIME_BUCKETS.QUARTERLY;
    return TIME_BUCKETS.FUTURE;
}

/**
 * Extract all work items (tickets + tasks) with remaining hours
 */
async function extractWorkItems(connection) {
    console.log('\n=== Extracting Work Items ===\n');

    const workItems = [];

    // 1. TASKS - Open tasks with remaining hours
    console.log('Fetching open tasks...');
    const [tasks] = await connection.query(`
        SELECT
            Task_id as item_id,
            Task_title as title,
            Owner as consultant,
            Domain as domain,
            \`Task Est. Hours\` as estimated_hours,
            \`Billable hours\` as billable_hours,
            Start_Date as start_date,
            Due_Date as due_date,
            Status,
            updated_at
        FROM Mavenlink_Tasks
        WHERE Status NOT IN ('completed', 'archived')
        AND Owner IS NOT NULL
        AND Owner != ''
    `);

    console.log(`Found ${tasks.length} open tasks`);

    for (const task of tasks) {
        const estimated = parseFloat(task.estimated_hours) || 0;
        const billable = parseFloat(task.billable_hours) || 0;
        const remaining = Math.max(0, estimated - billable);

        if (remaining > 0) {
            // Handle multiple owners (split hours evenly)
            const owners = task.consultant.split(',').map(o => o.trim()).filter(o => o);
            const hoursPerOwner = remaining / owners.length;

            for (const owner of owners) {
                workItems.push({
                    item_type: 'task',
                    item_id: task.item_id,
                    title: task.title,
                    consultant_name: owner,
                    domain: task.domain || 'General',
                    hours_remaining: hoursPerOwner,
                    due_date: task.due_date,
                    time_bucket: getTimeBucket(task.due_date),
                    source: 'Mavenlink_Tasks'
                });
            }
        }
    }

    // 2. TICKETS - Use historical patterns, NOT open tickets
    // Ticket work is speculative and client-driven, so we use 3-month average per consultant
    console.log('Calculating ticket work from historical patterns (3-month average)...');

    const threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

    const [consultantTicketHistory] = await connection.query(`
        SELECT
            user_name as consultant,
            SUM(hours) / 3 as avg_monthly_hours
        FROM Mavenlink_Time_Entries
        WHERE project_name LIKE '%VIP%'
           OR project_name LIKE '%TAM%'
           OR project_name LIKE '%MAS%'
           OR project_name LIKE '%Managed Admin%'
        AND date_performed >= ?
        GROUP BY user_name
        HAVING avg_monthly_hours > 0
    `, [threeMonthsAgo.toISOString().split('T')[0]]);

    console.log(`Found ${consultantTicketHistory.length} consultants with ticket work history`);

    // Get domain allocation from Consultant_Activity to assign ticket hours to correct domain
    const [consultantDomains] = await connection.query(`
        SELECT consultant_name, domain
        FROM Consultant_Activity
        WHERE is_active = TRUE
    `);

    const domainMap = {};
    consultantDomains.forEach(c => {
        domainMap[c.consultant_name] = c.domain;
    });

    for (const record of consultantTicketHistory) {
        const avgMonthlyHours = parseFloat(record.avg_monthly_hours) || 0;
        // For 30-day period, use the monthly average
        const expectedHours = avgMonthlyHours;

        if (expectedHours > 0) {
            workItems.push({
                item_type: 'ticket',
                item_id: 'VIP_FORECAST',
                title: 'VIP/TAM/MAS Support (Expected)',
                consultant_name: record.consultant,
                domain: domainMap[record.consultant] || 'General',
                hours_remaining: expectedHours,
                due_date: null,
                time_bucket: TIME_BUCKETS.IMMEDIATE,
                source: 'Historical_Pattern'
            });
        }
    }

    console.log(`\nTotal work items extracted: ${workItems.length}`);
    console.log(`  - Tasks: ${workItems.filter(w => w.item_type === 'task').length}`);
    console.log(`  - Tickets: ${workItems.filter(w => w.item_type === 'ticket').length}`);

    return workItems;
}

/**
 * Calculate consultant capacity (available hours)
 */
async function calculateConsultantCapacity(connection, consultantName, startDate, endDate) {
    // Calculate working days in period (excluding weekends)
    const start = new Date(startDate);
    const end = new Date(endDate);
    let workingDays = 0;

    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const dayOfWeek = d.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Not Sunday or Saturday
            workingDays++;
        }
    }

    // Base capacity: working days × 8 hours × 100% availability
    const baseCapacity = workingDays * 8 * 1.00;

    // Subtract PTO hours
    const [ptoRecords] = await connection.query(`
        SELECT SUM(hours) as pto_hours
        FROM PTO_Calendar
        WHERE consultant_name = ?
        AND pto_date BETWEEN ? AND ?
    `, [consultantName, startDate, endDate]);

    const ptoHours = parseFloat(ptoRecords[0]?.pto_hours) || 0;

    // Subtract company holidays (8 hours per holiday)
    const [holidays] = await connection.query(`
        SELECT COUNT(*) as holiday_count
        FROM Company_Holidays
        WHERE holiday_date BETWEEN ? AND ?
    `, [startDate, endDate]);

    const holidayHours = (holidays[0]?.holiday_count || 0) * 8;

    const availableCapacity = baseCapacity - ptoHours - holidayHours;

    return {
        working_days: workingDays,
        base_capacity: baseCapacity,
        pto_hours: ptoHours,
        holiday_hours: holidayHours,
        available_capacity: Math.max(0, availableCapacity)
    };
}

/**
 * Build consultant-level capacity data
 */
async function buildConsultantCapacity(connection, workItems) {
    console.log('\n=== Building Consultant-Level Capacity ===\n');

    // Get active consultants from Consultant_Activity
    const [consultants] = await connection.query(`
        SELECT consultant_name, domain
        FROM Consultant_Activity
        WHERE is_active = TRUE
        ORDER BY consultant_name
    `);

    console.log(`Processing ${consultants.length} active consultants...`);

    const consultantData = [];

    // Calculate for next 30 days (immediate capacity)
    const today = new Date();
    const next30Days = new Date(today);
    next30Days.setDate(next30Days.getDate() + 30);

    for (const consultant of consultants) {
        const name = consultant.consultant_name;

        // Calculate capacity
        const capacity = await calculateConsultantCapacity(
            connection,
            name,
            today.toISOString().split('T')[0],
            next30Days.toISOString().split('T')[0]
        );

        // Get work items for this consultant - ONLY next 30 days
        const consultantWork = workItems.filter(w => {
            if (w.consultant_name !== name) return false;

            // For tasks: only include if due within 30 days OR no due date
            if (w.item_type === 'task' && w.due_date) {
                const due = new Date(w.due_date);
                const daysUntilDue = Math.floor((due - today) / (1000 * 60 * 60 * 24));
                if (daysUntilDue > 30 || daysUntilDue < 0) return false; // Exclude future or past due
            }

            // For tickets: always include (considered immediate)
            return true;
        });

        // Group by domain
        const workByDomain = {};
        let totalCommitted = 0;

        for (const item of consultantWork) {
            if (!workByDomain[item.domain]) {
                workByDomain[item.domain] = {
                    domain: item.domain,
                    hours: 0,
                    tickets: 0,
                    tasks: 0
                };
            }

            workByDomain[item.domain].hours += item.hours_remaining;
            workByDomain[item.domain][item.item_type === 'ticket' ? 'tickets' : 'tasks']++;
            totalCommitted += item.hours_remaining;
        }

        const availableHours = capacity.available_capacity - totalCommitted;
        const utilization = capacity.available_capacity > 0
            ? (totalCommitted / capacity.available_capacity * 100)
            : 0;

        consultantData.push({
            consultant_name: name,
            primary_domain: consultant.domain,
            capacity: capacity,
            committed_hours: totalCommitted,
            available_hours: availableHours,
            utilization_pct: utilization,
            work_by_domain: Object.values(workByDomain),
            work_items: consultantWork
        });

        // Log consultant summary
        const status = utilization >= 90 ? '🔴' : utilization >= 70 ? '🟡' : '🟢';
        console.log(`${status} ${name}: ${totalCommitted.toFixed(1)}h committed / ${capacity.available_capacity.toFixed(1)}h capacity (${utilization.toFixed(1)}%)`);
    }

    return consultantData;
}

/**
 * Roll up to domain-level capacity
 */
function buildDomainCapacity(consultantData) {
    console.log('\n=== Building Domain-Level Capacity ===\n');

    const domainMap = {};

    for (const consultant of consultantData) {
        // Process each domain this consultant works in
        for (const domainWork of consultant.work_by_domain) {
            const domain = domainWork.domain;

            if (!domainMap[domain]) {
                domainMap[domain] = {
                    domain: domain,
                    consultants: [],
                    total_committed: 0,
                    total_capacity: 0,
                    ticket_hours: 0,
                    task_hours: 0
                };
            }

            // Add this consultant's contribution to the domain
            const workPercentage = consultant.committed_hours > 0
                ? domainWork.hours / consultant.committed_hours
                : 0;

            const capacityContribution = consultant.capacity.available_capacity * workPercentage;

            domainMap[domain].consultants.push({
                name: consultant.consultant_name,
                committed: domainWork.hours,
                capacity_contribution: capacityContribution,
                percentage: workPercentage * 100
            });

            domainMap[domain].total_committed += domainWork.hours;
            domainMap[domain].total_capacity += capacityContribution;
        }
    }

    const domains = Object.values(domainMap).map(d => ({
        ...d,
        available_hours: d.total_capacity - d.total_committed,
        utilization_pct: d.total_capacity > 0 ? (d.total_committed / d.total_capacity * 100) : 0
    }));

    // Sort by utilization descending
    domains.sort((a, b) => b.utilization_pct - a.utilization_pct);

    for (const domain of domains) {
        const status = domain.utilization_pct >= 90 ? '🔴' : domain.utilization_pct >= 70 ? '🟡' : '🟢';
        console.log(`${status} ${domain.domain}: ${domain.total_committed.toFixed(1)}h / ${domain.total_capacity.toFixed(1)}h (${domain.utilization_pct.toFixed(1)}%) - ${domain.consultants.length} consultants`);
    }

    return domains;
}

/**
 * Build company-wide capacity
 */
function buildCompanyCapacity(consultantData) {
    console.log('\n=== Building Company-Wide Capacity ===\n');

    const company = {
        total_consultants: consultantData.length,
        total_capacity: consultantData.reduce((sum, c) => sum + c.capacity.available_capacity, 0),
        total_committed: consultantData.reduce((sum, c) => sum + c.committed_hours, 0),
        total_pto: consultantData.reduce((sum, c) => sum + c.capacity.pto_hours, 0),
        total_holidays: consultantData.reduce((sum, c) => sum + c.capacity.holiday_hours, 0)
    };

    company.available_hours = company.total_capacity - company.total_committed;
    company.utilization_pct = company.total_capacity > 0
        ? (company.total_committed / company.total_capacity * 100)
        : 0;

    const status = company.utilization_pct >= 90 ? '🔴' : company.utilization_pct >= 70 ? '🟡' : '🟢';

    console.log(`${status} COMPANY TOTAL:`);
    console.log(`   Consultants: ${company.total_consultants}`);
    console.log(`   Capacity: ${company.total_capacity.toFixed(1)} hours`);
    console.log(`   Committed: ${company.total_committed.toFixed(1)} hours`);
    console.log(`   Available: ${company.available_hours.toFixed(1)} hours`);
    console.log(`   Utilization: ${company.utilization_pct.toFixed(1)}%`);
    console.log(`   PTO: ${company.total_pto.toFixed(1)} hours`);
    console.log(`   Holidays: ${company.total_holidays.toFixed(1)} hours`);

    return company;
}

/**
 * Main execution
 */
async function main() {
    console.log('========================================');
    console.log('Bottom-Up Capacity Calculation');
    console.log('========================================');

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // Step 1: Extract all work items
        const workItems = await extractWorkItems(connection);

        // Step 2: Build consultant-level capacity
        const consultantData = await buildConsultantCapacity(connection, workItems);

        // Step 3: Roll up to domain level
        const domainData = buildDomainCapacity(consultantData);

        // Step 4: Roll up to company level
        const companyData = buildCompanyCapacity(consultantData);

        // Return all data for API/UI
        const result = {
            timestamp: new Date().toISOString(),
            period: 'Next 30 Days',
            consultants: consultantData,
            domains: domainData,
            company: companyData,
            work_items: workItems
        };

        console.log('\n========================================');
        console.log('Calculation Complete!');
        console.log('========================================\n');

        // Save to JSON for inspection
        const fs = require('fs');
        fs.writeFileSync(
            './capacity_calculation_result.json',
            JSON.stringify(result, null, 2)
        );
        console.log('Results saved to capacity_calculation_result.json');

        return result;

    } finally {
        await connection.end();
    }
}

// Run if called directly
if (require.main === module) {
    main().catch(console.error);
}

module.exports = { main, extractWorkItems, buildConsultantCapacity, buildDomainCapacity, buildCompanyCapacity };

const express = require('express');
const mysql = require('mysql2/promise');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 5002;

// Database configuration
const dbConfig = {
    host: 'YOUR_DB_HOST',
    user: 'YOUR_DB_USER',
    password: 'YOUR_DB_PASSWORD',
    database: 'Enforce_Analytics'
};

// Serve static files
app.use(express.static('public'));

// API endpoint to get projects organized by business group with sponsor call information
app.get('/api/projects', async (req, res) => {
    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);

        // Check if new columns exist, if not use fallback query
        const [columns] = await connection.execute(`
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = 'Enforce_Analytics'
                AND TABLE_NAME = 'Project_hours'
                AND COLUMN_NAME IN ('business_group', 'last_sponsor_call', 'current_contract_start', 'current_contract_end')
        `);

        const hasNewColumns = columns.length === 4;

        let projects;
        if (hasNewColumns) {
            [projects] = await connection.execute(`
                SELECT
                    ph.Project_id,
                    ph.Project_name,
                    ph.business_group,
                    ph.Hours_billed,
                    ph.Hours_budget,
                    ph.total_tasks,
                    ph.completed_tasks,
                    ph.completion_percentage,
                    ph.start_date,
                    ph.end_date,
                    ph.last_sponsor_call,
                    ph.current_contract_start,
                    ph.current_contract_end,
                    ph.timeline_percentage,
                    ph.is_active
                FROM Project_hours ph
                WHERE (ph.is_archived IS NULL OR ph.is_archived = FALSE)
                    AND (ph.is_active IS NULL OR ph.is_active = TRUE)
                    AND ph.business_group NOT IN ('X-Ray', 'Independent Project')
                    AND (
                        -- Show if missing dates
                        (ph.business_group IN ('VIP', 'MAS') AND (ph.current_contract_start IS NULL OR ph.current_contract_end IS NULL))
                        OR (ph.business_group NOT IN ('VIP', 'MAS') AND (ph.start_date IS NULL OR ph.end_date IS NULL))
                        -- Show if duration >= 3 months (90 days)
                        OR (ph.business_group IN ('VIP', 'MAS') AND DATEDIFF(ph.current_contract_end, ph.current_contract_start) >= 90)
                        OR (ph.business_group NOT IN ('VIP', 'MAS') AND DATEDIFF(ph.end_date, ph.start_date) >= 90)
                    )
                ORDER BY ph.business_group, ph.Project_name
            `);
        } else {
            // Fallback query - get business group from Projects_By_BG view
            [projects] = await connection.execute(`
                SELECT
                    ph.Project_id,
                    ph.Project_name,
                    pbg.Business_Group as business_group,
                    ph.Hours_billed,
                    ph.Hours_budget,
                    ph.total_tasks,
                    ph.completed_tasks,
                    ph.completion_percentage,
                    ph.start_date,
                    ph.end_date,
                    NULL as last_sponsor_call,
                    NULL as current_contract_start,
                    NULL as current_contract_end,
                    ph.timeline_percentage,
                    ph.is_active
                FROM Project_hours ph
                LEFT JOIN Projects_By_BG pbg ON ph.Project_id = pbg.Project_id
                WHERE (ph.is_archived IS NULL OR ph.is_archived = FALSE)
                    AND (ph.is_active IS NULL OR ph.is_active = TRUE)
                    AND pbg.Business_Group NOT IN ('X-Ray', 'Independent Project')
                    AND (
                        -- Show if missing dates (can't determine duration)
                        ph.start_date IS NULL OR ph.end_date IS NULL
                        -- Show if duration >= 3 months (90 days)
                        OR DATEDIFF(ph.end_date, ph.start_date) >= 90
                    )
                ORDER BY pbg.Business_Group, ph.Project_name
            `);
        }

        // Calculate sponsor call due dates for each project
        const projectsWithSponsorInfo = projects.map(project => {
            let sponsorCallDueDate = null;
            let daysOverdue = null;
            let status = 'Unknown';

            // Determine which dates to use based on business group
            const isVIPorMAS = project.business_group === 'VIP' || project.business_group === 'MAS';

            if (isVIPorMAS) {
                // Use contract dates for VIP/MAS projects
                if (project.current_contract_start && project.current_contract_end) {
                    const startDate = new Date(project.current_contract_start);
                    const endDate = new Date(project.current_contract_end);
                    const midpoint = new Date(startDate.getTime() + (endDate.getTime() - startDate.getTime()) / 2);
                    sponsorCallDueDate = midpoint.toISOString().split('T')[0];
                }
            } else {
                // Use project dates for non-VIP/MAS projects
                if (project.start_date && project.end_date) {
                    const startDate = new Date(project.start_date);
                    const endDate = new Date(project.end_date);
                    const midpoint = new Date(startDate.getTime() + (endDate.getTime() - startDate.getTime()) / 2);
                    sponsorCallDueDate = midpoint.toISOString().split('T')[0];
                }
            }

            // Compare with last sponsor call date if available
            if (sponsorCallDueDate) {
                const dueDate = new Date(sponsorCallDueDate);
                const today = new Date();
                today.setHours(0, 0, 0, 0); // Reset time to midnight for accurate date comparison

                if (project.last_sponsor_call) {
                    const lastCall = new Date(project.last_sponsor_call);
                    lastCall.setHours(0, 0, 0, 0);

                    if (lastCall >= dueDate) {
                        status = 'Up to Date';
                        daysOverdue = 0;
                    } else {
                        const daysDiff = Math.floor((today - dueDate) / (1000 * 60 * 60 * 24));
                        if (daysDiff > 0) {
                            status = 'Overdue';
                            daysOverdue = daysDiff;
                        } else if (daysDiff > -30) {
                            status = 'Upcoming';
                            daysOverdue = daysDiff; // Negative value indicates days until due
                        } else {
                            status = 'Scheduled';
                            daysOverdue = daysDiff;
                        }
                    }
                } else {
                    // No last sponsor call recorded
                    const daysDiff = Math.floor((today - dueDate) / (1000 * 60 * 60 * 24));
                    if (daysDiff > 0) {
                        status = 'Overdue';
                        daysOverdue = daysDiff;
                    } else if (daysDiff > -30) {
                        status = 'Upcoming';
                        daysOverdue = daysDiff;
                    } else {
                        status = 'Scheduled';
                        daysOverdue = daysDiff;
                    }
                }
            }

            return {
                ...project,
                sponsor_call_due_date: sponsorCallDueDate,
                sponsor_call_status: status,
                days_overdue: daysOverdue,
                is_vip_mas: isVIPorMAS
            };
        });

        // Group projects by business group
        const projectsByBG = {};
        projectsWithSponsorInfo.forEach(project => {
            const bg = project.business_group || 'Unassigned';
            if (!projectsByBG[bg]) {
                projectsByBG[bg] = [];
            }
            projectsByBG[bg].push(project);
        });

        res.json(projectsByBG);
    } catch (error) {
        console.error('Error fetching sponsor projects:', error);
        res.status(500).json({ error: 'Failed to fetch sponsor projects' });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

// API endpoint to get summary statistics for sponsor calls
app.get('/api/summary', async (req, res) => {
    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);

        // Check if new columns exist
        const [columns] = await connection.execute(`
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = 'Enforce_Analytics'
                AND TABLE_NAME = 'Project_hours'
                AND COLUMN_NAME IN ('business_group', 'last_sponsor_call', 'current_contract_start', 'current_contract_end')
        `);

        const hasNewColumns = columns.length === 4;

        let projects;
        if (hasNewColumns) {
            [projects] = await connection.execute(`
                SELECT
                    ph.business_group,
                    ph.start_date,
                    ph.end_date,
                    ph.last_sponsor_call,
                    ph.current_contract_start,
                    ph.current_contract_end
                FROM Project_hours ph
                WHERE (ph.is_archived IS NULL OR ph.is_archived = FALSE)
                    AND (ph.is_active IS NULL OR ph.is_active = TRUE)
                    AND ph.business_group NOT IN ('X-Ray', 'Independent Project')
                    AND (
                        -- Show if missing dates
                        (ph.business_group IN ('VIP', 'MAS') AND (ph.current_contract_start IS NULL OR ph.current_contract_end IS NULL))
                        OR (ph.business_group NOT IN ('VIP', 'MAS') AND (ph.start_date IS NULL OR ph.end_date IS NULL))
                        -- Show if duration >= 3 months (90 days)
                        OR (ph.business_group IN ('VIP', 'MAS') AND DATEDIFF(ph.current_contract_end, ph.current_contract_start) >= 90)
                        OR (ph.business_group NOT IN ('VIP', 'MAS') AND DATEDIFF(ph.end_date, ph.start_date) >= 90)
                    )
            `);
        } else {
            // Fallback query - get business group from Projects_By_BG view
            [projects] = await connection.execute(`
                SELECT
                    pbg.Business_Group as business_group,
                    ph.start_date,
                    ph.end_date,
                    NULL as last_sponsor_call,
                    NULL as current_contract_start,
                    NULL as current_contract_end
                FROM Project_hours ph
                LEFT JOIN Projects_By_BG pbg ON ph.Project_id = pbg.Project_id
                WHERE (ph.is_archived IS NULL OR ph.is_archived = FALSE)
                    AND (ph.is_active IS NULL OR ph.is_active = TRUE)
                    AND pbg.Business_Group NOT IN ('X-Ray', 'Independent Project')
                    AND (
                        -- Show if missing dates (can't determine duration)
                        ph.start_date IS NULL OR ph.end_date IS NULL
                        -- Show if duration >= 3 months (90 days)
                        OR DATEDIFF(ph.end_date, ph.start_date) >= 90
                    )
            `);
        }

        const summary = {};

        projects.forEach(project => {
            const bg = project.business_group || 'Unassigned';
            if (!summary[bg]) {
                summary[bg] = {
                    total: 0,
                    overdue: 0,
                    upcoming: 0,
                    upToDate: 0,
                    noDate: 0
                };
            }

            summary[bg].total++;

            // Calculate if sponsor call is overdue
            const isVIPorMAS = bg === 'VIP' || bg === 'MAS';
            let sponsorCallDueDate = null;

            if (isVIPorMAS) {
                if (project.current_contract_start && project.current_contract_end) {
                    const startDate = new Date(project.current_contract_start);
                    const endDate = new Date(project.current_contract_end);
                    sponsorCallDueDate = new Date(startDate.getTime() + (endDate.getTime() - startDate.getTime()) / 2);
                }
            } else {
                if (project.start_date && project.end_date) {
                    const startDate = new Date(project.start_date);
                    const endDate = new Date(project.end_date);
                    sponsorCallDueDate = new Date(startDate.getTime() + (endDate.getTime() - startDate.getTime()) / 2);
                }
            }

            if (sponsorCallDueDate) {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                sponsorCallDueDate.setHours(0, 0, 0, 0);

                if (project.last_sponsor_call) {
                    const lastCall = new Date(project.last_sponsor_call);
                    lastCall.setHours(0, 0, 0, 0);

                    if (lastCall >= sponsorCallDueDate) {
                        summary[bg].upToDate++;
                    } else if (today > sponsorCallDueDate) {
                        summary[bg].overdue++;
                    } else {
                        summary[bg].upcoming++;
                    }
                } else {
                    if (today > sponsorCallDueDate) {
                        summary[bg].overdue++;
                    } else {
                        summary[bg].upcoming++;
                    }
                }
            } else {
                summary[bg].noDate++;
            }
        });

        res.json(summary);
    } catch (error) {
        console.error('Error fetching sponsor summary:', error);
        res.status(500).json({ error: 'Failed to fetch sponsor summary' });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

app.listen(PORT, () => {
    console.log(`Sponsor Meetings Dashboard running on http://localhost:${PORT}`);
});

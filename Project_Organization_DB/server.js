const express = require('express');
const mysql = require('mysql2/promise');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 5006;

// Database configuration
const dbConfig = {
    host: 'YOUR_DB_HOST',
    user: 'YOUR_DB_USER',
    password: 'YOUR_DB_PASSWORD',
    database: 'Enforce_Analytics'
};

// Serve static files
app.use(express.static('public'));

// API endpoint to get projects organized by business group
// Uses Project_hours directly instead of Projects_By_BG view for consistency with other dashboards
app.get('/api/projects', async (req, res) => {
    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);

        const [projects] = await connection.execute(`
            SELECT
                Project_id,
                Project_name,
                Hours_billed,
                Hours_budget,
                is_active,
                total_tasks,
                completed_tasks,
                completion_percentage,
                start_date,
                end_date,
                timeline_percentage,
                business_group AS Business_Group
            FROM Project_hours
            WHERE (is_archived IS NULL OR is_archived = FALSE)
              AND business_group IS NOT NULL
              AND business_group != ''
            ORDER BY business_group, Project_name
        `);

        // Group projects by business group
        const projectsByBG = {};
        projects.forEach(project => {
            const bg = project.Business_Group;
            if (!projectsByBG[bg]) {
                projectsByBG[bg] = [];
            }
            projectsByBG[bg].push(project);
        });

        res.json(projectsByBG);
    } catch (error) {
        console.error('Error fetching projects:', error);
        res.status(500).json({ error: 'Failed to fetch projects' });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

// API endpoint to get summary statistics
// Uses Project_hours directly - single source of truth for all project data
app.get('/api/summary', async (req, res) => {
    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);

        const [summary] = await connection.execute(`
            SELECT
                business_group AS Business_Group,
                COUNT(*) as project_count,
                ROUND(SUM(Hours_billed), 2) as total_hours_billed,
                ROUND(SUM(Hours_budget), 2) as total_hours_budget,
                ROUND(AVG(completion_percentage), 2) as avg_completion,
                SUM(total_tasks) as total_tasks,
                SUM(completed_tasks) as completed_tasks
            FROM Project_hours
            WHERE (is_archived IS NULL OR is_archived = FALSE)
              AND business_group IS NOT NULL
              AND business_group != ''
            GROUP BY business_group
            ORDER BY project_count DESC
        `);

        res.json(summary);
    } catch (error) {
        console.error('Error fetching summary:', error);
        res.status(500).json({ error: 'Failed to fetch summary' });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

app.listen(PORT, () => {
    console.log(`Project Organization Dashboard running on http://localhost:${PORT}`);
});

const express = require('express');
const cors = require('cors');
const os = require('os');
const capacityRoutes = require('./routes/capacity.routes');
require('dotenv').config();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files
app.use(express.static('public'));

// REMOVED UNUSED ENDPOINT: /consultant-details/:consultant (not referenced in frontend)
// Production endpoint is /debug-test with query parameters

// DIRECT VIP METRICS ENDPOINT REMOVED - Using controller route for database exclusions
// Routes (placed AFTER direct endpoints so they don't override)
const validationController = require('./controllers/validation.controller.simple');
app.use('/api/capacity', capacityRoutes);
app.get('/api/validation/consultant', validationController.getConsultantValidation);
app.get('/api/validation/domain', validationController.getDomainValidation);
app.get('/api/validation/businessgroup', validationController.getBusinessGroupValidation);

// Root route - Capacity Planning Dashboard
app.get('/', (req, res) => {
  res.sendFile(__dirname + '/public/index.html');
});

// Function to get network IP address
function getNetworkIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const interface of interfaces[name]) {
      // Skip internal (loopback) and non-IPv4 addresses
      if (interface.family === 'IPv4' && !interface.internal) {
        return interface.address;
      }
    }
  }
  return 'localhost'; // Fallback if no network IP found
}

// REMOVED UNUSED ENDPOINT: /debug-consultant/:consultant (not referenced in frontend)

// REMOVED UNUSED ENDPOINT: /consultant-details-working/:consultant (not referenced in frontend)
// All three legacy endpoints have been removed (345 lines of duplicate code)
// Production endpoint is /debug-test below

// Debug test endpoint - PRODUCTION ENDPOINT - handles consultant details
app.get('/debug-test', async (req, res) => {
  console.log('*** CAPACITY PLANNING DEBUG TEST ***');
  
  // Check if this is a consultant details request
  const consultant = req.query.consultant;
  const timeframe = req.query.timeframe || 'all';
  
  if (consultant) {
    console.log(`🎯 CONSULTANT DETAILS VIA DEBUG-TEST: ${consultant} (${timeframe})`);
    
    try {
      const { pool } = require('./config/db.config');
      
      // Date filtering logic
      let dateFilter = '';
      let currentDate = new Date();
      
      if (timeframe !== 'all') {
        switch (timeframe) {
          case '30':
            currentDate.setDate(currentDate.getDate() + 30);
            dateFilter = `AND (at.ETC_Date <= '${currentDate.toISOString().split('T')[0]}' OR mt.Due_date <= '${currentDate.toISOString().split('T')[0]}')`;
            break;
          case '60':
            currentDate.setDate(currentDate.getDate() + 60);
            dateFilter = `AND (at.ETC_Date <= '${currentDate.toISOString().split('T')[0]}' OR mt.Due_date <= '${currentDate.toISOString().split('T')[0]}')`;
            break;
          case '90':
            currentDate.setDate(currentDate.getDate() + 90);
            dateFilter = `AND (at.ETC_Date <= '${currentDate.toISOString().split('T')[0]}' OR mt.Due_date <= '${currentDate.toISOString().split('T')[0]}')`;
            break;
        }
      }
      
      // Get tickets for this consultant
      const [tickets] = await pool.query(`
        SELECT 
          at.ticket_number,
          at.title,
          at.ETC_Date as etc_date,
          at.Status as status,
          at.estimated_hours,
          COALESCE(time_logged.actual_hours, 0) as actual_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) - COALESCE(time_logged.actual_hours, 0)) as remaining_hours,
          at.Type as domain
        FROM All_tickets at
        LEFT JOIN (
          SELECT 
            ticket_id,
            SUM(COALESCE(hours, 0)) as actual_hours
          FROM Mavenlink_Time_Entries 
          GROUP BY ticket_id
        ) time_logged ON at.ticket_number = time_logged.ticket_id
        WHERE at.assigned_to = ? 
        AND at.Status NOT IN ('Complete', 'Resolved', 'Closed')
        ${dateFilter.replace('mt.Due_date', 'at.ETC_Date')}
        ORDER BY at.\`ETC Date\` ASC, at.Subject ASC
        LIMIT 20
      `, [consultant]);
      
      // Get tasks for this consultant
      const [tasks] = await pool.query(`
        SELECT 
          mt.task_title as title,
          mt.Due_Date as due_date,
          mt.\\\`Project Name\\\` as project,
          CAST(COALESCE(NULLIF(mt.\\\`Task Est. Hours\\\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
          COALESCE(time_logged.actual_hours, 0) as actual_hours,
          GREATEST(0, CAST(COALESCE(NULLIF(mt.\\\`Task Est. Hours\\\`, ''), '0') AS DECIMAL(10,2)) - COALESCE(time_logged.actual_hours, 0)) as remaining_hours,
          mt.Status
        FROM Mavenlink_Tasks mt
        LEFT JOIN (
          SELECT 
            task_id,
            SUM(COALESCE(hours, 0)) as actual_hours
          FROM Mavenlink_Time_Entries 
          GROUP BY task_id
        ) time_logged ON mt.task_id = time_logged.task_id
        WHERE mt.Owner = ? 
        AND LOWER(mt.Status) NOT IN ('complete', 'done', 'completed', 'closed')
        ${dateFilter.replace('at.`ETC Date`', 'mt.Due_Date')}
        ORDER BY mt.Due_Date ASC, mt.task_title ASC
        LIMIT 20
      `, [consultant]);
      
      console.log(`📊 Found ${tickets.length} tickets and ${tasks.length} tasks for ${consultant}`);
      
      return res.json({
        success: true,
        data: {
          consultant: consultant,
          timeframe: timeframe,
          tickets: tickets,
          tasks: tasks,
          summary: {
            ticketCount: tickets.length,
            taskCount: tasks.length,
            totalItems: tickets.length + tasks.length
          }
        }
      });
      
    } catch (err) {
      console.error('Error fetching consultant details via debug-test:', err);
      return res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }

  const networkIP = getNetworkIP();
  
  try {
    const { pool } = require('./config/db.config');
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    // Test database connection and sample data
    const [taskSample] = await pool.query(`
      SELECT
        Owner,
        \`Project Name\` as project_title,
        task_title,
        Status,
        Due_Date
      FROM Mavenlink_Tasks
      WHERE Owner IS NOT NULL
      AND Owner != ''
      ORDER BY Due_Date DESC
      LIMIT 5
    `);
    
    const [timeSample] = await pool.query(`
      SELECT
        user_name,
        task_id,
        hours,
        date_performed
      FROM Mavenlink_Time_Entries
      ORDER BY date_performed DESC
      LIMIT 5
    `);
    
    res.json({ 
      message: 'Capacity Planning Dashboard',
      timestamp: new Date().toISOString(),
      server: 'Capacity Planning Server',
      port: process.env.PORT || 5008,
      database: process.env.DB_NAME,
      networkIP: networkIP,
      thirtyDayThreshold: thirtyDaysAgo.toISOString(),
      sampleData: {
        tasks: taskSample,
        timeEntries: timeSample
      },
      endpoints: {
        dashboard: {
          localhost: `http://localhost:${process.env.PORT || 5008}/`,
          network: `http://${networkIP}:${process.env.PORT || 5008}/`
        },
        api: {
          metrics: `http://localhost:${process.env.PORT || 5008}/api/capacity/metrics`,
          trends: `http://localhost:${process.env.PORT || 5008}/api/capacity/trends`,
          consultants: `http://localhost:${process.env.PORT || 5008}/api/capacity/consultants`
        }
      }
    });
  } catch (err) {
    res.json({ 
      message: 'Capacity Planning Dashboard',
      error: err.message,
      timestamp: new Date().toISOString()
    });
  }
});

// Simple ticket/task details endpoint - bypasses caching issues
app.get('/simple-details/:consultant', async (req, res) => {
  const consultant = req.params.consultant;
  const timeframe = req.query.timeframe || 'all';
  
  console.log(`✅ SIMPLE DETAILS REQUEST: ${consultant} ***`);
  
  try {
    const { pool } = require('./config/db.config');
    
    // Date filtering logic
    let dateFilter = '';
    let currentDate = new Date();
    
    if (timeframe !== 'all') {
      switch (timeframe) {
        case '30':
          currentDate.setDate(currentDate.getDate() + 30);
          dateFilter = `AND (at.ETC_Date <= '${currentDate.toISOString().split('T')[0]}' OR mt.Due_date <= '${currentDate.toISOString().split('T')[0]}')`;
          break;
        case '60':
          currentDate.setDate(currentDate.getDate() + 60);
          dateFilter = `AND (at.ETC_Date <= '${currentDate.toISOString().split('T')[0]}' OR mt.Due_date <= '${currentDate.toISOString().split('T')[0]}')`;
          break;
        case '90':
          currentDate.setDate(currentDate.getDate() + 90);
          dateFilter = `AND (at.ETC_Date <= '${currentDate.toISOString().split('T')[0]}' OR mt.Due_date <= '${currentDate.toISOString().split('T')[0]}')`;
          break;
      }
    }
    
    // Get tickets for this consultant
    const [tickets] = await pool.query(`
      SELECT 
        at.Ticket_id as ticket_number,
        at.Subject as title,
        at.\`ETC Date\` as etc_date,
        at.Status as status,
        CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        COALESCE(time_logged.actual_hours, 0) as actual_hours,
        GREATEST(0, CAST(COALESCE(NULLIF(at.\`Hours Estimate\`, ''), '0') AS DECIMAL(10,2)) - COALESCE(time_logged.actual_hours, 0)) as remaining_hours,
        at.Type as domain
      FROM All_tickets at
      LEFT JOIN (
        SELECT 
          ticket_id,
          SUM(COALESCE(hours, 0)) as actual_hours
        FROM Mavenlink_Time_Entries 
        GROUP BY ticket_id
      ) time_logged ON at.Ticket_id = time_logged.ticket_id
      WHERE at.Agent = ? 
      AND at.Status NOT IN ('Complete', 'Resolved', 'Closed')
      ${dateFilter.replace('mt.Due_date', 'at.ETC_Date')}
      ORDER BY at.\`ETC Date\` ASC, at.Subject ASC
    `, [consultant]);
    
    // Get tasks for this consultant
    const [tasks] = await pool.query(`
      SELECT 
        mt.task_title as title,
        mt.Due_Date as due_date,
        mt.\\\`Project Name\\\` as project,
        CAST(COALESCE(NULLIF(mt.\\\`Task Est. Hours\\\`, ''), '0') AS DECIMAL(10,2)) as estimated_hours,
        COALESCE(time_logged.actual_hours, 0) as actual_hours,
        GREATEST(0, CAST(COALESCE(NULLIF(mt.\\\`Task Est. Hours\\\`, ''), '0') AS DECIMAL(10,2)) - COALESCE(time_logged.actual_hours, 0)) as remaining_hours,
        mt.Status
      FROM Mavenlink_Tasks mt
      LEFT JOIN (
        SELECT 
          task_id,
          SUM(COALESCE(hours, 0)) as actual_hours
        FROM Mavenlink_Time_Entries 
        GROUP BY task_id
      ) time_logged ON mt.task_id = time_logged.task_id
      WHERE mt.Owner = ? 
      AND LOWER(mt.Status) NOT IN ('complete', 'done', 'completed', 'closed')
      ${dateFilter.replace('at.`ETC Date`', 'mt.Due_Date')}
      ORDER BY mt.Due_Date ASC, mt.task_title ASC
    `, [consultant]);
    
    res.json({
      success: true,
      data: {
        consultant: consultant,
        timeframe: timeframe,
        tickets: tickets,
        tasks: tasks
      }
    });
    
  } catch (err) {
    console.error('Error fetching simple consultant details:', err);
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
});

// Simple test endpoint to isolate database issues
app.get('/test-db-simple', async (req, res) => {
  try {
    const { pool } = require('./config/db.config');

    // Test 1: Basic table queries
    console.log('Testing basic table queries...');

    const [tickets] = await pool.query('SELECT COUNT(*) as count FROM All_tickets LIMIT 1');
    console.log('All_tickets count:', tickets[0].count);

    const [tasks] = await pool.query('SELECT COUNT(*) as count FROM Mavenlink_Tasks LIMIT 1');
    console.log('Mavenlink_Tasks count:', tasks[0].count);

    const [timeEntries] = await pool.query('SELECT COUNT(*) as count FROM Mavenlink_Time_Entries LIMIT 1');
    console.log('Mavenlink_Time_Entries count:', timeEntries[0].count);

    res.json({
      success: true,
      message: 'Database test successful',
      counts: {
        tickets: tickets[0].count,
        tasks: tasks[0].count,
        timeEntries: timeEntries[0].count
      }
    });

  } catch (error) {
    console.error('Database test error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Debug database connectivity endpoint
app.get('/debug-db', async (req, res) => {
  let connection;
  try {
    const { pool } = require('./config/db.config');
    connection = await pool.getConnection();

    console.log('✅ Database connection successful');

    // Test capacity planning relevant tables
    const tables = ['Mavenlink_Tasks', 'Mavenlink_Time_Entries'];
    const results = {};

    for (const tableName of tables) {
      try {
        console.log(`Testing table: ${tableName}`);

        // Check if table exists
        const [tableExists] = await connection.query(`
          SELECT COUNT(*) as count
          FROM information_schema.tables
          WHERE table_schema = ? AND table_name = ?
        `, [process.env.DB_NAME, tableName]);

        if (tableExists[0].count === 0) {
          results[tableName] = { error: 'Table does not exist' };
          continue;
        }

        // Get table structure
        const [columns] = await connection.query(`DESCRIBE ${tableName}`);

        // Get row count
        const [count] = await connection.query(`SELECT COUNT(*) as total FROM ${tableName}`);

        // Get sample data
        const [sample] = await connection.query(`SELECT * FROM ${tableName} LIMIT 3`);

        results[tableName] = {
          exists: true,
          columns: columns.map(col => ({
            field: col.Field,
            type: col.Type,
            key: col.Key
          })),
          rowCount: count[0].total,
          sampleData: sample
        };

        console.log(`✅ ${tableName}: ${count[0].total} rows`);

      } catch (err) {
        console.error(`❌ Error with table ${tableName}:`, err.message);
        results[tableName] = { error: err.message };
      }
    }
    
    res.json({
      success: true,
      message: 'Database connectivity test completed',
      results: results
    });

  } catch (err) {
    console.error('❌ Database connection failed:', err);
    res.status(500).json({
      success: false,
      error: err.message,
      stack: err.stack
    });
  } finally {
    // Always release the connection back to the pool
    if (connection) {
      connection.release();
    }
  }
});

// Start server - bind to all interfaces
const PORT = process.env.PORT || 5008;
app.listen(PORT, '0.0.0.0', () => {
  const networkIP = getNetworkIP();
  
  console.log(`🚀 Capacity Planning Dashboard is running on port ${PORT}`);
  console.log(`\n📊 Access the dashboard:`);
  console.log(`┌─ This Computer: http://localhost:${PORT}/`);
  console.log(`└─ Other Devices: http://${networkIP}:${PORT}/`);
  console.log(`\n🔧 API Endpoints:`);
  console.log(`- Capacity Metrics: GET /api/capacity/metrics`);
  console.log(`- Allocation Trends: GET /api/capacity/trends`);
  console.log(`- Consultant List: GET /api/capacity/consultants`);
  console.log(`\n🐛 Debug Endpoints:`);
  console.log(`- Test: GET /debug-test`);
  console.log(`- Database: GET /debug-db`);
  console.log(`- Consultant Details: GET /debug-consultant/:consultant?timeframe=X`);
  console.log(`- Simple Details: GET /simple-details/:consultant?timeframe=X`);
});
const express = require('express');
const cors = require('cors');
const os = require('os');
const quarterlyRoutes = require('./routes/quarterly.routes'); // Quarterly performance rankings API
const itemsCompletionRoutes = require('./routes/items_completion.routes'); // Items completion tracking API
const consultantUtilizationRoutes = require('./routes/consultant_utilization.routes'); // Consultant utilization metrics API
require('dotenv').config();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files
app.use(express.static('public'));

// API Routes
app.use('/api/quarterly', quarterlyRoutes); // Quarterly performance rankings
app.use('/api/items-completion', itemsCompletionRoutes); // Items completion tracking
app.use('/api/consultant-utilization', consultantUtilizationRoutes); // Consultant utilization metrics

// Root route - Items Completion Dashboard
app.get('/', (req, res) => {
  res.sendFile(__dirname + '/public/items-completion.html');
});

// NEW: Function to get network IP address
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

// Debug test endpoint - ENHANCED with filtering test
app.get('/debug-test', async (req, res) => {
  console.log('*** DEBUG TEST ENDPOINT HIT - ENHANCED ***');
  const networkIP = getNetworkIP();
  
  try {
    const pool = require('./config/db.config');
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    // Check recent activity for a few specific consultants
    const testConsultants = ['Andy Huynh', 'Christopher King', 'Alex Imperiale'];
    const consultantActivity = [];
    
    for (const consultant of testConsultants) {
      const [tickets] = await pool.query(`
        SELECT Agent, Status, Created_at, Updated_at, Ticket_id
        FROM All_tickets 
        WHERE Agent = ?
        ORDER BY GREATEST(
          STR_TO_DATE(COALESCE(Updated_at, '1900-01-01'), '%Y-%m-%d %H:%i:%s'),
          STR_TO_DATE(COALESCE(Created_at, '1900-01-01'), '%Y-%m-%d %H:%i:%s')
        ) DESC
        LIMIT 3
      `, [consultant]);
      
      const recentTickets = tickets.filter(ticket => {
        let activityDate = null;
        if (ticket.Status === 'Closed' && ticket.Updated_at) {
          activityDate = new Date(ticket.Updated_at);
        } else if (ticket.Status !== 'Closed' && ticket.Created_at) {
          activityDate = new Date(ticket.Created_at);
        }
        return activityDate && activityDate >= thirtyDaysAgo;
      });
      
      consultantActivity.push({
        consultant,
        totalTickets: tickets.length,
        recentTickets: recentTickets.length,
        mostRecentTicket: tickets[0] || null,
        hasRecentActivity: recentTickets.length > 0
      });
    }
    
    res.json({ 
      message: 'Consultant Merit Metrics Dashboard',
      timestamp: new Date().toISOString(),
      server: 'Consultant Metrics Server',
      port: process.env.PORT || 5003,
      database: process.env.DB_NAME,
      networkIP: networkIP,
      thirtyDayThreshold: thirtyDaysAgo.toISOString(),
      consultantActivityTest: consultantActivity,
      pages: {
        tickets: {
          localhost: `http://localhost:${process.env.PORT || 5003}/`,
          network: `http://${networkIP}:${process.env.PORT || 5003}/`
        },
        projects: {
          localhost: `http://localhost:${process.env.PORT || 5003}/projects`,
          network: `http://${networkIP}:${process.env.PORT || 5003}/projects`
        }
      }
    });
  } catch (err) {
    res.json({ 
      message: 'Consultant Merit Metrics Dashboard',
      error: err.message,
      timestamp: new Date().toISOString()
    });
  }
});

// DEBUG: Test filtering logic endpoint
app.get('/debug-filtering', async (req, res) => {
  try {
    
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    const pool = require('./config/db.config');
    
    // Get some sample tickets with recent activity
    const [recentTickets] = await pool.query(`
      SELECT Agent, Status, Created_at, Updated_at 
      FROM All_tickets 
      WHERE Agent IS NOT NULL AND Agent != '' AND Agent != 'null'
      AND (
        (Status = 'Closed' AND STR_TO_DATE(Updated_at, '%Y-%m-%d %H:%i:%s') >= ?)
        OR 
        (Status != 'Closed' AND STR_TO_DATE(Created_at, '%Y-%m-%d %H:%i:%s') >= ?)
      )
      ORDER BY GREATEST(
        STR_TO_DATE(COALESCE(Updated_at, '1900-01-01'), '%Y-%m-%d %H:%i:%s'),
        STR_TO_DATE(COALESCE(Created_at, '1900-01-01'), '%Y-%m-%d %H:%i:%s')
      ) DESC
      LIMIT 10
    `, [thirtyDaysAgo.toISOString().split('T')[0], thirtyDaysAgo.toISOString().split('T')[0]]);
    
    
    const activeConsultants = new Set();
    recentTickets.forEach(ticket => {
      let activityDate = null;
      if (ticket.Status === 'Closed' && ticket.Updated_at) {
        activityDate = new Date(ticket.Updated_at);
      } else if (ticket.Status !== 'Closed' && ticket.Created_at) {
        activityDate = new Date(ticket.Created_at);
      }
      
      if (activityDate && activityDate >= thirtyDaysAgo) {
        activeConsultants.add(ticket.Agent.trim());
      }
    });
    
    res.json({
      success: true,
      thirtyDayThreshold: thirtyDaysAgo.toISOString(),
      recentTickets: recentTickets.map(t => ({
        Agent: t.Agent,
        Status: t.Status,
        Created_at: t.Created_at,
        Updated_at: t.Updated_at,
        activityDate: t.Status === 'Closed' ? t.Updated_at : t.Created_at
      })),
      activeConsultantsCount: activeConsultants.size,
      activeConsultants: Array.from(activeConsultants)
    });
    
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Debug database connectivity endpoint
app.get('/debug-db', async (req, res) => {
  
  try {
    const pool = require('./config/db.config');
    const connection = await pool.getConnection();
    
    console.log('✅ Database connection successful');
    
    // Test each table individually
    const tables = ['All_tickets', 'Mavenlink_Tasks', 'Mavenlink_Time_Entries'];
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
    
    connection.release();
    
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
  }
});

// Start server - bind to all interfaces
const PORT = process.env.PORT || 5005;
app.listen(PORT, '0.0.0.0', () => {
  const networkIP = getNetworkIP();

  console.log(`🚀 Quarterly Performance Dashboard is running on port ${PORT}`);
  console.log(`\n📊 Access the dashboard:`);
  console.log(`┌─ This Computer: http://localhost:${PORT}/`);
  console.log(`└─ Other Devices: http://${networkIP}:${PORT}/`);
  console.log(`\n🔧 API Endpoints:`);
  console.log(`- Quarterly Rankings: GET /api/quarterly?year=2025&quarter=Q3`);
  console.log(`- Consultant Details: GET /api/quarterly/consultant/:name?year=2025&quarter=Q3`);
  console.log(`- Items Completion: GET /api/items-completion?year=2025&quarter=Q4`);
  console.log(`- Items Details: GET /api/items-completion/consultant/:name?year=2025&quarter=Q4`);
});
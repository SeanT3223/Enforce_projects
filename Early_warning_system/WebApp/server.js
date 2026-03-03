const express = require('express');
const cors = require('cors');
const os = require('os');
const projectRoutes = require('./routes/project.routes');
require('dotenv').config();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files
app.use(express.static('public'));

// Routes
app.use('/api/projects', projectRoutes);

// Root route - Early Warning Dashboard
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

// Debug test endpoint
app.get('/debug-test', (req, res) => {
  console.log('*** DEBUG TEST ENDPOINT HIT ***');
  const networkIP = getNetworkIP();
  res.json({ 
    message: 'Early Warning System Dashboard',
    timestamp: new Date().toISOString(),
    server: 'Early Warning Server',
    port: process.env.PORT || 5005,
    database: process.env.DB_NAME,
    networkIP: networkIP,
    pages: {
      dashboard: {
        localhost: `http://localhost:${process.env.PORT || 5005}/`,
        network: `http://${networkIP}:${process.env.PORT || 5005}/`
      }
    },
    api_endpoints: {
      dashboard: `/api/projects/dashboard`,
      all_warnings: `/api/projects/warnings`,
      by_level: `/api/projects/warnings/{CRITICAL|DANGER|WARNING|ATTENTION|NORMAL}`,
      project_details: `/api/projects/{projectId}`
    }
  });
});

// Debug database connectivity endpoint
app.get('/debug-db', async (req, res) => {
  console.log('*** DEBUG: Testing database connectivity ***');
  
  try {
    const pool = require('./config/db.config');
    const connection = await pool.getConnection();
    
    console.log('✅ Database connection successful');
    
    // Test Project_hours table specifically
    try {
      console.log('Testing Project_hours table');
      
      // Check if table exists
      const [tableExists] = await connection.query(`
        SELECT COUNT(*) as count 
        FROM information_schema.tables 
        WHERE table_schema = ? AND table_name = ?
      `, [process.env.DB_NAME, 'Project_hours']);
      
      if (tableExists[0].count === 0) {
        throw new Error('Project_hours table does not exist');
      }
      
      // Get table structure
      const [columns] = await connection.query('DESCRIBE Project_hours');
      
      // Get row count
      const [count] = await connection.query('SELECT COUNT(*) as total FROM Project_hours');
      
      // Get sample data with warning levels
      const [sample] = await connection.query(`
        SELECT 
          Project_id,
          Project_name,
          Hours_billed,
          Hours_budget,
          CASE 
            WHEN Hours_budget > 0 THEN ROUND((Hours_billed / Hours_budget) * 100, 2)
            ELSE 0 
          END as usage_percentage,
          CASE 
            WHEN Hours_budget > 0 AND (Hours_billed / Hours_budget) >= 1.0 THEN 'CRITICAL'
            WHEN Hours_budget > 0 AND (Hours_billed / Hours_budget) >= 0.9 THEN 'DANGER'
            WHEN Hours_budget > 0 AND (Hours_billed / Hours_budget) >= 0.8 THEN 'WARNING'
            WHEN Hours_budget > 0 AND (Hours_billed / Hours_budget) >= 0.7 THEN 'ATTENTION'
            ELSE 'NORMAL'
          END as warning_level
        FROM Project_hours 
        WHERE Hours_budget > 0
        ORDER BY (Hours_billed / Hours_budget) DESC
        LIMIT 5
      `);
      
      const result = {
        exists: true,
        columns: columns.map(col => ({
          field: col.Field,
          type: col.Type,
          key: col.Key
        })),
        rowCount: count[0].total,
        sampleData: sample
      };
      
      console.log(`✅ Project_hours: ${count[0].total} rows`);
      
      connection.release();
      
      res.json({
        success: true,
        message: 'Early Warning System database connectivity test completed',
        table: 'Project_hours',
        results: result
      });
      
    } catch (err) {
      console.error('❌ Error with Project_hours table:', err.message);
      connection.release();
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
    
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
const PORT = process.env.PORT || 5003;
const server = app.listen(PORT, '0.0.0.0', () => {
  const networkIP = getNetworkIP();
  
  console.log(`🚀 Early Warning System Dashboard is running on port ${PORT}`);
  console.log(`📊 Process ID: ${process.pid}`);
  console.log(`🌐 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`\n📊 Access the dashboard:`);
  console.log(`┌─ Local: http://localhost:${PORT}/`);
  console.log(`└─ Network: http://${networkIP}:${PORT}/`);
  console.log(`\n🔗 Quick Links:`);
  console.log(`   Dashboard: http://localhost:${PORT}/`);
  console.log(`   Debug Test: http://localhost:${PORT}/debug-test`);
  console.log(`   DB Test: http://localhost:${PORT}/debug-db`);
  console.log(`\n⚠️  Early Warning System Thresholds:`);
  console.log(`- 🟡 ATTENTION: 70%+ of budgeted hours used`);
  console.log(`- 🟠 WARNING: 80%+ of budgeted hours used`);
  console.log(`- 🔴 DANGER: 90%+ of budgeted hours used`);
  console.log(`- 🚨 CRITICAL: 100%+ of budgeted hours used`);
  console.log(`\n🔧 API Endpoints:`);
  console.log(`- Dashboard Stats: GET /api/projects/dashboard`);
  console.log(`- All Warnings: GET /api/projects/warnings`);
  console.log(`- By Level: GET /api/projects/warnings/{CRITICAL|DANGER|WARNING|ATTENTION|NORMAL}`);
  console.log(`- Project Details: GET /api/projects/{projectId}`);
});

// Graceful shutdown handling for PM2
process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);

function gracefulShutdown(signal) {
  console.log(`\n🛑 Received ${signal}. Starting graceful shutdown...`);
  
  server.close((err) => {
    if (err) {
      console.error('❌ Error during server shutdown:', err);
      process.exit(1);
    }
    
    console.log('✅ Server closed successfully');
    
    // Close database connections if any
    try {
      const pool = require('./config/db.config');
      if (pool && pool.end) {
        pool.end(() => {
          console.log('✅ Database connections closed');
          process.exit(0);
        });
      } else {
        process.exit(0);
      }
    } catch (error) {
      console.log('✅ No database connections to close');
      process.exit(0);
    }
  });
  
  // Force close after 10 seconds
  setTimeout(() => {
    console.error('❌ Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 10000);
}

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  gracefulShutdown('uncaughtException');
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
  gracefulShutdown('unhandledRejection');
});
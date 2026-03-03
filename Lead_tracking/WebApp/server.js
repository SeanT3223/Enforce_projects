const express = require('express');
const cors = require('cors');
const prospectRoutes = require('./routes/prospect.routes');
const upsellsRoutes = require('./routes/upsells.routes');
const upsellLeadsRoutes = require('./routes/upsell-leads.routes');
const projectPipelineRoutes = require('./routes/project-pipeline.routes');
const dayforceRoutes = require('./routes/dayforce.routes');
const savedAccountsRoutes = require('./routes/saved-accounts.routes');
require('dotenv').config();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Debug middleware to log all requests
app.use((req, res, next) => {
  console.log(`*** REQUEST: ${req.method} ${req.path} from ${req.ip}`);
  next();
});

// Root route - redirect to tracking hub (MUST be before static middleware)
app.get('/', (req, res) => {
  console.log('*** ROOT ROUTE HIT - Redirecting to tracking hub ***');
  res.redirect('/tracking-hub.html');
});

// Routes
app.use('/api/prospects', prospectRoutes);
app.use('/api/upsells', upsellsRoutes);
upsellLeadsRoutes(app);
projectPipelineRoutes(app);
app.use('/api/dayforce', dayforceRoutes);
console.log('*** ROUTES: Loading saved-accounts routes...');
app.use('/api/saved-accounts', savedAccountsRoutes);
console.log('*** ROUTES: Saved-accounts routes registered at /api/saved-accounts');

// Serve static files (after our custom routes)
app.use(express.static('public'));

// Debug test endpoint - ADD THIS
app.get('/debug-test', (req, res) => {
  console.log('*** DEBUG TEST ENDPOINT HIT ***');
  res.json({ 
    message: 'This is the UPDATED server',
    timestamp: new Date().toISOString(),
    server: 'Updated version with Entry_id',
    port: process.env.PORT || 5005,
    host: 'YOUR_APP_SERVER_HOST'
  });
});

// Database connection test and table structure check
const pool = require('./config/db.config');

// Start server - bind to all interfaces
const PORT = process.env.PORT || 5004;
app.listen(PORT, '0.0.0.0', async () => {
  console.log(`Server is running on port ${PORT}`);
  console.log(`Access the app at: http://YOUR_APP_SERVER_HOST:${PORT}`);
  
  // Test database connection and show table structures
  try {
    console.log('✅ Database connection successful!');
    
    // Show available tables
    const [tables] = await pool.query('SHOW TABLES');
    console.log('*** DEBUG: Available tables:', tables);
    
    // Show Upsell_leads table structure
    const [upsellLeadsStructure] = await pool.query('DESCRIBE Upsell_leads');
    console.log('*** DEBUG: Upsell_leads table structure:');
    upsellLeadsStructure.forEach(col => {
      console.log(`  - ${col.Field} (${col.Type}) ${col.Key === 'PRI' ? '[PRIMARY KEY]' : ''} ${col.Extra ? '[' + col.Extra + ']' : ''}`);
    });
    
    // Show Project_pipeline table structure
    const [projectStructure] = await pool.query('DESCRIBE Project_pipeline');
    console.log('*** DEBUG: Project_pipeline table structure:');
    projectStructure.forEach(col => {
      console.log(`  - ${col.Field} (${col.Type}) ${col.Key === 'PRI' ? '[PRIMARY KEY]' : ''} ${col.Extra ? '[' + col.Extra + ']' : ''}`);
    });
    
  } catch (error) {
    console.error('❌ Database connection failed:', error.message);
  }
});
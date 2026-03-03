// server.js
const express = require('express');
const cors = require('cors');
const { pool, testConnection } = require('./db');

const app = express();

app.use(cors());
app.use(express.json());

// Comprehensive request logging middleware
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  const start = Date.now();

  console.log(`🌐 [${timestamp}] INCOMING: ${req.method} ${req.url}`);
  console.log(`📍 From: ${req.ip} | User-Agent: ${req.get('User-Agent') || 'Unknown'}`);

  if (Object.keys(req.body).length > 0) {
    console.log(`📝 Body:`, JSON.stringify(req.body, null, 2));
  }

  if (Object.keys(req.query).length > 0) {
    console.log(`🔍 Query:`, req.query);
  }

  // Response logging
  const originalSend = res.send;
  res.send = function(data) {
    const duration = Date.now() - start;
    console.log(`✅ [${new Date().toISOString()}] RESPONSE: ${req.method} ${req.url} - ${res.statusCode} (${duration}ms)`);

    if (res.statusCode >= 400) {
      console.log(`❌ Error Response:`, data ? data.toString().substring(0, 200) + '...' : 'No body');
    }

    originalSend.call(this, data);
  };

  next();
});

const path = require('path');

// Test endpoint for logging verification
app.get('/api/test-logging', (req, res) => {
  console.log('🧪 TEST ENDPOINT HIT - Logging is working!');
  res.json({
    message: 'Logging test successful!',
    timestamp: new Date().toISOString(),
    server: 'client-hours-dashboard'
  });
});

// Test database connection on startup
testConnection().then(isConnected => {
  if (!isConnected) {
    console.error('Failed to connect to database. Exiting...');
    process.exit(1);
  }
});

// API endpoint to fetch client data - Using the view directly
// Returns individual rows for each service, sorted by Client_Name so related entries are adjacent
app.get('/api/client-hours', async (req, res) => {
  try {
    // Using the view - ORDER BY Client_Name keeps related entries together, then by Group
    const [rows] = await pool.query('SELECT * FROM vw_Client_Hours_Dashboard ORDER BY Client_Name, `Group`, Client_id');

    // Fetch ticket stats for all clients (open tickets only)
    // Group by Company and ticket Group (TAM/MAS/VIP) to match with client service type
    // Note: Hours Estimate may contain empty strings, so we use NULLIF to handle them
    const [ticketStats] = await pool.query(`
      SELECT
        Company,
        \`Group\` as TicketGroup,
        COUNT(*) as OpenTicketCount,
        COALESCE(SUM(CAST(NULLIF(\`Hours Estimate\`, '') AS DECIMAL(10,2))), 0) as TotalEstimatedHours,
        COALESCE(SUM(COALESCE(Actual_Hours, 0)), 0) as TotalActualHours
      FROM All_tickets
      WHERE \`Group\` IN ('TAM', 'MAS', 'VIP')
        AND Status != 'Closed'
      GROUP BY Company, \`Group\`
    `);

    // Create a lookup map for ticket stats: key = "Company|TicketGroup"
    const ticketStatsMap = {};
    ticketStats.forEach(stat => {
      const key = `${stat.Company}|${stat.TicketGroup}`;
      ticketStatsMap[key] = {
        openTicketCount: parseInt(stat.OpenTicketCount) || 0,
        totalEstimatedHours: parseFloat(stat.TotalEstimatedHours) || 0,
        totalActualHours: parseFloat(stat.TotalActualHours) || 0,
        estimatedHoursRemaining: Math.max(0, (parseFloat(stat.TotalEstimatedHours) || 0) - (parseFloat(stat.TotalActualHours) || 0))
      };
    });

    // Combine TAM and VIP tickets for VIP clients (TAM tickets count as VIP)
    // For each company, create a combined VIP key that includes both TAM and VIP ticket stats
    const companies = [...new Set(ticketStats.map(stat => stat.Company))];
    companies.forEach(company => {
      const tamKey = `${company}|TAM`;
      const vipKey = `${company}|VIP`;
      const tamStats = ticketStatsMap[tamKey] || { openTicketCount: 0, totalEstimatedHours: 0, totalActualHours: 0 };
      const vipStats = ticketStatsMap[vipKey] || { openTicketCount: 0, totalEstimatedHours: 0, totalActualHours: 0 };

      // Create combined stats for VIP clients (TAM + VIP tickets)
      const combinedStats = {
        openTicketCount: tamStats.openTicketCount + vipStats.openTicketCount,
        totalEstimatedHours: tamStats.totalEstimatedHours + vipStats.totalEstimatedHours,
        totalActualHours: tamStats.totalActualHours + vipStats.totalActualHours,
        estimatedHoursRemaining: Math.max(0, (tamStats.totalEstimatedHours + vipStats.totalEstimatedHours) - (tamStats.totalActualHours + vipStats.totalActualHours))
      };

      // Store combined stats under a VIP_COMBINED key for VIP clients to use
      ticketStatsMap[`${company}|VIP_COMBINED`] = combinedStats;
    });

    // Special case: ExampleClient Corp MAS combines ALL ticket groups (TAM, MAS, VIP)
    // because all their hours are billed to one Mavenlink project
    const selectWaterGroups = ['TAM', 'MAS', 'VIP'];
    let selectWaterCombined = { openTicketCount: 0, totalEstimatedHours: 0, totalActualHours: 0 };
    selectWaterGroups.forEach(group => {
      const key = `ExampleClient Corp|${group}`;
      if (ticketStatsMap[key]) {
        selectWaterCombined.openTicketCount += ticketStatsMap[key].openTicketCount;
        selectWaterCombined.totalEstimatedHours += ticketStatsMap[key].totalEstimatedHours;
        selectWaterCombined.totalActualHours += ticketStatsMap[key].totalActualHours;
      }
    });
    selectWaterCombined.estimatedHoursRemaining = Math.max(0, selectWaterCombined.totalEstimatedHours - selectWaterCombined.totalActualHours);
    // Store combined stats under a special key for ExampleClient Corp MAS
    ticketStatsMap['ExampleClient Corp|ALL'] = selectWaterCombined;

    // Count how many entries each client name has (for visual grouping indicator)
    const clientNameCounts = {};
    rows.forEach(row => {
      clientNameCounts[row.Client_Name] = (clientNameCounts[row.Client_Name] || 0) + 1;
    });

    // Track which index each client name is at (for grouping visualization)
    const clientNameIndices = {};

    // Enhance each row with grouping metadata and ticket stats
    const enhancedRows = rows.map((row, index) => {
      const clientName = row.Client_Name;
      const totalInGroup = clientNameCounts[clientName];

      // Track position within the group
      if (clientNameIndices[clientName] === undefined) {
        clientNameIndices[clientName] = 0;
      } else {
        clientNameIndices[clientName]++;
      }
      const positionInGroup = clientNameIndices[clientName];

      // Map client Group to ticket Group: VIP -> VIP, MAS -> MAS, TAM -> TAM
      const ticketGroup = row.Group;

      // Handle special cases for ticket key lookup
      let ticketKey = `${clientName}|${ticketGroup}`;

      // VIP clients use combined TAM + VIP ticket stats (TAM tickets count as VIP)
      if (ticketGroup === 'VIP') {
        ticketKey = `${clientName}|VIP_COMBINED`;
      }

      if (clientName === 'Restoration Hardware') {
        // VIP clients use combined stats
        if (ticketGroup === 'VIP') {
          ticketKey = `RH|VIP_COMBINED`;
        } else {
          ticketKey = `RH|${ticketGroup}`;
        }
      }
      // ExampleClient Corp MAS uses combined stats from ALL ticket groups
      if (clientName === 'ExampleClient Corp' && ticketGroup === 'MAS') {
        ticketKey = 'ExampleClient Corp|ALL';
      }

      const stats = ticketStatsMap[ticketKey] || {
        openTicketCount: 0,
        totalEstimatedHours: 0,
        totalActualHours: 0,
        estimatedHoursRemaining: 0
      };

      return {
        ...row,
        // Add service type as Groups array for frontend compatibility
        Groups: [row.Group],
        // Grouping metadata
        isPartOfGroup: totalInGroup > 1,
        groupSize: totalInGroup,
        positionInGroup: positionInGroup, // 0 = first, 1 = second, etc.
        isFirstInGroup: positionInGroup === 0,
        isLastInGroup: positionInGroup === totalInGroup - 1,
        // Unique group key for visual styling
        groupKey: clientName,
        // Ticket stats
        openTicketCount: stats.openTicketCount,
        totalEstimatedHours: stats.totalEstimatedHours,
        totalActualHours: stats.totalActualHours,
        estimatedHoursRemaining: stats.estimatedHoursRemaining
      };
    });

    console.log(`📊 Returning ${enhancedRows.length} client entries with ticket stats`);
    const groupedClientNames = Object.entries(clientNameCounts)
      .filter(([name, count]) => count > 1)
      .map(([name, count]) => `${name} (${count})`)
      .join(', ');
    console.log(`📊 Clients with multiple entries: ${groupedClientNames || 'None'}`);

    res.json(enhancedRows);
  } catch (error) {
    console.error('Error fetching client data:', error);
    res.status(500).json({ error: 'Failed to fetch client data' });
  }
});

// Improved tickets endpoint - fetches TAM, MAS, and VIP tickets for client hours dashboard
app.get('/api/tickets', async (req, res) => {
  try {
    console.log('Executing tickets query for TAM, MAS, and VIP...');

    // Fetch TAM, MAS, and VIP tickets so frontend can filter by client service type
    const [rows] = await pool.query(`
      SELECT * FROM All_tickets
      WHERE \`Group\` IN ("TAM", "MAS", "VIP")
    `);

    console.log(`Query returned ${rows.length} tickets (TAM + MAS + VIP)`);

    if (rows.length === 0) {
      return res.json([]);
    }

    // Format the rows
    const formattedRows = rows.map(row => {
      const normalizedRow = {};
      Object.keys(row).forEach(key => {
        normalizedRow[key.toLowerCase()] = row[key];
      });

      return {
        Ticket_id: row.Ticket_id || normalizedRow.ticket_id || 'Unknown',
        Subject: row.Subject || normalizedRow.subject || 'No Subject',
        Status: row.Status || normalizedRow.status || 'Unknown',
        Priority: row.Priority || normalizedRow.priority || 'Normal',
        Actual_hours: parseFloat(row.Actual_hours || normalizedRow.actual_hours || 0) || 0,
        Ticket_hours: parseFloat(row['Hours Estimate'] || normalizedRow['hours estimate'] || 0) || 0,
        Company: row.Company || normalizedRow.company || 'Unknown',
        Type: row.Type || normalizedRow.type || 'Unknown',
        Created_at: row.Created_at || normalizedRow.created_at || 'Unknown',
        Updated_at: row.Updated_at || normalizedRow.updated_at || null,
        Group: row.Group || normalizedRow.group || 'Unknown',
        contact_name: row.contact_name || row.Contact_name || row.created_by || row.Created_by ||
                    row.author || row.Author || normalizedRow.contact_name ||
                    normalizedRow.created_by || normalizedRow.author || 'Unknown',
        'ETC Date': row['ETC Date'] || row.ETC_Date || row.etc_date || row.ETC ||
                  normalizedRow['etc date'] || normalizedRow.etc_date || normalizedRow.etc ||
                  row.estimated_completion_date || normalizedRow.estimated_completion_date || null
      };
    });

    // Log breakdown by Group
    const tamCount = formattedRows.filter(r => r.Group === 'TAM').length;
    const masCount = formattedRows.filter(r => r.Group === 'MAS').length;
    const vipCount = formattedRows.filter(r => r.Group === 'VIP').length;
    console.log(`📊 Tickets breakdown: TAM=${tamCount}, MAS=${masCount}, VIP=${vipCount}`);

    return res.json(formattedRows);
  } catch (error) {
    console.error('Unexpected error in /api/tickets:', error);
    return res.json([]);
  }
});

// API endpoint to fetch monthly tracking data
app.get('/api/monthly-tracking', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT 
        Tracking_id,
        Client_id,
        Month,
        Year,
        Allocated_Hours,
        Used_Hours,
        Remaining_Hours,
        Rollover_Hours
      FROM Monthly_Hours_Tracking
    `);
    
    res.json(rows);
  } catch (error) {
    console.error('Error fetching monthly data:', error);
    res.status(500).json({ error: 'Failed to fetch monthly data' });
  }
});

// Filter tickets by client name - supports grouped clients with multiple service types
// Query params: ?groups=VIP,MAS to filter by specific service types
app.get('/api/tickets/:clientName', async (req, res) => {
  try {
    const clientName = req.params.clientName;
    const groupsParam = req.query.groups; // Optional: comma-separated list of groups (VIP, MAS)

    let query = `
      SELECT
        Ticket_id,
        Subject,
        Status,
        Priority,
        Actual_hours,
        \`Hours Estimate\`,
        Company,
        Type,
        Created_at,
        Updated_at,
        \`Group\`,
        contact_name,
        Created_by,
        \`ETC Date\`,
        ETC_Date,
        etc_date
      FROM All_tickets
      WHERE Company = ? AND \`Group\` IN ('TAM', 'MAS', 'VIP')
    `;

    const params = [clientName];

    // Note: The Group column in tickets refers to "TAM" department, not VIP/MAS service type
    // VIP/MAS is determined by the client's contract, not the ticket itself
    // Tickets are matched to clients by Company name

    const [rows] = await pool.query(query, params);

    console.log(`🎫 Found ${rows.length} tickets for client: ${clientName}`);

    // Format the rows to ensure all needed fields are present
    const formattedRows = rows.map(row => {
      const normalizedRow = {};
      Object.keys(row).forEach(key => {
        normalizedRow[key.toLowerCase()] = row[key];
      });

      return {
        ...row,
        Ticket_hours: parseFloat(row['Hours Estimate'] || 0) || 0,
        contact_name: row.contact_name || row.Contact_name || row.created_by || row.Created_by || 'Unknown',
        'ETC Date': row['ETC Date'] || row.ETC_Date || row.etc_date || row.ETC ||
                   normalizedRow['etc date'] || normalizedRow.etc_date || normalizedRow.etc || null
      };
    });

    res.json(formattedRows);
  } catch (error) {
    console.error('Error fetching client tickets:', error);
    res.status(500).json({ error: 'Failed to fetch client tickets' });
  }
});

// Serve static files from the React build directory
app.use(express.static(path.join(__dirname, '../client/build')));

// For any request not matching an API route, send the React app
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/build', 'index.html'));
});

// Global error handlers to prevent crashes
process.on('uncaughtException', (error) => {
  console.error('UNCAUGHT EXCEPTION! Shutting down...', error);
  console.error('Error name:', error.name);
  console.error('Error message:', error.message);
  console.error('Stack trace:', error.stack);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('UNHANDLED REJECTION! Shutting down...', reason);
  console.error('Promise:', promise);
  process.exit(1);
});

// Graceful shutdown handling
process.on('SIGTERM', () => {
  console.log('SIGTERM received. Shutting down gracefully...');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('SIGINT received. Shutting down gracefully...');
  process.exit(0);
});

const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  console.log(`✅ Server running on port ${PORT}`);
  console.log(`📊 Access Client Hours Dashboard at: http://YOUR_APP_SERVER_HOST:${PORT}`);
  console.log(`🕐 Started at: ${new Date().toISOString()}`);
});

// Handle server errors
server.on('error', (error) => {
  console.error('❌ Server error:', error);
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use!`);
    process.exit(1);
  }
});
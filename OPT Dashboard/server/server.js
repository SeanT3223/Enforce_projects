// server.js
const express = require('express');
const cors = require('cors');
const { pool, testConnection } = require('./db');


const app = express();

app.use(cors());
app.use(express.json());

const path = require('path');

// Add this near the top of your server.js file (after your require statements)
global.webkitURL = global.URL || require('url').URL;

// Test database connection on startup
testConnection();

// API endpoint to fetch project list
app.get('/api/projects', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT DISTINCT Project_ID, Project_Name 
      FROM Optimization_DB.Mavenlink_Task_Hierarchy 
      ORDER BY Project_Name
    `);
    
    res.json(rows);
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).json({ error: 'Failed to fetch projects' });
  }
});

// API endpoint to fetch tasks for a project
app.get('/api/tasks/:projectId', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    
    const [rows] = await pool.query(`
      SELECT * 
      FROM Optimization_DB.Mavenlink_Task_Hierarchy 
      WHERE Project_ID = ?
      ORDER BY Task_Name
    `, [projectId]);
    
    res.json(rows);
  } catch (error) {
    console.error('Error fetching tasks:', error);
    res.status(500).json({ error: 'Failed to fetch tasks' });
  }
});

// API endpoint to get task completion statistics for a project
app.get('/api/project-stats/:projectId', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    
    // Get all tasks for this project
    const [tasks] = await pool.query(`
      SELECT 
        Task_ID, Task_Name, Tags, ParentTask_ID
      FROM Optimization_DB.Mavenlink_Task_Hierarchy
      WHERE Project_ID = ?
    `, [projectId]);
    
    // Process each task to determine completion
    const taskCompletionMap = new Map();
    
    // Process each task
    for (const task of tasks) {
      // Initialize these variables at the start of each task processing
      let ticketCount = 0;
      let completedCount = 0;
      
      // Skip tasks with no tags
      if (!task.Tags) {
        taskCompletionMap.set(task.Task_ID, {
          Task_ID: task.Task_ID,
          Task_Name: task.Task_Name,
          ParentTask_ID: task.ParentTask_ID, // Add this line to include parent info
          ticket_count: ticketCount,
          completed_count: completedCount
        });
        continue;
      }
      
      // Parse tags to handle different formats
      const tagArray = task.Tags.toString().split(/[\s,;|]+/).filter(tag => tag.trim() !== '');
      
      if (tagArray.length === 0) {
        taskCompletionMap.set(task.Task_ID, {
          Task_ID: task.Task_ID,
          Task_Name: task.Task_Name,
          ParentTask_ID: task.ParentTask_ID, // Add this line to include parent info
          ticket_count: ticketCount,
          completed_count: completedCount
        });
        continue;
      }
      
      // Build query to get status of all tickets for this task
      const placeholders = tagArray.map(() => '?').join(',');
      const [ticketResults] = await pool.query(`
        SELECT Ticket_id, Status
        FROM Optimization_DB.All_tickets
        WHERE Ticket_id IN (${placeholders})
      `, tagArray);
      
      // Count completed tickets
      ticketCount = ticketResults.length;
      completedCount = ticketResults.filter(
        ticket => ticket.Status && 
          (ticket.Status.toLowerCase() === 'closed' || 
          ticket.Status.toLowerCase() === 'completed')
      ).length;

      const allTicketsCompleted = (ticketCount > 0) && (completedCount === ticketCount);
      
      taskCompletionMap.set(task.Task_ID, {
        Task_ID: task.Task_ID,
        Task_Name: task.Task_Name,
        ParentTask_ID: task.ParentTask_ID, // Add this line to include parent info
        ticket_count: ticketCount,
        completed_count: completedCount,
        all_tickets_completed: allTicketsCompleted
      });
    }
    
    // Get hours statistics
    const [hoursStats] = await pool.query(`
      SELECT 
        SUM(Allocated_Hours) as total_allocated,
        SUM(Used_Hours) as total_used
      FROM Optimization_DB.Mavenlink_Task_Hierarchy
      WHERE Project_ID = ? AND ParentTask_ID IS NULL
    `, [projectId]);webkitURL
    
    res.json({
      taskStats: Array.from(taskCompletionMap.values()),
      hoursStats: hoursStats[0]
    });
  } catch (error) {
    console.error('Error fetching project statistics:', error);
    res.status(500).json({ error: 'Failed to fetch project statistics' });
  }
});

// API endpoint to get ticket type distribution for a task and all its descendants
app.get('/api/task-type-distribution/:taskId', async (req, res) => {
  try {
    const taskId = req.params.taskId;
    
    // First, get the task to check if it exists
    const [taskCheck] = await pool.query(`
      SELECT Task_ID, Project_ID 
      FROM Optimization_DB.Mavenlink_Task_Hierarchy 
      WHERE Task_ID = ?
    `, [taskId]);
    
    if (taskCheck.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    
    const projectId = taskCheck[0].Project_ID;
    
    // Get all tasks for this project to build the hierarchy
    const [allProjectTasks] = await pool.query(`
      SELECT Task_ID, ParentTask_ID, Task_Name, Tags
      FROM Optimization_DB.Mavenlink_Task_Hierarchy
      WHERE Project_ID = ?
    `, [projectId]);
    
    // Build a map of parent tasks to children
    const childrenMap = {};
    allProjectTasks.forEach(task => {
      if (task.ParentTask_ID) {
        if (!childrenMap[task.ParentTask_ID]) {
          childrenMap[task.ParentTask_ID] = [];
        }
        childrenMap[task.ParentTask_ID].push(task);
      }
    });
    
    // Recursive function to collect all descendant tasks
    function getAllDescendants(taskId) {
      const descendants = [];
      
      // Get immediate children
      const children = childrenMap[taskId] || [];
      
      // Add each child and their descendants
      children.forEach(child => {
        descendants.push(child);
        const childDescendants = getAllDescendants(child.Task_ID);
        descendants.push(...childDescendants);
      });
      
      return descendants;
    }
    
    // Get the task itself and all its descendants
    const task = allProjectTasks.find(t => String(t.Task_ID) === String(taskId));
    if (!task) {
      return res.status(404).json({ error: 'Task not found in project tasks' });
    }
    const allTasks = [task, ...getAllDescendants(taskId)];
    
    // Collect all ticket IDs from task tags
    const allTicketIds = [];
    
    allTasks.forEach(task => {
      if (task && task.Tags) {
        const tagArray = task.Tags.toString().split(/[\s,;|]+/).filter(tag => tag.trim() !== '');
        allTicketIds.push(...tagArray);
      }
    });
    
    // If no tickets found, return empty result
    if (allTicketIds.length === 0) {
      return res.json({
        task_id: taskId,
        task_name: task.Task_Name,
        type_distribution: [],
        total_tickets: 0
      });
    }
    
    // Create placeholders for the SQL query
    const placeholders = allTicketIds.map(() => '?').join(',');
    
    // Get ticket types from the tickets table
    const [tickets] = await pool.query(`
      SELECT Ticket_id, Type
      FROM Optimization_DB.All_tickets
      WHERE Ticket_id IN (${placeholders})
    `, allTicketIds);
    
    // Count tickets by type
    const typeCounts = {};
    let totalTickets = 0;
    
    tickets.forEach(ticket => {
      if (!ticket) return; // Skip undefined tickets
      const type = ticket.Type || 'Uncategorized';
      typeCounts[type] = (typeCounts[type] || 0) + 1;
      totalTickets++;
    });
    
    // Format the type distribution for the response
    const typeDistribution = Object.keys(typeCounts).map(type => ({
      name: type,
      count: typeCounts[type],
      percentage: Math.round((typeCounts[type] / totalTickets) * 100)
    })).sort((a, b) => b.count - a.count); // Sort by count (highest first)
    
    res.json({
      task_id: taskId,
      task_name: task.Task_Name,
      type_distribution: typeDistribution,
      total_tickets: totalTickets
    });
    
  } catch (error) {
    console.error('Error fetching task type distribution:', error);
    res.status(500).json({ error: 'Failed to fetch task type distribution' });
  }
});

// In server.js - Update the API endpoint to fetch tickets for a task
app.get('/api/task-tickets/:taskId', async (req, res) => {
  try {
    const taskId = req.params.taskId;
    
    // Get the Tags value for this task
    const [taskRows] = await pool.query(`
      SELECT Tags
      FROM Optimization_DB.Mavenlink_Task_Hierarchy
      WHERE Task_ID = ?
    `, [taskId]);
    
    if (taskRows.length === 0 || !taskRows[0].Tags) {
      return res.json([]);
    }
    
    // Parse tags to handle different formats
    const tags = taskRows[0].Tags.toString();
    const tagArray = tags.split(/[\s,;|]+/).filter(tag => tag.trim() !== '');
    
    if (tagArray.length === 0) {
      return res.json([]);
    }
    
    // Build query to get all tickets for this task
    const placeholders = tagArray.map(() => '?').join(',');
    const [rows] = await pool.query(`
      SELECT * 
      FROM Optimization_DB.All_tickets
      WHERE Ticket_id IN (${placeholders})
    `, tagArray);
    
    // Format the rows to ensure all needed fields are present
    const formattedRows = rows.map(row => {
      // Create a normalized version of the row with lowercase keys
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
        Ticket_hours: parseFloat(row.Ticket_hours || normalizedRow.ticket_hours || 0) || 0,
        Company: row.Company || normalizedRow.company || 'Unknown',
        Type: row.Type || normalizedRow.type || 'Unknown',
        Created_at: row.Created_at || normalizedRow.created_at || 'Unknown',
        Group: row.Group || normalizedRow.group || 'Unknown',
        contact_name: row.contact_name || row.Contact_name || row.created_by || row.Created_by || 
                    normalizedRow.contact_name || normalizedRow.created_by || 'Unknown',
        'ETC Date': row['ETC Date'] || row.ETC_Date || row.etc_date || row.ETC || 
                  normalizedRow['etc date'] || normalizedRow.etc_date || null,
        Agent: row.Agent || normalizedRow.agent || 'Unassigned' // Add Agent field
      };
    });
    
    res.json(formattedRows);
  } catch (error) {
    console.error("Error fetching task tickets:", error);
    res.status(500).json({ error: 'Failed to fetch task tickets' });
  }
});

// Serve static files from the React build directory
app.use(express.static(path.join(__dirname, '../client/build')));

// For any request not matching an API route, send the React app
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/build', 'index.html'));
});

const PORT = process.env.PORT || 5001;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
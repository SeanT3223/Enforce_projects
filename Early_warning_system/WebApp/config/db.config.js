const mysql = require('mysql2/promise');
require('dotenv').config();

// Log connection attempt (but hide password)
console.log('*** DEBUG: Early Warning System Database connection details:');
console.log(`- Host: ${process.env.DB_HOST}`);
console.log(`- User: ${process.env.DB_USER}`);
console.log(`- Database: ${process.env.DB_NAME}`);
console.log(`- Port: ${process.env.DB_PORT || 'default'}`);

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 20,
  queueLimit: 0,
  idleTimeout: 60000,
  acquireTimeout: 60000
});

// Test connection when server starts
(async function testConnection() {
  try {
    const connection = await pool.getConnection();
    console.log('✅ Early Warning System Database connection successful!');
    
    // Test the Project_hours table specifically
    try {
      const [columns] = await connection.query('DESCRIBE Project_hours');
      console.log('*** DEBUG: Project_hours table structure:');
      columns.forEach(col => {
        console.log(`  - ${col.Field} (${col.Type}) ${col.Key === 'PRI' ? '[PRIMARY KEY]' : ''}`);
      });
      
      // Show sample data
      const [sampleData] = await connection.query('SELECT * FROM Project_hours LIMIT 5');
      console.log(`*** DEBUG: Sample data from Project_hours:`, sampleData.length, 'records');
      
      // Show total record count
      const [countResult] = await connection.query('SELECT COUNT(*) as total FROM Project_hours');
      console.log(`*** DEBUG: Total projects in database: ${countResult[0].total}`);
      
    } catch (err) {
      console.error('❌ Error checking Project_hours table:', err.message);
    }
    
    connection.release();
  } catch (err) {
    console.error('❌ Database connection failed:', err.message);
    console.error('Please check your database credentials and make sure MySQL is running.');
  }
})();

module.exports = pool;
const mysql = require('mysql2/promise');
require('dotenv').config();

// Log connection attempt (but hide password)
console.log('*** DEBUG: Database connection details:');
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
  connectionLimit: 10,
  queueLimit: 0
});

// Test connection when server starts
(async function testConnection() {
  try {
    const connection = await pool.getConnection();
    console.log('✅ Database connection successful!');
    
    // Test query to show available tables
    const [tables] = await connection.query('SHOW TABLES');
    console.log('*** DEBUG: Available tables:', tables);
    
    // Check the Dayforce_prospects table structure
    const [columns] = await connection.query('DESCRIBE Dayforce_prospects');
    console.log('*** DEBUG: Dayforce_prospects table structure:');
    columns.forEach(col => {
      console.log(`  - ${col.Field} (${col.Type}) ${col.Key === 'PRI' ? '[PRIMARY KEY]' : ''}`);
    });
    
    // Check if Entry_id exists and show some sample data
    const [sampleData] = await connection.query('SELECT Entry_id, Dayforce_rep, Prospect_name FROM Dayforce_prospects LIMIT 3');
    console.log('*** DEBUG: Sample data from Dayforce_prospects:');
    console.log(sampleData);
    
    connection.release();
  } catch (err) {
    console.error('❌ Database connection failed:', err.message);
    console.error('Please check your database credentials and make sure MySQL is running.');
  }
})();

module.exports = pool;
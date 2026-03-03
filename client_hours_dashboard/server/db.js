// db.js
const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  ssl: false, // SSL disabled as per your Python code
  connectTimeout: 60000, // 60 seconds timeout
  idleTimeout: 300000 // 5 minutes
});

// Handle pool errors
pool.on('connection', (connection) => {
  console.log('✅ New database connection established as id ' + connection.threadId);
});

pool.on('error', (err) => {
  console.error('❌ Database pool error:', err);
  if (err.code === 'PROTOCOL_CONNECTION_LOST') {
    console.log('🔄 Database connection lost, pool will reconnect automatically');
  } else {
    console.error('💥 Critical database error:', err);
  }
});

async function testConnection() {
  let retryCount = 0;
  const maxRetries = 5;

  while (retryCount < maxRetries) {
    try {
      console.log(`🔗 Attempting database connection (attempt ${retryCount + 1}/${maxRetries})...`);
      const connection = await pool.getConnection();

      // Test with a simple query
      await connection.query('SELECT 1');

      console.log('✅ Connected to MySQL database successfully!');
      console.log(`📊 Database: ${process.env.DB_NAME} on ${process.env.DB_HOST}`);
      connection.release();
      return true;
    } catch (error) {
      retryCount++;
      console.error(`❌ Database connection attempt ${retryCount} failed:`, error.message);

      if (retryCount >= maxRetries) {
        console.error('💥 All database connection attempts failed!');
        console.error('Database details:', {
          host: process.env.DB_HOST,
          database: process.env.DB_NAME,
          user: process.env.DB_USER
        });
        return false;
      }

      // Wait before retrying (exponential backoff)
      const delay = Math.min(1000 * Math.pow(2, retryCount), 10000);
      console.log(`⏳ Waiting ${delay}ms before retry...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  return false;
}

module.exports = { pool, testConnection };
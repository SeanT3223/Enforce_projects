const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 20,
  queueLimit: 0,
  idleTimeout: 60000
});

// VIP_Tracking database connection
const vipTrackingPool = mysql.createPool({
  host: process.env.VIP_DB_HOST || process.env.DB_HOST,
  user: process.env.VIP_DB_USER || process.env.DB_USER,
  password: process.env.VIP_DB_PASSWORD || process.env.DB_PASSWORD,
  database: 'VIP_Tracking',
  port: process.env.VIP_DB_PORT || process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  idleTimeout: 60000
});

// Test connections when server starts
(async function testConnections() {
  try {
    const connection = await pool.getConnection();
    console.log('✅ Main database connection established successfully');
    connection.release();
  } catch (err) {
    console.error('❌ Main database connection failed:', err.message);
    console.error('Please check your database credentials and make sure MySQL is running.');
  }

  try {
    const vipConnection = await vipTrackingPool.getConnection();
    console.log('✅ VIP_Tracking database connection established successfully');
    vipConnection.release();
  } catch (err) {
    console.error('❌ VIP_Tracking database connection failed:', err.message);
    console.error('VIP_Tracking database may not be available or credentials need to be configured.');
  }
})();

module.exports = { pool, vipTrackingPool };
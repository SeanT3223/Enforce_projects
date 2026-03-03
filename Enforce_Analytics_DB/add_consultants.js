const mysql = require('mysql2/promise');

(async () => {
  try {
    const pool = mysql.createPool({
      host: 'YOUR_DB_HOST',
      user: 'YOUR_DB_USER',
      password: 'YOUR_DB_PASSWORD',
      database: 'Enforce_Analytics'
    });

    console.log('Adding Paisley Luna and Chandler Brown to Consultant_Activity...');

    // Add Paisley Luna (note correct spelling from Mavenlink)
    await pool.query(`
      INSERT INTO Consultant_Activity (consultant_name, is_active)
      VALUES ('Paisley Luna', 1)
      ON DUPLICATE KEY UPDATE is_active = 1
    `);
    console.log('Added Paisley Luna');

    // Add Chandler Brown
    await pool.query(`
      INSERT INTO Consultant_Activity (consultant_name, is_active)
      VALUES ('Chandler Brown', 1)
      ON DUPLICATE KEY UPDATE is_active = 1
    `);
    console.log('Added Chandler Brown');

    // Verify
    console.log('\n=== Verification ===');
    const [consultants] = await pool.query(`
      SELECT consultant_name, is_active
      FROM Consultant_Activity
      WHERE consultant_name IN ('Paisley Luna', 'Chandler Brown')
    `);
    console.log('Newly added consultants:', consultants);

    await pool.end();
    console.log('\nDone!');
  } catch (err) {
    console.error('Error:', err.message);
  }
})();

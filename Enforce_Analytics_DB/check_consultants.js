const mysql = require('mysql2/promise');

(async () => {
  try {
    const pool = mysql.createPool({
      host: 'YOUR_DB_HOST',
      user: 'YOUR_DB_USER',
      password: 'YOUR_DB_PASSWORD',
      database: 'Enforce_Analytics'
    });

    console.log('=== Consultant_Activity Table ===');
    const [consultants] = await pool.query('SELECT consultant_name, is_active FROM Consultant_Activity ORDER BY consultant_name');
    consultants.forEach(c => {
      console.log(`${c.consultant_name}: is_active=${c.is_active}`);
    });

    console.log('\n=== Checking for Paisly Luna and Chandler Brown ===');
    const [paisly] = await pool.query("SELECT * FROM Consultant_Activity WHERE consultant_name LIKE '%Paisly%' OR consultant_name LIKE '%Luna%'");
    console.log('Paisly Luna in Consultant_Activity:', paisly.length > 0 ? 'YES' : 'NO');
    if (paisly.length > 0) console.log(paisly);

    const [chandler] = await pool.query("SELECT * FROM Consultant_Activity WHERE consultant_name LIKE '%Chandler%' OR consultant_name LIKE '%Brown%'");
    console.log('Chandler Brown in Consultant_Activity:', chandler.length > 0 ? 'YES' : 'NO');
    if (chandler.length > 0) console.log(chandler);

    console.log('\n=== Checking Mavenlink_Time_Entries for these users ===');
    const [paislyTime] = await pool.query("SELECT DISTINCT user_name FROM Mavenlink_Time_Entries WHERE user_name LIKE '%Paisly%' OR user_name LIKE '%Luna%'");
    console.log('Paisly Luna in Mavenlink_Time_Entries:', paislyTime.length > 0 ? paislyTime : 'NO');

    const [chandlerTime] = await pool.query("SELECT DISTINCT user_name FROM Mavenlink_Time_Entries WHERE user_name LIKE '%Chandler%' OR user_name LIKE '%Brown%'");
    console.log('Chandler Brown in Mavenlink_Time_Entries:', chandlerTime.length > 0 ? chandlerTime : 'NO');

    await pool.end();
  } catch (err) {
    console.error('Error:', err.message);
  }
})();

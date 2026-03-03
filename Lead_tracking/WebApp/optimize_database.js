const pool = require('./config/db.config');

async function optimizeDatabase() {
  try {
    console.log('🔧 Starting database optimization...');
    
    // Start transaction
    await pool.query('START TRANSACTION');
    
    try {
      // 1. Remove the unused Submission_timestamp column
      console.log('🗑️ Removing unused Submission_timestamp column...');
      await pool.query('ALTER TABLE Dayforce_prospects DROP COLUMN Submission_timestamp');
      console.log('✅ Removed Submission_timestamp column');
      
      // 2. Remove the now-redundant Converted_to_client column since we use Status
      console.log('🗑️ Removing redundant Converted_to_client column...');
      await pool.query('ALTER TABLE Dayforce_prospects DROP COLUMN Converted_to_client');
      console.log('✅ Removed Converted_to_client column');
      
      // 3. Add indexes for better performance
      console.log('⚡ Adding performance indexes...');
      
      // Index on Status for filtering
      await pool.query('CREATE INDEX idx_status ON Dayforce_prospects(Status)');
      console.log('✅ Added index on Status');
      
      // Index on Lead_received for date filtering
      await pool.query('CREATE INDEX idx_lead_received ON Dayforce_prospects(Lead_received)');
      console.log('✅ Added index on Lead_received');
      
      // Index on Prospect_name for joins and searches
      await pool.query('CREATE INDEX idx_prospect_name ON Dayforce_prospects(Prospect_name)');
      console.log('✅ Added index on Prospect_name');
      
      // Index on Dayforce_rep for filtering
      await pool.query('CREATE INDEX idx_dayforce_rep ON Dayforce_prospects(Dayforce_rep)');
      console.log('✅ Added index on Dayforce_rep');
      
      // Add indexes to other tables for better performance
      await pool.query('CREATE INDEX idx_upsells_prospect ON Upsells(Prospect_name)');
      await pool.query('CREATE INDEX idx_upsells_source ON Upsells(Source)');
      await pool.query('CREATE INDEX idx_pipeline_customer ON Project_pipeline(Customer)');
      console.log('✅ Added indexes to related tables');
      
      await pool.query('COMMIT');
      console.log('✅ Database optimization completed successfully');
      
      // Show final structure
      const [finalStructure] = await pool.query('DESCRIBE Dayforce_prospects');
      console.log('📊 Optimized table structure:');
      finalStructure.forEach(col => {
        console.log(`  - ${col.Field} (${col.Type}) ${col.Key === 'PRI' ? '[PRIMARY KEY]' : ''} ${col.Key === 'MUL' ? '[INDEXED]' : ''}`);
      });
      
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
    
  } catch (error) {
    console.error('❌ Error optimizing database:', error);
    if (error.code === 'ER_CANT_DROP_FIELD_OR_KEY') {
      console.log('ℹ️ Column may already be removed or index may already exist');
    }
    throw error;
  } finally {
    await pool.end();
  }
}

// Run the optimization
optimizeDatabase()
  .then(() => {
    console.log('🎉 Database optimization completed!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('💥 Database optimization failed:', error);
    process.exit(1);
  });
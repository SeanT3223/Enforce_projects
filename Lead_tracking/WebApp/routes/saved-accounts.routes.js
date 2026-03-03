const express = require('express');
const router = express.Router();
const pool = require('../config/db.config');

// Get all saved accounts
router.get('/', async (req, res) => {
    try {
        console.log('📊 Fetching all saved accounts...');
        
        const [rows] = await pool.query(`
            SELECT 
                id,
                customer_name,
                start_date,
                satisfaction_before,
                current_satisfaction,
                enforce_nps,
                pepm_annualized,
                customer_quotes,
                dayforce_csm,
                dayforce_ceae,
                created_at,
                updated_at
            FROM Saved_accounts 
            ORDER BY created_at DESC
        `);
        
        console.log(`✅ Found ${rows.length} saved accounts`);
        res.json(rows);
        
    } catch (error) {
        console.error('❌ Error fetching saved accounts:', error);
        res.status(500).json({ 
            error: 'Failed to fetch saved accounts',
            details: error.message 
        });
    }
});

// Get saved accounts statistics
router.get('/stats', async (req, res) => {
    try {
        console.log('📊 Calculating saved accounts statistics...');
        
        const [stats] = await pool.query(`
            SELECT 
                COUNT(*) as total_saved_accounts,
                AVG(current_satisfaction - satisfaction_before) as avg_satisfaction_improvement,
                SUM(pepm_annualized) as total_saved_pepm,
                AVG(enforce_nps) as avg_enforce_nps,
                COUNT(CASE WHEN current_satisfaction - satisfaction_before >= 5 THEN 1 END) as high_improvement_count,
                COUNT(CASE WHEN current_satisfaction - satisfaction_before >= 2 AND current_satisfaction - satisfaction_before < 5 THEN 1 END) as medium_improvement_count,
                COUNT(CASE WHEN current_satisfaction - satisfaction_before >= 1 AND current_satisfaction - satisfaction_before < 2 THEN 1 END) as low_improvement_count
            FROM Saved_accounts
        `);
        
        const [csmStats] = await pool.query(`
            SELECT dayforce_csm, COUNT(*) as count
            FROM Saved_accounts 
            GROUP BY dayforce_csm 
            ORDER BY count DESC
        `);
        
        const [ceaeStats] = await pool.query(`
            SELECT dayforce_ceae, COUNT(*) as count
            FROM Saved_accounts 
            GROUP BY dayforce_ceae 
            ORDER BY count DESC
        `);
        
        const [monthlyStats] = await pool.query(`
            SELECT 
                DATE_FORMAT(start_date, '%Y-%m') as month,
                COUNT(*) as accounts_saved
            FROM Saved_accounts 
            GROUP BY DATE_FORMAT(start_date, '%Y-%m')
            ORDER BY month DESC
            LIMIT 12
        `);
        
        const result = {
            summary: stats[0],
            csm_breakdown: csmStats,
            ceae_breakdown: ceaeStats,
            monthly_trend: monthlyStats
        };
        
        console.log('✅ Saved accounts statistics calculated');
        res.json(result);
        
    } catch (error) {
        console.error('❌ Error calculating saved accounts statistics:', error);
        res.status(500).json({ 
            error: 'Failed to calculate statistics',
            details: error.message 
        });
    }
});

// Create new saved account
router.post('/', async (req, res) => {
    try {
        console.log('📝 Creating new saved account...');
        console.log('Request body:', req.body);
        
        const {
            customerName,
            startDate,
            satisfactionBefore,
            currentSatisfaction,
            enforceNPS,
            pepmanannualized,
            customerQuotes,
            dayforceCSM,
            dayforceCEAE
        } = req.body;
        
        // Validation
        if (!customerName || !startDate || !satisfactionBefore || !currentSatisfaction || !enforceNPS || !pepmanannualized || !dayforceCSM || !dayforceCEAE) {
            return res.status(400).json({ 
                error: 'Missing required fields' 
            });
        }
        
        if (satisfactionBefore < 1 || satisfactionBefore > 10 || currentSatisfaction < 1 || currentSatisfaction > 10) {
            return res.status(400).json({ 
                error: 'Satisfaction scores must be between 1 and 10' 
            });
        }
        
        if (enforceNPS < -100 || enforceNPS > 100) {
            return res.status(400).json({ 
                error: 'Enforce NPS must be between -100 and 100' 
            });
        }
        
        const [result] = await pool.query(`
            INSERT INTO Saved_accounts (
                customer_name, 
                start_date, 
                satisfaction_before, 
                current_satisfaction, 
                enforce_nps, 
                pepm_annualized, 
                customer_quotes, 
                dayforce_csm, 
                dayforce_ceae
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            customerName,
            startDate,
            satisfactionBefore,
            currentSatisfaction,
            enforceNPS,
            pepmanannualized,
            customerQuotes || null,
            dayforceCSM,
            dayforceCEAE
        ]);
        
        console.log('✅ Saved account created successfully with ID:', result.insertId);
        
        // Fetch the created record
        const [newRecord] = await pool.query('SELECT * FROM Saved_accounts WHERE id = ?', [result.insertId]);
        
        res.status(201).json({
            message: 'Saved account created successfully',
            data: newRecord[0]
        });
        
    } catch (error) {
        console.error('❌ Error creating saved account:', error);
        res.status(500).json({ 
            error: 'Failed to create saved account',
            details: error.message 
        });
    }
});

// Update saved account
router.put('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        console.log(`📝 Updating saved account ID: ${id}`);
        
        const {
            customerName,
            startDate,
            satisfactionBefore,
            currentSatisfaction,
            enforceNPS,
            pepmanannualized,
            customerQuotes,
            dayforceCSM,
            dayforceCEAE
        } = req.body;
        
        // Validation
        if (satisfactionBefore && (satisfactionBefore < 1 || satisfactionBefore > 10)) {
            return res.status(400).json({ 
                error: 'Satisfaction before must be between 1 and 10' 
            });
        }
        
        if (currentSatisfaction && (currentSatisfaction < 1 || currentSatisfaction > 10)) {
            return res.status(400).json({ 
                error: 'Current satisfaction must be between 1 and 10' 
            });
        }
        
        if (enforceNPS && (enforceNPS < -100 || enforceNPS > 100)) {
            return res.status(400).json({ 
                error: 'Enforce NPS must be between -100 and 100' 
            });
        }
        
        const [result] = await pool.query(`
            UPDATE Saved_accounts SET 
                customer_name = ?, 
                start_date = ?, 
                satisfaction_before = ?, 
                current_satisfaction = ?, 
                enforce_nps = ?, 
                pepm_annualized = ?, 
                customer_quotes = ?, 
                dayforce_csm = ?, 
                dayforce_ceae = ?
            WHERE id = ?
        `, [
            customerName,
            startDate,
            satisfactionBefore,
            currentSatisfaction,
            enforceNPS,
            pepmanannualized,
            customerQuotes,
            dayforceCSM,
            dayforceCEAE,
            id
        ]);
        
        if (result.affectedRows === 0) {
            return res.status(404).json({ 
                error: 'Saved account not found' 
            });
        }
        
        console.log('✅ Saved account updated successfully');
        
        // Fetch the updated record
        const [updatedRecord] = await pool.query('SELECT * FROM Saved_accounts WHERE id = ?', [id]);
        
        res.json({
            message: 'Saved account updated successfully',
            data: updatedRecord[0]
        });
        
    } catch (error) {
        console.error('❌ Error updating saved account:', error);
        res.status(500).json({ 
            error: 'Failed to update saved account',
            details: error.message 
        });
    }
});

// Delete saved account
router.delete('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        console.log(`🗑️ Deleting saved account ID: ${id}`);
        
        const [result] = await pool.query('DELETE FROM Saved_accounts WHERE id = ?', [id]);
        
        if (result.affectedRows === 0) {
            return res.status(404).json({ 
                error: 'Saved account not found' 
            });
        }
        
        console.log('✅ Saved account deleted successfully');
        res.json({ 
            message: 'Saved account deleted successfully' 
        });
        
    } catch (error) {
        console.error('❌ Error deleting saved account:', error);
        res.status(500).json({ 
            error: 'Failed to delete saved account',
            details: error.message 
        });
    }
});

// Get single saved account by ID
router.get('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        console.log(`📊 Fetching saved account ID: ${id}`);
        
        const [rows] = await pool.query('SELECT * FROM Saved_accounts WHERE id = ?', [id]);
        
        if (rows.length === 0) {
            return res.status(404).json({ 
                error: 'Saved account not found' 
            });
        }
        
        console.log('✅ Saved account found');
        res.json(rows[0]);
        
    } catch (error) {
        console.error('❌ Error fetching saved account:', error);
        res.status(500).json({ 
            error: 'Failed to fetch saved account',
            details: error.message 
        });
    }
});

module.exports = router;
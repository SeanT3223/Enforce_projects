const express = require('express');
const router = express.Router();
const dayforce = require('../controllers/dayforce.controller');

console.log('*** ROUTES: Loading dayforce routes...');

// Get talent module analytics
router.get('/talent-modules', dayforce.getTalentModuleAnalytics);

// Get representative heatmap data
router.get('/representative-heatmap', dayforce.getRepresentativeHeatmap);

// Debug test endpoint
router.get('/test', (req, res) => {
  res.json({ message: 'Dayforce routes working', timestamp: new Date().toISOString() });
});

// Get summary statistics
router.get('/summary', dayforce.getSummaryStats);

console.log('*** ROUTES: Dayforce routes registered');

module.exports = router;
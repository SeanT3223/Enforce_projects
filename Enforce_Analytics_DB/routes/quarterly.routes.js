const express = require('express');
const router = express.Router();
const quarterlyController = require('../controllers/quarterly_performance.controller');

// Get quarterly performance rankings
// GET /api/quarterly?year=2025&quarter=Q3
router.get('/', quarterlyController.getQuarterlyPerformance);

// Get individual consultant quarterly details
// GET /api/quarterly/consultant/ExampleConsultant?year=2025&quarter=Q3
router.get('/consultant/:name', quarterlyController.getConsultantQuarterlyDetails);

module.exports = router;

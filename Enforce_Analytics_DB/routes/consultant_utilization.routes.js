const express = require('express');
const router = express.Router();
const utilizationController = require('../controllers/consultant_utilization.controller');

// Get consultant utilization metrics
// GET /api/consultant-utilization?year=2025&quarter=Q3
router.get('/', utilizationController.getConsultantUtilization);

// Get detailed utilization breakdown for a specific consultant
// GET /api/consultant-utilization/details/:name?year=2025&quarter=Q3
router.get('/details/:name', utilizationController.getConsultantUtilizationDetails);

module.exports = router;

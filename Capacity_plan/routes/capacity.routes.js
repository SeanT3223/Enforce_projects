const express = require('express');
const router = express.Router();
const CapacityController = require('../controllers/capacity.controller.simple');

// GET /api/capacity/test - Test query
router.get('/test', CapacityController.testQuery);

// GET /api/capacity/vip-metrics - Re-enabled for testing exclusions
router.get('/vip-metrics', CapacityController.getClaudeVipMetricsFixed);

// GET /api/capacity/metrics - Get capacity planning metrics (legacy - kept for compatibility)
router.get('/metrics', CapacityController.getCapacityMetrics);

// GET /api/capacity/trends - Get allocation trends
router.get('/trends', CapacityController.getAllocationTrends);

// GET /api/capacity/consultants - Get consultant availability
router.get('/consultants', CapacityController.getConsultantList);

// GET /api/capacity/consultant/:consultant/details - Get detailed work items for a consultant
router.get('/consultant/:consultant/details', CapacityController.getConsultantDetails);

// Simple test route to verify routing is working
router.get('/test-details', (req, res) => {
  res.json({ message: 'Test route working' });
});

// Test VIP route with debugging
router.get('/test-vip', (req, res) => {
  console.log('🧪 TEST VIP ROUTE CALLED');
  res.json({ message: 'VIP test route working', query: req.query });
});

// Debug database connection
router.get('/debug-db', CapacityController.debugDb);

// Debug PTO data for consultant capacity calculation
// Usage: /api/capacity/debug-pto (all consultants)
// Usage: /api/capacity/debug-pto?consultant=Chris (specific consultant)
// Usage: /api/capacity/debug-pto?consultant=Chris&days=60 (custom time horizon)
router.get('/debug-pto', CapacityController.debugPTO);

// Create consultant_activity table
router.get('/create-consultant-activity-table', CapacityController.createConsultantActivityTable);

// Test domain-based allocation system
router.get('/test-domain-allocation', CapacityController.testDomainAllocation);

// Audit consultant domain assignments
router.get('/audit-consultants', CapacityController.auditConsultantAssignments);

// NEW: Capacity validation endpoint - detailed breakdown of where hours come from
router.get('/validation', CapacityController.getCapacityValidation);

// NEW: Task timeline endpoint - shows individual tasks by month for validation
router.get('/task-timeline', CapacityController.getTaskTimeline);

// NEW: Business Group capacity metrics
router.get('/business-groups', CapacityController.getBusinessGroupMetrics);

// Test endpoint to check Clients_Table schema
router.get('/check-clients-schema', CapacityController.checkClientsTableSchema);

// Test endpoint to check Monthly_Hours_Tracking schema
router.get('/check-monthly-hours-schema', CapacityController.checkMonthlyHoursSchema);

// Debug endpoint to check Monthly_Hours_Tracking data for specific month
// Usage: /api/capacity/check-monthly-hours-data (all months summary)
// Usage: /api/capacity/check-monthly-hours-data?year=2025&month=11 (specific month)
router.get('/check-monthly-hours-data', CapacityController.checkMonthlyHoursData);

// Debug endpoint to see EXACT data the utilization-projected query returns
// Usage: /api/capacity/debug-utilization-query
router.get('/debug-utilization-query', CapacityController.debugUtilizationQuery);

// Create VIP_Capacity_History table and populate with current snapshot
router.get('/create-vip-capacity-history', CapacityController.createVipCapacityHistory);

// Add a VIP capacity snapshot (for monthly tracking)
router.get('/add-vip-capacity-snapshot', CapacityController.addVipCapacitySnapshot);

// NEW: Comprehensive validation with all 4 metrics
// Disabled - uses deleted utility files
// const ValidationController = require('../controllers/capacity.validation.comprehensive');
// router.get('/validation-comprehensive', ValidationController.getComprehensiveMetrics);

// NEW: Domain Projected Capacity (Historical VIP/MAS projection) - moved to end to test load order
router.get('/domain-projected', CapacityController.getDomainProjectedCapacity);

// NEW: Utilization-Based Projected Capacity (uses monthly_hours_tracking actual usage rates)
router.get('/utilization-projected', CapacityController.getUtilizationProjectedCapacity);

module.exports = router;
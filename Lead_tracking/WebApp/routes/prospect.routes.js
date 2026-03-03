const express = require('express');
const router = express.Router();
const prospects = require('../controllers/prospect.controller');

// Add debug middleware for all requests
router.use((req, res, next) => {
  console.log('*** ROUTE DEBUG: Request received:', req.method, req.path);
  console.log('*** ROUTE DEBUG: Request params:', req.params);
  console.log('*** ROUTE DEBUG: Request body:', req.body);
  next();
});

// Get all prospects
router.get('/', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET / route hit');
  next();
}, prospects.findAll);

// Create new prospect
router.post('/', (req, res, next) => {
  console.log('*** ROUTE DEBUG: POST / route hit');
  next();
}, prospects.create);

// Get representative heatmap data - MUST be before /:id route
router.get('/heatmap', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET /heatmap route hit');
  next();
}, prospects.getRepresentativeHeatmap);

// Get lead aging analytics - MUST be before /:id route
router.get('/aging', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET /aging route hit');
  next();
}, prospects.getLeadAgingAnalytics);

// Get prospect by ID
router.get('/:id', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET /:id route hit with ID:', req.params.id);
  next();
}, prospects.findOne);

// Get sales organizations/regions
router.get('/salesorgs/all', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET /salesorgs/all route hit');
  next();
}, prospects.findAllSalesOrgs);

// Get prospects grouped by region
router.get('/regions/stats', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET /regions/stats route hit');
  next();
}, prospects.findByRegion);

// Get region names for dropdowns
router.get('/regions/names', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET /regions/names route hit');
  next();
}, prospects.getRegionNames);

// Get all Dayforce prospects
router.get('/dayforce/all', (req, res, next) => {
  console.log('*** ROUTE DEBUG: GET /dayforce/all route hit');
  next();
}, prospects.findAllDayforceProspects);

// Update prospect converted status
router.put('/:id/status', (req, res, next) => {
  console.log('*** ROUTE DEBUG: PUT /:id/status route hit with ID:', req.params.id);
  console.log('*** ROUTE DEBUG: About to call prospects.updateStatus');
  next();
}, prospects.updateStatus);

// Update prospect (full update)
router.put('/:id', (req, res, next) => {
  console.log('*** ROUTE DEBUG: PUT /:id route hit with ID:', req.params.id);
  console.log('*** ROUTE DEBUG: About to call prospects.update');
  next();
}, prospects.update);

// Delete prospect
router.delete('/:id', (req, res, next) => {
  console.log('*** ROUTE DEBUG: DELETE /:id route hit with ID:', req.params.id);
  console.log('*** ROUTE DEBUG: About to call prospects.delete');
  next();
}, prospects.delete);

module.exports = router;
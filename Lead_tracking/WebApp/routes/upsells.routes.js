const express = require('express');
const router = express.Router();
const upsells = require('../controllers/upsells.controller');

// Add debug middleware for all requests
router.use((req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: Request received:', req.method, req.path);
  console.log('*** UPSELLS ROUTE DEBUG: Request params:', req.params);
  console.log('*** UPSELLS ROUTE DEBUG: Request body:', req.body);
  next();
});

// Get all upsells
router.get('/', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: GET / route hit');
  next();
}, upsells.findAll);

// Get upsells statistics
router.get('/stats', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: GET /stats route hit');
  next();
}, upsells.getStats);

// Get region names for source dropdown
router.get('/regions/names', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: GET /regions/names route hit');
  next();
}, upsells.getRegionNames);

// Get talent modules for dropdown
router.get('/talent-modules', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: GET /talent-modules route hit');
  next();
}, upsells.getTalentModules);

// Get upsell by ID
router.get('/:id', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: GET /:id route hit with ID:', req.params.id);
  next();
}, upsells.findOne);

// Create new upsell
router.post('/', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: POST / route hit');
  next();
}, upsells.create);

// Update upsell
router.put('/:id', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: PUT /:id route hit with ID:', req.params.id);
  next();
}, upsells.update);

// Delete upsell
router.delete('/:id', (req, res, next) => {
  console.log('*** UPSELLS ROUTE DEBUG: DELETE /:id route hit with ID:', req.params.id);
  next();
}, upsells.delete);

module.exports = router;
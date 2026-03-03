module.exports = app => {
  const upsellLeads = require('../controllers/upsell-leads.controller.js');

  var router = require('express').Router();

  // Create a new upsell lead
  router.post('/', upsellLeads.create);

  // Retrieve all upsell leads
  router.get('/', upsellLeads.findAll);

  // Retrieve statistics/analytics
  router.get('/stats', upsellLeads.getStats);

  // Retrieve region names for dropdown
  router.get('/regions/names', upsellLeads.getRegionNames);

  // Retrieve talent modules for dropdown
  router.get('/talent-modules', upsellLeads.getTalentModules);

  // Retrieve a single upsell lead with id
  router.get('/:id', upsellLeads.findOne);

  // Update an upsell lead with id
  router.put('/:id', upsellLeads.update);

  // Delete an upsell lead with id
  router.delete('/:id', upsellLeads.delete);

  app.use('/api/upsell-leads', router);
};
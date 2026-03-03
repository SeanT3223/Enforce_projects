module.exports = app => {
  console.log('*** ROUTES: Loading project-pipeline routes...');
  const projectPipeline = require('../controllers/project-pipeline.controller.js');

  var router = require('express').Router();

  // Add debug middleware
  router.use((req, res, next) => {
    console.log('*** PROJECT PIPELINE ROUTE: Request received:', req.method, req.path);
    console.log('*** PROJECT PIPELINE ROUTE: Full URL:', req.originalUrl);
    next();
  });

  // Create a new project pipeline record
  router.post('/', projectPipeline.create);

  // Retrieve all project pipeline records
  router.get('/', projectPipeline.findAll);

  // Retrieve statistics/analytics
  router.get('/stats', projectPipeline.getStats);

  // Retrieve pipeline statuses for dropdown
  router.get('/pipeline-statuses', projectPipeline.getPipelineStatuses);

  // Retrieve package interests for dropdown
  router.get('/package-interests', projectPipeline.getPackageInterests);

  // Retrieve a single project pipeline record with id
  router.get('/:id', projectPipeline.findOne);

  // Update a project pipeline record with id
  router.put('/:id', projectPipeline.update);

  // Delete a project pipeline record with id
  router.delete('/:id', projectPipeline.delete);

  app.use('/api/project-pipeline', router);
  console.log('*** ROUTES: Project-pipeline routes registered at /api/project-pipeline');
};
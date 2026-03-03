const express = require('express');
const router = express.Router();
const ProjectController = require('../controllers/project.controller');

// Dashboard statistics endpoint
router.get('/dashboard', ProjectController.getDashboardStats);

// Get all business groups
router.get('/business-groups', ProjectController.getBusinessGroups);

// Get all project warnings
router.get('/warnings', ProjectController.getProjectWarnings);

// Get projects by warning level (CRITICAL, DANGER, WARNING, ATTENTION, NORMAL)
router.get('/warnings/:level', ProjectController.getProjectsByWarningLevel);

// Get specific project details
router.get('/:projectId', ProjectController.getProjectDetails);

module.exports = router;
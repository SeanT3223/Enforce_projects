const express = require('express');
const router = express.Router();
const itemsCompletionController = require('../controllers/items_completion.controller');

// Get quarterly items completion for all consultants
// GET /api/items-completion?year=2025&quarter=Q4
router.get('/', itemsCompletionController.getQuarterlyItemsCompletion);

// Get detailed items breakdown for a specific consultant
// GET /api/items-completion/consultant/:name?year=2025&quarter=Q4
router.get('/consultant/:name', itemsCompletionController.getConsultantItemsDetails);

module.exports = router;

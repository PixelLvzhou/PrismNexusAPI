const express = require('express');
const { getActivityRecords, getActivityTypesController } = require('../controllers/activityController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/records', authenticateToken, getActivityRecords);

router.get('/types', authenticateToken, getActivityTypesController);

module.exports = router;

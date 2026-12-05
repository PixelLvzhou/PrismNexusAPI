const express = require('express');
const router = express.Router();
const healthController = require('../controllers/healthController');

router.get('/system-status', healthController.getSystemStatus);

module.exports = router;

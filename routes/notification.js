const express = require('express');
const { 
  getNotifications, 
  markAsRead, 
  markAllAsRead, 
  getUnreadCount, 
  getNotificationTypesController 
} = require('../controllers/notificationController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/notifications', authenticateToken, getNotifications);

router.get('/notifications/unread-count', authenticateToken, getUnreadCount);

router.get('/notifications/types', authenticateToken, getNotificationTypesController);

router.put('/notifications/read-all', authenticateToken, markAllAsRead);

router.put('/notifications/:id/read', authenticateToken, markAsRead);

module.exports = router;

const express = require('express');
const { 
  getNavigations, 
  getAllNavigations, 
  createNavigation, 
  updateNavigation, 
  deleteNavigation,
  getNavigationMenu,
  addNavigationMenu,
  removeNavigationMenu,
  updateNavigationMenuSort
} = require('../controllers/navigationController');
const { authenticateToken } = require('../middleware/auth');
const { requireNavManagePermission } = require('../middleware/admin');

const router = express.Router();

router.get('/navigation', authenticateToken, getNavigations);

router.get('/navigation/all', authenticateToken, requireNavManagePermission, getAllNavigations);

router.post('/navigation', authenticateToken, requireNavManagePermission, createNavigation);

router.put('/navigation/:id', authenticateToken, requireNavManagePermission, updateNavigation);

router.delete('/navigation/:id', authenticateToken, requireNavManagePermission, deleteNavigation);

router.get('/navigation/menu', authenticateToken, getNavigationMenu);

router.post('/navigation/menu', authenticateToken, requireNavManagePermission, addNavigationMenu);

router.delete('/navigation/menu/:id', authenticateToken, requireNavManagePermission, removeNavigationMenu);

router.put('/navigation/menu/:id/sort', authenticateToken, requireNavManagePermission, updateNavigationMenuSort);

module.exports = router;
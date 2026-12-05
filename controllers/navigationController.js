const { db } = require('../config/db');
const { recordActivity } = require('../utils/activityLogger');

const query = (sql, params) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        reject(err);
      } else {
        resolve(rows);
      }
    });
  });
};

const get = (sql, params) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        reject(err);
      } else {
        resolve(row);
      }
    });
  });
};

const run = (sql, params) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) {
        reject(err);
      } else {
        resolve({ insertId: this.lastID });
      }
    });
  });
};

const checkDbConnection = async () => {
  try {
    return new Promise((resolve) => {
      db.get('SELECT 1 AS test', (err) => {
        resolve(!err);
      });
    });
  } catch (error) {
    return false;
  }
};

const getNavigations = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const navigations = await query(
      "SELECT id, name, route, permission, status, strftime('%Y-%m-%d %H:%M:%S', created_at, 'localtime') as created_at, strftime('%Y-%m-%d %H:%M:%S', updated_at, 'localtime') as updated_at FROM navigation WHERE status = 1 ORDER BY created_at DESC"
    );

    const currentUserRole = req.user?.role || 'user';

    const result = navigations.map(item => ({
      ...item,
      permission: JSON.parse(item.permission)
    })).filter(nav => {
      const permissions = nav.permission || [];
      
      if (permissions.includes('all')) {
        return true;
      }
      
      return permissions.includes(currentUserRole);
    });

    res.status(200).json({ navigations: result });
  } catch (error) {
    console.error('查询导航信息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const getAllNavigations = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const { page = 1, page_size = 12 } = req.query;
    const offset = (page - 1) * page_size;

    const currentUserRole = req.user?.role || 'user';

    let whereClause = '';
    if (currentUserRole !== 'developer') {
      whereClause = ' WHERE (permission LIKE ? OR permission LIKE ?)';
    }

    const countResult = await get(
      `SELECT COUNT(*) as total FROM navigation${whereClause}`,
      currentUserRole !== 'developer' ? ['%all%', `%"${currentUserRole}"%`] : []
    );

    const navigations = await query(
      `SELECT id, name, route, permission, status, strftime('%Y-%m-%d %H:%M:%S', created_at, 'localtime') as created_at, strftime('%Y-%m-%d %H:%M:%S', updated_at, 'localtime') as updated_at FROM navigation${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...(currentUserRole !== 'developer' ? ['%all%', `%"${currentUserRole}"%`] : []), page_size, offset]
    );

    const result = navigations.map(item => ({
      ...item,
      permission: JSON.parse(item.permission)
    }));

    res.status(200).json({ 
      navigations: result,
      pagination: {
        page: parseInt(page),
        page_size: parseInt(page_size),
        total: countResult.total,
        total_pages: Math.ceil(countResult.total / page_size)
      }
    });
  } catch (error) {
    console.error('查询所有导航信息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const createNavigation = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const { name, route, permission, status } = req.body;

    if (!name || !route) {
      return res.status(400).json({ error: '请提供导航名称和路由' });
    }

    const permissions = permission && Array.isArray(permission) 
      ? JSON.stringify(permission) 
      : '["user"]';

    const navStatus = status !== undefined ? (status ? 1 : 0) : 1;

    const result = await run(
      'INSERT INTO navigation (name, route, permission, status) VALUES (?, ?, ?, ?)',
      [name, route, permissions, navStatus]
    );

    recordActivity(req, {
      userId: req.user.id,
      action: '新增了导航信息',
      type: 'data',
      targetName: name
    });

    res.status(201).json({ message: '导航信息创建成功', id: result.insertId });
  } catch (error) {
    console.error('创建导航信息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const updateNavigation = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const { id } = req.params;
    const { name, route, permission, status } = req.body;

    if (!id) {
      return res.status(400).json({ error: '请提供导航ID' });
    }

    const existingNav = await query('SELECT * FROM navigation WHERE id = ?', [id]);
    if (existingNav.length === 0) {
      return res.status(404).json({ error: '导航信息不存在' });
    }

    const updateFields = [];
    const params = [];

    if (name) {
      updateFields.push('name = ?');
      params.push(name);
    }
    if (route) {
      updateFields.push('route = ?');
      params.push(route);
    }
    if (permission && Array.isArray(permission)) {
      updateFields.push('permission = ?');
      params.push(JSON.stringify(permission));
    }
    if (status !== undefined) {
      updateFields.push('status = ?');
      params.push(status ? 1 : 0);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({ error: '请提供要修改的字段' });
    }

    params.push(id);

    await run(
      `UPDATE navigation SET ${updateFields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      params
    );

    if (status === false || status === 0) {
      await run('DELETE FROM navigation_menu WHERE navigation_id = ?', [id]);
    }

    const navName = name || existingNav[0].name;

    recordActivity(req, {
      userId: req.user.id,
      action: '修改了导航信息',
      type: 'data',
      targetName: navName
    });

    res.status(200).json({ message: '导航信息更新成功' });
  } catch (error) {
    console.error('更新导航信息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const deleteNavigation = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const { id } = req.params;

    if (!id) {
      return res.status(400).json({ error: '请提供导航ID' });
    }

    const existingNav = await query('SELECT * FROM navigation WHERE id = ?', [id]);
    if (existingNav.length === 0) {
      return res.status(404).json({ error: '导航信息不存在' });
    }

    await run('DELETE FROM navigation_menu WHERE navigation_id = ?', [id]);

    await run('DELETE FROM navigation WHERE id = ?', [id]);

    recordActivity(req, {
      userId: req.user.id,
      action: '删除了导航信息',
      type: 'data',
      targetName: existingNav[0].name
    });

    res.status(200).json({ message: '导航信息删除成功' });
  } catch (error) {
    console.error('删除导航信息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const getNavigationMenu = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const currentUserRole = req.user?.role || 'user';

    const menuItems = await query(
      `SELECT 
        nm.id as menu_id,
        nm.navigation_id,
        nm.sort_order,
        n.id,
        n.name,
        n.route,
        n.permission,
        n.status,
        strftime('%Y-%m-%d %H:%M:%S', nm.created_at, 'localtime') as created_at,
        strftime('%Y-%m-%d %H:%M:%S', nm.updated_at, 'localtime') as updated_at
      FROM navigation_menu nm
      JOIN navigation n ON nm.navigation_id = n.id
      WHERE n.status = 1
      ORDER BY nm.sort_order ASC`
    );

    const result = menuItems.map(item => ({
      menu_id: item.menu_id,
      navigation_id: item.navigation_id,
      sort_order: item.sort_order,
      id: item.id,
      name: item.name,
      route: item.route,
      permission: JSON.parse(item.permission),
      status: item.status,
      created_at: item.created_at,
      updated_at: item.updated_at
    })).filter(nav => {
      const permissions = nav.permission || [];
      
      if (permissions.includes('all')) {
        return true;
      }
      
      return permissions.includes(currentUserRole);
    });

    res.status(200).json({ menu: result });
  } catch (error) {
    console.error('查询导航菜单失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const addNavigationMenu = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const { navigation_id } = req.body;

    if (!navigation_id) {
      return res.status(400).json({ error: '请提供导航ID' });
    }

    const existingNav = await query('SELECT * FROM navigation WHERE id = ? AND status = 1', [navigation_id]);
    if (existingNav.length === 0) {
      return res.status(404).json({ error: '导航信息不存在或已禁用' });
    }

    const existingMenu = await query('SELECT * FROM navigation_menu WHERE navigation_id = ?', [navigation_id]);
    if (existingMenu.length > 0) {
      return res.status(400).json({ error: '该导航已在菜单中' });
    }

    const maxSortResult = await get('SELECT MAX(sort_order) as max_sort FROM navigation_menu');
    const newSortOrder = (maxSortResult.max_sort || 0) + 1;

    if (newSortOrder > 7) {
      return res.status(400).json({ error: '导航菜单最多支持7条' });
    }

    const result = await run(
      'INSERT INTO navigation_menu (navigation_id, sort_order) VALUES (?, ?)',
      [navigation_id, newSortOrder]
    );

    recordActivity(req, {
      userId: req.user.id,
      action: '添加了导航菜单',
      type: 'data',
      targetName: existingNav[0].name
    });

    res.status(201).json({ message: '导航菜单添加成功', id: result.insertId });
  } catch (error) {
    console.error('添加导航菜单失败:', error.message);
    if (error.message.includes('UNIQUE constraint failed')) {
      res.status(400).json({ error: '该导航已在菜单中' });
    } else {
      res.status(500).json({ error: '服务器错误' });
    }
  }
};

const removeNavigationMenu = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const { id } = req.params;

    if (!id) {
      return res.status(400).json({ error: '请提供菜单ID' });
    }

    const existingMenu = await query('SELECT * FROM navigation_menu WHERE id = ?', [id]);
    if (existingMenu.length === 0) {
      return res.status(404).json({ error: '导航菜单记录不存在' });
    }

    const navMenuItem = await get('SELECT navigation_id FROM navigation_menu WHERE id = ?', [id]);
    let navName = '';
    if (navMenuItem) {
      const nav = await get('SELECT name FROM navigation WHERE id = ?', [navMenuItem.navigation_id]);
      navName = nav ? nav.name : '';
    }

    const deletedSortOrder = existingMenu[0].sort_order;

    await run('DELETE FROM navigation_menu WHERE id = ?', [id]);

    await run(
      'UPDATE navigation_menu SET sort_order = sort_order - 1, updated_at = CURRENT_TIMESTAMP WHERE sort_order > ?',
      [deletedSortOrder]
    );

    recordActivity(req, {
      userId: req.user.id,
      action: '移除了导航菜单',
      type: 'data',
      targetName: navName
    });

    res.status(200).json({ message: '导航菜单删除成功' });
  } catch (error) {
    console.error('删除导航菜单失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const updateNavigationMenuSort = async (req, res) => {
  try {
    const isConnected = await checkDbConnection();
    if (!isConnected) {
      return res.status(500).json({ error: '数据库连接失败' });
    }

    const { id } = req.params;
    const { direction } = req.body;

    if (!id || !direction) {
      return res.status(400).json({ error: '请提供菜单ID和方向' });
    }

    const existingMenu = await query('SELECT * FROM navigation_menu WHERE id = ?', [id]);
    if (existingMenu.length === 0) {
      return res.status(404).json({ error: '导航菜单记录不存在' });
    }

    const currentSortOrder = existingMenu[0].sort_order;

    if (direction === 'up') {
      if (currentSortOrder <= 1) {
        return res.status(400).json({ error: '已经是第一条' });
      }

      await run(
        'UPDATE navigation_menu SET sort_order = sort_order + 1, updated_at = CURRENT_TIMESTAMP WHERE sort_order = ?',
        [currentSortOrder - 1]
      );

      await run(
        'UPDATE navigation_menu SET sort_order = sort_order - 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [id]
      );
    } else if (direction === 'down') {
      const maxSortResult = await get('SELECT MAX(sort_order) as max_sort FROM navigation_menu');
      const maxSortOrder = maxSortResult.max_sort || 1;

      if (currentSortOrder >= maxSortOrder) {
        return res.status(400).json({ error: '已经是最后一条' });
      }

      await run(
        'UPDATE navigation_menu SET sort_order = sort_order - 1, updated_at = CURRENT_TIMESTAMP WHERE sort_order = ?',
        [currentSortOrder + 1]
      );

      await run(
        'UPDATE navigation_menu SET sort_order = sort_order + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [id]
      );
    } else {
      return res.status(400).json({ error: '无效的方向参数' });
    }

    res.status(200).json({ message: '排序更新成功' });
  } catch (error) {
    console.error('更新导航菜单排序失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

module.exports = {
  getNavigations,
  getAllNavigations,
  createNavigation,
  updateNavigation,
  deleteNavigation,
  getNavigationMenu,
  addNavigationMenu,
  removeNavigationMenu,
  updateNavigationMenuSort
};
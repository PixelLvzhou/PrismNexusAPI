const { db } = require('../config/db');
const { NOTIFICATION_TYPES, getNotificationTypes } = require('../utils/notificationUtils');

const query = (sql, params) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => {
    if (err) reject(err);
    else resolve(rows);
  });
});

const get = (sql, params) => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => {
    if (err) reject(err);
    else resolve(row);
  });
});

const getTaskStatus = async (relatedType, relatedId) => {
  let tableName = null;
  switch (relatedType) {
    case 'permission_application':
      tableName = 'permission_applications';
      break;
    default:
      return null;
  }

  const result = await get(`SELECT status FROM ${tableName} WHERE id = ?`, [relatedId]);
  if (!result) return null;
  return result.status === 'pending' ? 'pending' : 'completed';
};

const getRoute = (relatedType) => {
  const routeMap = {
    permission_application: '/permission-manage'
  };
  return routeMap[relatedType] || null;
};

const getNotifications = async (req, res) => {
  try {
    const { type, is_read, page = 1, page_size = 20 } = req.query;
    const userId = req.user.id;

    let finalPageSize = parseInt(page_size, 10);
    if (finalPageSize > 50) finalPageSize = 50;
    if (finalPageSize < 1) finalPageSize = 20;

    const pageNum = parseInt(page, 10) || 1;
    const offset = (pageNum - 1) * finalPageSize;

    const conditions = ['n.user_id = ?'];
    const params = [userId];

    if (type) {
      conditions.push('n.type = ?');
      params.push(type);
    }

    if (is_read !== undefined && is_read !== null) {
      conditions.push('n.is_read = ?');
      params.push(parseInt(is_read, 10));
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const countSql = `SELECT COUNT(*) as total FROM notifications n ${whereClause}`;
    const countResult = await get(countSql, params);
    const total = countResult.total;

    const notifications = await query(`
      SELECT n.id, n.type, n.title, n.content, n.related_id, n.related_type, n.is_read, n.created_at
      FROM notifications n
      ${whereClause}
      ORDER BY n.created_at DESC
      LIMIT ? OFFSET ?
    `, [...params, finalPageSize, offset]);

    const typeMap = {};
    NOTIFICATION_TYPES.forEach(t => {
      typeMap[t.value] = t.label;
    });

    const formattedNotifications = await Promise.all(notifications.map(async n => {
      let taskStatus = null;
      let route = null;

      if (n.type === 'task') {
        taskStatus = await getTaskStatus(n.related_type, n.related_id);
        route = getRoute(n.related_type);
      }

      return {
        id: n.id,
        type: n.type,
        type_name: typeMap[n.type] || n.type,
        title: n.title,
        content: n.content,
        related_id: n.related_id,
        related_type: n.related_type,
        is_read: n.is_read,
        created_at: n.created_at,
        task_status: taskStatus,
        route: route
      };
    }));

    res.status(200).json({
      notifications: formattedNotifications,
      pagination: {
        page: pageNum,
        page_size: finalPageSize,
        total,
        total_pages: Math.ceil(total / finalPageSize)
      }
    });
  } catch (error) {
    console.error('获取通知列表失败:', error.message);
    res.status(500).json({ error: '获取通知列表失败' });
  }
};

const markAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const notification = await get('SELECT * FROM notifications WHERE id = ? AND user_id = ?', [id, userId]);

    if (!notification) {
      return res.status(404).json({ error: '通知不存在' });
    }

    await new Promise((resolve, reject) => {
      db.run('UPDATE notifications SET is_read = 1 WHERE id = ?', [id], (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    res.status(200).json({ success: true, message: '通知已标记为已读' });
  } catch (error) {
    console.error('标记通知已读失败:', error.message);
    res.status(500).json({ error: '标记通知已读失败' });
  }
};

const markAllAsRead = async (req, res) => {
  try {
    const userId = req.user.id;

    const result = await new Promise((resolve, reject) => {
      db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', [userId], function(err) {
        if (err) reject(err);
        else resolve(this.changes);
      });
    });

    res.status(200).json({ success: true, message: '已全部标记为已读', count: result });
  } catch (error) {
    console.error('标记全部通知已读失败:', error.message);
    res.status(500).json({ error: '标记全部通知已读失败' });
  }
};

const getUnreadCount = async (req, res) => {
  try {
    const userId = req.user.id;

    const byType = {
      system: 0,
      task: 0,
      broadcast: 0
    };

    const notifications = await query(
      'SELECT id, type, related_id, related_type, is_read FROM notifications WHERE user_id = ?',
      [userId]
    );

    let totalUnread = 0;

    for (const n of notifications) {
      let isUnread = false;

      if (n.type === 'task') {
        const taskStatus = await getTaskStatus(n.related_type, n.related_id);
        isUnread = taskStatus === 'pending';
      } else {
        isUnread = n.is_read === 0;
      }

      if (isUnread) {
        totalUnread++;
        if (byType[n.type] !== undefined) {
          byType[n.type]++;
        }
      }
    }

    res.status(200).json({
      count: totalUnread,
      by_type: byType
    });
  } catch (error) {
    console.error('获取未读通知数量失败:', error.message);
    res.status(500).json({ error: '获取未读通知数量失败' });
  }
};

const getNotificationTypesController = async (req, res) => {
  try {
    const types = getNotificationTypes();
    res.status(200).json({ types });
  } catch (error) {
    console.error('获取通知类型失败:', error.message);
    res.status(500).json({ error: '获取通知类型失败' });
  }
};

module.exports = {
  getNotifications,
  markAsRead,
  markAllAsRead,
  getUnreadCount,
  getNotificationTypesController
};

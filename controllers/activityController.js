const { db } = require('../config/db');
const { getActivityTypes, ACTIVITY_TYPES } = require('../utils/activityLogger');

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

const getActivityRecords = async (req, res) => {
  try {
    const { type, user_id, start_date, end_date, page = 1, page_size = 20 } = req.query;
    const currentUser = req.user;

    let finalPageSize = parseInt(page_size, 10);
    if (finalPageSize > 100) finalPageSize = 100;
    if (finalPageSize < 1) finalPageSize = 20;

    const pageNum = parseInt(page, 10) || 1;
    const offset = (pageNum - 1) * finalPageSize;

    const conditions = [];
    const params = [];

    if (currentUser.role === 'developer') {
      if (user_id) {
        conditions.push('ar.user_id = ?');
        params.push(parseInt(user_id, 10));
      }
    } else {
      conditions.push('ar.user_id = ?');
      params.push(currentUser.id);
    }

    if (type) {
      conditions.push('ar.type = ?');
      params.push(type);
    }

    if (start_date) {
      conditions.push('ar.created_at >= ?');
      params.push(`${start_date} 00:00:00`);
    }

    if (end_date) {
      conditions.push('ar.created_at <= ?');
      params.push(`${end_date} 23:59:59`);
    }

    const whereClause = conditions.length > 0
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    const countSql = `SELECT COUNT(*) as total FROM activity_records ar ${whereClause}`;
    const countResult = await get(countSql, params);
    const total = countResult.total;

    const recordsSql = `
      SELECT ar.id, ar.user_id, ar.user_name, ar.user_avatar, ar.user_role,
             ar.action, ar.target_name, ar.type, ar.status, ar.ip_address,
             ar.created_at
      FROM activity_records ar
      ${whereClause}
      ORDER BY ar.created_at DESC
      LIMIT ? OFFSET ?
    `;
    const records = await query(recordsSql, [...params, finalPageSize, offset]);

    const typeMap = {};
    ACTIVITY_TYPES.forEach(t => {
      typeMap[t.value] = t.label;
    });

    const formattedRecords = records.map(r => ({
      id: r.id,
      user_id: r.user_id,
      user_name: r.user_name,
      user_avatar: r.user_avatar,
      user_role: r.user_role,
      action: r.action,
      target_name: r.target_name,
      type: r.type,
      type_name: typeMap[r.type] || r.type,
      status: r.status,
      ip_address: r.ip_address,
      created_at: r.created_at
    }));

    res.status(200).json({
      records: formattedRecords,
      pagination: {
        page: pageNum,
        page_size: finalPageSize,
        total,
        total_pages: Math.ceil(total / finalPageSize)
      }
    });
  } catch (error) {
    console.error('获取活动记录失败:', error.message);
    res.status(500).json({ error: '获取活动记录失败' });
  }
};

const getActivityTypesController = async (req, res) => {
  try {
    const types = getActivityTypes();
    res.status(200).json({ types });
  } catch (error) {
    console.error('获取活动类型失败:', error.message);
    res.status(500).json({ error: '获取活动类型失败' });
  }
};

module.exports = {
  getActivityRecords,
  getActivityTypesController
};
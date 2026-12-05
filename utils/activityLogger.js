const { db } = require('../config/db');

const ACTIVITY_TYPES = [
  { value: 'auth', label: '认证', color: '#1890ff' },
  { value: 'data', label: '数据操作', color: '#52c41a' },
  { value: 'export', label: '导出', color: '#faad14' },
  { value: 'audit', label: '审核', color: '#722ed1' },
  { value: 'import', label: '导入', color: '#13c2c2' },
  { value: 'system', label: '系统', color: '#f5222d' }
];

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip;
}

async function recordActivity(req, params) {
  try {
    const { userId, action, type, targetName } = params;
    const userAgent = req.headers['user-agent'] || '';
    const ip = getClientIp(req);

    const user = await new Promise((resolve, reject) => {
      db.get(
        'SELECT username, avatar_url, role FROM users WHERE id = ?',
        [userId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO activity_records (user_id, user_name, user_avatar, user_role, action, type, target_name, ip_address, user_agent, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'))`,
        [
          userId,
          user ? user.username : '',
          user ? user.avatar_url : '',
          user ? user.role : '',
          action,
          type,
          targetName || '',
          ip,
          userAgent,
          'success'
        ],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });
  } catch (error) {
    console.error('Record activity error:', error.message);
  }
}

async function cleanupOldRecords() {
  try {
    const result = await new Promise((resolve, reject) => {
      db.run(
        `DELETE FROM activity_records WHERE created_at < strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime', '-30 days')`,
        function(err) {
          if (err) reject(err);
          else resolve(this.changes);
        }
      );
    });
    return result;
  } catch (error) {
    console.error('Cleanup old records error:', error.message);
    return 0;
  }
}

function getActivityTypes() {
  return [...ACTIVITY_TYPES];
}

module.exports = {
  ACTIVITY_TYPES,
  recordActivity,
  getClientIp,
  cleanupOldRecords,
  getActivityTypes
};
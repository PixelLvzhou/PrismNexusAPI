const { db } = require('../config/db');

const NOTIFICATION_TYPES = [
  { value: 'system', label: '系统消息', description: '系统自动生成的通知消息' },
  { value: 'broadcast', label: '广播消息', description: '管理员主动发布的通知' },
  { value: 'task', label: '待处理任务', description: '需要您处理的任务通知' }
];

async function createNotification(params) {
  try {
    const { userId, type, title, content = null, relatedId = null, relatedType = null } = params;

    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO notifications (user_id, type, title, content, related_id, related_type, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'))`,
        [userId, type, title, content, relatedId, relatedType],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });
  } catch (error) {
    console.error('Create notification error:', error.message);
  }
}

async function createNotificationsForUsers(userIds, notificationData) {
  try {
    const { type, title, content = null, relatedId = null, relatedType = null } = notificationData;

    const insertPromises = userIds.map(userId => {
      return new Promise((resolve, reject) => {
        db.run(
          `INSERT INTO notifications (user_id, type, title, content, related_id, related_type, is_read, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'))`,
          [userId, type, title, content, relatedId, relatedType],
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });
    });

    await Promise.all(insertPromises);
  } catch (error) {
    console.error('Create notifications for users error:', error.message);
  }
}

async function cleanupOldNotifications() {
  try {
    const result = await new Promise((resolve, reject) => {
      db.run(
        `DELETE FROM notifications WHERE created_at < strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime', '-90 days')`,
        function(err) {
          if (err) reject(err);
          else resolve(this.changes);
        }
      );
    });
    console.log(`Cleaned up ${result} old notifications`);
    return result;
  } catch (error) {
    console.error('Cleanup old notifications error:', error.message);
    return 0;
  }
}

function getNotificationTypes() {
  return [...NOTIFICATION_TYPES];
}

module.exports = {
  NOTIFICATION_TYPES,
  createNotification,
  createNotificationsForUsers,
  cleanupOldNotifications,
  getNotificationTypes
};

const { db } = require('../config/db');
const { getOnlineUserCount, getClient } = require('../config/redis');

const STATUS = {
  NORMAL: 'normal',
  ERROR: 'error',
  UNKNOWN: 'unknown'
};

const checkDatabase = async () => {
  try {
    return new Promise((resolve) => {
      db.get('SELECT 1 AS test', (err) => {
        if (err) {
          console.error('Database check failed:', err.message);
          resolve(STATUS.ERROR);
        } else {
          resolve(STATUS.NORMAL);
        }
      });
    });
  } catch (error) {
    console.error('Database check exception:', error.message);
    return STATUS.ERROR;
  }
};

const checkRedis = async () => {
  try {
    const client = getClient();
    if (!client || !client.isOpen) return STATUS.ERROR;

    const result = await Promise.race([
      client.ping(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Redis ping timeout')), 1000)
      )
    ]);

    return result === 'PONG' ? STATUS.NORMAL : STATUS.ERROR;
  } catch (error) {
    console.error('Redis check failed:', error.message);
    return STATUS.ERROR;
  }
};

const getSystemStatus = async (req, res) => {
  try {
    const server = STATUS.NORMAL;
    const database = await checkDatabase();
    const api = STATUS.NORMAL;
    const redis = await checkRedis();
    const onlineUsers = redis === STATUS.NORMAL ? await getOnlineUserCount() : 0;

    res.status(200).json({
      server,
      database,
      api,
      redis,
      onlineUsers,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Health check error:', error.message);
    res.status(500).json({
      server: STATUS.ERROR,
      database: STATUS.UNKNOWN,
      api: STATUS.ERROR,
      onlineUsers: 0,
      timestamp: new Date().toISOString()
    });
  }
};

module.exports = {
  getSystemStatus
};

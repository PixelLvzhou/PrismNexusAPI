const redis = require('redis');
require('dotenv').config();

let client = null;
let useRedis = false;
let memoryStore = new Map();
let memorySortedSet = new Map();

const ONLINE_USERS_KEY = 'online_users';
const ONLINE_WINDOW_MS = 15 * 60 * 1000;

const connectRedis = async () => {
  try {
    client = redis.createClient({
      socket: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT) || 6379,
        reconnectStrategy: (retries) => {
          if (retries > 3) {
            console.warn('Redis connection retries exhausted, stopping retry');
            return new Error('Max retries exceeded');
          }
          return Math.min(retries * 500, 2000);
        }
      }
    });

    client.on('error', (err) => {
      if (err.message !== 'Max retries exceeded') {
        console.error('Redis connection error:', err.message);
      }
    });

    await client.connect();
    console.log('Redis connected successfully');
    useRedis = true;
    return true;
  } catch (err) {
    if (err.message !== 'Max retries exceeded') {
      console.error('Redis connection failed, using memory store:', err.message);
    }
    useRedis = false;
    return false;
  }
};

const isAvailable = () => useRedis;

const setKeyValue = async (key, value, expireSeconds) => {
  try {
    if (useRedis) {
      if (expireSeconds) {
        await client.set(key, value, { EX: expireSeconds });
      } else {
        await client.set(key, value);
      }
      return true;
    } else {
      const item = {
        value,
        expireAt: expireSeconds ? Date.now() + expireSeconds * 1000 : null
      };
      memoryStore.set(key, item);
      return true;
    }
  } catch (error) {
    console.error('Redis setKeyValue error:', error.message);
    return false;
  }
};

const getKeyValue = async (key) => {
  try {
    if (useRedis) {
      return await client.get(key);
    } else {
      const item = memoryStore.get(key);
      if (!item) return null;
      if (item.expireAt && Date.now() > item.expireAt) {
        memoryStore.delete(key);
        return null;
      }
      return item.value;
    }
  } catch (error) {
    console.error('Redis getKeyValue error:', error.message);
    return null;
  }
};

const deleteKey = async (key) => {
  try {
    if (useRedis) {
      await client.del(key);
    } else {
      memoryStore.delete(key);
    }
    return true;
  } catch (error) {
    console.error('Redis deleteKey error:', error.message);
    return false;
  }
};

const recordUserActivity = async (userId) => {
  try {
    const now = Date.now();
    if (useRedis) {
      await client.zAdd(ONLINE_USERS_KEY, [{ score: now, value: String(userId) }]);
      await client.zRemRangeByScore(ONLINE_USERS_KEY, '-inf', now - ONLINE_WINDOW_MS);
    } else {
      if (!memorySortedSet.has(ONLINE_USERS_KEY)) {
        memorySortedSet.set(ONLINE_USERS_KEY, new Map());
      }
      const sortedSet = memorySortedSet.get(ONLINE_USERS_KEY);
      sortedSet.set(String(userId), now);
      for (const [uid, timestamp] of sortedSet.entries()) {
        if (now - timestamp > ONLINE_WINDOW_MS) {
          sortedSet.delete(uid);
        }
      }
    }
    return true;
  } catch (error) {
    console.error('Redis recordUserActivity error:', error.message);
    return false;
  }
};

const getOnlineUserCount = async () => {
  try {
    const now = Date.now();
    const windowStart = now - ONLINE_WINDOW_MS;
    
    if (useRedis) {
      await client.zRemRangeByScore(ONLINE_USERS_KEY, '-inf', windowStart);
      return await client.zCard(ONLINE_USERS_KEY);
    } else {
      if (!memorySortedSet.has(ONLINE_USERS_KEY)) {
        return 0;
      }
      const sortedSet = memorySortedSet.get(ONLINE_USERS_KEY);
      let count = 0;
      for (const [uid, timestamp] of sortedSet.entries()) {
        if (timestamp >= windowStart) {
          count++;
        } else {
          sortedSet.delete(uid);
        }
      }
      return count;
    }
  } catch (error) {
    console.error('Redis getOnlineUserCount error:', error.message);
    return 0;
  }
};

// 获取当前在线窗口内的用户 ID 集合
const getOnlineUserIds = async () => {
  const ids = new Set();
  const windowStart = Date.now() - ONLINE_WINDOW_MS;

  try {
    if (useRedis) {
      await client.zRemRangeByScore(ONLINE_USERS_KEY, '-inf', windowStart);
      const members = await client.zRangeByScore(ONLINE_USERS_KEY, windowStart, '+inf');
      members.forEach((member) => ids.add(Number(member)));
    } else {
      const sortedSet = memorySortedSet.get(ONLINE_USERS_KEY);
      if (sortedSet) {
        for (const [uid, timestamp] of sortedSet.entries()) {
          if (timestamp >= windowStart) {
            ids.add(Number(uid));
          } else {
            sortedSet.delete(uid);
          }
        }
      }
    }
  } catch (error) {
    console.error('Redis getOnlineUserIds error:', error.message);
  }

  return ids;
};

const getClient = () => client;

module.exports = {
  connectRedis,
  isAvailable,
  setKeyValue,
  getKeyValue,
  deleteKey,
  recordUserActivity,
  getOnlineUserCount,
  getOnlineUserIds,
  getClient
};

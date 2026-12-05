const jwt = require('jsonwebtoken');
const { db } = require('../config/db');
require('dotenv').config();

// 查询用户当前的会话标识和状态
const getUserSession = (userId) => {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT active_session_id, status FROM users WHERE id = ? AND deleted_at IS NULL',
      [userId],
      (err, row) => {
        if (err) {
          reject(err);
        } else {
          resolve(row);
        }
      }
    );
  });
};

// 校验 token 是否为该用户当前有效的单端会话
const validateSession = async (decoded) => {
  const user = await getUserSession(decoded.id);

  if (!user) {
    return { valid: false, code: 'ACCOUNT_INVALID', error: '账号不存在或已被删除' };
  }

  if (user.status === 'disabled') {
    return { valid: false, code: 'ACCOUNT_DISABLED', error: '账号已被封禁，请联系作者进行解封' };
  }

  // 旧版本 token 没有 sid，统一要求重新登录
  if (!decoded.sid) {
    return { valid: false, code: 'SESSION_EXPIRED', error: '登录状态已失效，请重新登录' };
  }

  // sid 与数据库当前值不一致，说明账号已在其他设备登录（被顶号）
  if (user.active_session_id !== decoded.sid) {
    return { valid: false, code: 'SESSION_REPLACED', error: '账号已在其他设备登录' };
  }

  return { valid: true };
};

const authenticateToken = (req, res, next) => {
  // 从请求头获取token
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: '未授权，请先登录', code: 'UNAUTHORIZED' });
  }

  jwt.verify(token, process.env.JWT_SECRET, async (err, user) => {
    if (err) {
      return res.status(401).json({ error: 'token无效', code: 'TOKEN_INVALID' });
    }

    try {
      const session = await validateSession(user);
      if (!session.valid) {
        return res.status(401).json({ error: session.error, code: session.code });
      }

      req.user = user;
      next();
    } catch (error) {
      console.error('会话校验失败:', error.message);
      res.status(500).json({ error: '服务器错误' });
    }
  });
};

module.exports = {
  authenticateToken,
  validateSession
};

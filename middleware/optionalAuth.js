const jwt = require('jsonwebtoken');
const { validateSession } = require('./auth');
require('dotenv').config();

const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return next();
  }

  jwt.verify(token, process.env.JWT_SECRET, async (err, user) => {
    if (err) {
      return next();
    }

    try {
      // 已被顶号或失效的会话不再视为有效用户
      const session = await validateSession(user);
      if (session.valid) {
        req.user = user;
      }
    } catch (error) {
      console.error('可选会话校验失败:', error.message);
    }

    next();
  });
};

module.exports = {
  optionalAuth
};

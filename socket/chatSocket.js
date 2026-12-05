const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const { db } = require('../config/db');
const { recordUserActivity } = require('../config/redis');
require('dotenv').config();

let io = null;

// userId -> Set<socket>
const userSockets = new Map();

const get = (sql, params = []) => {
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

const query = (sql, params = []) => {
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

const getFriendIds = async (userId) => {
  const rows = await query('SELECT friend_id FROM friendships WHERE user_id = ?', [userId]);
  return rows.map(row => row.friend_id);
};

const emitPresence = async (userId, online) => {
  if (!io) return;
  try {
    const friendIds = await getFriendIds(userId);
    friendIds.forEach((friendId) => {
      io.to(`user:${friendId}`).emit('presence', { userId, online });
    });
  } catch (error) {
    console.error('广播在线状态失败:', error.message);
  }
};

const initChatSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: true,
      credentials: true,
    },
  });

  // 握手鉴权：校验 JWT 和当前会话 sid，顶号后的旧连接不允许建立
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (!token) {
        return next(new Error('UNAUTHORIZED'));
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch (error) {
        const code = error.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
        return next(new Error(code));
      }

      const user = await get(
        'SELECT id, username, status, deleted_at, active_session_id FROM users WHERE id = ?',
        [decoded.id]
      );

      if (!user || user.deleted_at) {
        return next(new Error('ACCOUNT_INVALID'));
      }

      if (user.status === 'disabled') {
        return next(new Error('ACCOUNT_DISABLED'));
      }

      if (!decoded.sid) {
        return next(new Error('SESSION_EXPIRED'));
      }

      if (decoded.sid !== user.active_session_id) {
        return next(new Error('SESSION_REPLACED'));
      }

      socket.data.userId = user.id;
      socket.data.sid = decoded.sid;
      socket.data.username = user.username;
      next();
    } catch (error) {
      console.error('Socket 鉴权失败:', error.message);
      next(new Error('AUTH_FAILED'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.data.userId;
    const wasOffline = !userSockets.has(userId) || userSockets.get(userId).size === 0;

    socket.join(`user:${userId}`);

    if (!userSockets.has(userId)) {
      userSockets.set(userId, new Set());
    }
    userSockets.get(userId).add(socket);

    recordUserActivity(userId).catch(() => {});

    if (wasOffline) {
      await emitPresence(userId, true);
    }

    socket.emit('connected', { userId });

    const broadcastTyping = async (conversationId, typing) => {
      const id = Number(conversationId);
      if (!Number.isInteger(id) || id <= 0) return;

      try {
        const member = await get(
          'SELECT id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
          [id, userId]
        );

        if (!member) return;

        const members = await query(
          'SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?',
          [id, userId]
        );

        const payload = {
          conversationId: id,
          userId,
          username: socket.data.username,
          typing,
        };

        members.forEach((row) => {
          io.to(`user:${row.user_id}`).emit('typing', payload);
        });
      } catch (error) {
        console.error('广播输入状态失败:', error.message);
      }
    };

    socket.on('typing:start', (data) => broadcastTyping(data && data.conversationId, true));
    socket.on('typing:stop', (data) => broadcastTyping(data && data.conversationId, false));

    socket.on('disconnect', async () => {
      const sockets = userSockets.get(userId);
      if (!sockets) return;

      sockets.delete(socket);
      if (sockets.size === 0) {
        userSockets.delete(userId);
        await emitPresence(userId, false);
      }
    });
  });

  return io;
};

// 顶号：断开该用户所有 sid 不匹配的旧连接
const disconnectStaleSockets = (userId, activeSid) => {
  const sockets = userSockets.get(Number(userId));
  if (!sockets) return;

  for (const socket of [...sockets]) {
    if (!activeSid || socket.data.sid !== activeSid) {
      socket.emit('session:replaced');
      socket.disconnect(true);
    }
  }
};

// 退出登录：断开该用户全部连接（不提示被顶号）
const disconnectUserSockets = (userId) => {
  const sockets = userSockets.get(Number(userId));
  if (!sockets) return;

  for (const socket of [...sockets]) {
    socket.disconnect(true);
  }
};

const emitToUser = (userId, event, payload) => {
  if (!io) return;
  io.to(`user:${Number(userId)}`).emit(event, payload);
};

const emitNewMessage = (memberIds, payload) => {
  if (!io) return;
  memberIds.forEach((memberId) => {
    io.to(`user:${Number(memberId)}`).emit('message:new', payload);
  });
};

const emitMessageRecalled = (memberIds, payload) => {
  if (!io) return;
  memberIds.forEach((memberId) => {
    io.to(`user:${Number(memberId)}`).emit('message:recalled', payload);
  });
};

const emitMessageRead = (memberIds, payload) => {
  if (!io) return;
  memberIds.forEach((memberId) => {
    io.to(`user:${Number(memberId)}`).emit('message:read', payload);
  });
};

const emitConversationUpdate = (memberIds) => {
  if (!io) return;
  memberIds.forEach((memberId) => {
    io.to(`user:${Number(memberId)}`).emit('conversation:update', {});
  });
};

const emitFriendRequest = (receiverId) => {
  emitToUser(receiverId, 'friend:request', {});
};

const emitFriendAccepted = (userId, friendId) => {
  emitToUser(userId, 'friend:accepted', { friendId });
  emitToUser(friendId, 'friend:accepted', { friendId: userId });
};

const emitFriendRemoved = (userId, friendId) => {
  emitToUser(userId, 'friend:removed', { friendId });
  emitToUser(friendId, 'friend:removed', { friendId: userId });
};

module.exports = {
  initChatSocket,
  disconnectStaleSockets,
  disconnectUserSockets,
  emitToUser,
  emitNewMessage,
  emitMessageRecalled,
  emitMessageRead,
  emitConversationUpdate,
  emitFriendRequest,
  emitFriendAccepted,
  emitFriendRemoved,
};

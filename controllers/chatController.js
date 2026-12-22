const { db } = require('../config/db');
const fs = require('fs');
const path = require('path');
const { getOnlineUserIds } = require('../config/redis');
const {
  emitNewMessage,
  emitMessageRecalled,
  emitMessageRead,
  emitConversationUpdate,
  emitFriendRequest,
  emitFriendAccepted,
  emitFriendRemoved,
} = require('../socket/chatSocket');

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

const run = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) {
        reject(err);
      } else {
        resolve({ insertId: this.lastID, changes: this.changes });
      }
    });
  });
};

const toPublicUser = (row, onlineIds) => ({
  id: row.id,
  username: row.username,
  account: row.account || '',
  avatar_url: row.avatar_url || '',
  bio: row.bio || '',
  role: row.role,
  online: onlineIds.has(row.id),
});

// 获取好友列表
const getFriends = async (req, res) => {
  try {
    const userId = req.user.id;
    const keyword = (req.query.keyword || '').trim();
    const params = [userId];

    let sql = `
      SELECT u.id, u.username, u.account, u.avatar_url, u.bio, u.role,
        f.remark, f.created_at AS friend_since
      FROM friendships f
      JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ?
        AND u.deleted_at IS NULL
        AND u.status = 'enabled'
    `;

    if (keyword) {
      sql += ' AND (u.account LIKE ? OR u.username LIKE ?)';
      params.push(`%${keyword}%`, `%${keyword}%`);
    }

    sql += ' ORDER BY u.username COLLATE NOCASE ASC';

    const rows = await query(sql, params);
    const onlineIds = await getOnlineUserIds();

    res.status(200).json({
      friends: rows.map(row => ({
        ...toPublicUser(row, onlineIds),
        remark: row.remark || '',
        friend_since: row.friend_since || '',
      })),
    });
  } catch (error) {
    console.error('获取好友列表失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 设置好友备注
const updateFriendRemark = async (req, res) => {
  try {
    const userId = req.user.id;
    const friendId = Number(req.params.friendId);
    const remark = typeof req.body.remark === 'string' ? req.body.remark.trim().slice(0, 20) : '';

    if (!Number.isInteger(friendId) || friendId <= 0) {
      return res.status(400).json({ error: '无效的联系人ID' });
    }

    const friendship = await get(
      'SELECT id FROM friendships WHERE user_id = ? AND friend_id = ?',
      [userId, friendId]
    );

    if (!friendship) {
      return res.status(404).json({ error: '该用户不是你的好友' });
    }

    await run(
      'UPDATE friendships SET remark = ? WHERE user_id = ? AND friend_id = ?',
      [remark || null, userId, friendId]
    );

    res.status(200).json({ message: '备注已更新', remark });
  } catch (error) {
    console.error('设置好友备注失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 获取收到和发出的好友申请
const getFriendRequests = async (req, res) => {
  try {
    const userId = req.user.id;

    const rows = await query(
      `
        SELECT fr.*,
          s.username AS sender_username,
          s.account AS sender_account,
          s.avatar_url AS sender_avatar,
          r.username AS receiver_username,
          r.account AS receiver_account,
          r.avatar_url AS receiver_avatar
        FROM friend_requests fr
        JOIN users s ON s.id = fr.sender_id
        JOIN users r ON r.id = fr.receiver_id
        WHERE fr.sender_id = ? OR fr.receiver_id = ?
        ORDER BY fr.created_at DESC, fr.id DESC
        LIMIT 50
      `,
      [userId, userId]
    );

    const onlineIds = await getOnlineUserIds();

    const requests = rows.map((row) => {
      const incoming = row.receiver_id === userId;
      const user = incoming
        ? {
            id: row.sender_id,
            username: row.sender_username,
            account: row.sender_account,
            avatar_url: row.sender_avatar,
          }
        : {
            id: row.receiver_id,
            username: row.receiver_username,
            account: row.receiver_account,
            avatar_url: row.receiver_avatar,
          };

      return {
        id: row.id,
        message: row.message || '',
        status: row.status,
        direction: incoming ? 'incoming' : 'outgoing',
        created_at: row.created_at,
        user: toPublicUser({ ...user, bio: '', role: '' }, onlineIds),
      };
    });

    res.status(200).json({ requests });
  } catch (error) {
    console.error('获取好友申请失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 发送好友申请
const sendFriendRequest = async (req, res) => {
  try {
    const userId = req.user.id;
    const receiverId = Number(req.body.receiverId);
    const message = typeof req.body.message === 'string'
      ? req.body.message.trim().slice(0, 100)
      : '';

    if (!Number.isInteger(receiverId) || receiverId <= 0) {
      return res.status(400).json({ error: '请提供有效的用户ID' });
    }

    if (receiverId === userId) {
      return res.status(400).json({ error: '不能添加自己为好友' });
    }

    const receiver = await get(
      'SELECT id, status, deleted_at FROM users WHERE id = ?',
      [receiverId]
    );

    if (!receiver || receiver.deleted_at) {
      return res.status(404).json({ error: '用户不存在' });
    }

    if (receiver.status === 'disabled') {
      return res.status(400).json({ error: '该用户当前不可添加' });
    }

    const existingFriendship = await get(
      'SELECT id FROM friendships WHERE user_id = ? AND friend_id = ?',
      [userId, receiverId]
    );

    if (existingFriendship) {
      return res.status(400).json({ error: '你们已经是好友' });
    }

    const outgoing = await get(
      "SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'",
      [userId, receiverId]
    );

    if (outgoing) {
      return res.status(400).json({ error: '已发送过好友申请，请等待对方处理' });
    }

    const incoming = await get(
      "SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'",
      [receiverId, userId]
    );

    if (incoming) {
      return res.status(400).json({ error: '对方已向你发送好友申请，请前往新的朋友处理' });
    }

    await run(
      'INSERT INTO friend_requests (sender_id, receiver_id, message) VALUES (?, ?, ?)',
      [userId, receiverId, message]
    );

    emitFriendRequest(receiverId);

    res.status(201).json({ message: '好友申请已发送' });
  } catch (error) {
    console.error('发送好友申请失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 同意好友申请
const acceptFriendRequest = async (req, res) => {
  try {
    const userId = req.user.id;
    const requestId = Number(req.params.id);

    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ error: '无效的申请ID' });
    }

    const request = await get('SELECT * FROM friend_requests WHERE id = ?', [requestId]);

    if (!request) {
      return res.status(404).json({ error: '好友申请不存在' });
    }

    if (request.receiver_id !== userId) {
      return res.status(403).json({ error: '无权处理该申请' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ error: '该申请已处理' });
    }

    await run('BEGIN IMMEDIATE TRANSACTION');
    try {
      await run(
        "UPDATE friend_requests SET status = 'accepted', updated_at = datetime('now', 'localtime') WHERE id = ?",
        [requestId]
      );

      await run(
        'INSERT OR IGNORE INTO friendships (user_id, friend_id) VALUES (?, ?)',
        [request.sender_id, request.receiver_id]
      );

      await run(
        'INSERT OR IGNORE INTO friendships (user_id, friend_id) VALUES (?, ?)',
        [request.receiver_id, request.sender_id]
      );

      await run('COMMIT');
    } catch (transactionError) {
      await run('ROLLBACK');
      throw transactionError;
    }

    emitFriendAccepted(userId, request.sender_id);

    res.status(200).json({ message: '已添加为好友' });
  } catch (error) {
    console.error('同意好友申请失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 拒绝好友申请
const rejectFriendRequest = async (req, res) => {
  try {
    const userId = req.user.id;
    const requestId = Number(req.params.id);

    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ error: '无效的申请ID' });
    }

    const request = await get('SELECT * FROM friend_requests WHERE id = ?', [requestId]);

    if (!request) {
      return res.status(404).json({ error: '好友申请不存在' });
    }

    if (request.receiver_id !== userId) {
      return res.status(403).json({ error: '无权处理该申请' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ error: '该申请已处理' });
    }

    await run(
      "UPDATE friend_requests SET status = 'rejected', updated_at = datetime('now', 'localtime') WHERE id = ?",
      [requestId]
    );

    res.status(200).json({ message: '已拒绝好友申请' });
  } catch (error) {
    console.error('拒绝好友申请失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 删除好友
const removeFriend = async (req, res) => {
  try {
    const userId = req.user.id;
    const friendId = Number(req.params.friendId);

    if (!Number.isInteger(friendId) || friendId <= 0) {
      return res.status(400).json({ error: '无效的用户ID' });
    }

    const result = await run(
      `DELETE FROM friendships
       WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`,
      [userId, friendId, friendId, userId]
    );

    if (result.changes === 0) {
      return res.status(404).json({ error: '好友关系不存在' });
    }

    await run(
      `UPDATE friend_requests
       SET status = 'cancelled', updated_at = datetime('now', 'localtime')
       WHERE status = 'pending'
         AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))`,
      [userId, friendId, friendId, userId]
    );

    emitFriendRemoved(userId, friendId);

    res.status(200).json({ message: '已删除好友' });
  } catch (error) {
    console.error('删除好友失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 搜索可添加的用户（排除自己、好友和已有待处理申请的用户）
const searchUsers = async (req, res) => {
  try {
    const userId = req.user.id;
    const keyword = (req.query.keyword || '').trim();

    if (!keyword) {
      return res.status(200).json({ users: [] });
    }

    const rows = await query(
      `
        SELECT u.id, u.username, u.account, u.avatar_url, u.bio, u.role
        FROM users u
        WHERE u.id <> ?
          AND u.deleted_at IS NULL
          AND u.status = 'enabled'
          AND (u.account = ? COLLATE NOCASE OR u.username = ? COLLATE NOCASE)
        ORDER BY u.username COLLATE NOCASE ASC
        LIMIT 1
      `,
      [userId, keyword, keyword]
    );

    const onlineIds = await getOnlineUserIds();

    res.status(200).json({ users: rows.map(row => toPublicUser(row, onlineIds)) });
  } catch (error) {
    console.error('搜索用户失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 获取会话列表
const getConversations = async (req, res) => {
  try {
    const userId = req.user.id;

    const rows = await query(
      `
        SELECT c.id, c.type, c.name, c.owner_id, c.avatar_url, c.announcement, c.updated_at,
          cm.last_read_message_id, cm.hidden, cm.joined_at,
          (SELECT COUNT(*) FROM conversation_members x WHERE x.conversation_id = c.id) AS member_count
        FROM conversation_members cm
        JOIN conversations c ON c.id = cm.conversation_id
        WHERE cm.user_id = ?
        ORDER BY c.updated_at DESC
      `,
      [userId]
    );

    const onlineIds = await getOnlineUserIds();
    const conversations = [];

    const clearRows = await query(
      'SELECT conversation_id, cleared_message_id FROM conversation_clears WHERE user_id = ?',
      [userId]
    );
    const clearMap = new Map(clearRows.map(item => [item.conversation_id, item.cleared_message_id || 0]));

    for (const row of rows) {
      const clearedId = clearMap.get(row.id) || 0;
      // 群聊成员只能看到本次入群之后的记录，列表预览与未读数同步过滤
      const joinedAt = row.type === 'group' ? row.joined_at : null;

      const lastMessageSql = `
          SELECT m.content, m.type, m.created_at,
            CASE WHEN m.type = 'system' THEN '' ELSE u.username END AS sender_username
          FROM messages m
          LEFT JOIN users u ON u.id = m.sender_id
          WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND m.id > ?
          ${joinedAt ? 'AND m.created_at >= ?' : ''}
          ORDER BY m.id DESC LIMIT 1
        `;
      const lastMessageParams = joinedAt ? [row.id, clearedId, joinedAt] : [row.id, clearedId];
      const lastMessage = await get(lastMessageSql, lastMessageParams);

      const unreadSql = `SELECT COUNT(*) AS unread FROM messages
         WHERE conversation_id = ? AND sender_id <> ? AND id > ?
           AND type <> 'system' AND deleted_at IS NULL
           ${joinedAt ? 'AND created_at >= ?' : ''}`;
      const unreadParams = joinedAt
        ? [row.id, userId, Math.max(row.last_read_message_id || 0, clearedId), joinedAt]
        : [row.id, userId, Math.max(row.last_read_message_id || 0, clearedId)];
      const unreadRow = await get(unreadSql, unreadParams);

      const conversation = {
        id: row.id,
        type: row.type === 'group' ? 'group' : 'private',
        title: '',
        peer: null,
        avatarUrl: row.avatar_url || '',
        announcement: row.announcement || '',
        memberCount: row.member_count || 0,
        ownerId: row.owner_id || null,
        lastMessage: lastMessage
          ? (lastMessage.type === 'image' ? '[图片]' : lastMessage.content)
          : '',
        lastMessageSenderName: lastMessage ? lastMessage.sender_username : '',
        lastMessageAt: lastMessage ? lastMessage.created_at : row.updated_at,
        unread: unreadRow ? unreadRow.unread : 0,
        peerLastReadMessageId: 0,
        hidden: !!row.hidden,
      };

      if (conversation.type === 'private') {
        const peer = await get(
          `
            SELECT u.id, u.username, u.account, u.avatar_url, u.bio,
              (SELECT f.remark FROM friendships f WHERE f.user_id = ? AND f.friend_id = u.id) AS remark
            FROM conversation_members pcm
            JOIN users u ON u.id = pcm.user_id
            WHERE pcm.conversation_id = ? AND pcm.user_id <> ?
            LIMIT 1
          `,
          [userId, row.id, userId]
        );

        if (peer) {
          conversation.title = peer.remark || peer.username;
          conversation.peer = {
            id: peer.id,
            username: peer.username,
            account: peer.account || '',
            avatar_url: peer.avatar_url || '',
            online: onlineIds.has(peer.id),
            bio: peer.bio || '',
          };

          const peerMember = await get(
            'SELECT last_read_message_id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
            [row.id, peer.id]
          );
          conversation.peerLastReadMessageId = peerMember ? peerMember.last_read_message_id || 0 : 0;
        }
      } else {
        conversation.title = row.name || '群聊';
      }

      conversations.push(conversation);
    }

    res.status(200).json({ conversations });
  } catch (error) {
    console.error('获取会话列表失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 创建或复用私聊会话
const createConversation = async (req, res) => {
  try {
    const userId = req.user.id;
    const peerId = Number(req.body.userId);

    if (!Number.isInteger(peerId) || peerId <= 0) {
      return res.status(400).json({ error: '请提供有效的用户ID' });
    }

    if (peerId === userId) {
      return res.status(400).json({ error: '不能和自己创建会话' });
    }

    const peer = await get(
      'SELECT id, username, account, avatar_url, bio, status, deleted_at FROM users WHERE id = ?',
      [peerId]
    );

    if (!peer || peer.deleted_at) {
      return res.status(404).json({ error: '用户不存在' });
    }

    if (peer.status === 'disabled') {
      return res.status(400).json({ error: '该用户当前不可聊天' });
    }

    // 企业内免好友即可发起私聊：好友关系只用于通讯录分组，不作为聊天前置条件
    const minId = Math.min(userId, peerId);
    const maxId = Math.max(userId, peerId);
    const conversationKey = `private:${minId}:${maxId}`;

    let conversation = await get(
      'SELECT * FROM conversations WHERE conversation_key = ?',
      [conversationKey]
    );

    if (!conversation) {
      await run('BEGIN IMMEDIATE TRANSACTION');
      try {
        const inserted = await run(
          "INSERT INTO conversations (type, conversation_key) VALUES ('private', ?)",
          [conversationKey]
        );
        const conversationId = inserted.insertId;

        await run(
          'INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)',
          [conversationId, userId]
        );
        await run(
          'INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)',
          [conversationId, peerId]
        );
        await run('COMMIT');

        conversation = await get('SELECT * FROM conversations WHERE id = ?', [conversationId]);
      } catch (transactionError) {
        await run('ROLLBACK');
        conversation = await get(
          'SELECT * FROM conversations WHERE conversation_key = ?',
          [conversationKey]
        );
        if (!conversation) throw transactionError;
      }
    }

    await run(
      'UPDATE conversation_members SET hidden = 0 WHERE conversation_id = ?',
      [conversation.id]
    );

    const lastMessage = await get(
      `SELECT id, content, type, created_at FROM messages
       WHERE conversation_id = ? AND deleted_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [conversation.id]
    );

    const onlineIds = await getOnlineUserIds();
    const peerMember = await get(
      'SELECT last_read_message_id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversation.id, peerId]
    );

    res.status(200).json({
      conversation: {
        id: conversation.id,
        type: 'private',
        title: peer.username,
        peer: {
          id: peer.id,
          username: peer.username,
          account: peer.account || '',
          avatar_url: peer.avatar_url || '',
          online: onlineIds.has(peer.id),
          bio: peer.bio || '',
        },
        memberCount: 2,
        ownerId: null,
        lastMessage: lastMessage
          ? (lastMessage.type === 'image' ? '[图片]' : lastMessage.content)
          : '',
        lastMessageSenderName: '',
        lastMessageAt: lastMessage ? lastMessage.created_at : conversation.updated_at,
        unread: 0,
        peerLastReadMessageId: peerMember ? peerMember.last_read_message_id || 0 : 0,
      },
    });
  } catch (error) {
    console.error('创建会话失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 删除会话（仅从当前用户的列表隐藏）
const deleteConversation = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const member = await get(
      'SELECT id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, userId]
    );

    if (!member) {
      return res.status(403).json({ error: '无权访问该会话' });
    }

    await run(
      'UPDATE conversation_members SET hidden = 1 WHERE conversation_id = ? AND user_id = ?',
      [conversationId, userId]
    );

    res.status(200).json({ message: '已删除会话' });
  } catch (error) {
    console.error('删除会话失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 获取会话消息（向上分页）
const getMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const member = await get(
      `SELECT cm.id, cm.joined_at, c.type AS conversation_type
       FROM conversation_members cm
       JOIN conversations c ON c.id = cm.conversation_id
       WHERE cm.conversation_id = ? AND cm.user_id = ?`,
      [conversationId, userId]
    );

    if (!member) {
      return res.status(403).json({ error: '无权访问该会话' });
    }

    // 群聊成员仅可查看本次入群之后的记录（重新入群视为新的入群时间）
    const joinedAt = member.conversation_type === 'group' ? member.joined_at : null;

    const limitValue = Number(req.query.limit);
    const limit = Math.min(Math.max(Number.isInteger(limitValue) ? limitValue : 30, 1), 100);
    const beforeIdValue = Number(req.query.beforeId);

    const clearedRow = await get(
      'SELECT cleared_message_id FROM conversation_clears WHERE user_id = ? AND conversation_id = ?',
      [userId, conversationId]
    );
    const clearedId = clearedRow ? (clearedRow.cleared_message_id || 0) : 0;

    let sql = `
      SELECT m.id, m.conversation_id, m.sender_id, m.type, m.content,
        m.quote_message_id, m.recalled_at, m.created_at,
        u.username AS sender_username, u.avatar_url AS sender_avatar
      FROM messages m
      LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND m.id > ?
    `;
    const params = [conversationId, clearedId];

    if (Number.isInteger(beforeIdValue) && beforeIdValue > 0) {
      sql += ' AND m.id < ?';
      params.push(beforeIdValue);
    }

    if (joinedAt) {
      sql += ' AND m.created_at >= ?';
      params.push(joinedAt);
    }

    sql += ' ORDER BY m.id DESC LIMIT ?';
    params.push(limit + 1);

    let rows = await query(sql, params);
    const hasMore = rows.length > limit;
    if (hasMore) {
      rows = rows.slice(0, limit);
    }
    rows.reverse();

    res.status(200).json({ messages: rows, hasMore });
  } catch (error) {
    console.error('获取消息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 清空会话消息（仅对当前用户生效）
const clearConversationMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const member = await get(
      'SELECT id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, userId]
    );

    if (!member) {
      return res.status(403).json({ error: '无权访问该会话' });
    }

    const maxRow = await get(
      'SELECT MAX(id) AS maxId FROM messages WHERE conversation_id = ?',
      [conversationId]
    );
    const clearedMessageId = maxRow && maxRow.maxId ? maxRow.maxId : 0;

    await run(
      `INSERT INTO conversation_clears (user_id, conversation_id, cleared_message_id)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, conversation_id)
       DO UPDATE SET cleared_message_id = excluded.cleared_message_id`,
      [userId, conversationId, clearedMessageId]
    );

    await run(
      'UPDATE conversation_members SET last_read_message_id = ? WHERE conversation_id = ? AND user_id = ?',
      [clearedMessageId, conversationId, userId]
    );

    res.status(200).json({ message: '已清空聊天记录' });
  } catch (error) {
    console.error('清空聊天记录失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 发送消息
// 上传聊天图片
const uploadChatImage = async (req, res) => {
  try {
    const userId = req.user.id;
    const imageBase64 = typeof req.body.imageBase64 === 'string' ? req.body.imageBase64 : '';

    if (!imageBase64) {
      return res.status(400).json({ error: '请选择图片' });
    }

    const match = imageBase64.match(/^data:image\/(\w+);base64,(.+)$/s);
    if (!match) {
      return res.status(400).json({ error: '图片格式无效' });
    }

    const extMap = { jpeg: 'jpg', jpg: 'jpg', png: 'png', gif: 'gif', webp: 'webp' };
    const ext = extMap[match[1].toLowerCase()] || 'png';
    const buffer = Buffer.from(match[2], 'base64');

    if (buffer.length === 0) {
      return res.status(400).json({ error: '图片内容无效' });
    }

    if (buffer.length > 8 * 1024 * 1024) {
      return res.status(400).json({ error: '图片大小不能超过 8MB' });
    }

    const uploadDir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    const filename = `chat_${userId}_${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(uploadDir, filename), buffer);

    res.status(201).json({ url: `/uploads/${filename}` });
  } catch (error) {
    console.error('上传聊天图片失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const sendMessage = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const member = await get(
      'SELECT id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, userId]
    );

    if (!member) {
      return res.status(403).json({ error: '无权访问该会话' });
    }

    const type = req.body.type === 'image' ? 'image' : 'text';
    const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';

    if (!content) {
      return res.status(400).json({ error: '消息内容不能为空' });
    }

    if (type === 'text' && content.length > 2000) {
      return res.status(400).json({ error: '消息内容过长' });
    }

    if (type === 'image' && content.length > 500) {
      return res.status(400).json({ error: '图片地址无效' });
    }

    const rawQuoteId = Number(req.body.quoteMessageId);
    let quoteMessageId = null;
    if (Number.isInteger(rawQuoteId) && rawQuoteId > 0) {
      const quoted = await get(
        'SELECT id FROM messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL',
        [rawQuoteId, conversationId]
      );
      if (!quoted) {
        return res.status(400).json({ error: '引用的消息不存在' });
      }
      quoteMessageId = rawQuoteId;
    }

    const inserted = await run(
      'INSERT INTO messages (conversation_id, sender_id, type, content, quote_message_id) VALUES (?, ?, ?, ?, ?)',
      [conversationId, userId, type, content, quoteMessageId]
    );

    await run(
      "UPDATE conversations SET updated_at = datetime('now', 'localtime') WHERE id = ?",
      [conversationId]
    );

    // 新消息到达时让已删除的会话重新出现在成员列表中
    await run(
      'UPDATE conversation_members SET hidden = 0 WHERE conversation_id = ?',
      [conversationId]
    );

    const message = await get(
      'SELECT id, conversation_id, sender_id, type, content, quote_message_id, recalled_at, created_at FROM messages WHERE id = ?',
      [inserted.insertId]
    );

    const sender = await get(
      'SELECT username, avatar_url FROM users WHERE id = ?',
      [userId]
    );

    message.sender_username = sender ? sender.username : '';
    message.sender_avatar = sender ? sender.avatar_url || '' : '';

    const members = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );

    emitNewMessage(members.map(member => member.user_id), {
      conversationId,
      message: {
        id: message.id,
        conversationId,
        senderId: userId,
        senderName: message.sender_username,
        senderAvatar: message.sender_avatar,
        type,
        content: message.content,
        quoteMessageId: message.quote_message_id || null,
        recalledAt: message.recalled_at || null,
        createdAt: message.created_at.replace(' ', 'T'),
      },
    });

    res.status(201).json({ message });
  } catch (error) {
    console.error('发送消息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 撤回消息（仅自己发送的 2 分钟内消息）
const recallMessage = async (req, res) => {
  try {
    const userId = req.user.id;
    const messageId = Number(req.params.id);

    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ error: '无效的消息ID' });
    }

    const message = await get(
      `SELECT id, conversation_id, sender_id, created_at, recalled_at, deleted_at
       FROM messages WHERE id = ?`,
      [messageId]
    );

    if (!message || message.deleted_at) {
      return res.status(404).json({ error: '消息不存在' });
    }

    if (message.sender_id !== userId) {
      return res.status(403).json({ error: '只能撤回自己发送的消息' });
    }

    if (message.recalled_at) {
      return res.status(400).json({ error: '该消息已撤回' });
    }

    const createdAt = new Date(String(message.created_at).replace(' ', 'T'));
    if (Number.isNaN(createdAt.getTime()) || Date.now() - createdAt.getTime() > 2 * 60 * 1000) {
      return res.status(400).json({ error: '超过 2 分钟的消息无法撤回' });
    }

    await run(
      "UPDATE messages SET recalled_at = datetime('now', 'localtime'), content = '' WHERE id = ?",
      [messageId]
    );

    const members = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [message.conversation_id]
    );

    emitMessageRecalled(members.map(member => member.user_id), {
      conversationId: message.conversation_id,
      messageId,
    });

    res.status(200).json({ success: true });
  } catch (error) {
    console.error('撤回消息失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 标记会话已读
const markConversationRead = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const member = await get(
      'SELECT id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, userId]
    );

    if (!member) {
      return res.status(403).json({ error: '无权访问该会话' });
    }

    let messageId = 0;
    const requestMessageId = Number(req.body.messageId);

    if (Number.isInteger(requestMessageId) && requestMessageId > 0) {
      const message = await get(
        'SELECT id FROM messages WHERE id = ? AND conversation_id = ?',
        [requestMessageId, conversationId]
      );

      if (!message) {
        return res.status(400).json({ error: '消息不存在' });
      }

      messageId = requestMessageId;
    } else {
      const maxRow = await get(
        'SELECT MAX(id) AS maxId FROM messages WHERE conversation_id = ?',
        [conversationId]
      );
      messageId = maxRow && maxRow.maxId ? maxRow.maxId : 0;
    }

    await run(
      `UPDATE conversation_members
       SET last_read_message_id = CASE
         WHEN last_read_message_id < ? THEN ?
         ELSE last_read_message_id
       END
       WHERE conversation_id = ? AND user_id = ?`,
      [messageId, messageId, conversationId, userId]
    );

    const updatedMember = await get(
      'SELECT last_read_message_id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, userId]
    );

    const lastReadMessageId = updatedMember
      ? updatedMember.last_read_message_id || 0
      : messageId;

    const otherMembers = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?',
      [conversationId, userId]
    );

    emitMessageRead(otherMembers.map(member => member.user_id), {
      conversationId,
      userId,
      lastReadMessageId,
    });

    res.status(200).json({ last_read_message_id: lastReadMessageId });
  } catch (error) {
    console.error('标记已读失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

const getUserName = async (userId) => {
  const user = await get('SELECT username FROM users WHERE id = ?', [userId]);
  return user ? user.username : '成员';
};

// 插入系统消息并实时广播
const insertSystemMessage = async (conversationId, actorId, content) => {
  const inserted = await run(
    "INSERT INTO messages (conversation_id, sender_id, type, content) VALUES (?, ?, 'system', ?)",
    [conversationId, actorId, content]
  );

  await run(
    "UPDATE conversations SET updated_at = datetime('now', 'localtime') WHERE id = ?",
    [conversationId]
  );

  const message = await get(
    'SELECT id, conversation_id, sender_id, type, content, created_at FROM messages WHERE id = ?',
    [inserted.insertId]
  );

  const members = await query(
    'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
    [conversationId]
  );

  emitNewMessage(members.map(member => member.user_id), {
    conversationId,
    message: {
      id: message.id,
      conversationId,
      senderId: actorId,
      senderName: '',
      senderAvatar: '',
      type: 'system',
      content: message.content,
      createdAt: message.created_at.replace(' ', 'T'),
    },
  });

  return message;
};

// 创建群聊
const createGroup = async (req, res) => {
  try {
    const userId = req.user.id;
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 30) : '';
    const rawIds = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];

    if (!name) {
      return res.status(400).json({ error: '请输入群名称' });
    }

    const memberIds = [...new Set(
      rawIds
        .map(Number)
        .filter(id => Number.isInteger(id) && id > 0 && id !== userId)
    )];

    if (memberIds.length === 0) {
      return res.status(400).json({ error: '请选择至少一位群成员' });
    }

    if (memberIds.length > 99) {
      return res.status(400).json({ error: '群成员数量超出限制' });
    }

    const placeholders = memberIds.map(() => '?').join(',');
    // 企业内免好友即可拉群：只校验成员账号是否存在且可用
    const validRows = await query(
      `SELECT id FROM users WHERE id IN (${placeholders}) AND deleted_at IS NULL AND status <> 'disabled'`,
      memberIds
    );

    if (validRows.length !== memberIds.length) {
      return res.status(400).json({ error: '部分成员不存在或已停用' });
    }

    await run('BEGIN IMMEDIATE TRANSACTION');
    let conversationId = 0;
    try {
      const inserted = await run(
        "INSERT INTO conversations (type, name, owner_id) VALUES ('group', ?, ?)",
        [name, userId]
      );
      conversationId = inserted.insertId;

      await run(
        'INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)',
        [conversationId, userId]
      );

      for (const memberId of memberIds) {
        await run(
          'INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)',
          [conversationId, memberId]
        );
      }

      await run('COMMIT');
    } catch (transactionError) {
      await run('ROLLBACK');
      throw transactionError;
    }

    const conversation = await get('SELECT * FROM conversations WHERE id = ?', [conversationId]);
    const creatorName = await getUserName(userId);

    await insertSystemMessage(conversationId, userId, `${creatorName} 创建了群聊`);

    emitConversationUpdate([userId, ...memberIds]);

    res.status(201).json({
      conversation: {
        id: conversationId,
        type: 'group',
        title: name,
        peer: null,
        avatarUrl: '',
        announcement: '',
        memberCount: memberIds.length + 1,
        ownerId: userId,
        lastMessage: '',
        lastMessageSenderName: '',
        lastMessageAt: conversation.updated_at,
        unread: 0,
        peerLastReadMessageId: 0,
      },
    });
  } catch (error) {
    console.error('创建群聊失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 获取会话成员
const getConversationMembers = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const conversation = await get(
      `SELECT c.id, c.type, c.owner_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`,
      [userId, conversationId]
    );

    if (!conversation) {
      return res.status(403).json({ error: '无权访问该会话' });
    }

    const rows = await query(
      `SELECT u.id, u.username, u.account, u.avatar_url, u.role, u.bio
       FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ? AND u.deleted_at IS NULL
       ORDER BY cm.joined_at ASC, cm.id ASC`,
      [conversationId]
    );

    const onlineIds = await getOnlineUserIds();

    res.status(200).json({
      members: rows.map(row => ({
        id: row.id,
        username: row.username,
        account: row.account || '',
        avatar_url: row.avatar_url || '',
        bio: row.bio || '',
        role: row.role,
        online: onlineIds.has(row.id),
        isOwner: row.id === conversation.owner_id,
      })),
    });
  } catch (error) {
    console.error('获取群成员失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 邀请好友加入群聊
const inviteGroupMembers = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);
    const rawIds = Array.isArray(req.body.userIds) ? req.body.userIds : [];

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const conversation = await get(
      `SELECT c.id, c.type
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`,
      [userId, conversationId]
    );

    if (!conversation) {
      return res.status(403).json({ error: '无权访问该会话' });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({ error: '该会话不是群聊' });
    }

    const requestedIds = [...new Set(
      rawIds.map(Number).filter(id => Number.isInteger(id) && id > 0 && id !== userId)
    )];

    if (requestedIds.length === 0) {
      return res.status(400).json({ error: '请选择要邀请的成员' });
    }

    const placeholders = requestedIds.map(() => '?').join(',');
    // 企业内免好友即可邀请入群：只校验账号状态
    const validRows = await query(
      `SELECT id FROM users WHERE id IN (${placeholders}) AND deleted_at IS NULL AND status <> 'disabled'`,
      requestedIds
    );

    if (validRows.length !== requestedIds.length) {
      return res.status(400).json({ error: '部分成员不存在或已停用' });
    }

    const existingRows = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );
    const existingIds = new Set(existingRows.map(row => row.user_id));
    const newIds = requestedIds.filter(id => !existingIds.has(id));

    if (newIds.length === 0) {
      return res.status(400).json({ error: '所选用户已在群聊中' });
    }

    for (const memberId of newIds) {
      await run(
        'INSERT OR IGNORE INTO conversation_members (conversation_id, user_id) VALUES (?, ?)',
        [conversationId, memberId]
      );
    }

    const inviterName = await getUserName(userId);
    const invitedPlaceholders = newIds.map(() => '?').join(',');
    const invitedRows = await query(
      `SELECT username FROM users WHERE id IN (${invitedPlaceholders})`,
      newIds
    );
    const invitedNames = invitedRows.map(row => row.username).join('、');

    await insertSystemMessage(
      conversationId,
      userId,
      `${inviterName} 邀请 ${invitedNames} 加入群聊`
    );

    const memberRows = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );

    emitConversationUpdate(memberRows.map(row => row.user_id));

    res.status(200).json({
      message: '邀请成功',
      memberCount: memberRows.length,
    });
  } catch (error) {
    console.error('邀请群成员失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 退出群聊
const leaveGroup = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    const conversation = await get(
      `SELECT c.id, c.type, c.owner_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`,
      [userId, conversationId]
    );

    if (!conversation) {
      return res.status(403).json({ error: '你不在该群聊中' });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({ error: '该会话不是群聊' });
    }

    if (conversation.owner_id === userId) {
      const nextOwner = await get(
        `SELECT user_id FROM conversation_members
         WHERE conversation_id = ? AND user_id <> ?
         ORDER BY joined_at ASC, id ASC LIMIT 1`,
        [conversationId, userId]
      );

      if (!nextOwner) {
        await run('DELETE FROM conversations WHERE id = ?', [conversationId]);
        return res.status(200).json({ message: '已退出群聊', deleted: true });
      }

      await run('UPDATE conversations SET owner_id = ? WHERE id = ?', [nextOwner.user_id, conversationId]);
    }

    const leaverName = await getUserName(userId);
    await insertSystemMessage(conversationId, userId, `${leaverName} 退出了群聊`);

    await run(
      'DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, userId]
    );

    const memberRows = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );

    emitConversationUpdate(memberRows.map(row => row.user_id));

    res.status(200).json({ message: '已退出群聊', deleted: false });
  } catch (error) {
    console.error('退出群聊失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 修改群名称
const renameGroup = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 30) : '';

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    if (!name) {
      return res.status(400).json({ error: '请输入群名称' });
    }

    const conversation = await get(
      `SELECT c.id, c.type, c.owner_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`,
      [userId, conversationId]
    );

    if (!conversation) {
      return res.status(403).json({ error: '你不在该群聊中' });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({ error: '该会话不是群聊' });
    }

    if (conversation.owner_id !== userId) {
      return res.status(403).json({ error: '只有群主可以修改群名称' });
    }

    await run('UPDATE conversations SET name = ? WHERE id = ?', [name, conversationId]);

    const actorName = await getUserName(userId);
    await insertSystemMessage(
      conversationId,
      userId,
      `${actorName} 将群名称修改为「${name}」`
    );

    const memberRows = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );
    emitConversationUpdate(memberRows.map(row => row.user_id));

    res.status(200).json({ message: '群名称已修改', name });
  } catch (error) {
    console.error('修改群名称失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 上传/修改群头像（仅群主）
const updateGroupAvatar = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);
    const avatarBase64 = typeof req.body.avatarBase64 === 'string' ? req.body.avatarBase64 : '';

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    if (!avatarBase64) {
      return res.status(400).json({ error: '请选择图片' });
    }

    const conversation = await get(
      `SELECT c.id, c.type, c.owner_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`,
      [userId, conversationId]
    );

    if (!conversation) {
      return res.status(403).json({ error: '你不在该群聊中' });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({ error: '该会话不是群聊' });
    }

    if (conversation.owner_id !== userId) {
      return res.status(403).json({ error: '只有群主可以修改群头像' });
    }

    const base64Data = avatarBase64.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');

    if (buffer.length === 0) {
      return res.status(400).json({ error: '图片内容无效' });
    }

    if (buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({ error: '图片大小不能超过 5MB' });
    }

    const uploadDir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    const filename = `group_${conversationId}_${Date.now()}.png`;
    fs.writeFileSync(path.join(uploadDir, filename), buffer);
    const avatarUrl = `/uploads/${filename}`;

    await run('UPDATE conversations SET avatar_url = ? WHERE id = ?', [avatarUrl, conversationId]);

    const actorName = await getUserName(userId);
    await insertSystemMessage(conversationId, userId, `${actorName} 更新了群头像`);

    const memberRows = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );
    emitConversationUpdate(memberRows.map(row => row.user_id));

    res.status(200).json({ message: '群头像已更新', avatarUrl });
  } catch (error) {
    console.error('修改群头像失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 发布/修改群公告（仅群主）
const updateGroupAnnouncement = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);
    const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    if (content.length > 2000) {
      return res.status(400).json({ error: '群公告不能超过 2000 字' });
    }

    const conversation = await get(
      `SELECT c.id, c.type, c.owner_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`,
      [userId, conversationId]
    );

    if (!conversation) {
      return res.status(403).json({ error: '你不在该群聊中' });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({ error: '该会话不是群聊' });
    }

    if (conversation.owner_id !== userId) {
      return res.status(403).json({ error: '只有群主可以发布群公告' });
    }

    await run(
      'UPDATE conversations SET announcement = ? WHERE id = ?',
      [content || null, conversationId]
    );

    const actorName = await getUserName(userId);
    await insertSystemMessage(
      conversationId,
      userId,
      content ? `${actorName} 发布了群公告` : `${actorName} 删除了群公告`
    );

    const memberRows = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );
    emitConversationUpdate(memberRows.map(row => row.user_id));

    res.status(200).json({ message: '群公告已更新', announcement: content });
  } catch (error) {
    console.error('修改群公告失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

// 移除群成员（仅群主）
const removeGroupMember = async (req, res) => {
  try {
    const userId = req.user.id;
    const conversationId = Number(req.params.id);
    const targetId = Number(req.params.userId);

    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return res.status(400).json({ error: '无效的会话ID' });
    }

    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: '无效的成员ID' });
    }

    if (targetId === userId) {
      return res.status(400).json({ error: '不能移除自己，请使用退出群聊' });
    }

    const conversation = await get(
      `SELECT c.id, c.type, c.owner_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`,
      [userId, conversationId]
    );

    if (!conversation) {
      return res.status(403).json({ error: '你不在该群聊中' });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({ error: '该会话不是群聊' });
    }

    if (conversation.owner_id !== userId) {
      return res.status(403).json({ error: '只有群主可以移除成员' });
    }

    const targetMember = await get(
      'SELECT id FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, targetId]
    );

    if (!targetMember) {
      return res.status(404).json({ error: '该成员不在群聊中' });
    }

    await run(
      'DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
      [conversationId, targetId]
    );

    const actorName = await getUserName(userId);
    const targetName = await getUserName(targetId);
    await insertSystemMessage(
      conversationId,
      userId,
      `${actorName} 将 ${targetName} 移出了群聊`
    );

    const memberRows = await query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [conversationId]
    );
    emitConversationUpdate([...memberRows.map(row => row.user_id), targetId]);

    res.status(200).json({ message: '已移除成员' });
  } catch (error) {
    console.error('移除群成员失败:', error.message);
    res.status(500).json({ error: '服务器错误' });
  }
};

module.exports = {
  getFriends,
  getFriendRequests,
  sendFriendRequest,
  acceptFriendRequest,
  rejectFriendRequest,
  removeFriend,
  updateFriendRemark,
  searchUsers,
  getConversations,
  createConversation,
  createGroup,
  getConversationMembers,
  inviteGroupMembers,
  leaveGroup,
  renameGroup,
  updateGroupAvatar,
  updateGroupAnnouncement,
  removeGroupMember,
  deleteConversation,
  uploadChatImage,
  getMessages,
  clearConversationMessages,
  sendMessage,
  recallMessage,
  markConversationRead,
};

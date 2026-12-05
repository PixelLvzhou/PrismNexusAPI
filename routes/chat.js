const express = require('express');
const {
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
} = require('../controllers/chatController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.use(authenticateToken);

// 好友列表
router.get('/friends', getFriends);

// 删除好友
router.delete('/friends/:friendId', removeFriend);

router.patch('/friends/:friendId/remark', updateFriendRemark);

// 好友申请列表
router.get('/friend-requests', getFriendRequests);

// 发送好友申请
router.post('/friend-requests', sendFriendRequest);

// 同意好友申请
router.post('/friend-requests/:id/accept', acceptFriendRequest);

// 拒绝好友申请
router.post('/friend-requests/:id/reject', rejectFriendRequest);

// 搜索可添加的用户
router.get('/users/search', searchUsers);

// 会话列表
router.get('/conversations', getConversations);

// 创建或复用私聊会话
router.post('/conversations', createConversation);

// 创建群聊
router.post('/groups', createGroup);

// 会话成员
router.get('/conversations/:id/members', getConversationMembers);

// 邀请好友入群
router.post('/groups/:id/members', inviteGroupMembers);

// 退出群聊
router.post('/groups/:id/leave', leaveGroup);

// 修改群名称
router.patch('/groups/:id', renameGroup);

router.post('/groups/:id/avatar', updateGroupAvatar);

router.patch('/groups/:id/announcement', updateGroupAnnouncement);

// 移除群成员（仅群主）
router.delete('/groups/:id/members/:userId', removeGroupMember);

// 会话消息
router.post('/upload-image', uploadChatImage);

router.delete('/conversations/:id', deleteConversation);

router.get('/conversations/:id/messages', getMessages);

// 清空聊天记录
router.delete('/conversations/:id/messages', clearConversationMessages);

// 发送消息
router.post('/conversations/:id/messages', sendMessage);

router.post('/messages/:id/recall', recallMessage);

// 标记会话已读
router.post('/conversations/:id/read', markConversationRead);

module.exports = router;

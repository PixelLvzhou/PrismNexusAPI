const express = require('express');
const http = require('http');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');

// 加载环境变量
dotenv.config();

// 导入数据库配置
const { initDatabase, testConnection } = require('./config/db');

// 导入Redis配置
const { connectRedis } = require('./config/redis');

// 导入用户活动中间件
const { trackUserActivity } = require('./middleware/userActivity');

// 导入可选认证中间件
const { optionalAuth } = require('./middleware/optionalAuth');

// 创建 Express 应用
const app = express();

// 配置中间件
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// 静态文件服务
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// 导入路由
const authRoutes = require('./routes/auth');
const weatherRoutes = require('./routes/weather');
const navigationRoutes = require('./routes/navigation');
const permissionRoutes = require('./routes/permission');
const healthRoutes = require('./routes/health');
const activityRoutes = require('./routes/activity');
const notificationRoutes = require('./routes/notification');
const chatRoutes = require('./routes/chat');

// 导入活动记录清理函数
const { cleanupOldRecords } = require('./utils/activityLogger');

// 导入通知清理函数
const { cleanupOldNotifications } = require('./utils/notificationUtils');

// 导入上传文件维护函数
const { cleanupOrphanUploads } = require('./utils/storageMaintenance');

// 导入 Socket.IO
const { initChatSocket } = require('./socket/chatSocket');

// 使用路由
app.use('/api', authRoutes);
app.use('/api', weatherRoutes);
app.use('/api', navigationRoutes);
app.use('/api/permission', permissionRoutes);
app.use('/api/activity', activityRoutes);
app.use('/api', notificationRoutes);
app.use('/api/chat', chatRoutes);

// 可选认证和用户活动追踪中间件（先尝试认证，再记录活动）
app.use('/api', optionalAuth, trackUserActivity);

// 健康检查路由（不需要认证）
app.use('/api/health', healthRoutes);

// 简单健康检查接口（不需要认证，用于负载均衡等）
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// 404 处理
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// 错误处理中间件
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal Server Error' });
});

// 启动服务器
const startServer = async () => {
  try {
    // 初始化数据库
    await initDatabase();
    // 测试数据库连接
    await testConnection();

    // 连接Redis（不阻塞启动）
    connectRedis();

    const PORT = process.env.PORT || 3001;
    const httpServer = http.createServer(app);
    initChatSocket(httpServer);
    httpServer.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
      console.log('Socket.IO is listening on the same port');
    });

    setInterval(async () => {
      try {
        await cleanupOldRecords();
      } catch (err) {
        console.error('Activity records cleanup error:', err.message);
      }
    }, 60 * 1000);
    console.log('Activity records cleanup scheduler started (every 1 minute)');

    setInterval(async () => {
      try {
        await cleanupOldNotifications();
      } catch (err) {
        console.error('Notifications cleanup error:', err.message);
      }
    }, 60 * 60 * 1000);
    console.log('Notifications cleanup scheduler started (every 1 hour)');

    // 启动后清理一次，之后每天清理未被引用的上传文件
    const runOrphanUploadCleanup = async () => {
      try {
        const result = await cleanupOrphanUploads({ minAgeDays: 7 });
        if (result.removed > 0) {
          console.log(`Orphan uploads cleaned: ${result.removed} files`);
        }
      } catch (err) {
        console.error('Orphan upload cleanup error:', err.message);
      }
    };
    setTimeout(runOrphanUploadCleanup, 30 * 1000);
    setInterval(runOrphanUploadCleanup, 24 * 60 * 60 * 1000);
    console.log('Orphan upload cleanup scheduler started (every 24 hours)');
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
};

// 启动服务器
startServer();
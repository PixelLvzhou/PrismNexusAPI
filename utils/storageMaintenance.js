const fs = require('fs');
const path = require('path');
const { query } = require('../config/db');

const uploadDir = path.join(__dirname, '..', 'uploads');
const DEFAULT_MIN_AGE_DAYS = 7;

const extractFileName = (value) => {
  if (!value || typeof value !== 'string') return null;
  const index = value.indexOf('/uploads/');
  if (index === -1) return null;
  const name = value.slice(index + '/uploads/'.length).split('?')[0].split('#')[0];
  if (!name || name.includes('/')) return null;
  return name;
};

const collectReferencedFiles = async () => {
  const rows = await query(
    `SELECT content AS url FROM messages WHERE type = 'image' AND content LIKE '%/uploads/%'
     UNION ALL
     SELECT avatar_url AS url FROM users WHERE avatar_url LIKE '%/uploads/%'
     UNION ALL
     SELECT avatar_url AS url FROM conversations WHERE avatar_url LIKE '%/uploads/%'
     UNION ALL
     SELECT user_avatar AS url FROM activity_records WHERE user_avatar LIKE '%/uploads/%'`
  );

  const files = new Set();
  rows.forEach((row) => {
    const name = extractFileName(row.url);
    if (name) files.add(name);
  });
  return files;
};

// 清理没有被任何消息、头像或活动记录引用的上传文件
const cleanupOrphanUploads = async ({ minAgeDays = DEFAULT_MIN_AGE_DAYS } = {}) => {
  if (!fs.existsSync(uploadDir)) {
    return { scanned: 0, removed: 0, skippedYoung: 0, removedFiles: [] };
  }

  const referenced = await collectReferencedFiles();
  const expireBefore = Date.now() - minAgeDays * 24 * 60 * 60 * 1000;
  const entries = fs.readdirSync(uploadDir, { withFileTypes: true });

  let scanned = 0;
  let skippedYoung = 0;
  const removedFiles = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (referenced.has(entry.name)) continue;

    scanned += 1;
    const filePath = path.join(uploadDir, entry.name);

    try {
      const stat = fs.statSync(filePath);
      if (stat.mtimeMs > expireBefore) {
        skippedYoung += 1;
        continue;
      }
      fs.unlinkSync(filePath);
      removedFiles.push(entry.name);
    } catch (error) {
      console.error(`Cleanup upload failed: ${entry.name}`, error.message);
    }
  }

  return {
    scanned,
    removed: removedFiles.length,
    skippedYoung,
    removedFiles,
  };
};

const getUploadStats = () => {
  if (!fs.existsSync(uploadDir)) {
    return { count: 0, bytes: 0 };
  }

  let count = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(uploadDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    count += 1;
    bytes += fs.statSync(path.join(uploadDir, entry.name)).size;
  }
  return { count, bytes };
};

module.exports = {
  uploadDir,
  cleanupOrphanUploads,
  getUploadStats,
};

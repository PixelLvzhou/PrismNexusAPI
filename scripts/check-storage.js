const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const dbFile = path.join(root, 'database.db');
const uploadsDir = path.join(root, 'uploads');
const backupsDir = path.join(root, 'backups');

const uploadsWarnMB = Number(process.env.STORAGE_WARN_MB || 2048);
const uploadsCriticalMB = Number(process.env.STORAGE_CRITICAL_MB || 5120);
const dbWarnMB = Number(process.env.DB_WARN_MB || 2048);
const dbCriticalMB = Number(process.env.DB_CRITICAL_MB || 10240);
const freeWarnGB = Number(process.env.DISK_FREE_WARN_GB || 5);

const toMB = (bytes) => bytes / 1024 / 1024;

const dirStats = (dir) => {
  if (!fs.existsSync(dir)) return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    count += 1;
    bytes += fs.statSync(path.join(dir, entry.name)).size;
  }
  return { count, bytes };
};

const dbBytes = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
const uploads = dirStats(uploadsDir);
const backups = dirStats(backupsDir);

let freeBytes = null;
try {
  const stat = fs.statfsSync(root);
  freeBytes = stat.bavail * stat.bsize;
} catch (error) {
  // 部分文件系统不支持 statfs，忽略磁盘剩余量检查
}

const rows = [
  ['database.db', '-', `${toMB(dbBytes).toFixed(2)} MB`],
  ['uploads', `${uploads.count} 个文件`, `${toMB(uploads.bytes).toFixed(2)} MB`],
  ['backups', `${backups.count} 个文件`, `${toMB(backups.bytes).toFixed(2)} MB`],
];
if (freeBytes !== null) {
  rows.push(['磁盘剩余', '-', `${(freeBytes / 1024 / 1024 / 1024).toFixed(1)} GB`]);
}

console.log('存储使用情况');
rows.forEach(([name, count, size]) => console.log(`  ${name.padEnd(12)} ${count.padEnd(12)} ${size}`));

const issues = [];
const uploadsMB = toMB(uploads.bytes);
const dbMB = toMB(dbBytes);

if (uploadsMB >= uploadsCriticalMB) {
  issues.push(`uploads 已达 ${uploadsMB.toFixed(0)}MB（阈值 ${uploadsCriticalMB}MB），建议迁移对象存储`);
} else if (uploadsMB >= uploadsWarnMB) {
  issues.push(`uploads 已达 ${uploadsMB.toFixed(0)}MB（阈值 ${uploadsWarnMB}MB）`);
}

if (dbMB >= dbCriticalMB) {
  issues.push(`database.db 已达 ${dbMB.toFixed(0)}MB（阈值 ${dbCriticalMB}MB），建议评估迁移数据库`);
} else if (dbMB >= dbWarnMB) {
  issues.push(`database.db 已达 ${dbMB.toFixed(0)}MB（阈值 ${dbWarnMB}MB）`);
}

if (freeBytes !== null && freeBytes / 1024 / 1024 / 1024 <= freeWarnGB) {
  issues.push(`磁盘剩余不足 ${freeWarnGB}GB`);
}

if (issues.length === 0) {
  console.log('状态正常');
  process.exit(0);
}

const critical = uploadsMB >= uploadsCriticalMB
  || dbMB >= dbCriticalMB
  || (freeBytes !== null && freeBytes / 1024 / 1024 / 1024 <= freeWarnGB);

if (critical) {
  issues.forEach((item) => console.error(`[CRITICAL] ${item}`));
  process.exit(1);
}

issues.forEach((item) => console.warn(`[WARN] ${item}`));
process.exit(0);

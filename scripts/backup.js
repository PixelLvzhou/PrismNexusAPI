const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const root = path.join(__dirname, '..');
const dbFile = path.join(root, 'database.db');
const backupDir = path.join(root, 'backups');
const keep = Math.max(1, Number(process.env.BACKUP_KEEP || 7));

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(backupDir, `database-${stamp}.db`);

const toMB = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;

const createBackup = () => new Promise((resolve, reject) => {
  if (!fs.existsSync(dbFile)) {
    reject(new Error(`database not found: ${dbFile}`));
    return;
  }

  fs.mkdirSync(backupDir, { recursive: true });

  const db = new sqlite3.Database(dbFile);
  db.run('VACUUM INTO ?', [target], (err) => {
    if (err) {
      db.close();
      reject(err);
      return;
    }
    db.close();
    resolve();
  });
});

const cleanOldBackups = () => {
  if (!fs.existsSync(backupDir)) return 0;

  const backups = fs
    .readdirSync(backupDir)
    .filter((name) => /^database-.*\.db$/.test(name))
    .map((name) => ({
      name,
      time: fs.statSync(path.join(backupDir, name)).mtimeMs,
    }))
    .sort((a, b) => b.time - a.time);

  const stale = backups.slice(keep);
  stale.forEach((item) => fs.unlinkSync(path.join(backupDir, item.name)));
  return stale.length;
};

const main = async () => {
  await createBackup();
  const removed = cleanOldBackups();
  console.log(`Backup created: ${target} (${toMB(fs.statSync(target).size)})`);
  if (removed > 0) {
    console.log(`Old backups removed: ${removed} (keep ${keep})`);
  }
};

main().catch((error) => {
  console.error('Backup failed:', error.message);
  process.exit(1);
});

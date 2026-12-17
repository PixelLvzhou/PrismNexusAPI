const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// 创建SQLite数据库连接
const dbPath = path.join(__dirname, '..', 'database.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database:', err.message);
  } else {
    console.log('Connected to SQLite database');
    db.run('PRAGMA foreign_keys = ON;', (fkErr) => {
      if (fkErr) {
        console.error('Failed to enable foreign keys:', fkErr.message);
      } else {
        console.log('Foreign keys enabled');
      }
    });
  }
});

const runSql = (sql) => {
  return new Promise((resolve, reject) => {
    db.run(sql, (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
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

const run = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) {
        reject(err);
      } else {
        resolve(this);
      }
    });
  });
};

// 历史数据里的图片地址是 http://localhost:3000/uploads/xxx，统一迁移为相对路径
const normalizeUploadUrls = async () => {
  const targets = [
    { table: 'messages', column: 'content', filter: "type = 'image'" },
    { table: 'users', column: 'avatar_url' },
    { table: 'conversations', column: 'avatar_url' },
    { table: 'activity_records', column: 'user_avatar' },
  ];

  for (const { table, column, filter } of targets) {
    const where = [
      `${column} LIKE 'http%'`,
      `${column} LIKE '%/uploads/%'`,
    ];
    if (filter) where.push(filter);

    const rows = await query(
      `SELECT id, ${column} AS value FROM ${table} WHERE ${where.join(' AND ')}`
    );

    for (const row of rows) {
      const value = typeof row.value === 'string' ? row.value : '';
      const index = value.indexOf('/uploads/');
      if (index === -1) continue;
      await run(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [
        value.slice(index),
        row.id,
      ]);
    }
  }
};

// 为历史用户补齐绿洲・Handle
const backfillUserAccounts = async () => {
  const { createUniqueAccount } = require('../utils/accountUtils');
  const rows = await query(
    "SELECT id FROM users WHERE account IS NULL OR account = ''"
  );

  for (const row of rows) {
    const account = await createUniqueAccount(async (candidate) => {
      const existing = await query(
        'SELECT id FROM users WHERE account = ? COLLATE NOCASE OR username = ? COLLATE NOCASE LIMIT 1',
        [candidate, candidate]
      );
      return existing.length > 0;
    });
    await run('UPDATE users SET account = ? WHERE id = ?', [account, row.id]);
  }

  await runSql(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_account ON users(account COLLATE NOCASE)'
  );

  if (rows.length > 0) {
    console.log(`Backfilled ${rows.length} user account(s)`);
  }
};

// 初始化数据库
const initDatabase = async () => {
  try {
    await runSql(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        avatar_url TEXT DEFAULT '',
        status TEXT DEFAULT 'enabled',
        bio TEXT DEFAULT '',
        deleted_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('Users table created successfully');

    try {
      await runSql(`ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'enabled'`);
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    try {
      await runSql(`ALTER TABLE users ADD COLUMN deleted_at TIMESTAMP`);
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    try {
      await runSql(`ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user'`);
      console.log('Role column added successfully');
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    try {
      await runSql(`ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT ''`);
      console.log('Avatar_url column added successfully');
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    try {
      await runSql(`ALTER TABLE users ADD COLUMN bio TEXT DEFAULT ''`);
      console.log('Bio column added successfully');
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    try {
      await runSql(`ALTER TABLE users ADD COLUMN active_session_id TEXT`);
      console.log('Active session id column added successfully');
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    try {
      await runSql(`ALTER TABLE users ADD COLUMN account TEXT`);
      console.log('Account column added successfully');
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    try {
      await runSql(`ALTER TABLE users ADD COLUMN account_updated_month TEXT DEFAULT ''`);
      console.log('Account updated month column added successfully');
    } catch (err) {
      if (!err.message.includes('duplicate column name')) throw err;
    }

    await runSql(`UPDATE users SET role = COALESCE(role, 'user') WHERE role IS NULL`);
    console.log('Role migrated for existing users');

    await runSql(`UPDATE users SET avatar_url = COALESCE(avatar_url, '') WHERE avatar_url IS NULL`);
    console.log('Avatar_url migrated for existing users');

    await runSql(`UPDATE users SET bio = COALESCE(bio, '') WHERE bio IS NULL`);
    console.log('Bio migrated for existing users');

    await runSql(`UPDATE users SET status = COALESCE(status, 'enabled') WHERE status IS NULL`);
    console.log('Status migrated for existing users');

    await runSql(`
      CREATE TABLE IF NOT EXISTS navigation (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        route TEXT NOT NULL,
        permission TEXT DEFAULT '["user"]',
        status INTEGER DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('Navigation table created successfully');

    await runSql(`
      CREATE TABLE IF NOT EXISTS navigation_menu (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        navigation_id INTEGER NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(navigation_id),
        FOREIGN KEY (navigation_id) REFERENCES navigation(id) ON DELETE CASCADE
      )
    `);
    console.log('Navigation menu table created successfully');

    await runSql(`
      CREATE TABLE IF NOT EXISTS permission_applications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        applicant_id INTEGER NOT NULL,
        permission_code TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'expired', 'cancelled')),
        approver_id INTEGER,
        reject_reason TEXT,
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (applicant_id) REFERENCES users(id),
        FOREIGN KEY (approver_id) REFERENCES users(id)
      )
    `);
    console.log('Permission applications table created successfully');

    await runSql(`
      CREATE TABLE IF NOT EXISTS user_permissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        permission_code TEXT NOT NULL,
        granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        granted_by INTEGER NOT NULL,
        UNIQUE(user_id, permission_code),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (granted_by) REFERENCES users(id)
      )
    `);
    console.log('User permissions table created successfully');

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS activity_records (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          user_name TEXT,
          user_avatar TEXT,
          user_role TEXT,
          action TEXT NOT NULL,
          target_name TEXT,
          type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'success',
          ip_address TEXT,
          user_agent TEXT,
          created_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'))
        )
      `);
      console.log('Activity records table created successfully');

      try {
        await runSql(`CREATE INDEX IF NOT EXISTS idx_activity_records_user_id ON activity_records(user_id)`);
        console.log('Index idx_activity_records_user_id created successfully');
      } catch (idxErr) {
        console.error('Error creating index idx_activity_records_user_id:', idxErr.message);
      }

      try {
        await runSql(`CREATE INDEX IF NOT EXISTS idx_activity_records_type ON activity_records(type)`);
        console.log('Index idx_activity_records_type created successfully');
      } catch (idxErr) {
        console.error('Error creating index idx_activity_records_type:', idxErr.message);
      }

      try {
        await runSql(`CREATE INDEX IF NOT EXISTS idx_activity_records_created_at ON activity_records(created_at)`);
        console.log('Index idx_activity_records_created_at created successfully');
      } catch (idxErr) {
        console.error('Error creating index idx_activity_records_created_at:', idxErr.message);
      }
    } catch (tableErr) {
      console.error('Error creating activity_records table:', tableErr.message);
    }

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS notifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          content TEXT,
          related_id INTEGER,
          related_type TEXT,
          is_read INTEGER DEFAULT 0,
          created_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'))
        )
      `);
      console.log('Notifications table created successfully');

      try {
        await runSql(`CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id)`);
        console.log('Index idx_notifications_user_id created successfully');
      } catch (idxErr) {
        console.error('Error creating index idx_notifications_user_id:', idxErr.message);
      }

      try {
        await runSql(`CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type)`);
        console.log('Index idx_notifications_type created successfully');
      } catch (idxErr) {
        console.error('Error creating index idx_notifications_type:', idxErr.message);
      }

      try {
        await runSql(`CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON notifications(is_read)`);
        console.log('Index idx_notifications_is_read created successfully');
      } catch (idxErr) {
        console.error('Error creating index idx_notifications_is_read:', idxErr.message);
      }
    } catch (tableErr) {
      console.error('Error creating notifications table:', tableErr.message);
    }

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS friend_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sender_id INTEGER NOT NULL,
          receiver_id INTEGER NOT NULL,
          message TEXT DEFAULT '',
          status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected', 'cancelled')),
          created_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
          updated_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
          FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await runSql(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pending
        ON friend_requests(sender_id, receiver_id) WHERE status = 'pending'
      `);
      await runSql(`
        CREATE INDEX IF NOT EXISTS idx_friend_requests_receiver
        ON friend_requests(receiver_id, status)
      `);
      console.log('Friend requests table created successfully');
    } catch (tableErr) {
      console.error('Error creating friend_requests table:', tableErr.message);
    }

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS friendships (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          friend_id INTEGER NOT NULL,
          created_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
          UNIQUE(user_id, friend_id),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (friend_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await runSql(`CREATE INDEX IF NOT EXISTS idx_friendships_user ON friendships(user_id)`);

      try {
        await runSql(`ALTER TABLE friendships ADD COLUMN remark TEXT`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      console.log('Friendships table created successfully');
    } catch (tableErr) {
      console.error('Error creating friendships table:', tableErr.message);
    }

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS conversations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT DEFAULT 'private',
          conversation_key TEXT UNIQUE,
          created_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
          updated_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'))
        )
      `);

      try {
        await runSql(`ALTER TABLE conversations ADD COLUMN name TEXT`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      try {
        await runSql(`ALTER TABLE conversations ADD COLUMN owner_id INTEGER`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      try {
        await runSql(`ALTER TABLE conversations ADD COLUMN avatar_url TEXT`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      try {
        await runSql(`ALTER TABLE conversations ADD COLUMN announcement TEXT`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      console.log('Conversations table created successfully');
    } catch (tableErr) {
      console.error('Error creating conversations table:', tableErr.message);
    }

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS conversation_members (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          last_read_message_id INTEGER DEFAULT 0,
          joined_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
          UNIQUE(conversation_id, user_id),
          FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await runSql(`CREATE INDEX IF NOT EXISTS idx_conversation_members_user ON conversation_members(user_id)`);

      try {
        await runSql(`ALTER TABLE conversation_members ADD COLUMN hidden INTEGER DEFAULT 0`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      console.log('Conversation members table created successfully');
    } catch (tableErr) {
      console.error('Error creating conversation_members table:', tableErr.message);
    }

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_id INTEGER NOT NULL,
          sender_id INTEGER NOT NULL,
          type TEXT DEFAULT 'text',
          content TEXT NOT NULL,
          created_at TEXT DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
          deleted_at TEXT,
          FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
          FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await runSql(`
        CREATE INDEX IF NOT EXISTS idx_messages_conversation
        ON messages(conversation_id, id DESC)
      `);

      try {
        await runSql(`ALTER TABLE messages ADD COLUMN quote_message_id INTEGER`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      try {
        await runSql(`ALTER TABLE messages ADD COLUMN recalled_at TEXT`);
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      console.log('Messages table created successfully');
    } catch (tableErr) {
      console.error('Error creating messages table:', tableErr.message);
    }

    try {
      await runSql(`
        CREATE TABLE IF NOT EXISTS conversation_clears (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          conversation_id INTEGER NOT NULL,
          cleared_message_id INTEGER DEFAULT 0,
          UNIQUE(user_id, conversation_id),
          FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      console.log('Conversation clears table created successfully');
    } catch (tableErr) {
      console.error('Error creating conversation_clears table:', tableErr.message);
    }

    try {
      await normalizeUploadUrls();
      console.log('Upload urls normalized to relative path');
    } catch (migrateErr) {
      console.error('Normalize upload urls failed:', migrateErr.message);
    }

    try {
      await backfillUserAccounts();
      console.log('User accounts ready');
    } catch (accountErr) {
      console.error('Backfill user accounts failed:', accountErr.message);
    }

  } catch (error) {
    console.error('Database initialization failed:', error.message);
    throw error;
  }
};

// 测试数据库连接
const testConnection = async () => {
  try {
    return new Promise((resolve, reject) => {
      db.get('SELECT 1 AS test', (err, row) => {
        if (err) {
          console.error('Database connection test failed:', err.message);
          reject(err);
        } else {
          console.log('Database connection test successful');
          resolve(true);
        }
      });
    });
  } catch (error) {
    console.error('Database connection test failed:', error.message);
    return false;
  }
};

module.exports = {
  db,
  query,
  run,
  initDatabase,
  testConnection
};
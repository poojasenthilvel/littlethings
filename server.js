const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = process.env.PUBLIC_URL || 'https://littlethings.com';
const SESSION_COOKIE = 'lt_session';
const SESSION_DAYS = 30;

const STATIC_FILES = {
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/renderer.js': { file: 'renderer.js', type: 'application/javascript; charset=utf-8' },
  '/web-adapter.js': { file: 'web-adapter.js', type: 'application/javascript; charset=utf-8' }
};

function openSqlite(dbPath) {
  try {
    const BetterSqlite3 = require('better-sqlite3');
    return new BetterSqlite3(dbPath);
  } catch {
    const { DatabaseSync } = require('node:sqlite');
    return new DatabaseSync(dbPath);
  }
}

function initDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = openSqlite(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      title TEXT DEFAULT '',
      date TEXT DEFAULT '',
      time TEXT DEFAULT '',
      mood TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      status TEXT DEFAULT 'Not started',
      color TEXT DEFAULT '#d7e9df',
      completed INTEGER DEFAULT 0,
      details TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_entries_user_type ON entries(user_id, type);
    CREATE TABLE IF NOT EXISTS settings (
      user_id INTEGER NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (user_id, key),
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  return db;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = String(stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isHttpsRequest(req) {
  return Boolean(req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https');
}

function setSessionCookie(req, res, token) {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttpsRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendHtml(res, status, filePath) {
  const html = fs.readFileSync(filePath, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache'
  });
  res.end(html);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function createServer({ dbPath } = {}) {
  const resolvedDbPath = dbPath || process.env.DB_PATH || path.join(__dirname, 'data', 'littlethings.sqlite');
  const db = initDb(resolvedDbPath);

  function getSessionUser(req) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const row = db.prepare(`
      SELECT u.id, u.name, u.email, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `).get(token);
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
    return { id: row.id, name: row.name, email: row.email, token };
  }

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expiresAt);
    return token;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;
      const method = req.method.toUpperCase();

      if (pathname === '/health' && method === 'GET') {
        return sendJson(res, 200, { ok: true, site: PUBLIC_URL });
      }

      if (method === 'GET' && STATIC_FILES[pathname]) {
        const asset = STATIC_FILES[pathname];
        const content = fs.readFileSync(path.join(__dirname, asset.file));
        res.writeHead(200, {
          'Content-Type': asset.type,
          'Cache-Control': 'no-cache'
        });
        return res.end(content);
      }

      if (method === 'GET' && (pathname === '/login' || pathname === '/login.html')) {
        const user = getSessionUser(req);
        if (user) return redirect(res, '/');
        return sendHtml(res, 200, path.join(__dirname, 'login.html'));
      }

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const user = getSessionUser(req);
        if (!user) return redirect(res, '/login');
        return sendHtml(res, 200, path.join(__dirname, 'index.html'));
      }

      // Authentication API
      if (pathname === '/api/auth/signup' && method === 'POST') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        if (!name || name.length < 2) {
          return sendJson(res, 400, { error: 'Please enter your name (at least 2 characters).' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return sendJson(res, 400, { error: 'Please enter a valid email address.' });
        }
        if (password.length < 6) {
          return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
        }

        const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existing) {
          return sendJson(res, 409, { error: 'An account with this email already exists. Please sign in.' });
        }

        const passwordHash = hashPassword(password);
        const info = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)').run(name, email, passwordHash);
        const userId = Number(info.lastInsertRowid);
        const token = createSession(userId);
        setSessionCookie(req, res, token);
        return sendJson(res, 201, { user: { id: userId, name, email } });
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        const user = db.prepare('SELECT id, name, email, password_hash FROM users WHERE email = ?').get(email);
        if (!user || !verifyPassword(password, user.password_hash)) {
          return sendJson(res, 401, { error: 'Invalid email or password.' });
        }

        const token = createSession(user.id);
        setSessionCookie(req, res, token);
        return sendJson(res, 200, { user: { id: user.id, name: user.name, email: user.email } });
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const cookies = parseCookies(req);
        if (cookies[SESSION_COOKIE]) {
          db.prepare('DELETE FROM sessions WHERE token = ?').run(cookies[SESSION_COOKIE]);
        }
        clearSessionCookie(req, res);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        const user = getSessionUser(req);
        if (!user) return sendJson(res, 401, { error: 'Not signed in' });
        return sendJson(res, 200, { user: { id: user.id, name: user.name, email: user.email } });
      }

      // Protected Planner API (scoped strictly to the authenticated user)
      if (pathname.startsWith('/api/')) {
        const user = getSessionUser(req);
        if (!user) return sendJson(res, 401, { error: 'Authentication required' });

        if (pathname === '/api/entries' && method === 'GET') {
          const type = url.searchParams.get('type') || '';
          const rows = type === 'schedule'
            ? db.prepare('SELECT * FROM entries WHERE user_id = ? AND type = ? ORDER BY id ASC').all(user.id, type)
            : db.prepare('SELECT * FROM entries WHERE user_id = ? AND type = ? ORDER BY date DESC, id DESC').all(user.id, type);
          return sendJson(res, 200, rows);
        }

        if (pathname === '/api/entries/all' && method === 'GET') {
          const rows = db.prepare('SELECT * FROM entries WHERE user_id = ? ORDER BY id DESC').all(user.id);
          return sendJson(res, 200, rows);
        }

        if (pathname === '/api/entries' && method === 'POST') {
          const item = await readJsonBody(req);
          const now = new Date().toISOString();
          if (item.id) {
            const existing = db.prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?').get(Number(item.id), user.id);
            if (!existing) return sendJson(res, 404, { error: 'Entry not found' });
            const merged = {
              ...existing,
              ...item,
              id: existing.id,
              user_id: user.id,
              title: item.title !== undefined ? item.title : existing.title,
              date: item.date !== undefined ? item.date : existing.date,
              time: item.time !== undefined ? item.time : existing.time,
              mood: item.mood !== undefined ? item.mood : existing.mood,
              summary: item.summary !== undefined ? item.summary : existing.summary,
              status: item.status !== undefined ? item.status : existing.status,
              color: item.color !== undefined ? item.color : existing.color,
              completed: item.completed !== undefined ? (item.completed ? 1 : 0) : existing.completed,
              details: item.details !== undefined ? item.details : existing.details,
              updated_at: now
            };
            db.prepare(`
              UPDATE entries
              SET title=?, date=?, time=?, mood=?, summary=?,
                  status=?, color=?, completed=?, details=?, updated_at=?
              WHERE id=? AND user_id=?
            `).run(
              merged.title,
              merged.date,
              merged.time,
              merged.mood,
              merged.summary,
              merged.status,
              merged.color,
              merged.completed,
              merged.details,
              merged.updated_at,
              merged.id,
              merged.user_id
            );
            const updated = db.prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?').get(existing.id, user.id);
            return sendJson(res, 200, updated);
          }

          if (!item.type) return sendJson(res, 400, { error: 'Entry type is required' });
          const info = db.prepare(`
            INSERT INTO entries (user_id, type, title, date, time, mood, summary, status, color, completed, details, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            user.id,
            String(item.type),
            item.title || '',
            item.date || '',
            item.time || '',
            item.mood || '',
            item.summary || '',
            item.status || 'Not started',
            item.color || '#d7e9df',
            item.completed ? 1 : 0,
            item.details || '',
            now
          );
          const created = db.prepare('SELECT * FROM entries WHERE id = ?').get(info.lastInsertRowid);
          return sendJson(res, 201, created);
        }

        if (pathname.startsWith('/api/entries/') && method === 'DELETE') {
          const id = Number(pathname.slice('/api/entries/'.length));
          if (!Number.isInteger(id)) return sendJson(res, 400, { error: 'Invalid ID' });
          const changes = db.prepare('DELETE FROM entries WHERE id = ? AND user_id = ?').run(id, user.id).changes;
          return sendJson(res, 200, { deleted: changes > 0 });
        }

        if (pathname.startsWith('/api/settings/')) {
          const key = decodeURIComponent(pathname.slice('/api/settings/'.length));
          if (!key) return sendJson(res, 400, { error: 'Key required' });
          if (method === 'GET') {
            const row = db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(user.id, key);
            return sendJson(res, 200, { value: row ? row.value : null });
          }
          if (method === 'PUT') {
            const body = await readJsonBody(req);
            db.prepare(`
              INSERT INTO settings (user_id, key, value)
              VALUES (?, ?, ?)
              ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
            `).run(user.id, key, String(body.value ?? ''));
            return sendJson(res, 200, { ok: true });
          }
        }

        return sendJson(res, 404, { error: 'API route not found' });
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });

  server.on('close', () => {
    db.close();
  });

  return { server, db };
}

if (require.main === module) {
  const { server } = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`LittleThings Project Planner web server running at http://localhost:${PORT} (configured public URL: ${PUBLIC_URL})`);
  });
}

module.exports = { createServer };

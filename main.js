const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const Database = require('better-sqlite3');

let db;
function initDb() {
  const dbPath = path.join(app.getPath('userData'), 'planner.sqlite');
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}
function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 980, minHeight: 680,
    backgroundColor: '#f7f5f0',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile('index.html');
}
app.whenReady().then(() => {
  initDb();
  ipcMain.handle('entries:list', (_, type) => {
    if (type === 'schedule') {
      return db.prepare('SELECT * FROM entries WHERE type=? ORDER BY id ASC').all(type);
    }
    return db.prepare('SELECT * FROM entries WHERE type=? ORDER BY date DESC, id DESC').all(type);
  });
  ipcMain.handle('entries:all', () => db.prepare('SELECT * FROM entries ORDER BY id DESC').all());
  ipcMain.handle('entries:save', (_, item) => {
    const now = new Date().toISOString();
    if (item.id) {
      const existing = db.prepare('SELECT * FROM entries WHERE id=?').get(item.id);
      if (existing) {
        const merged = {
          ...existing,
          ...item,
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
        const stmt = db.prepare(`UPDATE entries SET title=@title,date=@date,time=@time,mood=@mood,summary=@summary,status=@status,color=@color,completed=@completed,details=@details,updated_at=@updated_at WHERE id=@id`);
        stmt.run(merged);
        return db.prepare('SELECT * FROM entries WHERE id=?').get(item.id);
      }
    }
    const stmt = db.prepare(`INSERT INTO entries (type,title,date,time,mood,summary,status,color,completed,details,updated_at)
      VALUES (@type,@title,@date,@time,@mood,@summary,@status,@color,@completed,@details,@updated_at)`);
    const result = stmt.run({...item, title:item.title||'',date:item.date||'',time:item.time||'',mood:item.mood||'',summary:item.summary||'',status:item.status||'Not started',color:item.color||'#d7e9df',completed:item.completed?1:0,details:item.details||'',updated_at:now});
    return db.prepare('SELECT * FROM entries WHERE id=?').get(result.lastInsertRowid);
  });
  ipcMain.handle('entries:delete', (_, id) => db.prepare('DELETE FROM entries WHERE id=?').run(id).changes > 0);
  ipcMain.handle('settings:get', (_, key) => {
    const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
    return row ? row.value : null;
  });
  ipcMain.handle('settings:set', (_, key, value) => {
    db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
    return true;
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { if (db) db.close(); });

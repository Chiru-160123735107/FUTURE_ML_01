import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";

async function startServer() {
  let db: Database.Database;
  try {
    const dbPath = path.resolve(process.cwd(), "attendance.db");
    console.log(`Initializing database at ${dbPath}`);
    db = new Database(dbPath);
    
    // Initialize database
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        external_id TEXT UNIQUE NOT NULL,
        descriptors TEXT NOT NULL -- JSON string of float arrays
      );

      CREATE TABLE IF NOT EXISTS attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
    `);
  } catch (err) {
    console.error("Failed to initialize database:", err);
    process.exit(1);
  }

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  // API Routes
  app.get("/api/users", (req, res) => {
    const users = db.prepare("SELECT id, name, external_id, descriptors FROM users").all();
    res.json(users.map(u => ({
      ...u,
      descriptors: JSON.parse(u.descriptors)
    })));
  });

  app.post("/api/users", (req, res) => {
    const { name, external_id, descriptors } = req.body;
    try {
      const info = db.prepare("INSERT INTO users (name, external_id, descriptors) VALUES (?, ?, ?)")
        .run(name, external_id, JSON.stringify(descriptors));
      res.json({ id: info.lastInsertRowid });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get("/api/attendance", (req, res) => {
    const logs = db.prepare(`
      SELECT a.id, u.name, u.external_id, a.timestamp 
      FROM attendance a 
      JOIN users u ON a.user_id = u.id 
      ORDER BY a.timestamp DESC
    `).all();
    res.json(logs);
  });

  app.post("/api/attendance", (req, res) => {
    const { user_id } = req.body;
    
    // Check if already marked today (prevent duplicate in same session/day)
    const today = new Date().toISOString().split('T')[0];
    const existing = db.prepare(`
      SELECT id FROM attendance 
      WHERE user_id = ? AND date(timestamp) = date(?)
    `).get(user_id, today);

    if (existing) {
      return res.status(400).json({ error: "Attendance already marked for today" });
    }

    const info = db.prepare("INSERT INTO attendance (user_id) VALUES (?)").run(user_id);
    res.json({ id: info.lastInsertRowid });
  });

  // Export to CSV endpoint
  app.get("/api/export", (req, res) => {
    const logs = db.prepare(`
      SELECT u.external_id, u.name, a.timestamp 
      FROM attendance a 
      JOIN users u ON a.user_id = u.id 
      ORDER BY a.timestamp DESC
    `).all();
    
    let csv = "ID,Name,Timestamp\n";
    logs.forEach((log: any) => {
      csv += `${log.external_id},${log.name},${log.timestamp}\n`;
    });
    
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=attendance.csv');
    res.send(csv);
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(process.cwd(), "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

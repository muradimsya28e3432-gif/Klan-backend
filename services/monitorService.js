// Server monitorinqi: marşrut üzrə sorğu sayı / xəta / gecikmə, sağlamlıq yoxlaması, 5xx xətalarının qeydi
const mongoose = require('mongoose'); // baza vəziyyəti
const ErrorLog = require('../models/ErrorLog'); // xəta qeydləri

const startedAt = Date.now();
const routes = new Map(); // "GET /api/users/:id" → { count, errors, totalMs, maxMs }
let totals = { count: 0, errors: 0 };

function middleware(req, res, next) { // app.js-də marşrutlardan ƏVVƏL qoşulur
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const path = req.route ? `${req.baseUrl || ''}${req.route.path}` : 'other'; // ID-lər yox, şablon (yaddaş böyüməsin)
    const key = `${req.method} ${path}`;
    const r = routes.get(key) || { count: 0, errors: 0, totalMs: 0, maxMs: 0 };
    r.count += 1; r.totalMs += ms; r.maxMs = Math.max(r.maxMs, ms);
    if (res.statusCode >= 500) r.errors += 1;
    routes.set(key, r);
    totals.count += 1;
    if (res.statusCode >= 500) totals.errors += 1;
  });
  next();
}

function logError(err, req) { // middleware/error.js 5xx xətalarında çağırır
  ErrorLog.create({
    status: err.statusCode || 500,
    message: String(err.message || '').slice(0, 500),
    stack: String(err.stack || '').slice(0, 4000),
    method: req ? req.method : '', path: req ? String(req.originalUrl || '').split('?')[0].slice(0, 300) : '',
    user: req && req.user ? req.user._id : null,
  }).catch(() => {});
}

const DB_STATE = ['disconnected', 'connected', 'connecting', 'disconnecting'];

async function health() {
  let dbPingMs = null;
  try {
    const t = Date.now();
    await mongoose.connection.db.admin().ping();
    dbPingMs = Date.now() - t;
  } catch (e) { /* baza əlçatmazdır */ }
  const mem = process.memoryUsage();
  const errors1h = await ErrorLog.countDocuments({ createdAt: { $gte: new Date(Date.now() - 3600000) } }).catch(() => null);
  return {
    status: dbPingMs !== null ? 'ok' : 'degraded',
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    node: process.version,
    memoryMb: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576) },
    db: { state: DB_STATE[mongoose.connection.readyState] || 'unknown', pingMs: dbPingMs },
    requests: { total: totals.count, errors5xx: totals.errors, errorRate: totals.count ? Math.round((totals.errors / totals.count) * 10000) / 100 : 0 },
    errorsLastHour: errors1h,
  };
}

function routeStats(limit = 50) { // ən yavaş / ən çox çağırılan marşrutlar
  return [...routes.entries()].map(([route, r]) => ({ route, count: r.count, errors: r.errors, avgMs: Math.round(r.totalMs / r.count), maxMs: Math.round(r.maxMs) }))
    .sort((a, b) => b.avgMs * b.count - a.avgMs * a.count).slice(0, limit);
}

async function errors({ page = 1, limit = 30 } = {}) {
  const [items, total] = await Promise.all([
    ErrorLog.find().sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    ErrorLog.countDocuments(),
  ]);
  return { items: items.map((e) => ({ id: e._id, status: e.status, message: e.message, method: e.method, path: e.path, user: e.user, stack: e.stack, createdAt: e.createdAt })), page, limit, total };
}

module.exports = { middleware, logError, health, routeStats, errors };
// Admin / moderator hərəkətlərinin jurnalı (kim, nə vaxt, nəyi dəyişdi)
const mongoose = require('mongoose'); // ID
const AuditLog = require('../models/AuditLog'); // jurnal

function log(actor, action, { targetType = '', targetId = '', meta = {}, ip = '' } = {}) { // actor: req, user və ya null (sistem)
  const user = actor && actor.user ? actor.user : actor;
  const reqIp = actor && actor.ip ? actor.ip : ip;
  return AuditLog.create({
    actor: user && user._id ? user._id : null,
    actorRole: user && user.role ? user.role : 'system',
    action: String(action).slice(0, 60),
    targetType: String(targetType || '').slice(0, 30),
    targetId: targetId ? String(targetId).slice(0, 64) : '',
    meta,
    ip: String(reqIp || '').slice(0, 64),
  }).catch((e) => console.error('⚠️ Audit jurnalı:', e.message)); // jurnal xətası əməliyyatı dayandırmasın
}

async function list({ action, actor, targetType, targetId, from, to, page = 1, limit = 50 } = {}) {
  const q = {};
  if (action) q.action = { $regex: `^${String(action).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` }; // prefiks: "payout" → payout.*
  if (actor && mongoose.isValidObjectId(actor)) q.actor = actor;
  if (targetType) q.targetType = targetType;
  if (targetId) q.targetId = String(targetId);
  if (from || to) q.createdAt = { ...(from ? { $gte: new Date(from) } : {}), ...(to ? { $lte: new Date(to) } : {}) };
  const [items, total] = await Promise.all([
    AuditLog.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('actor', 'username role').lean(),
    AuditLog.countDocuments(q),
  ]);
  return {
    items: items.map((a) => ({
      id: a._id, action: a.action, targetType: a.targetType || null, targetId: a.targetId || null, meta: a.meta || {}, ip: a.ip || null, createdAt: a.createdAt,
      actor: a.actor ? { id: a.actor._id, username: a.actor.username, role: a.actor.role } : { id: null, username: 'sistem', role: a.actorRole },
    })),
    page, limit, total,
  };
}

module.exports = { log, list };
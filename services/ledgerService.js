// Xal / XP / reytinq tarixçəsi və dövri (gündəlik / həftəlik / aylıq) cədvəllər
const mongoose = require('mongoose'); // ID
const PointLog = require('../models/PointLog'); // tarixçə
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const ChatGroup = require('../models/ChatGroup'); // komanda

const BAKU_OFFSET_MS = 4 * 3600 * 1000; // Bakı vaxtı UTC+4 (yay vaxtı yoxdur)
const PERIODS = ['day', 'week', 'month'];

function log(owner, ownerType, kind, delta, reason = '', ref = '') { // arxa planda yazır, əsas axını heç vaxt pozmur
  const d = Math.round(Number(delta) || 0);
  if (!owner || d === 0) return Promise.resolve();
  return PointLog.create({ owner, ownerType, kind, delta: d, reason: String(reason).slice(0, 60), ref: ref ? String(ref).slice(0, 64) : '' })
    .catch((e) => console.error('⚠️ Xal tarixçəsi:', e.message));
}

function periodStart(period, now = new Date()) { // Bakı vaxtı ilə dövrün başlanğıcı (UTC Date)
  const local = new Date(now.getTime() + BAKU_OFFSET_MS); // UTC sahələri = Bakı vaxtı
  const y = local.getUTCFullYear(); const m = local.getUTCMonth(); const d = local.getUTCDate();
  let startLocal;
  if (period === 'month') startLocal = Date.UTC(y, m, 1);
  else if (period === 'week') { const dow = (local.getUTCDay() + 6) % 7; startLocal = Date.UTC(y, m, d - dow); } // bazar ertəsi
  else startLocal = Date.UTC(y, m, d);
  return new Date(startLocal - BAKU_OFFSET_MS);
}

const dayKey = (date = new Date()) => new Date(date.getTime() + BAKU_OFFSET_MS).toISOString().slice(0, 10); // "2026-12-02"

async function history(owner, { kind, page = 1, limit = 30 } = {}) { // bir istifadəçinin / klanın xal tarixçəsi
  if (!mongoose.isValidObjectId(owner)) return { items: [], page, limit, total: 0 };
  const q = { owner: new mongoose.Types.ObjectId(String(owner)), ...(kind ? { kind } : {}) };
  const [items, total] = await Promise.all([
    PointLog.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    PointLog.countDocuments(q),
  ]);
  return { items: items.map((x) => ({ id: x._id, kind: x.kind, delta: x.delta, reason: x.reason, ref: x.ref || null, createdAt: x.createdAt })), page, limit, total };
}

const MODELS = { user: [User, 'username avatarUrl level isBanned'], clan: [Clan, 'name logoUrl publicId'], team: [ChatGroup, 'name'] };

async function periodLeaderboard({ ownerType = 'user', kind, period = 'week', limit = 50 } = {}) { // dövr ərzində ən çox xal toplayanlar
  const k = kind || (ownerType === 'clan' ? 'clanPoints' : ownerType === 'team' ? 'rating' : 'season');
  const since = periodStart(PERIODS.includes(period) ? period : 'week');
  const rows = await PointLog.aggregate([
    { $match: { ownerType, kind: k, createdAt: { $gte: since } } },
    { $group: { _id: '$owner', points: { $sum: '$delta' } } },
    { $match: { points: { $gt: 0 } } },
    { $sort: { points: -1, _id: 1 } },
    { $limit: Math.min(limit * 2, 200) }, // bloklanmışlar çıxandan sonra da kifayət etsin
  ]);
  const [Model, fields] = MODELS[ownerType];
  const docs = await Model.find({ _id: { $in: rows.map((r) => r._id) } }).select(fields).lean();
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const out = [];
  for (const r of rows) {
    const d = byId.get(String(r._id));
    if (!d || d.isBanned) continue;
    out.push({
      rank: out.length + 1, id: d._id, points: r.points,
      ...(ownerType === 'user' ? { username: d.username, avatarUrl: d.avatarUrl || '', level: d.level } : {}),
      ...(ownerType === 'clan' ? { name: d.name, publicId: d.publicId || null, logoUrl: d.logoUrl || '' } : {}),
      ...(ownerType === 'team' ? { name: d.name } : {}),
    });
    if (out.length >= limit) break;
  }
  return { period, kind: k, since, items: out };
}

module.exports = { log, history, periodLeaderboard, periodStart, dayKey, PERIODS, BAKU_OFFSET_MS };
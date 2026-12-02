// Saxta hesab, bot və xal manipulyasiyasına qarşı: qeydiyyat limiti və moderatorlar üçün avtomatik siqnallar
const mongoose = require('mongoose'); // ID
const env = require('../config/env'); // limit
const User = require('../models/User'); // istifadəçi
const Duel = require('../models/Duel'); // döyüşlər (sövdələşmə)
const Transaction = require('../models/Transaction'); // hədiyyə sürəti
const Report = require('../models/Report'); // şikayət sayı
const AbuseFlag = require('../models/AbuseFlag'); // siqnallar
const ApiError = require('../utils/ApiError'); // xəta sinfi

const HOUR = 3600 * 1000;
const day = () => new Date().toISOString().slice(0, 10);

async function flag(userId, type, key, details = {}, related = []) { // təkrar siqnal yaranmır (açar unikaldır)
  try {
    return await AbuseFlag.create({ user: userId, type, key: String(key).slice(0, 120), details, related });
  } catch (e) {
    if (e.code === 11000) return null;
    console.error('⚠️ Siqnal xətası:', e.message);
    return null;
  }
}

async function checkRegistration(ip) { // qeydiyyatdan ƏVVƏL: bir IP-dən 24 saatda limit
  if (!ip) return;
  const n = await User.countDocuments({ registerIp: ip, createdAt: { $gte: new Date(Date.now() - 24 * HOUR) } });
  if (n >= env.MAX_ACCOUNTS_PER_IP) throw new ApiError(429, 'Bu şəbəkədən çox hesab yaradılıb, sonra yenidən cəhd edin');
}

async function afterRegistration(user, ip) { // qeydiyyatdan SONRA: eyni IP-də başqa hesablar varsa siqnal
  if (!ip) return;
  const others = await User.find({ registerIp: ip, _id: { $ne: user._id } }).select('_id').limit(20).lean();
  if (others.length >= 1) await flag(user._id, 'multi_account', `multi:${user._id}`, { ip, count: others.length + 1 }, others.map((o) => o._id));
}

async function checkGiftVelocity(userId) { // 10 dəqiqədə çox hədiyyə (bot / avtomatlaşdırma)
  const since = new Date(Date.now() - 10 * 60 * 1000);
  const rows = await Transaction.aggregate([
    { $match: { user: new mongoose.Types.ObjectId(String(userId)), type: { $in: ['gift', 'user_gift', 'clan_gift'] }, createdAt: { $gte: since } } },
    { $group: { _id: null, n: { $sum: 1 }, amount: { $sum: '$amount' } } },
  ]);
  const r = rows[0];
  if (r && r.n >= 150) await flag(userId, 'gift_velocity', `velocity:${userId}:${day()}`, { gifts10min: r.n, amount10min: r.amount });
}

async function checkCollusion(duel) { // eyni iki oyunçu 24 saatda çox oynayır və həmişə eyni tərəf qalib gəlir (xal "satışı")
  if ((duel.kind || 'city') !== 'user' || !duel.refA || !duel.refB) return;
  const since = new Date(Date.now() - 24 * HOUR);
  const pair = { $or: [{ refA: duel.refA, refB: duel.refB }, { refA: duel.refB, refB: duel.refA }] };
  const games = await Duel.find({ kind: 'user', status: 'finished', finishedAt: { $gte: since }, ...pair }).select('refA winner').lean();
  if (games.length < 5) return;
  const winsOf = (id) => games.filter((g) => (g.winner === 'A' && String(g.refA) === String(id)) || (g.winner === 'B' && String(g.refA) !== String(id))).length;
  const a = winsOf(duel.refA);
  const b = winsOf(duel.refB);
  if (Math.max(a, b) / games.length >= 0.8) {
    const winner = a >= b ? duel.refA : duel.refB;
    const loser = a >= b ? duel.refB : duel.refA;
    const ids = [String(duel.refA), String(duel.refB)].sort().join(':');
    await flag(winner, 'collusion', `collusion:${ids}:${day()}`, { games: games.length, wins: Math.max(a, b), opponent: loser }, [loser]);
  }
}

async function checkReportVolume(userId) { // 24 saatda çox sayda fərqli şikayət
  const n = await Report.countDocuments({ targetUser: userId, status: 'open', createdAt: { $gte: new Date(Date.now() - 24 * HOUR) } });
  if (n >= 5) await flag(userId, 'report_volume', `reports:${userId}:${day()}`, { openReports24h: n });
}

async function list({ status = 'open', type, page = 1, limit = 30 } = {}) {
  const q = { ...(status && status !== 'all' ? { status } : {}), ...(type ? { type } : {}) };
  const [items, total] = await Promise.all([
    AbuseFlag.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('user', 'username isBanned createdAt').populate('related', 'username isBanned').lean(),
    AbuseFlag.countDocuments(q),
  ]);
  return {
    items: items.map((f) => ({
      id: f._id, type: f.type, status: f.status, details: f.details, note: f.note || '', createdAt: f.createdAt, reviewedAt: f.reviewedAt || null,
      user: f.user ? { id: f.user._id, username: f.user.username, isBanned: !!f.user.isBanned, createdAt: f.user.createdAt } : null,
      related: (f.related || []).filter(Boolean).map((u) => ({ id: u._id, username: u.username, isBanned: !!u.isBanned })),
    })),
    page, limit, total,
  };
}

async function resolve(staffId, id, { status, note = '' }) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const f = await AbuseFlag.findOneAndUpdate({ _id: id, status: 'open' }, { $set: { status, note: String(note).slice(0, 300), reviewedBy: staffId, reviewedAt: new Date() } }, { new: true });
  if (!f) throw new ApiError(409, 'Siqnal tapılmadı və ya artıq baxılıb');
  return { id: f._id, status: f.status };
}

module.exports = { flag, checkRegistration, afterRegistration, checkGiftVelocity, checkCollusion, checkReportVolume, list, resolve };
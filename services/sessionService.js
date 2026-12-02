// Giriş sessiyaları (cihazlar): hər girişdə sessiya yaranır, token-də "sid" olur.
// Siyahı, tək cihazdan çıxış, digər cihazlardan çıxış, yeni cihazdan girişdə təhlükəsizlik bildirişi.
const crypto = require('crypto'); // təsadüfi ID
const mongoose = require('mongoose'); // ID
const Session = require('../models/Session'); // sessiya
const ApiError = require('../utils/ApiError'); // xəta sinfi

const CACHE_MS = 30 * 1000; // hər sorğuda bazaya getməmək üçün
const TOUCH_MS = 5 * 60 * 1000; // "son aktivlik" ən çox 5 dəqiqədən bir yazılır
const MAX_ACTIVE = 20; // bir hesabda maksimum aktiv sessiya (köhnələr avtomatik bağlanır)
const cache = new Map(); // sid → { active, user, at, touchedAt }
const lazyNotify = () => require('./notificationService');

const clientIp = (req) => String((req && (req.ip || (req.socket && req.socket.remoteAddress))) || '').slice(0, 64);
const clientUa = (req) => String((req && req.headers && req.headers['user-agent']) || '').slice(0, 300);

function deviceName(ua) { // "Chrome · Windows" kimi qısa ad
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'Brauzer';
  const os = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iOS' : /Mac OS/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : 'Naməlum';
  return `${browser} · ${os}`;
}

async function create(user, req) { // yeni giriş
  const ip = clientIp(req);
  const userAgent = clientUa(req);
  const [hadAny, known] = await Promise.all([
    Session.exists({ user: user._id }),
    Session.exists({ user: user._id, $or: [{ ip }, { userAgent }] }),
  ]);
  const suspicious = !!hadAny && !known; // əvvəlki girişləri var, amma bu IP və cihaz yenidir
  const sid = crypto.randomBytes(18).toString('base64url');
  await Session.create({ user: user._id, sid, ip, userAgent, suspicious, lastSeenAt: new Date() });
  const extra = await Session.find({ user: user._id, revokedAt: null }).sort({ lastSeenAt: -1 }).skip(MAX_ACTIVE).select('_id sid').lean();
  if (extra.length) {
    await Session.updateMany({ _id: { $in: extra.map((x) => x._id) } }, { $set: { revokedAt: new Date() } });
    extra.forEach((x) => cache.delete(x.sid));
  }
  if (suspicious) {
    lazyNotify().notify(user._id, {
      category: 'security', type: 'new_device_login', title: 'Hesabınıza yeni cihazdan giriş edildi',
      body: `${deviceName(userAgent)} · IP ${ip || 'naməlum'}. Siz deyilsinizsə, şifrənizi dəyişin və bu sessiyanı bağlayın.`,
      data: { sid },
    }).catch(() => {});
  }
  return { sid, suspicious };
}

async function isActive(sid, userId) { // middleware: sessiya bağlanıbsa token etibarsızdır
  const now = Date.now();
  const c = cache.get(sid);
  if (c && now - c.at < CACHE_MS) {
    if (c.active && String(c.user) === String(userId) && now - c.touchedAt > TOUCH_MS) {
      c.touchedAt = now;
      Session.updateOne({ sid }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
    }
    return c.active && String(c.user) === String(userId);
  }
  const s = await Session.findOne({ sid }).select('user revokedAt lastSeenAt').lean();
  const active = !!s && !s.revokedAt;
  const touchedAt = s && s.lastSeenAt ? new Date(s.lastSeenAt).getTime() : 0;
  cache.set(sid, { active, user: s ? s.user : null, at: now, touchedAt });
  if (active && now - touchedAt > TOUCH_MS) {
    cache.get(sid).touchedAt = now;
    Session.updateOne({ sid }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
  }
  if (cache.size > 50000) cache.clear(); // yaddaş qorunması
  return active && String(s.user) === String(userId);
}

const toDTO = (s, currentSid) => ({
  id: s._id, device: deviceName(s.userAgent), userAgent: s.userAgent, ip: s.ip, suspicious: !!s.suspicious,
  createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, current: !!currentSid && s.sid === currentSid,
});

async function list(userId, currentSid) {
  const rows = await Session.find({ user: userId, revokedAt: null }).sort({ lastSeenAt: -1 }).limit(50).lean();
  return rows.map((s) => toDTO(s, currentSid));
}

async function revoke(userId, id) { // bir cihazdan çıxış
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const s = await Session.findOneAndUpdate({ _id: id, user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { new: true });
  if (!s) throw new ApiError(404, 'Sessiya tapılmadı');
  cache.delete(s.sid);
  return { revoked: true };
}

async function revokeBySid(sid) {
  if (!sid) return;
  await Session.updateOne({ sid, revokedAt: null }, { $set: { revokedAt: new Date() } });
  cache.delete(sid);
}

async function revokeOthers(userId, currentSid) { // bu cihazdan başqa hamısı
  const rows = await Session.find({ user: userId, revokedAt: null, ...(currentSid ? { sid: { $ne: currentSid } } : {}) }).select('sid').lean();
  await Session.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { revokedAt: new Date() } });
  rows.forEach((r) => cache.delete(r.sid));
  return { revoked: rows.length };
}

const revokeAll = (userId) => revokeOthers(userId, null);

module.exports = { create, isActive, list, revoke, revokeBySid, revokeOthers, revokeAll, deviceName, clientIp };
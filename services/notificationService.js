// Bildiriş mərkəzi: canlı socket hadisələri avtomatik olaraq saxlanılan bildirişə çevrilir,
// istifadəçi kateqoriyaları açıb-bağlaya bilər, eyni mənbədən gələnlər qruplaşdırılır (məs: "Ali: 3 yeni mesaj")
const mongoose = require('mongoose'); // ID
const Notification = require('../models/Notification'); // bildiriş
const User = require('../models/User'); // istifadəçi parametrləri
const socket = require('./socket'); // canlı yayım
const ApiError = require('../utils/ApiError'); // xəta sinfi

const { CATEGORIES } = Notification;
const ALWAYS_ON = new Set(['security']); // təhlükəsizlik bildirişləri söndürülə bilməz
const money = (q) => `${(Number(q || 0) / 100).toFixed(2)} AZN`;
const name = (d, ...keys) => { for (const k of keys) if (d && d[k]) return d[k]; return 'Kimsə'; };
const RESULT = { win: 'qələbə', loss: 'məğlubiyyət', draw: 'heç-heçə' };

// socket hadisəsi → bildiriş (null qaytarsa saxlanılmır)
const EVENT_MAP = {
  'chat:message': (d, uid) => (d && d.recipient && String(d.sender) !== uid
    ? { category: 'message', type: 'private_message', title: `${d.senderName || 'Yeni'} sizə yazdı`, body: String(d.text || '').slice(0, 120), data: { userId: d.sender }, key: `msg:${d.sender}` }
    : null),
  'friend:request': (d) => ({ category: 'invite', type: 'friend_request', title: `${name(d, 'username')} dostluq istəyi göndərdi`, data: { userId: d.userId, requestId: d.id } }),
  'friend:accepted': (d) => ({ category: 'social', type: 'friend_accepted', title: `${name(d, 'username')} dostluq istəyinizi qəbul etdi`, data: { userId: d.userId } }),
  'user:followed': (d) => ({ category: 'social', type: 'follow', title: `${name(d, 'username')} sizi izləməyə başladı`, data: { userId: d.userId }, key: 'follow' }),
  'clan:invite': (d) => ({ category: 'invite', type: 'clan_invite', title: `${name(d, 'clanName')} klanına dəvət aldınız`, data: { clanId: d.clanId, requestId: d.id || d.requestId } }),
  'clan:request': (d) => ({ category: 'invite', type: 'clan_request', title: `${name(d, 'username')} klana qoşulmaq istəyir`, data: { clanId: d.clanId, userId: d.userId }, key: `clanreq:${d.clanId}` }),
  'clan:accepted': (d) => ({ category: 'invite', type: 'clan_accepted', title: d.message || `${name(d, 'clanName')} klanına qəbul olundunuz`, data: { clanId: d.clanId } }),
  'clan:rejected': (d) => ({ category: 'invite', type: 'clan_rejected', title: d.message || 'Klan istəyiniz rədd edildi', data: { clanId: d.clanId } }),
  'clan:kicked': (d) => ({ category: 'system', type: 'clan_kicked', title: d.message || `${name(d, 'clanName')} klanından çıxarıldınız`, data: {} }),
  'achievement:unlocked': (d) => ({ category: 'system', type: 'achievement', title: 'Yeni nailiyyət qazandınız!', body: d.xp ? `+${d.xp} XP` : '', data: { code: d.code } }),
  'level:up': (d) => ({ category: 'system', type: 'level_up', title: `Təbriklər! ${d.level}-ci səviyyəyə yüksəldiniz`, data: { level: d.level } }),
  'community:reaction': (d) => ({ category: 'social', type: 'post_reaction', title: `${name(d, 'username')} paylaşımınıza reaksiya verdi`, data: { postId: d.postId, userId: d.userId }, key: `react:${d.postId}` }),
  'community:comment': (d) => ({ category: 'social', type: 'post_comment', title: `${d.author && d.author.username ? d.author.username : 'Kimsə'} paylaşımınıza şərh yazdı`, body: String(d.text || '').slice(0, 120), data: { postId: d.post || d.postId, commentId: d.id }, key: `comment:${d.post || d.postId}` }),
  'gift:received': (d) => ({ category: 'gift', type: 'gift_received', title: `${d.from ? d.from.username : 'Kimsə'} sizə ${d.giftName || 'hədiyyə'} göndərdi`, body: d.message || '', data: { giftId: d.id, userId: d.from && d.from.id } }),
  'battle:challenge': (d) => ({ category: 'battle', type: 'battle_challenge', title: `${d.nameA || 'Rəqib'} sizi döyüşə çağırdı`, body: d.durationMin ? `${d.durationMin} dəqiqəlik döyüş` : '', data: { duelId: d.id } }),
  'battle:accepted': (d) => ({ category: 'battle', type: 'battle_accepted', title: 'Döyüş çağırışınız qəbul edildi', data: { duelId: d.id || d.duelId } }),
  'battle:declined': (d) => ({ category: 'battle', type: 'battle_declined', title: 'Döyüş çağırışınız rədd edildi', data: { duelId: d.id || d.duelId } }),
  'battle:cancelled': (d) => ({ category: 'battle', type: 'battle_cancelled', title: 'Döyüş çağırışı ləğv edildi', data: { duelId: d.id || d.duelId } }),
  'battle:dispute-resolved': (d) => ({ category: 'battle', type: 'dispute_resolved', title: 'Döyüş etirazınıza baxıldı', body: d.note || '', data: { duelId: d.duelId, outcome: d.outcome } }),
  'battle:result': (d) => ({ category: 'battle', type: 'battle_result', title: `Döyüş bitdi: ${RESULT[d.result] || d.result}`, data: { duelId: d.duelId } }),
  'tournament:match': (d) => ({ category: 'battle', type: 'tournament_match', title: 'Turnirdə növbəti matçınız başladı', data: { tournamentId: d.tournamentId, duelId: d.duel && d.duel.id } }),
  'tournament:prize': (d) => ({ category: 'transaction', type: 'tournament_prize', title: `${d.name || 'Turnir'}: ${d.place}-ci yer mükafatı`, body: `+${money(d.amount)}`, data: { tournamentId: d.tournamentId } }),
};

let installed = false;
let rawEmit = null; // socket.emitToUser-in orijinalı (bildiriş yaratmadan göndərir)

function emitRaw(userId, event, data) { return (rawEmit || socket.emitToUser)(userId, event, data); }

async function prefsOf(userId) {
  const u = await User.findById(userId).select('notify isBanned').lean();
  return u && !u.isBanned ? (u.notify || {}) : null;
}

const toDTO = (n) => ({ id: n._id, category: n.category, type: n.type, title: n.title, body: n.body || '', data: n.data || {}, count: n.count || 1, read: n.read, readAt: n.readAt || null, createdAt: n.createdAt, updatedAt: n.updatedAt });

async function notify(userId, { category, type, title, body = '', data = {}, key } = {}) { // bildiriş yarat və canlı göndər
  if (!mongoose.isValidObjectId(userId) || !CATEGORIES.includes(category) || !title) return null;
  const prefs = await prefsOf(userId);
  if (!prefs) return null;
  if (!ALWAYS_ON.has(category) && prefs[category] === false) return null; // istifadəçi bu kateqoriyanı söndürüb
  let doc;
  const clean = { title: String(title).slice(0, 160), body: String(body || '').slice(0, 300), data, type: String(type).slice(0, 40) };
  if (key) { // eyni açarla oxunmamış bildiriş varsa: sayğacı artır, ən təzə məzmunu yaz
    doc = await Notification.findOneAndUpdate(
      { user: userId, key: String(key).slice(0, 80), read: false },
      { $inc: { count: 1 }, $set: { ...clean, category } }, // yeni sənəddə user, key, read sorğudan götürülür, count = 1
      { new: true, upsert: true },
    ).catch(async (e) => { if (e.code === 11000) return Notification.findOne({ user: userId, key, read: false }); throw e; });
  } else {
    doc = await Notification.create({ user: userId, category, ...clean });
  }
  const unread = await Notification.countDocuments({ user: userId, read: false });
  emitRaw(String(userId), 'notification:new', { notification: toDTO(doc), unread });
  return doc;
}

function fromEvent(userId, event, data) { // socket hadisəsindən bildiriş
  const map = EVENT_MAP[event];
  if (!map) return;
  let n;
  try { n = map(data || {}, String(userId)); } catch (e) { return; }
  if (n) notify(userId, n).catch((e) => console.error('⚠️ Bildiriş:', e.message));
}

function install() { // socket.emitToUser-i bürüyür: hər canlı hadisə avtomatik bildirişə çevrilir
  if (installed || typeof socket.emitToUser !== 'function') return;
  installed = true;
  rawEmit = socket.emitToUser.bind(socket);
  socket.emitToUser = function emitToUserWithNotification(userId, event, data) {
    const r = rawEmit(userId, event, data);
    fromEvent(userId, event, data);
    return r;
  };
  socket.emitRaw = emitRaw;
}

async function list(userId, { category, unread, page = 1, limit = 30 } = {}) {
  const q = { user: userId, ...(category ? { category } : {}), ...(unread ? { read: false } : {}) };
  const [items, total, unreadCount] = await Promise.all([
    Notification.find(q).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(q),
    Notification.countDocuments({ user: userId, read: false }),
  ]);
  return { items: items.map(toDTO), page, limit, total, unread: unreadCount };
}

async function counts(userId) { // kateqoriyalar üzrə oxunmamış say
  const rows = await Notification.aggregate([
    { $match: { user: new mongoose.Types.ObjectId(String(userId)), read: false } },
    { $group: { _id: '$category', n: { $sum: 1 } } },
  ]);
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  let total = 0;
  for (const r of rows) { byCategory[r._id] = r.n; total += r.n; }
  return { total, byCategory };
}

async function markRead(userId, { ids, all, category } = {}) {
  const q = { user: userId, read: false };
  if (!all) {
    if (category) q.category = category;
    else if (Array.isArray(ids) && ids.length) q._id = { $in: ids.filter((x) => mongoose.isValidObjectId(x)) };
    else throw new ApiError(400, 'ids, category və ya all göstərin');
  }
  const r = await Notification.updateMany(q, { $set: { read: true, readAt: new Date() } });
  const unread = await Notification.countDocuments({ user: userId, read: false });
  emitRaw(String(userId), 'notification:read', { unread });
  return { updated: r.modifiedCount, unread };
}

async function remove(userId, id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const r = await Notification.deleteOne({ _id: id, user: userId });
  if (!r.deletedCount) throw new ApiError(404, 'Bildiriş tapılmadı');
  return { deleted: true };
}

async function clear(userId, { readOnly = true } = {}) {
  const r = await Notification.deleteMany({ user: userId, ...(readOnly ? { read: true } : {}) });
  return { deleted: r.deletedCount };
}

function settingsOf(user) { // bildiriş parametrləri (standart: hamısı açıq)
  const n = (user && user.notify) || {};
  return Object.fromEntries(CATEGORIES.map((c) => [c, ALWAYS_ON.has(c) ? true : n[c] !== false]));
}

async function updateSettings(userId, patch) {
  const $set = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!CATEGORIES.includes(k) || ALWAYS_ON.has(k)) continue;
    $set[`notify.${k}`] = !!v;
  }
  if (!Object.keys($set).length) throw new ApiError(400, 'Dəyişiklik yoxdur');
  const u = await User.findByIdAndUpdate(userId, { $set }, { new: true }).select('notify').lean();
  return settingsOf(u);
}

module.exports = { install, notify, fromEvent, emitRaw, list, counts, markRead, remove, clear, settingsOf, updateSettings, EVENT_MAP, CATEGORIES, ALWAYS_ON };
const Message = require('../models/Message'); // mesaj
const ChatRead = require('../models/ChatRead'); // oxuma qeydləri
const ChatGroup = require('../models/ChatGroup'); // qrup
const User = require('../models/User'); // istifadəçi
const blockService = require('./blockService'); // bloklama
const socket = require('./socket'); // canlı bildiriş
const ApiError = require('../utils/ApiError'); // xəta sinfi

const ID_RE = /^[a-f\d]{24}$/i; // ObjectId formatı
const cap = (n) => Math.min(n, 99); // UI-də "99+" göstərmək üçün

async function ensureReadMark(userId, key, fallback) { // qeyd yoxdursa yaradır (ilk dəfə sayğac sıfırdan başlasın)
  const q = { user: userId, key };
  let doc = await ChatRead.findOne(q).lean();
  if (doc) return doc.lastReadAt;
  try { await ChatRead.create({ ...q, lastReadAt: fallback }); } catch (e) { if (e.code !== 11000) throw e; }
  doc = await ChatRead.findOne(q).lean();
  return doc ? doc.lastReadAt : fallback;
}

async function summary(userId) { // bütün oxunmamış sayğaclar
  const me = await User.findById(userId).select('clan clanJoinedAt').lean();
  if (!me) throw new ApiError(404, 'İstifadəçi tapılmadı');
  const muted = await blockService.idsBlockedBy(userId); // blokladıqlarımın mesajları sayılmır

  const [privRows, groups] = await Promise.all([
    Message.aggregate([ // şəxsi: göndərənə görə qruplaşdır
      { $match: { type: 'private', recipient: me._id, unread: true, sender: { $nin: muted } } },
      { $group: { _id: '$sender', count: { $sum: 1 }, lastAt: { $max: '$createdAt' } } },
      { $sort: { lastAt: -1 } },
      { $limit: 100 },
    ]),
    ChatGroup.find({ 'members.user': userId }).select({ name: 1, members: { $elemMatch: { user: userId } } }).limit(100).lean(),
  ]);

  const senders = await User.find({ _id: { $in: privRows.map((r) => r._id) } }).select('username avatarUrl').lean();
  const senderOf = new Map(senders.map((u) => [String(u._id), u]));
  const privates = privRows.map((r) => {
    const u = senderOf.get(String(r._id));
    return { userId: r._id, username: u ? u.username : null, avatarUrl: u ? u.avatarUrl || '' : '', count: cap(r.count), lastAt: r.lastAt };
  });

  const reads = await ChatRead.find({ user: userId, key: { $in: groups.map((g) => `group:${g._id}`) } }).lean();
  const readMap = new Map(reads.map((r) => [r.key, r.lastReadAt]));
  const groupRows = (await Promise.all(groups.map(async (g) => {
    const since = readMap.get(`group:${g._id}`) || (g.members && g.members[0] && g.members[0].joinedAt) || new Date();
    const count = await Message.countDocuments({ group: g._id, createdAt: { $gt: since }, sender: { $nin: [userId, ...muted] } });
    return { groupId: g._id, name: g.name, count: cap(count) };
  }))).filter((g) => g.count > 0);

  let clan = null;
  if (me.clan) {
    const since = await ensureReadMark(userId, `clan:${me.clan}`, me.clanJoinedAt || new Date());
    const count = await Message.countDocuments({ type: 'clan', clan: me.clan, createdAt: { $gt: since }, sender: { $nin: [userId, ...muted] } });
    clan = { clanId: me.clan, count: cap(count) };
  }

  const total = privates.reduce((s, p) => s + p.count, 0) + groupRows.reduce((s, g) => s + g.count, 0) + (clan ? clan.count : 0);
  return { total, private: privates, groups: groupRows, clan };
}

async function markRead(userId, scope, id) { // çatı oxunmuş say
  const now = new Date();
  if (scope === 'private') {
    if (!ID_RE.test(String(id || ''))) throw new ApiError(400, 'İstifadəçi ID yanlışdır');
    const r = await Message.updateMany({ type: 'private', recipient: userId, sender: id, unread: true }, { $set: { unread: false, readAt: now } });
    if (r.modifiedCount > 0) socket.emitToUser(String(id), 'chat:seen', { by: String(userId), at: now }); // göndərənə "oxundu"
    return { marked: r.modifiedCount };
  }
  if (scope === 'group') {
    if (!ID_RE.test(String(id || ''))) throw new ApiError(400, 'Qrup ID yanlışdır');
    if (!(await ChatGroup.exists({ _id: id, 'members.user': userId }))) throw new ApiError(403, 'Bu qrupun üzvü deyilsiniz');
    await ChatRead.updateOne({ user: userId, key: `group:${id}` }, { $max: { lastReadAt: now } }, { upsert: true });
    return { marked: true };
  }
  if (scope === 'clan') {
    const me = await User.findById(userId).select('clan').lean();
    if (!me || !me.clan) throw new ApiError(403, 'Klanda deyilsiniz');
    await ChatRead.updateOne({ user: userId, key: `clan:${me.clan}` }, { $max: { lastReadAt: now } }, { upsert: true });
    return { marked: true };
  }
  throw new ApiError(400, 'Yanlış çat növü');
}

module.exports = { summary, markRead };
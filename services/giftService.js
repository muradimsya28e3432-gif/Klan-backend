// Birbaşa hədiyyələr (istifadəçiyə), kolleksiya, göndərmə və alma tarixçəsi
const mongoose = require('mongoose'); // ID yoxlaması
const UserGift = require('../models/UserGift'); // birbaşa hədiyyə
const Transaction = require('../models/Transaction'); // göndərmə tarixçəsi
const User = require('../models/User'); // istifadəçi
const walletService = require('./walletService'); // balans
const revenueService = require('./revenueService'); // platforma gəliri
const progression = require('./progressionService'); // XP, mövsüm xalı
const blockService = require('./blockService'); // bloklama
const privacyService = require('./privacyService'); // məxfilik
const shopService = require('./shopService'); // kosmetika
const socket = require('./socket'); // canlı bildiriş
const { getGift, CATEGORIES } = require('../utils/gifts'); // hədiyyə kataloqu
const ApiError = require('../utils/ApiError'); // xəta sinfi

const USER_FIELDS = 'username avatarUrl level equipped isBanned';
const userShape = (u) => (u ? { id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, cosmetics: shopService.cosmeticsOf(u) } : null);
const cleanMsg = (s) => String(s || '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);

async function sendToUser(sender, toId, { category, sub, message }) { // pul platformaya gedir, hədiyyə alanın kolleksiyasına düşür
  if (!mongoose.isValidObjectId(toId)) throw new ApiError(400, 'Yanlış ID');
  if (String(sender._id) === String(toId)) throw new ApiError(400, 'Özünüzə hədiyyə göndərə bilməzsiniz');
  const gift = getGift(category, sub);
  if (!gift) throw new ApiError(400, 'Hədiyyə yanlışdır');
  const target = await User.findOne({ _id: toId, isBanned: false }).select('username').lean();
  if (!target) throw new ApiError(404, 'İstifadəçi tapılmadı');
  await blockService.assertCanInteract(sender._id, target._id);
  await privacyService.assertAllowed(sender._id, target._id, 'userGifts');

  const key = walletService.newKey('usergift');
  await walletService.debit(sender._id, gift.price, 'user_gift', { giftName: gift.name, toUser: target._id, key });
  let doc;
  try {
    doc = await UserGift.create({ from: sender._id, to: target._id, category, sub, giftName: gift.name, price: gift.price, message: cleanMsg(message) });
  } catch (e) {
    await walletService.credit(sender._id, gift.price, 'refund', { giftName: gift.name, toUser: target._id, key: walletService.newKey('usergiftrefund') });
    throw e;
  }
  await Promise.all([
    User.updateOne({ _id: target._id }, { $inc: { giftsReceived: 1, giftsReceivedValue: gift.price } }),
    User.updateOne({ _id: sender._id }, { $inc: { totalGifted: gift.price } }),
    revenueService.addRevenue(gift.price),
  ]);
  await progression.awardGift(sender._id, gift.price).catch((e) => console.error('⚠️ Hədiyyə XP xətası:', e.message));
  const dto = { id: doc._id, giftName: gift.name, category, sub, price: gift.price, message: doc.message, from: { id: sender._id, username: sender.username }, createdAt: doc.createdAt };
  socket.emitToUser(String(target._id), 'gift:received', dto);
  const me = await User.findById(sender._id).select('balance').lean();
  return { gift: dto, balance: me ? me.balance : null };
}

async function collection(viewer, userId) { // alınan hədiyyələr növ üzrə qruplaşdırılmış
  if (!mongoose.isValidObjectId(userId)) throw new ApiError(400, 'Yanlış ID');
  const owner = await User.findOne({ _id: userId, isBanned: false }).select('settings giftsReceived giftsReceivedValue').lean();
  if (!owner) throw new ApiError(404, 'İstifadəçi tapılmadı');
  const isSelf = String(viewer._id) === String(userId);
  if (!isSelf) {
    if ((await blockService.relation(viewer._id, userId)).blockedMe) throw new ApiError(404, 'İstifadəçi tapılmadı');
    if (!privacyService.settingsOf(owner).showGiftCollection) throw new ApiError(403, 'Bu istifadəçinin kolleksiyası gizlidir');
  }
  const oid = new mongoose.Types.ObjectId(String(userId));
  const [groups, topSenders] = await Promise.all([
    UserGift.aggregate([
      { $match: { to: oid } },
      { $group: { _id: { category: '$category', sub: '$sub' }, count: { $sum: 1 }, value: { $sum: '$price' }, lastAt: { $max: '$createdAt' } } },
      { $sort: { '_id.category': 1, '_id.sub': 1 } },
    ]),
    UserGift.aggregate([
      { $match: { to: oid } },
      { $group: { _id: '$from', count: { $sum: 1 }, value: { $sum: '$price' } } },
      { $sort: { value: -1 } },
      { $limit: 5 },
    ]),
  ]);
  const senders = await User.find({ _id: { $in: topSenders.map((s) => s._id) } }).select(USER_FIELDS).lean();
  const byId = new Map(senders.map((u) => [String(u._id), u]));
  return {
    total: owner.giftsReceived || 0,
    totalValue: owner.giftsReceivedValue || 0,
    items: groups.map((g) => {
      const gift = getGift(g._id.category, g._id.sub);
      return { category: g._id.category, sub: g._id.sub, icon: CATEGORIES[g._id.category].icon, name: gift ? gift.name : null, count: g.count, value: g.value, lastAt: g.lastAt };
    }),
    topSenders: topSenders.filter((s) => byId.has(String(s._id)) && !byId.get(String(s._id)).isBanned)
      .map((s) => ({ user: userShape(byId.get(String(s._id))), count: s.count, value: s.value })),
  };
}

async function received(userId, { page = 1, limit = 20 }) { // aldığım hədiyyələr (kimdən, mesajla)
  const muted = await blockService.idsBlockedBy(userId);
  const rows = await UserGift.find({ to: userId, from: { $nin: muted } }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('from', USER_FIELDS).lean();
  return rows.map((g) => ({ id: g._id, giftName: g.giftName, category: g.category, sub: g.sub, price: g.price, message: g.message, from: userShape(g.from), createdAt: g.createdAt }));
}

async function sent(userId, { page = 1, limit = 20, type }) { // göndərdiklərim: döyüşə və istifadəçiyə
  const types = type === 'duel' ? ['gift'] : type === 'user' ? ['user_gift'] : ['gift', 'user_gift'];
  const rows = await Transaction.find({ user: userId, type: { $in: types } }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
    .populate('duel', 'nameA nameB kind status').populate('toUser', USER_FIELDS).lean();
  return rows.map((t) => ({
    id: t._id, target: t.type === 'gift' ? 'duel' : 'user', giftName: t.giftName, amount: t.amount, createdAt: t.createdAt,
    duel: t.duel ? { id: t.duel._id, kind: t.duel.kind || 'city', nameA: t.duel.nameA, nameB: t.duel.nameB, side: t.side || null, sideName: t.side === 'A' ? t.duel.nameA : t.duel.nameB, status: t.duel.status } : null,
    toUser: t.type === 'user_gift' ? userShape(t.toUser) : null,
  }));
}

async function stats(userId) { // qısa göstəricilər
  const u = await User.findById(userId).select('giftCount totalGifted giftsReceived giftsReceivedValue').lean();
  return { sentCount: u.giftCount || 0, sentValue: u.totalGifted || 0, receivedCount: u.giftsReceived || 0, receivedValue: u.giftsReceivedValue || 0 };
}

module.exports = { sendToUser, collection, received, sent, stats };
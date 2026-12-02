// Birbaşa hədiyyələr (istifadəçiyə), kolleksiya, göndərmə və alma tarixçəsi
const mongoose = require('mongoose'); // ID yoxlaması
const UserGift = require('../models/UserGift'); // birbaşa hədiyyə
const Transaction = require('../models/Transaction'); // göndərmə tarixçəsi
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // YENİ: klan fondu
const walletService = require('./walletService'); // balans
const revenueService = require('./revenueService'); // platforma gəliri
const progression = require('./progressionService'); // XP, mövsüm xalı
const blockService = require('./blockService'); // bloklama
const privacyService = require('./privacyService'); // məxfilik
const shopService = require('./shopService'); // kosmetika
const socket = require('./socket'); // canlı bildiriş
const config = require('./configService'); // YENİ: xal hesablaması (qabaqcadan göstərmək üçün)
const ledger = require('./ledgerService'); // YENİ: klan xalı tarixçəsi
const abuseService = require('./abuseService'); // YENİ: bot siqnalı
const { getGift, fullGift, CATEGORIES } = require('../utils/gifts'); // hədiyyə kataloqu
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
  await progression.awardGift(sender._id, gift.price, { reason: 'user_gift', ref: String(doc._id) }).catch((e) => console.error('⚠️ Hədiyyə XP xətası:', e.message));
  abuseService.checkGiftVelocity(sender._id).catch(() => {});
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
      const gift = fullGift(g._id.category, g._id.sub); // satışdan çıxarılmış hədiyyə də kolleksiyada görünür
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
  const types = type === 'duel' ? ['gift'] : type === 'user' ? ['user_gift'] : type === 'clan' ? ['clan_gift'] : ['gift', 'user_gift', 'clan_gift'];
  const rows = await Transaction.find({ user: userId, type: { $in: types } }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
    .populate('duel', 'nameA nameB kind status').populate('toUser', USER_FIELDS).populate('toClan', 'name logoUrl publicId').lean();
  return rows.map((t) => ({
    id: t._id, target: t.type === 'gift' ? 'duel' : t.type === 'clan_gift' ? 'clan' : 'user', giftName: t.giftName, amount: t.amount, status: t.status || 'completed', createdAt: t.createdAt,
    toClan: t.type === 'clan_gift' && t.toClan ? { id: t.toClan._id, name: t.toClan.name, logoUrl: t.toClan.logoUrl || '', publicId: t.toClan.publicId || null } : null,
    duel: t.duel ? { id: t.duel._id, kind: t.duel.kind || 'city', nameA: t.duel.nameA, nameB: t.duel.nameB, side: t.side || null, sideName: t.side === 'A' ? t.duel.nameA : t.duel.nameB, status: t.duel.status } : null,
    toUser: t.type === 'user_gift' ? userShape(t.toUser) : null,
  }));
}

async function stats(userId) { // qısa göstəricilər
  const u = await User.findById(userId).select('giftCount totalGifted giftsReceived giftsReceivedValue').lean();
  return { sentCount: u.giftCount || 0, sentValue: u.totalGifted || 0, receivedCount: u.giftsReceived || 0, receivedValue: u.giftsReceivedValue || 0 };
}

// ---------- YENİ: hədiyyənin qiyməti və nə qazandıracağı (göndərməzdən əvvəl göstərmək üçün) ----------
async function recipientOf(userId, me, { toUser, toClan, toDuel, side }) { // YENİ: təsdiq pəncərəsində kimə getdiyi və icazə
  const tryAssert = async (fn) => { try { await fn(); return { allowed: true, reason: null }; } catch (e) { return { allowed: false, reason: e.message }; } };
  if (toUser) {
    if (!mongoose.isValidObjectId(toUser)) throw new ApiError(400, 'Yanlış ID');
    const u = await User.findOne({ _id: toUser, isBanned: false }).select(USER_FIELDS).lean();
    if (!u) throw new ApiError(404, 'İstifadəçi tapılmadı');
    const check = String(u._id) === String(userId) ? { allowed: false, reason: 'Özünüzə hədiyyə göndərə bilməzsiniz' }
      : await tryAssert(async () => { await blockService.assertCanInteract(userId, u._id); await privacyService.assertAllowed(userId, u._id, 'userGifts'); });
    return { type: 'user', user: userShape(u), ...check };
  }
  if (toClan) {
    if (!mongoose.isValidObjectId(toClan)) throw new ApiError(400, 'Yanlış ID');
    const c = await Clan.findById(toClan).select('name logoUrl publicId fundTotal').lean();
    if (!c) throw new ApiError(404, 'Klan tapılmadı');
    const own = !!me && !!me.clan && String(me.clan) === String(c._id);
    return { type: 'clan_fund', clan: { id: c._id, name: c.name, logoUrl: c.logoUrl || '', publicId: c.publicId || null, fundTotal: c.fundTotal || 0 }, allowed: own, reason: own ? null : 'Yalnız öz klanınızın fonduna göndərə bilərsiniz' };
  }
  if (toDuel) {
    if (!mongoose.isValidObjectId(toDuel)) throw new ApiError(400, 'Yanlış ID');
    const d = await require('../models/Duel').findById(toDuel).select('kind nameA nameB refA refB teamSize rosterA rosterB status endsAt scoreA scoreB').lean();
    if (!d) throw new ApiError(404, 'Döyüş tapılmadı');
    const active = d.status === 'active' && (!d.endsAt || d.endsAt > new Date());
    const check = !active ? { allowed: false, reason: 'Döyüş aktiv deyil' } : side ? await tryAssert(() => require('./duelService').assertCanBack(d, userId, side)) : { allowed: true, reason: null };
    return { type: 'duel', duel: { id: d._id, kind: d.kind || 'city', side: side || null, sideName: side === 'A' ? d.nameA : side === 'B' ? d.nameB : null, pool: d.scoreA + d.scoreB }, ...check };
  }
  return null;
}

async function quote(userId, category, sub, target = {}) {
  const gift = getGift(category, sub);
  if (!gift) throw new ApiError(400, 'Hədiyyə yanlışdır');
  const me = await User.findById(userId).select('balance clan').lean();
  const balance = me ? me.balance : 0;
  const recipient = await recipientOf(userId, me, target);
  return {
    recipient, // YENİ: kimə gedir və göndərmək mümkündürmü
    canSend: balance >= gift.price && (!recipient || recipient.allowed),
    gift: { category, sub, name: gift.name, description: gift.description, price: gift.price },
    balance, balanceAfter: balance - gift.price, canAfford: balance >= gift.price,
    rewards: {
      xp: Math.max(1, Math.floor(gift.price / config.get('xp.giftPerQepik'))),
      seasonPoints: Math.round(gift.price * config.get('season.pointsPerQepik')),
      clanPoints: me && me.clan ? Math.round(gift.price * config.get('clan.pointsPerQepik')) : 0,
    },
  };
}

// ---------- YENİ: klan fonduna hədiyyə (yalnız öz klanına) ----------
async function sendToClan(sender, clanId, { category, sub, message }) {
  if (!mongoose.isValidObjectId(clanId)) throw new ApiError(400, 'Yanlış ID');
  const gift = getGift(category, sub);
  if (!gift) throw new ApiError(400, 'Hədiyyə yanlışdır');
  const me = await User.findById(sender._id).select('clan').lean();
  if (!me || !me.clan || String(me.clan) !== String(clanId)) throw new ApiError(403, 'Yalnız öz klanınızın fonduna hədiyyə göndərə bilərsiniz');
  const clan = await Clan.findById(clanId).select('name leader').lean();
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  const key = walletService.newKey('clangift');
  await walletService.debit(sender._id, gift.price, 'clan_gift', { giftName: gift.name, toClan: clan._id, refId: String(clan._id), key });
  const pts = Math.round(gift.price * config.get('clan.pointsPerQepik'));
  await Promise.all([
    Clan.updateOne({ _id: clan._id }, { $inc: { fundTotal: gift.price, fundGifts: 1, points: pts, totalPoints: pts } }),
    User.updateOne({ _id: sender._id }, { $inc: { totalGifted: gift.price } }),
    revenueService.addRevenue(gift.price),
  ]);
  if (pts > 0) ledger.log(clan._id, 'clan', 'clanPoints', pts, 'clan_fund', String(sender._id));
  await progression.awardGift(sender._id, gift.price, { reason: 'clan_gift', ref: String(clan._id), skipClan: true }).catch((e) => console.error('⚠️ Hədiyyə XP xətası:', e.message));
  abuseService.checkGiftVelocity(sender._id).catch(() => {});
  const dto = { giftName: gift.name, category, sub, price: gift.price, message: cleanMsg(message), from: { id: sender._id, username: sender.username }, clanId: clan._id, createdAt: new Date() };
  socket.emitToClan(String(clan._id), 'clan:fund', dto);
  if (String(clan.leader) !== String(sender._id)) {
    require('./notificationService').notify(clan.leader, { category: 'gift', type: 'clan_fund_gift', title: `${sender.username} klan fonduna ${gift.name} göndərdi`, body: dto.message, data: { clanId: clan._id }, key: `clanfund:${clan._id}` }).catch(() => {});
  }
  const fresh = await User.findById(sender._id).select('balance').lean();
  return { gift: dto, balance: fresh ? fresh.balance : null };
}

async function clanFund(clanId, { page = 1, limit = 20 } = {}) { // klan fondu: cəmi, ən çox töhfə verənlər, son hədiyyələr
  if (!mongoose.isValidObjectId(clanId)) throw new ApiError(400, 'Yanlış ID');
  const clan = await Clan.findById(clanId).select('name fundTotal fundGifts').lean();
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  const oid = new mongoose.Types.ObjectId(String(clanId));
  const [top, recent] = await Promise.all([
    Transaction.aggregate([
      { $match: { type: 'clan_gift', toClan: oid } },
      { $group: { _id: '$user', total: { $sum: '$amount' }, gifts: { $sum: 1 } } },
      { $sort: { total: -1 } }, { $limit: 10 },
    ]),
    Transaction.find({ type: 'clan_gift', toClan: oid }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('user', USER_FIELDS).lean(),
  ]);
  const users = await User.find({ _id: { $in: top.map((t) => t._id) } }).select(USER_FIELDS).lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return {
    clan: { id: clan._id, name: clan.name }, total: clan.fundTotal || 0, gifts: clan.fundGifts || 0,
    topDonors: top.filter((t) => byId.has(String(t._id)) && !byId.get(String(t._id)).isBanned).map((t) => ({ user: userShape(byId.get(String(t._id))), total: t.total, gifts: t.gifts })),
    recent: recent.filter((t) => t.user && !t.user.isBanned).map((t) => ({ id: t._id, giftName: t.giftName, amount: t.amount, from: userShape(t.user), createdAt: t.createdAt })),
  };
}

module.exports = { sendToUser, sendToClan, quote, clanFund, collection, received, sent, stats };
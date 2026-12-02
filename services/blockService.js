const UserBlock = require('../models/UserBlock'); // blok qeydləri
const User = require('../models/User'); // istifadəçi
const Friendship = require('../models/Friendship'); // dostluq
const socket = require('./socket'); // canlı otaqlar
const ApiError = require('../utils/ApiError'); // xəta sinfi

const MAX_BLOCKS = 500; // bir istifadəçinin maksimum blok sayı

const idsBlockedBy = async (userId) => (await UserBlock.find({ blocker: userId }).select('blocked').lean()).map((b) => b.blocked); // mənim blokladıqlarım
const idsBlocking = async (userId) => (await UserBlock.find({ blocked: userId }).select('blocker').lean()).map((b) => b.blocker); // məni bloklayanlar

async function idsRelated(userId) { // hər iki istiqamətdə blok əlaqəsi olanlar
  const [a, b] = await Promise.all([idsBlockedBy(userId), idsBlocking(userId)]);
  return [...a, ...b];
}

async function relation(a, b) { // a ilə b arasındakı blok vəziyyəti
  const rows = await UserBlock.find({ $or: [{ blocker: a, blocked: b }, { blocker: b, blocked: a }] }).select('blocker').lean();
  return {
    blockedByMe: rows.some((r) => String(r.blocker) === String(a)), // a bloklayıb
    blockedMe: rows.some((r) => String(r.blocker) === String(b)), // b a-nı bloklayıb
  };
}

async function isBlockedEither(a, b) { // hər hansı tərəf bloklayıbsa true
  const r = await relation(a, b);
  return r.blockedByMe || r.blockedMe;
}

async function assertCanInteract(a, b) { // bloklu isə əməliyyatı dayandırır (kim bloklayıb — açıqlanmır)
  if (await isBlockedEither(a, b)) throw new ApiError(403, 'Bu istifadəçi ilə əlaqə mümkün deyil');
}

async function removeRelations(a, b) { // blokdan sonra dostluq və izləməni təmizləyir
  const fr = await Friendship.findOneAndDelete({ pairKey: Friendship.makeKey(a, b) }); // dostluq / gözləyən istək
  if (fr && fr.status === 'accepted') {
    await User.updateMany({ _id: { $in: [fr.requester, fr.recipient] }, friendsCount: { $gt: 0 } }, { $inc: { friendsCount: -1 } });
  }
  for (const [from, to] of [[a, b], [b, a]]) { // iki istiqamətdə izləmə
    const r = await User.updateOne({ _id: from, following: to }, { $pull: { following: to }, $inc: { followingCount: -1 } });
    if (r.modifiedCount === 1) await User.updateOne({ _id: to, followersCount: { $gt: 0 } }, { $inc: { followersCount: -1 } });
  }
}

async function block(me, targetId) { // istifadəçini blokla
  if (String(me) === String(targetId)) throw new ApiError(400, 'Özünüzü blok edə bilməzsiniz');
  if (!(await User.exists({ _id: targetId }))) throw new ApiError(404, 'İstifadəçi tapılmadı');
  if ((await UserBlock.countDocuments({ blocker: me })) >= MAX_BLOCKS) throw new ApiError(400, `Ən çox ${MAX_BLOCKS} istifadəçi blok edilə bilər`);
  try {
    await UserBlock.create({ blocker: me, blocked: targetId });
  } catch (e) {
    if (e.code === 11000) return { blocked: true }; // artıq bloklanıb
    throw e;
  }
  await removeRelations(me, targetId); // dostluq / izləmə silinir
  socket.muteUser(me, targetId); // canlı çatda mesajları gəlməsin
  return { blocked: true };
}

async function unblock(me, targetId) { // blokdan çıxar
  const r = await UserBlock.deleteOne({ blocker: me, blocked: targetId });
  if (r.deletedCount === 1) socket.unmuteUser(me, targetId);
  return { blocked: false };
}

async function list(me) { // blokladıqlarım
  const rows = await UserBlock.find({ blocker: me }).sort({ createdAt: -1 }).limit(MAX_BLOCKS).populate('blocked', 'username avatarUrl level').lean();
  return rows.filter((r) => r.blocked).map((r) => ({ id: r.blocked._id, username: r.blocked.username, avatarUrl: r.blocked.avatarUrl || '', level: r.blocked.level, blockedAt: r.createdAt }));
}

module.exports = { idsBlockedBy, idsBlocking, idsRelated, relation, isBlockedEither, assertCanInteract, block, unblock, list };
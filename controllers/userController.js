const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const Transaction = require('../models/Transaction'); // hədiyyə əməliyyatları
const Friendship = require('../models/Friendship'); // YENİ: dostluq vəziyyəti
const blockService = require('../services/blockService'); // bloklama
const progression = require('../services/progressionService'); // YENİ: izləyici nailiyyəti
const shopService = require('../services/shopService'); // YENİ: kosmetika
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // ReDoS/injection qarşısı
const cleanLine = (s) => String(s).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();

const PROFILE_FIELDS = 'username usernameLower bio avatarUrl clan followersCount followingCount totalGifted level xp seasonPoints rating duelWins battleWins battleLosses battleDraws tournamentWins equipped';

const publicProfile = (u) => ({ // başqasına göstərilən təhlükəsiz profil
  id: u._id, username: u.username, bio: u.bio || '', avatarUrl: u.avatarUrl || '',
  clan: u.clan && u.clan.name ? { id: u.clan._id, name: u.clan.name } : null,
  followersCount: u.followersCount, followingCount: u.followingCount, totalGifted: u.totalGifted,
  level: u.level, seasonPoints: u.seasonPoints, rating: u.rating ?? 1000, // YENİ: irəliləyiş
  stats: { duelWins: u.duelWins || 0, battleWins: u.battleWins || 0, battleLosses: u.battleLosses || 0, battleDraws: u.battleDraws || 0, tournamentWins: u.tournamentWins || 0 },
  cosmetics: shopService.cosmeticsOf(u), // YENİ: çərçivə, nişan, ad rəngi, titul
});

const LIST_LIMIT = 100;

const getMyProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('clan', 'name');
  res.json({ success: true, data: { ...publicProfile(user), balance: user.balance, role: user.role, xp: user.xp } });
});

const updateMyProfile = asyncHandler(async (req, res) => { // bio və profil şəkli
  const set = {};
  if (req.body.bio !== undefined) set.bio = cleanLine(req.body.bio);
  if (req.body.avatarUrl !== undefined) set.avatarUrl = req.body.avatarUrl;
  const user = await User.findByIdAndUpdate(req.user._id, { $set: set }, { new: true, runValidators: true }).populate('clan', 'name');
  res.json({ success: true, data: { ...publicProfile(user), balance: user.balance, role: user.role, xp: user.xp } });
});

async function loadVisible(viewerId, targetId) { // banlı / məni bloklayan profil görünmür
  const user = await User.findOne({ _id: targetId, isBanned: false }).populate('clan', 'name');
  if (!user) throw new ApiError(404, 'İstifadəçi tapılmadı');
  const isSelf = String(user._id) === String(viewerId);
  const rel = isSelf ? { blockedByMe: false, blockedMe: false } : await blockService.relation(viewerId, user._id);
  if (rel.blockedMe) throw new ApiError(404, 'İstifadəçi tapılmadı');
  return { user, isSelf, rel };
}

const getProfile = asyncHandler(async (req, res) => { // başqasının profili
  const { user, isSelf, rel } = await loadVisible(req.user._id, req.params.id);
  let followed = false;
  let friend = { status: 'none', requestId: null };
  if (!isSelf) {
    const [f, fr] = await Promise.all([
      User.exists({ _id: req.user._id, following: user._id }),
      Friendship.findOne({ pairKey: Friendship.makeKey(req.user._id, user._id) }).lean(),
    ]);
    followed = !!f;
    if (fr) {
      const status = fr.status === 'accepted' ? 'friends' : String(fr.requester) === String(req.user._id) ? 'outgoing' : 'incoming';
      friend = { status, requestId: fr.status === 'pending' ? fr._id : null };
    }
  }
  res.json({ success: true, data: { ...publicProfile(user), isSelf, blockedByMe: rel.blockedByMe, followed, friend } });
});

const search = asyncHandler(async (req, res) => { // istifadəçi və klan axtarışı
  const { q, type, limit } = req.valid.query;
  const term = (q || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const hasTerm = term.length > 0;
  const rx = hasTerm ? new RegExp(escapeRegex(term)) : null;
  const fetchSize = limit * 2;
  const rank = (lower) => (hasTerm && lower.startsWith(term) ? 0 : 1);

  const wantUsers = type === 'all' || type === 'users';
  const wantClans = type === 'all' || type === 'clans';

  const related = wantUsers ? await blockService.idsRelated(req.user._id) : [];
  const userFilter = { isBanned: false, _id: { $nin: [req.user._id, ...related] }, ...(hasTerm ? { usernameLower: rx } : {}) };
  const clanFilter = hasTerm ? { nameLower: rx } : {};

  const [users, clans, me] = await Promise.all([
    wantUsers
      ? User.find(userFilter).select(PROFILE_FIELDS)
        .sort(hasTerm ? {} : { followersCount: -1, createdAt: -1 })
        .limit(fetchSize).populate('clan', 'name').lean()
      : [],
    wantClans
      ? Clan.find(clanFilter).select('name nameLower memberCount leader logoUrl rating totalPoints')
        .sort(hasTerm ? {} : { memberCount: -1, createdAt: -1 })
        .limit(fetchSize).populate('leader', 'username').lean()
      : [],
    wantUsers ? User.findById(req.user._id).select('following').lean() : null,
  ]);

  const followingSet = new Set(((me && me.following) || []).map(String));
  const myClan = req.user.clan ? String(req.user.clan) : null;

  const userList = users
    .sort((a, b) => rank(a.usernameLower) - rank(b.usernameLower) || b.followersCount - a.followersCount)
    .slice(0, limit)
    .map((u) => ({ ...publicProfile(u), followed: followingSet.has(String(u._id)) }));

  const clanList = clans
    .sort((a, b) => rank(a.nameLower) - rank(b.nameLower) || b.memberCount - a.memberCount)
    .slice(0, limit)
    .map((c) => ({
      id: c._id, name: c.name, memberCount: c.memberCount, logoUrl: c.logoUrl || '', rating: c.rating ?? 1000,
      leader: c.leader && c.leader.username ? c.leader.username : null,
      joined: myClan === String(c._id),
    }));

  res.json({ success: true, data: { users: userList, clans: clanList } });
});

const toggleFollow = asyncHandler(async (req, res) => { // izlə / izləmədən çıx
  const me = req.user._id;
  const targetId = req.params.id;
  if (String(me) === targetId) throw new ApiError(400, 'Özünüzü izləyə bilməzsiniz');
  if (!(await User.exists({ _id: targetId, isBanned: false }))) throw new ApiError(404, 'İstifadəçi tapılmadı');
  await blockService.assertCanInteract(me, targetId);
  const added = await User.updateOne({ _id: me, following: { $ne: targetId } }, { $addToSet: { following: targetId }, $inc: { followingCount: 1 } });
  if (added.modifiedCount === 1) {
    await User.updateOne({ _id: targetId }, { $inc: { followersCount: 1 } });
    await progression.checkUser(targetId).catch((e) => console.error('⚠️ Nailiyyət yoxlaması:', e.message)); // YENİ: "Populyar" nailiyyəti
    return res.json({ success: true, data: { followed: true } });
  }
  const removed = await User.updateOne({ _id: me, following: targetId }, { $pull: { following: targetId }, $inc: { followingCount: -1 } });
  if (removed.modifiedCount === 1) await User.updateOne({ _id: targetId, followersCount: { $gt: 0 } }, { $inc: { followersCount: -1 } });
  res.json({ success: true, data: { followed: false } });
});

// ---------- Profil siyahıları ----------

const listShape = (u) => ({ id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, clan: u.clan && u.clan.name ? { id: u.clan._id, name: u.clan.name } : null, cosmetics: shopService.cosmeticsOf(u) });
const LIST_FIELDS = 'username avatarUrl clan level equipped';

async function followersOf(userId) {
  return User.find({ following: userId, isBanned: false }).select(LIST_FIELDS).sort({ createdAt: -1 }).limit(LIST_LIMIT).populate('clan', 'name').lean();
}

async function followingOf(userId) {
  const u = await User.findById(userId).select('following').lean();
  const ids = ((u && u.following) || []).slice(-LIST_LIMIT); // sonuncu 100
  const users = await User.find({ _id: { $in: ids }, isBanned: false }).select(LIST_FIELDS).populate('clan', 'name').lean();
  const order = new Map(ids.map((id, i) => [String(id), i]));
  return users.sort((a, b) => order.get(String(b._id)) - order.get(String(a._id))); // yenilər əvvəl
}

const myFollowers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: (await followersOf(req.user._id)).map(listShape) });
});

const myFollowing = asyncHandler(async (req, res) => {
  res.json({ success: true, data: (await followingOf(req.user._id)).map(listShape) });
});

const userFollowers = asyncHandler(async (req, res) => { // YENİ: başqasının izləyiciləri
  const { user } = await loadVisible(req.user._id, req.params.id);
  res.json({ success: true, data: (await followersOf(user._id)).map(listShape) });
});

const userFollowing = asyncHandler(async (req, res) => { // YENİ: başqasının izlədikləri
  const { user } = await loadVisible(req.user._id, req.params.id);
  res.json({ success: true, data: (await followingOf(user._id)).map(listShape) });
});

const myGifts = asyncHandler(async (req, res) => { // atdığım hədiyyələr
  const items = await Transaction.find({ user: req.user._id, type: 'gift' })
    .sort({ createdAt: -1 }).limit(LIST_LIMIT).populate('duel', 'nameA nameB kind').lean();
  res.json({
    success: true,
    data: items.map((t) => ({
      id: t._id, giftName: t.giftName, amount: t.amount, createdAt: t.createdAt,
      side: t.side || null,
      duelKind: t.duel ? t.duel.kind || 'city' : null,
      sideName: t.duel ? (t.side === 'A' ? t.duel.nameA : t.duel.nameB) : null,
    })),
  });
});

module.exports = { getMyProfile, updateMyProfile, getProfile, search, toggleFollow, myFollowers, myFollowing, userFollowers, userFollowing, myGifts };
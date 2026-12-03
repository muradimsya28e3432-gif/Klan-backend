const bcrypt = require('bcryptjs'); // şifrə
const mongoose = require('mongoose'); // ID
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const Transaction = require('../models/Transaction'); // hədiyyə əməliyyatları
const Duel = require('../models/Duel'); // gedən şəhər duelləri
const env = require('../config/env'); // şəhər dəyişmə müddəti
const Friendship = require('../models/Friendship'); // dostluq vəziyyəti
const blockService = require('../services/blockService'); // bloklama
const progression = require('../services/progressionService'); // izləyici nailiyyəti
const shopService = require('../services/shopService'); // kosmetika
const idService = require('../services/idService'); // ID ilə axtarış
const privacyService = require('../services/privacyService'); // parametrlər
const socket = require('../services/socket'); // bütün cihazlardan çıxış
const sessionService = require('../services/sessionService'); // cihazlar / sessiyalar
const notificationService = require('../services/notificationService'); // təhlükəsizlik bildirişi
const { canonical } = require('../utils/cities'); // şəhər
const { signToken } = require('../utils/token'); // yeni token
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // ReDoS/injection qarşısı
const cleanLine = (s) => String(s).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();

const PROFILE_FIELDS = 'publicId username usernameLower bio avatarUrl country city clan clanRole clanJoinedAt followersCount followingCount friendsCount postsCount totalGifted giftsReceived level xp seasonPoints rating duelWins battleWins battleLosses battleDraws tournamentWins winStreak bestWinStreak equipped settings';

const clanRoleOf = (u) => (u.clan && u.clan.leader && String(u.clan.leader) === String(u._id) ? 'leader' : u.clanRole || (u.clan ? 'member' : null));

const publicProfile = (u, isSelf = false) => { // başqasına göstərilən təhlükəsiz profil
  const showLocation = isSelf || privacyService.settingsOf(u).showLocation;
  const battles = (u.battleWins || 0) + (u.battleLosses || 0) + (u.battleDraws || 0);
  return {
    id: u._id, publicId: u.publicId || null, username: u.username, bio: u.bio || '', avatarUrl: u.avatarUrl || '',
    country: showLocation ? u.country || '' : '', city: showLocation ? u.city || '' : '', locationHidden: !showLocation,
    clan: u.clan && u.clan.name ? { id: u.clan._id, name: u.clan.name, role: clanRoleOf(u), joinedAt: u.clanJoinedAt || null } : null,
    followersCount: u.followersCount, followingCount: u.followingCount, friendsCount: u.friendsCount || 0, postsCount: u.postsCount || 0,
    totalGifted: u.totalGifted, giftsReceived: u.giftsReceived || 0,
    level: u.level, seasonPoints: u.seasonPoints, rating: u.rating ?? 1000,
    stats: {
      duelWins: u.duelWins || 0, battleWins: u.battleWins || 0, battleLosses: u.battleLosses || 0, battleDraws: u.battleDraws || 0, tournamentWins: u.tournamentWins || 0,
      battles, winRate: battles ? Math.round(((u.battleWins || 0) / battles) * 100) : 0, winStreak: u.winStreak || 0, bestWinStreak: u.bestWinStreak || 0,
    },
    cosmetics: shopService.cosmeticsOf(u),
  };
};

// YENİ (PDF §10 "Axtarış"): dostluq vəziyyəti + məxfiliyə görə icazəli hərəkətlər (frontend düymələri buna görə göstərir)
const friendStatusOf = (fr, me) => {
  if (!fr) return { status: 'none', requestId: null };
  const status = fr.status === 'accepted' ? 'friends' : String(fr.requester) === String(me) ? 'outgoing' : 'incoming';
  return { status, requestId: fr.status === 'pending' ? fr._id : null };
};
const actionsFor = (u, friend, followed) => {
  const s = privacyService.settingsOf(u);
  const can = (key) => s[key] === 'everyone' || (s[key] === 'friends' && friend.status === 'friends');
  return {
    followed, friend,
    canFollow: true, canFriendRequest: friend.status === 'none',
    canMessage: can('privateMessages'), canChallenge: can('battleChallenges'), canGift: can('userGifts'),
  };
};

const LIST_LIMIT = 100;

const DAY_MS = 24 * 3600 * 1000;
const cityLockedUntil = (u) => (u.city && u.cityChangedAt && env.CITY_CHANGE_DAYS > 0 ? new Date(new Date(u.cityChangedAt).getTime() + env.CITY_CHANGE_DAYS * DAY_MS) : null);

const ownProfile = (user) => {
  const until = cityLockedUntil(user);
  return {
    ...publicProfile(user, true), balance: user.balance, role: user.role, xp: user.xp, settings: privacyService.settingsOf(user),
    notify: notificationService.settingsOf(user),
    security: { emailVerified: !!user.emailVerified, phoneVerified: !!user.phoneVerified, twoFactorEnabled: !!user.twoFactorEnabled },
    cityChangeableAt: until && until > new Date() ? until : null,
  };
};

async function assertCityChangeAllowed(userId) { // şəhər təmsilçiliyi pozulmasın
  const cur = await User.findById(userId).select('city cityChangedAt').lean();
  const until = cityLockedUntil(cur);
  if (until && until > new Date()) throw new ApiError(429, `Şəhəri ${until.toISOString().slice(0, 10)} tarixindən sonra dəyişə bilərsiniz`);
  const live = await Duel.find({ kind: { $in: ['city', null] }, status: { $in: ['active', 'review', 'disputed', 'settling'] } }).select('_id').limit(20).lean();
  if (live.length && (await Transaction.exists({ user: userId, type: 'gift', duel: { $in: live.map((d) => d._id) } }))) {
    throw new ApiError(409, 'Gedən şəhər duelində şəhərinizi təmsil edirsiniz, duel bitəndən sonra dəyişə bilərsiniz');
  }
  return cur;
}

const getMyProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('clan', 'name leader');
  if (!user.publicId) user.publicId = await idService.ensureUserPublicId(user._id);
  res.json({ success: true, data: ownProfile(user) });
});

const updateMyProfile = asyncHandler(async (req, res) => { // bio, şəkil, ölkə, şəhər
  const set = {};
  if (req.body.country !== undefined) set.country = String(req.body.country).toUpperCase();
  if (req.body.bio !== undefined) set.bio = cleanLine(req.body.bio);
  if (req.body.avatarUrl !== undefined) set.avatarUrl = req.body.avatarUrl;
  if (req.body.city !== undefined) {
    const next = req.body.city === '' ? '' : canonical(req.body.city);
    if (next === null) throw new ApiError(400, 'Şəhər siyahıda yoxdur');
    if (next !== (req.user.city || '')) { // şəhər dəyişirsə — müddət və gedən duel yoxlaması
      const cur = await assertCityChangeAllowed(req.user._id);
      set.city = next;
      if (cur.city) set.cityChangedAt = new Date(); // ilk seçim sayılmır
    }
  }
  const user = await User.findByIdAndUpdate(req.user._id, { $set: set }, { new: true, runValidators: true }).populate('clan', 'name leader');
  res.json({ success: true, data: ownProfile(user) });
});

// ---------- parametrlər ----------

const getSettings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: privacyService.settingsOf(req.user) });
});

const updateSettings = asyncHandler(async (req, res) => { // məxfilik
  const set = {};
  for (const [k, v] of Object.entries(req.body)) set[`settings.${k}`] = v;
  const user = await User.findByIdAndUpdate(req.user._id, { $set: set }, { new: true, runValidators: true }).select('settings');
  res.json({ success: true, data: privacyService.settingsOf(user) });
});

const changePassword = asyncHandler(async (req, res) => { // köhnə şifrə + yeni şifrə; digər cihazlar çıxarılır
  const user = await User.findById(req.user._id).select('+passwordHash tokenVersion');
  if (!(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) throw new ApiError(400, 'Cari şifrə yanlışdır');
  if (req.body.currentPassword === req.body.newPassword) throw new ApiError(400, 'Yeni şifrə köhnəsindən fərqli olmalıdır');
  const passwordHash = await bcrypt.hash(req.body.newPassword, 12);
  const fresh = await User.findByIdAndUpdate(user._id, { $set: { passwordHash, failedLogins: 0, lockUntil: null }, $inc: { tokenVersion: 1 } }, { new: true }).select('tokenVersion');
  socket.disconnectUser(String(user._id));
  await sessionService.revokeAll(user._id);
  const { sid } = await sessionService.create(fresh, req);
  notificationService.notify(user._id, { category: 'security', type: 'password_changed', title: 'Şifrəniz dəyişdirildi', body: 'Siz etməmisinizsə dərhal dəstəyə müraciət edin.' }).catch(() => {});
  res.json({ success: true, data: { token: signToken(fresh, { sid }) } });
});

const logoutAll = asyncHandler(async (req, res) => { // bütün cihazlardan çıx
  const fresh = await User.findByIdAndUpdate(req.user._id, { $inc: { tokenVersion: 1 } }, { new: true }).select('tokenVersion');
  socket.disconnectUser(String(req.user._id));
  await sessionService.revokeAll(req.user._id);
  const { sid } = await sessionService.create(fresh, req);
  res.json({ success: true, data: { token: signToken(fresh, { sid }) } });
});

// ---------- Profil ----------

async function loadVisible(viewerId, targetId) { // banlı / məni bloklayan profil görünmür
  const user = await User.findOne({ _id: targetId, isBanned: false }).populate('clan', 'name leader');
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
    friend = friendStatusOf(fr, req.user._id);
  }
  const s = privacyService.settingsOf(user);
  const can = (key) => isSelf || s[key] === 'everyone' || (s[key] === 'friends' && friend.status === 'friends');
  res.json({ success: true, data: {
    ...publicProfile(user, isSelf), isSelf, blockedByMe: rel.blockedByMe, followed, friend,
    permissions: {
      message: can('privateMessages'), challenge: can('battleChallenges'), gift: can('userGifts'), viewGifts: isSelf || s.showGiftCollection,
      viewFriends: can('showFriends'), viewAchievements: isSelf || s.showAchievements,
    },
  } });
});

const getByPublicId = asyncHandler(async (req, res) => { // ID ilə profil (U...) və ya klan (K...)
  const code = req.params.code.toUpperCase();
  if (idService.USER_ID_RE.test(code)) {
    const u = await User.findOne({ publicId: code, isBanned: false }).select('_id').lean();
    if (!u) throw new ApiError(404, 'Tapılmadı');
    const { user } = await loadVisible(req.user._id, u._id);
    return res.json({ success: true, data: { type: 'user', id: user._id } });
  }
  if (idService.CLAN_ID_RE.test(code)) {
    const c = await Clan.findOne({ publicId: code }).select('_id').lean();
    if (!c) throw new ApiError(404, 'Tapılmadı');
    return res.json({ success: true, data: { type: 'clan', id: c._id } });
  }
  throw new ApiError(400, 'ID formatı yanlışdır');
});

const search = asyncHandler(async (req, res) => { // istifadəçi və klan axtarışı: ad, görünən ID (U.../K...) və ya daxili ID
  const { q, type, limit } = req.valid.query;
  const term = (q || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const hasTerm = term.length > 0;
  const upper = term.toUpperCase();
  const isUserCode = idService.USER_ID_RE.test(upper);
  const isClanCode = idService.CLAN_ID_RE.test(upper);
  const isObjectId = /^[a-f0-9]{24}$/.test(term);
  const byId = isUserCode || isClanCode || isObjectId;
  const rx = hasTerm && !byId ? new RegExp(escapeRegex(term)) : null;
  const fetchSize = limit * 2;
  const rank = (lower) => (hasTerm && lower.startsWith(term) ? 0 : 1);

  const wantUsers = (type === 'all' || type === 'users') && !isClanCode;
  const wantClans = (type === 'all' || type === 'clans') && !isUserCode;

  const related = wantUsers ? await blockService.idsRelated(req.user._id) : [];
  const userMatch = isUserCode ? { publicId: upper }
    : isObjectId ? { _id: new mongoose.Types.ObjectId(term) }
      : { 'settings.showInSearch': { $ne: false }, ...(rx ? { usernameLower: rx } : {}) }; // gizli profillər yalnız ID ilə tapılır
  const userFilter = { isBanned: false, $and: [{ _id: { $nin: [req.user._id, ...related] } }, userMatch] };
  const clanFilter = isClanCode ? { publicId: upper } : isObjectId ? { _id: new mongoose.Types.ObjectId(term) } : rx ? { nameLower: rx } : {};

  const [users, clans, me] = await Promise.all([
    wantUsers
      ? User.find(userFilter).select(PROFILE_FIELDS)
        .sort(hasTerm ? {} : { followersCount: -1, createdAt: -1 })
        .limit(fetchSize).populate('clan', 'name leader').lean()
      : [],
    wantClans
      ? Clan.find(clanFilter).select('publicId name nameLower memberCount leader logoUrl rating totalPoints joinPolicy')
        .sort(hasTerm ? {} : { memberCount: -1, createdAt: -1 })
        .limit(fetchSize).populate('leader', 'username').lean()
      : [],
    wantUsers ? User.findById(req.user._id).select('following').lean() : null,
  ]);

  const followingSet = new Set(((me && me.following) || []).map(String));
  const myClan = req.user.clan ? String(req.user.clan) : null;

  const picked = users
    .sort((a, b) => rank(a.usernameLower) - rank(b.usernameLower) || b.followersCount - a.followersCount)
    .slice(0, limit);
  const friendships = picked.length // YENİ: bir sorğuda bütün nəticələrin dostluq vəziyyəti
    ? await Friendship.find({ pairKey: { $in: picked.map((u) => Friendship.makeKey(req.user._id, u._id)) } }).select('pairKey requester status').lean()
    : [];
  const frByKey = new Map(friendships.map((f) => [f.pairKey, f]));

  const userList = picked.map((u) => {
    const followed = followingSet.has(String(u._id));
    const friend = friendStatusOf(frByKey.get(Friendship.makeKey(req.user._id, u._id)), req.user._id);
    return { ...publicProfile(u), followed, actions: actionsFor(u, friend, followed) };
  });

  const clanList = clans
    .sort((a, b) => rank(a.nameLower) - rank(b.nameLower) || b.memberCount - a.memberCount)
    .slice(0, limit)
    .map((c) => ({
      id: c._id, publicId: c.publicId || null, name: c.name, memberCount: c.memberCount, logoUrl: c.logoUrl || '', rating: c.rating ?? 1000,
      leader: c.leader && c.leader.username ? c.leader.username : null,
      joined: myClan === String(c._id),
      joinPolicy: c.joinPolicy || 'request', // YENİ: "Qoşul / Müraciət et / Yalnız kodla" düyməsi üçün
    }));

  res.json({ success: true, data: { users: userList, clans: clanList, matchedBy: byId ? 'id' : hasTerm ? 'name' : 'all' } });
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
    await progression.checkUser(targetId).catch((e) => console.error('⚠️ Nailiyyət yoxlaması:', e.message));
    socket.emitToUser(String(targetId), 'user:followed', { userId: me, username: req.user.username });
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
  const ids = ((u && u.following) || []).slice(-LIST_LIMIT);
  const users = await User.find({ _id: { $in: ids }, isBanned: false }).select(LIST_FIELDS).populate('clan', 'name').lean();
  const order = new Map(ids.map((id, i) => [String(id), i]));
  return users.sort((a, b) => order.get(String(b._id)) - order.get(String(a._id)));
}

const myFollowers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: (await followersOf(req.user._id)).map(listShape) });
});

const myFollowing = asyncHandler(async (req, res) => {
  res.json({ success: true, data: (await followingOf(req.user._id)).map(listShape) });
});

const userFollowers = asyncHandler(async (req, res) => {
  const { user } = await loadVisible(req.user._id, req.params.id);
  res.json({ success: true, data: (await followersOf(user._id)).map(listShape) });
});

const userFollowing = asyncHandler(async (req, res) => {
  const { user } = await loadVisible(req.user._id, req.params.id);
  res.json({ success: true, data: (await followingOf(user._id)).map(listShape) });
});

const myGifts = asyncHandler(async (req, res) => { // döyüşlərə atdığım hədiyyələr (köhnə marşrut; tam tarixçə: /api/gifts/sent)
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

// ---------- başqasının dost siyahısı və nailiyyətləri (məxfilik nəzərə alınır) ----------

const userFriends = asyncHandler(async (req, res) => {
  const { user, isSelf } = await loadVisible(req.user._id, req.params.id);
  const s = privacyService.settingsOf(user);
  if (!isSelf && !(await privacyService.canSeeAudience(req.user._id, user._id, s.showFriends))) throw new ApiError(403, 'Bu istifadəçinin dost siyahısı gizlidir');
  const uid = String(user._id);
  const items = await Friendship.find({ status: 'accepted', $or: [{ requester: uid }, { recipient: uid }] }).sort({ updatedAt: -1 }).limit(LIST_LIMIT).select('requester recipient').lean();
  const ids = items.map((f) => (String(f.requester) === uid ? f.recipient : f.requester));
  const related = new Set((await blockService.idsRelated(req.user._id)).map(String));
  const users = await User.find({ _id: { $in: ids.filter((id) => !related.has(String(id))) }, isBanned: false }).select(LIST_FIELDS).populate('clan', 'name').lean();
  res.json({ success: true, data: users.map(listShape) });
});

const userAchievements = asyncHandler(async (req, res) => {
  const { user, isSelf } = await loadVisible(req.user._id, req.params.id);
  if (!isSelf && !privacyService.settingsOf(user).showAchievements) throw new ApiError(403, 'Bu istifadəçinin nailiyyətləri gizlidir');
  res.json({ success: true, data: await progression.achievementsOf(user._id) });
});

module.exports = {
  userFriends, userAchievements,
  getMyProfile, updateMyProfile, getSettings, updateSettings, changePassword, logoutAll,
  getProfile, getByPublicId, search, toggleFollow, myFollowers, myFollowing, userFollowers, userFollowing, myGifts,
};
const env = require('../config/env'); // CLIENT_URL (dəvət linki üçün)
const Clan = require('../models/Clan'); // klan
const User = require('../models/User'); // istifadəçi
const ClanRequest = require('../models/ClanRequest'); // qoşulma istəkləri
const ClanAnnouncement = require('../models/ClanAnnouncement'); // elanlar
const ClanHistory = require('../models/ClanHistory'); // tarixçə
const Duel = require('../models/Duel'); // YENİ: klan döyüşləri
const Tournament = require('../models/Tournament'); // YENİ: klan turnirləri
const duelService = require('../services/duelService'); // YENİ: döyüş formatı
const shopService = require('../services/shopService'); // YENİ: üzvlərin kosmetikası
const clanService = require('../services/clanService'); // klan məntiqi
const socket = require('../services/socket'); // real vaxt bildirişi
const { CLAN_ACHIEVEMENTS } = require('../utils/clanAchievements'); // nailiyyət kataloqu
const { RANK, LIMITS, roleOf, can, outranks, permissionsOf } = require('../utils/clanPerms'); // rollar
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const MAX_MEMBERS = 500; // klanda maksimum üzv
const TAKEN_MSG = 'Oyunçu artıq başqa klandadır'; // accept zamanı yarış vəziyyəti mesajı
const PLAYED = { $or: [{ wins: { $gt: 0 } }, { losses: { $gt: 0 } }, { draws: { $gt: 0 } }] }; // ən az 1 döyüş keçirən klanlar
const clanBattleFilter = (clanId) => ({ kind: 'clan', $or: [{ refA: clanId }, { refB: clanId }] }); // klanın iştirak etdiyi döyüşlər

const trophyDTO = (t) => ({ // YENİ: mövsüm və turnir kuboku ayrılır
  kind: t.kind || 'season', season: t.season ?? null, tournament: t.tournament || null, place: t.place, name: t.name, earnedAt: t.earnedAt,
});

const battleDTO = (d, clanId) => { // klanın baxışından döyüş
  const side = String(d.refA) === String(clanId) ? 'A' : 'B';
  const result = d.status !== 'finished' ? null : d.winner === 'draw' ? 'draw' : d.winner === side ? 'win' : 'loss';
  return { ...duelService.toDTO(d), mySide: side, opponent: side === 'A' ? d.nameB : d.nameA, result, ratingDelta: side === 'A' ? d.ratingDeltaA ?? null : d.ratingDeltaB ?? null };
};

const toDTO = (c) => ({ // siyahı formatı (köhnə sahələr saxlanılıb)
  id: c._id, publicId: c.publicId || null, name: c.name, memberCount: c.memberCount,
  leader: c.leader && c.leader.username ? c.leader.username : null,
  logoUrl: c.logoUrl || '', description: c.description || '', joinPolicy: c.joinPolicy || 'request',
  level: clanService.clanLevel(c.totalPoints || 0),
  cosmetics: shopService.clanCosmeticsOf(c), // YENİ: klan çərçivəsi, banneri, nişanı, rəngi
});

const inviteLink = (code) => (env.CLIENT_URL ? `${env.CLIENT_URL}/klans?invite=${code}` : null); // dəvət linki

const loadMyClan = async (req) => { // mənim klanım + rolum
  if (!req.user.clan) throw new ApiError(403, 'Klanda deyilsiniz');
  const clan = await Clan.findById(req.user.clan);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  return { clan, role: roleOf(clan, req.user) };
};
const need = (role, perm) => { if (!can(role, perm)) throw new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur'); };

async function addMember(clan, userId) { // atomik üzv əlavə etmə (yer ayır + istifadəçini yaz + digər istəkləri bağla)
  if (!(await User.exists({ _id: userId, isBanned: false }))) throw new ApiError(404, 'İstifadəçi tapılmadı'); // bloklanmış oyunçu qəbul olunmur
  const reserved = await Clan.findOneAndUpdate({ _id: clan._id, memberCount: { $lt: MAX_MEMBERS } }, { $inc: { memberCount: 1 } }, { new: true });
  if (!reserved) throw new ApiError(409, 'Klan doludur');
  const claimed = await User.findOneAndUpdate({ _id: userId, clan: null }, { $set: { clan: clan._id, clanRole: 'member', clanJoinedAt: new Date() } });
  if (!claimed) { // arada başqa klana girib
    await Clan.updateOne({ _id: clan._id }, { $inc: { memberCount: -1 } });
    throw new ApiError(409, TAKEN_MSG);
  }
  await ClanRequest.updateMany({ user: userId, status: 'pending' }, { $set: { status: 'rejected' } });
  socket.joinClanRoom(String(userId), String(clan._id)); // canlı klan otağına qoş
  return reserved;
}

async function notifyManagers(clan, event, data) { // lider + köməkçi + zabitlərə canlı bildiriş
  const staff = await User.find({ clan: clan._id, clanRole: { $in: ['deputy', 'officer'] } }).select('_id').lean();
  new Set([String(clan.leader), ...staff.map((u) => String(u._id))]).forEach((id) => socket.emitToUser(id, event, data));
}

async function buildProfile(clan, viewer) { // tam klan profili (üst hissə, statistika, nişanlar, alt bölmələr)
  await clanService.ensurePublicId(clan);
  const owned = await clanService.checkAchievements(clan);
  const isMember = !!viewer.clan && String(viewer.clan) === String(clan._id);
  const role = isMember ? roleOf(clan, viewer) : null;
  const perms = role ? permissionsOf(role) : {};
  const games = (clan.wins || 0) + (clan.losses || 0) + (clan.draws || 0);
  const rating = clan.rating ?? 1000;
  const [rank, totalRank, ratingRank, leader, pending, topUsers, recent, activeBattles, pendingBattles, tournamentsNow] = await Promise.all([
    Clan.countDocuments({ points: { $gt: clan.points } }), // mövsüm yeri
    Clan.countDocuments({ totalPoints: { $gt: clan.totalPoints } }), // ümumi yer
    games ? Clan.countDocuments({ ...PLAYED, rating: { $gt: rating } }) : null, // YENİ: reytinq yeri (yalnız döyüş keçirənlər arasında)
    User.findById(clan.leader).select('username avatarUrl').lean(),
    !viewer.clan ? ClanRequest.exists({ clan: clan._id, user: viewer._id, status: 'pending' }) : null, // yalnız klansız oyunçu üçün
    User.find({ clan: clan._id, isBanned: false }).sort({ seasonPoints: -1 }).limit(5).select('username avatarUrl level seasonPoints clanRole equipped').lean(), // ən yaxşı 5 üzv
    ClanHistory.find({ clan: clan._id }).sort({ createdAt: -1 }).limit(5).lean(), // son 5 hadisə
    Duel.countDocuments({ ...clanBattleFilter(clan._id), status: { $in: duelService.LIVE } }), // gedən döyüşlər (nəticəsi təsdiq gözləyənlər daxil)
    isMember ? Duel.countDocuments({ ...clanBattleFilter(clan._id), status: 'pending', expiresAt: { $gt: new Date() } }) : 0, // YENİ: gözləyən çağırışlar (yalnız üzvlər)
    Tournament.countDocuments({ kind: 'clan', status: { $in: ['registration', 'running'] }, 'participants.ref': clan._id }), // YENİ: aktiv turnirlər
  ]);
  const level = clanService.clanLevel(clan.totalPoints);
  const trophies = (clan.trophies || []).map(trophyDTO);
  const inviteValid = clan.inviteCode && (!clan.inviteExpiresAt || clan.inviteExpiresAt > new Date());
  const canJoin = !viewer.clan && !pending && clan.joinPolicy !== 'closed' && clan.memberCount < MAX_MEMBERS && viewer.level >= clan.minLevel;
  return {
    // ---------- Üst hissə ----------
    id: clan._id, publicId: clan.publicId, name: clan.name, description: clan.description, rules: clan.rules,
    logoUrl: clan.logoUrl, coverUrl: clan.coverUrl, joinPolicy: clan.joinPolicy, minLevel: clan.minLevel,
    leader: leader ? leader.username : null, leaderId: clan.leader, leaderAvatarUrl: leader ? leader.avatarUrl || '' : '', createdAt: clan.createdAt,
    memberCount: clan.memberCount, maxMembers: MAX_MEMBERS,
    joinButton: { // YENİ: qoşulma düyməsinin vəziyyəti
      visible: !isMember,
      action: isMember ? null : clan.joinPolicy === 'open' ? 'join' : clan.joinPolicy === 'request' ? 'request' : 'code',
      enabled: canJoin || (!viewer.clan && clan.joinPolicy === 'closed'),
      reason: isMember ? null : viewer.clan ? 'Artıq başqa klandasınız' : pending ? 'Müraciətiniz gözləyir'
        : clan.memberCount >= MAX_MEMBERS ? 'Klan doludur' : viewer.level < clan.minLevel ? `Ən az ${clan.minLevel}-ci səviyyə lazımdır`
          : clan.joinPolicy === 'closed' ? 'Yalnız dəvət kodu ilə' : null,
    },
    // ---------- Statistika ----------
    level, levelFrom: clanService.pointsForLevel(level), levelTo: clanService.pointsForLevel(level + 1), // proqres zolağı üçün
    stats: {
      points: clan.points, totalPoints: clan.totalPoints, rank: rank + 1, totalRank: totalRank + 1,
      rating, ratingRank: ratingRank === null ? null : ratingRank + 1, // YENİ: Elo reytinqi və yeri
      wins: clan.wins, losses: clan.losses, draws: clan.draws, games, winRate: games ? Math.round((clan.wins / games) * 100) : 0,
      winStreak: clan.winStreak || 0, bestWinStreak: clan.bestWinStreak || 0, // YENİ: ardıcıl qələbə seriyası
    },
    fund: { total: clan.fundTotal || 0, gifts: clan.fundGifts || 0 }, // YENİ: klan fondu (ətraflı: GET /api/gifts/clans/:id/fund)
    cosmetics: shopService.clanCosmeticsOf(clan), // YENİ: klanın vizual əşyaları
    // ---------- Nişanlar ----------
    badges: { // YENİ
      level,
      seasonTrophies: trophies.filter((t) => t.kind === 'season').length,
      tournamentTrophies: trophies.filter((t) => t.kind === 'tournament').length,
      championships: trophies.filter((t) => t.place === 1).length,
      achievementsUnlocked: owned.length, achievementsTotal: CLAN_ACHIEVEMENTS.length,
    },
    trophies,
    achievements: CLAN_ACHIEVEMENTS.map((a) => ({ code: a.code, name: a.name, description: a.description, unlocked: owned.includes(a.code) })),
    // ---------- Alt bölmələr üçün qısa məlumat ----------
    topMembers: topUsers.map((u) => ({ id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, role: roleOf(clan, u), points: u.seasonPoints, cosmetics: shopService.cosmeticsOf(u) })),
    recentHistory: recent.map((h) => ({ id: h._id, type: h.type, title: h.title, result: h.result, points: h.points, createdAt: h.createdAt })),
    sections: { // YENİ: Üzvlər / Döyüşlər / Turnirlər / Çat / Tarixçə / Parametrlər
      members: { count: clan.memberCount },
      battles: { active: activeBattles, pending: pendingBattles },
      tournaments: { active: tournamentsNow },
      chat: { available: isMember },
      history: { available: true },
      settings: { available: !!perms.editSettings },
    },
    viewer: {
      isMember, role, permissions: perms, pending: !!pending, canJoin,
      invite: perms.invite && inviteValid ? { code: clan.inviteCode, link: inviteLink(clan.inviteCode), expiresAt: clan.inviteExpiresAt || null } : null, // yalnız səlahiyyətlilər görür
    },
  };
}

// ---------- Əsas əməliyyatlar ----------

const list = asyncHandler(async (req, res) => { // klanlar siyahısı
  const { page, limit } = req.valid.query;
  const clans = await Clan.find().sort({ memberCount: -1 }).skip((page - 1) * limit).limit(limit).populate('leader', 'username');
  res.json({ success: true, data: clans.map(toDTO) });
});

const getOne = asyncHandler(async (req, res) => { // bir klan (qısa)
  const clan = await Clan.findById(req.params.id).populate('leader', 'username');
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  res.json({ success: true, data: toDTO(clan) });
});

const getProfile = asyncHandler(async (req, res) => { // tam klan profili
  const clan = await Clan.findById(req.params.id);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  res.json({ success: true, data: await buildProfile(clan, req.user) });
});

const myClan = asyncHandler(async (req, res) => { // mənim klanımın profili (klan yoxdursa null)
  if (!req.user.clan) return res.json({ success: true, data: null });
  const clan = await Clan.findById(req.user.clan);
  if (!clan) return res.json({ success: true, data: null });
  res.json({ success: true, data: await buildProfile(clan, req.user) });
});

const create = asyncHandler(async (req, res) => { // klan yarat
  if (req.user.clan) throw new ApiError(409, 'Artıq klandasınız');
  let clan;
  try {
    clan = await Clan.create({ name: req.body.name, leader: req.user._id });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu klan adı artıq mövcuddur');
    throw e;
  }
  const claimed = await User.findOneAndUpdate({ _id: req.user._id, clan: null }, { $set: { clan: clan._id, clanRole: 'leader', clanJoinedAt: new Date() } });
  if (!claimed) {
    await Clan.deleteOne({ _id: clan._id });
    throw new ApiError(409, 'Artıq klandasınız');
  }
  await clanService.ensurePublicId(clan); // unikal ID
  socket.joinClanRoom(String(req.user._id), String(clan._id));
  res.status(201).json({ success: true, data: toDTO(clan) });
});

const updateSettings = asyncHandler(async (req, res) => { // klan parametrləri (yalnız lider)
  const { clan, role } = await loadMyClan(req);
  need(role, 'editSettings');
  const allowed = ['name', 'description', 'rules', 'logoUrl', 'coverUrl', 'joinPolicy', 'minLevel']; // YENİ: ad da dəyişə bilər
  for (const k of allowed) if (req.body[k] !== undefined) clan[k] = req.body[k];
  try {
    await clan.save(); // save: nameLower avtomatik yenilənir (pre-validate)
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu klan adı artıq mövcuddur');
    throw e;
  }
  const fresh = await Clan.findById(clan._id);
  socket.emitToClan(String(clan._id), 'clan:updated', { clanId: clan._id });
  res.json({ success: true, data: await buildProfile(fresh, req.user) });
});

// ---------- Qoşulma ----------

const join = asyncHandler(async (req, res) => { // açıq klan: dərhal; müraciətli klan: istək; qapalı: yalnız kodla
  if (req.user.clan) throw new ApiError(409, 'Artıq klandasınız');
  const clan = await Clan.findById(req.params.id);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  if (clan.joinPolicy === 'closed') throw new ApiError(403, 'Bu klan yalnız dəvət kodu ilə üzv qəbul edir');
  if (req.user.level < clan.minLevel) throw new ApiError(403, `Bu klana qoşulmaq üçün ən az ${clan.minLevel}-ci səviyyə lazımdır`);
  if (clan.memberCount >= MAX_MEMBERS) throw new ApiError(409, 'Klan doludur');

  if (clan.joinPolicy === 'open') { // dərhal qoşul
    const updated = await addMember(clan, req.user._id);
    socket.emitToClan(String(clan._id), 'clan:member-joined', { userId: req.user._id, username: req.user.username });
    return res.json({ success: true, data: { joined: true, clan: toDTO(updated) } });
  }

  let request;
  try {
    request = await ClanRequest.create({ clan: clan._id, user: req.user._id, username: req.user.username });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu klana artıq istək göndərmisiniz');
    throw e;
  }
  await notifyManagers(clan, 'clan:request', { // səlahiyyətlilərə canlı bildiriş
    id: request._id, clanId: clan._id, clanName: clan.name, userId: req.user._id, username: req.user.username, createdAt: request.createdAt,
  });
  res.status(201).json({ success: true, data: { requestId: request._id, status: 'pending' } });
});

const joinByCode = asyncHandler(async (req, res) => { // dəvət kodu ilə qoşul (qapalı klanlara da)
  if (req.user.clan) throw new ApiError(409, 'Artıq klandasınız');
  const clan = await Clan.findOne({ inviteCode: req.body.code.toUpperCase() });
  if (!clan || (clan.inviteExpiresAt && clan.inviteExpiresAt < new Date())) throw new ApiError(404, 'Dəvət kodu yanlışdır və ya vaxtı bitib');
  const updated = await addMember(clan, req.user._id);
  socket.emitToClan(String(clan._id), 'clan:member-joined', { userId: req.user._id, username: req.user.username });
  res.json({ success: true, data: { joined: true, clan: toDTO(updated) } });
});

const previewInvite = asyncHandler(async (req, res) => { // dəvət linkinə klik: qoşulmazdan əvvəl klanı göstər
  const clan = await Clan.findOne({ inviteCode: String(req.params.code).toUpperCase() }).populate('leader', 'username');
  if (!clan || (clan.inviteExpiresAt && clan.inviteExpiresAt < new Date())) throw new ApiError(404, 'Dəvət kodu yanlışdır və ya vaxtı bitib');
  res.json({ success: true, data: { ...toDTO(clan), coverUrl: clan.coverUrl || '', rules: clan.rules || '', minLevel: clan.minLevel, full: clan.memberCount >= MAX_MEMBERS } });
});

const createInvite = asyncHandler(async (req, res) => { // dəvət kodu yarat / yenilə
  const { clan, role } = await loadMyClan(req);
  need(role, 'invite');
  const days = req.body.expiresInDays === undefined ? 7 : req.body.expiresInDays; // null = müddətsiz
  const expiresAt = days ? new Date(Date.now() + days * 86400000) : null;
  for (let i = 0; i < 5; i += 1) {
    const code = clanService.genCode(8);
    try {
      await Clan.updateOne({ _id: clan._id }, expiresAt ? { $set: { inviteCode: code, inviteExpiresAt: expiresAt } } : { $set: { inviteCode: code }, $unset: { inviteExpiresAt: 1 } });
      return res.json({ success: true, data: { code, link: inviteLink(code), expiresAt } });
    } catch (e) {
      if (e.code !== 11000) throw e; // təkrar kod olarsa yenidən
    }
  }
  throw new ApiError(500, 'Kod yaradıla bilmədi, yenidən cəhd edin');
});

const revokeInvite = asyncHandler(async (req, res) => { // dəvət kodunu ləğv et
  const { clan, role } = await loadMyClan(req);
  need(role, 'invite');
  await Clan.updateOne({ _id: clan._id }, { $unset: { inviteCode: 1, inviteExpiresAt: 1 } });
  res.json({ success: true, data: { revoked: true } });
});

// ---------- Müraciətlər ----------

const incomingRequests = asyncHandler(async (req, res) => { // klanın gözləyən istəkləri (lider/köməkçi/zabit görür)
  if (!req.user.clan) return res.json({ success: true, data: [] });
  const clan = await Clan.findById(req.user.clan);
  if (!clan || !can(roleOf(clan, req.user), 'manageRequests')) return res.json({ success: true, data: [] });
  const items = await ClanRequest.find({ clan: clan._id, status: 'pending' }).sort({ createdAt: -1 }).limit(50).lean();
  res.json({ success: true, data: items.map((r) => ({ id: r._id, userId: r.user, username: r.username, clanName: clan.name, createdAt: r.createdAt })) });
});

const myRequests = asyncHandler(async (req, res) => { // mənim göndərdiyim istəklər
  const items = await ClanRequest.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(20).populate('clan', 'name').lean();
  res.json({ success: true, data: items.map((r) => ({ id: r._id, clanName: r.clan ? r.clan.name : null, status: r.status, message: r.status === 'rejected' ? 'Klan sahibi tərəfindən qəbul edilmədiniz' : null })) });
});

const cancelRequest = asyncHandler(async (req, res) => { // öz göndərdiyim istəyi geri götür
  const r = await ClanRequest.findOneAndDelete({ _id: req.params.id, user: req.user._id, status: 'pending' });
  if (!r) throw new ApiError(404, 'İstək tapılmadı və ya artıq cavablandırılıb');
  res.json({ success: true, data: { cancelled: true } });
});

const loadPendingRequest = async (requestId, user) => { // istək + səlahiyyət yoxlaması
  const request = await ClanRequest.findOne({ _id: requestId, status: 'pending' });
  if (!request) throw new ApiError(404, 'İstək tapılmadı və ya artıq cavablandırılıb');
  if (!user.clan || String(user.clan) !== String(request.clan)) throw new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur');
  const clan = await Clan.findById(request.clan);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  need(roleOf(clan, user), 'manageRequests');
  return { request, clan };
};

const acceptRequest = asyncHandler(async (req, res) => { // qəbul et
  const { request, clan } = await loadPendingRequest(req.params.id, req.user);
  let updated;
  try {
    updated = await addMember(clan, request.user);
  } catch (e) {
    if (e.message === TAKEN_MSG) await ClanRequest.updateOne({ _id: request._id }, { $set: { status: 'rejected' } }); // istəyi bağla
    throw e;
  }
  await ClanRequest.updateOne({ _id: request._id }, { $set: { status: 'accepted' } });
  socket.emitToUser(String(request.user), 'clan:accepted', { clanId: clan._id, clanName: clan.name, message: `${clan.name} klanına qəbul olundunuz` });
  socket.emitToClan(String(clan._id), 'clan:member-joined', { userId: request.user, username: request.username });
  res.json({ success: true, data: { accepted: true, clan: toDTO(updated) } });
});

const rejectRequest = asyncHandler(async (req, res) => { // rədd et
  const { request, clan } = await loadPendingRequest(req.params.id, req.user);
  await ClanRequest.updateOne({ _id: request._id, status: 'pending' }, { $set: { status: 'rejected' } });
  socket.emitToUser(String(request.user), 'clan:rejected', { clanId: clan._id, clanName: clan.name, message: 'Klan sahibi tərəfindən qəbul edilmədiniz' });
  res.json({ success: true, data: { rejected: true } });
});

// ---------- Üzvlər və rollar ----------

const members = asyncHandler(async (req, res) => { // üzvlər: rol + fərdi göstəricilər
  const clan = await Clan.findById(req.params.id).select('leader').lean();
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  const users = await User.find({ clan: req.params.id, isBanned: false }).sort({ seasonPoints: -1 }).limit(200)
    .select('username avatarUrl level xp seasonPoints duelWins battleWins rating giftCount totalGifted clanRole clanJoinedAt equipped').lean();
  const data = users.map((u) => ({
    id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, role: roleOf(clan, u), seasonPoints: u.seasonPoints,
    duelWins: u.duelWins, battleWins: u.battleWins || 0, rating: u.rating ?? 1000, giftCount: u.giftCount, totalGifted: u.totalGifted,
    joinedAt: u.clanJoinedAt || null, cosmetics: shopService.cosmeticsOf(u),
  }));
  data.sort((a, b) => RANK[b.role] - RANK[a.role] || b.seasonPoints - a.seasonPoints); // əvvəl rütbə, sonra xal
  res.json({ success: true, data });
});

const setRole = asyncHandler(async (req, res) => { // rol təyin et (yalnız lider)
  const { clan, role } = await loadMyClan(req);
  need(role, 'setRoles');
  const { userId } = req.params;
  const newRole = req.body.role;
  if (String(userId) === String(req.user._id)) throw new ApiError(400, 'Öz rolunuzu dəyişə bilməzsiniz');
  const target = await User.findOne({ _id: userId, clan: clan._id }).select('clanRole');
  if (!target) throw new ApiError(404, 'Üzv tapılmadı');
  if (newRole !== 'member' && target.clanRole !== newRole && (await User.countDocuments({ clan: clan._id, clanRole: newRole })) >= LIMITS[newRole]) {
    throw new ApiError(409, `Klanda ən çox ${LIMITS[newRole]} ${newRole === 'deputy' ? 'köməkçi' : 'zabit'} ola bilər`);
  }
  await User.updateOne({ _id: userId }, { $set: { clanRole: newRole } });
  socket.emitToClan(String(clan._id), 'clan:role-changed', { userId, role: newRole });
  res.json({ success: true, data: { id: userId, role: newRole } });
});

const transferLeadership = asyncHandler(async (req, res) => { // liderliyi başqasına ver
  const { clan, role } = await loadMyClan(req);
  need(role, 'setRoles');
  const targetId = req.body.userId;
  if (String(targetId) === String(req.user._id)) throw new ApiError(400, 'Siz artıq liderisiniz');
  const target = await User.findOne({ _id: targetId, clan: clan._id, isBanned: false }).select('_id');
  if (!target) throw new ApiError(404, 'Üzv tapılmadı');
  const r = await Clan.updateOne({ _id: clan._id, leader: req.user._id }, { $set: { leader: target._id } }); // atomik
  if (r.modifiedCount !== 1) throw new ApiError(409, 'Əməliyyat alınmadı, yenidən cəhd edin');
  await User.updateOne({ _id: target._id }, { $set: { clanRole: 'leader' } });
  await User.updateOne({ _id: req.user._id }, { $set: { clanRole: 'deputy' } }); // köhnə lider köməkçi olur
  socket.emitToClan(String(clan._id), 'clan:leader-changed', { leaderId: target._id });
  res.json({ success: true, data: { transferred: true } });
});

const kick = asyncHandler(async (req, res) => { // üzvü çıxar
  const { clan, role } = await loadMyClan(req);
  need(role, 'kick');
  const { userId } = req.params;
  if (String(userId) === String(req.user._id)) throw new ApiError(400, 'Özünüzü çıxara bilməzsiniz, "Klandan çıx" istifadə edin');
  const target = await User.findOne({ _id: userId, clan: clan._id }).select('clanRole');
  if (!target) throw new ApiError(404, 'Üzv tapılmadı');
  if (!outranks(role, roleOf(clan, target))) throw new ApiError(403, 'Bu üzvü çıxarmaq üçün səlahiyyətiniz çatmır');
  const r = await User.updateOne({ _id: userId, clan: clan._id }, { $set: { clan: null, clanRole: null, clanJoinedAt: null } });
  if (r.modifiedCount === 1) await Clan.updateOne({ _id: clan._id, memberCount: { $gt: 0 } }, { $inc: { memberCount: -1 } });
  socket.leaveClanRoom(String(userId), String(clan._id)); // canlı otaqdan çıxar
  socket.emitToUser(String(userId), 'clan:kicked', { clanName: clan.name, message: `${clan.name} klanından çıxarıldınız` });
  res.json({ success: true, data: { kicked: true } });
});

const leave = asyncHandler(async (req, res) => { // klandan çıx
  const clanId = req.user.clan;
  if (!clanId) throw new ApiError(400, 'Klanda deyilsiniz');
  const clan = await Clan.findById(clanId);
  if (clan && String(clan.leader) === String(req.user._id)) {
    if (clan.memberCount > 1) throw new ApiError(400, 'Lider klandan çıxa bilməz (əvvəl liderliyi başqasına verin və ya klanda tək qalın)');
    await clanService.releaseClanCommitments(clan._id); // YENİ: açıq döyüş / turnir qeydiyyatı bağlanır
    await Clan.deleteOne({ _id: clan._id }); // tək qalıbsa klanı sil
    await Promise.all([ClanRequest.deleteMany({ clan: clan._id }), ClanAnnouncement.deleteMany({ clan: clan._id }), ClanHistory.deleteMany({ clan: clan._id }), require('../models/ClanItem').deleteMany({ clan: clan._id })]); // YENİ: klan əşyaları da
  } else if (clan) {
    await Clan.updateOne({ _id: clan._id, memberCount: { $gt: 0 } }, { $inc: { memberCount: -1 } });
  }
  await User.updateOne({ _id: req.user._id }, { $set: { clan: null, clanRole: null, clanJoinedAt: null } });
  socket.leaveClanRoom(String(req.user._id), String(clanId));
  res.json({ success: true, data: { left: true } });
});

// ---------- Elanlar ----------

const annDTO = (a) => ({ id: a._id, authorId: a.author, authorName: a.authorName, title: a.title, text: a.text, pinned: a.pinned, createdAt: a.createdAt });

const listAnnouncements = asyncHandler(async (req, res) => { // elanlar (yalnız üzvlər)
  const { clan } = await loadMyClan(req);
  const items = await ClanAnnouncement.find({ clan: clan._id }).sort({ pinned: -1, createdAt: -1 }).limit(50).lean();
  res.json({ success: true, data: items.map(annDTO) });
});

const createAnnouncement = asyncHandler(async (req, res) => { // elan yaz
  const { clan, role } = await loadMyClan(req);
  need(role, 'announce');
  const pinned = !!req.body.pinned && can(role, 'pin'); // sancmaq yalnız lider/köməkçi
  if (pinned && (await ClanAnnouncement.countDocuments({ clan: clan._id, pinned: true })) >= 3) throw new ApiError(409, 'Ən çox 3 elan sancıla bilər');
  const a = await ClanAnnouncement.create({ clan: clan._id, author: req.user._id, authorName: req.user.username, title: req.body.title || '', text: req.body.text, pinned });
  socket.emitToClan(String(clan._id), 'clan:announcement', annDTO(a)); // canlı bildiriş
  res.status(201).json({ success: true, data: annDTO(a) });
});

const deleteAnnouncement = asyncHandler(async (req, res) => { // elanı sil (müəllif və ya lider/köməkçi)
  const { clan, role } = await loadMyClan(req);
  const a = await ClanAnnouncement.findOne({ _id: req.params.annId, clan: clan._id });
  if (!a) throw new ApiError(404, 'Elan tapılmadı');
  if (String(a.author) !== String(req.user._id)) need(role, 'pin');
  await ClanAnnouncement.deleteOne({ _id: a._id });
  res.json({ success: true, data: { deleted: true } });
});

const pinAnnouncement = asyncHandler(async (req, res) => { // sanc / sancmanı götür
  const { clan, role } = await loadMyClan(req);
  need(role, 'pin');
  if (req.body.pinned && (await ClanAnnouncement.countDocuments({ clan: clan._id, pinned: true })) >= 3) throw new ApiError(409, 'Ən çox 3 elan sancıla bilər');
  const a = await ClanAnnouncement.findOneAndUpdate({ _id: req.params.annId, clan: clan._id }, { $set: { pinned: !!req.body.pinned } }, { new: true });
  if (!a) throw new ApiError(404, 'Elan tapılmadı');
  res.json({ success: true, data: annDTO(a) });
});

// ---------- Tarixçə ----------

const history = asyncHandler(async (req, res) => { // döyüş / turnir / mövsüm tarixçəsi
  const { type, page, limit } = req.valid.query;
  if (!(await Clan.exists({ _id: req.params.id }))) throw new ApiError(404, 'Klan tapılmadı');
  const items = await ClanHistory.find({ clan: req.params.id, ...(type ? { type } : {}) }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
  res.json({ success: true, data: items.map((h) => ({ id: h._id, type: h.type, title: h.title, result: h.result, points: h.points, data: h.data, createdAt: h.createdAt })) });
});

// ---------- YENİ: Döyüşlər və Turnirlər bölmələri ----------

const battles = asyncHandler(async (req, res) => { // klanın döyüşləri: active | pending | finished
  const { status, page, limit } = req.valid.query;
  const clanId = req.params.id;
  if (!(await Clan.exists({ _id: clanId }))) throw new ApiError(404, 'Klan tapılmadı');
  const isMember = !!req.user.clan && String(req.user.clan) === String(clanId);
  if (status === 'pending' && !isMember) throw new ApiError(403, 'Gözləyən çağırışları yalnız klan üzvləri görə bilər');
  const filter = {
    ...clanBattleFilter(clanId),
    ...(status === 'active' ? { status: { $in: duelService.LIVE } } : status === 'pending' ? { status: 'pending', expiresAt: { $gt: new Date() } } : { status: 'finished' }),
  };
  const sort = status === 'finished' ? { finishedAt: -1 } : status === 'active' ? { endsAt: 1 } : { createdAt: -1 }; // aktiv: nəticəsi təsdiq gözləyənlər də burada
  const items = await Duel.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
  res.json({ success: true, data: items.map((d) => battleDTO(d, clanId)) });
});

const tournaments = asyncHandler(async (req, res) => { // klanın turnirləri: active (qeydiyyat + gedən) | finished
  const { status, page, limit } = req.valid.query;
  const clanId = req.params.id;
  if (!(await Clan.exists({ _id: clanId }))) throw new ApiError(404, 'Klan tapılmadı');
  const filter = { kind: 'clan', 'participants.ref': clanId, status: status === 'active' ? { $in: ['registration', 'running'] } : 'finished' };
  const items = await Tournament.find(filter).sort(status === 'active' ? { startsAt: 1, createdAt: -1 } : { finishedAt: -1 })
    .skip((page - 1) * limit).limit(limit).select('-matches').lean();
  const history = status === 'finished' // yer məlumatı tarixçədən
    ? await ClanHistory.find({ clan: clanId, type: 'tournament', refId: { $in: items.map((t) => String(t._id)) } }).select('refId data').lean()
    : [];
  const placeOf = new Map(history.map((h) => [h.refId, h.data && h.data.place]));
  res.json({ success: true, data: items.map((t) => {
    const me = t.participants.find((p) => String(p.ref) === String(clanId));
    return {
      id: t._id, name: t.name, period: t.period || 'once', size: t.size, status: t.status, participantCount: t.participantCount,
      startsAt: t.startsAt || null, startedAt: t.startedAt || null, finishedAt: t.finishedAt || null, currentRound: t.currentRound, rounds: t.rounds,
      seed: me ? me.seed ?? null : null,
      place: t.status === 'finished' ? (placeOf.get(String(t._id)) ?? (t.winner && String(t.winner.ref) === String(clanId) ? 1 : t.runnerUp && String(t.runnerUp.ref) === String(clanId) ? 2 : null)) : null,
      winner: t.winner ? t.winner.name : null,
    };
  }) });
});

module.exports = {
  battles, tournaments,
  list, getOne, getProfile, myClan, create, updateSettings, join, joinByCode, previewInvite, createInvite, revokeInvite, leave,
  incomingRequests, myRequests, cancelRequest, acceptRequest, rejectRequest,
  members, setRole, transferLeadership, kick,
  listAnnouncements, createAnnouncement, deleteAnnouncement, pinAnnouncement, history,
};
const mongoose = require('mongoose'); // YENİ: ID
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // YENİ: klan idarəsi
const Transaction = require('../models/Transaction'); // YENİ: istifadəçi detalları
const Session = require('../models/Session'); // YENİ: aktiv cihazlar
const AbuseFlag = require('../models/AbuseFlag'); // YENİ
const Report = require('../models/Report'); // YENİ
const duelService = require('../services/duelService'); // duel
const battleService = require('../services/battleService'); // etirazlara baxış
const payoutService = require('../services/payoutService'); // çıxarışlar
const revenueService = require('../services/revenueService'); // platforma gəliri
const reportService = require('../services/reportService'); // mesaj şikayətləri
const clanService = require('../services/clanService'); // bloklanan liderin klanı, YENİ: klan idarəsi
const shopService = require('../services/shopService'); // mağaza idarəsi
const tournamentService = require('../services/tournamentService'); // turnir idarəsi
const scheduleService = require('../services/scheduleService'); // təkrarlanan turnirlər
const newsService = require('../services/newsService'); // yeniliklər
const communityService = require('../services/communityService'); // icma moderasiyası
const moderationService = require('../services/moderationService'); // YENİ: şikayətlər, tədbirlər
const auditService = require('../services/auditService'); // YENİ: audit jurnalı
const ledgerService = require('../services/ledgerService'); // YENİ: xal tarixçəsi
const configService = require('../services/configService'); // YENİ: xal və reytinq qaydaları
const giftCatalogService = require('../services/giftCatalogService'); // YENİ: hədiyyə kataloqu
const supportService = require('../services/supportService'); // YENİ: dəstək
const abuseService = require('../services/abuseService'); // YENİ: saxta hesab / manipulyasiya
const analyticsService = require('../services/analyticsService'); // YENİ: göstəricilər
const monitorService = require('../services/monitorService'); // YENİ: server sağlamlığı
const sessionService = require('../services/sessionService'); // YENİ: cihazlardan çıxarmaq
const socket = require('../services/socket'); // socket
const { ROLES, permissionsOf } = require('../utils/permissions'); // YENİ: rollar
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const audit = (req, action, targetType, targetId, meta = {}) => auditService.log(req, action, { targetType, targetId, meta }); // YENİ: hər admin hərəkəti jurnala

// ---------- Ümumi ----------

const me = asyncHandler(async (req, res) => { // YENİ: admin panelin hansı bölmələri görünsün
  res.json({ success: true, data: { id: req.user._id, username: req.user.username, role: req.user.role, permissions: permissionsOf(req.user.role) } });
});

const stats = asyncHandler(async (req, res) => {
  const [users, platform] = await Promise.all([User.countDocuments(), revenueService.getStats()]);
  res.json({ success: true, data: { users, platform } });
});

// ---------- İstifadəçilər ----------

const listUsers = asyncHandler(async (req, res) => { // YENİ: rol və status süzgəci
  const { page, limit, q, role, status } = req.valid.query;
  const filter = {
    ...(q ? (/^[a-f\d]{24}$/i.test(q) ? { _id: q } : /^U[A-Z2-9]{7}$/i.test(q) ? { publicId: q.toUpperCase() } : { usernameLower: new RegExp(escapeRegex(q.toLowerCase())) }) : {}),
    ...(role ? { role } : {}),
    ...(status === 'banned' ? { isBanned: true } : status === 'muted' ? { mutedUntil: { $gt: new Date() } } : status === 'suspended' ? { suspendedUntil: { $gt: new Date() } } : {}),
  };
  const users = await User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
    .select('username publicId role balance isBanned mutedUntil suspendedUntil warnings level rating clan emailVerified phoneVerified twoFactorEnabled lastActiveAt createdAt');
  res.json({ success: true, data: users });
});

const userDetail = asyncHandler(async (req, res) => { // YENİ: istifadəçi kartı (moderator üçün)
  const id = req.params.id;
  const user = await User.findById(id).select('+registerIp').populate('clan', 'name publicId').lean();
  if (!user) throw new ApiError(404, 'İstifadəçi tapılmadı');
  const [sanctions, sessions, flags, reportsAgainst, tx] = await Promise.all([
    moderationService.sanctionsOf(id, { limit: 10 }),
    Session.countDocuments({ user: id, revokedAt: null }),
    AbuseFlag.find({ $or: [{ user: id }, { related: id }] }).sort({ createdAt: -1 }).limit(10).lean(),
    Report.countDocuments({ targetUser: id }),
    req.user.role === 'admin' ? Transaction.find({ user: id }).sort({ createdAt: -1 }).limit(20).select('-key').lean() : [],
  ]);
  const { passwordHash, following, ...safe } = user; // eslint-disable-line no-unused-vars
  res.json({ success: true, data: {
    user: { ...safe, registerIp: req.user.role === 'admin' ? user.registerIp || null : undefined },
    sanctions, activeSessions: sessions, reportsAgainst,
    abuseFlags: flags.map((f) => ({ id: f._id, type: f.type, status: f.status, details: f.details, createdAt: f.createdAt })),
    recentTransactions: tx,
  } });
});

const setBan = (banned) => asyncHandler(async (req, res) => { // bloklama/blokdan çıxarma (YENİ: tədbir jurnalı + audit)
  const r = await moderationService.sanction(req, req.params.id, banned ? 'ban' : 'unban', { reason: req.body && req.body.reason });
  if (banned) await clanService.handleBannedLeader(r.userId).catch((e) => console.error('⚠️ Liderlik ötürmə xətası:', e.message)); // klan sahibsiz qalmasın
  if (banned) await sessionService.revokeAll(r.userId);
  res.json({ success: true, data: { id: r.userId, isBanned: banned } });
});

const sanctionUser = asyncHandler(async (req, res) => { // YENİ: warn | mute | unmute | suspend | unsuspend
  const { type, durationHours, reason } = req.body;
  const r = await moderationService.sanction(req, req.params.id, type, { durationHours, reason });
  if (type === 'suspend') await sessionService.revokeAll(r.userId);
  res.json({ success: true, data: r });
});

const userSanctions = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await moderationService.sanctionsOf(req.params.id, req.valid.query) });
});

const setRole = asyncHandler(async (req, res) => { // YENİ: user / moderator / admin
  const { role } = req.body;
  if (!ROLES.includes(role)) throw new ApiError(400, 'Rol yanlışdır');
  if (String(req.params.id) === String(req.user._id)) throw new ApiError(400, 'Öz rolunuzu dəyişə bilməzsiniz');
  const before = await User.findById(req.params.id).select('role username').lean();
  if (!before) throw new ApiError(404, 'İstifadəçi tapılmadı');
  await User.updateOne({ _id: before._id }, { $set: { role } });
  audit(req, 'user.role', 'user', before._id, { username: before.username, from: before.role, to: role });
  res.json({ success: true, data: { id: before._id, role } });
});

const userPoints = asyncHandler(async (req, res) => { // YENİ: istifadəçinin xal / XP / reytinq tarixçəsi (audit)
  res.json({ success: true, data: await ledgerService.history(req.params.id, req.valid.query) });
});

const revokeUserSessions = asyncHandler(async (req, res) => { // YENİ: hesabı bütün cihazlardan çıxar (oğurlanmış hesab)
  const u = await User.findByIdAndUpdate(req.params.id, { $inc: { tokenVersion: 1 } }, { new: true }).select('username');
  if (!u) throw new ApiError(404, 'İstifadəçi tapılmadı');
  const r = await sessionService.revokeAll(u._id);
  socket.disconnectUser(String(u._id));
  audit(req, 'user.sessions_revoke', 'user', u._id, { username: u.username, sessions: r.revoked });
  res.json({ success: true, data: r });
});

// ---------- Döyüşlər ----------

const createDuel = asyncHandler(async (req, res) => {
  const duel = await duelService.createDuel(req.body.nameA, req.body.nameB, req.body.durationMin || null);
  audit(req, 'duel.create', 'duel', duel._id, { nameA: duel.nameA, nameB: duel.nameB, durationMin: req.body.durationMin || null });
  res.status(201).json({ success: true, data: duelService.toDTO(duel) });
});

const finishDuel = asyncHandler(async (req, res) => { // immediate=true: etiraz müddəti olmadan; void=true: dayandır və ləğv et (hədiyyələr qaytarılır)
  const { immediate, void: isVoid, reason } = req.body;
  const data = await duelService.finishDuel(req.params.id, { immediate: !!immediate, void: !!isVoid });
  audit(req, isVoid ? 'duel.void' : 'duel.finish', 'duel', req.params.id, { immediate: !!immediate, void: !!isVoid, reason: reason || '' });
  res.json({ success: true, data });
});

const listDisputes = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await battleService.listDisputes(req.valid.query) });
});
const resolveDispute = asyncHandler(async (req, res) => { // uphold | override (winner) | void
  const data = await battleService.resolveDispute(req.user._id, req.params.id, req.body);
  audit(req, 'dispute.resolve', 'duel', req.params.id, req.body);
  res.json({ success: true, data });
});

// ---------- Maliyyə ----------

const listPayouts = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.valid.query;
  res.json({ success: true, data: await payoutService.listForAdmin(status, page, limit) });
});

const revealPayoutCard = asyncHandler(async (req, res) => {
  const cardNumber = await payoutService.revealCard(req.params.id, req.user._id);
  audit(req, 'payout.reveal_card', 'payout', req.params.id);
  res.json({ success: true, data: { cardNumber } });
});

const approvePayout = asyncHandler(async (req, res) => {
  const p = await payoutService.approve(req.params.id, req.user._id, req.body.providerRef);
  audit(req, 'payout.approve', 'payout', p._id, { user: p.user, amount: p.amount, fee: p.fee, providerRef: req.body.providerRef || '' });
  res.json({ success: true, data: { id: p._id, status: p.status } });
});

const rejectPayout = asyncHandler(async (req, res) => {
  const p = await payoutService.reject(req.params.id, req.user._id, req.body.note);
  audit(req, 'payout.reject', 'payout', p._id, { user: p.user, amount: p.amount, note: req.body.note || '' });
  res.json({ success: true, data: { id: p._id, status: p.status } });
});

const platformWithdraw = asyncHandler(async (req, res) => {
  const left = await revenueService.withdraw(req.user._id, req.body.amount, req.body.note);
  audit(req, 'platform.withdraw', 'platform', 'main', { amount: req.body.amount, note: req.body.note || '', left });
  res.json({ success: true, data: { balance: left } });
});

const platformWithdrawals = asyncHandler(async (req, res) => {
  const { page, limit } = req.valid.query;
  res.json({ success: true, data: await revenueService.listWithdrawals(page, limit) });
});

const transactions = asyncHandler(async (req, res) => { // YENİ: bütün əməliyyatlar (süzgəclə)
  const { page, limit, user, type, status } = req.valid.query;
  const q = { ...(user ? { user } : {}), ...(type ? { type } : {}), ...(status ? (status === 'completed' ? { status: { $in: ['completed', null] } } : { status }) : {}) };
  const items = await Transaction.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('-key').populate('user', 'username').lean();
  res.json({ success: true, data: items.map((t) => ({ ...t, status: t.status || 'completed' })) });
});

// ---------- Mesaj şikayətləri (köhnə) ----------

const listReports = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.valid.query;
  res.json({ success: true, data: await reportService.listForAdmin(status, page, limit) });
});

const resolveReport = asyncHandler(async (req, res) => {
  const { action, note, deleteMessage, sanction, durationHours } = req.body;
  const r = await reportService.resolve(req.params.id, req.user._id, action, note, !!deleteMessage);
  if (action === 'resolved' && sanction) await moderationService.sanction(req, r.reportedUser, sanction, { durationHours, reason: note || r.reason }); // YENİ: mesaj sahibinə tədbir
  audit(req, 'message_report.resolve', 'message', r.message, { reportId: r._id, action, deleteMessage: !!deleteMessage, sanction: sanction || null });
  res.json({ success: true, data: { id: r._id, status: r.status } });
});

// ---------- YENİ: istifadəçi / klan / paylaşım / şərh şikayətləri ----------

const listContentReports = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await moderationService.listReports(req.valid.query) });
});
const resolveContentReport = asyncHandler(async (req, res) => { // { action: none|warn|mute|suspend|ban|delete, dismiss?, durationHours?, note? }
  res.json({ success: true, data: await moderationService.resolveReport(req, req.params.id, req.body) });
});

// ---------- YENİ: klanlar ----------

const listClans = asyncHandler(async (req, res) => {
  const { page, limit, q } = req.valid.query;
  const filter = q ? (/^K[A-Z2-9]{6}$/i.test(q) ? { publicId: q.toUpperCase() } : { nameLower: new RegExp(escapeRegex(q.toLowerCase())) }) : {};
  const clans = await Clan.find(filter).sort({ memberCount: -1 }).skip((page - 1) * limit).limit(limit).populate('leader', 'username isBanned').lean();
  res.json({ success: true, data: clans.map((c) => ({
    id: c._id, publicId: c.publicId || null, name: c.name, memberCount: c.memberCount, points: c.points, totalPoints: c.totalPoints, rating: c.rating ?? 1000,
    wins: c.wins, losses: c.losses, fundTotal: c.fundTotal || 0, leader: c.leader ? { id: c.leader._id, username: c.leader.username, isBanned: !!c.leader.isBanned } : null, createdAt: c.createdAt,
  })) });
});

const clanMembers = asyncHandler(async (req, res) => {
  const users = await User.find({ clan: req.params.id }).select('username clanRole clanJoinedAt isBanned level lastActiveAt').sort({ clanJoinedAt: 1 }).limit(500).lean();
  res.json({ success: true, data: users });
});

const clanRequests = asyncHandler(async (req, res) => { // YENİ: klanın üzvlük müraciətləri
  const ClanRequest = require('../models/ClanRequest');
  const { status } = req.valid.query;
  const items = await ClanRequest.find({ clan: req.params.id, ...(status ? { status } : {}) }).sort({ createdAt: -1 }).limit(200).lean();
  res.json({ success: true, data: items.map((r) => ({ id: r._id, userId: r.user, username: r.username, status: r.status, createdAt: r.createdAt })) });
});

const rejectClanRequest = asyncHandler(async (req, res) => { // YENİ: spam / şübhəli müraciəti bağla
  const ClanRequest = require('../models/ClanRequest');
  const r = await ClanRequest.findOneAndUpdate({ _id: req.params.id, status: 'pending' }, { $set: { status: 'rejected' } }, { new: true });
  if (!r) throw new ApiError(404, 'Müraciət tapılmadı və ya artıq cavablandırılıb');
  audit(req, 'clan.request_reject', 'clan', r.clan, { requestId: r._id, user: r.user, reason: req.body.reason || '' });
  res.json({ success: true, data: { id: r._id, status: r.status } });
});

const transferClanLeader = asyncHandler(async (req, res) => {
  const data = await clanService.adminTransferLeader(req.params.id, req.body.userId);
  audit(req, 'clan.transfer', 'clan', req.params.id, data);
  res.json({ success: true, data });
});

const kickClanMember = asyncHandler(async (req, res) => {
  const data = await clanService.adminKick(req.params.id, req.params.userId);
  audit(req, 'clan.kick', 'clan', req.params.id, { userId: req.params.userId });
  res.json({ success: true, data });
});

const disbandClan = asyncHandler(async (req, res) => {
  const data = await clanService.disbandClan(req.params.id);
  audit(req, 'clan.disband', 'clan', req.params.id, { ...data, reason: req.body.reason || '' });
  res.json({ success: true, data });
});

// ---------- Mağaza ----------

const listShopItems = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await shopService.adminList() });
});
const createShopItem = asyncHandler(async (req, res) => {
  const item = await shopService.adminCreate(req.body);
  audit(req, 'shop.create', 'shop_item', item.id, { code: item.code, price: item.price });
  res.status(201).json({ success: true, data: item });
});
const updateShopItem = asyncHandler(async (req, res) => {
  const item = await shopService.adminUpdate(req.params.id, req.body);
  audit(req, 'shop.update', 'shop_item', item.id, req.body);
  res.json({ success: true, data: item });
});

// ---------- YENİ: hədiyyə kataloqu ----------

const listGiftCatalog = asyncHandler(async (req, res) => {
  res.json({ success: true, data: giftCatalogService.adminList() });
});
const updateGift = asyncHandler(async (req, res) => {
  const { category, sub } = req.valid.params;
  const data = await giftCatalogService.update(category, sub, req.body, req.user._id);
  audit(req, 'gift.update', 'gift', `${category}:${sub}`, data);
  res.json({ success: true, data: data.after });
});
const resetGift = asyncHandler(async (req, res) => {
  const { category, sub } = req.valid.params;
  const data = await giftCatalogService.reset(category, sub);
  audit(req, 'gift.reset', 'gift', `${category}:${sub}`);
  res.json({ success: true, data });
});

// ---------- YENİ: xal və reytinq qaydaları ----------

const getConfig = asyncHandler(async (req, res) => {
  res.json({ success: true, data: configService.all() });
});
const updateConfig = asyncHandler(async (req, res) => { // { values: { 'xp.battleWin': 100, ... } }
  const data = await configService.set(req.body.values, req.user._id);
  audit(req, 'config.update', 'config', Object.keys(req.body.values).join(','), data);
  res.json({ success: true, data: configService.all() });
});
const resetConfig = asyncHandler(async (req, res) => {
  const data = await configService.reset(req.params.key, req.user._id);
  audit(req, 'config.reset', 'config', req.params.key, { before: data.before, after: data.after });
  res.json({ success: true, data: configService.all() });
});

// ---------- Turnirlər ----------

const createTournament = asyncHandler(async (req, res) => {
  const data = await tournamentService.create(req.user._id, req.body);
  audit(req, 'tournament.create', 'tournament', data.id, { name: data.name, prizePool: req.body.prizePool || 0 });
  res.status(201).json({ success: true, data });
});
const startTournament = asyncHandler(async (req, res) => {
  const data = await tournamentService.start(req.params.id, req.user._id);
  audit(req, 'tournament.start', 'tournament', req.params.id);
  res.json({ success: true, data });
});
const cancelTournament = asyncHandler(async (req, res) => {
  const data = await tournamentService.cancel(req.params.id, req.user._id);
  audit(req, 'tournament.cancel', 'tournament', req.params.id);
  res.json({ success: true, data });
});

const listSchedules = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await scheduleService.list() });
});
const createSchedule = asyncHandler(async (req, res) => {
  const data = await scheduleService.create(req.user._id, req.body);
  audit(req, 'schedule.create', 'schedule', data.id, req.body);
  res.status(201).json({ success: true, data });
});
const updateSchedule = asyncHandler(async (req, res) => {
  const data = await scheduleService.update(req.user._id, req.params.id, req.body);
  audit(req, 'schedule.update', 'schedule', req.params.id, req.body);
  res.json({ success: true, data });
});
const deleteSchedule = asyncHandler(async (req, res) => {
  const data = await scheduleService.remove(req.user._id, req.params.id);
  audit(req, 'schedule.delete', 'schedule', req.params.id);
  res.json({ success: true, data });
});

// ---------- Yeniliklər ----------

const listNews = asyncHandler(async (req, res) => {
  const { page, limit } = req.valid.query;
  res.json({ success: true, data: await newsService.adminList(page, limit) });
});
const createNews = asyncHandler(async (req, res) => {
  const data = await newsService.create(req.user._id, req.body);
  audit(req, 'news.create', 'news', data.id, { title: data.title });
  res.status(201).json({ success: true, data });
});
const updateNews = asyncHandler(async (req, res) => {
  const data = await newsService.update(req.user._id, req.params.id, req.body);
  audit(req, 'news.update', 'news', req.params.id, req.body);
  res.json({ success: true, data });
});
const deleteNews = asyncHandler(async (req, res) => {
  const data = await newsService.remove(req.user._id, req.params.id);
  audit(req, 'news.delete', 'news', req.params.id);
  res.json({ success: true, data });
});

// ---------- İcma moderasiyası ----------

const deletePost = asyncHandler(async (req, res) => {
  const data = await communityService.deletePost(req.user, req.params.id);
  audit(req, 'community.delete_post', 'post', req.params.id, { reason: (req.body && req.body.reason) || '' });
  res.json({ success: true, data });
});
const deleteComment = asyncHandler(async (req, res) => {
  const data = await communityService.deleteComment(req.user, req.params.id);
  audit(req, 'community.delete_comment', 'comment', req.params.id, { reason: (req.body && req.body.reason) || '' });
  res.json({ success: true, data });
});

// ---------- YENİ: audit jurnalı ----------

const listAudit = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await auditService.list(req.valid.query) });
});

// ---------- YENİ: dəstək ----------

const listSupport = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await supportService.adminList(req.valid.query) });
});
const getSupport = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await supportService.adminGet(req.params.id) });
});
const replySupport = asyncHandler(async (req, res) => {
  const data = await supportService.adminReply(req.user, req.params.id, req.body);
  audit(req, 'support.reply', 'ticket', req.params.id, { status: data.status });
  res.json({ success: true, data });
});

// ---------- YENİ: saxta hesab / manipulyasiya siqnalları ----------

const listAbuse = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await abuseService.list(req.valid.query) });
});
const resolveAbuse = asyncHandler(async (req, res) => {
  const data = await abuseService.resolve(req.user._id, req.params.id, req.body);
  audit(req, 'abuse.resolve', 'abuse_flag', req.params.id, req.body);
  res.json({ success: true, data });
});

// ---------- YENİ: analitika və sistem ----------

const analyticsOverview = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await analyticsService.overview() });
});
const analyticsDaily = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await analyticsService.daily(req.valid.query.days) });
});
const health = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { ...(await monitorService.health()), routes: monitorService.routeStats(30) } });
});
const errors = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await monitorService.errors(req.valid.query) });
});

const validId = (id) => mongoose.isValidObjectId(id);

module.exports = {
  me, stats, listUsers, userDetail, ban: setBan(true), unban: setBan(false), sanctionUser, userSanctions, setRole, userPoints, revokeUserSessions,
  createDuel, finishDuel, listDisputes, resolveDispute,
  listPayouts, revealPayoutCard, approvePayout, rejectPayout, platformWithdraw, platformWithdrawals, transactions,
  listReports, resolveReport, listContentReports, resolveContentReport,
  listClans, clanMembers, clanRequests, rejectClanRequest, transferClanLeader, kickClanMember, disbandClan,
  listShopItems, createShopItem, updateShopItem, listGiftCatalog, updateGift, resetGift, getConfig, updateConfig, resetConfig,
  createTournament, startTournament, cancelTournament,
  listSchedules, createSchedule, updateSchedule, deleteSchedule,
  listNews, createNews, updateNews, deleteNews,
  deletePost, deleteComment, listAudit, listSupport, getSupport, replySupport, listAbuse, resolveAbuse,
  analyticsOverview, analyticsDaily, health, errors, validId,
};
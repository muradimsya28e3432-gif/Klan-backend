const User = require('../models/User'); // istifadəçi
const duelService = require('../services/duelService'); // duel
const battleService = require('../services/battleService'); // YENİ: etirazlara baxış
const payoutService = require('../services/payoutService'); // çıxarışlar
const revenueService = require('../services/revenueService'); // platforma gəliri
const reportService = require('../services/reportService'); // mesaj şikayətləri
const clanService = require('../services/clanService'); // YENİ: bloklanan liderin klanı
const shopService = require('../services/shopService'); // YENİ: mağaza idarəsi
const tournamentService = require('../services/tournamentService'); // turnir idarəsi
const scheduleService = require('../services/scheduleService'); // YENİ: təkrarlanan turnirlər
const newsService = require('../services/newsService'); // YENİ: yeniliklər
const communityService = require('../services/communityService'); // YENİ: icma moderasiyası
const socket = require('../services/socket'); // socket
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const stats = asyncHandler(async (req, res) => {
  const [users, platform] = await Promise.all([User.countDocuments(), revenueService.getStats()]);
  res.json({ success: true, data: { users, platform } });
});

const listUsers = asyncHandler(async (req, res) => {
  const { page, limit, q } = req.valid.query;
  const filter = q ? { usernameLower: new RegExp(escapeRegex(q.toLowerCase())) } : {};
  const users = await User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('username role balance isBanned level rating clan createdAt');
  res.json({ success: true, data: users });
});

const setBan = (banned) => asyncHandler(async (req, res) => { // bloklama/blokdan çıxarma
  const user = await User.findOneAndUpdate({ _id: req.params.id, role: { $ne: 'admin' } }, { $set: { isBanned: banned } }, { new: true });
  if (!user) throw new ApiError(404, 'İstifadəçi tapılmadı və ya admindir');
  if (banned) {
    socket.disconnectUser(String(user._id)); // canlı bağlantıdan at
    await clanService.handleBannedLeader(user._id).catch((e) => console.error('⚠️ Liderlik ötürmə xətası:', e.message)); // klan sahibsiz qalmasın
  }
  console.warn(`🛡️ AUDIT: admin ${req.user._id} istifadəçi ${user._id} ${banned ? 'blokladı' : 'blokdan çıxardı'}`);
  res.json({ success: true, data: { id: user._id, isBanned: user.isBanned } });
});

const createDuel = asyncHandler(async (req, res) => {
  const duel = await duelService.createDuel(req.body.nameA, req.body.nameB, req.body.durationMin || null); // YENİ: istəyə bağlı müddət
  res.status(201).json({ success: true, data: duelService.toDTO(duel) });
});

const finishDuel = asyncHandler(async (req, res) => { // immediate=true: etiraz müddəti olmadan dərhal yekunlaşdır
  console.warn(`🛡️ AUDIT: admin ${req.user._id} döyüşü bitirdi ${req.params.id}${req.body.immediate ? ' (dərhal)' : ''}`);
  res.json({ success: true, data: await duelService.finishDuel(req.params.id, { immediate: !!req.body.immediate }) });
});

// ---------- YENİ: döyüş nəticəsinə etirazlar ----------
const listDisputes = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await battleService.listDisputes(req.valid.query) });
});
const resolveDispute = asyncHandler(async (req, res) => { // uphold | override (winner) | void
  res.json({ success: true, data: await battleService.resolveDispute(req.user._id, req.params.id, req.body) });
});

const listPayouts = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.valid.query;
  res.json({ success: true, data: await payoutService.listForAdmin(status, page, limit) });
});

const revealPayoutCard = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { cardNumber: await payoutService.revealCard(req.params.id, req.user._id) } });
});

const approvePayout = asyncHandler(async (req, res) => {
  const p = await payoutService.approve(req.params.id, req.user._id, req.body.providerRef);
  res.json({ success: true, data: { id: p._id, status: p.status } });
});

const rejectPayout = asyncHandler(async (req, res) => {
  const p = await payoutService.reject(req.params.id, req.user._id, req.body.note);
  res.json({ success: true, data: { id: p._id, status: p.status } });
});

const platformWithdraw = asyncHandler(async (req, res) => {
  const left = await revenueService.withdraw(req.user._id, req.body.amount, req.body.note);
  res.json({ success: true, data: { balance: left } });
});

const platformWithdrawals = asyncHandler(async (req, res) => {
  const { page, limit } = req.valid.query;
  res.json({ success: true, data: await revenueService.listWithdrawals(page, limit) });
});

const listReports = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.valid.query;
  res.json({ success: true, data: await reportService.listForAdmin(status, page, limit) });
});

const resolveReport = asyncHandler(async (req, res) => {
  const { action, note, deleteMessage } = req.body;
  const r = await reportService.resolve(req.params.id, req.user._id, action, note, !!deleteMessage);
  res.json({ success: true, data: { id: r._id, status: r.status } });
});

// ---------- YENİ: mağaza ----------
const listShopItems = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await shopService.adminList() });
});
const createShopItem = asyncHandler(async (req, res) => {
  const item = await shopService.adminCreate(req.body);
  console.warn(`🛒 AUDIT: admin ${req.user._id} mağaza əşyası yaratdı ${item.id}`);
  res.status(201).json({ success: true, data: item });
});
const updateShopItem = asyncHandler(async (req, res) => {
  const item = await shopService.adminUpdate(req.params.id, req.body);
  console.warn(`🛒 AUDIT: admin ${req.user._id} mağaza əşyasını dəyişdi ${item.id}`);
  res.json({ success: true, data: item });
});

// ---------- YENİ: turnirlər ----------
const createTournament = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await tournamentService.create(req.user._id, req.body) });
});
const startTournament = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tournamentService.start(req.params.id, req.user._id) });
});
const cancelTournament = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tournamentService.cancel(req.params.id, req.user._id) });
});

// ---------- YENİ: turnir cədvəlləri (gündəlik / həftəlik / aylıq / mövsümi) ----------
const listSchedules = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await scheduleService.list() });
});
const createSchedule = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await scheduleService.create(req.user._id, req.body) });
});
const updateSchedule = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await scheduleService.update(req.user._id, req.params.id, req.body) });
});
const deleteSchedule = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await scheduleService.remove(req.user._id, req.params.id) });
});

// ---------- YENİ: yeniliklər ----------
const listNews = asyncHandler(async (req, res) => {
  const { page, limit } = req.valid.query;
  res.json({ success: true, data: await newsService.adminList(page, limit) });
});
const createNews = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await newsService.create(req.user._id, req.body) });
});
const updateNews = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await newsService.update(req.user._id, req.params.id, req.body) });
});
const deleteNews = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await newsService.remove(req.user._id, req.params.id) });
});

// ---------- YENİ: icma moderasiyası ----------
const deletePost = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await communityService.deletePost(req.user, req.params.id) });
});
const deleteComment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await communityService.deleteComment(req.user, req.params.id) });
});

module.exports = {
  stats, listUsers, ban: setBan(true), unban: setBan(false), createDuel, finishDuel, listDisputes, resolveDispute,
  listPayouts, revealPayoutCard, approvePayout, rejectPayout, platformWithdraw, platformWithdrawals,
  listReports, resolveReport,
  listShopItems, createShopItem, updateShopItem,
  createTournament, startTournament, cancelTournament,
  listSchedules, createSchedule, updateSchedule, deleteSchedule,
  listNews, createNews, updateNews, deleteNews,
  deletePost, deleteComment,
};
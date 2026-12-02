const User = require('../models/User'); // istifadəçi
const duelService = require('../services/duelService'); // duel
const payoutService = require('../services/payoutService'); // çıxarışlar
const revenueService = require('../services/revenueService'); // platforma gəliri
const reportService = require('../services/reportService'); // mesaj şikayətləri
const clanService = require('../services/clanService'); // YENİ: bloklanan liderin klanı
const shopService = require('../services/shopService'); // YENİ: mağaza idarəsi
const tournamentService = require('../services/tournamentService'); // YENİ: turnir idarəsi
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
  const duel = await duelService.createDuel(req.body.nameA, req.body.nameB);
  res.status(201).json({ success: true, data: duelService.toDTO(duel) });
});

const finishDuel = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await duelService.finishDuel(req.params.id) });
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

module.exports = {
  stats, listUsers, ban: setBan(true), unban: setBan(false), createDuel, finishDuel,
  listPayouts, revealPayoutCard, approvePayout, rejectPayout, platformWithdraw, platformWithdrawals,
  listReports, resolveReport,
  listShopItems, createShopItem, updateShopItem,
  createTournament, startTournament, cancelTournament,
};
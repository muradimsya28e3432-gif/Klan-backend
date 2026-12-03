const env = require('../config/env'); // limitlər
const User = require('../models/User'); // istifadəçi
const Payout = require('../models/Payout'); // gözləyən çıxarışlar
const walletService = require('../services/walletService'); // pul əməliyyatları
const payoutService = require('../services/payoutService'); // çıxarış qaydaları
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const balance = asyncHandler(async (req, res) => { // balansım: real pul (AZN) və virtual dəyərlər ayrıca
  const [user, pending] = await Promise.all([
    User.findById(req.user._id).select('balance totalGifted xp level seasonPoints giftsReceived giftsReceivedValue').lean(),
    Payout.aggregate([{ $match: { user: req.user._id, status: 'pending' } }, { $group: { _id: null, sum: { $sum: '$amount' }, n: { $sum: 1 } } }]),
  ]);
  const p = pending[0] || { sum: 0, n: 0 };
  res.json({ success: true, data: {
    balance: user.balance, totalGifted: user.totalGifted, // köhnə sahələr (qəpiklə)
    real: { // real pul — balans artırma, hədiyyə, mağaza, çıxarış
      currency: 'AZN', balance: user.balance, pendingPayout: p.sum, pendingPayoutCount: p.n,
      withdrawable: user.balance >= env.MIN_PAYOUT, minPayout: env.MIN_PAYOUT, minTopup: env.MIN_TOPUP, maxTopup: env.MAX_TOPUP,
    },
    virtual: { // virtual dəyərlər — pula çevrilmir, çıxarıla bilməz
      xp: user.xp, level: user.level, seasonPoints: user.seasonPoints,
      giftsReceived: user.giftsReceived || 0, giftsReceivedValue: user.giftsReceivedValue || 0, note: 'Alınan hədiyyələr kolleksiyadır, balansa əlavə olunmur',
    },
  } });
});

const history = asyncHandler(async (req, res) => { // əməliyyat tarixçəm (hər əməliyyatda status)
  const { page, limit } = req.valid.query;
  const items = await walletService.getHistory(req.user._id, page, limit);
  res.json({ success: true, data: items.map((t) => ({ ...t, status: t.status || 'completed' })) });
});

const limits = asyncHandler(async (req, res) => { // çıxarış qaydaları və vəziyyətim
  res.json({ success: true, data: { ...(await payoutService.limits(req.user._id)), topup: { min: env.MIN_TOPUP, max: env.MAX_TOPUP } } });
});

// YENİ (PDF §7): çıxarışdan ƏVVƏL komissiya, kartına keçəcək məbləğ və limitlər göstərilsin
const payoutQuote = asyncHandler(async (req, res) => {
  const amount = req.valid.query.amount; // qəpik
  const l = await payoutService.limits(req.user._id);
  const u = await User.findById(req.user._id).select('balance').lean();
  const fee = Math.floor((amount * env.PAYOUT_FEE_PERCENT) / 100);
  const reasons = [];
  if (amount < env.MIN_PAYOUT) reasons.push(`Minimum çıxarış ${(env.MIN_PAYOUT / 100).toFixed(2)} AZN-dir`);
  if (!u || u.balance < amount) reasons.push('Balans kifayət deyil');
  if (l.pending >= l.maxPending) reasons.push('Gözləyən çox sorğunuz var');
  if (l.requireVerified && !l.verified) reasons.push('Əvvəl e-poçt və ya telefonunuzu təsdiqləyin');
  res.json({ success: true, data: {
    amount, fee, feePercent: env.PAYOUT_FEE_PERCENT, netAmount: amount - fee,
    balance: u ? u.balance : 0, balanceAfter: (u ? u.balance : 0) - amount,
    minPayout: env.MIN_PAYOUT, canRequest: reasons.length === 0, reasons,
  } });
});

module.exports = { balance, history, limits, payoutQuote };
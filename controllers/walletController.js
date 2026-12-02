const env = require('../config/env'); // YENİ: limitlər
const User = require('../models/User'); // istifadəçi
const Payout = require('../models/Payout'); // YENİ: gözləyən çıxarışlar
const walletService = require('../services/walletService'); // pul əməliyyatları
const payoutService = require('../services/payoutService'); // YENİ: çıxarış qaydaları
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const balance = asyncHandler(async (req, res) => { // balansım: real pul (AZN) və virtual dəyərlər ayrıca
  const [user, pending] = await Promise.all([
    User.findById(req.user._id).select('balance totalGifted xp level seasonPoints giftsReceived giftsReceivedValue').lean(),
    Payout.aggregate([{ $match: { user: req.user._id, status: 'pending' } }, { $group: { _id: null, sum: { $sum: '$amount' }, n: { $sum: 1 } } }]),
  ]);
  const p = pending[0] || { sum: 0, n: 0 };
  res.json({ success: true, data: {
    balance: user.balance, totalGifted: user.totalGifted, // köhnə sahələr (qəpiklə)
    real: { // YENİ: real pul — balans artırma, hədiyyə, mağaza, çıxarış
      currency: 'AZN', balance: user.balance, pendingPayout: p.sum, pendingPayoutCount: p.n,
      withdrawable: user.balance >= env.MIN_PAYOUT, minPayout: env.MIN_PAYOUT, minTopup: env.MIN_TOPUP, maxTopup: env.MAX_TOPUP,
    },
    virtual: { // YENİ: virtual dəyərlər — pula çevrilmir, çıxarıla bilməz
      xp: user.xp, level: user.level, seasonPoints: user.seasonPoints,
      giftsReceived: user.giftsReceived || 0, giftsReceivedValue: user.giftsReceivedValue || 0, note: 'Alınan hədiyyələr kolleksiyadır, balansa əlavə olunmur',
    },
  } });
});

const history = asyncHandler(async (req, res) => { // əməliyyat tarixçəm (YENİ: hər əməliyyatda status — gözləyir / tamamlandı / rədd edildi)
  const { page, limit } = req.valid.query;
  const items = await walletService.getHistory(req.user._id, page, limit);
  res.json({ success: true, data: items.map((t) => ({ ...t, status: t.status || 'completed' })) });
});

const limits = asyncHandler(async (req, res) => { // YENİ: çıxarış qaydaları və vəziyyətim
  res.json({ success: true, data: { ...(await payoutService.limits(req.user._id)), topup: { min: env.MIN_TOPUP, max: env.MAX_TOPUP } } });
});

module.exports = { balance, history, limits }; // xaricə verir
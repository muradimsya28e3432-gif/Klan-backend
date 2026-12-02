const mongoose = require('mongoose'); // YENİ: çıxarış ID-si əvvəlcədən yaradılır (əməliyyatla əlaqə üçün)
const env = require('../config/env'); // limitlər
const Payout = require('../models/Payout'); // çıxarış modeli
const Transaction = require('../models/Transaction'); // YENİ: əməliyyat statusu (gözləyir / tamamlandı / rədd)
const User = require('../models/User'); // YENİ: təsdiq tələbi
const walletService = require('./walletService'); // balans
const revenueService = require('./revenueService'); // platforma gəliri
const card = require('../utils/card'); // kart funksiyaları
const ApiError = require('../utils/ApiError'); // xəta sinfi

const MAX_PENDING = 3; // eyni anda gözləyən sorğu limiti
const lazyNotify = () => require('./notificationService');
const azn = (q) => `${(q / 100).toFixed(2)} AZN`;

async function requestPayout(userId, amount, cardNumber) { // istifadəçi pul çıxarmaq istəyir
  if (!Number.isSafeInteger(amount) || amount < env.MIN_PAYOUT) throw new ApiError(400, `Minimum çıxarış ${env.MIN_PAYOUT / 100} AZN-dir`); // minimum
  if (env.REQUIRE_VERIFIED_FOR_PAYOUT) { // YENİ: təsdiqlənmiş e-poçt və ya telefon tələbi
    const u = await User.findById(userId).select('emailVerified phoneVerified').lean();
    if (!u || !(u.emailVerified || u.phoneVerified)) throw new ApiError(403, 'Pul çıxarmaq üçün əvvəl e-poçtunuzu və ya telefonunuzu təsdiqləyin');
  }
  const digits = card.sanitize(cardNumber); // rəqəmləri təmizlə
  if (!card.isValidCard(digits)) throw new ApiError(400, 'Kart nömrəsi yanlışdır'); // Luhn yoxlaması
  if ((await Payout.countDocuments({ user: userId, status: 'pending' })) >= MAX_PENDING) throw new ApiError(429, 'Gözləyən çox sorğunuz var'); // spam limiti
  const fee = Math.floor((amount * env.PAYOUT_FEE_PERCENT) / 100); // komissiya
  const payoutId = new mongoose.Types.ObjectId(); // YENİ: əməliyyat jurnalında refId kimi
  await walletService.debit(userId, amount, 'payout', { refId: String(payoutId), status: 'pending' }); // pulu dərhal balansdan çıx (ikiqat xərcləməyə qarşı); status: gözləyir
  try { // sorğunu yarat
    const payout = await Payout.create({ // yazırıq
      _id: payoutId, user: userId, amount, fee, netAmount: amount - fee, // məbləğlər
      cardEnc: card.encrypt(digits), cardLast4: card.last4(digits), cardBrand: card.detectBrand(digits), // kart yalnız şifrəli saxlanır
    });
    return { id: payout._id, amount, fee, netAmount: amount - fee, card: card.mask(digits), status: payout.status }; // cavab
  } catch (e) { // alınmadısa pulu qaytar
    await Transaction.updateOne({ type: 'payout', refId: String(payoutId), user: userId }, { $set: { status: 'failed' } }).catch(() => {});
    await walletService.credit(userId, amount, 'payout_refund', { refId: String(payoutId), key: walletService.newKey('payoutfail') }); // geri
    throw e; // xəta
  }
}

async function approve(payoutId, adminId, providerRef = '') { // admin köçürməni təsdiqləyir (pul artıq göndərilib)
  const payout = await Payout.findOneAndUpdate( // yalnız gözləyən
    { _id: payoutId, status: 'pending' }, // şərt
    { $set: { status: 'paid', reviewedBy: adminId, reviewedAt: new Date(), providerRef: String(providerRef).slice(0, 100) } }, // paid
    { new: true },
  );
  if (!payout) throw new ApiError(409, 'Sorğu tapılmadı və ya artıq işlənib'); // yoxdur
  await revenueService.addRevenue(payout.fee); // komissiyanı platforma gəlirinə yaz
  await Transaction.updateOne({ type: 'payout', refId: String(payout._id), user: payout.user }, { $set: { status: 'completed' } }); // YENİ
  lazyNotify().notify(payout.user, {
    category: 'transaction', type: 'payout_paid', title: `Çıxarış göndərildi: ${azn(payout.netAmount)}`,
    body: `Kart: **** ${payout.cardLast4}`, data: { payoutId: payout._id },
  }).catch(() => {});
  return payout; // nəticə
}

async function reject(payoutId, adminId, note = '') { // admin rədd edir
  const payout = await Payout.findOneAndUpdate( // yalnız gözləyən
    { _id: payoutId, status: 'pending' }, // şərt
    { $set: { status: 'rejected', reviewedBy: adminId, reviewedAt: new Date(), note: String(note).slice(0, 200) } }, // rədd
    { new: true },
  );
  if (!payout) throw new ApiError(409, 'Sorğu tapılmadı və ya artıq işlənib'); // yoxdur
  await Transaction.updateOne({ type: 'payout', refId: String(payout._id), user: payout.user }, { $set: { status: 'rejected' } }); // YENİ
  await walletService.credit(payout.user, payout.amount, 'payout_refund', { refId: String(payout._id), key: `payoutrefund:${payout._id}` }); // pulu qaytar
  lazyNotify().notify(payout.user, {
    category: 'transaction', type: 'payout_rejected', title: `Çıxarış rədd edildi, ${azn(payout.amount)} balansınıza qaytarıldı`,
    body: payout.note || '', data: { payoutId: payout._id },
  }).catch(() => {});
  return payout; // nəticə
}

async function revealCard(payoutId, adminId) { // yalnız admin üçün tam kart nömrəsi
  const payout = await Payout.findOne({ _id: payoutId, status: 'pending' }).select('+cardEnc'); // gözləyən sorğu
  if (!payout) throw new ApiError(404, 'Sorğu tapılmadı'); // yoxdur
  console.warn(`🔐 AUDIT: admin ${adminId} payout ${payoutId} kartına baxdı`); // audit qeydi
  return card.decrypt(payout.cardEnc); // şifrəni aç
}

const listForUser = (userId) => Payout.find({ user: userId }).sort({ createdAt: -1 }).limit(50).select('-reviewedBy').lean(); // istifadəçinin sorğuları
const listForAdmin = (status, page = 1, limit = 20) => Payout.find(status ? { status } : {}).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('user', 'username').lean(); // admin siyahısı

async function limits(userId) { // YENİ: istifadəçiyə göstərilən çıxarış qaydaları
  const [u, pending] = await Promise.all([
    User.findById(userId).select('balance emailVerified phoneVerified').lean(),
    Payout.countDocuments({ user: userId, status: 'pending' }),
  ]);
  const verified = !!(u && (u.emailVerified || u.phoneVerified));
  return {
    minPayout: env.MIN_PAYOUT, feePercent: env.PAYOUT_FEE_PERCENT, maxPending: MAX_PENDING, pending,
    requireVerified: env.REQUIRE_VERIFIED_FOR_PAYOUT, verified,
    canRequest: (!env.REQUIRE_VERIFIED_FOR_PAYOUT || verified) && pending < MAX_PENDING && !!u && u.balance >= env.MIN_PAYOUT,
  };
}

module.exports = { requestPayout, approve, reject, revealCard, listForUser, listForAdmin, limits }; // xaricə verir
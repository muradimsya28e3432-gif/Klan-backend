const mongoose = require('mongoose'); // mongoose

const transactionSchema = new mongoose.Schema( // maliyyə əməliyyatları jurnalı
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['topup', 'gift', 'user_gift', 'refund', 'duel_win', 'payout', 'payout_refund', 'shop', 'prize', 'clan_gift'], required: true }, // user_gift: birbaşa hədiyyə, prize: turnir mükafatı, clan_gift: klan fondu
    direction: { type: String, enum: ['in', 'out'], required: true },
    status: { type: String, enum: ['pending', 'completed', 'failed', 'rejected', 'refunded'], default: 'completed' }, // YENİ: əməliyyat statusu
    amount: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: 'Məbləğ tam ədəd olmalıdır' } }, // qəpik
    duel: { type: mongoose.Schema.Types.ObjectId, ref: 'Duel' },
    tournament: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament' }, // YENİ: turnir mükafatı
    toUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // birbaşa hədiyyənin alıcısı
    toClan: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan' }, // YENİ: klan fonduna hədiyyə
    side: { type: String, enum: ['A', 'B'] },
    giftName: { type: String, maxlength: 60 },
    itemName: { type: String, maxlength: 60 }, // mağaza əşyası
    refId: { type: String, maxlength: 64 },
    key: { type: String, maxlength: 120, unique: true, sparse: true }, // idempotency açarı
  },
  { timestamps: true },
);

transactionSchema.index({ user: 1, createdAt: -1 });
transactionSchema.index({ user: 1, type: 1, createdAt: -1 }); // YENİ: hədiyyə göndərmə tarixçəsi
transactionSchema.index({ duel: 1, type: 1 });
transactionSchema.index({ type: 1, refId: 1 }); // YENİ: çıxarış statusu
transactionSchema.index({ toClan: 1, type: 1, createdAt: -1 }); // YENİ: klan fondu

module.exports = mongoose.model('Transaction', transactionSchema);
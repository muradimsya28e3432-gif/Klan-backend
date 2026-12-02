const mongoose = require('mongoose'); // mongoose

const transactionSchema = new mongoose.Schema( // maliyyə əməliyyatları jurnalı
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['topup', 'gift', 'refund', 'duel_win', 'payout', 'payout_refund', 'shop'], required: true }, // YENİ: shop
    direction: { type: String, enum: ['in', 'out'], required: true },
    amount: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: 'Məbləğ tam ədəd olmalıdır' } }, // qəpik
    duel: { type: mongoose.Schema.Types.ObjectId, ref: 'Duel' },
    side: { type: String, enum: ['A', 'B'] },
    giftName: { type: String, maxlength: 60 },
    itemName: { type: String, maxlength: 60 }, // YENİ: mağaza əşyası
    refId: { type: String, maxlength: 64 },
    key: { type: String, maxlength: 120, unique: true, sparse: true }, // idempotency açarı
  },
  { timestamps: true },
);

transactionSchema.index({ user: 1, createdAt: -1 });
transactionSchema.index({ duel: 1, type: 1 });

module.exports = mongoose.model('Transaction', transactionSchema);
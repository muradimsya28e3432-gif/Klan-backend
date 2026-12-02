const mongoose = require('mongoose'); // mongoose

// Hədiyyə kataloqunda admin dəyişikliyi (yalnız dəyişdirilən hədiyyələr saxlanılır; qalanları utils/gifts.js standartlarıdır)
const giftItemSchema = new mongoose.Schema(
  {
    category: { type: Number, required: true, min: 0, max: 9 },
    sub: { type: Number, required: true, min: 0, max: 9 },
    name: { type: String, trim: true, maxlength: 60, default: '' }, // boş = standart ad
    description: { type: String, trim: true, maxlength: 200, default: '' }, // boş = standart təsvir
    price: { type: Number, min: 1, max: 10000000, default: null, validate: { validator: (v) => v === null || Number.isInteger(v), message: 'Qiymət tam ədəd (qəpik) olmalıdır' } }, // null = standart
    active: { type: Boolean, default: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

giftItemSchema.index({ category: 1, sub: 1 }, { unique: true });

module.exports = mongoose.model('GiftItem', giftItemSchema);
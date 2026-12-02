const mongoose = require('mongoose'); // mongoose

// Virtual mağaza əşyası (yalnız kosmetika: oyun balansını pozmur)
const shopItemSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9_]{3,40}$/ }, // daxili kod
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
    description: { type: String, trim: true, maxlength: 200, default: '' },
    type: { type: String, enum: ['avatar', 'frame', 'badge', 'nameColor', 'title', 'bubble'], required: true }, // YENİ: avatar
    value: { type: String, required: true, trim: true, maxlength: 300 }, // avatar/frame/bubble: üslub açarı və ya https; nameColor: #hex; badge: emoji; title: mətn
    price: { type: Number, required: true, min: 0, validate: { validator: Number.isInteger, message: 'Qiymət tam ədəd (qəpik) olmalıdır' } },
    rarity: { type: String, enum: ['common', 'rare', 'epic', 'legendary'], default: 'common' },
    minLevel: { type: Number, default: 1, min: 1, max: 100 },
    stock: { type: Number, default: null, min: 1 }, // null = limitsiz
    sold: { type: Number, default: 0, min: 0 },
    active: { type: Boolean, default: true, index: true },
    sort: { type: Number, default: 0 },
  },
  { timestamps: true },
);

module.exports = mongoose.model('ShopItem', shopItemSchema);
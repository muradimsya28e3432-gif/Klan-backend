const mongoose = require('mongoose'); // mongoose

// Klanın aldığı vizual əşyalar (loqo çərçivəsi, banner, nişan, rəng)
const clanItemSchema = new mongoose.Schema(
  {
    clan: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', required: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', required: true },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    price: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, default: null }, // null = daimi
    expiredProcessed: { type: Boolean, default: false },
  },
  { timestamps: true },
);

clanItemSchema.index({ clan: 1, item: 1 }, { unique: true });
clanItemSchema.index({ expiresAt: 1, expiredProcessed: 1 });

module.exports = mongoose.model('ClanItem', clanItemSchema);
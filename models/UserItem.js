const mongoose = require('mongoose'); // mongoose

const userItemSchema = new mongoose.Schema( // istifadəçinin inventarı
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', required: true },
    price: { type: Number, default: 0, min: 0 }, // alış qiyməti (qəpik)
    expiresAt: { type: Date, default: null }, // YENİ: müddətli əşya (null = daimi)
    expiredProcessed: { type: Boolean, default: false }, // YENİ: vaxtı bitəndə çıxarılıb
  },
  { timestamps: true },
);

userItemSchema.index({ user: 1, item: 1 }, { unique: true }); // eyni əşya iki dəfə alınmır
userItemSchema.index({ user: 1, createdAt: -1 });
userItemSchema.index({ expiresAt: 1, expiredProcessed: 1 }); // YENİ: vaxtı bitənlər

module.exports = mongoose.model('UserItem', userItemSchema);
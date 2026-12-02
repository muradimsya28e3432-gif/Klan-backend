const mongoose = require('mongoose'); // mongoose

// İstifadəçidən istifadəçiyə birbaşa virtual hədiyyə (alanın kolleksiyasına düşür)
const userGiftSchema = new mongoose.Schema(
  {
    from: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    to: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    category: { type: Number, required: true, min: 0, max: 9 },
    sub: { type: Number, required: true, min: 0, max: 9 },
    giftName: { type: String, required: true, maxlength: 60 },
    price: { type: Number, required: true, min: 1 }, // qəpik
    message: { type: String, trim: true, maxlength: 140, default: '' },
  },
  { timestamps: true },
);

userGiftSchema.index({ to: 1, createdAt: -1 }); // aldıqlarım / kolleksiya
userGiftSchema.index({ from: 1, createdAt: -1 }); // göndərdiklərim

module.exports = mongoose.model('UserGift', userGiftSchema);
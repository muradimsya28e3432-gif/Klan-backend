const mongoose = require('mongoose'); // mongoose

const userItemSchema = new mongoose.Schema( // istifadəçinin inventarı
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', required: true },
    price: { type: Number, default: 0, min: 0 }, // alış qiyməti (qəpik)
  },
  { timestamps: true },
);

userItemSchema.index({ user: 1, item: 1 }, { unique: true }); // eyni əşya iki dəfə alınmır
userItemSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('UserItem', userItemSchema);
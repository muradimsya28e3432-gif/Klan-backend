const mongoose = require('mongoose'); // mongoose

const userBlockSchema = new mongoose.Schema( // istifadəçinin başqasını bloklaması
  {
    blocker: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // bloklayan
    blocked: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // bloklanan
  },
  { timestamps: true },
);

userBlockSchema.index({ blocker: 1, blocked: 1 }, { unique: true }); // eyni blok iki dəfə yazılmasın
userBlockSchema.index({ blocked: 1 }); // "məni kim bloklayıb" sorğusu

module.exports = mongoose.model('UserBlock', userBlockSchema); // modeli verir
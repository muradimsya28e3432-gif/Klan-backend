const mongoose = require('mongoose'); // mongoose

const announcementSchema = new mongoose.Schema( // klan elanı
  {
    clan: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', required: true }, // klan
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // müəllif
    authorName: { type: String, required: true, maxlength: 20 }, // müəllifin adı
    title: { type: String, trim: true, maxlength: 80, default: '' }, // başlıq (istəyə bağlı)
    text: { type: String, required: true, trim: true, maxlength: 1000 }, // mətn
    pinned: { type: Boolean, default: false }, // sancılıb?
  },
  { timestamps: true },
);

announcementSchema.index({ clan: 1, pinned: -1, createdAt: -1 }); // siyahı sürəti

module.exports = mongoose.model('ClanAnnouncement', announcementSchema); // modeli verir
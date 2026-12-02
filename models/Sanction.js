const mongoose = require('mongoose'); // mongoose

// Moderasiya tədbirləri jurnalı: xəbərdarlıq, çatda susdurma, müvəqqəti dayandırma, blok
const sanctionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['warn', 'mute', 'unmute', 'suspend', 'unsuspend', 'ban', 'unban'], required: true },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    until: { type: Date, default: null }, // mute / suspend bitmə vaxtı
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    report: { type: mongoose.Schema.Types.ObjectId, default: null }, // hansı şikayətə görə
  },
  { timestamps: true },
);

sanctionSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('Sanction', sanctionSchema);
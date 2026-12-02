const mongoose = require('mongoose'); // mongoose

// Saxta hesab, bot və xal manipulyasiyası siqnalları (moderator yoxlayır)
const abuseFlagSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['multi_account', 'collusion', 'gift_velocity', 'report_volume', 'other'], required: true },
    key: { type: String, required: true, maxlength: 120 }, // təkrar siqnal yaranmasın (növ + istifadəçi + gün)
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    related: { type: [mongoose.Schema.Types.ObjectId], default: [] }, // əlaqəli hesablar
    status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    note: { type: String, maxlength: 300, default: '' },
  },
  { timestamps: true },
);

abuseFlagSchema.index({ key: 1 }, { unique: true });
abuseFlagSchema.index({ status: 1, createdAt: -1 });
abuseFlagSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('AbuseFlag', abuseFlagSchema);
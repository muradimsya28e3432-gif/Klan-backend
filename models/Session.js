const mongoose = require('mongoose'); // mongoose

// Giriş sessiyaları (cihazlar): siyahı, tək cihazdan çıxış, şübhəli giriş bildirişi
const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    sid: { type: String, required: true, unique: true },
    ip: { type: String, maxlength: 64, default: '' },
    userAgent: { type: String, maxlength: 300, default: '' },
    suspicious: { type: Boolean, default: false }, // əvvəl görünməyən IP + cihaz
    lastSeenAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

sessionSchema.index({ user: 1, revokedAt: 1, lastSeenAt: -1 });
sessionSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 120 * 24 * 3600 }); // 120 gün aktivliksiz sessiya silinir

module.exports = mongoose.model('Session', sessionSchema);
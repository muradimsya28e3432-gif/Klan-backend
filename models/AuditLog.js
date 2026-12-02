const mongoose = require('mongoose'); // mongoose

// Admin və moderator hərəkətlərinin dəyişməz jurnalı (pul əməliyyatları daxil)
const auditSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // null = sistem
    actorRole: { type: String, maxlength: 20, default: 'system' },
    action: { type: String, required: true, maxlength: 60 }, // məs: payout.approve, user.ban
    targetType: { type: String, maxlength: 30, default: '' },
    targetId: { type: String, maxlength: 64, default: '' },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: { type: String, maxlength: 64, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditSchema.index({ createdAt: -1 });
auditSchema.index({ actor: 1, createdAt: -1 });
auditSchema.index({ action: 1, createdAt: -1 });
auditSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditSchema);
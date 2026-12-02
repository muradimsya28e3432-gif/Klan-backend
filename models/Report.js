const mongoose = require('mongoose'); // mongoose

// İstifadəçi, klan, paylaşım və şərh şikayətləri (mesaj şikayətləri: MessageReport)
const reportSchema = new mongoose.Schema(
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['user', 'clan', 'post', 'comment'], required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, required: true },
    targetUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // məzmunun sahibi / klanın lideri
    reason: { type: String, enum: ['spam', 'abuse', 'harassment', 'inappropriate', 'fake', 'cheating', 'other'], required: true },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    snapshot: { type: mongoose.Schema.Types.Mixed, default: {} }, // məzmun silinsə də sübut qalsın
    status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open' },
    action: { type: String, enum: ['none', 'warn', 'mute', 'suspend', 'ban', 'delete', null], default: null }, // görülən tədbir
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    adminNote: { type: String, maxlength: 300, default: '' },
  },
  { timestamps: true },
);

reportSchema.index({ reporter: 1, targetType: 1, targetId: 1 }, { unique: true }); // eyni şeyə bir nəfər bir dəfə
reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ targetUser: 1, status: 1 });

module.exports = mongoose.model('Report', reportSchema);
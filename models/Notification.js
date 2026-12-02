const mongoose = require('mongoose'); // mongoose

// Saxlanılan bildirişlər (bildiriş mərkəzi). 90 gündən köhnələri avtomatik silinir.
const CATEGORIES = ['message', 'invite', 'battle', 'gift', 'transaction', 'social', 'system', 'security'];

const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    category: { type: String, enum: CATEGORIES, required: true }, // mesaj / dəvət / döyüş / hədiyyə / əməliyyat / sosial / sistem / təhlükəsizlik
    type: { type: String, required: true, maxlength: 40 }, // məs: friend_request, battle_challenge
    title: { type: String, required: true, maxlength: 160 },
    body: { type: String, maxlength: 300, default: '' },
    data: { type: mongoose.Schema.Types.Mixed, default: {} }, // frontend keçid üçün (userId, duelId ...)
    key: { type: String, maxlength: 80 }, // eyni mənbədən gələnləri birləşdirmək üçün (məs: eyni adamın mesajları)
    count: { type: Number, min: 1 }, // birləşdirilmiş say (yoxdursa 1)
    read: { type: Boolean, default: false },
    readAt: { type: Date },
  },
  { timestamps: true },
);

notificationSchema.index({ user: 1, read: 1, createdAt: -1 });
notificationSchema.index({ user: 1, category: 1, createdAt: -1 });
notificationSchema.index({ user: 1, key: 1, read: 1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 }); // 90 gün

module.exports = mongoose.model('Notification', notificationSchema);
module.exports.CATEGORIES = CATEGORIES;
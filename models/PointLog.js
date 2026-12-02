const mongoose = require('mongoose'); // mongoose

// Xal / XP / reytinq dəyişikliklərinin tarixçəsi (audit + gündəlik/həftəlik/aylıq cədvəllər). 400 gündən köhnələri silinir.
const pointLogSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, required: true }, // User / Clan / ChatGroup
    ownerType: { type: String, enum: ['user', 'clan', 'team'], required: true },
    kind: { type: String, enum: ['xp', 'season', 'rating', 'clanPoints'], required: true },
    delta: { type: Number, required: true },
    reason: { type: String, maxlength: 60, default: '' }, // gift, battle_win, achievement:first_gift ...
    ref: { type: String, maxlength: 64, default: '' }, // əlaqəli döyüş / turnir ID
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

pointLogSchema.index({ owner: 1, kind: 1, createdAt: -1 });
pointLogSchema.index({ ownerType: 1, kind: 1, createdAt: -1 });
pointLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 24 * 3600 });

module.exports = mongoose.model('PointLog', pointLogSchema);
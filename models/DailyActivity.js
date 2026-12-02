const mongoose = require('mongoose'); // mongoose

// Gündəlik aktivlik (DAU / MAU / geri dönüş göstəriciləri üçün): istifadəçi + gün (Bakı vaxtı)
const dailyActivitySchema = new mongoose.Schema(
  {
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

dailyActivitySchema.index({ day: 1, user: 1 }, { unique: true });
dailyActivitySchema.index({ user: 1, day: 1 });
dailyActivitySchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 24 * 3600 });

module.exports = mongoose.model('DailyActivity', dailyActivitySchema);
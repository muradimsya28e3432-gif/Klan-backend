const mongoose = require('mongoose'); // mongoose

// Təkrarlanan turnir: gündəlik / həftəlik / aylıq / mövsümi. Taymer vaxtı çatanda yeni turnir yaradır.
const scheduleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 24 }, // turnir adının əsası (tarix əlavə olunur)
    kind: { type: String, enum: ['user', 'clan'], required: true },
    size: { type: Number, enum: [4, 8, 16, 32], required: true },
    period: { type: String, enum: ['daily', 'weekly', 'monthly', 'season'], required: true },
    matchMinutes: { type: Number, default: 30, min: 5, max: 1440 },
    registrationMinutes: { type: Number, default: 60, min: 5, max: 10080 }, // yaradılandan başlamağa qədər qeydiyyat müddəti
    prizeXp: { type: Number, default: 300, min: 0, max: 10000 },
    minLevel: { type: Number, default: 1, min: 1, max: 100 },
    nextRunAt: { type: Date, default: null }, // növbəti yaradılma vaxtı (season üçün istifadə olunmur)
    lastSeason: { type: Number, default: null }, // mövsümi: son turnir yaradılan mövsüm
    lastTournament: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', default: null },
    active: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

scheduleSchema.index({ active: 1, nextRunAt: 1 });

module.exports = mongoose.model('TournamentSchedule', scheduleSchema);
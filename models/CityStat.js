const mongoose = require('mongoose'); // mongoose

// Şəhərlərarası duellərin şəhər üzrə statistikası (şəhər reytinqi)
const cityStatSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 30 }, // görünən ad
    nameLower: { type: String, required: true, unique: true }, // açar
    duels: { type: Number, default: 0, min: 0 },
    wins: { type: Number, default: 0, min: 0 },
    losses: { type: Number, default: 0, min: 0 },
    draws: { type: Number, default: 0, min: 0 },
    points: { type: Number, default: 0, min: 0 }, // bütün duellərdə toplanan hədiyyə dəyəri (qəpik)
    lastDuelAt: { type: Date },
  },
  { timestamps: true },
);

cityStatSchema.index({ wins: -1 });
cityStatSchema.index({ points: -1 });

module.exports = mongoose.model('CityStat', cityStatSchema);
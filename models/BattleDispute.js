const mongoose = require('mongoose'); // mongoose

// Döyüş nəticəsinə etiraz: etiraz müddəti ərzində iştirakçı tərəf açır, admin baxır
const battleDisputeSchema = new mongoose.Schema(
  {
    duel: { type: mongoose.Schema.Types.ObjectId, ref: 'Duel', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // etiraz edən
    username: { type: String, required: true, maxlength: 20 },
    side: { type: String, enum: ['A', 'B', null], default: null }, // etiraz edənin tərəfi
    reason: { type: String, enum: ['cheating', 'technical', 'wrong_result', 'rules', 'other'], required: true }, // səbəb
    note: { type: String, trim: true, maxlength: 500, default: '' }, // izah
    evidenceUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i }, // sübut (şəkil / video linki)
    status: { type: String, enum: ['open', 'resolved'], default: 'open' },
    outcome: { type: String, enum: ['uphold', 'override', 'void', null], default: null }, // admin qərarı
    adminNote: { type: String, maxlength: 300, default: '' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
  },
  { timestamps: true },
);

battleDisputeSchema.index({ duel: 1, user: 1 }, { unique: true }); // bir nəfər bir döyüşə bir dəfə etiraz edir
battleDisputeSchema.index({ status: 1, createdAt: -1 }); // admin siyahısı

module.exports = mongoose.model('BattleDispute', battleDisputeSchema);
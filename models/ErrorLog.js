const mongoose = require('mongoose'); // mongoose

// Server xətaları (5xx) — admin paneldə baxmaq üçün. 30 gündən köhnələri silinir.
const errorLogSchema = new mongoose.Schema(
  {
    status: { type: Number, default: 500 },
    message: { type: String, maxlength: 500 },
    stack: { type: String, maxlength: 4000 },
    method: { type: String, maxlength: 10 },
    path: { type: String, maxlength: 300 },
    user: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

errorLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

module.exports = mongoose.model('ErrorLog', errorLogSchema);
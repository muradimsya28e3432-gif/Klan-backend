const mongoose = require('mongoose'); // mongoose

// Admin tərəfindən dəyişdirilən platforma parametrləri (xal və reytinq qaydaları)
const settingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, maxlength: 60 },
    value: { type: mongoose.Schema.Types.Mixed, required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Setting', settingSchema);
const mongoose = require('mongoose'); // mongoose

// Platforma yenilikləri (ana səhifədə göstərilir, admin yazır)
const newsSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 5000 },
    imageUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i },
    category: { type: String, enum: ['update', 'event', 'tournament', 'maintenance', 'other'], default: 'update' },
    pinned: { type: Boolean, default: false },
    published: { type: Boolean, default: true, index: true },
    publishedAt: { type: Date, default: Date.now },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

newsSchema.index({ published: 1, pinned: -1, publishedAt: -1 });

module.exports = mongoose.model('News', newsSchema);
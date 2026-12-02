const mongoose = require('mongoose'); // mongoose

const REACTIONS = ['like', 'love', 'fire', 'haha', 'wow', 'sad']; // reaksiya növləri

// İcma paylaşımı
const postSchema = new mongoose.Schema(
  {
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, trim: true, maxlength: 1000, default: '' },
    imageUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i },
    visibility: { type: String, enum: ['public', 'followers'], default: 'public' }, // hamı / yalnız izləyicilər
    reactions: Object.fromEntries(REACTIONS.map((r) => [r, { type: Number, default: 0, min: 0 }])), // növ üzrə sayğac
    reactionCount: { type: Number, default: 0, min: 0 },
    commentCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

postSchema.index({ createdAt: -1 });
postSchema.index({ author: 1, createdAt: -1 });
postSchema.index({ visibility: 1, createdAt: -1 });

module.exports = mongoose.model('Post', postSchema);
module.exports.REACTIONS = REACTIONS;
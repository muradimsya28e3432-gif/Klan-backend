const mongoose = require('mongoose'); // mongoose
const { REACTIONS } = require('./Post'); // növlər

const reactionSchema = new mongoose.Schema( // istifadəçinin paylaşıma reaksiyası (bir nəfər = bir reaksiya)
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: REACTIONS, required: true },
  },
  { timestamps: true },
);

reactionSchema.index({ post: 1, user: 1 }, { unique: true });

module.exports = mongoose.model('Reaction', reactionSchema);
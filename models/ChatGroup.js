const mongoose = require('mongoose'); // mongoose

const memberSchema = new mongoose.Schema( // qrup üzvü
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // istifadəçi
    role: { type: String, enum: ['owner', 'admin', 'member'], default: 'member' }, // rol
    joinedAt: { type: Date, default: Date.now }, // qoşulma vaxtı
  },
  { _id: false },
);

// Qrup həm çat, həm də KOMANDA kimi işləyir (komanda döyüşləri: qrup vs qrup)
const chatGroupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 30, match: /^[\p{L}0-9_ ]+$/u }, // qrup adı
    avatarUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i }, // qrup şəkli (https)
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // sahib
    members: { type: [memberSchema], default: [] }, // üzvlər
    memberCount: { type: Number, default: 1, min: 0 }, // üzv sayı
    lastMessageAt: { type: Date, default: Date.now }, // siyahını sıralamaq üçün
    // ---------- YENİ: komanda statistikası ----------
    rating: { type: Number, default: 1000 }, // komanda Elo reytinqi
    wins: { type: Number, default: 0, min: 0 }, // komanda döyüşü qələbələri
    losses: { type: Number, default: 0, min: 0 },
    draws: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

chatGroupSchema.index({ 'members.user': 1, lastMessageAt: -1 }); // "mənim qruplarım"
chatGroupSchema.index({ rating: -1 }); // YENİ: komanda reytinqi

module.exports = mongoose.model('ChatGroup', chatGroupSchema);
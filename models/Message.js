const mongoose = require('mongoose'); // mongoose
const ApiError = require('../utils/ApiError'); // xəta sinfi

const messageSchema = new mongoose.Schema(
  {
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderName: { type: String, required: true, maxlength: 20 },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    clan: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatGroup', default: null },
    type: { type: String, enum: ['global', 'private', 'clan', 'group'], required: true },
    text: { type: String, required: true, maxlength: 300 },
    unread: { type: Boolean }, // yalnız şəxsi mesajlarda
    readAt: { type: Date },
  },
  { timestamps: true },
);

messageSchema.index({ type: 1, createdAt: -1 }); // ümumi çat
messageSchema.index({ sender: 1, recipient: 1, createdAt: -1 }); // şəxsi çat
messageSchema.index({ recipient: 1, createdAt: -1 }); // YENİ: söhbətlər siyahısı (gələnlər)
messageSchema.index({ clan: 1, createdAt: -1 }); // klan çatı
messageSchema.index({ group: 1, createdAt: -1 }); // qrup çatı
messageSchema.index({ recipient: 1, unread: 1, sender: 1 }); // oxunmamış sayğacı

messageSchema.statics.toDTO = function (m) {
  return { id: m._id, sender: m.sender, senderName: m.senderName, recipient: m.recipient, clan: m.clan, group: m.group || null, type: m.type, text: m.text, readAt: m.readAt || null, createdAt: m.createdAt };
};

messageSchema.statics.post = async function ({ sender, senderName, recipient = null, clan = null, group = null, text }) {
  const clean = String(text == null ? '' : text).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (!clean || clean.length > 300) throw new ApiError(400, 'Mesaj 1-300 simvol olmalıdır');
  const type = group ? 'group' : clan ? 'clan' : recipient ? 'private' : 'global';
  const doc = await this.create({ sender, senderName, recipient, clan, group, type, text: clean, ...(type === 'private' ? { unread: true } : {}) });
  return this.toDTO(doc);
};

module.exports = mongoose.model('Message', messageSchema);
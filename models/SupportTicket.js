const mongoose = require('mongoose'); // mongoose

const messageSchema = new mongoose.Schema({
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  staff: { type: Boolean, default: false }, // dəstək komandasının cavabıdır
  text: { type: String, required: true, trim: true, maxlength: 2000 },
  at: { type: Date, default: Date.now },
}, { _id: true });

// Dəstək müraciəti (mübahisəli əməliyyatlar daxil)
const ticketSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    category: { type: String, enum: ['transaction', 'payment', 'payout', 'account', 'battle', 'report', 'other'], required: true },
    subject: { type: String, required: true, trim: true, maxlength: 120 },
    refType: { type: String, enum: ['transaction', 'payout', 'order', 'duel', null], default: null }, // mübahisəli obyekt
    refId: { type: String, maxlength: 64, default: '' },
    status: { type: String, enum: ['open', 'answered', 'resolved', 'closed'], default: 'open' }, // açıq / cavablandı / həll olundu / bağlandı
    messages: { type: [messageSchema], default: [] },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    lastMessageAt: { type: Date, default: Date.now },
    closedAt: { type: Date },
  },
  { timestamps: true },
);

ticketSchema.index({ user: 1, createdAt: -1 });
ticketSchema.index({ status: 1, lastMessageAt: -1 });

module.exports = mongoose.model('SupportTicket', ticketSchema);
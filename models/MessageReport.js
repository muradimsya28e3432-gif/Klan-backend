const mongoose = require('mongoose'); // mongoose

const messageReportSchema = new mongoose.Schema( // mesaj şikayəti
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // şikayət edən
    reportedUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // mesajın sahibi
    message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true }, // mesaj
    reason: { type: String, enum: ['spam', 'abuse', 'harassment', 'inappropriate', 'other'], required: true }, // səbəb
    note: { type: String, trim: true, maxlength: 300, default: '' }, // əlavə izah
    snapshot: { // mesaj silinsə də sübut qalsın
      _id: false,
      text: { type: String, maxlength: 300 },
      senderName: { type: String, maxlength: 20 },
      type: { type: String, maxlength: 10 },
      createdAt: { type: Date },
    },
    status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open' }, // vəziyyət
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // baxan admin
    reviewedAt: { type: Date }, // baxılma vaxtı
    adminNote: { type: String, maxlength: 200 }, // admin qeydi
  },
  { timestamps: true },
);

messageReportSchema.index({ reporter: 1, message: 1 }, { unique: true }); // eyni mesaj 1 nəfərdən bir dəfə
messageReportSchema.index({ status: 1, createdAt: -1 }); // admin siyahısı
messageReportSchema.index({ message: 1, status: 1 }); // eyni mesajın şikayətləri

module.exports = mongoose.model('MessageReport', messageReportSchema); // modeli verir
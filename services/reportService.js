const Message = require('../models/Message'); // mesaj
const MessageReport = require('../models/MessageReport'); // şikayət
const ChatGroup = require('../models/ChatGroup'); // qrup
const User = require('../models/User'); // istifadəçi
const ApiError = require('../utils/ApiError'); // xəta sinfi

async function canSee(userId, msg) { // istifadəçi bu mesajı görə bilirmi? (görmədiyi mesajı şikayət edə bilməz)
  if (msg.type === 'global') return true;
  if (msg.type === 'private') return String(msg.recipient) === String(userId);
  if (msg.type === 'group') return !!(await ChatGroup.exists({ _id: msg.group, 'members.user': userId }));
  if (msg.type === 'clan') return !!(await User.exists({ _id: userId, clan: msg.clan }));
  return false;
}

async function create(reporterId, messageId, reason, note = '') { // şikayət yarat
  const msg = await Message.findById(messageId).lean();
  if (!msg || !(await canSee(reporterId, msg))) throw new ApiError(404, 'Mesaj tapılmadı'); // varlığı açıqlanmır
  if (String(msg.sender) === String(reporterId)) throw new ApiError(400, 'Öz mesajınızı şikayət edə bilməzsiniz');
  try {
    const r = await MessageReport.create({
      reporter: reporterId, reportedUser: msg.sender, message: msg._id, reason, note: String(note || '').slice(0, 300),
      snapshot: { text: msg.text, senderName: msg.senderName, type: msg.type, createdAt: msg.createdAt },
    });
    return { id: r._id, status: r.status };
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu mesajı artıq şikayət etmisiniz');
    throw e;
  }
}

const listForAdmin = (status, page = 1, limit = 20) => MessageReport.find(status ? { status } : {}) // admin siyahısı
  .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
  .populate('reporter reportedUser', 'username').lean();

async function resolve(reportId, adminId, action, note = '', deleteMessage = false) { // admin qərarı
  if (deleteMessage && action !== 'resolved') throw new ApiError(400, 'Mesaj yalnız "resolved" qərarı ilə silinə bilər');
  const mark = { reviewedBy: adminId, reviewedAt: new Date(), adminNote: String(note || '').slice(0, 200) };
  const report = await MessageReport.findOneAndUpdate({ _id: reportId, status: 'open' }, { $set: { status: action, ...mark } }, { new: true });
  if (!report) throw new ApiError(409, 'Şikayət tapılmadı və ya artıq işlənib');
  if (action === 'resolved') await MessageReport.updateMany({ message: report.message, status: 'open' }, { $set: { status: 'resolved', ...mark } }); // eyni mesajın digər şikayətləri
  if (deleteMessage) await Message.deleteOne({ _id: report.message });
  console.warn(`🛡️ AUDIT: admin ${adminId} şikayət ${report._id} üçün "${action}" qərarı verdi${deleteMessage ? ' (mesaj silindi)' : ''}`);
  return report;
}

module.exports = { create, listForAdmin, resolve };
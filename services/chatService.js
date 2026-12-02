const Message = require('../models/Message'); // mesaj
const User = require('../models/User'); // istifadəçi
const ChatGroup = require('../models/ChatGroup'); // qrup
const blockService = require('./blockService'); // bloklama
const privacyService = require('./privacyService'); // "kim mesaj yaza bilər" parametri
const moderationService = require('./moderationService'); // YENİ: susdurulmuş istifadəçi yaza bilməz
const socket = require('./socket'); // canlı yayım
const { isStaff } = require('../utils/permissions'); // YENİ: moderator mesaj silə bilər
const ApiError = require('../utils/ApiError'); // xəta sinfi

const ID_RE = /^[a-f\d]{24}$/i; // ObjectId formatı

async function sendGlobal(user, text) { // ümumi çat
  await moderationService.assertCanPost(user); // YENİ
  const dto = await Message.post({ sender: user._id, senderName: user.username, text });
  socket.emitChat('global', user._id, dto); // bloklayanlara getmir
  return dto;
}

async function sendPrivate(user, to, text) { // şəxsi mesaj
  const toId = String(to || '');
  if (!ID_RE.test(toId) || toId === String(user._id)) throw new ApiError(400, 'Alıcı yanlışdır');
  await moderationService.assertCanPost(user); // YENİ
  if (!(await User.exists({ _id: toId, isBanned: false }))) throw new ApiError(404, 'İstifadəçi tapılmadı');
  await blockService.assertCanInteract(user._id, toId); // hər iki istiqamətdə blok
  const replying = await Message.exists({ type: 'private', sender: toId, recipient: user._id }); // qarşı tərəf əvvəl yazıbsa cavab vermək olar
  if (!replying) await privacyService.assertAllowed(user._id, toId, 'privateMessages'); // məxfilik
  const dto = await Message.post({ sender: user._id, senderName: user.username, recipient: toId, text });
  socket.emitToUser(toId, 'chat:message', dto);
  socket.emitToUser(String(user._id), 'chat:message', dto);
  return dto;
}

async function sendClan(user, text) { // klan çatı (üzvlük həmişə bazadan yoxlanır)
  const fresh = await User.findById(user._id).select('clan isBanned mutedUntil').lean();
  if (!fresh || fresh.isBanned || !fresh.clan) throw new ApiError(403, 'Klanda deyilsiniz');
  moderationService.assertNotMuted(fresh); // YENİ
  const dto = await Message.post({ sender: user._id, senderName: user.username, clan: fresh.clan, text });
  socket.emitChat(`clan:${fresh.clan}`, user._id, dto);
  return dto;
}

async function sendGroup(user, groupId, text) { // qrup çatı
  const gid = String(groupId || '');
  if (!ID_RE.test(gid)) throw new ApiError(400, 'Qrup ID yanlışdır');
  await moderationService.assertCanPost(user); // YENİ
  if (!(await ChatGroup.exists({ _id: gid, 'members.user': user._id }))) throw new ApiError(403, 'Bu qrupun üzvü deyilsiniz');
  const dto = await Message.post({ sender: user._id, senderName: user.username, group: gid, text });
  ChatGroup.updateOne({ _id: gid }, { $set: { lastMessageAt: new Date() } }).catch(() => {}); // siyahı sırası
  socket.emitChat(`group:${gid}`, user._id, dto);
  return dto;
}

// YENİ: mesajı silmək — müəllif öz mesajını, moderator/admin istənilən mesajı
async function deleteMessage(user, messageId) {
  if (!ID_RE.test(String(messageId || ''))) throw new ApiError(400, 'Yanlış ID');
  const m = await Message.findById(messageId).lean();
  if (!m) throw new ApiError(404, 'Mesaj tapılmadı');
  const own = String(m.sender) === String(user._id);
  if (!own && !isStaff(user.role)) throw new ApiError(403, 'Bu mesajı silə bilməzsiniz');
  await Message.deleteOne({ _id: m._id });
  const payload = { id: m._id, type: m.type };
  if (m.type === 'global') socket.emitGlobal('chat:deleted', payload);
  else if (m.type === 'private') { socket.emitToUser(String(m.sender), 'chat:deleted', payload); socket.emitToUser(String(m.recipient), 'chat:deleted', payload); }
  else if (m.type === 'clan') socket.emitToClan(String(m.clan), 'chat:deleted', payload);
  else if (m.type === 'group') socket.emitToGroup(String(m.group), 'chat:deleted', payload);
  if (!own) console.warn(`🛡️ AUDIT: ${user.role} ${user._id} mesajı sildi ${m._id}`);
  return { deleted: true, byStaff: !own, message: { id: m._id, sender: m.sender, senderName: m.senderName, type: m.type, text: m.text } };
}

module.exports = { sendGlobal, sendPrivate, sendClan, sendGroup, deleteMessage };
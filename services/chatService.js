const Message = require('../models/Message'); // mesaj
const User = require('../models/User'); // istifadəçi
const ChatGroup = require('../models/ChatGroup'); // qrup
const blockService = require('./blockService'); // bloklama
const privacyService = require('./privacyService'); // YENİ: "kim mesaj yaza bilər" parametri
const socket = require('./socket'); // canlı yayım
const ApiError = require('../utils/ApiError'); // xəta sinfi

const ID_RE = /^[a-f\d]{24}$/i; // ObjectId formatı

async function sendGlobal(user, text) { // ümumi çat
  const dto = await Message.post({ sender: user._id, senderName: user.username, text });
  socket.emitChat('global', user._id, dto); // bloklayanlara getmir
  return dto;
}

async function sendPrivate(user, to, text) { // şəxsi mesaj
  const toId = String(to || '');
  if (!ID_RE.test(toId) || toId === String(user._id)) throw new ApiError(400, 'Alıcı yanlışdır');
  if (!(await User.exists({ _id: toId, isBanned: false }))) throw new ApiError(404, 'İstifadəçi tapılmadı');
  await blockService.assertCanInteract(user._id, toId); // hər iki istiqamətdə blok
  const replying = await Message.exists({ type: 'private', sender: toId, recipient: user._id }); // qarşı tərəf əvvəl yazıbsa cavab vermək olar
  if (!replying) await privacyService.assertAllowed(user._id, toId, 'privateMessages'); // YENİ: məxfilik
  const dto = await Message.post({ sender: user._id, senderName: user.username, recipient: toId, text });
  socket.emitToUser(toId, 'chat:message', dto);
  socket.emitToUser(String(user._id), 'chat:message', dto);
  return dto;
}

async function sendClan(user, text) { // klan çatı (üzvlük həmişə bazadan yoxlanır)
  const fresh = await User.findById(user._id).select('clan isBanned').lean();
  if (!fresh || fresh.isBanned || !fresh.clan) throw new ApiError(403, 'Klanda deyilsiniz');
  const dto = await Message.post({ sender: user._id, senderName: user.username, clan: fresh.clan, text });
  socket.emitChat(`clan:${fresh.clan}`, user._id, dto);
  return dto;
}

async function sendGroup(user, groupId, text) { // qrup çatı
  const gid = String(groupId || '');
  if (!ID_RE.test(gid)) throw new ApiError(400, 'Qrup ID yanlışdır');
  if (!(await ChatGroup.exists({ _id: gid, 'members.user': user._id }))) throw new ApiError(403, 'Bu qrupun üzvü deyilsiniz');
  const dto = await Message.post({ sender: user._id, senderName: user.username, group: gid, text });
  ChatGroup.updateOne({ _id: gid }, { $set: { lastMessageAt: new Date() } }).catch(() => {}); // siyahı sırası
  socket.emitChat(`group:${gid}`, user._id, dto);
  return dto;
}

module.exports = { sendGlobal, sendPrivate, sendClan, sendGroup };
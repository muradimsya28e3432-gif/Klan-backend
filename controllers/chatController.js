const Message = require('../models/Message'); // mesaj modeli
const User = require('../models/User'); // istifadəçi
const chatService = require('../services/chatService'); // mesaj göndərmə
const unreadService = require('../services/unreadService'); // oxunmamış sayğacı
const reportService = require('../services/reportService'); // şikayət
const blockService = require('../services/blockService'); // bloklama
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const beforeFilter = (before) => (before ? { createdAt: { $lt: new Date(before) } } : {}); // köhnə mesajları yükləmək üçün

const getGlobal = asyncHandler(async (req, res) => { // ümumi çat
  const { limit, before } = req.valid.query;
  const muted = await blockService.idsBlockedBy(req.user._id);
  const items = await Message.find({ type: 'global', sender: { $nin: muted }, ...beforeFilter(before) }).sort({ createdAt: -1 }).limit(limit);
  res.json({ success: true, data: items.reverse().map(Message.toDTO) });
});

const getPrivate = asyncHandler(async (req, res) => { // iki nəfər arasındakı yazışma
  const { limit, before } = req.valid.query;
  const me = req.user._id;
  const other = req.params.userId;
  const items = await Message.find({ type: 'private', $or: [{ sender: me, recipient: other }, { sender: other, recipient: me }], ...beforeFilter(before) })
    .sort({ createdAt: -1 }).limit(limit);
  res.json({ success: true, data: items.reverse().map(Message.toDTO) });
});

const conversations = asyncHandler(async (req, res) => { // şəxsi söhbətlər siyahısı (son mesaj + oxunmamış say)
  const me = req.user._id;
  const { limit } = req.valid.query;
  const muted = await blockService.idsBlockedBy(me);
  const rows = await Message.aggregate([
    { $match: { type: 'private', $or: [{ sender: me }, { recipient: me }] } },
    { $sort: { createdAt: -1 } },
    { $group: {
      _id: { $cond: [{ $eq: ['$sender', me] }, '$recipient', '$sender'] }, // qarşı tərəf
      last: { $first: '$$ROOT' },
      unread: { $sum: { $cond: [{ $and: [{ $eq: ['$recipient', me] }, { $eq: ['$unread', true] }] }, 1, 0] } },
    } },
    { $match: { _id: { $nin: muted } } },
    { $sort: { 'last.createdAt': -1 } },
    { $limit: limit },
  ]);
  const users = await User.find({ _id: { $in: rows.map((r) => r._id) } }).select('username avatarUrl isBanned').lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  res.json({ success: true, data: rows.filter((r) => byId.has(String(r._id))).map((r) => {
    const u = byId.get(String(r._id));
    return { userId: r._id, username: u.username, avatarUrl: u.avatarUrl || '', isBanned: !!u.isBanned, unread: Math.min(r.unread, 99), lastMessage: Message.toDTO(r.last) };
  }) });
});

const send = asyncHandler(async (req, res) => { // REST ilə mesaj (socket işləməzsə)
  const { text, to, scope } = req.body;
  const isPrivate = scope ? scope === 'private' : !!to; // YENİ: açıq scope; router "private + to yoxdur" halını artıq rədd edir
  const dto = isPrivate ? await chatService.sendPrivate(req.user, to, text) : await chatService.sendGlobal(req.user, text);
  res.status(201).json({ success: true, data: dto });
});

const unread = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await unreadService.summary(req.user._id) });
});

const markRead = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await unreadService.markRead(req.user._id, req.body.scope, req.body.id) });
});

const reportMessage = asyncHandler(async (req, res) => {
  const data = await reportService.create(req.user._id, req.params.id, req.body.reason, req.body.note);
  res.status(201).json({ success: true, data });
});

const deleteMessage = asyncHandler(async (req, res) => { // öz mesajını sil (moderator/admin istənilən mesajı)
  const data = await chatService.deleteMessage(req.user, req.params.id);
  if (data.byStaff) require('../services/auditService').log(req, 'chat.delete', { targetType: 'message', targetId: req.params.id, meta: data.message });
  res.json({ success: true, data: { deleted: true } });
});

module.exports = { getGlobal, getPrivate, conversations, send, unread, markRead, reportMessage, deleteMessage };
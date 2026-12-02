const Message = require('../models/Message'); // mesaj modeli
const chatService = require('../services/chatService'); // mesaj göndərmə
const unreadService = require('../services/unreadService'); // oxunmamış sayğacı
const reportService = require('../services/reportService'); // şikayət
const blockService = require('../services/blockService'); // bloklama
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const getGlobal = asyncHandler(async (req, res) => { // ümumi çat tarixçəsi
  const { limit } = req.valid.query; // limit
  const muted = await blockService.idsBlockedBy(req.user._id); // blokladıqlarımın mesajları gizlənir
  const items = await Message.find({ type: 'global', sender: { $nin: muted } }).sort({ createdAt: -1 }).limit(limit); // son mesajlar
  res.json({ success: true, data: items.reverse().map(Message.toDTO) }); // köhnədən yeniyə sıralayıb qaytarır
});

const getPrivate = asyncHandler(async (req, res) => { // iki nəfər arasındakı şəxsi yazışma
  const { limit } = req.valid.query; // limit
  const me = req.user._id; // mən
  const other = req.params.userId; // qarşı tərəf
  const items = await Message.find({ type: 'private', $or: [{ sender: me, recipient: other }, { sender: other, recipient: me }] }).sort({ createdAt: -1 }).limit(limit); // yalnız bu ikisinin mesajları
  res.json({ success: true, data: items.reverse().map(Message.toDTO) }); // cavab
});

const send = asyncHandler(async (req, res) => { // REST ilə mesaj göndər (socket işləməzsə ehtiyat)
  const { text, to } = req.body; // məlumat
  const dto = to ? await chatService.sendPrivate(req.user, to, text) : await chatService.sendGlobal(req.user, text); // blok yoxlaması servisdədir
  res.status(201).json({ success: true, data: dto }); // cavab
});

const unread = asyncHandler(async (req, res) => { // YENİ: bütün oxunmamış sayğaclar
  res.json({ success: true, data: await unreadService.summary(req.user._id) });
});

const markRead = asyncHandler(async (req, res) => { // YENİ: çatı oxunmuş say
  res.json({ success: true, data: await unreadService.markRead(req.user._id, req.body.scope, req.body.id) });
});

const reportMessage = asyncHandler(async (req, res) => { // YENİ: mesajı şikayət et
  const data = await reportService.create(req.user._id, req.params.id, req.body.reason, req.body.note);
  res.status(201).json({ success: true, data });
});

module.exports = { getGlobal, getPrivate, send, unread, markRead, reportMessage }; // xaricə verir
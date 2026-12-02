// YENİ: istifadəçi / klan / paylaşım / şərh şikayətləri (mesaj şikayəti: POST /api/chat/messages/:id/report)
const moderationService = require('../services/moderationService'); // şikayətlər
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const create = asyncHandler(async (req, res) => { // { targetType, targetId, reason, note? }
  res.status(201).json({ success: true, data: await moderationService.createReport(req.user, req.body) });
});

const mine = asyncHandler(async (req, res) => { // göndərdiyim şikayətlər və statusları
  res.json({ success: true, data: await moderationService.myReports(req.user._id, req.valid.query) });
});

module.exports = { create, mine };
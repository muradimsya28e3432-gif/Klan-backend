// YENİ: dəstək müraciətləri (istifadəçi tərəfi). Dəstək komandası: /api/admin/support
const supportService = require('../services/supportService'); // müraciətlər
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const create = asyncHandler(async (req, res) => { // { category, subject, message, refType?, refId? } — mübahisəli əməliyyat üçün refType: transaction | payout | order | duel
  res.status(201).json({ success: true, data: await supportService.create(req.user, req.body) });
});

const mine = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await supportService.mine(req.user._id, req.valid.query) });
});

const getOne = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await supportService.getMine(req.user._id, req.params.id) });
});

const reply = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await supportService.reply(req.user, req.params.id, req.body.text) });
});

const close = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await supportService.close(req.user._id, req.params.id) });
});

module.exports = { create, mine, getOne, reply, close };
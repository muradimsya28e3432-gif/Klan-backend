// YENİ: bildiriş mərkəzi — siyahı, oxunmamış say, oxundu, silmə, parametrlər
const notificationService = require('../services/notificationService'); // bildirişlər
const User = require('../models/User'); // parametrlər üçün
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const list = asyncHandler(async (req, res) => { // ?category=&unread=true&page=&limit=
  res.json({ success: true, data: await notificationService.list(req.user._id, req.valid.query) });
});

const counts = asyncHandler(async (req, res) => { // kateqoriyalar üzrə oxunmamış say (zəng ikonu üçün)
  res.json({ success: true, data: await notificationService.counts(req.user._id) });
});

const markRead = asyncHandler(async (req, res) => { // { ids: [...] } | { category } | { all: true }
  res.json({ success: true, data: await notificationService.markRead(req.user._id, req.body) });
});

const remove = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await notificationService.remove(req.user._id, req.params.id) });
});

const clear = asyncHandler(async (req, res) => { // ?all=true → hamısı, əks halda yalnız oxunmuşlar
  res.json({ success: true, data: await notificationService.clear(req.user._id, { readOnly: !req.valid.query.all }) });
});

const getSettings = asyncHandler(async (req, res) => {
  const u = await User.findById(req.user._id).select('notify').lean();
  res.json({ success: true, data: notificationService.settingsOf(u) });
});

const updateSettings = asyncHandler(async (req, res) => { // { message: false, battle: true, ... } (security həmişə açıqdır)
  res.json({ success: true, data: await notificationService.updateSettings(req.user._id, req.body) });
});

module.exports = { list, counts, markRead, remove, clear, getSettings, updateSettings };
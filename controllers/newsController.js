const newsService = require('../services/newsService'); // yeniliklər
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await newsService.list(req.valid.query) });
});

const getOne = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await newsService.getOne(req.params.id) });
});

module.exports = { list, getOne };
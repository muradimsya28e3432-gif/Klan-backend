const blockService = require('../services/blockService'); // bloklama məntiqi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const list = asyncHandler(async (req, res) => { // blokladıqlarım
  res.json({ success: true, data: await blockService.list(req.user._id) });
});

const block = asyncHandler(async (req, res) => { // blokla
  res.status(201).json({ success: true, data: await blockService.block(req.user._id, req.params.userId) });
});

const unblock = asyncHandler(async (req, res) => { // blokdan çıxar
  res.json({ success: true, data: await blockService.unblock(req.user._id, req.params.userId) });
});

module.exports = { list, block, unblock };
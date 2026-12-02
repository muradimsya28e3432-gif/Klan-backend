const shopService = require('../services/shopService'); // mağaza məntiqi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const catalog = asyncHandler(async (req, res) => { // vitrin
  res.json({ success: true, data: await shopService.catalog(req.user._id, req.valid.query.type) });
});

const inventory = asyncHandler(async (req, res) => { // aldıqlarım
  res.json({ success: true, data: await shopService.inventory(req.user._id) });
});

const buy = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await shopService.buy(req.user._id, req.params.id) });
});

const equip = asyncHandler(async (req, res) => { // geyindir / çıxar
  res.json({ success: true, data: await shopService.equip(req.user._id, req.body.type, req.body.itemId) });
});

module.exports = { catalog, inventory, buy, equip };
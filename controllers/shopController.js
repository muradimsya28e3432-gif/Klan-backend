const shopService = require('../services/shopService'); // mağaza məntiqi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const catalog = asyncHandler(async (req, res) => { // vitrin (YENİ: kolleksiyaya görə süzgəc)
  res.json({ success: true, data: await shopService.catalog(req.user._id, req.valid.query.type, req.valid.query.collection) });
});

const collections = asyncHandler(async (req, res) => { // YENİ: mövsümi / məhdud kolleksiyalar
  res.json({ success: true, data: await shopService.collections() });
});

const inventory = asyncHandler(async (req, res) => { // aldıqlarım (YENİ: bitmə vaxtı)
  res.json({ success: true, data: await shopService.inventory(req.user._id) });
});

const buy = asyncHandler(async (req, res) => { // al və ya müddətli əşyanı uzat
  res.status(201).json({ success: true, data: await shopService.buy(req.user._id, req.params.id) });
});

const equip = asyncHandler(async (req, res) => { // geyindir / çıxar
  res.json({ success: true, data: await shopService.equip(req.user._id, req.body.type, req.body.itemId) });
});

// ---------- YENİ: klan kosmetikası ----------
const clanCatalog = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await shopService.clanCatalog(req.user, req.valid.query.type) });
});

const clanInventory = asyncHandler(async (req, res) => { // istənilən klanın əşyaları
  res.json({ success: true, data: await shopService.clanInventory(req.params.clanId) });
});

const myClanInventory = asyncHandler(async (req, res) => {
  res.json({ success: true, data: req.user.clan ? await shopService.clanInventory(req.user.clan) : [] });
});

const buyForClan = asyncHandler(async (req, res) => { // lider / köməkçi
  res.status(201).json({ success: true, data: await shopService.buyForClan(req.user, req.params.id) });
});

const equipClan = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await shopService.equipClan(req.user, req.body.type, req.body.itemId) });
});

module.exports = { catalog, collections, inventory, buy, equip, clanCatalog, clanInventory, myClanInventory, buyForClan, equipClan };
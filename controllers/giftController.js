const giftService = require('../services/giftService'); // birbaşa hədiyyələr və kolleksiya
const { listGifts } = require('../utils/gifts'); // kataloq
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const catalog = asyncHandler(async (req, res) => { // bütün hədiyyələr (döyüş və birbaşa üçün eyni)
  res.json({ success: true, data: listGifts() });
});

const send = asyncHandler(async (req, res) => { // istifadəçiyə hədiyyə
  res.status(201).json({ success: true, data: await giftService.sendToUser(req.user, req.params.userId, req.body) });
});

const myCollection = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await giftService.collection(req.user, req.user._id) });
});

const userCollection = asyncHandler(async (req, res) => { // başqasının kolleksiyası (məxfilik nəzərə alınır)
  res.json({ success: true, data: await giftService.collection(req.user, req.params.userId) });
});

const received = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await giftService.received(req.user._id, req.valid.query) });
});

const sent = asyncHandler(async (req, res) => { // göndərmə tarixçəsi (döyüş + istifadəçi)
  res.json({ success: true, data: await giftService.sent(req.user._id, req.valid.query) });
});

const stats = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await giftService.stats(req.user._id) });
});

module.exports = { catalog, send, myCollection, userCollection, received, sent, stats };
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

const quote = asyncHandler(async (req, res) => { // YENİ: göndərməzdən əvvəl qiymət, balans və qazanılacaq xal
  const { category, sub, toUser, toClan, toDuel, side } = req.valid.query; // alıcı: istifadəçi / klan fondu / döyüş tərəfi
  res.json({ success: true, data: await giftService.quote(req.user._id, category, sub, { toUser, toClan, toDuel, side }) });
});

const sendClan = asyncHandler(async (req, res) => { // YENİ: klan fonduna hədiyyə
  res.status(201).json({ success: true, data: await giftService.sendToClan(req.user, req.params.clanId, req.body) });
});

const clanFund = asyncHandler(async (req, res) => { // YENİ: klan fondu (cəmi, ən çox töhfə verənlər, son hədiyyələr)
  res.json({ success: true, data: await giftService.clanFund(req.params.clanId, req.valid.query) });
});

module.exports = { catalog, quote, send, sendClan, clanFund, myCollection, userCollection, received, sent, stats };
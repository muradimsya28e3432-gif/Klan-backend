const duelService = require('../services/duelService'); // döyüş məntiqi
const { listGifts } = require('../utils/gifts'); // hədiyyə siyahısı
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const current = asyncHandler(async (req, res) => { // aktiv şəhər dueli (yoxdursa null)
  const duel = await duelService.getActiveDuel();
  res.json({ success: true, data: duel ? duelService.toDTO(duel) : null });
});

const getOne = asyncHandler(async (req, res) => { // istənilən növ döyüş
  const duel = await duelService.findById(req.params.id);
  res.json({ success: true, data: duelService.toDTO(duel) });
});

const history = asyncHandler(async (req, res) => { // bitmiş döyüşlər (kind ilə süzgəc)
  const { page, limit, kind } = req.valid.query;
  res.json({ success: true, data: await duelService.history(page, limit, kind) });
});

const gifts = asyncHandler(async (req, res) => {
  res.json({ success: true, data: listGifts() });
});

const gift = asyncHandler(async (req, res) => { // hədiyyə göndər (şəhər / fərdi / klan / turnir)
  const { side, category, sub } = req.body;
  const result = await duelService.sendGift({ userId: req.user._id, duelId: req.params.id, side, category, sub });
  res.json({ success: true, data: result });
});

module.exports = { current, getOne, history, gifts, gift };
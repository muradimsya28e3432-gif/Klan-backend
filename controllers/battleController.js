const battleService = require('../services/battleService'); // fərdi, klan və komanda döyüşləri
const duelService = require('../services/duelService'); // döyüşü tapmaq
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const list = asyncHandler(async (req, res) => { // aktiv / nəticə gözləyən / bitmiş döyüşlər
  res.json({ success: true, data: await battleService.list(req.valid.query) });
});

const mine = asyncHandler(async (req, res) => { // mənim, klanımın və komandalarımın döyüşləri
  res.json({ success: true, data: await battleService.mine(req.user) });
});

const incoming = asyncHandler(async (req, res) => { // gələn çağırışlar
  res.json({ success: true, data: await battleService.incoming(req.user) });
});

const detail = asyncHandler(async (req, res) => { // YENİ: döyüş ekranı (qaydalar, xal, statistika, əvvəlki görüşlər, təsdiq/etiraz)
  res.json({ success: true, data: await battleService.detail(req.user, req.params.id) });
});

const stats = asyncHandler(async (req, res) => { // YENİ: yalnız statistika (canlı yeniləmə üçün yüngül sorğu)
  const duel = await duelService.findById(req.params.id);
  res.json({ success: true, data: await battleService.stats(duel) });
});

const headToHead = asyncHandler(async (req, res) => { // YENİ: iki tərəfin əvvəlki qarşılaşmaları
  const duel = await duelService.findById(req.params.id);
  res.json({ success: true, data: await battleService.headToHead(duel, req.valid.query.limit) });
});

const challengeUser = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await battleService.challengeUser(req.user, req.params.userId, req.body.durationMin) });
});

const challengeClan = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await battleService.challengeClan(req.user, req.params.clanId, req.body.durationMin) });
});

const challengeTeam = asyncHandler(async (req, res) => { // 2 vs 2 / 5 vs 5: komanda adından, sabit heyətlə
  const { fromGroupId, durationMin, size, roster } = req.body;
  res.status(201).json({ success: true, data: await battleService.challengeTeam(req.user, fromGroupId, req.params.groupId, durationMin, { size, roster }) });
});

const accept = asyncHandler(async (req, res) => { // komanda döyüşündə body: { roster: [...] }
  res.json({ success: true, data: await battleService.accept(req.user, req.params.id, req.body) });
});

const decline = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await battleService.decline(req.user, req.params.id) });
});

const cancel = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await battleService.cancel(req.user, req.params.id) });
});

const confirm = asyncHandler(async (req, res) => { // YENİ: nəticəni təsdiqlə
  res.json({ success: true, data: await battleService.confirmResult(req.user, req.params.id) });
});

const dispute = asyncHandler(async (req, res) => { // YENİ: nəticəyə etiraz
  res.status(201).json({ success: true, data: await battleService.openDispute(req.user, req.params.id, req.body) });
});

module.exports = { list, mine, incoming, detail, stats, headToHead, challengeUser, challengeClan, challengeTeam, accept, decline, cancel, confirm, dispute };
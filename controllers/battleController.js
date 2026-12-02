const battleService = require('../services/battleService'); // fərdi və klan döyüşləri
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const list = asyncHandler(async (req, res) => { // aktiv / bitmiş döyüşlər
  res.json({ success: true, data: await battleService.list(req.valid.query) });
});

const mine = asyncHandler(async (req, res) => { // mənim və klanımın döyüşləri
  res.json({ success: true, data: await battleService.mine(req.user) });
});

const incoming = asyncHandler(async (req, res) => { // gələn çağırışlar
  res.json({ success: true, data: await battleService.incoming(req.user) });
});

const challengeUser = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await battleService.challengeUser(req.user, req.params.userId, req.body.durationMin) });
});

const challengeClan = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await battleService.challengeClan(req.user, req.params.clanId, req.body.durationMin) });
});

const challengeTeam = asyncHandler(async (req, res) => { // komanda (qrup) adından çağırış
  res.status(201).json({ success: true, data: await battleService.challengeTeam(req.user, req.body.fromGroupId, req.params.groupId, req.body.durationMin) });
});

const accept = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await battleService.accept(req.user, req.params.id) });
});

const decline = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await battleService.decline(req.user, req.params.id) });
});

const cancel = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await battleService.cancel(req.user, req.params.id) });
});

module.exports = { list, mine, incoming, challengeUser, challengeClan, challengeTeam, accept, decline, cancel };
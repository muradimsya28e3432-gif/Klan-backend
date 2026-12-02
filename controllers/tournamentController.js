const tournamentService = require('../services/tournamentService'); // turnir məntiqi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tournamentService.list(req.valid.query) });
});

const getOne = asyncHandler(async (req, res) => { // cədvəl + iştirakçılar + mənim vəziyyətim
  res.json({ success: true, data: await tournamentService.getOne(req.params.id, req.user) });
});

const register = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tournamentService.register(req.user, req.params.id) });
});

const unregister = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tournamentService.unregister(req.user, req.params.id) });
});

module.exports = { list, getOne, register, unregister };
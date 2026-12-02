const groupService = require('../services/groupService'); // qrup məntiqi
const chatService = require('../services/chatService'); // mesaj göndərmə
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const list = asyncHandler(async (req, res) => { // qruplarım
  res.json({ success: true, data: await groupService.listMine(req.user._id) });
});

const create = asyncHandler(async (req, res) => { // qrup yarat
  res.status(201).json({ success: true, data: await groupService.create(req.user, req.body.name, req.body.memberIds || []) });
});

const getOne = asyncHandler(async (req, res) => { // qrup + üzvlər
  res.json({ success: true, data: await groupService.getOne(req.params.id, req.user._id) });
});

const update = asyncHandler(async (req, res) => { // ad / şəkil
  res.json({ success: true, data: await groupService.update(req.params.id, req.user._id, req.body) });
});

const remove = asyncHandler(async (req, res) => { // qrupu sil
  res.json({ success: true, data: await groupService.deleteGroup(req.params.id, req.user._id) });
});

const addMembers = asyncHandler(async (req, res) => { // üzv əlavə et
  res.json({ success: true, data: await groupService.addMembers(req.params.id, req.user._id, req.body.userIds) });
});

const removeMember = asyncHandler(async (req, res) => { // üzvü çıxar
  res.json({ success: true, data: await groupService.removeMember(req.params.id, req.user._id, req.params.userId) });
});

const setRole = asyncHandler(async (req, res) => { // rol təyin et
  res.json({ success: true, data: await groupService.setRole(req.params.id, req.user._id, req.params.userId, req.body.role) });
});

const leave = asyncHandler(async (req, res) => { // qrupdan çıx
  res.json({ success: true, data: await groupService.leave(req.params.id, req.user._id) });
});

const history = asyncHandler(async (req, res) => { // mesaj tarixçəsi
  const { limit, before } = req.valid.query;
  res.json({ success: true, data: await groupService.history(req.params.id, req.user._id, limit, before) });
});

const send = asyncHandler(async (req, res) => { // mesaj göndər (REST ehtiyat yolu)
  res.status(201).json({ success: true, data: await chatService.sendGroup(req.user, req.params.id, req.body.text) });
});

module.exports = { list, create, getOne, update, remove, addMembers, removeMember, setRole, leave, history, send };
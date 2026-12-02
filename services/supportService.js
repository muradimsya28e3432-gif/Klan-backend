// Dəstək müraciətləri (mübahisəli əməliyyatlar daxil): istifadəçi yazır, dəstək komandası cavablandırır
const mongoose = require('mongoose'); // ID
const SupportTicket = require('../models/SupportTicket'); // müraciət
const Transaction = require('../models/Transaction'); // mübahisəli əməliyyat
const Payout = require('../models/Payout'); // çıxarış
const PaymentOrder = require('../models/PaymentOrder'); // ödəniş sifarişi
const Duel = require('../models/Duel'); // döyüş
const ApiError = require('../utils/ApiError'); // xəta sinfi

const MAX_OPEN = 5; // eyni anda açıq müraciət limiti
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, n);
const lazyNotify = () => require('./notificationService');

const REF_MODELS = { transaction: [Transaction, 'user'], payout: [Payout, 'user'], order: [PaymentOrder, 'user'], duel: [Duel, null] };

async function assertRef(userId, refType, refId) { // istifadəçi yalnız öz əməliyyatına müraciət edə bilər
  if (!refType) return;
  if (!mongoose.isValidObjectId(refId)) throw new ApiError(400, 'Əlaqəli obyektin ID-si yanlışdır');
  const [Model, ownerField] = REF_MODELS[refType];
  const q = { _id: refId, ...(ownerField ? { [ownerField]: userId } : {}) };
  if (!(await Model.exists(q))) throw new ApiError(404, 'Əlaqəli obyekt tapılmadı');
}

const msgDTO = (m) => ({ id: m._id, staff: !!m.staff, author: m.author && m.author.username ? { id: m.author._id, username: m.author.username } : { id: m.author }, text: m.text, at: m.at });
const toDTO = (t, full = false) => ({
  id: t._id, category: t.category, subject: t.subject, status: t.status, refType: t.refType || null, refId: t.refId || null,
  user: t.user && t.user.username ? { id: t.user._id, username: t.user.username } : t.user,
  assignedTo: t.assignedTo && t.assignedTo.username ? { id: t.assignedTo._id, username: t.assignedTo.username } : t.assignedTo || null,
  lastMessageAt: t.lastMessageAt, createdAt: t.createdAt, closedAt: t.closedAt || null, messageCount: (t.messages || []).length,
  ...(full ? { messages: (t.messages || []).map(msgDTO) } : {}),
});

async function create(user, { category, subject, message, refType = null, refId = '' }) {
  if ((await SupportTicket.countDocuments({ user: user._id, status: { $in: ['open', 'answered'] } })) >= MAX_OPEN) {
    throw new ApiError(429, `Eyni anda ən çox ${MAX_OPEN} açıq müraciətiniz ola bilər`);
  }
  await assertRef(user._id, refType, refId);
  const text = clean(message, 2000);
  if (!text) throw new ApiError(400, 'Mesaj boş ola bilməz');
  const t = await SupportTicket.create({
    user: user._id, category, subject: clean(subject, 120), refType: refType || null, refId: refType ? String(refId) : '',
    messages: [{ author: user._id, staff: false, text }],
  });
  return toDTO(t, true);
}

async function loadOwn(userId, id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const t = await SupportTicket.findOne({ _id: id, user: userId }).populate('messages.author', 'username');
  if (!t) throw new ApiError(404, 'Müraciət tapılmadı');
  return t;
}

async function mine(userId, { status, page = 1, limit = 20 } = {}) {
  const q = { user: userId, ...(status ? { status } : {}) };
  const [items, total] = await Promise.all([
    SupportTicket.find(q).sort({ lastMessageAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    SupportTicket.countDocuments(q),
  ]);
  return { items: items.map((t) => toDTO(t)), page, limit, total };
}

const getMine = async (userId, id) => toDTO(await loadOwn(userId, id), true);

async function reply(user, id, text) { // istifadəçinin əlavə yazması
  const t = await loadOwn(user._id, id);
  if (t.status === 'closed') throw new ApiError(409, 'Müraciət bağlanıb, yenisini açın');
  const msg = clean(text, 2000);
  if (!msg) throw new ApiError(400, 'Mesaj boş ola bilməz');
  if (t.messages.length >= 100) throw new ApiError(409, 'Müraciətdə mesaj limiti dolub');
  const updated = await SupportTicket.findByIdAndUpdate(t._id, {
    $push: { messages: { author: user._id, staff: false, text: msg, at: new Date() } },
    $set: { status: 'open', lastMessageAt: new Date() },
  }, { new: true }).populate('messages.author', 'username');
  return toDTO(updated, true);
}

async function close(userId, id) {
  const t = await SupportTicket.findOneAndUpdate({ _id: id, user: userId, status: { $ne: 'closed' } }, { $set: { status: 'closed', closedAt: new Date() } }, { new: true });
  if (!t) throw new ApiError(404, 'Müraciət tapılmadı və ya artıq bağlanıb');
  return toDTO(t);
}

// ---------- Dəstək komandası ----------

async function adminList({ status, category, page = 1, limit = 30 } = {}) {
  const q = { ...(status && status !== 'all' ? { status } : {}), ...(category ? { category } : {}) };
  const [items, total] = await Promise.all([
    SupportTicket.find(q).sort({ status: 1, lastMessageAt: 1 }).skip((page - 1) * limit).limit(limit).populate('user', 'username').populate('assignedTo', 'username').lean(),
    SupportTicket.countDocuments(q),
  ]);
  return { items: items.map((t) => toDTO(t)), page, limit, total };
}

async function adminGet(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const t = await SupportTicket.findById(id).populate('user', 'username balance').populate('assignedTo', 'username').populate('messages.author', 'username').lean();
  if (!t) throw new ApiError(404, 'Müraciət tapılmadı');
  let ref = null;
  if (t.refType && mongoose.isValidObjectId(t.refId)) { // mübahisəli obyektin məlumatı
    const [Model] = REF_MODELS[t.refType];
    ref = await Model.findById(t.refId).select('-cardEnc -key').lean();
  }
  return { ...toDTO(t, true), ref };
}

async function adminReply(staff, id, { text, status }) { // cavab + status (answered / resolved / closed)
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const msg = clean(text, 2000);
  const $set = { lastMessageAt: new Date(), assignedTo: staff._id, status: status || 'answered' };
  if (['resolved', 'closed'].includes($set.status)) $set.closedAt = new Date();
  const update = { $set, ...(msg ? { $push: { messages: { author: staff._id, staff: true, text: msg, at: new Date() } } } : {}) };
  if (!msg && !status) throw new ApiError(400, 'Mesaj və ya status lazımdır');
  const t = await SupportTicket.findByIdAndUpdate(id, update, { new: true }).populate('messages.author', 'username').populate('user', 'username');
  if (!t) throw new ApiError(404, 'Müraciət tapılmadı');
  lazyNotify().notify(t.user._id || t.user, {
    category: 'system', type: 'support_reply', title: `Dəstək: "${t.subject}"`,
    body: msg ? msg.slice(0, 120) : `Status: ${t.status}`, data: { ticketId: t._id }, key: `support:${t._id}`,
  }).catch(() => {});
  return toDTO(t, true);
}

module.exports = { create, mine, getMine, reply, close, adminList, adminGet, adminReply };
// Platforma yenilikləri (Ana səhifə)
const mongoose = require('mongoose'); // ID yoxlaması
const News = require('../models/News'); // model
const socket = require('./socket'); // canlı bildiriş
const ApiError = require('../utils/ApiError'); // xəta sinfi

const toDTO = (n, full = true) => ({
  id: n._id, title: n.title, category: n.category, imageUrl: n.imageUrl || '', pinned: n.pinned, published: n.published,
  publishedAt: n.publishedAt, ...(full ? { body: n.body } : { excerpt: n.body.length > 200 ? `${n.body.slice(0, 200)}…` : n.body }),
});

const visible = () => ({ published: true, publishedAt: { $lte: new Date() } }); // gələcək tarixli xəbər hələ görünmür

async function list({ page = 1, limit = 20, category } = {}) {
  const items = await News.find({ ...visible(), ...(category ? { category } : {}) })
    .sort({ pinned: -1, publishedAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
  return items.map((n) => toDTO(n, false));
}

async function latest(limit = 3) { return list({ page: 1, limit }); }

async function getOne(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const n = await News.findOne({ _id: id, ...visible() }).lean();
  if (!n) throw new ApiError(404, 'Xəbər tapılmadı');
  return toDTO(n);
}

// ---------- Admin ----------
async function adminList(page = 1, limit = 50) {
  const items = await News.find().sort({ publishedAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
  return items.map((n) => toDTO(n));
}

async function create(adminId, body) {
  const n = await News.create({ ...body, publishedAt: body.publishedAt ? new Date(body.publishedAt) : new Date(), author: adminId });
  if (n.published && n.publishedAt <= new Date()) socket.emitGlobal('news:published', toDTO(n, false));
  console.warn(`📰 AUDIT: admin ${adminId} xəbər yaratdı ${n._id}`);
  return toDTO(n);
}

async function update(adminId, id, patch) {
  if (patch.publishedAt) patch.publishedAt = new Date(patch.publishedAt);
  const n = await News.findByIdAndUpdate(id, { $set: patch }, { new: true, runValidators: true });
  if (!n) throw new ApiError(404, 'Xəbər tapılmadı');
  console.warn(`📰 AUDIT: admin ${adminId} xəbəri dəyişdi ${n._id}`);
  return toDTO(n);
}

async function remove(adminId, id) {
  const r = await News.deleteOne({ _id: id });
  if (r.deletedCount !== 1) throw new ApiError(404, 'Xəbər tapılmadı');
  console.warn(`📰 AUDIT: admin ${adminId} xəbəri sildi ${id}`);
  return { deleted: true };
}

module.exports = { list, latest, getOne, adminList, create, update, remove };
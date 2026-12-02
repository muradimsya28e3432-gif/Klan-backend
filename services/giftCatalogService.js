// Hədiyyə kataloqunun idarəsi: admin hədiyyənin adını, təsvirini, qiymətini dəyişə və ya satışdan çıxara bilər
const GiftItem = require('../models/GiftItem'); // dəyişikliklər
const gifts = require('../utils/gifts'); // standart kataloq
const ApiError = require('../utils/ApiError'); // xəta sinfi

async function load() { // bazadakı dəyişiklikləri yaddaşa yüklə
  const rows = await GiftItem.find().lean();
  gifts.setOverrides(rows);
  return rows.length;
}

const adminList = () => gifts.listGifts({ includeInactive: true });

async function update(category, sub, patch, by) {
  if (!gifts.fullGift(category, sub)) throw new ApiError(404, 'Hədiyyə tapılmadı');
  const $set = { updatedBy: by || null };
  if (patch.name !== undefined) $set.name = String(patch.name).trim().slice(0, 60);
  if (patch.description !== undefined) $set.description = String(patch.description).trim().slice(0, 200);
  if (patch.price !== undefined) $set.price = patch.price; // null = standart qiymət
  if (patch.active !== undefined) $set.active = !!patch.active;
  const before = gifts.fullGift(category, sub);
  await GiftItem.updateOne({ category, sub }, { $set }, { upsert: true, runValidators: true });
  await load();
  return { before, after: gifts.fullGift(category, sub) };
}

async function reset(category, sub) { // standarta qaytar
  if (!gifts.fullGift(category, sub)) throw new ApiError(404, 'Hədiyyə tapılmadı');
  await GiftItem.deleteOne({ category, sub });
  await load();
  return gifts.fullGift(category, sub);
}

module.exports = { load, adminList, update, reset };
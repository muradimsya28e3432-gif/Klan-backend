// Admin tərəfindən dəyişdirilə bilən xal və reytinq qaydaları (Setting modelində saxlanılır, yaddaşda keşlənir)
const Setting = require('../models/Setting'); // parametrlər
const ApiError = require('../utils/ApiError'); // xəta sinfi

const SCHEMA = { // açar → standart dəyər, hədlər, izah
  'xp.giftPerQepik': { default: 10, min: 1, max: 1000, label: 'Neçə qəpik hədiyyə = 1 XP' },
  'xp.supporterWin': { default: 50, min: 0, max: 10000, label: 'Qalib tərəfin dəstəkçisinə XP' },
  'xp.battleWin': { default: 80, min: 0, max: 10000, label: 'Fərdi döyüşdə qələbə XP' },
  'xp.battleDraw': { default: 25, min: 0, max: 10000, label: 'Fərdi döyüşdə heç-heçə XP' },
  'xp.battleLoss': { default: 10, min: 0, max: 10000, label: 'Fərdi döyüşdə məğlubiyyət XP' },
  'xp.teamWin': { default: 40, min: 0, max: 10000, label: 'Komanda döyüşündə qələbə (hər üzvə) XP' },
  'xp.teamDraw': { default: 15, min: 0, max: 10000, label: 'Komanda döyüşündə heç-heçə (hər üzvə) XP' },
  'xp.teamLoss': { default: 5, min: 0, max: 10000, label: 'Komanda döyüşündə məğlubiyyət (hər üzvə) XP' },
  'xp.medal1': { default: 200, min: 0, max: 100000, label: 'Mövsüm 1-ci yer medalı XP' },
  'xp.medal2': { default: 100, min: 0, max: 100000, label: 'Mövsüm 2-ci yer medalı XP' },
  'xp.medal3': { default: 50, min: 0, max: 100000, label: 'Mövsüm 3-cü yer medalı XP' },
  'xp.streakBonus': { default: 10, min: 0, max: 1000, label: 'Hər ardıcıl qələbə üçün əlavə XP (seriya 2-dən başlayır)' },
  'xp.streakBonusMax': { default: 50, min: 0, max: 10000, label: 'Seriya bonusunun maksimumu' },
  'season.pointsPerQepik': { default: 1, min: 0, max: 100, label: '1 qəpik hədiyyə = neçə mövsüm xalı' },
  'clan.pointsPerQepik': { default: 1, min: 0, max: 100, label: '1 qəpik hədiyyə = neçə klan xalı' },
  'rating.k': { default: 32, min: 1, max: 128, label: 'Elo reytinqinin dəyişmə sürəti (K)' },
};

let cache = Object.fromEntries(Object.entries(SCHEMA).map(([k, v]) => [k, v.default]));
let loadedAt = 0;

function coerce(key, value) { // yoxlama: yalnız tanınan açar və hədlər daxilində ədəd
  const s = SCHEMA[key];
  if (!s) throw new ApiError(400, `Naməlum parametr: ${key}`);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new ApiError(400, `${key}: ədəd olmalıdır`);
  if (n < s.min || n > s.max) throw new ApiError(400, `${key}: ${s.min}–${s.max} arası olmalıdır`);
  return n;
}

async function load() { // bazadan keşə
  const docs = await Setting.find({ key: { $in: Object.keys(SCHEMA) } }).lean();
  const next = Object.fromEntries(Object.entries(SCHEMA).map(([k, v]) => [k, v.default]));
  for (const d of docs) { try { next[d.key] = coerce(d.key, d.value); } catch (e) { /* pozuq dəyər: standart qalır */ } }
  cache = next;
  loadedAt = Date.now();
  return cache;
}

const get = (key) => (key in cache ? cache[key] : SCHEMA[key] ? SCHEMA[key].default : undefined);

function all() { // admin panel üçün
  return Object.entries(SCHEMA).map(([key, s]) => ({ key, value: get(key), default: s.default, min: s.min, max: s.max, label: s.label, changed: get(key) !== s.default }));
}

async function set(updates, by) { // { 'xp.battleWin': 100, ... }
  const entries = Object.entries(updates || {});
  if (!entries.length) throw new ApiError(400, 'Dəyişiklik yoxdur');
  const clean = entries.map(([k, v]) => [k, coerce(k, v)]); // əvvəl hamısını yoxla (yarımçıq yazılmasın)
  const before = Object.fromEntries(clean.map(([k]) => [k, get(k)]));
  for (const [key, value] of clean) await Setting.updateOne({ key }, { $set: { value, updatedBy: by || null } }, { upsert: true });
  await load();
  return { before, after: Object.fromEntries(clean) };
}

async function reset(key, by) { // standarta qaytar
  if (!SCHEMA[key]) throw new ApiError(400, `Naməlum parametr: ${key}`);
  const before = get(key);
  await Setting.deleteOne({ key });
  await load();
  return { before, after: get(key), by };
}

async function refreshIfStale(maxAgeMs = 60000) { if (Date.now() - loadedAt > maxAgeMs) await load(); } // çox serverli qurulumda dəyişiklik digərlərinə də çatsın

module.exports = { SCHEMA, load, get, all, set, reset, refreshIfStale };
// Təkrarlanan turnirlər: gündəlik, həftəlik, aylıq və mövsümi turnirləri avtomatik yaradır
const mongoose = require('mongoose'); // ID yoxlaması
const TournamentSchedule = require('../models/TournamentSchedule'); // cədvəl
const tournamentService = require('./tournamentService'); // turnir yaratma
const seasonService = require('./seasonService'); // cari mövsüm
const ApiError = require('../utils/ApiError'); // xəta sinfi

const DAY = 24 * 3600 * 1000;

function nextAfter(date, period) { // növbəti icra vaxtı
  const d = new Date(date);
  if (period === 'daily') return new Date(d.getTime() + DAY);
  if (period === 'weekly') return new Date(d.getTime() + 7 * DAY);
  if (period === 'monthly') { d.setUTCMonth(d.getUTCMonth() + 1); return d; }
  return null;
}

function label(period, at, seasonNumber) { // turnir adına əlavə (Bakı vaxtı ilə)
  if (period === 'season') return `Mövsüm ${seasonNumber}`;
  const local = new Date(at.getTime() + 4 * 3600 * 1000); // UTC+4
  const dd = String(local.getUTCDate()).padStart(2, '0');
  const mm = String(local.getUTCMonth() + 1).padStart(2, '0');
  if (period === 'monthly') return `${mm}.${local.getUTCFullYear()}`;
  return `${dd}.${mm}.${local.getUTCFullYear()}`;
}

const toDTO = (s) => ({
  id: s._id, name: s.name, kind: s.kind, size: s.size, period: s.period, matchMinutes: s.matchMinutes, registrationMinutes: s.registrationMinutes,
  prizeXp: s.prizeXp, minLevel: s.minLevel, nextRunAt: s.nextRunAt, lastSeason: s.lastSeason, lastTournament: s.lastTournament, active: s.active,
});

async function spawn(s, seasonNumber = null) { // cədvəldən bir turnir yarat
  const now = new Date();
  const t = await tournamentService.create(s.createdBy, {
    name: `${s.name} · ${label(s.period, now, seasonNumber)}`.slice(0, 40),
    kind: s.kind, size: s.size, matchMinutes: s.matchMinutes, prizeXp: s.prizeXp, minLevel: s.minLevel,
    startsAt: new Date(now.getTime() + s.registrationMinutes * 60000).toISOString(),
    period: s.period, schedule: s._id, season: seasonNumber,
  });
  await TournamentSchedule.updateOne({ _id: s._id }, { $set: { lastTournament: t.id } });
  return t;
}

async function tick() { // taymer
  const now = new Date();
  const due = await TournamentSchedule.find({ active: true, period: { $ne: 'season' }, nextRunAt: { $ne: null, $lte: now } }).limit(20).lean();
  for (const s of due) {
    let next = nextAfter(s.nextRunAt, s.period);
    while (next <= now) next = nextAfter(next, s.period); // server söndürülübsə buraxılan icraları atla
    const claimed = await TournamentSchedule.updateOne({ _id: s._id, nextRunAt: s.nextRunAt }, { $set: { nextRunAt: next } }); // iki nüsxə eyni anda yaratmasın
    if (claimed.modifiedCount === 1) await spawn(s).catch((e) => console.error('⚠️ Cədvəl turniri xətası:', e.message));
  }
  const seasonal = await TournamentSchedule.find({ active: true, period: 'season' }).limit(20).lean();
  if (seasonal.length) {
    const season = await seasonService.getActive();
    for (const s of seasonal) {
      if (s.lastSeason === season.number) continue;
      const claimed = await TournamentSchedule.updateOne({ _id: s._id, lastSeason: s.lastSeason }, { $set: { lastSeason: season.number } });
      if (claimed.modifiedCount === 1) await spawn(s, season.number).catch((e) => console.error('⚠️ Mövsümi turnir xətası:', e.message));
    }
  }
}

// ---------- Admin ----------
async function list() {
  return (await TournamentSchedule.find().sort({ active: -1, period: 1, createdAt: -1 }).lean()).map(toDTO);
}

async function create(adminId, body) {
  if (body.period !== 'season' && !body.firstRunAt) throw new ApiError(400, 'firstRunAt (ilk yaradılma vaxtı) tələb olunur');
  const s = await TournamentSchedule.create({ ...body, nextRunAt: body.period === 'season' ? null : new Date(body.firstRunAt), createdBy: adminId });
  console.warn(`🏆 AUDIT: admin ${adminId} turnir cədvəli yaratdı ${s._id}`);
  return toDTO(s);
}

async function update(adminId, id, patch) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const s = await TournamentSchedule.findById(id);
  if (!s) throw new ApiError(404, 'Cədvəl tapılmadı');
  const { firstRunAt, ...rest } = patch;
  Object.assign(s, rest);
  if (firstRunAt !== undefined && s.period !== 'season') s.nextRunAt = new Date(firstRunAt);
  if (s.period === 'season') s.nextRunAt = null;
  else if (!s.nextRunAt) throw new ApiError(400, 'firstRunAt (növbəti yaradılma vaxtı) tələb olunur');
  await s.save();
  console.warn(`🏆 AUDIT: admin ${adminId} turnir cədvəlini dəyişdi ${s._id}`);
  return toDTO(s);
}

async function remove(adminId, id) {
  const r = await TournamentSchedule.deleteOne({ _id: id });
  if (r.deletedCount !== 1) throw new ApiError(404, 'Cədvəl tapılmadı');
  console.warn(`🏆 AUDIT: admin ${adminId} turnir cədvəlini sildi ${id}`);
  return { deleted: true };
}

module.exports = { tick, list, create, update, remove, nextAfter };
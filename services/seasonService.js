const Season = require('../models/Season'); // mövsüm
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const ClanHistory = require('../models/ClanHistory'); // YENİ: mövsüm üzrə klan yerləri
const Tournament = require('../models/Tournament'); // YENİ: mövsümün turnirləri
const Duel = require('../models/Duel'); // YENİ: mövsümün döyüş statistikası
const UserAchievement = require('../models/UserAchievement'); // YENİ: mənim mövsüm medalım
const progression = require('./progressionService'); // medal vermək üçün
const clanService = require('./clanService'); // klan nəticələri və kubokları
const ApiError = require('../utils/ApiError'); // xəta sinfi

const config = require('./configService'); // YENİ: medal XP-si admin paneldən
const medalXp = (place) => config.get(`xp.medal${place}`) || 0; // yerə görə XP

async function getActive() { // aktiv mövsüm, yoxdursa yaradır
  let s = await Season.findOne({ status: 'active' });
  if (s) return s;
  const last = await Season.findOne().sort({ number: -1 }).lean();
  try {
    s = await Season.create({ number: (last ? last.number : 0) + 1 }); // nömrə unikaldır, yarış olsa 11000
  } catch (e) {
    if (e.code !== 11000) throw e;
    s = await Season.findOne({ status: 'active' });
  }
  return s;
}

async function endSeason() { // mövsümü bitirir: medallar, sıfırlama, yeni mövsüm
  await getActive(); // aktiv olduğundan əmin ol
  const season = await Season.findOneAndUpdate({ status: 'active' }, { $set: { status: 'ended', endedAt: new Date() } }, { new: true }); // atomik: ikiqat bitirmə olmaz
  if (!season) return null;

  const top = await User.find({ isBanned: false, seasonPoints: { $gt: 0 } }).sort({ seasonPoints: -1 }).limit(3).select('username seasonPoints').lean(); // ilk 3
  const winners = top.map((u, i) => ({ place: i + 1, user: u._id, username: u.username, points: u.seasonPoints }));
  const clan = await Clan.findOne({ points: { $gt: 0 } }).sort({ points: -1 }).select('name points').lean(); // qalib klan

  await Season.updateOne({ _id: season._id }, { $set: { winners, topClan: clan ? { clan: clan._id, name: clan.name, points: clan.points } : undefined } }); // nəticəni yaz
  for (const w of winners) await progression.unlock(w.user, `medal:${season.number}:${w.place}`, medalXp(w.place)); // medallar

  try { await clanService.recordSeasonResults(season); } // klan tarixçəsi + kuboklar (xallar sıfırlanmazdan əvvəl)
  catch (e) { console.error('⚠️ Klan mövsüm nəticəsi xətası:', e.message); } // mövsümün bitməsini pozmasın

  await User.updateMany({}, { $set: { seasonPoints: 0 } }); // sıfırla
  await Clan.updateMany({}, { $set: { points: 0 } }); // sıfırla
  await getActive(); // yeni mövsüm
  return Season.findById(season._id).lean();
}

const listSeasons = (limit = 20) => Season.find().sort({ number: -1 }).limit(limit).lean(); // tarixçə

// ---------- YENİ: açıq mövsüm arxivi ----------

const seasonShort = (s) => ({
  number: s.number, status: s.status, startedAt: s.startedAt, endedAt: s.endedAt || null,
  champion: s.winners && s.winners[0] ? { id: s.winners[0].user, username: s.winners[0].username, points: s.winners[0].points } : null,
  topClan: s.topClan && s.topClan.name ? { id: s.topClan.clan, name: s.topClan.name, points: s.topClan.points } : null,
});

async function archive({ page = 1, limit = 20 } = {}) { // bitmiş mövsümlər (səhifələnmiş)
  const [items, total] = await Promise.all([
    Season.find({ status: 'ended' }).sort({ number: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Season.countDocuments({ status: 'ended' }),
  ]);
  return { total, page, items: items.map(seasonShort) };
}

async function detail(number, viewer) { // bir mövsümün səhifəsi: qaliblər, klan podiumu, turnirlər, döyüş statistikası, mənim nəticəm
  const s = await Season.findOne({ number }).lean();
  if (!s) throw new ApiError(404, 'Mövsüm tapılmadı');
  const from = s.startedAt;
  const to = s.endedAt || new Date();
  const range = { $gte: from, $lte: to };
  const [clanRows, tournaments, battleStats, myMedal] = await Promise.all([
    ClanHistory.find({ type: 'season', refId: String(s._id) }).sort({ 'data.place': 1 }).limit(10).populate('clan', 'name logoUrl publicId').lean(),
    Tournament.find({ $or: [{ season: s.number }, { status: 'finished', finishedAt: range }] }).sort({ finishedAt: -1 }).limit(50)
      .select('name kind size status period participantCount winner runnerUp prizePool finishedAt').lean(),
    Duel.aggregate([
      { $match: { status: 'finished', finishedAt: range } },
      { $group: { _id: { $ifNull: ['$kind', 'city'] }, count: { $sum: 1 }, points: { $sum: { $add: ['$scoreA', '$scoreB'] } } } },
    ]),
    viewer ? UserAchievement.findOne({ user: viewer._id, code: { $regex: `^medal:${s.number}:` } }).lean() : null,
  ]);
  return {
    ...seasonShort(s),
    winners: (s.winners || []).map((w) => ({ place: w.place, id: w.user, username: w.username, points: w.points })),
    clanPodium: clanRows.filter((h) => h.clan).map((h) => ({
      place: h.data && h.data.place, id: h.clan._id, publicId: h.clan.publicId || null, name: h.clan.name, logoUrl: h.clan.logoUrl || '', points: h.points,
    })),
    tournaments: tournaments.map((t) => ({
      id: t._id, name: t.name, kind: t.kind, size: t.size, status: t.status, period: t.period || 'once', participantCount: t.participantCount,
      winner: t.winner ? { id: t.winner.ref, name: t.winner.name } : null, runnerUp: t.runnerUp ? { id: t.runnerUp.ref, name: t.runnerUp.name } : null,
      prizePool: t.prizePool || 0, finishedAt: t.finishedAt || null,
    })),
    battles: Object.fromEntries(battleStats.map((b) => [b._id, { count: b.count, points: b.points }])),
    me: myMedal ? { place: Number(myMedal.code.split(':')[2]), at: myMedal.createdAt } : null,
  };
}

module.exports = { getActive, endSeason, listSeasons, archive, detail }; // xaricə verir
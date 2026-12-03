// Şəhər reytinqi: şəhərlərarası duel nəticələri + şəhərin oyunçu sayı və xalları
// YENİ (PDF §6): gündəlik / həftəlik / aylıq şəhər cədvəli (bitmiş şəhər duellərindən, Bakı vaxtı ilə)
const CityStat = require('../models/CityStat'); // şəhər statistikası
const User = require('../models/User'); // istifadəçi
const Duel = require('../models/Duel'); // YENİ: dövri cədvəl üçün
const ledger = require('./ledgerService'); // YENİ: dövrün başlanğıcı (Bakı vaxtı)
const { normalize, canonical } = require('../utils/cities'); // şəhər adları

const FIELD = { win: 'wins', loss: 'losses', draw: 'draws' };

async function recordCityDuel(duel, winner) { // şəhər dueli bitəndə (duelService bir dəfə çağırır)
  const now = new Date();
  for (const [side, name, score] of [['A', duel.nameA, duel.scoreA], ['B', duel.nameB, duel.scoreB]]) {
    const result = winner === 'draw' ? 'draw' : winner === side ? 'win' : 'loss';
    const display = canonical(name) || String(name).trim();
    await CityStat.updateOne(
      { nameLower: normalize(display) },
      { $setOnInsert: { name: display }, $inc: { duels: 1, [FIELD[result]]: 1, points: score || 0 }, $set: { lastDuelAt: now } },
      { upsert: true },
    );
  }
}

const finalize = (map, key, limit) => [...map.values()]
  .filter((c) => c[key] > 0)
  .sort((a, b) => b[key] - a[key] || b.wins - a.wins || a.name.localeCompare(b.name, 'az'))
  .slice(0, limit)
  .map((c, i) => ({ rank: i + 1, ...c, winRate: c.duels ? Math.round((c.wins / c.duels) * 100) : 0, value: c[key] }));

async function leaderboard(by = 'wins', limit = 20) { // bütün zamanlar. by: wins | points | players | season
  const [stats, players] = await Promise.all([
    CityStat.find().lean(),
    User.aggregate([
      { $match: { isBanned: false, city: { $nin: [null, ''] } } },
      { $group: { _id: '$city', players: { $sum: 1 }, seasonPoints: { $sum: '$seasonPoints' }, totalGifted: { $sum: '$totalGifted' } } },
    ]),
  ]);
  const map = new Map();
  const row = (name) => {
    const key = normalize(name);
    if (!map.has(key)) map.set(key, { name: canonical(name) || name, duels: 0, wins: 0, losses: 0, draws: 0, points: 0, players: 0, seasonPoints: 0, totalGifted: 0 });
    return map.get(key);
  };
  for (const s of stats) Object.assign(row(s.name), { duels: s.duels, wins: s.wins, losses: s.losses, draws: s.draws, points: s.points });
  for (const p of players) Object.assign(row(p._id), { players: p.players, seasonPoints: p.seasonPoints, totalGifted: p.totalGifted });
  const key = { wins: 'wins', points: 'points', players: 'players', season: 'seasonPoints' }[by] || 'wins';
  return finalize(map, key, limit);
}

const resultOf = (side) => ({ // aggregate daxilində: tərəfin nəticəsi
  $cond: [{ $eq: ['$winner', 'draw'] }, 'draw', { $cond: [{ $eq: ['$winner', side] }, 'win', 'loss'] }],
});

async function periodLeaderboard(period = 'week', by = 'wins', limit = 20) { // YENİ: day | week | month; by: wins | points
  const since = ledger.periodStart(ledger.PERIODS.includes(period) ? period : 'week');
  const rows = await Duel.aggregate([
    { $match: { kind: { $in: ['city', null] }, status: 'finished', finishedAt: { $gte: since } } },
    { $project: { sides: [
      { name: '$nameA', score: '$scoreA', r: resultOf('A') },
      { name: '$nameB', score: '$scoreB', r: resultOf('B') },
    ] } },
    { $unwind: '$sides' },
    { $group: {
      _id: '$sides.name', duels: { $sum: 1 }, points: { $sum: '$sides.score' },
      wins: { $sum: { $cond: [{ $eq: ['$sides.r', 'win'] }, 1, 0] } },
      losses: { $sum: { $cond: [{ $eq: ['$sides.r', 'loss'] }, 1, 0] } },
      draws: { $sum: { $cond: [{ $eq: ['$sides.r', 'draw'] }, 1, 0] } },
    } },
  ]);
  const map = new Map();
  for (const r of rows) {
    const k = normalize(r._id);
    const cur = map.get(k) || { name: canonical(r._id) || r._id, duels: 0, wins: 0, losses: 0, draws: 0, points: 0 };
    for (const f of ['duels', 'wins', 'losses', 'draws', 'points']) cur[f] += r[f] || 0;
    map.set(k, cur);
  }
  return { period, since, items: finalize(map, by === 'points' ? 'points' : 'wins', limit) };
}

module.exports = { recordCityDuel, leaderboard, periodLeaderboard };
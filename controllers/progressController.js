const mongoose = require('mongoose'); // ID yoxlaması
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const ChatGroup = require('../models/ChatGroup'); // komandalar
const Tournament = require('../models/Tournament'); // turnir medalları üçün
const UserAchievement = require('../models/UserAchievement'); // nailiyyətlər
const { ACHIEVEMENTS } = require('../utils/achievements'); // kataloq
const { xpForLevel } = require('../services/progressionService'); // səviyyə düsturu
const seasonService = require('../services/seasonService'); // mövsüm
const shopService = require('../services/shopService'); // kosmetika
const clanService = require('../services/clanService'); // klan səviyyəsi
const cityService = require('../services/cityService'); // şəhər reytinqi
const ledgerService = require('../services/ledgerService'); // xal tarixçəsi, gündəlik / həftəlik / aylıq cədvəllər
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const myProgress = asyncHandler(async (req, res) => {
  const u = await User.findById(req.user._id);
  const played = { $or: [{ battleWins: { $gt: 0 } }, { battleLosses: { $gt: 0 } }, { battleDraws: { $gt: 0 } }] };
  const hasPlayed = (u.battleWins || 0) + (u.battleLosses || 0) + (u.battleDraws || 0) > 0;
  const [seasonRank, ratingRank] = await Promise.all([
    User.countDocuments({ isBanned: false, seasonPoints: { $gt: u.seasonPoints } }),
    hasPlayed ? User.countDocuments({ isBanned: false, rating: { $gt: u.rating ?? 1000 }, ...played }) : null,
  ]);
  res.json({ success: true, data: {
    xp: u.xp, level: u.level, currentLevelXp: xpForLevel(u.level), nextLevelXp: xpForLevel(u.level + 1),
    seasonPoints: u.seasonPoints, seasonRank: seasonRank + 1, duelWins: u.duelWins, giftCount: u.giftCount, friendsCount: u.friendsCount,
    rating: u.rating ?? 1000, ratingRank: ratingRank === null ? null : ratingRank + 1,
    battles: { wins: u.battleWins || 0, losses: u.battleLosses || 0, draws: u.battleDraws || 0 }, tournamentWins: u.tournamentWins || 0,
    winStreak: u.winStreak || 0, bestWinStreak: u.bestWinStreak || 0,
  } });
});

const achievements = asyncHandler(async (req, res) => { // nailiyyətlər, mövsüm medalları, turnir medalları
  const mine = await UserAchievement.find({ user: req.user._id }).lean();
  const got = new Map(mine.map((a) => [a.code, a.createdAt]));
  const catalog = ACHIEVEMENTS.map((a) => ({ code: a.code, name: a.name, description: a.description, xp: a.xp, unlockedAt: got.get(a.code) || null }));
  const medals = mine.filter((a) => a.code.startsWith('medal:')).map((a) => { // "medal:<mövsüm>:<yer>"
    const [, season, place] = a.code.split(':');
    return { code: a.code, season: Number(season), place: Number(place), unlockedAt: a.createdAt };
  });
  const tCodes = mine.filter((a) => a.code.startsWith('tournament:')); // "tournament:<id>:<yer>"
  const tIds = [...new Set(tCodes.map((a) => a.code.split(':')[1]))].filter((id) => mongoose.isValidObjectId(id));
  const ts = tIds.length ? await Tournament.find({ _id: { $in: tIds } }).select('name').lean() : [];
  const tName = new Map(ts.map((t) => [String(t._id), t.name]));
  const tournamentMedals = tCodes.map((a) => {
    const [, id, place] = a.code.split(':');
    return { code: a.code, tournamentId: id, tournamentName: tName.get(id) || null, place: Number(place), unlockedAt: a.createdAt };
  });
  res.json({ success: true, data: { achievements: catalog, medals, tournamentMedals } });
});

const BY = { season: 'seasonPoints', level: 'xp', gifted: 'totalGifted', rating: 'rating', battles: 'battleWins', streak: 'bestWinStreak' }; // icazəli sıralamalar

const leaderboardUsers = asyncHandler(async (req, res) => {
  const { by, limit } = req.valid.query;
  const field = BY[by];
  const filter = by === 'rating' // reytinqdə yalnız ən az 1 döyüş keçirənlər
    ? { isBanned: false, $or: [{ battleWins: { $gt: 0 } }, { battleLosses: { $gt: 0 } }, { battleDraws: { $gt: 0 } }] }
    : { isBanned: false, [field]: { $gt: 0 } };
  const users = await User.find(filter).sort({ [field]: -1, _id: 1 }).limit(limit)
    .select('username avatarUrl level xp seasonPoints totalGifted duelWins battleWins rating winStreak bestWinStreak clan equipped').populate('clan', 'name').lean();
  res.json({ success: true, data: users.map((u, i) => ({
    rank: i + 1, id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, value: u[field] ?? 0,
    duelWins: u.duelWins, battleWins: u.battleWins || 0, rating: u.rating ?? 1000, winStreak: u.winStreak || 0, bestWinStreak: u.bestWinStreak || 0,
    clan: u.clan ? u.clan.name : null, cosmetics: shopService.cosmeticsOf(u),
  })) });
});

const CLAN_BY = { season: 'points', total: 'totalPoints', rating: 'rating', streak: 'bestWinStreak', fund: 'fundTotal' };

const leaderboardClans = asyncHandler(async (req, res) => {
  const { by, limit } = req.valid.query;
  const field = CLAN_BY[by];
  const filter = by === 'rating' ? { $or: [{ wins: { $gt: 0 } }, { losses: { $gt: 0 } }, { draws: { $gt: 0 } }] } : { [field]: { $gt: 0 } };
  const clans = await Clan.find(filter).sort({ [field]: -1, _id: 1 }).limit(limit).populate('leader', 'username').lean();
  res.json({ success: true, data: clans.map((c, i) => ({
    rank: i + 1, id: c._id, name: c.name, logoUrl: c.logoUrl || '', value: c[field] ?? 0, points: c.points, totalPoints: c.totalPoints,
    rating: c.rating ?? 1000, level: clanService.clanLevel(c.totalPoints), wins: c.wins, losses: c.losses, draws: c.draws,
    winStreak: c.winStreak || 0, bestWinStreak: c.bestWinStreak || 0, fundTotal: c.fundTotal || 0,
    memberCount: c.memberCount, leader: c.leader ? c.leader.username : null,
  })) });
});

const leaderboardTeams = asyncHandler(async (req, res) => { // komanda (qrup) reytinqi
  const { by, limit } = req.valid.query;
  const field = by === 'wins' ? 'wins' : 'rating';
  const teams = await ChatGroup.find({ $or: [{ wins: { $gt: 0 } }, { losses: { $gt: 0 } }, { draws: { $gt: 0 } }] })
    .sort({ [field]: -1, _id: 1 }).limit(limit).select('name avatarUrl memberCount rating wins losses draws').lean();
  res.json({ success: true, data: teams.map((g, i) => ({
    rank: i + 1, id: g._id, name: g.name, avatarUrl: g.avatarUrl || '', memberCount: g.memberCount,
    rating: g.rating ?? 1000, wins: g.wins || 0, losses: g.losses || 0, draws: g.draws || 0, value: field === 'wins' ? g.wins || 0 : g.rating ?? 1000,
  })) });
});

const leaderboardCities = asyncHandler(async (req, res) => { // şəhər reytinqi (YENİ: period=day|week|month)
  const { by, period, limit } = req.valid.query;
  if (period && period !== 'all') {
    const r = await cityService.periodLeaderboard(period, by, limit);
    return res.json({ success: true, data: r.items, meta: { period: r.period, since: r.since } });
  }
  res.json({ success: true, data: await cityService.leaderboard(by, limit) });
});

const season = asyncHandler(async (req, res) => {
  const [active, past] = await Promise.all([seasonService.getActive(), seasonService.listSeasons(5)]);
  res.json({ success: true, data: { active: { number: active.number, startedAt: active.startedAt }, past: past.filter((s) => s.status === 'ended') } });
});

const seasonArchive = asyncHandler(async (req, res) => { // bütün bitmiş mövsümlər
  res.json({ success: true, data: await seasonService.archive(req.valid.query) });
});

const seasonDetail = asyncHandler(async (req, res) => { // mövsüm səhifəsi
  res.json({ success: true, data: await seasonService.detail(req.valid.params.number, req.user) });
});

// ---------- gündəlik / həftəlik / aylıq reytinq (Bakı vaxtı) ----------
const leaderboardPeriod = asyncHandler(async (req, res) => {
  const { type, period, kind, limit } = req.valid.query;
  res.json({ success: true, data: await ledgerService.periodLeaderboard({ ownerType: type, period, kind, limit }) });
});

// ---------- mənim xal / XP / reytinq tarixçəm ----------
const pointHistory = asyncHandler(async (req, res) => {
  const { kind, page, limit } = req.valid.query;
  res.json({ success: true, data: await ledgerService.history(req.user._id, { kind, page, limit }) });
});

const clanPointHistory = asyncHandler(async (req, res) => { // klanımın xal tarixçəsi (yalnız üzvlər)
  const { page, limit } = req.valid.query;
  if (!req.user.clan) return res.json({ success: true, data: { items: [], page, limit, total: 0 } });
  res.json({ success: true, data: await ledgerService.history(req.user.clan, { kind: req.valid.query.kind, page, limit }) });
});

module.exports = { leaderboardPeriod, pointHistory, clanPointHistory, myProgress, achievements, leaderboardUsers, leaderboardClans, leaderboardTeams, leaderboardCities, season, seasonArchive, seasonDetail };
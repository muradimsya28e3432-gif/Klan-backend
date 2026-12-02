const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const Duel = require('../models/Duel'); // YENİ: fərdi / klan döyüşləri
const Tournament = require('../models/Tournament'); // YENİ: turnirlər
const Friendship = require('../models/Friendship'); // dostluq istəkləri
const ClanRequest = require('../models/ClanRequest'); // klan istəkləri
const Notification = require('../models/Notification'); // YENİ: oxunmamış bildirişlər
const duelService = require('../services/duelService'); // duel
const battleService = require('../services/battleService'); // çağırışlar
const newsService = require('../services/newsService'); // YENİ: yeniliklər
const cityService = require('../services/cityService'); // YENİ: top şəhərlər
const seasonService = require('../services/seasonService'); // mövsüm
const { xpForLevel } = require('../services/progressionService'); // səviyyə düsturu
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const getHome = asyncHandler(async (req, res) => { // Ana səhifə: hər şey bir sorğuda
  const uid = req.user._id;

  const [duel, me, season, topPlayers, topClans, recentDuels, totalUsers, friendRequests, myLedClan, battleInvites, myBattles, liveBattles, tournaments, news, topCities] = await Promise.all([
    duelService.getActiveDuel(), // aktiv şəhər dueli
    User.findById(uid).select('balance xp level seasonPoints duelWins giftCount friendsCount rating battleWins winStreak bestWinStreak'),
    seasonService.getActive(),
    User.find({ isBanned: false, seasonPoints: { $gt: 0 } }).sort({ seasonPoints: -1, _id: 1 }).limit(3).select('username level seasonPoints').lean(),
    Clan.find({ points: { $gt: 0 } }).sort({ points: -1, _id: 1 }).limit(3).select('name points memberCount').lean(),
    duelService.history(1, 3),
    User.countDocuments({ isBanned: false }),
    Friendship.countDocuments({ recipient: uid, status: 'pending' }),
    Clan.findOne({ leader: uid }).select('_id').lean(),
    battleService.incomingCount(req.user), // YENİ: gələn döyüş çağırışları
    battleService.mineFilter(req.user).then((f) => Duel.find({ ...f, status: 'active' }).sort({ endsAt: 1 }).limit(5)), // YENİ: mənim aktiv döyüşlərim
    Duel.find({ kind: { $in: ['user', 'clan', 'team'] }, status: 'active' }).sort({ endsAt: 1 }).limit(5), // YENİ: canlı döyüşlər
    Tournament.find({ status: { $in: ['registration', 'running'] } }).sort({ status: 1, startsAt: 1, createdAt: -1 }).limit(3).select('name kind size status period participantCount startsAt currentRound rounds').lean(),
    newsService.latest(3), // YENİ: son yeniliklər (sancılanlar əvvəl)
    cityService.leaderboard('wins', 3), // YENİ: top 3 şəhər
  ]);

  const [seasonRank, clanRequests, unreadNotifications] = await Promise.all([
    User.countDocuments({ isBanned: false, seasonPoints: { $gt: me.seasonPoints } }),
    myLedClan ? ClanRequest.countDocuments({ clan: myLedClan._id, status: 'pending' }) : 0,
    Notification.countDocuments({ user: uid, read: false }), // YENİ
  ]);

  res.json({ success: true, data: {
    activeDuel: duel ? duelService.toDTO(duel) : null,
    me: {
      balance: me.balance, xp: me.xp, level: me.level, currentLevelXp: xpForLevel(me.level), nextLevelXp: xpForLevel(me.level + 1),
      seasonPoints: me.seasonPoints, seasonRank: seasonRank + 1, duelWins: me.duelWins, giftCount: me.giftCount, friendsCount: me.friendsCount,
      rating: me.rating ?? 1000, battleWins: me.battleWins || 0, winStreak: me.winStreak || 0, bestWinStreak: me.bestWinStreak || 0, // YENİ: seriya
    },
    season: { number: season.number, startedAt: season.startedAt },
    topPlayers: topPlayers.map((u, i) => ({ rank: i + 1, id: u._id, username: u.username, level: u.level, points: u.seasonPoints })),
    topClans: topClans.map((c, i) => ({ rank: i + 1, id: c._id, name: c.name, points: c.points, memberCount: c.memberCount })),
    recentDuels,
    myBattles: myBattles.map(duelService.toDTO),
    liveBattles: liveBattles.map(duelService.toDTO),
    news,
    topCities,
    tournaments: tournaments.map((t) => ({ id: t._id, name: t.name, kind: t.kind, size: t.size, status: t.status, period: t.period || 'once', participantCount: t.participantCount, startsAt: t.startsAt || null, currentRound: t.currentRound, rounds: t.rounds })),
    stats: { totalUsers },
    notifications: { friendRequests, clanRequests, battleInvites, total: friendRequests + clanRequests + battleInvites, unread: unreadNotifications }, // YENİ: unread = bildiriş mərkəzi
  } });
});

module.exports = { getHome };
const Clan = require('../models/Clan'); // klan
const User = require('../models/User'); // istifadəçi
const Message = require('../models/Message'); // mesaj
const chatService = require('../services/chatService'); // mesaj göndərmə (blok-ə uyğun yayım)
const blockService = require('../services/blockService'); // bloklama
const ApiError = require('../utils/ApiError'); // xəta sinfi
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const needClan = (req) => { // klan üzvlüyü yoxlaması (req.user hər sorğuda bazadan təzə gəlir)
  if (!req.user.clan) throw new ApiError(403, 'Klanda deyilsiniz');
  return req.user.clan;
};

const getChat = asyncHandler(async (req, res) => { // klan çatı tarixçəsi
  const clanId = needClan(req);
  const muted = await blockService.idsBlockedBy(req.user._id); // blokladıqlarımın mesajları gizlənir
  const items = await Message.find({ type: 'clan', clan: clanId, sender: { $nin: muted } }).sort({ createdAt: -1 }).limit(req.valid.query.limit);
  res.json({ success: true, data: items.reverse().map(Message.toDTO) });
});

const sendChat = asyncHandler(async (req, res) => { // REST ilə klan mesajı
  needClan(req);
  const dto = await chatService.sendClan(req.user, req.body.text);
  res.status(201).json({ success: true, data: dto });
});

const members = asyncHandler(async (req, res) => { // klan üzvləri
  const clanId = needClan(req);
  const [clan, users] = await Promise.all([
    Clan.findById(clanId).select('leader').lean(),
    User.find({ clan: clanId, isBanned: false }).sort({ seasonPoints: -1 }).limit(100).select('username avatarUrl level seasonPoints').lean(),
  ]);
  res.json({ success: true, data: users.map((u) => ({ id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, seasonPoints: u.seasonPoints, isLeader: !!clan && String(clan.leader) === String(u._id) })) });
});

const stats = asyncHandler(async (req, res) => { // klan statistikası
  const clanId = needClan(req);
  const clan = await Clan.findById(clanId).populate('leader', 'username').lean();
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  const games = (clan.wins || 0) + (clan.losses || 0) + (clan.draws || 0);
  const [rank, ratingRank, top] = await Promise.all([
    Clan.countDocuments({ points: { $gt: clan.points } }), // məndən yüksək xallı klanlar
    games ? Clan.countDocuments({ $or: [{ wins: { $gt: 0 } }, { losses: { $gt: 0 } }, { draws: { $gt: 0 } }], rating: { $gt: clan.rating ?? 1000 } }) : null, // YENİ
    User.find({ clan: clanId, isBanned: false }).sort({ seasonPoints: -1 }).limit(5).select('username seasonPoints').lean(),
  ]);
  res.json({ success: true, data: {
    id: clan._id, publicId: clan.publicId || null, name: clan.name, leader: clan.leader ? clan.leader.username : null, memberCount: clan.memberCount,
    points: clan.points, totalPoints: clan.totalPoints, rank: rank + 1,
    rating: clan.rating ?? 1000, ratingRank: ratingRank === null ? null : ratingRank + 1, // YENİ: reytinq
    wins: clan.wins || 0, losses: clan.losses || 0, draws: clan.draws || 0, games, winRate: games ? Math.round((clan.wins / games) * 100) : 0, // YENİ
    topMembers: top.map((u) => ({ id: u._id, username: u.username, points: u.seasonPoints })),
  } });
});

module.exports = { getChat, sendChat, members, stats };
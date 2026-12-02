const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const UserAchievement = require('../models/UserAchievement'); // nailiyyətlər
const { ACHIEVEMENTS } = require('../utils/achievements'); // kataloq
const config = require('./configService'); // YENİ: admin tərəfindən dəyişdirilən xal qaydaları
const ledger = require('./ledgerService'); // YENİ: xal tarixçəsi
const socket = require('./socket'); // canlı bildiriş

const BATTLE_FIELD = { win: 'battleWins', draw: 'battleDraws', loss: 'battleLosses' };
const BATTLE_KEY = { win: 'xp.battleWin', draw: 'xp.battleDraw', loss: 'xp.battleLoss' }; // YENİ: dəyərlər configService-dən
const levelFromXp = (xp) => Math.floor(Math.sqrt(xp / 100)) + 1; // 100, 400, 900 ... XP
const xpForLevel = (lvl) => (lvl - 1) ** 2 * 100; // səviyyənin başlanğıc XP-si

async function unlock(userId, code, xpReward = 0) { // nailiyyət ver (təkrar verilmir)
  try {
    await UserAchievement.create({ user: userId, code });
  } catch (e) {
    if (e.code === 11000) return false;
    throw e;
  }
  if (xpReward > 0) await addXp(userId, xpReward, {}, { skipAchievements: true, reason: `achievement:${code}`.slice(0, 60) }); // səviyyə də yenilənsin
  socket.emitToUser(String(userId), 'achievement:unlocked', { code, xp: xpReward });
  return true;
}

async function checkAchievements(user) { // bütün nailiyyətləri yoxla
  const owned = new Set((await UserAchievement.find({ user: user._id }).select('code').lean()).map((a) => a.code));
  for (const a of ACHIEVEMENTS) {
    if (!owned.has(a.code) && a.test(user)) await unlock(user._id, a.code, a.xp);
  }
}

async function checkUser(userId) { // ID ilə yoxla
  const user = await User.findById(userId);
  if (user) await checkAchievements(user);
}

async function addXp(userId, xp, inc = {}, opts = {}) { // XP + sayğaclar, səviyyə və nailiyyət
  const amount = Math.max(0, Math.round(xp || 0));
  const user = await User.findByIdAndUpdate(userId, { $inc: { xp: amount, ...inc } }, { new: true });
  if (!user) return null;
  if (amount > 0) ledger.log(userId, 'user', 'xp', amount, opts.reason || 'xp', opts.ref); // YENİ: tarixçə
  const lvl = levelFromXp(user.xp);
  if (lvl > user.level) {
    await User.updateOne({ _id: userId, level: { $lt: lvl } }, { $set: { level: lvl } });
    user.level = lvl;
    socket.emitToUser(String(userId), 'level:up', { level: lvl });
  }
  if (!opts.skipAchievements) await checkAchievements(user);
  return user;
}

async function awardGift(userId, price, opts = {}) { // hədiyyə göndərəndə: XP, mövsüm xalı, klan xalı (nisbətlər admin paneldən)
  const xp = Math.max(1, Math.floor(price / config.get('xp.giftPerQepik')));
  const season = Math.round(price * config.get('season.pointsPerQepik'));
  const user = await addXp(userId, xp, { giftCount: 1, seasonPoints: season }, { reason: opts.reason || 'gift', ref: opts.ref });
  if (season > 0) ledger.log(userId, 'user', 'season', season, opts.reason || 'gift', opts.ref);
  const clanPts = Math.round(price * config.get('clan.pointsPerQepik'));
  if (user && user.clan && clanPts > 0 && !opts.skipClan) {
    await Clan.updateOne({ _id: user.clan }, { $inc: { points: clanPts, totalPoints: clanPts } });
    ledger.log(user.clan, 'clan', 'clanPoints', clanPts, opts.reason || 'member_gift', opts.ref);
  }
  return user;
}

async function awardWin(userId, ref) { // qalib tərəfin dəstəkçisi
  await addXp(userId, config.get('xp.supporterWin'), { duelWins: 1 }, { reason: 'supporter_win', ref });
}

async function updateStreak(userId, result) { // YENİ: ardıcıl qələbə seriyası; qələbədə bonus XP qaytarır
  if (result !== 'win') {
    await User.updateOne({ _id: userId, winStreak: { $gt: 0 } }, { $set: { winStreak: 0 } });
    return 0;
  }
  const u = await User.findByIdAndUpdate(userId, { $inc: { winStreak: 1 } }, { new: true }).select('winStreak bestWinStreak');
  if (!u) return 0;
  if ((u.winStreak || 0) > (u.bestWinStreak || 0)) await User.updateOne({ _id: userId }, { $max: { bestWinStreak: u.winStreak } });
  if (u.winStreak >= 2) {
    socket.emitToUser(String(userId), 'streak:update', { winStreak: u.winStreak });
    return Math.min((u.winStreak - 1) * config.get('xp.streakBonus'), config.get('xp.streakBonusMax'));
  }
  return 0;
}

async function awardBattle(userId, result, ref) { // fərdi döyüş iştirakçısı (win / draw / loss) + seriya
  if (!BATTLE_KEY[result]) return;
  const bonus = await updateStreak(userId, result);
  await addXp(userId, config.get(BATTLE_KEY[result]) + bonus, { [BATTLE_FIELD[result]]: 1 }, { reason: `battle_${result}${bonus ? '+streak' : ''}`, ref });
}

async function achievementsOf(userId) { // YENİ: profil üçün nailiyyətlər, mövsüm və turnir medalları
  const mine = await UserAchievement.find({ user: userId }).sort({ createdAt: -1 }).lean();
  const got = new Map(mine.map((a) => [a.code, a.createdAt]));
  return {
    achievements: ACHIEVEMENTS.filter((a) => got.has(a.code)).map((a) => ({ code: a.code, name: a.name, description: a.description, unlockedAt: got.get(a.code) })),
    total: ACHIEVEMENTS.length,
    medals: mine.filter((a) => a.code.startsWith('medal:')).map((a) => { const [, season, place] = a.code.split(':'); return { season: Number(season), place: Number(place), unlockedAt: a.createdAt }; }),
    tournamentMedals: mine.filter((a) => a.code.startsWith('tournament:')).map((a) => { const [, id, place] = a.code.split(':'); return { tournamentId: id, place: Number(place), unlockedAt: a.createdAt }; }),
  };
}

module.exports = { awardGift, awardWin, awardBattle, updateStreak, addXp, checkUser, unlock, achievementsOf, levelFromXp, xpForLevel };
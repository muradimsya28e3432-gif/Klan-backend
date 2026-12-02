const crypto = require('crypto'); // təsadüfi kod üçün
const Clan = require('../models/Clan'); // klan
const User = require('../models/User'); // istifadəçi
const ClanHistory = require('../models/ClanHistory'); // tarixçə
const { CLAN_ACHIEVEMENTS } = require('../utils/clanAchievements'); // nailiyyətlər
const { RANK } = require('../utils/clanPerms'); // rol dərəcəsi
const socket = require('./socket'); // canlı bildiriş
const ApiError = require('../utils/ApiError'); // YENİ: admin idarəsi

const LEVEL_STEP = 10000; // 100 AZN (qəpiklə) — səviyyə addımı
const clanLevel = (points) => Math.floor(Math.sqrt(Math.max(0, points) / LEVEL_STEP)) + 1; // 1, 2 (100 AZN), 3 (400 AZN)...
const pointsForLevel = (lvl) => (lvl - 1) ** 2 * LEVEL_STEP;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O, 1/I çıxarılıb, 32 simvol
const genCode = (len) => {
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i += 1) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
};

const RESULT_FIELD = { win: 'wins', loss: 'losses', draw: 'draws' };

async function ensurePublicId(clan) { // köhnə klanlar üçün unikal ID
  if (clan.publicId) return clan.publicId;
  for (let i = 0; i < 5; i += 1) {
    const id = `K${genCode(6)}`;
    try {
      const r = await Clan.findOneAndUpdate(
        { _id: clan._id, $or: [{ publicId: { $exists: false } }, { publicId: null }] },
        { $set: { publicId: id } },
        { new: true },
      ).select('publicId');
      if (r) { clan.publicId = r.publicId; return r.publicId; }
      const fresh = await Clan.findById(clan._id).select('publicId').lean();
      clan.publicId = fresh && fresh.publicId;
      return clan.publicId;
    } catch (e) {
      if (e.code !== 11000) throw e;
    }
  }
  return null;
}

async function addHistory(entry) { // tarixçəyə yazır; artıq varsa false
  try { await ClanHistory.create(entry); return true; } catch (e) { if (e.code === 11000) return false; throw e; }
}

// Şəhər dueli bitəndə: klan üzvlərinin hansı tərəfə daha çox hədiyyə atdığına görə klanın nəticəsi
async function recordDuelResult(duel, winner, rows) {
  if (!rows || rows.length === 0) return;
  const userIds = [...new Set(rows.map((r) => String(r._id.user)))];
  const users = await User.find({ _id: { $in: userIds }, clan: { $ne: null } }).select('clan').lean();
  const clanOf = new Map(users.map((u) => [String(u._id), String(u.clan)]));
  const byClan = new Map();
  for (const r of rows) {
    const cid = clanOf.get(String(r._id.user));
    if (!cid) continue;
    const e = byClan.get(cid) || { A: 0, B: 0, users: new Set() };
    e[r._id.side] += r.total;
    e.users.add(String(r._id.user));
    byClan.set(cid, e);
  }
  for (const [cid, e] of byClan) {
    if (e.A === e.B) continue;
    const side = e.A > e.B ? 'A' : 'B';
    const result = winner === 'draw' ? 'draw' : side === winner ? 'win' : 'loss';
    const created = await addHistory({
      clan: cid, type: 'duel', title: `${duel.nameA} vs ${duel.nameB}`, result, refId: String(duel._id), points: e[side],
      data: { kind: 'city', side, sideName: side === 'A' ? duel.nameA : duel.nameB, members: e.users.size, winner },
    });
    if (created) await Clan.updateOne({ _id: cid }, { $inc: { [RESULT_FIELD[result]]: 1 } });
  }
}

// YENİ: klan qarşılaşması (klan vs klan) bitəndə hər iki klanın tarixçəsi və statistikası
async function recordClanMatch(duel, winner, ratingDeltas = {}) {
  const sides = [
    { side: 'A', clan: duel.refA, opponent: duel.nameB, score: duel.scoreA, delta: ratingDeltas.deltaA },
    { side: 'B', clan: duel.refB, opponent: duel.nameA, score: duel.scoreB, delta: ratingDeltas.deltaB },
  ];
  for (const s of sides) {
    if (!s.clan) continue;
    const result = winner === 'draw' ? 'draw' : winner === s.side ? 'win' : 'loss';
    const created = await addHistory({
      clan: s.clan, type: duel.tournament ? 'tournament' : 'duel', title: `${duel.nameA} vs ${duel.nameB}`, result, refId: String(duel._id), points: s.score,
      data: { kind: 'clan', side: s.side, opponent: s.opponent, scoreA: duel.scoreA, scoreB: duel.scoreB, ratingDelta: s.delta ?? null, tournament: duel.tournament || null, round: duel.round ?? null },
    });
    if (created) {
      await Clan.updateOne({ _id: s.clan }, { $inc: { [RESULT_FIELD[result]]: 1 } });
      await updateStreak(s.clan, result); // YENİ: klanın ardıcıl qələbə seriyası
      const clan = await Clan.findById(s.clan);
      if (clan) await checkAchievements(clan);
      socket.emitToClan(String(s.clan), 'clan:battle-result', { duelId: duel._id, result, ratingDelta: s.delta ?? null });
    }
  }
}

// Mövsüm bitəndə (xallar sıfırlanmazdan ƏVVƏL): hər klanın nəticəsi + ilk 3-ə kubok
async function recordSeasonResults(season) {
  const clans = await Clan.find({ points: { $gt: 0 } }).sort({ points: -1, _id: 1 }).limit(100).select('name points').lean();
  for (let i = 0; i < clans.length; i += 1) {
    const c = clans[i];
    const place = i + 1;
    await addHistory({ clan: c._id, type: 'season', title: `Mövsüm ${season.number}`, result: null, refId: String(season._id), points: c.points, data: { place, season: season.number } });
    if (place <= 3) {
      await Clan.updateOne(
        { _id: c._id, trophies: { $not: { $elemMatch: { season: season.number, kind: { $ne: 'tournament' } } } } }, // təkrar kubok verilməsin
        { $push: { trophies: { kind: 'season', season: season.number, place, name: `Mövsüm ${season.number} · ${place}-ci yer`, earnedAt: new Date() } } },
      );
    }
  }
}

async function checkAchievements(clan) { // yeni nailiyyətləri açır, bütün açılmışların kodlarını qaytarır
  const plain = clan.toObject ? clan.toObject() : clan;
  const owned = new Set(plain.achievements || []);
  const view = { ...plain, level: clanLevel(plain.totalPoints) };
  const codes = CLAN_ACHIEVEMENTS.filter((a) => !owned.has(a.code) && a.test(view)).map((a) => a.code);
  if (codes.length === 0) return [...owned];
  await Clan.updateOne({ _id: plain._id }, { $addToSet: { achievements: { $each: codes } } });
  socket.emitToClan(String(plain._id), 'clan:achievement', { codes });
  return [...owned, ...codes];
}

// YENİ: lider bloklananda klan sahibsiz qalmasın — ən yüksək rütbəli (bərabərdirsə ən köhnə) üzvə ötürülür
async function handleBannedLeader(userId) {
  const clan = await Clan.findOne({ leader: userId });
  if (!clan) return null;
  const members = await User.find({ clan: clan._id, isBanned: false, _id: { $ne: userId } }).select('username clanRole clanJoinedAt').lean();
  if (members.length === 0) return null; // başqa üzv yoxdur
  members.sort((a, b) => (RANK[b.clanRole] || 0) - (RANK[a.clanRole] || 0) || new Date(a.clanJoinedAt || 0) - new Date(b.clanJoinedAt || 0));
  const next = members[0];
  const r = await Clan.updateOne({ _id: clan._id, leader: userId }, { $set: { leader: next._id } });
  if (r.modifiedCount !== 1) return null;
  await User.updateOne({ _id: next._id }, { $set: { clanRole: 'leader' } });
  await User.updateOne({ _id: userId }, { $set: { clanRole: 'member' } });
  await addHistory({ clan: clan._id, type: 'event', title: `Liderlik ${next.username} oyunçusuna ötürüldü`, result: null, data: { reason: 'leader_banned' } });
  socket.emitToClan(String(clan._id), 'clan:leader-changed', { leaderId: next._id });
  return next._id;
}

// ---------- YENİ: ardıcıl qələbə seriyası ----------
async function updateStreak(clanId, result) {
  if (result !== 'win') { await Clan.updateOne({ _id: clanId, winStreak: { $gt: 0 } }, { $set: { winStreak: 0 } }); return 0; }
  const c = await Clan.findByIdAndUpdate(clanId, { $inc: { winStreak: 1 } }, { new: true }).select('winStreak bestWinStreak');
  if (c && (c.winStreak || 0) > (c.bestWinStreak || 0)) await Clan.updateOne({ _id: clanId }, { $max: { bestWinStreak: c.winStreak } });
  return c ? c.winStreak : 0;
}

// ---------- YENİ: admin idarəsi ----------
async function adminTransferLeader(clanId, userId) { // liderliyi klanın başqa üzvünə ver (məs. lider aktiv deyil)
  const clan = await Clan.findById(clanId);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  if (String(clan.leader) === String(userId)) throw new ApiError(400, 'Bu istifadəçi artıq liderdir');
  const target = await User.findOne({ _id: userId, clan: clan._id, isBanned: false }).select('username');
  if (!target) throw new ApiError(404, 'Üzv tapılmadı');
  const old = clan.leader;
  await Clan.updateOne({ _id: clan._id }, { $set: { leader: target._id } });
  await User.updateOne({ _id: target._id }, { $set: { clanRole: 'leader' } });
  await User.updateOne({ _id: old, clan: clan._id }, { $set: { clanRole: 'deputy' } });
  await addHistory({ clan: clan._id, type: 'event', title: `Liderlik ${target.username} oyunçusuna ötürüldü (admin)`, result: null, data: { reason: 'admin' } });
  socket.emitToClan(String(clan._id), 'clan:leader-changed', { leaderId: target._id });
  return { clanId: clan._id, leaderId: target._id, previousLeader: old };
}

async function adminKick(clanId, userId) { // üzvü klandan çıxar (lider çıxarıla bilməz — əvvəl liderliyi ötürün)
  const clan = await Clan.findById(clanId).select('leader name');
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  if (String(clan.leader) === String(userId)) throw new ApiError(400, 'Lideri çıxarmaq üçün əvvəl liderliyi ötürün və ya klanı dağıdın');
  const r = await User.updateOne({ _id: userId, clan: clan._id }, { $set: { clan: null, clanRole: null, clanJoinedAt: null } });
  if (r.modifiedCount !== 1) throw new ApiError(404, 'Üzv tapılmadı');
  await Clan.updateOne({ _id: clan._id, memberCount: { $gt: 0 } }, { $inc: { memberCount: -1 } });
  socket.leaveClanRoom(String(userId), String(clan._id));
  socket.emitToUser(String(userId), 'clan:kicked', { clanName: clan.name, message: `${clan.name} klanından çıxarıldınız` });
  return { kicked: true };
}

// YENİ: klan silinəndə açıq qalan öhdəliklər: gözləyən çağırışlar ləğv, gedən döyüşlər ləğv (hədiyyələr qaytarılır), qeydiyyat mərhələsindəki turnirlərdən çıxış
async function releaseClanCommitments(clanId) {
  const Duel = require('../models/Duel'); // dairəvi asılılığa qarşı burada
  const Tournament = require('../models/Tournament');
  const duelService = require('./duelService');
  const side = { kind: 'clan', $or: [{ refA: clanId }, { refB: clanId }] };
  await Duel.updateMany({ ...side, status: 'pending' }, { $set: { status: 'cancelled' } });
  const live = await Duel.find({ ...side, status: { $in: ['active', 'review', 'disputed', 'settling'] }, tournament: null }).select('_id').lean();
  for (const d of live) await duelService.finishDuel(d._id, { void: true }).catch((e) => console.error('⚠️ Klan döyüşü ləğvi:', e.message));
  await Tournament.updateMany({ kind: 'clan', status: 'registration', 'participants.ref': clanId }, { $pull: { participants: { ref: clanId } }, $inc: { participantCount: -1 } });
}

async function disbandClan(clanId) { // klanı dağıt: üzvlər azad olur, klan və əlaqəli qeydlər silinir
  const clan = await Clan.findById(clanId).select('name');
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  const members = await User.find({ clan: clan._id }).select('_id').lean();
  await releaseClanCommitments(clan._id); // YENİ: gözləyən/gedən döyüşlər və turnir qeydiyyatı bağlanır
  await User.updateMany({ clan: clan._id }, { $set: { clan: null, clanRole: null, clanJoinedAt: null } });
  await Clan.deleteOne({ _id: clan._id });
  const models = ['ClanRequest', 'ClanAnnouncement', 'ClanItem'].map((n) => { try { return require(`../models/${n}`); } catch (e) { return null; } }).filter(Boolean);
  await Promise.all(models.map((M) => M.deleteMany({ clan: clan._id })));
  for (const m of members) {
    socket.leaveClanRoom(String(m._id), String(clan._id));
    socket.emitToUser(String(m._id), 'clan:kicked', { clanName: clan.name, message: `${clan.name} klanı dağıdıldı` });
  }
  return { disbanded: true, members: members.length, name: clan.name };
}

module.exports = {
  updateStreak, adminTransferLeader, adminKick, disbandClan, releaseClanCommitments,
  clanLevel, pointsForLevel, genCode, ensurePublicId, addHistory, recordDuelResult, recordClanMatch, recordSeasonResults, checkAchievements, handleBannedLeader,
};
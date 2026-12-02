const crypto = require('crypto'); // təsadüfi kod üçün
const Clan = require('../models/Clan'); // klan
const User = require('../models/User'); // istifadəçi
const ClanHistory = require('../models/ClanHistory'); // tarixçə
const { CLAN_ACHIEVEMENTS } = require('../utils/clanAchievements'); // nailiyyətlər
const socket = require('./socket'); // canlı bildiriş

const LEVEL_STEP = 10000; // 100 AZN (qəpiklə) — səviyyə addımı
const clanLevel = (points) => Math.floor(Math.sqrt(Math.max(0, points) / LEVEL_STEP)) + 1; // 1, 2 (100 AZN), 3 (400 AZN)...
const pointsForLevel = (lvl) => (lvl - 1) ** 2 * LEVEL_STEP; // səviyyənin başlanğıc xalı

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // oxşar simvollar (0/O, 1/I) çıxarılıb, 32 simvol
const genCode = (len) => { // təsadüfi kod
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i += 1) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
};

async function ensurePublicId(clan) { // klanın unikal ID-si yoxdursa (köhnə klanlar) yaradır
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
      const fresh = await Clan.findById(clan._id).select('publicId').lean(); // başqası təyin edib
      clan.publicId = fresh && fresh.publicId;
      return clan.publicId;
    } catch (e) {
      if (e.code !== 11000) throw e; // təsadüfən təkrar oldusa yenidən cəhd
    }
  }
  return null;
}

async function addHistory(entry) { // tarixçəyə yazır; artıq varsa false qaytarır
  try { await ClanHistory.create(entry); return true; } catch (e) { if (e.code === 11000) return false; throw e; }
}

// Duel bitəndə: hər klanın üzvlərinin hansı tərəfə daha çox hədiyyə atdığına görə klanın nəticəsi (qələbə/məğlubiyyət)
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
    if (e.A === e.B) continue; // klan qərarsızdırsa tərəf yoxdur
    const side = e.A > e.B ? 'A' : 'B';
    const result = winner === 'draw' ? 'draw' : side === winner ? 'win' : 'loss';
    const created = await addHistory({
      clan: cid, type: 'duel', title: `${duel.nameA} vs ${duel.nameB}`, result, refId: String(duel._id), points: e[side],
      data: { side, sideName: side === 'A' ? duel.nameA : duel.nameB, members: e.users.size, winner },
    });
    if (created) await Clan.updateOne({ _id: cid }, { $inc: { [result === 'win' ? 'wins' : result === 'loss' ? 'losses' : 'draws']: 1 } }); // yalnız ilk yazılışda say artır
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
        { _id: c._id, 'trophies.season': { $ne: season.number } }, // təkrar kubok verilməsin
        { $push: { trophies: { season: season.number, place, name: `Mövsüm ${season.number} · ${place}-ci yer`, earnedAt: new Date() } } },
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
  socket.emitToClan(String(plain._id), 'clan:achievement', { codes }); // klana canlı bildiriş
  return [...owned, ...codes];
}

// Gələcək turnir modulu üçün: clanService.addHistory({ clan, type: 'tournament', title, result, refId, points })
module.exports = { clanLevel, pointsForLevel, genCode, ensurePublicId, addHistory, recordDuelResult, recordSeasonResults, checkAchievements };
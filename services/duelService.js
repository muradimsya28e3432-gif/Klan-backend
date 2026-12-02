const mongoose = require('mongoose'); // mongoose
const Duel = require('../models/Duel'); // döyüş modeli (city / user / clan)
const User = require('../models/User'); // istifadəçi
const ChatGroup = require('../models/ChatGroup'); // komanda (qrup)
const Transaction = require('../models/Transaction'); // əməliyyatlar
const walletService = require('./walletService'); // pul əməliyyatları
const revenueService = require('./revenueService'); // platforma gəliri
const progression = require('./progressionService'); // XP / reytinq / nailiyyət
const clanService = require('./clanService'); // klan tarixçəsi
const ratingService = require('./ratingService'); // Elo
const cityService = require('./cityService'); // şəhər reytinqi
const socket = require('./socket'); // real vaxt
const { getGift } = require('../utils/gifts'); // hədiyyə qiymətləri
const ApiError = require('../utils/ApiError'); // xəta sinfi

const safe = (p) => Promise.resolve(p).catch((e) => console.error('⚠️ Arxa plan xətası:', e.message)); // əsas axını pozmasın
const CITY = { kind: { $in: ['city', null] } }; // köhnə duellərdə kind sahəsi yoxdur
const TEAM_XP = { win: 40, draw: 15, loss: 5 }; // komanda döyüşündə hər üzvə XP

const toDTO = (d) => ({
  id: d._id, kind: d.kind || 'city', nameA: d.nameA, nameB: d.nameB, refA: d.refA || null, refB: d.refB || null,
  scoreA: d.scoreA, scoreB: d.scoreB, pool: d.scoreA + d.scoreB, status: d.status, winner: d.winner,
  ratingDeltaA: d.ratingDeltaA ?? null, ratingDeltaB: d.ratingDeltaB ?? null,
  durationMin: d.durationMin || null, startedAt: d.startedAt || null, endsAt: d.endsAt || null, expiresAt: d.expiresAt || null,
  tournament: d.tournament || null, round: d.round ?? null, createdAt: d.createdAt, finishedAt: d.finishedAt || null,
});

const getActiveDuel = () => Duel.findOne({ status: 'active', ...CITY }).sort({ createdAt: -1 }); // aktiv ŞƏHƏR dueli

async function ensureActiveDuel() { // aktiv şəhər dueli yoxdursa yaradır
  let duel = await getActiveDuel();
  if (!duel) duel = await Duel.create({ kind: 'city', nameA: 'Bakı', nameB: 'Gəncə' });
  return duel;
}

async function createDuel(nameA, nameB) { // yeni şəhər dueli (admin)
  if (await getActiveDuel()) throw new ApiError(409, 'Artıq aktiv şəhər dueli var, əvvəl onu bitirin');
  return Duel.create({ kind: 'city', nameA, nameB });
}

async function assertCanBack(d, userId, side) { // kim hansı tərəfə hədiyyə göndərə bilər
  const kind = d.kind || 'city';
  if (kind === 'user') { // fərdi: hər kəs; iştirakçılar yalnız öz tərəfinə
    const uid = String(userId);
    if ((uid === String(d.refA) && side !== 'A') || (uid === String(d.refB) && side !== 'B')) throw new ApiError(403, 'Yalnız öz tərəfinizə hədiyyə göndərə bilərsiniz');
  } else if (kind === 'clan') { // klan: yalnız iştirakçı klanların üzvləri, öz klanına
    const u = await User.findById(userId).select('clan').lean();
    const cid = u && u.clan ? String(u.clan) : null;
    const mySide = cid && cid === String(d.refA) ? 'A' : cid && cid === String(d.refB) ? 'B' : null;
    if (!mySide) throw new ApiError(403, 'Klan döyüşündə yalnız iştirakçı klanların üzvləri hədiyyə göndərə bilər');
    if (mySide !== side) throw new ApiError(403, 'Yalnız öz klanınıza hədiyyə göndərə bilərsiniz');
  } else if (kind === 'team') { // komanda: yalnız iki qrupun üzvləri, öz komandasına
    const groups = await ChatGroup.find({ _id: { $in: [d.refA, d.refB] }, 'members.user': userId }).select('_id').lean();
    const ids = new Set(groups.map((g) => String(g._id)));
    const inA = ids.has(String(d.refA));
    const inB = ids.has(String(d.refB));
    if (!inA && !inB) throw new ApiError(403, 'Komanda döyüşündə yalnız iştirakçı komandaların üzvləri hədiyyə göndərə bilər');
    if (inA && inB) throw new ApiError(403, 'Hər iki komandada olduğunuz üçün bu döyüşə hədiyyə göndərə bilməzsiniz');
    if ((inA && side !== 'A') || (inB && side !== 'B')) throw new ApiError(403, 'Yalnız öz komandanıza hədiyyə göndərə bilərsiniz');
  }
}

async function sendGift({ userId, duelId, side, category, sub }) { // hədiyyə göndərmə (bütün döyüş növləri)
  const gift = getGift(category, sub);
  if (!gift) throw new ApiError(400, 'Hədiyyə yanlışdır');
  const d = await Duel.findOne({ _id: duelId, status: 'active' }).select('kind refA refB endsAt').lean();
  if (!d || (d.endsAt && d.endsAt <= new Date())) throw new ApiError(409, 'Döyüş aktiv deyil');
  await assertCanBack(d, userId, side);
  await walletService.debit(userId, gift.price, 'gift', { duel: duelId, side, giftName: gift.name }); // pulu çıx
  const field = side === 'A' ? 'scoreA' : 'scoreB';
  const duel = await Duel.findOneAndUpdate( // atomik: yalnız hələ aktiv və vaxtı bitməyibsə
    { _id: duelId, status: 'active', $or: [{ endsAt: null }, { endsAt: { $gt: new Date() } }] },
    { $inc: { [field]: gift.price } },
    { new: true },
  );
  if (!duel) {
    await walletService.credit(userId, gift.price, 'refund', { duel: duelId, key: walletService.newKey('giftrefund') });
    throw new ApiError(409, 'Döyüş bitdi, pulunuz qaytarıldı');
  }
  await User.updateOne({ _id: userId }, { $inc: { totalGifted: gift.price } });
  await safe(progression.awardGift(userId, gift.price)); // XP, mövsüm xalı, klan xalı
  const dto = toDTO(duel);
  socket.emitToDuel(String(duel._id), 'duel:update', dto);
  return { duel: dto, gift };
}

async function applyResults(duel, winner, rows) { // reytinq / XP / klan nəticəsi (bir dəfə)
  const kind = duel.kind || 'city';
  if (kind === 'city') {
    await clanService.recordDuelResult(duel, winner, rows);
    await cityService.recordCityDuel(duel, winner); // şəhər reytinqi
    return;
  }
  const apply = { user: ratingService.applyUsers, clan: ratingService.applyClans, team: ratingService.applyTeams }[kind];
  const deltas = await apply(duel.refA, duel.refB, winner);
  await Duel.updateOne({ _id: duel._id }, { $set: { ratingDeltaA: deltas.deltaA, ratingDeltaB: deltas.deltaB } });
  const res = (side) => (winner === 'draw' ? 'draw' : winner === side ? 'win' : 'loss');
  if (kind === 'user') {
    await progression.awardBattle(duel.refA, res('A'));
    await progression.awardBattle(duel.refB, res('B'));
  } else if (kind === 'clan') {
    await clanService.recordClanMatch(duel, winner, deltas);
  } else if (kind === 'team') { // komanda statistikası + üzvlərə XP
    const FIELD = { win: 'wins', loss: 'losses', draw: 'draws' };
    for (const [side, gid, delta] of [['A', duel.refA, deltas.deltaA], ['B', duel.refB, deltas.deltaB]]) {
      const r = res(side);
      const g = await ChatGroup.findByIdAndUpdate(gid, { $inc: { [FIELD[r]]: 1 } }, { new: true }).select('members').lean();
      if (!g) continue;
      for (const m of g.members.slice(0, 50)) await progression.addXp(m.user, TEAM_XP[r]);
      socket.emitToGroup(String(gid), 'team:battle-result', { duelId: duel._id, result: r, ratingDelta: delta });
    }
  }
}

async function finishDuel(duelId, opts = {}) { // döyüşü bitirir və pulları bölüşdürür (idempotent)
  let duel = null;
  if (opts.void) { // ləğv yalnız aktiv döyüşə tətbiq olunur (ödəniş başlamışsa ləğv edilmir)
    duel = await Duel.findOneAndUpdate({ _id: duelId, status: 'active' }, { $set: { status: 'settling', voided: true } }, { new: true });
  }
  if (!duel) {
    duel = await Duel.findOneAndUpdate({ _id: duelId, status: { $in: ['active', 'settling'] } }, { $set: { status: 'settling' } }, { new: true });
  }
  if (!duel) throw new ApiError(409, 'Döyüş tapılmadı və ya artıq bitib');

  const voided = !!duel.voided;
  const pool = duel.scoreA + duel.scoreB;
  const winner = voided ? 'draw' : duel.scoreA > duel.scoreB ? 'A' : duel.scoreB > duel.scoreA ? 'B' : 'draw';
  const rows = await Transaction.aggregate([
    { $match: { duel: duel._id, type: 'gift' } },
    { $group: { _id: { user: '$user', side: '$side' }, total: { $sum: '$amount' } } },
  ]);

  let commission = 0;
  let paidOut = 0;
  if (winner === 'draw') { // bərabərlik və ya ləğv: hamıya qaytar
    for (const r of rows) {
      await walletService.credit(r._id.user, r.total, 'refund', { duel: duel._id, key: `duelrefund:${duel._id}:${r._id.user}:${r._id.side}` });
    }
  } else {
    commission = revenueService.calcCommission(pool);
    const net = pool - commission;
    const winners = rows.filter((r) => r._id.side === winner);
    const winnerTotal = winners.reduce((s, r) => s + r.total, 0);
    for (const r of winners) {
      const share = Number((BigInt(net) * BigInt(r.total)) / BigInt(winnerTotal));
      if (share > 0) {
        const res = await walletService.credit(r._id.user, share, 'duel_win', { duel: duel._id, key: `duelwin:${duel._id}:${r._id.user}` });
        paidOut += share;
        if (!res.duplicate) await safe(progression.awardWin(r._id.user));
      }
    }
    if (winners.length === 0) commission = pool;
  }

  const revenue = winner === 'draw' ? 0 : pool - paidOut;
  const claim = await Duel.findOneAndUpdate({ _id: duel._id, revenueBooked: { $ne: true } }, { $set: { revenueBooked: true } });
  if (claim) await revenueService.addRevenue(revenue);

  if (!voided) { // reytinq / XP / klan nəticəsi yalnız bir dəfə
    const claimed = await Duel.findOneAndUpdate({ _id: duel._id, resultsBooked: { $ne: true } }, { $set: { resultsBooked: true } });
    if (claimed) await safe(applyResults(duel, winner, rows));
  }

  const done = await Duel.findByIdAndUpdate(duel._id, {
    $set: { status: voided ? 'cancelled' : 'finished', winner: voided ? null : winner, commission, finishedAt: new Date() },
  }, { new: true });
  const dto = toDTO(done);
  socket.emitToDuel(String(done._id), 'duel:update', dto);
  socket.emitGlobal('duel:finished', dto);
  if (done.tournament && !voided) { // turnir matçıdırsa cədvəli irəlilət (dairəvi asılılıq: burada yüklənir)
    await safe(require('./tournamentService').advance(done.tournament));
  }
  return dto;
}

async function history(page = 1, limit = 20, kind) { // bitmiş döyüşlər
  const filter = { status: 'finished', ...(kind ? (kind === 'city' ? CITY : { kind }) : {}) };
  const items = await Duel.find(filter).sort({ finishedAt: -1 }).skip((page - 1) * limit).limit(limit);
  return items.map(toDTO);
}

const findById = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const duel = await Duel.findById(id);
  if (!duel) throw new ApiError(404, 'Döyüş tapılmadı');
  return duel;
};

module.exports = { CITY, toDTO, getActiveDuel, ensureActiveDuel, createDuel, sendGift, finishDuel, history, findById };
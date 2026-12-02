const mongoose = require('mongoose'); // mongoose
const env = require('../config/env'); // pul modeli, etiraz müddəti
const Duel = require('../models/Duel'); // döyüş modeli (city / user / clan / team)
const User = require('../models/User'); // istifadəçi
const ChatGroup = require('../models/ChatGroup'); // komanda (qrup)
const Transaction = require('../models/Transaction'); // əməliyyatlar
const BattleDispute = require('../models/BattleDispute'); // YENİ: etirazlar
const walletService = require('./walletService'); // pul əməliyyatları
const revenueService = require('./revenueService'); // platforma gəliri
const progression = require('./progressionService'); // XP / reytinq / nailiyyət
const clanService = require('./clanService'); // klan tarixçəsi
const ratingService = require('./ratingService'); // Elo
const cityService = require('./cityService'); // şəhər reytinqi
const config = require('./configService'); // YENİ: komanda XP-si admin paneldən
const abuseService = require('./abuseService'); // YENİ: sövdələşmə / bot siqnalları
const socket = require('./socket'); // real vaxt
const { getGift } = require('../utils/gifts'); // hədiyyə qiymətləri
const { canonical, normalize } = require('../utils/cities'); // YENİ: şəhər təmsilçiliyi
const { formatOf, rulesOf } = require('../utils/battleRules'); // YENİ: format və qaydalar
const ApiError = require('../utils/ApiError'); // xəta sinfi

const safe = (p) => Promise.resolve(p).catch((e) => console.error('⚠️ Arxa plan xətası:', e.message)); // əsas axını pozmasın
const CITY = { kind: { $in: ['city', null] } }; // köhnə duellərdə kind sahəsi yoxdur
const TEAM_XP_KEY = { win: 'xp.teamWin', draw: 'xp.teamDraw', loss: 'xp.teamLoss' }; // komanda döyüşündə hər üzvə XP (configService)
const LIVE = ['active', 'review', 'disputed', 'settling']; // YENİ: hələ yekunlaşmamış döyüş
const RESULT_PENDING = ['review', 'disputed']; // YENİ: nəticə gözləyir (etiraz müddəti / admin baxışı)

const rosterDTO = (r) => (r ? r.map((p) => ({ id: p.user, username: p.username })) : null);

const toDTO = (d) => {
  const format = formatOf(d);
  return {
    id: d._id, kind: d.kind || 'city', format, teamSize: d.teamSize || null,
    nameA: d.nameA, nameB: d.nameB, refA: d.refA || null, refB: d.refB || null,
    rosterA: rosterDTO(d.rosterA), rosterB: rosterDTO(d.rosterB), // YENİ: komanda heyətləri
    scoreA: d.scoreA, scoreB: d.scoreB, pool: d.scoreA + d.scoreB, lastScoreAt: d.lastScoreAt || null, updatedAt: d.updatedAt || null, // YENİ: son yenilənmə
    status: d.status, winner: d.winner, provisionalWinner: d.provisionalWinner ?? null, // YENİ: etiraz müddətində ilkin nəticə
    review: RESULT_PENDING.includes(d.status) || d.reviewUntil ? { // YENİ: nəticənin təsdiqi / etiraz
      until: d.reviewUntil || null, confirmedA: !!d.confirmedA, confirmedB: !!d.confirmedB, disputes: d.disputeCount || 0,
      disputed: d.status === 'disputed',
    } : null,
    resolution: d.resolution && d.resolution.action ? { action: d.resolution.action, winner: d.resolution.winner ?? null, note: d.resolution.note || '', at: d.resolution.at || null } : null,
    ratingDeltaA: d.ratingDeltaA ?? null, ratingDeltaB: d.ratingDeltaB ?? null,
    durationMin: d.durationMin || null, startedAt: d.startedAt || null, endsAt: d.endsAt || null, endedAt: d.endedAt || null, expiresAt: d.expiresAt || null,
    tournament: d.tournament || null, round: d.round ?? null, createdAt: d.createdAt, finishedAt: d.finishedAt || null,
    payoutMode: d.payoutMode || env.BATTLE_PAYOUT_MODE,
    rules: rulesOf({ ...(d.toObject ? d.toObject() : d), format }), // YENİ: qaydalar, format, qalib qaydası
  };
};

const getActiveDuel = () => Duel.findOne({ status: 'active', ...CITY }).sort({ createdAt: -1 }); // aktiv ŞƏHƏR dueli

async function ensureActiveDuel() { // aktiv şəhər dueli yoxdursa yaradır
  let duel = await getActiveDuel();
  if (!duel) duel = await Duel.create({ kind: 'city', format: 'city', nameA: 'Bakı', nameB: 'Gəncə', payoutMode: env.BATTLE_PAYOUT_MODE });
  return duel;
}

async function createDuel(nameA, nameB, durationMin = null) { // yeni şəhər dueli (admin). YENİ: yalnız siyahıdakı şəhərlər, istəyə bağlı müddət
  const a = canonical(nameA);
  const b = canonical(nameB);
  if (!a || !b) throw new ApiError(400, 'Şəhər adları siyahıdan olmalıdır (GET /api/users/cities)');
  if (a === b) throw new ApiError(400, 'Şəhər özü ilə yarışa bilməz');
  if (await getActiveDuel()) throw new ApiError(409, 'Artıq aktiv şəhər dueli var, əvvəl onu bitirin');
  const now = new Date();
  return Duel.create({
    kind: 'city', format: 'city', nameA: a, nameB: b, payoutMode: env.BATTLE_PAYOUT_MODE, startedAt: now,
    ...(durationMin ? { durationMin, endsAt: new Date(now.getTime() + durationMin * 60000) } : {}),
  });
}

const inRoster = (roster, userId) => (roster || []).some((p) => String(p.user) === String(userId));

async function assertCanBack(d, userId, side) { // kim hansı tərəfə hədiyyə göndərə bilər
  const kind = d.kind || 'city';
  if (kind === 'city') { // YENİ: şəhər təmsilçiliyi — yalnız profilində həmin şəhər olanlar
    const u = await User.findById(userId).select('city').lean();
    const city = u && u.city ? normalize(u.city) : '';
    if (!city) throw new ApiError(403, 'Şəhər duelində iştirak üçün profilinizdə şəhərinizi seçin');
    const mySide = city === normalize(d.nameA) ? 'A' : city === normalize(d.nameB) ? 'B' : null;
    if (!mySide) throw new ApiError(403, `Bu dueldə yalnız ${d.nameA} və ${d.nameB} sakinləri iştirak edə bilər`);
    if (mySide !== side) throw new ApiError(403, 'Yalnız öz şəhərinizi dəstəkləyə bilərsiniz');
  } else if (kind === 'user') { // fərdi: hər kəs; iştirakçılar yalnız öz tərəfinə
    const uid = String(userId);
    if ((uid === String(d.refA) && side !== 'A') || (uid === String(d.refB) && side !== 'B')) throw new ApiError(403, 'Yalnız öz tərəfinizə hədiyyə göndərə bilərsiniz');
  } else if (kind === 'clan') { // klan: yalnız iştirakçı klanların üzvləri, öz klanına
    const u = await User.findById(userId).select('clan').lean();
    const cid = u && u.clan ? String(u.clan) : null;
    const mySide = cid && cid === String(d.refA) ? 'A' : cid && cid === String(d.refB) ? 'B' : null;
    if (!mySide) throw new ApiError(403, 'Klan döyüşündə yalnız iştirakçı klanların üzvləri hədiyyə göndərə bilər');
    if (mySide !== side) throw new ApiError(403, 'Yalnız öz klanınıza hədiyyə göndərə bilərsiniz');
  } else if (kind === 'team' && d.teamSize) { // YENİ: 2v2 / 5v5 — yalnız heyətdəki oyunçular
    const inA = inRoster(d.rosterA, userId);
    const inB = inRoster(d.rosterB, userId);
    if (!inA && !inB) throw new ApiError(403, `${d.teamSize} vs ${d.teamSize} döyüşündə yalnız heyətdəki oyunçular xal qazandıra bilər`);
    if ((inA && side !== 'A') || (inB && side !== 'B')) throw new ApiError(403, 'Yalnız öz komandanıza hədiyyə göndərə bilərsiniz');
  } else if (kind === 'team') { // köhnə komanda döyüşü (heyətsiz): iki qrupun üzvləri, öz komandasına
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
  const d = await Duel.findOne({ _id: duelId, status: 'active' }).select('kind refA refB nameA nameB teamSize rosterA rosterB endsAt').lean();
  if (!d || (d.endsAt && d.endsAt <= new Date())) throw new ApiError(409, 'Döyüş aktiv deyil');
  await assertCanBack(d, userId, side);
  await walletService.debit(userId, gift.price, 'gift', { duel: duelId, side, giftName: gift.name }); // pulu çıx
  const field = side === 'A' ? 'scoreA' : 'scoreB';
  const now = new Date();
  const duel = await Duel.findOneAndUpdate( // atomik: yalnız hələ aktiv və vaxtı bitməyibsə
    { _id: duelId, status: 'active', $or: [{ endsAt: null }, { endsAt: { $gt: now } }] },
    { $inc: { [field]: gift.price }, $set: { lastScoreAt: now } },
    { new: true },
  );
  if (!duel) {
    await walletService.credit(userId, gift.price, 'refund', { duel: duelId, key: walletService.newKey('giftrefund') });
    throw new ApiError(409, 'Döyüş bitdi, pulunuz qaytarıldı');
  }
  await User.updateOne({ _id: userId }, { $inc: { totalGifted: gift.price } });
  await safe(progression.awardGift(userId, gift.price, { reason: 'battle_gift', ref: String(duel._id) })); // XP, mövsüm xalı, klan xalı
  safe(abuseService.checkGiftVelocity(userId)); // YENİ: çox sürətli hədiyyə (bot) siqnalı
  const dto = toDTO(duel);
  socket.emitToDuel(String(duel._id), 'duel:update', dto);
  return { duel: dto, gift };
}

const computeWinner = (d) => (d.scoreA > d.scoreB ? 'A' : d.scoreB > d.scoreA ? 'B' : 'draw');

function notifySides(d, event, data) { // iştirakçı tərəflərə canlı bildiriş
  const kind = d.kind || 'city';
  for (const ref of [d.refA, d.refB]) {
    if (!ref) continue;
    if (kind === 'user') socket.emitToUser(String(ref), event, data);
    else if (kind === 'clan') socket.emitToClan(String(ref), event, data);
    else if (kind === 'team') socket.emitToGroup(String(ref), event, data);
  }
}

async function applyResults(duel, winner, rows, mode) { // reytinq / XP / klan nəticəsi (bir dəfə)
  const kind = duel.kind || 'city';
  if (mode !== 'pool' && winner !== 'draw') { // YENİ: dəstək modelində qalib tərəfin dəstəkçiləri pul yox, XP alır
    const backers = [...new Set(rows.filter((r) => r._id.side === winner).map((r) => String(r._id.user)))];
    for (const uid of backers) await safe(progression.awardWin(uid, String(duel._id)));
  }
  if (kind === 'city') {
    await clanService.recordDuelResult(duel, winner, rows);
    await cityService.recordCityDuel(duel, winner); // şəhər reytinqi
    return;
  }
  const apply = { user: ratingService.applyUsers, clan: ratingService.applyClans, team: ratingService.applyTeams }[kind];
  const deltas = await apply(duel.refA, duel.refB, winner, String(duel._id));
  await Duel.updateOne({ _id: duel._id }, { $set: { ratingDeltaA: deltas.deltaA, ratingDeltaB: deltas.deltaB } });
  const res = (side) => (winner === 'draw' ? 'draw' : winner === side ? 'win' : 'loss');
  if (kind === 'user') {
    await progression.awardBattle(duel.refA, res('A'), String(duel._id));
    await progression.awardBattle(duel.refB, res('B'), String(duel._id));
    safe(abuseService.checkCollusion(duel)); // YENİ: eyni cütün təkrar "satılmış" döyüşləri
  } else if (kind === 'clan') {
    await clanService.recordClanMatch(duel, winner, deltas);
  } else if (kind === 'team') { // komanda statistikası + oyunçulara XP (heyət varsa yalnız heyətə)
    const FIELD = { win: 'wins', loss: 'losses', draw: 'draws' };
    for (const [side, gid, delta, roster] of [['A', duel.refA, deltas.deltaA, duel.rosterA], ['B', duel.refB, deltas.deltaB, duel.rosterB]]) {
      const r = res(side);
      const g = await ChatGroup.findByIdAndUpdate(gid, { $inc: { [FIELD[r]]: 1 } }, { new: true }).select('members').lean();
      const players = roster && roster.length ? roster.map((p) => p.user) : g ? g.members.slice(0, 50).map((m) => m.user) : [];
      for (const uid of players) await progression.addXp(uid, config.get(TEAM_XP_KEY[r]), {}, { reason: `team_${r}`, ref: String(duel._id) });
      if (roster && roster.length) for (const p of roster) await progression.awardBattle(p.user, r, String(duel._id)); // 2v2/5v5: şəxsi döyüş statistikası + seriya
      socket.emitToGroup(String(gid), 'team:battle-result', { duelId: duel._id, result: r, ratingDelta: delta });
    }
  }
}

// Hesablaşma: pulların paylanması / qaytarılması, gəlir, reytinq və XP, yekun status. İdempotentdir (çökəndən sonra təkrar çağırmaq olar)
async function settle(duelId, { void: isVoid = false, winner, from = ['active', 'review', 'disputed'] } = {}) {
  const set = { status: 'settling' };
  if (isVoid) set.voided = true;
  else if (winner !== undefined && winner !== null) set.settleWinner = winner;
  let duel = await Duel.findOneAndUpdate({ _id: duelId, status: { $in: from } }, { $set: set }, { new: true });
  if (!duel) duel = await Duel.findOne({ _id: duelId, status: 'settling' }); // yarımçıq hesablaşmanın bərpası
  if (!duel) throw new ApiError(409, 'Döyüş tapılmadı və ya artıq bitib');

  const voided = !!duel.voided;
  const mode = duel.payoutMode || env.BATTLE_PAYOUT_MODE;
  const pool = duel.scoreA + duel.scoreB;
  const result = voided ? null : duel.settleWinner || duel.provisionalWinner || computeWinner(duel);
  const rows = await Transaction.aggregate([
    { $match: { duel: duel._id, type: 'gift' } },
    { $group: { _id: { user: '$user', side: '$side' }, total: { $sum: '$amount' } } },
  ]);
  const refundAll = async () => {
    for (const r of rows) {
      await walletService.credit(r._id.user, r.total, 'refund', { duel: duel._id, key: `duelrefund:${duel._id}:${r._id.user}:${r._id.side}` });
    }
  };

  let commission = 0;
  let revenue = 0;
  if (voided) { // ləğv: hamıya qaytar
    await refundAll();
  } else if (mode === 'pool') { // köhnə model: qalib tərəfin dəstəkçiləri fondu bölüşür
    if (result === 'draw') {
      await refundAll();
    } else {
      commission = revenueService.calcCommission(pool);
      const net = pool - commission;
      const winners = rows.filter((r) => r._id.side === result);
      const winnerTotal = winners.reduce((s, r) => s + r.total, 0);
      let paidOut = 0;
      for (const r of winners) {
        const share = Number((BigInt(net) * BigInt(r.total)) / BigInt(winnerTotal));
        if (share > 0) {
          const res = await walletService.credit(r._id.user, share, 'duel_win', { duel: duel._id, key: `duelwin:${duel._id}:${r._id.user}` });
          paidOut += share;
          if (!res.duplicate) await safe(progression.awardWin(r._id.user, String(duel._id)));
        }
      }
      if (winners.length === 0) commission = pool;
      revenue = pool - paidOut;
    }
  } else { // YENİ (standart): dəstək modeli — hədiyyələr platforma gəliridir, heç kimə pul ödənmir
    commission = pool;
    revenue = pool;
  }

  const claim = await Duel.findOneAndUpdate({ _id: duel._id, revenueBooked: { $ne: true } }, { $set: { revenueBooked: true } });
  if (claim) await revenueService.addRevenue(revenue);

  if (!voided) { // reytinq / XP / klan nəticəsi yalnız bir dəfə
    const claimed = await Duel.findOneAndUpdate({ _id: duel._id, resultsBooked: { $ne: true } }, { $set: { resultsBooked: true } });
    if (claimed) await safe(applyResults(duel, result, rows, mode));
  }

  const now = new Date();
  const done = await Duel.findByIdAndUpdate(duel._id, {
    $set: { status: voided ? 'cancelled' : 'finished', winner: voided ? null : result, commission, finishedAt: now, endedAt: duel.endedAt || now, disputeCount: 0 },
  }, { new: true });
  if (duel.disputeCount > 0) { // admin qərarı olmadan bağlanan etirazlar (məs. turnir ləğvi)
    await BattleDispute.updateMany({ duel: duel._id, status: 'open' }, { $set: { status: 'resolved', outcome: voided ? 'void' : 'uphold', reviewedAt: now } });
  }
  const dto = toDTO(done);
  socket.emitToDuel(String(done._id), 'duel:update', dto);
  socket.emitGlobal('duel:finished', dto);
  notifySides(done, 'battle:finished', dto);
  if (done.tournament) { // turnir matçıdırsa cədvəli irəlilət (ləğv olunan matç yenidən yaradılır; dairəvi asılılıq: burada yüklənir)
    await safe(require('./tournamentService').advance(done.tournament));
  }
  return dto;
}

// Döyüşü bitirir: etiraz müddəti varsa nəticə "review" vəziyyətinə keçir (mükafatlar sonra), yoxdursa dərhal hesablaşılır
async function finishDuel(duelId, opts = {}) {
  if (opts.void) return settle(duelId, { void: true });
  const windowMs = env.DISPUTE_WINDOW_MIN * 60000;
  if (opts.immediate || windowMs <= 0) {
    if (await Duel.exists({ _id: duelId, status: 'active' })) return settle(duelId, { from: ['active'] });
    if (await Duel.exists({ _id: duelId, status: 'settling' })) return settle(duelId, {});
    throw new ApiError(409, 'Döyüş tapılmadı və ya artıq bitib');
  }
  const now = new Date();
  const ended = await Duel.findOneAndUpdate( // əvvəl dondur (hədiyyə qəbulu dayanır), sonra nəticəni hesabla
    { _id: duelId, status: 'active' },
    { $set: { status: 'review', endedAt: now, reviewUntil: new Date(now.getTime() + windowMs), confirmedA: false, confirmedB: false } },
    { new: true },
  );
  if (!ended) {
    if (await Duel.exists({ _id: duelId, status: 'settling' })) return settle(duelId, {}); // yarımçıq hesablaşma
    throw new ApiError(409, 'Döyüş tapılmadı və ya artıq bitib');
  }
  const reviewed = await Duel.findByIdAndUpdate(ended._id, { $set: { provisionalWinner: computeWinner(ended) } }, { new: true });
  const dto = toDTO(reviewed);
  socket.emitToDuel(String(reviewed._id), 'duel:update', dto);
  socket.emitGlobal('duel:ended', dto);
  notifySides(reviewed, 'battle:review', dto);
  return dto;
}

async function finalizeExpiredReviews(limit = 50) { // taymer: etiraz müddəti bitən və etirazı olmayan nəticələr
  const due = await Duel.find({ status: 'review', reviewUntil: { $lte: new Date() } }).select('_id').sort({ reviewUntil: 1 }).limit(limit).lean();
  for (const d of due) await settle(d._id, { from: ['review'] }).catch((e) => console.error('⚠️ Nəticənin yekunlaşması:', e.message));
  return due.length;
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

module.exports = {
  CITY, LIVE, RESULT_PENDING, toDTO, computeWinner, getActiveDuel, ensureActiveDuel, createDuel, sendGift, assertCanBack,
  finishDuel, settle, finalizeExpiredReviews, notifySides, history, findById,
};
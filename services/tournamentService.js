// Turnirlər: qeydiyyat → püşk (reytinqə görə) → olimpiya sistemi ilə raundlar → çempion
const mongoose = require('mongoose'); // ID yoxlaması
const env = require('../config/env'); // pul modeli
const Tournament = require('../models/Tournament'); // turnir
const Duel = require('../models/Duel'); // matç döyüşləri
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const progression = require('./progressionService'); // medal + XP
const clanService = require('./clanService'); // klan tarixçəsi, kubok, səviyyə
const duelService = require('./duelService'); // DTO və ləğv
const walletService = require('./walletService'); // YENİ: mükafat ödənişi
const revenueService = require('./revenueService'); // YENİ: mükafat fondunun ayrılması / qaytarılması
const socket = require('./socket'); // canlı bildiriş
const { roleOf, can } = require('../utils/clanPerms'); // klan səlahiyyəti
const ApiError = require('../utils/ApiError'); // xəta sinfi

const SIZES = [4, 8, 16, 32];
const DEFAULT_SPLIT = [60, 30, 10]; // YENİ: 1-ci, 2-ci, 3-cü yer (3-cü yerin payını iki yarımfinalçı bölüşür)

function prizeTable(t) { // YENİ: əvvəlcədən açıqlanan mükafatlar (qəpiklə)
  const pool = t.prizePool || 0;
  if (!pool) return null;
  const split = t.prizeSplit && t.prizeSplit.length ? t.prizeSplit : DEFAULT_SPLIT;
  const amount = (pct) => Math.floor((pool * (pct || 0)) / 100);
  return { pool, split, first: amount(split[0]), second: amount(split[1]), thirdEach: Math.floor(amount(split[2]) / 2) };
}

// Eyni turnir üçün irəliləmə ardıcıl işləsin (eyni anda bitən iki matç cədvəli pozmasın)
const locks = new Map();
function withLock(id, fn) {
  const key = String(id);
  const run = (locks.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

const nextPow2 = (n) => { let p = 2; while (p < n) p *= 2; return p; };
function seedOrder(size) { // standart püşk: 1 və 2 yalnız finalda qarşılaşa bilər. size=8 → [1,8,4,5,2,7,3,6]
  let s = [1, 2];
  while (s.length < size) { const n = s.length * 2; s = s.flatMap((x) => [x, n + 1 - x]); }
  return s;
}

const placeOf = (p) => (p ? { id: p.ref, name: p.name } : null);
const toDTO = (t) => ({
  id: t._id, name: t.name, kind: t.kind, size: t.size, status: t.status, period: t.period || 'once', season: t.season ?? null, matchMinutes: t.matchMinutes,
  startsAt: t.startsAt || null, prizeXp: t.prizeXp, minLevel: t.minLevel, participantCount: t.participantCount,
  prize: prizeTable(t), // YENİ: sabit pul mükafatı (yoxdursa null)
  rounds: t.rounds, currentRound: t.currentRound, winner: placeOf(t.winner), runnerUp: placeOf(t.runnerUp),
  startedAt: t.startedAt || null, finishedAt: t.finishedAt || null, createdAt: t.createdAt,
});

// ---------- Oxuma ----------

async function list({ status, kind, period, page = 1, limit = 20 }) { // period: once | daily | weekly | monthly | season
  const filter = { ...(status ? { status } : {}), ...(kind ? { kind } : {}), ...(period ? (period === 'once' ? { period: { $in: ['once', null] } } : { period }) : {}) };
  const items = await Tournament.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('-participants -matches').lean();
  return items.map(toDTO);
}

async function myRef(user, kind) { // istifadəçinin bu turnir növündə təmsil etdiyi tərəf
  if (kind === 'user') return user._id;
  return user.clan || null;
}

async function getOne(id, viewer) { // tam cədvəl
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  const t = await Tournament.findById(id).lean();
  if (!t) throw new ApiError(404, 'Turnir tapılmadı');
  const duelIds = t.matches.filter((m) => m.duel).map((m) => m.duel);
  const duels = duelIds.length ? await Duel.find({ _id: { $in: duelIds } }) : [];
  const dmap = new Map(duels.map((d) => [String(d._id), duelService.toDTO(d)]));
  const ref = viewer ? await myRef(viewer, t.kind) : null;
  const myIndex = ref ? t.participants.findIndex((p) => String(p.ref) === String(ref)) : -1;
  return {
    ...toDTO(t),
    participants: t.participants.map((p, i) => ({ index: i, id: p.ref, name: p.name, rating: p.rating, seed: p.seed ?? null })),
    matches: t.matches
      .slice()
      .sort((a, b) => a.round - b.round || a.slot - b.slot)
      .map((m) => ({ round: m.round, slot: m.slot, a: m.a, b: m.b, winner: m.winner, duel: m.duel ? dmap.get(String(m.duel)) || null : null })),
    viewer: { registered: myIndex >= 0, index: myIndex >= 0 ? myIndex : null },
  };
}

// ---------- Yaratma və qeydiyyat ----------

async function create(adminId, body) {
  if (!SIZES.includes(body.size)) throw new ApiError(400, `Ölçü ${SIZES.join(', ')} olmalıdır`);
  if (body.startsAt && new Date(body.startsAt) <= new Date()) throw new ApiError(400, 'Başlama vaxtı gələcəkdə olmalıdır');
  const prizePool = body.prizePool || 0; // YENİ: sabit pul mükafatı (qəpik)
  const prizeSplit = body.prizeSplit || null;
  if (prizePool > 0) {
    if (!Number.isSafeInteger(prizePool)) throw new ApiError(400, 'Mükafat fondu tam ədəd (qəpik) olmalıdır');
    if (body.kind !== 'user') throw new ApiError(400, 'Pul mükafatı yalnız fərdi turnirlərdə verilə bilər (klan turnirində kubok və XP verilir)');
    if (prizeSplit && (prizeSplit.length !== 3 || prizeSplit.some((x) => !Number.isInteger(x) || x < 0) || prizeSplit.reduce((a, b) => a + b, 0) > 100)) {
      throw new ApiError(400, 'Bölgü 3 tam faizdən ibarət olmalı və cəmi 100-dən çox olmamalıdır');
    }
    if (prizeSplit && prizeSplit[0] < prizeSplit[1]) throw new ApiError(400, '1-ci yerin payı 2-ci yerdən az ola bilməz');
    await revenueService.reserve(prizePool); // fond platforma balansından əvvəlcədən ayrılır
  }
  let t;
  try {
    t = await Tournament.create({
      name: body.name, kind: body.kind, size: body.size, matchMinutes: body.matchMinutes, prizeXp: body.prizeXp, minLevel: body.minLevel,
      startsAt: body.startsAt ? new Date(body.startsAt) : null, createdBy: adminId,
      period: body.period || 'once', schedule: body.schedule || null, season: body.season ?? null, // cədvəldən yaradılanda
      prizePool, ...(prizePool > 0 ? { prizeSplit: prizeSplit || DEFAULT_SPLIT, prizeReserved: true } : {}),
    });
  } catch (e) {
    if (prizePool > 0) await revenueService.release(prizePool); // turnir yaranmadısa fond geri
    throw e;
  }
  if (prizePool > 0) console.warn(`💰 AUDIT: admin ${adminId} turnir ${t._id} üçün ${prizePool / 100} AZN mükafat fondu ayırdı`);
  console.warn(`🏆 AUDIT: admin ${adminId} turnir yaratdı ${t._id}`);
  socket.emitGlobal('tournament:created', toDTO(t));
  return toDTO(t);
}

async function participantFor(user, t) { // qeydiyyat üçün iştirakçı məlumatı + şərtlər
  if (t.kind === 'user') {
    if (user.level < t.minLevel) throw new ApiError(403, `Ən az ${t.minLevel}-ci səviyyə lazımdır`);
    return { ref: user._id, name: user.username, rating: user.rating ?? 1000 };
  }
  if (!user.clan) throw new ApiError(403, 'Klanda deyilsiniz');
  const clan = await Clan.findById(user.clan);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  if (!can(roleOf(clan, user), 'battle')) throw new ApiError(403, 'Klanı turnirə yalnız lider və ya köməkçi yaza bilər');
  if (clanService.clanLevel(clan.totalPoints) < t.minLevel) throw new ApiError(403, `Klanın ən az ${t.minLevel}-ci səviyyəsi olmalıdır`);
  return { ref: clan._id, name: clan.name, rating: clan.rating ?? 1000 };
}

async function register(user, id) {
  const t = await Tournament.findById(id).select('kind size status minLevel').lean();
  if (!t) throw new ApiError(404, 'Turnir tapılmadı');
  if (t.status !== 'registration') throw new ApiError(409, 'Qeydiyyat bağlıdır');
  const p = await participantFor(user, t);
  const updated = await Tournament.findOneAndUpdate( // atomik: yer varsa və təkrar deyilsə
    { _id: id, status: 'registration', participantCount: { $lt: t.size }, 'participants.ref': { $ne: p.ref } },
    { $push: { participants: p }, $inc: { participantCount: 1 } },
    { new: true },
  );
  if (!updated) {
    const fresh = await Tournament.findById(id).select('participants status participantCount size').lean();
    if (fresh && fresh.participants.some((x) => String(x.ref) === String(p.ref))) throw new ApiError(409, 'Artıq qeydiyyatdasınız');
    if (fresh && fresh.status === 'registration' && fresh.participantCount >= fresh.size) throw new ApiError(409, 'Turnirdə yer qalmayıb');
    throw new ApiError(409, 'Qeydiyyat bağlıdır');
  }
  socket.emitGlobal('tournament:updated', { id: updated._id, participantCount: updated.participantCount });
  return { registered: true, participantCount: updated.participantCount };
}

async function unregister(user, id) {
  const t = await Tournament.findById(id).select('kind status').lean();
  if (!t) throw new ApiError(404, 'Turnir tapılmadı');
  if (t.status !== 'registration') throw new ApiError(409, 'Turnir artıq başlayıb');
  let ref = user._id;
  if (t.kind === 'clan') {
    if (!user.clan) throw new ApiError(403, 'Klanda deyilsiniz');
    const clan = await Clan.findById(user.clan).select('leader').lean();
    if (!clan || !can(roleOf(clan, user), 'battle')) throw new ApiError(403, 'Bunu yalnız klanın lideri və ya köməkçisi edə bilər');
    ref = clan._id;
  }
  const r = await Tournament.findOneAndUpdate(
    { _id: id, status: 'registration', 'participants.ref': ref },
    { $pull: { participants: { ref } }, $inc: { participantCount: -1 } },
    { new: true },
  );
  if (!r) throw new ApiError(404, 'Qeydiyyat tapılmadı');
  socket.emitGlobal('tournament:updated', { id: r._id, participantCount: r.participantCount });
  return { registered: false, participantCount: r.participantCount };
}

// ---------- Başlatma və cədvəl ----------

async function buildBracket(id) { // püşk: reytinqə görə yerlər, boş yerlər (bye) güclülərə düşür
  const t = await Tournament.findById(id).lean();
  if (!t || t.status !== 'running' || (t.matches && t.matches.length)) return;
  const Model = t.kind === 'user' ? User : Clan;
  const docs = await Model.find({ _id: { $in: t.participants.map((p) => p.ref) } }).select('rating').lean();
  const rmap = new Map(docs.map((d) => [String(d._id), Number.isFinite(d.rating) ? d.rating : 1000]));
  const participants = t.participants.map((p) => ({ ref: p.ref, name: p.name, rating: rmap.get(String(p.ref)) ?? p.rating ?? 1000, seed: null }));
  const order = participants.map((p, i) => ({ i, rating: p.rating })).sort((a, b) => b.rating - a.rating || a.i - b.i);
  const bySeed = new Map();
  order.forEach((o, k) => { participants[o.i].seed = k + 1; bySeed.set(k + 1, o.i); });

  const B = nextPow2(participants.length);
  const R = Math.log2(B);
  const so = seedOrder(B);
  const matches = [];
  for (let s = 0; s < B / 2; s += 1) {
    const a = bySeed.has(so[2 * s]) ? bySeed.get(so[2 * s]) : null;
    const b = bySeed.has(so[2 * s + 1]) ? bySeed.get(so[2 * s + 1]) : null;
    const winner = a !== null && b === null ? a : b !== null && a === null ? b : null; // bye → avtomatik keçid
    matches.push({ round: 1, slot: s, a, b, duel: null, winner });
  }
  for (let r = 2; r <= R; r += 1) {
    for (let s = 0; s < B / 2 ** r; s += 1) matches.push({ round: r, slot: s, a: null, b: null, duel: null, winner: null });
  }
  await Tournament.updateOne(
    { _id: id, status: 'running', 'matches.0': { $exists: false } },
    { $set: { participants, matches, rounds: R, currentRound: 1 } },
  );
}

async function start(id, adminId = null) { // admin və ya taymer başladır
  const t = await Tournament.findOneAndUpdate(
    { _id: id, status: 'registration', participantCount: { $gte: 2 } },
    { $set: { status: 'running', startedAt: new Date() } },
    { new: true },
  );
  if (!t) {
    const fresh = await Tournament.findById(id).select('status').lean();
    if (!fresh) throw new ApiError(404, 'Turnir tapılmadı');
    if (fresh.status !== 'registration') throw new ApiError(409, 'Turnir artıq başlayıb və ya bitib');
    throw new ApiError(409, 'Başlamaq üçün ən az 2 iştirakçı lazımdır');
  }
  if (adminId) console.warn(`🏆 AUDIT: admin ${adminId} turniri başlatdı ${t._id}`);
  await buildBracket(t._id);
  await advance(t._id);
  socket.emitGlobal('tournament:started', { id: t._id, name: t.name });
  return getOne(t._id);
}

async function createMatchDuel(t, m) { // matç üçün aktiv döyüş yaradır
  const pa = t.participants[m.a];
  const pb = t.participants[m.b];
  const now = new Date();
  const duel = await Duel.create({
    kind: t.kind, format: t.kind === 'user' ? '1v1' : 'clan', payoutMode: env.BATTLE_PAYOUT_MODE,
    status: 'active', nameA: pa.name, nameB: pb.name, refA: pa.ref, refB: pb.ref,
    durationMin: t.matchMinutes, startedAt: now, endsAt: new Date(now.getTime() + t.matchMinutes * 60000),
    createdBy: t.createdBy, tournament: t._id, round: m.round, slot: m.slot,
  });
  const claimed = await Tournament.updateOne(
    { _id: t._id, status: 'running', matches: { $elemMatch: { round: m.round, slot: m.slot, duel: null, winner: null } } },
    { $set: { 'matches.$.duel': duel._id } },
  );
  if (claimed.modifiedCount !== 1) { // başqası artıq yaradıb
    await Duel.updateOne({ _id: duel._id, scoreA: 0, scoreB: 0 }, { $set: { status: 'cancelled' } });
    return false;
  }
  const dto = duelService.toDTO(duel);
  if (t.kind === 'user') {
    socket.emitToUser(String(pa.ref), 'tournament:match', { tournamentId: t._id, duel: dto });
    socket.emitToUser(String(pb.ref), 'tournament:match', { tournamentId: t._id, duel: dto });
  } else {
    socket.emitToClan(String(pa.ref), 'tournament:match', { tournamentId: t._id, duel: dto });
    socket.emitToClan(String(pb.ref), 'tournament:match', { tournamentId: t._id, duel: dto });
  }
  socket.emitGlobal('battle:started', dto);
  return true;
}

function matchWinner(t, m, duelWinner) { // bərabərlikdə yüksək püşk yeri (kiçik seed) keçir
  if (duelWinner === 'A') return m.a;
  if (duelWinner === 'B') return m.b;
  const sa = t.participants[m.a].seed ?? Infinity;
  const sb = t.participants[m.b].seed ?? Infinity;
  return sa <= sb ? m.a : m.b;
}

async function advanceOnce(id) { // bir addım irəlilət; dəyişiklik oldusa true
  const t = await Tournament.findById(id).lean();
  if (!t || t.status !== 'running') return false;
  if (!t.matches || t.matches.length === 0) { await buildBracket(id); return true; }
  const at = (r, s) => t.matches.find((m) => m.round === r && m.slot === s);
  let changed = false;

  // 1) bitmiş matç döyüşlərinin nəticəsini cədvələ yaz
  const open = t.matches.filter((m) => m.duel && m.winner === null);
  if (open.length) {
    const duels = await Duel.find({ _id: { $in: open.map((m) => m.duel) }, status: { $in: ['finished', 'cancelled'] } }).select('status winner').lean();
    for (const d of duels) {
      const m = open.find((x) => String(x.duel) === String(d._id));
      if (d.status === 'cancelled') { // gözlənilməz ləğv: matç yenidən yaradılsın
        await Tournament.updateOne({ _id: id, matches: { $elemMatch: { round: m.round, slot: m.slot, duel: d._id } } }, { $set: { 'matches.$.duel': null } });
      } else {
        await Tournament.updateOne(
          { _id: id, matches: { $elemMatch: { round: m.round, slot: m.slot, winner: null } } },
          { $set: { 'matches.$.winner': matchWinner(t, m, d.winner) } },
        );
      }
      changed = true;
    }
  }
  if (changed) return true;

  // 2) qalibləri növbəti raunda keçir
  for (const m of t.matches) {
    if (m.winner === null || m.round >= t.rounds) continue;
    const field = m.slot % 2 === 0 ? 'a' : 'b';
    const nxt = at(m.round + 1, Math.floor(m.slot / 2));
    if (nxt && nxt[field] === null) {
      const r = await Tournament.updateOne(
        { _id: id, matches: { $elemMatch: { round: nxt.round, slot: nxt.slot, [field]: null } } },
        { $set: { [`matches.$.${field}`]: m.winner } },
      );
      if (r.modifiedCount) changed = true;
    }
  }
  if (changed) return true;

  // 3) hər iki iştirakçısı bəlli olan matçlar üçün döyüş yarat
  for (const m of t.matches) {
    if (m.a === null || m.b === null || m.duel || m.winner !== null) continue;
    if (await createMatchDuel(t, m)) changed = true;
  }

  // 4) cari raund
  const pendingRounds = t.matches.filter((m) => m.winner === null).map((m) => m.round);
  const cur = pendingRounds.length ? Math.min(...pendingRounds) : t.rounds;
  if (cur !== t.currentRound) await Tournament.updateOne({ _id: id, status: 'running' }, { $set: { currentRound: cur } });

  // 5) final bitibsə turniri bağla
  const final = at(t.rounds, 0);
  if (final && final.winner !== null) { await finishTournament(t, final); return false; }
  return changed;
}

function advance(id) { // dəyişiklik qalmayana qədər irəlilət
  return withLock(id, async () => {
    for (let i = 0; i < 100; i += 1) if (!(await advanceOnce(id))) break;
  });
}

function placesOf(t, final) { // yer hesablanması: 1, 2, 3 (yarımfinal), 5 (1/4) ...
  const places = new Map([[final.winner, 1]]);
  for (const m of t.matches) {
    if (m.winner === null || m.a === null || m.b === null) continue;
    const loser = m.winner === m.a ? m.b : m.a;
    if (!places.has(loser)) places.set(loser, 2 ** (t.rounds - m.round) + 1);
  }
  return places;
}

async function finishTournament(t, final) { // çempion, medallar, kuboklar, tarixçə
  const loserIdx = final.a === final.winner ? final.b : final.a;
  const winner = t.participants[final.winner];
  const runner = loserIdx !== null ? t.participants[loserIdx] : null;
  const claimed = await Tournament.findOneAndUpdate(
    { _id: t._id, status: 'running' },
    { $set: { status: 'finished', finishedAt: new Date(), currentRound: t.rounds, winner: { ref: winner.ref, name: winner.name }, runnerUp: runner ? { ref: runner.ref, name: runner.name } : null } },
    { new: true },
  );
  if (!claimed) return;
  const places = placesOf(t, final);

  if (t.kind === 'user') {
    await payPrizes(claimed, places).catch((e) => console.error('⚠️ Turnir mükafatı xətası:', e.message)); // YENİ: sabit pul mükafatı
    await progression.unlock(winner.ref, `tournament:${t._id}:1`, t.prizeXp);
    await User.updateOne({ _id: winner.ref }, { $inc: { tournamentWins: 1 } });
    await progression.checkUser(winner.ref);
    if (runner) await progression.unlock(runner.ref, `tournament:${t._id}:2`, Math.floor(t.prizeXp / 2));
  } else {
    for (const [idx, place] of places) {
      const p = t.participants[idx];
      await clanService.addHistory({
        clan: p.ref, type: 'tournament', title: t.name, result: place === 1 ? 'win' : 'loss', refId: String(t._id), points: 0,
        data: { place, tournamentId: t._id, participants: t.participantCount },
      });
      if (place <= 2) {
        await Clan.updateOne(
          { _id: p.ref, 'trophies.tournament': { $ne: t._id } },
          { $push: { trophies: { kind: 'tournament', tournament: t._id, place, name: `${t.name} · ${place}-ci yer`, earnedAt: new Date() } } },
        );
        const clan = await Clan.findById(p.ref);
        if (clan) await clanService.checkAchievements(clan);
      }
    }
  }
  socket.emitGlobal('tournament:finished', toDTO(claimed));
}

// YENİ: sabit mükafat fondunun paylanması (bir dəfə). 1-ci, 2-ci yer və iki yarımfinalçı; paylanmayan qalıq platformaya qaytarılır
async function payPrizes(t, places) {
  const table = prizeTable(t);
  if (!table || !t.prizeReserved) return;
  const claim = await Tournament.findOneAndUpdate({ _id: t._id, prizeReserved: true, prizeSettled: { $ne: true } }, { $set: { prizeSettled: true } });
  if (!claim) return;
  let paid = 0;
  for (const [idx, place] of places) {
    const amount = place === 1 ? table.first : place === 2 ? table.second : place === 3 ? table.thirdEach : 0;
    if (amount <= 0) continue;
    const p = t.participants[idx];
    const r = await walletService.credit(p.ref, amount, 'prize', { tournament: t._id, refId: String(t._id), key: `tprize:${t._id}:${p.ref}` });
    paid += amount;
    if (!r.duplicate) socket.emitToUser(String(p.ref), 'tournament:prize', { tournamentId: t._id, name: t.name, place, amount });
  }
  await revenueService.release(table.pool - paid);
}

async function releasePrize(t) { // ləğvdə fond platformaya qaytarılır
  if (!t.prizePool || !t.prizeReserved) return;
  const claim = await Tournament.findOneAndUpdate({ _id: t._id, prizeReserved: true, prizeSettled: { $ne: true } }, { $set: { prizeSettled: true } });
  if (claim) await revenueService.release(t.prizePool);
}

async function cancel(id, adminId) { // admin ləğvi: aktiv matçların hədiyyələri qaytarılır
  const t = await Tournament.findOneAndUpdate(
    { _id: id, status: { $in: ['registration', 'running'] } },
    { $set: { status: 'cancelled', finishedAt: new Date() } },
    { new: true },
  );
  if (!t) throw new ApiError(409, 'Turnir tapılmadı və ya artıq bitib');
  await releasePrize(t);
  const active = await Duel.find({ tournament: id, status: { $in: ['active', 'review', 'disputed'] } }).select('_id').lean(); // nəticəsi gözləyən matçlar da
  for (const d of active) {
    await duelService.finishDuel(d._id, { void: true }).catch((e) => console.error('⚠️ Matç ləğvi xətası:', e.message));
  }
  console.warn(`🏆 AUDIT: admin ${adminId} turniri ləğv etdi ${id}`);
  socket.emitGlobal('tournament:cancelled', { id: t._id });
  return toDTO(t);
}

async function tick() { // taymer: vaxtı çatanları başlat, işləyənləri irəlilət
  const now = new Date();
  const empty = await Tournament.find({ status: 'registration', startsAt: { $ne: null, $lte: now }, participantCount: { $lt: 2 } }).limit(20); // başlama vaxtı çatıb, iştirakçı azdır → ləğv
  for (const e of empty) {
    const c = await Tournament.findOneAndUpdate({ _id: e._id, status: 'registration', participantCount: { $lt: 2 } }, { $set: { status: 'cancelled', finishedAt: now } }, { new: true });
    if (c) { await releasePrize(c); socket.emitGlobal('tournament:cancelled', { id: c._id }); }
  }
  const due = await Tournament.find({ status: 'registration', startsAt: { $ne: null, $lte: now }, participantCount: { $gte: 2 } }).select('_id').limit(10).lean();
  for (const t of due) await start(t._id).catch((e) => console.error('⚠️ Turnir başlama xətası:', e.message));
  const running = await Tournament.find({ status: 'running' }).select('_id').limit(50).lean();
  for (const t of running) await advance(t._id).catch((e) => console.error('⚠️ Turnir irəliləmə xətası:', e.message));
}

module.exports = { SIZES, seedOrder, nextPow2, list, getOne, create, register, unregister, start, advance, cancel, tick };
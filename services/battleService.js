// Fərdi döyüşlər (1 vs 1), klan qarşılaşmaları (klan vs klan) və komanda döyüşləri (2 vs 2, 5 vs 5 — sabit heyətlə):
// çağırış → qəbul → aktiv → bitmə → etiraz müddəti (təsdiq / etiraz) → [admin baxışı] → yekun
const mongoose = require('mongoose'); // ID
const env = require('../config/env'); // pul modeli
const Duel = require('../models/Duel'); // döyüş modeli
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const ChatGroup = require('../models/ChatGroup'); // komanda (qrup)
const Transaction = require('../models/Transaction'); // YENİ: döyüş statistikası
const BattleDispute = require('../models/BattleDispute'); // YENİ: etirazlar
const blockService = require('./blockService'); // bloklama
const privacyService = require('./privacyService'); // məxfilik
const duelService = require('./duelService'); // DTO, hesablaşma
const shopService = require('./shopService'); // kosmetika (ən çox töhfə verənlər)
const socket = require('./socket'); // canlı bildiriş
const { roleOf, can } = require('../utils/clanPerms'); // klan səlahiyyətləri
const { normalize } = require('../utils/cities'); // şəhər
const ApiError = require('../utils/ApiError'); // xəta sinfi

const CHALLENGE_TTL_MS = 10 * 60 * 1000; // çağırış 10 dəqiqə qüvvədədir
const MAX_PENDING_OUT = 3; // eyni anda gözləyən çağırış limiti
const TEAM_SIZES = [2, 5]; // YENİ: 2 vs 2 və 5 vs 5
const TEAM_MANAGERS = ['owner', 'admin']; // komanda adından çağıra / qəbul edə bilənlər
const BUSY = ['active', 'settling']; // "döyüşdədir" vəziyyətləri (yeni döyüşə mane olur)
const { toDTO, LIVE, RESULT_PENDING } = duelService;

async function myClanWithRole(user) { // istifadəçinin klanı + rolu
  if (!user.clan) throw new ApiError(403, 'Klanda deyilsiniz');
  const clan = await Clan.findById(user.clan);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  return { clan, role: roleOf(clan, user) };
}

async function notifyClanManagers(clanId, leaderId, event, data) { // lider + köməkçilərə
  const staff = await User.find({ clan: clanId, clanRole: 'deputy', isBanned: false }).select('_id').lean();
  new Set([String(leaderId), ...staff.map((u) => String(u._id))]).forEach((id) => socket.emitToUser(id, event, data));
}

async function managedGroup(userId, groupId) { // istifadəçinin sahib/admin olduğu qrup
  const g = await ChatGroup.findOne({ _id: groupId, members: { $elemMatch: { user: userId, role: { $in: TEAM_MANAGERS } } } }).select('name owner members memberCount').lean();
  if (!g) throw new ApiError(403, 'Bu komanda adından yalnız qrup sahibi və ya admini çıxış edə bilər');
  return g;
}

const teamManagers = (g) => g.members.filter((m) => TEAM_MANAGERS.includes(m.role)).map((m) => String(m.user));

const pairFilter = (a, b) => ({ $or: [{ refA: a, refB: b }, { refA: b, refB: a }] });
const involves = (ids) => ({ $or: [{ refA: { $in: ids } }, { refB: { $in: ids } }] });

// YENİ: komanda heyətinin yoxlanması — say düz olmalı, hamısı qrupun üzvü, bloklanmamış, təkrarsız
async function buildRoster(group, ids, size) {
  const unique = [...new Set((ids || []).map(String))];
  if (unique.length !== size) throw new ApiError(400, `Heyətdə düz ${size} fərqli oyunçu olmalıdır`);
  const memberSet = new Set(group.members.map((m) => String(m.user)));
  const outsider = unique.find((id) => !memberSet.has(id));
  if (outsider) throw new ApiError(400, 'Heyətdəki bütün oyunçular komandanın üzvü olmalıdır');
  const users = await User.find({ _id: { $in: unique }, isBanned: false }).select('username').lean();
  if (users.length !== size) throw new ApiError(400, 'Heyətdəki oyunçulardan biri tapılmadı və ya bloklanıb');
  const byId = new Map(users.map((u) => [String(u._id), u.username]));
  return unique.map((id) => ({ user: id, username: byId.get(id) }));
}

async function assertPlayersFree(userIds) { // oyunçu eyni anda iki komanda döyüşündə oynaya bilməz
  const busy = await Duel.findOne({ kind: 'team', status: { $in: BUSY }, $or: [{ 'rosterA.user': { $in: userIds } }, { 'rosterB.user': { $in: userIds } }] }).select('_id').lean();
  if (busy) throw new ApiError(409, 'Heyətdəki oyunçulardan biri artıq başqa komanda döyüşündədir');
}

// ---------- Çağırışlar ----------

async function challengeUser(me, targetId, durationMin) { // oyunçunu fərdi döyüşə çağır (1 vs 1)
  if (String(me._id) === String(targetId)) throw new ApiError(400, 'Özünüzü çağıra bilməzsiniz');
  const target = await User.findOne({ _id: targetId, isBanned: false }).select('username').lean();
  if (!target) throw new ApiError(404, 'İstifadəçi tapılmadı');
  await blockService.assertCanInteract(me._id, target._id);
  await privacyService.assertAllowed(me._id, target._id, 'battleChallenges'); // kim çağıra bilər
  if ((await Duel.countDocuments({ kind: 'user', status: 'pending', createdBy: me._id, expiresAt: { $gt: new Date() } })) >= MAX_PENDING_OUT) {
    throw new ApiError(429, `Eyni anda ən çox ${MAX_PENDING_OUT} gözləyən çağırışınız ola bilər`);
  }
  if (await Duel.exists({ kind: 'user', status: 'pending', expiresAt: { $gt: new Date() }, ...pairFilter(me._id, target._id) })) {
    throw new ApiError(409, 'Bu oyunçu ilə artıq gözləyən çağırış var');
  }
  const duel = await Duel.create({
    kind: 'user', format: '1v1', status: 'pending', nameA: me.username, nameB: target.username, refA: me._id, refB: target._id,
    durationMin, createdBy: me._id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS), payoutMode: env.BATTLE_PAYOUT_MODE,
  });
  const dto = toDTO(duel);
  socket.emitToUser(String(target._id), 'battle:challenge', dto);
  return dto;
}

async function challengeClan(me, targetClanId, durationMin) { // klanı qarşılaşmaya çağır (lider / köməkçi)
  const { clan, role } = await myClanWithRole(me);
  if (!can(role, 'battle')) throw new ApiError(403, 'Klan döyüşünə yalnız lider və köməkçi çağıra bilər');
  if (String(clan._id) === String(targetClanId)) throw new ApiError(400, 'Öz klanınızı çağıra bilməzsiniz');
  const target = await Clan.findById(targetClanId).select('name leader').lean();
  if (!target) throw new ApiError(404, 'Klan tapılmadı');
  if ((await Duel.countDocuments({ kind: 'clan', status: 'pending', refA: clan._id, expiresAt: { $gt: new Date() } })) >= MAX_PENDING_OUT) {
    throw new ApiError(429, `Klanın eyni anda ən çox ${MAX_PENDING_OUT} gözləyən çağırışı ola bilər`);
  }
  if (await Duel.exists({ kind: 'clan', status: 'pending', expiresAt: { $gt: new Date() }, ...pairFilter(clan._id, target._id) })) {
    throw new ApiError(409, 'Bu klanla artıq gözləyən çağırış var');
  }
  const duel = await Duel.create({
    kind: 'clan', format: 'clan', status: 'pending', nameA: clan.name, nameB: target.name, refA: clan._id, refB: target._id,
    durationMin, createdBy: me._id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS), payoutMode: env.BATTLE_PAYOUT_MODE,
  });
  const dto = toDTO(duel);
  await notifyClanManagers(target._id, target.leader, 'battle:challenge', dto);
  socket.emitToClan(String(clan._id), 'clan:battle-challenge-sent', dto);
  return dto;
}

// YENİ: 2 vs 2 / 5 vs 5 — çağıran öz heyətini seçir, qarşı tərəf qəbul edəndə eyni sayda heyət seçir
async function challengeTeam(me, fromGroupId, targetGroupId, durationMin, { size, roster } = {}) {
  if (!TEAM_SIZES.includes(size)) throw new ApiError(400, 'Format 2 vs 2 və ya 5 vs 5 olmalıdır');
  if (String(fromGroupId) === String(targetGroupId)) throw new ApiError(400, 'Komanda özünü çağıra bilməz');
  const mine = await managedGroup(me._id, fromGroupId);
  const target = await ChatGroup.findById(targetGroupId).select('name members memberCount').lean();
  if (!target) throw new ApiError(404, 'Komanda tapılmadı');
  if (mine.memberCount < size || target.memberCount < size) throw new ApiError(400, `${size} vs ${size} üçün hər komandada ən az ${size} üzv olmalıdır`);
  const rosterA = await buildRoster(mine, roster, size);
  const targetMembers = new Set(target.members.map((m) => String(m.user)));
  if (rosterA.some((p) => targetMembers.has(String(p.user)))) throw new ApiError(400, 'Hər iki komandanın üzvü olan oyunçu heyətə daxil edilə bilməz');
  await assertPlayersFree(rosterA.map((p) => p.user));
  if ((await Duel.countDocuments({ kind: 'team', status: 'pending', refA: mine._id, expiresAt: { $gt: new Date() } })) >= MAX_PENDING_OUT) {
    throw new ApiError(429, `Komandanın eyni anda ən çox ${MAX_PENDING_OUT} gözləyən çağırışı ola bilər`);
  }
  if (await Duel.exists({ kind: 'team', status: 'pending', expiresAt: { $gt: new Date() }, ...pairFilter(mine._id, target._id) })) {
    throw new ApiError(409, 'Bu komanda ilə artıq gözləyən çağırış var');
  }
  const duel = await Duel.create({
    kind: 'team', format: `${size}v${size}`, teamSize: size, rosterA, status: 'pending', nameA: mine.name, nameB: target.name, refA: mine._id, refB: target._id,
    durationMin, createdBy: me._id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS), payoutMode: env.BATTLE_PAYOUT_MODE,
  });
  const dto = toDTO(duel);
  teamManagers(target).forEach((id) => socket.emitToUser(id, 'battle:challenge', dto));
  socket.emitToGroup(String(mine._id), 'team:battle-challenge-sent', dto);
  return dto;
}

async function loadPending(duelId) {
  const d = await Duel.findOne({ _id: duelId, status: 'pending' });
  if (!d) throw new ApiError(404, 'Çağırış tapılmadı və ya artıq cavablandırılıb');
  if (d.expiresAt && d.expiresAt <= new Date()) {
    await Duel.updateOne({ _id: d._id, status: 'pending' }, { $set: { status: 'cancelled' } });
    throw new ApiError(410, 'Çağırışın vaxtı bitib');
  }
  return d;
}

async function assertResponder(me, d) { // çağırışı yalnız qarşı tərəf cavablandıra bilər
  if (d.kind === 'user') {
    if (String(d.refB) !== String(me._id)) throw new ApiError(403, 'Bu çağırış sizə deyil');
    return null;
  }
  if (d.kind === 'team') return managedGroup(me._id, d.refB);
  const { clan, role } = await myClanWithRole(me);
  if (String(clan._id) !== String(d.refB) || !can(role, 'battle')) throw new ApiError(403, 'Bu çağırışa yalnız klanın lideri və ya köməkçisi cavab verə bilər');
  return null;
}

async function notifyChallenger(d, event, data) {
  if (d.kind === 'user') return socket.emitToUser(String(d.refA), event, data);
  if (d.kind === 'team') {
    const g = await ChatGroup.findById(d.refA).select('members').lean();
    if (g) teamManagers(g).forEach((id) => socket.emitToUser(id, event, data));
    return;
  }
  const c = await Clan.findById(d.refA).select('leader').lean();
  if (c) await notifyClanManagers(c._id, c.leader, event, data);
}

async function accept(me, duelId, { roster } = {}) { // çağırışı qəbul et → döyüş başlayır (komanda döyüşündə öz heyətini seç)
  const d = await loadPending(duelId);
  const myGroup = await assertResponder(me, d);
  const set = {};
  if (d.kind === 'user') {
    const [a, b] = await Promise.all([User.exists({ _id: d.refA, isBanned: false }), blockService.isBlockedEither(d.refA, d.refB)]);
    if (!a) throw new ApiError(404, 'Çağıran oyunçu artıq mövcud deyil');
    if (b) throw new ApiError(403, 'Bu istifadəçi ilə əlaqə mümkün deyil');
  } else if (d.kind === 'clan' && !(await Clan.exists({ _id: d.refA }))) {
    throw new ApiError(404, 'Çağıran klan artıq mövcud deyil');
  } else if (d.kind === 'team') {
    const challenger = await ChatGroup.findById(d.refA).select('members memberCount').lean();
    if (!challenger) throw new ApiError(404, 'Çağıran komanda artıq mövcud deyil');
    if (d.teamSize) { // YENİ: bərabər say + heyət yoxlaması
      const rosterB = await buildRoster(myGroup, roster, d.teamSize);
      const aMembers = new Set(challenger.members.map((m) => String(m.user)));
      const aIds = new Set((d.rosterA || []).map((p) => String(p.user)));
      if ((d.rosterA || []).length !== d.teamSize || [...aIds].some((id) => !aMembers.has(id))) {
        throw new ApiError(409, 'Çağıran komandanın heyəti artıq etibarlı deyil (oyunçu komandadan çıxıb)');
      }
      if (rosterB.some((p) => aIds.has(String(p.user)) || aMembers.has(String(p.user)))) throw new ApiError(400, 'Hər iki komandanın üzvü olan oyunçu heyətə daxil edilə bilməz');
      if (rosterB.length !== (d.rosterA || []).length) throw new ApiError(400, 'Tərəflərin oyunçu sayı bərabər olmalıdır');
      const aliveA = await User.countDocuments({ _id: { $in: [...aIds] }, isBanned: false });
      if (aliveA !== d.teamSize) throw new ApiError(409, 'Çağıran komandanın oyunçularından biri bloklanıb');
      await assertPlayersFree([...aIds, ...rosterB.map((p) => String(p.user))]);
      set.rosterB = rosterB;
    } else if (challenger.memberCount < 2 || myGroup.memberCount < 2) {
      throw new ApiError(400, 'Hər komandada ən az 2 üzv olmalıdır');
    }
  }
  if (await Duel.exists({ kind: d.kind, status: { $in: BUSY }, ...involves([d.refA, d.refB]) })) {
    throw new ApiError(409, 'İştirakçılardan biri artıq döyüşdədir, bitdikdən sonra qəbul edin');
  }
  const now = new Date();
  const started = await Duel.findOneAndUpdate(
    { _id: d._id, status: 'pending', expiresAt: { $gt: now } },
    { $set: { ...set, status: 'active', startedAt: now, endsAt: new Date(now.getTime() + d.durationMin * 60000), payoutMode: d.payoutMode || env.BATTLE_PAYOUT_MODE }, $unset: { expiresAt: 1 } },
    { new: true },
  );
  if (!started) throw new ApiError(409, 'Çağırış artıq etibarlı deyil');
  const dto = toDTO(started);
  await notifyChallenger(started, 'battle:accepted', dto);
  if (started.kind === 'clan') {
    socket.emitToClan(String(started.refA), 'battle:started', dto);
    socket.emitToClan(String(started.refB), 'battle:started', dto);
  } else if (started.kind === 'team') {
    socket.emitToGroup(String(started.refA), 'battle:started', dto);
    socket.emitToGroup(String(started.refB), 'battle:started', dto);
  }
  socket.emitGlobal('battle:started', dto);
  return dto;
}

async function decline(me, duelId) { // çağırışı rədd et
  const d = await loadPending(duelId);
  await assertResponder(me, d);
  const r = await Duel.updateOne({ _id: d._id, status: 'pending' }, { $set: { status: 'cancelled' } });
  if (r.modifiedCount !== 1) throw new ApiError(409, 'Çağırış artıq cavablandırılıb');
  await notifyChallenger(d, 'battle:declined', { id: d._id });
  return { declined: true };
}

async function cancel(me, duelId) { // öz çağırışını geri götür
  const d = await loadPending(duelId);
  if (d.kind === 'user') {
    if (String(d.refA) !== String(me._id)) throw new ApiError(403, 'Bu çağırış sizin deyil');
  } else if (d.kind === 'team') {
    await managedGroup(me._id, d.refA);
  } else {
    const { clan, role } = await myClanWithRole(me);
    if (String(clan._id) !== String(d.refA) || !can(role, 'battle')) throw new ApiError(403, 'Bu çağırışı yalnız klanın lideri və ya köməkçisi ləğv edə bilər');
  }
  const r = await Duel.updateOne({ _id: d._id, status: 'pending' }, { $set: { status: 'cancelled' } });
  if (r.modifiedCount !== 1) throw new ApiError(409, 'Çağırış artıq cavablandırılıb');
  if (d.kind === 'user') socket.emitToUser(String(d.refB), 'battle:cancelled', { id: d._id });
  return { cancelled: true };
}

// ---------- YENİ: nəticənin təsdiqi və etiraz ----------

// İstifadəçi bu döyüşdə hansı tərəfi təmsil edir (təsdiq / etiraz hüququ üçün)
async function sideOf(me, d) {
  const uid = String(me._id);
  const kind = d.kind || 'city';
  if (kind === 'user') return uid === String(d.refA) ? 'A' : uid === String(d.refB) ? 'B' : null;
  if (kind === 'clan') {
    if (!me.clan) return null;
    const side = String(me.clan) === String(d.refA) ? 'A' : String(me.clan) === String(d.refB) ? 'B' : null;
    if (!side) return null;
    const clan = await Clan.findById(me.clan).select('leader').lean();
    return clan && can(roleOf(clan, me), 'battle') ? side : null; // klan adından lider / köməkçi
  }
  if (kind === 'team') {
    if ((d.rosterA || []).some((p) => String(p.user) === uid)) return 'A'; // heyətdəki oyunçu
    if ((d.rosterB || []).some((p) => String(p.user) === uid)) return 'B';
    const g = await ChatGroup.find({ _id: { $in: [d.refA, d.refB] }, members: { $elemMatch: { user: me._id, role: { $in: TEAM_MANAGERS } } } }).select('_id').lean();
    const ids = new Set(g.map((x) => String(x._id)));
    if (ids.has(String(d.refA)) && ids.has(String(d.refB))) return null; // hər iki komandada idarəçidir
    return ids.has(String(d.refA)) ? 'A' : ids.has(String(d.refB)) ? 'B' : null;
  }
  // city: öz şəhərini dəstəkləyib hədiyyə göndərmiş sakin
  const u = await User.findById(me._id).select('city').lean();
  const city = u && u.city ? normalize(u.city) : '';
  const side = city && city === normalize(d.nameA) ? 'A' : city && city === normalize(d.nameB) ? 'B' : null;
  if (!side) return null;
  return (await Transaction.exists({ duel: d._id, user: me._id, type: 'gift', side })) ? side : null;
}

async function loadInReview(duelId) {
  if (!mongoose.isValidObjectId(duelId)) throw new ApiError(400, 'Yanlış ID');
  const d = await Duel.findById(duelId);
  if (!d) throw new ApiError(404, 'Döyüş tapılmadı');
  if (!RESULT_PENDING.includes(d.status)) throw new ApiError(409, 'Bu döyüşün nəticəsi təsdiq gözləmir');
  return d;
}

async function confirmResult(me, duelId) { // nəticəni təsdiqlə: iki tərəf təsdiqləyibsə dərhal yekunlaşır
  const d = await loadInReview(duelId);
  if ((d.kind || 'city') === 'city') throw new ApiError(400, 'Şəhər duelində təsdiq tələb olunmur: etiraz müddəti bitəndə nəticə yekunlaşır');
  if (d.status !== 'review') throw new ApiError(409, 'Nəticəyə etiraz olunub, admin qərarı gözlənilir');
  const side = await sideOf(me, d);
  if (!side) throw new ApiError(403, 'Nəticəni yalnız iştirakçı tərəflər təsdiqləyə bilər');
  if (await BattleDispute.exists({ duel: d._id, side, status: 'open' })) throw new ApiError(409, 'Tərəfiniz etiraz edib, təsdiq mümkün deyil');
  const field = side === 'A' ? 'confirmedA' : 'confirmedB';
  const updated = await Duel.findOneAndUpdate({ _id: d._id, status: 'review' }, { $set: { [field]: true } }, { new: true });
  if (!updated) throw new ApiError(409, 'Nəticə artıq yekunlaşıb və ya etiraz olunub');
  if (updated.confirmedA && updated.confirmedB && !updated.disputeCount) {
    return duelService.settle(updated._id, { from: ['review'] }); // hər iki tərəf razıdır
  }
  const dto = toDTO(updated);
  socket.emitToDuel(String(updated._id), 'duel:update', dto);
  return dto;
}

async function openDispute(me, duelId, { reason, note = '', evidenceUrl = '' }) { // nəticəyə etiraz: mükafatlar admin qərarına qədər dayandırılır
  const d = await loadInReview(duelId);
  if (d.reviewUntil && d.reviewUntil <= new Date() && d.status === 'review') throw new ApiError(409, 'Etiraz müddəti bitib');
  const side = await sideOf(me, d);
  if (!side) throw new ApiError(403, 'Nəticəyə yalnız iştirakçı tərəflər etiraz edə bilər');
  if ((side === 'A' && d.confirmedA) || (side === 'B' && d.confirmedB)) throw new ApiError(409, 'Tərəfiniz nəticəni artıq təsdiqləyib');
  let dispute;
  try {
    dispute = await BattleDispute.create({ duel: d._id, user: me._id, username: me.username, side, reason, note: String(note).trim().slice(0, 500), evidenceUrl });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu döyüşə artıq etiraz etmisiniz');
    throw e;
  }
  const updated = await Duel.findOneAndUpdate(
    { _id: d._id, status: { $in: RESULT_PENDING } },
    { $set: { status: 'disputed' }, $inc: { disputeCount: 1 } },
    { new: true },
  );
  if (!updated) { // arada yekunlaşıb
    await BattleDispute.deleteOne({ _id: dispute._id });
    throw new ApiError(409, 'Nəticə artıq yekunlaşıb');
  }
  const dto = toDTO(updated);
  socket.emitToDuel(String(updated._id), 'duel:update', dto);
  duelService.notifySides(updated, 'battle:disputed', { duelId: updated._id, side, reason });
  console.warn(`⚖️ AUDIT: istifadəçi ${me._id} döyüş ${updated._id} nəticəsinə etiraz etdi (${reason})`);
  return { dispute: disputeDTO(dispute), duel: dto };
}

const disputeDTO = (x) => ({
  id: x._id, duelId: x.duel && x.duel._id ? x.duel._id : x.duel, user: { id: x.user && x.user._id ? x.user._id : x.user, username: x.username },
  side: x.side, reason: x.reason, note: x.note, evidenceUrl: x.evidenceUrl || '', status: x.status, outcome: x.outcome || null,
  adminNote: x.adminNote || '', createdAt: x.createdAt, reviewedAt: x.reviewedAt || null,
});

// ---------- YENİ: admin baxışı ----------

async function listDisputes({ status = 'open', page = 1, limit = 20 }) {
  const rows = await BattleDispute.find({ status }).sort({ createdAt: status === 'open' ? 1 : -1 }).skip((page - 1) * limit).limit(limit).lean();
  const duels = await Duel.find({ _id: { $in: [...new Set(rows.map((r) => String(r.duel)))] } });
  const byId = new Map(duels.map((d) => [String(d._id), toDTO(d)]));
  return rows.map((r) => ({ ...disputeDTO(r), duel: byId.get(String(r.duel)) || null }));
}

async function resolveDispute(adminId, duelId, { action, winner = null, note = '' }) { // uphold = ilkin nəticə qalır, override = qalibi dəyiş, void = ləğv (hədiyyələr qaytarılır)
  if (action === 'override' && !['A', 'B', 'draw'].includes(winner)) throw new ApiError(400, 'Yeni qalib (A, B və ya draw) göstərilməlidir');
  const now = new Date();
  const claimed = await Duel.findOneAndUpdate(
    { _id: duelId, status: { $in: RESULT_PENDING } },
    { $set: { resolution: { action, winner: action === 'override' ? winner : null, note: String(note).slice(0, 300), by: adminId, at: now } } },
    { new: true },
  );
  if (!claimed) throw new ApiError(409, 'Döyüş tapılmadı və ya nəticəsi artıq yekunlaşıb');
  const disputes = await BattleDispute.find({ duel: claimed._id, status: 'open' }).select('user').lean();
  await BattleDispute.updateMany({ duel: claimed._id, status: 'open' }, { $set: { status: 'resolved', outcome: action, adminNote: String(note).slice(0, 300), reviewedBy: adminId, reviewedAt: now } });
  const finalWinner = action === 'override' ? winner : claimed.provisionalWinner || duelService.computeWinner(claimed);
  const dto = await duelService.settle(claimed._id, action === 'void' ? { void: true, from: RESULT_PENDING } : { winner: finalWinner, from: RESULT_PENDING });
  for (const x of disputes) socket.emitToUser(String(x.user), 'battle:dispute-resolved', { duelId: claimed._id, outcome: action, winner: dto.winner, note });
  console.warn(`⚖️ AUDIT: admin ${adminId} döyüş ${claimed._id} etirazı üzrə "${action}" qərarı verdi${action === 'override' ? ` (qalib: ${winner})` : ''}`);
  return dto;
}

// ---------- YENİ: döyüş statistikası və əvvəlki qarşılaşmalar ----------

async function stats(d) { // tərəflər üzrə dəstəkçi sayı, hədiyyə sayı, ən çox töhfə verənlər
  const rows = await Transaction.aggregate([
    { $match: { duel: d._id, type: 'gift' } },
    { $group: { _id: { side: '$side', user: '$user' }, total: { $sum: '$amount' }, gifts: { $sum: 1 }, lastAt: { $max: '$createdAt' } } },
    { $sort: { total: -1 } },
  ]);
  const top = { A: rows.filter((r) => r._id.side === 'A').slice(0, 5), B: rows.filter((r) => r._id.side === 'B').slice(0, 5) };
  const users = await User.find({ _id: { $in: [...top.A, ...top.B].map((r) => r._id.user) } }).select('username avatarUrl level equipped isBanned').lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const side = (s) => {
    const list = rows.filter((r) => r._id.side === s);
    return {
      backers: list.length,
      gifts: list.reduce((n, r) => n + r.gifts, 0),
      total: list.reduce((n, r) => n + r.total, 0),
      topContributors: top[s].filter((r) => byId.has(String(r._id.user)) && !byId.get(String(r._id.user)).isBanned).map((r) => {
        const u = byId.get(String(r._id.user));
        return { user: { id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, cosmetics: shopService.cosmeticsOf(u) }, total: r.total, gifts: r.gifts };
      }),
    };
  };
  const pool = d.scoreA + d.scoreB;
  return {
    A: side('A'), B: side('B'),
    shareA: pool ? Math.round((d.scoreA / pool) * 100) : 50, shareB: pool ? 100 - Math.round((d.scoreA / pool) * 100) : 50,
    lead: d.scoreA === d.scoreB ? null : d.scoreA > d.scoreB ? 'A' : 'B', margin: Math.abs(d.scoreA - d.scoreB),
    lastScoreAt: d.lastScoreAt || null,
  };
}

async function headToHead(d, limit = 10) { // bu iki tərəfin əvvəlki görüşləri
  const kind = d.kind || 'city';
  const filter = kind === 'city'
    ? { ...duelService.CITY, status: 'finished', _id: { $ne: d._id }, $or: [{ nameA: d.nameA, nameB: d.nameB }, { nameA: d.nameB, nameB: d.nameA }] }
    : { kind, status: 'finished', _id: { $ne: d._id }, ...pairFilter(d.refA, d.refB) };
  const [items, all] = await Promise.all([
    Duel.find(filter).sort({ finishedAt: -1 }).limit(limit).lean(),
    Duel.find(filter).select('refA nameA winner').limit(500).lean(),
  ]);
  const sameOrient = (x) => (kind === 'city' ? x.nameA === d.nameA : String(x.refA) === String(d.refA)); // bu döyüşün A tərəfi o döyüşdə də A idimi
  const winnerFor = (x) => (x.winner === 'draw' ? 'draw' : (x.winner === 'A') === sameOrient(x) ? 'A' : 'B'); // bu döyüşün A/B tərəfinə çevrilmiş qalib
  const summary = { total: all.length, winsA: 0, winsB: 0, draws: 0 };
  for (const x of all) {
    const w = winnerFor(x);
    if (w === 'A') summary.winsA += 1; else if (w === 'B') summary.winsB += 1; else summary.draws += 1;
  }
  return {
    summary,
    matches: items.map((x) => ({
      id: x._id, format: toDTO(x).format, nameA: x.nameA, nameB: x.nameB, scoreA: x.scoreA, scoreB: x.scoreB,
      winner: x.winner, winnerName: x.winner === 'draw' ? null : x.winner === 'A' ? x.nameA : x.nameB, result: winnerFor(x),
      tournament: x.tournament || null, finishedAt: x.finishedAt,
    })),
  };
}

async function detail(me, duelId) { // döyüş ekranı: hər şey bir sorğuda
  const d = await duelService.findById(duelId);
  const [st, h2h, side, myDispute] = await Promise.all([
    stats(d),
    d.status === 'pending' ? null : headToHead(d),
    LIVE.includes(d.status) || d.status === 'finished' ? sideOf(me, d) : null,
    BattleDispute.findOne({ duel: d._id, user: me._id }).lean(),
  ]);
  const inReview = d.status === 'review' && (!d.reviewUntil || d.reviewUntil > new Date());
  const confirmed = side === 'A' ? d.confirmedA : side === 'B' ? d.confirmedB : false;
  return {
    ...toDTO(d),
    stats: st,
    headToHead: h2h,
    viewer: {
      side, // təmsil etdiyim tərəf (yoxdursa null)
      canConfirm: inReview && !!side && (d.kind || 'city') !== 'city' && !confirmed && !myDispute,
      canDispute: (inReview || d.status === 'disputed') && !!side && !confirmed && !myDispute,
      myDispute: myDispute ? disputeDTO(myDispute) : null,
    },
  };
}

// ---------- Siyahılar ----------

async function list({ kind, status = 'active', page = 1, limit = 20 }) { // açıq siyahı: aktiv / nəticə gözləyən / bitmiş
  const st = status === 'review' ? { $in: RESULT_PENDING } : status;
  const filter = { status: st, ...(kind ? (kind === 'city' ? duelService.CITY : { kind }) : {}) };
  const sort = status === 'finished' ? { finishedAt: -1 } : status === 'review' ? { reviewUntil: 1 } : { endsAt: 1, createdAt: -1 };
  const items = await Duel.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
  return items.map(toDTO);
}

async function mineFilter(user) { // istifadəçinin, klanının və komandalarının döyüşləri
  const or = [{ kind: 'user', ...involves([user._id]) }];
  if (user.clan) or.push({ kind: 'clan', ...involves([user.clan]) });
  const groups = await ChatGroup.find({ 'members.user': user._id }).select('_id').limit(200).lean();
  if (groups.length) or.push({ kind: 'team', ...involves(groups.map((g) => g._id)) });
  or.push({ kind: 'team', $or: [{ 'rosterA.user': user._id }, { 'rosterB.user': user._id }] }); // YENİ: heyətində olduğum döyüşlər
  return { $or: or };
}

async function mine(user) {
  const base = await mineFilter(user);
  const [current, recent] = await Promise.all([
    Duel.find({ ...base, $and: [{ $or: [{ status: { $in: LIVE } }, { status: 'pending', expiresAt: { $gt: new Date() } }] }] }).sort({ createdAt: -1 }).limit(50),
    Duel.find({ ...base, status: 'finished' }).sort({ finishedAt: -1 }).limit(10),
  ]);
  return { current: current.map(toDTO), recent: recent.map(toDTO) };
}

async function incomingFilter(user) { // mənə (və ya idarə etdiyim klana / komandaya) gələn çağırışlar
  const or = [{ kind: 'user', refB: user._id }];
  if (user.clan) {
    const clan = await Clan.findById(user.clan).select('leader').lean();
    if (clan && can(roleOf(clan, user), 'battle')) or.push({ kind: 'clan', refB: user.clan });
  }
  const managed = await ChatGroup.find({ members: { $elemMatch: { user: user._id, role: { $in: TEAM_MANAGERS } } } }).select('_id').limit(200).lean();
  if (managed.length) or.push({ kind: 'team', refB: { $in: managed.map((g) => g._id) } });
  return { status: 'pending', expiresAt: { $gt: new Date() }, $or: or };
}

async function incoming(user) {
  const items = await Duel.find(await incomingFilter(user)).sort({ createdAt: -1 }).limit(50);
  return items.map(toDTO);
}

async function incomingCount(user) {
  return Duel.countDocuments(await incomingFilter(user));
}

async function expirePending() { // taymer: vaxtı bitən çağırışlar
  const r = await Duel.updateMany({ status: 'pending', expiresAt: { $lte: new Date() } }, { $set: { status: 'cancelled' } });
  return r.modifiedCount;
}

module.exports = {
  TEAM_SIZES, challengeUser, challengeClan, challengeTeam, accept, decline, cancel,
  confirmResult, openDispute, listDisputes, resolveDispute, stats, headToHead, detail,
  list, mine, incoming, incomingCount, expirePending, mineFilter,
};
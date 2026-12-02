// Fərdi döyüşlər (oyunçu vs oyunçu), klan qarşılaşmaları (klan vs klan) və komanda döyüşləri (qrup vs qrup):
// çağırış → qəbul → aktiv → avtomatik bitmə
const Duel = require('../models/Duel'); // döyüş modeli
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const ChatGroup = require('../models/ChatGroup'); // komanda (qrup)
const blockService = require('./blockService'); // bloklama
const privacyService = require('./privacyService'); // məxfilik
const duelService = require('./duelService'); // DTO, CITY filtri
const socket = require('./socket'); // canlı bildiriş
const { roleOf, can } = require('../utils/clanPerms'); // klan səlahiyyətləri
const ApiError = require('../utils/ApiError'); // xəta sinfi

const CHALLENGE_TTL_MS = 10 * 60 * 1000; // çağırış 10 dəqiqə qüvvədədir
const MAX_PENDING_OUT = 3; // eyni anda gözləyən çağırış limiti
const MIN_TEAM_MEMBERS = 2; // komanda döyüşü üçün qrupda minimum üzv
const TEAM_MANAGERS = ['owner', 'admin']; // komanda adından çağıra / qəbul edə bilənlər
const BUSY = ['active', 'settling']; // "döyüşdədir" vəziyyətləri
const { toDTO } = duelService;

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

// ---------- Çağırışlar ----------

async function challengeUser(me, targetId, durationMin) { // oyunçunu fərdi döyüşə çağır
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
    kind: 'user', status: 'pending', nameA: me.username, nameB: target.username, refA: me._id, refB: target._id,
    durationMin, createdBy: me._id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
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
    kind: 'clan', status: 'pending', nameA: clan.name, nameB: target.name, refA: clan._id, refB: target._id,
    durationMin, createdBy: me._id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
  });
  const dto = toDTO(duel);
  await notifyClanManagers(target._id, target.leader, 'battle:challenge', dto);
  socket.emitToClan(String(clan._id), 'clan:battle-challenge-sent', dto);
  return dto;
}

async function challengeTeam(me, fromGroupId, targetGroupId, durationMin) { // komandanı (qrupu) döyüşə çağır
  if (String(fromGroupId) === String(targetGroupId)) throw new ApiError(400, 'Komanda özünü çağıra bilməz');
  const mine = await managedGroup(me._id, fromGroupId);
  const target = await ChatGroup.findById(targetGroupId).select('name members memberCount').lean();
  if (!target) throw new ApiError(404, 'Komanda tapılmadı');
  if (mine.memberCount < MIN_TEAM_MEMBERS || target.memberCount < MIN_TEAM_MEMBERS) throw new ApiError(400, `Hər komandada ən az ${MIN_TEAM_MEMBERS} üzv olmalıdır`);
  if ((await Duel.countDocuments({ kind: 'team', status: 'pending', refA: mine._id, expiresAt: { $gt: new Date() } })) >= MAX_PENDING_OUT) {
    throw new ApiError(429, `Komandanın eyni anda ən çox ${MAX_PENDING_OUT} gözləyən çağırışı ola bilər`);
  }
  if (await Duel.exists({ kind: 'team', status: 'pending', expiresAt: { $gt: new Date() }, ...pairFilter(mine._id, target._id) })) {
    throw new ApiError(409, 'Bu komanda ilə artıq gözləyən çağırış var');
  }
  const duel = await Duel.create({
    kind: 'team', status: 'pending', nameA: mine.name, nameB: target.name, refA: mine._id, refB: target._id,
    durationMin, createdBy: me._id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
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
    return;
  }
  if (d.kind === 'team') { await managedGroup(me._id, d.refB); return; }
  const { clan, role } = await myClanWithRole(me);
  if (String(clan._id) !== String(d.refB) || !can(role, 'battle')) throw new ApiError(403, 'Bu çağırışa yalnız klanın lideri və ya köməkçisi cavab verə bilər');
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

async function accept(me, duelId) { // çağırışı qəbul et → döyüş başlayır
  const d = await loadPending(duelId);
  await assertResponder(me, d);
  if (d.kind === 'user') {
    const [a, b] = await Promise.all([User.exists({ _id: d.refA, isBanned: false }), blockService.isBlockedEither(d.refA, d.refB)]);
    if (!a) throw new ApiError(404, 'Çağıran oyunçu artıq mövcud deyil');
    if (b) throw new ApiError(403, 'Bu istifadəçi ilə əlaqə mümkün deyil');
  } else if (d.kind === 'clan' && !(await Clan.exists({ _id: d.refA }))) {
    throw new ApiError(404, 'Çağıran klan artıq mövcud deyil');
  } else if (d.kind === 'team') {
    const groups = await ChatGroup.find({ _id: { $in: [d.refA, d.refB] } }).select('memberCount').lean();
    if (groups.length !== 2) throw new ApiError(404, 'Komandalardan biri artıq mövcud deyil');
    if (groups.some((g) => g.memberCount < MIN_TEAM_MEMBERS)) throw new ApiError(400, `Hər komandada ən az ${MIN_TEAM_MEMBERS} üzv olmalıdır`);
  }
  if (await Duel.exists({ kind: d.kind, status: { $in: BUSY }, ...involves([d.refA, d.refB]) })) {
    throw new ApiError(409, 'İştirakçılardan biri artıq döyüşdədir, bitdikdən sonra qəbul edin');
  }
  const now = new Date();
  const started = await Duel.findOneAndUpdate(
    { _id: d._id, status: 'pending', expiresAt: { $gt: now } },
    { $set: { status: 'active', startedAt: now, endsAt: new Date(now.getTime() + d.durationMin * 60000) }, $unset: { expiresAt: 1 } },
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

// ---------- Siyahılar ----------

async function list({ kind, status = 'active', page = 1, limit = 20 }) { // açıq siyahı (aktiv / bitmiş)
  const filter = { status, ...(kind ? (kind === 'city' ? duelService.CITY : { kind }) : {}) };
  const sort = status === 'finished' ? { finishedAt: -1 } : { endsAt: 1, createdAt: -1 };
  const items = await Duel.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
  return items.map(toDTO);
}

async function mineFilter(user) { // istifadəçinin, klanının və komandalarının döyüşləri
  const or = [{ kind: 'user', ...involves([user._id]) }];
  if (user.clan) or.push({ kind: 'clan', ...involves([user.clan]) });
  const groups = await ChatGroup.find({ 'members.user': user._id }).select('_id').limit(200).lean();
  if (groups.length) or.push({ kind: 'team', ...involves(groups.map((g) => g._id)) });
  return { $or: or };
}

async function mine(user) {
  const base = await mineFilter(user);
  const [current, recent] = await Promise.all([
    Duel.find({ ...base, $and: [{ $or: [{ status: { $in: BUSY } }, { status: 'pending', expiresAt: { $gt: new Date() } }] }] }).sort({ createdAt: -1 }).limit(50),
    Duel.find({ ...base, status: 'finished' }).sort({ finishedAt: -1 }).limit(10),
  ]);
  return { current: current.map(toDTO), recent: recent.map(toDTO) };
}

async function incomingFilter(user) { // mənə (və ya idarə etdiyim klana) gələn çağırışlar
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

module.exports = { challengeUser, challengeClan, challengeTeam, accept, decline, cancel, list, mine, incoming, incomingCount, expirePending, mineFilter };
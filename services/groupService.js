const mongoose = require('mongoose'); // ID yoxlaması
const ChatGroup = require('../models/ChatGroup'); // qrup
const ChatRead = require('../models/ChatRead'); // oxuma qeydləri
const Message = require('../models/Message'); // mesaj
const User = require('../models/User'); // istifadəçi
const Friendship = require('../models/Friendship'); // dostluq
const blockService = require('./blockService'); // bloklama
const socket = require('./socket'); // canlı otaqlar
const ApiError = require('../utils/ApiError'); // xəta sinfi

const MAX_MEMBERS = 50; // qrupda maksimum üzv
const MAX_OWNED = 10; // bir nəfərin yarada biləcəyi qrup sayı
const RANK = { member: 0, admin: 1, owner: 2 }; // rol dərəcəsi

const roleIn = (group, userId) => { // istifadəçinin qrupdakı rolu
  const m = (group.members || []).find((x) => String(x.user) === String(userId));
  return m ? m.role : null;
};

const toDTO = (g, userId) => ({ // qısa format
  id: g._id, name: g.name, avatarUrl: g.avatarUrl || '', memberCount: g.memberCount, owner: g.owner, myRole: roleIn(g, userId), lastMessageAt: g.lastMessageAt,
});

async function loadForMember(groupId, userId) { // yalnız üzv olduğu qrupu qaytarır
  if (!mongoose.isValidObjectId(groupId)) throw new ApiError(400, 'Yanlış ID');
  const group = await ChatGroup.findOne({ _id: groupId, 'members.user': userId });
  if (!group) throw new ApiError(404, 'Qrup tapılmadı');
  return group;
}

async function filterAddable(me, ids) { // əlavə edilə bilənlər: dost, bloksuz, bloklanmamış
  const unique = [...new Set(ids.map(String))].filter((id) => id !== String(me));
  if (unique.length === 0) return [];
  const [friends, related, users] = await Promise.all([
    Friendship.find({ pairKey: { $in: unique.map((id) => Friendship.makeKey(me, id)) }, status: 'accepted' }).select('requester recipient').lean(),
    blockService.idsRelated(me),
    User.find({ _id: { $in: unique }, isBanned: false }).select('_id').lean(),
  ]);
  const friendSet = new Set(friends.map((f) => (String(f.requester) === String(me) ? String(f.recipient) : String(f.requester))));
  const relatedSet = new Set(related.map(String));
  const okSet = new Set(users.map((u) => String(u._id)));
  return unique.filter((id) => friendSet.has(id) && !relatedSet.has(id) && okSet.has(id));
}

async function create(user, name, memberIds = []) { // qrup yarat
  if ((await ChatGroup.countDocuments({ owner: user._id })) >= MAX_OWNED) throw new ApiError(400, `Ən çox ${MAX_OWNED} qrup yarada bilərsiniz`);
  const addable = (await filterAddable(user._id, memberIds)).slice(0, MAX_MEMBERS - 1);
  const now = new Date();
  const members = [{ user: user._id, role: 'owner', joinedAt: now }, ...addable.map((id) => ({ user: id, role: 'member', joinedAt: now }))];
  const group = await ChatGroup.create({ name, owner: user._id, members, memberCount: members.length });
  socket.joinGroupRoom(user._id, group._id);
  for (const id of addable) { // əlavə olunanlara bildiriş
    socket.joinGroupRoom(id, group._id);
    socket.emitToUser(id, 'group:added', toDTO(group, id));
  }
  return { group: toDTO(group, user._id), skipped: memberIds.length - addable.length };
}

async function listMine(userId) { // mənim qruplarım
  const groups = await ChatGroup.find({ 'members.user': userId }).sort({ lastMessageAt: -1 }).limit(100).lean();
  return groups.map((g) => toDTO(g, userId));
}

async function getOne(groupId, userId) { // qrup + üzvlər
  const group = await loadForMember(groupId, userId);
  const users = await User.find({ _id: { $in: group.members.map((m) => m.user) } }).select('username avatarUrl level').lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const members = group.members.filter((m) => byId.has(String(m.user))).map((m) => {
    const u = byId.get(String(m.user));
    return { id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, role: m.role, joinedAt: m.joinedAt };
  });
  return { ...toDTO(group, userId), members };
}

async function update(groupId, userId, patch) { // ad / şəkil dəyiş (owner, admin)
  const group = await loadForMember(groupId, userId);
  if (RANK[roleIn(group, userId)] < RANK.admin) throw new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur');
  const updated = await ChatGroup.findByIdAndUpdate(groupId, { $set: patch }, { new: true, runValidators: true });
  socket.emitToGroup(groupId, 'group:updated', { id: updated._id, name: updated.name, avatarUrl: updated.avatarUrl });
  return toDTO(updated, userId);
}

async function addMembers(groupId, userId, ids) { // üzv əlavə et (owner, admin)
  const group = await loadForMember(groupId, userId);
  if (RANK[roleIn(group, userId)] < RANK.admin) throw new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur');
  const existing = new Set(group.members.map((m) => String(m.user)));
  const addable = (await filterAddable(userId, ids)).filter((id) => !existing.has(id));
  if (addable.length === 0) return { added: 0, skipped: ids.length };
  if (group.memberCount + addable.length > MAX_MEMBERS) throw new ApiError(409, `Qrupda ən çox ${MAX_MEMBERS} üzv ola bilər`);
  const now = new Date();
  const updated = await ChatGroup.findOneAndUpdate( // atomik: yarış olarsa təkrar/aşma baş verməsin
    { _id: groupId, 'members.user': { $nin: addable }, memberCount: { $lte: MAX_MEMBERS - addable.length } },
    { $push: { members: { $each: addable.map((id) => ({ user: id, role: 'member', joinedAt: now })) } }, $inc: { memberCount: addable.length } },
    { new: true },
  );
  if (!updated) throw new ApiError(409, 'Üzvlər əlavə edilmədi, yenidən yoxlayın');
  for (const id of addable) {
    socket.joinGroupRoom(id, groupId);
    socket.emitToUser(id, 'group:added', toDTO(updated, id));
  }
  socket.emitToGroup(groupId, 'group:updated', { id: updated._id, memberCount: updated.memberCount });
  return { added: addable.length, skipped: ids.length - addable.length };
}

async function pullMember(groupId, userId) { // üzvü qrupdan silir (daxili)
  await ChatGroup.updateOne({ _id: groupId, 'members.user': userId }, { $pull: { members: { user: userId } }, $inc: { memberCount: -1 } });
  await ChatRead.deleteOne({ user: userId, key: `group:${groupId}` });
  socket.leaveGroupRoom(userId, groupId);
  socket.emitToUser(userId, 'group:removed', { id: String(groupId) });
  socket.emitToGroup(groupId, 'group:updated', { id: String(groupId), memberCountChanged: true });
}

async function removeMember(groupId, actorId, targetId) { // üzvü çıxar
  const group = await loadForMember(groupId, actorId);
  if (String(actorId) === String(targetId)) throw new ApiError(400, 'Qrupdan çıxmaq üçün "leave" istifadə edin');
  const actorRole = roleIn(group, actorId);
  const targetRole = roleIn(group, targetId);
  if (!targetRole) throw new ApiError(404, 'Üzv tapılmadı');
  if (RANK[actorRole] < RANK.admin || RANK[actorRole] <= RANK[targetRole]) throw new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur'); // yalnız özündən aşağı rütbəni
  await pullMember(groupId, targetId);
  return { removed: true };
}

async function destroy(groupId) { // qrupu və mesajlarını silir (daxili)
  await ChatGroup.deleteOne({ _id: groupId });
  await Message.deleteMany({ group: groupId });
  await ChatRead.deleteMany({ key: `group:${groupId}` });
  socket.emitToGroup(groupId, 'group:deleted', { id: String(groupId) });
  socket.closeGroupRoom(groupId);
}

async function leave(groupId, userId) { // qrupdan çıx
  const group = await loadForMember(groupId, userId);
  const others = group.members.filter((m) => String(m.user) !== String(userId));
  if (others.length === 0) { await destroy(groupId); return { left: true, deleted: true }; } // son üzv çıxdı
  if (roleIn(group, userId) === 'owner') { // sahib çıxırsa liderlik ötürülür
    const next = others.find((m) => m.role === 'admin') || [...others].sort((a, b) => new Date(a.joinedAt) - new Date(b.joinedAt))[0];
    await ChatGroup.updateOne({ _id: groupId, 'members.user': next.user }, { $set: { 'members.$.role': 'owner', owner: next.user } });
    socket.emitToUser(next.user, 'group:role', { id: String(groupId), role: 'owner' });
  }
  await pullMember(groupId, userId);
  return { left: true, deleted: false };
}

async function setRole(groupId, ownerId, targetId, role) { // admin təyin et / al (yalnız sahib)
  const group = await loadForMember(groupId, ownerId);
  if (roleIn(group, ownerId) !== 'owner') throw new ApiError(403, 'Yalnız qrup sahibi rol dəyişə bilər');
  const targetRole = roleIn(group, targetId);
  if (!targetRole) throw new ApiError(404, 'Üzv tapılmadı');
  if (targetRole === 'owner') throw new ApiError(400, 'Sahibin rolu dəyişdirilə bilməz');
  await ChatGroup.updateOne({ _id: groupId, 'members.user': targetId }, { $set: { 'members.$.role': role } });
  socket.emitToUser(targetId, 'group:role', { id: String(groupId), role });
  return { userId: targetId, role };
}

async function deleteGroup(groupId, userId) { // qrupu sil (yalnız sahib)
  const group = await loadForMember(groupId, userId);
  if (roleIn(group, userId) !== 'owner') throw new ApiError(403, 'Yalnız qrup sahibi qrupu silə bilər');
  await destroy(groupId);
  return { deleted: true };
}

async function history(groupId, userId, limit, before) { // qrup mesajları
  await loadForMember(groupId, userId);
  const muted = await blockService.idsBlockedBy(userId);
  const filter = { group: groupId, sender: { $nin: muted }, ...(before ? { createdAt: { $lt: new Date(before) } } : {}) };
  const items = await Message.find(filter).sort({ createdAt: -1 }).limit(limit);
  return items.reverse().map(Message.toDTO);
}

module.exports = { MAX_MEMBERS, create, listMine, getOne, update, addMembers, removeMember, leave, setRole, deleteGroup, history };
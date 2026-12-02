const { Server } = require('socket.io'); // real vaxt rabitə kitabxanası
const env = require('../config/env'); // CORS siyahısı
const { authenticateToken } = require('../middleware/auth'); // token yoxlaması
const User = require('../models/User'); // istifadəçi modeli
const UserBlock = require('../models/UserBlock'); // blok qeydləri
const ChatGroup = require('../models/ChatGroup'); // qruplar

let io = null; // socket serveri
const ID_RE = /^[a-f\d]{24}$/i; // ObjectId formatı

const makeLimiter = (max, windowMs) => { // sadə sürət limiti (hər socket üçün ayrıca)
  let bucket = { count: 0, resetAt: Date.now() + windowMs };
  return () => {
    if (Date.now() > bucket.resetAt) bucket = { count: 0, resetAt: Date.now() + windowMs };
    bucket.count += 1;
    return bucket.count <= max;
  };
};

function init(httpServer) { // socket serverini işə salır
  const chatService = require('./chatService'); // dairəvi asılılığın qarşısı üçün burada yüklənir
  const unreadService = require('./unreadService');

  io = new Server(httpServer, {
    cors: { origin: env.CORS_ORIGINS, methods: ['GET', 'POST'] },
    maxHttpBufferSize: 1e4,
    pingTimeout: 20000,
  });

  io.use(async (socket, next) => { // hər qoşulmada token yoxlayır
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      const user = await authenticateToken(token);
      const [blocked, groups] = await Promise.all([
        UserBlock.find({ blocker: user._id }).select('blocked').limit(500).lean(), // blokladıqlarım
        ChatGroup.find({ 'members.user': user._id }).select('_id').limit(200).lean(), // qruplarım
      ]);
      socket.data.user = user;
      socket.data.muteIds = blocked.map((b) => String(b.blocked));
      socket.data.groupIds = groups.map((g) => String(g._id));
      next();
    } catch (e) {
      next(new Error('Giriş tələb olunur'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join('global');
    socket.join(`user:${user._id}`);
    if (user.clan) socket.join(`clan:${user.clan}`); // klan otağı
    for (const id of socket.data.muteIds) socket.join(`mute:${id}`); // "mute:X" otağı = mən X-i bloklamışam (X-in mesajları mənə çatdırılmır)
    for (const id of socket.data.groupIds) socket.join(`group:${id}`); // qrup otaqları

    const allowed = makeLimiter(6, 10000); // 10 saniyədə maksimum 6 mesaj
    const typingAllowed = makeLimiter(20, 5000); // 5 saniyədə maksimum 20 "yazır" siqnalı
    const readAllowed = makeLimiter(30, 10000); // 10 saniyədə maksimum 30 oxundu siqnalı
    const reply = (ack, data) => { if (typeof ack === 'function') ack(data); };
    const fail = (ack, e) => reply(ack, { ok: false, message: e && e.isOperational ? e.message : 'Xəta baş verdi' });

    socket.on('duel:join', (duelId) => {
      if (typeof duelId === 'string' && ID_RE.test(duelId)) socket.join(`duel:${duelId}`);
    });

    socket.on('clan:join', async (ack) => { // klana girəndən/çıxandan sonra klient bunu çağırır, otaq yenilənir
      try {
        const fresh = await User.findById(user._id).select('clan isBanned');
        for (const room of [...socket.rooms]) if (room.startsWith('clan:')) socket.leave(room);
        if (fresh && !fresh.isBanned && fresh.clan) socket.join(`clan:${fresh.clan}`);
        reply(ack, { ok: true });
      } catch (e) {
        fail(ack, e);
      }
    });

    socket.on('group:sync', async (ack) => { // YENİ: qrup otaqlarını bazaya uyğunlaşdırır
      try {
        const groups = await ChatGroup.find({ 'members.user': user._id }).select('_id').limit(200).lean();
        const wanted = new Set(groups.map((g) => `group:${g._id}`));
        for (const room of [...socket.rooms]) if (room.startsWith('group:') && !wanted.has(room)) socket.leave(room);
        for (const room of wanted) socket.join(room);
        reply(ack, { ok: true });
      } catch (e) {
        fail(ack, e);
      }
    });

    socket.on('chat:global', async (payload, ack) => {
      try {
        if (!allowed()) return reply(ack, { ok: false, message: 'Çox sürətlisiniz, bir az gözləyin' });
        await chatService.sendGlobal(user, payload && payload.text);
        reply(ack, { ok: true });
      } catch (e) { fail(ack, e); }
    });

    socket.on('chat:private', async (payload, ack) => {
      try {
        if (!allowed()) return reply(ack, { ok: false, message: 'Çox sürətlisiniz, bir az gözləyin' });
        await chatService.sendPrivate(user, payload && payload.to, payload && payload.text);
        reply(ack, { ok: true });
      } catch (e) { fail(ack, e); }
    });

    socket.on('chat:clan', async (payload, ack) => { // klan daxili çat
      try {
        if (!allowed()) return reply(ack, { ok: false, message: 'Çox sürətlisiniz, bir az gözləyin' });
        await chatService.sendClan(user, payload && payload.text);
        reply(ack, { ok: true });
      } catch (e) { fail(ack, e); }
    });

    socket.on('chat:group', async (payload, ack) => { // YENİ: qrup çatı
      try {
        if (!allowed()) return reply(ack, { ok: false, message: 'Çox sürətlisiniz, bir az gözləyin' });
        await chatService.sendGroup(user, payload && payload.groupId, payload && payload.text);
        reply(ack, { ok: true });
      } catch (e) { fail(ack, e); }
    });

    socket.on('chat:read', async (payload, ack) => { // YENİ: çatı oxunmuş say. payload: { scope: 'private'|'group'|'clan', id }
      try {
        if (!readAllowed()) return reply(ack, { ok: false, message: 'Çox sürətlisiniz' });
        const r = await unreadService.markRead(user._id, payload && payload.scope, payload && payload.id);
        reply(ack, { ok: true, ...r });
      } catch (e) { fail(ack, e); }
    });

    socket.on('chat:typing', (payload) => { // YENİ: "yazır..." siqnalı. payload: { scope, to | groupId, typing }
      if (!typingAllowed() || !payload || typeof payload !== 'object') return;
      const base = { userId: String(user._id), username: user.username, typing: payload.typing !== false };
      if (payload.scope === 'private') {
        const to = String(payload.to || '');
        if (!ID_RE.test(to) || to === String(user._id) || socket.rooms.has(`mute:${to}`)) return; // özünə / blokladığıma yox
        io.to(`user:${to}`).except(`mute:${user._id}`).emit('chat:typing', { ...base, scope: 'private' }); // məni bloklayana getmir
      } else if (payload.scope === 'group') {
        const gid = String(payload.groupId || '');
        if (!ID_RE.test(gid) || !socket.rooms.has(`group:${gid}`)) return; // yalnız üzvlər
        socket.to(`group:${gid}`).except(`mute:${user._id}`).emit('chat:typing', { ...base, scope: 'group', groupId: gid });
      } else if (payload.scope === 'clan') {
        const room = [...socket.rooms].find((r) => r.startsWith('clan:'));
        if (!room) return;
        socket.to(room).except(`mute:${user._id}`).emit('chat:typing', { ...base, scope: 'clan' });
      }
    });
  });

  return io;
}

const emitToDuel = (duelId, event, data) => { if (io) io.to(`duel:${duelId}`).emit(event, data); };
const emitGlobal = (event, data) => { if (io) io.to('global').emit(event, data); };
const emitToUser = (userId, event, data) => { if (io) io.to(`user:${userId}`).emit(event, data); };
const emitToClan = (clanId, event, data) => { if (io) io.to(`clan:${clanId}`).emit(event, data); };
const emitToGroup = (groupId, event, data) => { if (io) io.to(`group:${groupId}`).emit(event, data); }; // YENİ
const emitChat = (room, senderId, dto) => { if (io) io.to(room).except(`mute:${senderId}`).emit('chat:message', dto); }; // YENİ: göndərəni bloklayanlara çatdırmır
const joinClanRoom = (userId, clanId) => { if (io) io.in(`user:${userId}`).socketsJoin(`clan:${clanId}`); };
const leaveClanRoom = (userId, clanId) => { if (io) io.in(`user:${userId}`).socketsLeave(`clan:${clanId}`); };
const joinGroupRoom = (userId, groupId) => { if (io) io.in(`user:${userId}`).socketsJoin(`group:${groupId}`); }; // YENİ
const leaveGroupRoom = (userId, groupId) => { if (io) io.in(`user:${userId}`).socketsLeave(`group:${groupId}`); }; // YENİ
const closeGroupRoom = (groupId) => { if (io) io.in(`group:${groupId}`).socketsLeave(`group:${groupId}`); }; // YENİ: qrup silinəndə hamını çıxarır
const muteUser = (blockerId, blockedId) => { if (io) io.in(`user:${blockerId}`).socketsJoin(`mute:${blockedId}`); }; // YENİ
const unmuteUser = (blockerId, blockedId) => { if (io) io.in(`user:${blockerId}`).socketsLeave(`mute:${blockedId}`); }; // YENİ
const disconnectUser = (userId) => { if (io) io.in(`user:${userId}`).disconnectSockets(true); };
const close = () => new Promise((resolve) => { if (io) io.close(() => resolve()); else resolve(); });

module.exports = {
  init, emitToDuel, emitGlobal, emitToUser, emitToClan, emitToGroup, emitChat,
  joinClanRoom, leaveClanRoom, joinGroupRoom, leaveGroupRoom, closeGroupRoom, muteUser, unmuteUser, disconnectUser, close,
};
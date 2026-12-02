const express = require('express'); // express
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const { requireStaff, requirePerm } = require('../middleware/admin'); // YENİ: rol əsaslı icazələr (moderator / admin)
const c = require('../controllers/adminController'); // controller
const { SCHEMA } = require('../services/configService'); // YENİ: xal qaydalarının açarları

const CONFIG_KEYS = Object.keys(SCHEMA);

const router = express.Router();
router.use(protect, requireStaff); // YENİ: moderator və admin daxil olur; hər marşrut öz icazəsini yoxlayır (utils/permissions.js)

const P = requirePerm;
const idParams = z.object({ id: objectId });
const paging = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const urlOrEmpty = z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Yalnız https:// ünvanı olmalıdır');
const reasonBody = z.object({ reason: z.string().trim().max(300).optional() }).strict().default({});

router.get('/me', c.me); // YENİ: mənim səlahiyyətlərim (panel menyusu üçün)
router.get('/stats', P('finance'), c.stats);

// ---------- İstifadəçilər ----------
router.get('/users', P('users.view'), validate({ query: z.object({
  ...paging, q: z.string().trim().max(30).optional(),
  role: z.enum(['user', 'moderator', 'admin']).optional(), status: z.enum(['banned', 'muted', 'suspended']).optional(),
}) }), c.listUsers);
router.get('/users/:id', P('users.view'), validate({ params: idParams }), c.userDetail); // YENİ
router.post('/users/:id/ban', P('users.ban'), validate({ params: idParams, body: reasonBody }), c.ban);
router.post('/users/:id/unban', P('users.ban'), validate({ params: idParams, body: reasonBody }), c.unban);
router.post('/users/:id/sanction', P('users.sanction'), validate({ params: idParams, body: z.object({ // YENİ: xəbərdarlıq / susdurma / dayandırma
  type: z.enum(['warn', 'mute', 'unmute', 'suspend', 'unsuspend']),
  durationHours: z.number().int().min(1).max(8760).optional(), // mute / suspend üçün (standart 24)
  reason: z.string().trim().max(300).optional(),
}).strict() }), c.sanctionUser);
router.get('/users/:id/sanctions', P('users.view'), validate({ params: idParams, query: z.object(paging) }), c.userSanctions); // YENİ
router.get('/users/:id/points', P('users.view'), validate({ params: idParams, query: z.object({ ...paging, kind: z.enum(['xp', 'season', 'rating', 'clanPoints']).optional() }) }), c.userPoints); // YENİ: xal tarixçəsi
router.post('/users/:id/role', P('users.role'), validate({ params: idParams, body: z.object({ role: z.enum(['user', 'moderator', 'admin']) }).strict() }), c.setRole); // YENİ
router.post('/users/:id/sessions/revoke', P('users.sanction'), validate({ params: idParams }), c.revokeUserSessions); // YENİ: bütün cihazlardan çıxar

// ---------- Döyüşlər ----------
router.post('/duels', P('content'), validate({ body: z.object({ // şəhər dueli (adlar GET /api/users/cities siyahısından)
  nameA: z.string().trim().min(2).max(30), nameB: z.string().trim().min(2).max(30),
  durationMin: z.number().int().min(5).max(10080).optional(),
}).strict() }), c.createDuel);
router.post('/duels/:id/finish', P('content'), validate({ params: idParams, body: z.object({ immediate: z.boolean().optional(), void: z.boolean().optional(), reason: z.string().trim().max(300).optional() }).strict().default({}) }), c.finishDuel); // void=true: dayandır (hədiyyələr qaytarılır)

router.get('/disputes', P('disputes'), validate({ query: z.object({ ...paging, status: z.enum(['open', 'resolved']).default('open') }) }), c.listDisputes);
router.post('/battles/:id/resolve', P('disputes'), validate({ params: idParams, body: z.object({
  action: z.enum(['uphold', 'override', 'void']),
  winner: z.enum(['A', 'B', 'draw']).optional(),
  note: z.string().trim().max(300).optional(),
}).strict().refine((b) => b.action !== 'override' || !!b.winner, { message: 'Yeni qalib göstərilməlidir', path: ['winner'] }) }), c.resolveDispute);

// ---------- Maliyyə ----------
router.get('/payouts', P('finance'), validate({ query: z.object({ ...paging, status: z.enum(['pending', 'paid', 'rejected']).optional() }) }), c.listPayouts);
router.get('/payouts/:id/card', P('finance'), validate({ params: idParams }), c.revealPayoutCard);
router.post('/payouts/:id/approve', P('finance'), validate({ params: idParams, body: z.object({ providerRef: z.string().max(100).optional() }).strict() }), c.approvePayout);
router.post('/payouts/:id/reject', P('finance'), validate({ params: idParams, body: z.object({ note: z.string().max(200).optional() }).strict() }), c.rejectPayout);
router.post('/platform/withdraw', P('finance'), validate({ body: z.object({ amount: z.number().int().positive(), note: z.string().max(200).optional() }).strict() }), c.platformWithdraw);
router.get('/platform/withdrawals', P('finance'), validate({ query: z.object(paging) }), c.platformWithdrawals);
router.get('/transactions', P('finance'), validate({ query: z.object({ // YENİ: əməliyyatlar (status ilə)
  ...paging, user: objectId.optional(),
  type: z.enum(['topup', 'gift', 'user_gift', 'clan_gift', 'refund', 'duel_win', 'payout', 'payout_refund', 'shop', 'prize']).optional(),
  status: z.enum(['pending', 'completed', 'failed', 'rejected', 'refunded']).optional(),
}) }), c.transactions);

// ---------- Şikayətlər ----------
router.get('/reports', P('reports'), validate({ query: z.object({ ...paging, status: z.enum(['open', 'resolved', 'dismissed']).optional() }) }), c.listReports); // mesaj şikayətləri
router.post('/reports/:id/resolve', P('reports'), validate({ params: idParams, body: z.object({
  action: z.enum(['resolved', 'dismissed']), note: z.string().max(200).optional(), deleteMessage: z.boolean().optional(),
  sanction: z.enum(['warn', 'mute', 'suspend']).optional(), durationHours: z.number().int().min(1).max(8760).optional(), // YENİ: mesaj sahibinə tədbir
}).strict() }), c.resolveReport);
router.get('/content-reports', P('reports'), validate({ query: z.object({ // YENİ: istifadəçi / klan / paylaşım / şərh şikayətləri
  ...paging, status: z.enum(['open', 'resolved', 'dismissed', 'all']).default('open'),
  targetType: z.enum(['user', 'clan', 'post', 'comment']).optional(), targetUser: objectId.optional(),
}) }), c.listContentReports);
router.post('/content-reports/:id/resolve', P('reports'), validate({ params: idParams, body: z.object({
  action: z.enum(['none', 'warn', 'mute', 'suspend', 'ban', 'delete']).default('none'),
  dismiss: z.boolean().optional(), durationHours: z.number().int().min(1).max(8760).optional(), note: z.string().trim().max(300).optional(),
}).strict() }), c.resolveContentReport);

// ---------- YENİ: klanlar ----------
router.get('/clans', P('clans.view'), validate({ query: z.object({ ...paging, q: z.string().trim().max(30).optional() }) }), c.listClans);
router.get('/clans/:id/members', P('clans.view'), validate({ params: idParams }), c.clanMembers);
router.get('/clans/:id/requests', P('clans.view'), validate({ params: idParams, query: z.object({ status: z.enum(['pending', 'accepted', 'rejected']).optional() }) }), c.clanRequests); // YENİ
router.post('/clan-requests/:id/reject', P('clans.manage'), validate({ params: idParams, body: reasonBody }), c.rejectClanRequest); // YENİ
router.post('/clans/:id/transfer', P('clans.manage'), validate({ params: idParams, body: z.object({ userId: objectId }).strict() }), c.transferClanLeader);
router.post('/clans/:id/members/:userId/kick', P('clans.manage'), validate({ params: z.object({ id: objectId, userId: objectId }) }), c.kickClanMember);
router.post('/clans/:id/disband', P('clans.manage'), validate({ params: idParams, body: reasonBody }), c.disbandClan);

// ---------- Virtual mağaza ----------
const SHOP_TYPES = ['avatar', 'frame', 'badge', 'nameColor', 'title', 'bubble', 'clanFrame', 'clanBanner', 'clanBadge', 'clanColor'];
const shopFields = {
  name: z.string().trim().min(2).max(40),
  description: z.string().trim().max(200),
  value: z.string().trim().min(1).max(300), // növə görə yoxlama serverdə (shopService.validateValue)
  price: z.number().int().min(0).max(10000000), // qəpik
  rarity: z.enum(['common', 'rare', 'epic', 'legendary']),
  minLevel: z.number().int().min(1).max(100),
  stock: z.number().int().min(1).max(1000000).nullable(), // null = limitsiz
  active: z.boolean(),
  sort: z.number().int().min(-1000).max(1000),
  collection: z.string().trim().max(40), // YENİ: kolleksiya adı ('' = yoxdur)
  season: z.number().int().min(1).max(100000).nullable(), // YENİ: mövsümi kolleksiya
  availableFrom: z.string().datetime().nullable(), // YENİ: satış başlanğıcı
  availableUntil: z.string().datetime().nullable(), // YENİ: satış sonu
  durationDays: z.number().int().min(1).max(3650).nullable(), // YENİ: null = daimi
};
const shopCreate = z.object({
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,40}$/, 'Kod: 3-40 kiçik hərf, rəqəm, _'),
  type: z.enum(SHOP_TYPES),
  name: shopFields.name, value: shopFields.value, price: shopFields.price,
  ...Object.fromEntries(['description', 'rarity', 'minLevel', 'stock', 'active', 'sort', 'collection', 'season', 'availableFrom', 'availableUntil', 'durationDays'].map((k) => [k, shopFields[k].optional()])),
}).strict();
const shopPatch = z.object(Object.fromEntries(Object.entries(shopFields).map(([k, v]) => [k, v.optional()]))).strict()
  .refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');

router.get('/shop', P('content'), c.listShopItems);
router.post('/shop', P('content'), validate({ body: shopCreate }), c.createShopItem);
router.patch('/shop/:id', P('content'), validate({ params: idParams, body: shopPatch }), c.updateShopItem);

// ---------- YENİ: hədiyyə kataloqu ----------
const giftParams = z.object({ category: z.coerce.number().int().min(0).max(9), sub: z.coerce.number().int().min(0).max(9) });
router.get('/gifts', P('content'), c.listGiftCatalog);
router.patch('/gifts/:category/:sub', P('content'), validate({ params: giftParams, body: z.object({
  name: z.string().trim().max(60).optional(), description: z.string().trim().max(200).optional(),
  price: z.number().int().min(1).max(10000000).nullable().optional(), active: z.boolean().optional(),
}).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib') }), c.updateGift);
router.delete('/gifts/:category/:sub', P('content'), validate({ params: giftParams }), c.resetGift); // standarta qaytar

// ---------- YENİ: xal və reytinq qaydaları ----------
router.get('/config', P('config'), c.getConfig);
router.patch('/config', P('config'), validate({ body: z.object({
  values: z.record(z.enum(CONFIG_KEYS), z.number()).refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib'),
}).strict() }), c.updateConfig);
router.delete('/config/:key', P('config'), validate({ params: z.object({ key: z.enum(CONFIG_KEYS) }) }), c.resetConfig);

// ---------- Turnirlər ----------
const tournamentBody = z.object({
  name: z.string().trim().min(3).max(40).regex(/^[\p{L}0-9_ .\-#]+$/u, 'Ad yalnız hərf, rəqəm və sadə işarələrdən ibarət olmalıdır'),
  kind: z.enum(['user', 'clan']),
  size: z.union([z.literal(4), z.literal(8), z.literal(16), z.literal(32)]),
  matchMinutes: z.number().int().min(5).max(1440).default(30),
  prizeXp: z.number().int().min(0).max(10000).default(300),
  minLevel: z.number().int().min(1).max(100).default(1),
  startsAt: z.string().datetime().nullable().optional(),
  prizePool: z.number().int().min(0).max(100000000).default(0),
  prizeSplit: z.array(z.number().int().min(0).max(100)).length(3).optional(),
}).strict();
router.post('/tournaments', P('content'), validate({ body: tournamentBody }), c.createTournament);
router.post('/tournaments/:id/start', P('content'), validate({ params: idParams }), c.startTournament);
router.post('/tournaments/:id/cancel', P('content'), validate({ params: idParams }), c.cancelTournament);

const scheduleFields = {
  name: z.string().trim().min(3).max(24).regex(/^[\p{L}0-9_ .\-#]+$/u, 'Ad yalnız hərf, rəqəm və sadə işarələrdən ibarət olmalıdır'),
  kind: z.enum(['user', 'clan']),
  size: z.union([z.literal(4), z.literal(8), z.literal(16), z.literal(32)]),
  period: z.enum(['daily', 'weekly', 'monthly', 'season']),
  matchMinutes: z.number().int().min(5).max(1440),
  registrationMinutes: z.number().int().min(5).max(10080),
  prizeXp: z.number().int().min(0).max(10000),
  minLevel: z.number().int().min(1).max(100),
  firstRunAt: z.string().datetime(),
  active: z.boolean(),
};
const scheduleCreate = z.object({
  name: scheduleFields.name, kind: scheduleFields.kind, size: scheduleFields.size, period: scheduleFields.period,
  matchMinutes: scheduleFields.matchMinutes.default(30), registrationMinutes: scheduleFields.registrationMinutes.default(60),
  prizeXp: scheduleFields.prizeXp.default(300), minLevel: scheduleFields.minLevel.default(1),
  firstRunAt: scheduleFields.firstRunAt.optional(), active: scheduleFields.active.default(true),
}).strict();
const schedulePatch = z.object(Object.fromEntries(Object.entries(scheduleFields).map(([k, v]) => [k, v.optional()]))).strict()
  .refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');
router.get('/tournament-schedules', P('content'), c.listSchedules);
router.post('/tournament-schedules', P('content'), validate({ body: scheduleCreate }), c.createSchedule);
router.patch('/tournament-schedules/:id', P('content'), validate({ params: idParams, body: schedulePatch }), c.updateSchedule);
router.delete('/tournament-schedules/:id', P('content'), validate({ params: idParams }), c.deleteSchedule);

// ---------- Yeniliklər ----------
const newsFields = {
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(1).max(5000),
  imageUrl: urlOrEmpty,
  category: z.enum(['update', 'event', 'tournament', 'maintenance', 'other']),
  pinned: z.boolean(),
  published: z.boolean(),
  publishedAt: z.string().datetime(),
};
const newsCreate = z.object({
  title: newsFields.title, body: newsFields.body, imageUrl: newsFields.imageUrl.optional(), category: newsFields.category.optional(),
  pinned: newsFields.pinned.optional(), published: newsFields.published.optional(), publishedAt: newsFields.publishedAt.optional(),
}).strict();
const newsPatch = z.object(Object.fromEntries(Object.entries(newsFields).map(([k, v]) => [k, v.optional()]))).strict()
  .refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');
router.get('/news', P('content'), validate({ query: z.object(paging) }), c.listNews);
router.post('/news', P('content'), validate({ body: newsCreate }), c.createNews);
router.patch('/news/:id', P('content'), validate({ params: idParams, body: newsPatch }), c.updateNews);
router.delete('/news/:id', P('content'), validate({ params: idParams }), c.deleteNews);

// ---------- İcma moderasiyası ----------
router.delete('/community/posts/:id', P('community'), validate({ params: idParams, body: reasonBody }), c.deletePost);
router.delete('/community/comments/:id', P('community'), validate({ params: idParams, body: reasonBody }), c.deleteComment);

// ---------- YENİ: audit jurnalı ----------
router.get('/audit', P('audit'), validate({ query: z.object({
  ...paging, action: z.string().trim().max(60).optional(), actor: objectId.optional(),
  targetType: z.string().trim().max(30).optional(), targetId: z.string().trim().max(64).optional(),
  from: z.string().datetime().optional(), to: z.string().datetime().optional(),
}) }), c.listAudit);

// ---------- YENİ: dəstək ----------
router.get('/support', P('support'), validate({ query: z.object({
  ...paging, status: z.enum(['open', 'answered', 'resolved', 'closed', 'all']).optional(),
  category: z.enum(['transaction', 'payment', 'payout', 'account', 'battle', 'report', 'other']).optional(),
}) }), c.listSupport);
router.get('/support/:id', P('support'), validate({ params: idParams }), c.getSupport);
router.post('/support/:id/reply', P('support'), validate({ params: idParams, body: z.object({
  text: z.string().trim().max(2000).optional(), status: z.enum(['answered', 'resolved', 'closed']).optional(),
}).strict().refine((b) => !!b.text || !!b.status, 'Mesaj və ya status lazımdır') }), c.replySupport);

// ---------- YENİ: saxta hesab / bot / xal manipulyasiyası ----------
router.get('/abuse', P('abuse'), validate({ query: z.object({
  ...paging, status: z.enum(['open', 'resolved', 'dismissed', 'all']).default('open'),
  type: z.enum(['multi_account', 'collusion', 'gift_velocity', 'report_volume', 'other']).optional(),
}) }), c.listAbuse);
router.post('/abuse/:id/resolve', P('abuse'), validate({ params: idParams, body: z.object({ status: z.enum(['resolved', 'dismissed']), note: z.string().trim().max(300).optional() }).strict() }), c.resolveAbuse);

// ---------- YENİ: analitika və sistem ----------
router.get('/analytics', P('analytics'), c.analyticsOverview); // DAU, MAU, retention, aktiv klanlar, döyüş iştirakı, şikayət həlli, ödəniş uğuru
router.get('/analytics/daily', P('analytics'), validate({ query: z.object({ days: z.coerce.number().int().min(1).max(180).default(30) }) }), c.analyticsDaily);
router.get('/system/health', P('system'), c.health); // server, baza, gecikmə
router.get('/system/errors', P('system'), validate({ query: z.object(paging) }), c.errors); // 5xx xətaları

module.exports = router;
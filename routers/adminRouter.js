const express = require('express'); // express
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const requireAdmin = require('../middleware/admin'); // admin
const c = require('../controllers/adminController'); // controller

const router = express.Router();
router.use(protect, requireAdmin); // yalnız admin

const idParams = z.object({ id: objectId });
const paging = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };

router.get('/stats', c.stats);
router.get('/users', validate({ query: z.object({ ...paging, q: z.string().trim().max(30).optional() }) }), c.listUsers);
router.post('/users/:id/ban', validate({ params: idParams }), c.ban);
router.post('/users/:id/unban', validate({ params: idParams }), c.unban);

router.post('/duels', validate({ body: z.object({ nameA: z.string().trim().min(2).max(30), nameB: z.string().trim().min(2).max(30) }).strict() }), c.createDuel); // şəhər dueli
router.post('/duels/:id/finish', validate({ params: idParams }), c.finishDuel); // istənilən döyüşü bitir

router.get('/payouts', validate({ query: z.object({ ...paging, status: z.enum(['pending', 'paid', 'rejected']).optional() }) }), c.listPayouts);
router.get('/payouts/:id/card', validate({ params: idParams }), c.revealPayoutCard);
router.post('/payouts/:id/approve', validate({ params: idParams, body: z.object({ providerRef: z.string().max(100).optional() }).strict() }), c.approvePayout);
router.post('/payouts/:id/reject', validate({ params: idParams, body: z.object({ note: z.string().max(200).optional() }).strict() }), c.rejectPayout);

router.post('/platform/withdraw', validate({ body: z.object({ amount: z.number().int().positive(), note: z.string().max(200).optional() }).strict() }), c.platformWithdraw);
router.get('/platform/withdrawals', validate({ query: z.object(paging) }), c.platformWithdrawals);

router.get('/reports', validate({ query: z.object({ ...paging, status: z.enum(['open', 'resolved', 'dismissed']).optional() }) }), c.listReports);
router.post('/reports/:id/resolve', validate({ params: idParams, body: z.object({ action: z.enum(['resolved', 'dismissed']), note: z.string().max(200).optional(), deleteMessage: z.boolean().optional() }).strict() }), c.resolveReport);

// ---------- YENİ: virtual mağaza ----------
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
};
const shopCreate = z.object({
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,40}$/, 'Kod: 3-40 kiçik hərf, rəqəm, _'),
  type: z.enum(['frame', 'badge', 'nameColor', 'title', 'bubble']),
  name: shopFields.name, value: shopFields.value, price: shopFields.price,
  description: shopFields.description.optional(), rarity: shopFields.rarity.optional(), minLevel: shopFields.minLevel.optional(),
  stock: shopFields.stock.optional(), active: shopFields.active.optional(), sort: shopFields.sort.optional(),
}).strict();
const shopPatch = z.object(Object.fromEntries(Object.entries(shopFields).map(([k, v]) => [k, v.optional()]))).strict()
  .refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');

router.get('/shop', c.listShopItems);
router.post('/shop', validate({ body: shopCreate }), c.createShopItem);
router.patch('/shop/:id', validate({ params: idParams, body: shopPatch }), c.updateShopItem);

// ---------- YENİ: turnirlər ----------
const tournamentBody = z.object({
  name: z.string().trim().min(3).max(40).regex(/^[\p{L}0-9_ .\-#]+$/u, 'Ad yalnız hərf, rəqəm və sadə işarələrdən ibarət olmalıdır'),
  kind: z.enum(['user', 'clan']),
  size: z.union([z.literal(4), z.literal(8), z.literal(16), z.literal(32)]),
  matchMinutes: z.number().int().min(5).max(1440).default(30),
  prizeXp: z.number().int().min(0).max(10000).default(300),
  minLevel: z.number().int().min(1).max(100).default(1),
  startsAt: z.string().datetime().nullable().optional(), // ISO; null/yoxdursa admin əl ilə başladır
}).strict();

router.post('/tournaments', validate({ body: tournamentBody }), c.createTournament);
router.post('/tournaments/:id/start', validate({ params: idParams }), c.startTournament);
router.post('/tournaments/:id/cancel', validate({ params: idParams }), c.cancelTournament);

module.exports = router;
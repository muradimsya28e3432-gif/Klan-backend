const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/shopController'); // controller

const router = express.Router();
router.use(protect);

const buyLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });
const TYPE = z.enum(['avatar', 'frame', 'badge', 'nameColor', 'title', 'bubble']);
const CLAN_TYPE = z.enum(['clanFrame', 'clanBanner', 'clanBadge', 'clanColor']); // YENİ

router.get('/', validate({ query: z.object({ type: TYPE.optional(), collection: z.string().trim().max(40).optional() }) }), c.catalog); // vitrin
router.get('/collections', c.collections); // YENİ: kolleksiyalar
router.get('/inventory', c.inventory); // aldıqlarım
router.post('/items/:id/buy', buyLimiter, validate({ params: z.object({ id: objectId }) }), c.buy); // al / müddətli əşyanı uzat
router.post('/equip', validate({ body: z.object({ type: TYPE, itemId: objectId.nullable() }).strict() }), c.equip); // geyindir (null = çıxar)

// ---------- YENİ: klan kosmetikası (alış və dəyişmə: lider / köməkçi) ----------
router.get('/clan', validate({ query: z.object({ type: CLAN_TYPE.optional() }) }), c.clanCatalog);
router.get('/clan/inventory', c.myClanInventory);
router.get('/clan/:clanId/inventory', validate({ params: z.object({ clanId: objectId }) }), c.clanInventory);
router.post('/clan/items/:id/buy', buyLimiter, validate({ params: z.object({ id: objectId }) }), c.buyForClan);
router.post('/clan/equip', validate({ body: z.object({ type: CLAN_TYPE, itemId: objectId.nullable() }).strict() }), c.equipClan);

module.exports = router;
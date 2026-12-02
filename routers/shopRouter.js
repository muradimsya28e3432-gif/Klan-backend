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

router.get('/', validate({ query: z.object({ type: TYPE.optional() }) }), c.catalog); // vitrin
router.get('/inventory', c.inventory); // aldıqlarım
router.post('/items/:id/buy', buyLimiter, validate({ params: z.object({ id: objectId }) }), c.buy); // al
router.post('/equip', validate({ body: z.object({ type: TYPE, itemId: objectId.nullable() }).strict() }), c.equip); // geyindir (null = çıxar)

module.exports = router;
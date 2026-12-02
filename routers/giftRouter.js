const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/giftController'); // controller

const router = express.Router();
router.use(protect);

const sendLimiter = rateLimit({ windowMs: 10 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });
const paging = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) };

// Döyüşə hədiyyə: POST /api/duels/:id/gift (köhnə). Bu router istifadəçiyə birbaşa hədiyyə və kolleksiya üçündür.
router.get('/catalog', c.catalog); // hədiyyə kataloqu
router.get('/stats', c.stats); // göndərdiyim / aldığım say və dəyər
router.get('/collection', c.myCollection); // mənim kolleksiyam
router.get('/received', validate({ query: z.object(paging) }), c.received); // aldıqlarım
router.get('/sent', validate({ query: z.object({ ...paging, type: z.enum(['all', 'duel', 'user']).default('all') }) }), c.sent); // göndərmə tarixçəsi
router.get('/users/:userId/collection', validate({ params: z.object({ userId: objectId }) }), c.userCollection); // başqasının kolleksiyası
router.post('/users/:userId', sendLimiter, validate({ // istifadəçiyə hədiyyə göndər
  params: z.object({ userId: objectId }),
  body: z.object({ category: z.number().int().min(0).max(9), sub: z.number().int().min(0).max(9), message: z.string().max(140).optional() }).strict(),
}), c.send);

module.exports = router;
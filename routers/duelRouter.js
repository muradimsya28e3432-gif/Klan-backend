const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const { current, getOne, history, gifts, gift } = require('../controllers/duelController');

const router = express.Router();
router.use(protect);

const giftLimiter = rateLimit({ windowMs: 10 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });

router.get('/current', current); // aktiv şəhər dueli
router.get('/gifts', gifts); // hədiyyə kataloqu
router.get('/history', validate({ query: z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  kind: z.enum(['city', 'user', 'clan', 'team']).optional(), // YENİ
}) }), history);
router.get('/:id', validate({ params: z.object({ id: objectId }) }), getOne); // istənilən döyüş
router.post('/:id/gift', giftLimiter, validate({
  params: z.object({ id: objectId }),
  body: z.object({ side: z.enum(['A', 'B']), category: z.number().int().min(0).max(9), sub: z.number().int().min(0).max(9) }).strict(),
}), gift); // hədiyyə (şəhər / fərdi / klan / turnir)

module.exports = router;
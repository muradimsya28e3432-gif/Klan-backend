// YENİ: dəstək müraciətləri — /api/support
const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/supportController'); // controller

const router = express.Router();
router.use(protect);

const writeLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sorğu, bir az gözləyin' } });
const idParams = z.object({ id: objectId });

router.get('/', validate({ query: z.object({
  status: z.enum(['open', 'answered', 'resolved', 'closed']).optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20),
}) }), c.mine);
router.post('/', writeLimiter, validate({ body: z.object({
  category: z.enum(['transaction', 'payment', 'payout', 'account', 'battle', 'report', 'other']),
  subject: z.string().trim().min(3).max(120),
  message: z.string().trim().min(1).max(2000),
  refType: z.enum(['transaction', 'payout', 'order', 'duel']).optional(), // mübahisəli əməliyyat
  refId: objectId.optional(),
}).strict().refine((b) => !b.refType || !!b.refId, { message: 'refId tələb olunur', path: ['refId'] }) }), c.create);
router.get('/:id', validate({ params: idParams }), c.getOne);
router.post('/:id/reply', writeLimiter, validate({ params: idParams, body: z.object({ text: z.string().trim().min(1).max(2000) }).strict() }), c.reply);
router.post('/:id/close', validate({ params: idParams }), c.close);

module.exports = router;
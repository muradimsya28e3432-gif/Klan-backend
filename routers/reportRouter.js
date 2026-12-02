// YENİ: istifadəçi / klan / paylaşım / şərh şikayətləri — /api/reports
const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/reportController'); // controller

const router = express.Router();
router.use(protect);

const reportLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Saatda ən çox 10 şikayət göndərə bilərsiniz' } });

router.get('/mine', validate({ query: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }) }), c.mine);
router.post('/', reportLimiter, validate({ body: z.object({
  targetType: z.enum(['user', 'clan', 'post', 'comment']),
  targetId: objectId,
  reason: z.enum(['spam', 'abuse', 'harassment', 'inappropriate', 'fake', 'cheating', 'other']),
  note: z.string().trim().max(500).optional(),
}).strict() }), c.create);

module.exports = router;
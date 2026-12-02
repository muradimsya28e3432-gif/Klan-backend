// YENİ: bildiriş mərkəzi — /api/notifications
const express = require('express'); // express
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/notificationController'); // controller

const router = express.Router();
router.use(protect);

const CATEGORY = z.enum(['message', 'invite', 'battle', 'gift', 'transaction', 'social', 'system', 'security']);

router.get('/', validate({ query: z.object({
  category: CATEGORY.optional(),
  unread: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(30),
}) }), c.list);
router.get('/counts', c.counts); // oxunmamış say (kateqoriyalar üzrə)
router.post('/read', validate({ body: z.object({ ids: z.array(objectId).max(100).optional(), category: CATEGORY.optional(), all: z.boolean().optional() }).strict()
  .refine((b) => b.all || b.category || (b.ids && b.ids.length), 'ids, category və ya all göstərin') }), c.markRead);
router.get('/settings', c.getSettings);
router.patch('/settings', validate({ body: z.object({
  message: z.boolean().optional(), invite: z.boolean().optional(), battle: z.boolean().optional(), gift: z.boolean().optional(),
  transaction: z.boolean().optional(), social: z.boolean().optional(), system: z.boolean().optional(),
}).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib') }), c.updateSettings);
router.delete('/', validate({ query: z.object({ all: z.enum(['true', 'false']).transform((v) => v === 'true').optional() }) }), c.clear); // oxunmuşları (və ya hamısını) sil
router.delete('/:id', validate({ params: z.object({ id: objectId }) }), c.remove);

module.exports = router;
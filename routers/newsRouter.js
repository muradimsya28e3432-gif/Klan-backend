const express = require('express'); // express
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/newsController'); // controller

const router = express.Router();
router.use(protect);

// Yaratma / dəyişmə / silmə: /api/admin/news
router.get('/', validate({ query: z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  category: z.enum(['update', 'event', 'tournament', 'maintenance', 'other']).optional(),
}) }), c.list);
router.get('/:id', validate({ params: z.object({ id: objectId }) }), c.getOne);

module.exports = router;
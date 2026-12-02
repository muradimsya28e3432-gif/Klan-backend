const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/tournamentController'); // controller

const router = express.Router();
router.use(protect);

const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sorğu' } });
const idParams = z.object({ id: objectId });

// Yaratma / başlatma / ləğv: /api/admin/tournaments
router.get('/', validate({ query: z.object({
  status: z.enum(['registration', 'running', 'finished', 'cancelled']).optional(),
  kind: z.enum(['user', 'clan']).optional(),
  period: z.enum(['once', 'daily', 'weekly', 'monthly', 'season']).optional(), // YENİ: gündəlik / həftəlik / aylıq / mövsümi
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}) }), c.list);
router.get('/:id', validate({ params: idParams }), c.getOne); // cədvəl
router.post('/:id/register', writeLimiter, validate({ params: idParams }), c.register); // qeydiyyat (oyunçu və ya klan lideri/köməkçisi)
router.post('/:id/unregister', writeLimiter, validate({ params: idParams }), c.unregister); // qeydiyyatdan çıx

module.exports = router;
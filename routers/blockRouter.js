const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token yoxlaması
const c = require('../controllers/blockController'); // controller

const router = express.Router(); // router
router.use(protect); // giriş tələb olunur

const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sorğu' } }); // dəqiqədə 20 əməliyyat
const userParams = z.object({ userId: objectId }); // istifadəçi ID

router.get('/', c.list); // blokladıqlarım
router.post('/:userId', writeLimiter, validate({ params: userParams }), c.block); // blokla
router.delete('/:userId', writeLimiter, validate({ params: userParams }), c.unblock); // blokdan çıxar

module.exports = router; // xaricə verir
const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const {
  getMyProfile, updateMyProfile, getProfile, search, toggleFollow, myFollowers, myFollowing, userFollowers, userFollowing, myGifts,
} = require('../controllers/userController');

const router = express.Router();
router.use(protect);

const followLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } }); // izləmə spamına qarşı
const idParams = z.object({ id: objectId });

const searchQuery = z.object({
  q: z.string().trim().max(30).default('').refine((v) => v.length === 0 || v.length >= 2, 'Ən az 2 simvol'),
  type: z.enum(['all', 'users', 'clans']).default('all'),
  limit: z.coerce.number().int().min(1).max(30).default(20),
});

const urlOrEmpty = z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Yalnız https:// ünvanı olmalıdır');
const profileBody = z.object({
  bio: z.string().trim().max(200).optional(),
  avatarUrl: urlOrEmpty.optional(),
}).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib');

// ⚠️ "/me..." və "/search" marşrutları MÜTLƏQ "/:id"-dən əvvəl olmalıdır
router.get('/me', getMyProfile);
router.patch('/me', validate({ body: profileBody }), updateMyProfile);
router.get('/me/followers', myFollowers);
router.get('/me/following', myFollowing);
router.get('/me/gifts', myGifts);

router.get('/search', validate({ query: searchQuery }), search);

router.get('/:id', validate({ params: idParams }), getProfile);
router.get('/:id/followers', validate({ params: idParams }), userFollowers); // YENİ
router.get('/:id/following', validate({ params: idParams }), userFollowing); // YENİ
router.post('/:id/follow', followLimiter, validate({ params: idParams }), toggleFollow);

module.exports = router;
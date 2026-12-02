const express = require('express'); // express
const rateLimit = require('express-rate-limit'); // limit
const { z } = require('zod'); // yoxlama
const { validate, objectId } = require('../middleware/validate'); // validasiya
const { protect } = require('../middleware/auth'); // token
const c = require('../controllers/communityController'); // controller

const router = express.Router();
router.use(protect);

const postLimiter = rateLimit({ windowMs: 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });
const commentLimiter = rateLimit({ windowMs: 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });
const reactLimiter = rateLimit({ windowMs: 10 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sürətlisiniz' } });

const idParams = z.object({ id: objectId });
const urlOrEmpty = z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Yalnız https:// ünvanı olmalıdır');
const page = { before: z.string().datetime().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) };
const REACTION = z.enum(['like', 'love', 'fire', 'haha', 'wow', 'sad']);

router.get('/feed', validate({ query: z.object({ scope: z.enum(['following', 'all']).default('following'), ...page }) }), c.feed); // lent
router.get('/users/:userId/posts', validate({ params: z.object({ userId: objectId }), query: z.object(page) }), c.userPosts); // profil paylaşımları

router.post('/posts', postLimiter, validate({ body: z.object({
  text: z.string().max(1000).optional(), imageUrl: urlOrEmpty.optional(), visibility: z.enum(['public', 'followers']).optional(),
}).strict() }), c.createPost);
router.get('/posts/:id', validate({ params: idParams }), c.getPost);
router.patch('/posts/:id', postLimiter, validate({ params: idParams, body: z.object({
  text: z.string().max(1000).optional(), imageUrl: urlOrEmpty.optional(), visibility: z.enum(['public', 'followers']).optional(),
}).strict().refine((o) => Object.keys(o).length > 0, 'Heç nə dəyişdirilməyib') }), c.updatePost);
router.delete('/posts/:id', validate({ params: idParams }), c.deletePost);

router.post('/posts/:id/react', reactLimiter, validate({ params: idParams, body: z.object({ type: REACTION.nullable() }).strict() }), c.react); // null = götür
router.get('/posts/:id/reactions', validate({ params: idParams, query: z.object({ type: REACTION.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }) }), c.reactors);

router.get('/posts/:id/comments', validate({ params: idParams, query: z.object({ after: z.string().datetime().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }) }), c.listComments);
router.post('/posts/:id/comments', commentLimiter, validate({ params: idParams, body: z.object({ text: z.string().min(1).max(500) }).strict() }), c.addComment);
router.delete('/comments/:id', validate({ params: idParams }), c.deleteComment);

module.exports = router;
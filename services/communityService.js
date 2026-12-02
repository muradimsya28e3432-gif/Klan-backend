// İcma: paylaşımlar, şərhlər, reaksiyalar, lent (izlədiklərim / hamısı)
const mongoose = require('mongoose'); // ID yoxlaması
const Post = require('../models/Post'); // paylaşım
const Comment = require('../models/Comment'); // şərh
const Reaction = require('../models/Reaction'); // reaksiya
const User = require('../models/User'); // istifadəçi
const blockService = require('./blockService'); // bloklama
const shopService = require('./shopService'); // kosmetika
const socket = require('./socket'); // canlı bildiriş
const moderationService = require('./moderationService'); // YENİ: susdurulmuş istifadəçi paylaşa bilməz
const { isStaff } = require('../utils/permissions'); // YENİ: moderator da silə bilər
const ApiError = require('../utils/ApiError'); // xəta sinfi

const { REACTIONS } = Post;
const MAX_POSTS_PER_DAY = 20; // spam qarşısı
const clean = (s) => String(s || '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim(); // sətir sonu qalır

const authorShape = (u) => (u ? { id: u._id, username: u.username, avatarUrl: u.avatarUrl || '', level: u.level, cosmetics: shopService.cosmeticsOf(u) } : null);
const AUTHOR_FIELDS = 'username avatarUrl level equipped isBanned';

function postDTO(p, myReaction = null) {
  return {
    id: p._id, author: authorShape(p.author), text: p.text, imageUrl: p.imageUrl || '', visibility: p.visibility,
    reactions: Object.fromEntries(REACTIONS.map((r) => [r, (p.reactions && p.reactions[r]) || 0])),
    reactionCount: p.reactionCount || 0, commentCount: p.commentCount || 0, myReaction, createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

async function withMyReactions(posts, viewerId) { // hər paylaşımda mənim reaksiyam
  const mine = posts.length ? await Reaction.find({ user: viewerId, post: { $in: posts.map((p) => p._id) } }).select('post type').lean() : [];
  const map = new Map(mine.map((r) => [String(r.post), r.type]));
  return posts.filter((p) => p.author && !p.author.isBanned).map((p) => postDTO(p, map.get(String(p._id)) || null));
}

async function followingIds(viewerId) {
  const me = await User.findById(viewerId).select('following').lean();
  return (me && me.following) || [];
}

async function canView(viewerId, post) { // görünmə qaydası: blok yoxdur + (public və ya izləyirəm / müəllifəm)
  const authorId = String(post.author._id || post.author);
  if (authorId === String(viewerId)) return true;
  if (await blockService.isBlockedEither(viewerId, authorId)) return false;
  if (post.visibility === 'public') return true;
  return !!(await User.exists({ _id: viewerId, following: authorId }));
}

async function loadVisiblePost(viewerId, postId) {
  if (!mongoose.isValidObjectId(postId)) throw new ApiError(400, 'Yanlış ID');
  const post = await Post.findById(postId).populate('author', AUTHOR_FIELDS).lean();
  if (!post || !post.author || post.author.isBanned || !(await canView(viewerId, post))) throw new ApiError(404, 'Paylaşım tapılmadı');
  return post;
}

// ---------- Lent ----------

async function feed(viewer, { scope = 'following', before, limit = 20 }) {
  const related = await blockService.idsRelated(viewer._id);
  const time = before ? { createdAt: { $lt: new Date(before) } } : {};
  let filter;
  if (scope === 'following') {
    const following = (await followingIds(viewer._id)).filter((id) => !related.some((r) => String(r) === String(id)));
    filter = { author: { $in: [viewer._id, ...following] }, ...time }; // izlədiklərimin hamısı (izləyicilərə xüsusi daxil)
  } else {
    const following = new Set((await followingIds(viewer._id)).map(String));
    filter = { author: { $nin: related }, ...time, $or: [{ visibility: 'public' }, { author: viewer._id }, { author: { $in: [...following] } }] };
  }
  const posts = await Post.find(filter).sort({ createdAt: -1 }).limit(limit).populate('author', AUTHOR_FIELDS).lean();
  return withMyReactions(posts, viewer._id);
}

async function userPosts(viewer, userId, { before, limit = 20 }) {
  if (!mongoose.isValidObjectId(userId)) throw new ApiError(400, 'Yanlış ID');
  const isSelf = String(viewer._id) === String(userId);
  if (!isSelf) {
    const rel = await blockService.relation(viewer._id, userId);
    if (rel.blockedMe) throw new ApiError(404, 'İstifadəçi tapılmadı');
  }
  if (!(await User.exists({ _id: userId, isBanned: false }))) throw new ApiError(404, 'İstifadəçi tapılmadı');
  const follows = isSelf || !!(await User.exists({ _id: viewer._id, following: userId }));
  const filter = { author: userId, ...(follows ? {} : { visibility: 'public' }), ...(before ? { createdAt: { $lt: new Date(before) } } : {}) };
  const posts = await Post.find(filter).sort({ createdAt: -1 }).limit(limit).populate('author', AUTHOR_FIELDS).lean();
  return withMyReactions(posts, viewer._id);
}

async function getPost(viewer, postId) {
  const post = await loadVisiblePost(viewer._id, postId);
  const mine = await Reaction.findOne({ post: post._id, user: viewer._id }).select('type').lean();
  return postDTO(post, mine ? mine.type : null);
}

// ---------- Paylaşım ----------

async function createPost(user, { text = '', imageUrl = '', visibility = 'public' }) {
  await moderationService.assertCanPost(user);
  const t = clean(text);
  if (!t && !imageUrl) throw new ApiError(400, 'Paylaşım boş ola bilməz');
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  if ((await Post.countDocuments({ author: user._id, createdAt: { $gte: since } })) >= MAX_POSTS_PER_DAY) throw new ApiError(429, `Gündə ən çox ${MAX_POSTS_PER_DAY} paylaşım edə bilərsiniz`);
  const post = await Post.create({ author: user._id, text: t, imageUrl, visibility });
  await User.updateOne({ _id: user._id }, { $inc: { postsCount: 1 } });
  const full = await Post.findById(post._id).populate('author', AUTHOR_FIELDS).lean();
  return postDTO(full, null);
}

async function updatePost(user, postId, patch) {
  const set = {};
  if (patch.text !== undefined) set.text = clean(patch.text);
  if (patch.imageUrl !== undefined) set.imageUrl = patch.imageUrl;
  if (patch.visibility !== undefined) set.visibility = patch.visibility;
  const post = await Post.findOne({ _id: postId, author: user._id });
  if (!post) throw new ApiError(404, 'Paylaşım tapılmadı');
  Object.assign(post, set);
  if (!post.text && !post.imageUrl) throw new ApiError(400, 'Paylaşım boş ola bilməz');
  await post.save();
  const full = await Post.findById(post._id).populate('author', AUTHOR_FIELDS).lean();
  const mine = await Reaction.findOne({ post: post._id, user: user._id }).select('type').lean();
  return postDTO(full, mine ? mine.type : null);
}

async function deletePost(user, postId) { // müəllif, moderator və ya admin
  if (!mongoose.isValidObjectId(postId)) throw new ApiError(400, 'Yanlış ID');
  const post = await Post.findById(postId).select('author').lean();
  if (!post) throw new ApiError(404, 'Paylaşım tapılmadı');
  const isAuthor = String(post.author) === String(user._id);
  if (!isAuthor && !isStaff(user.role)) throw new ApiError(403, 'Bu paylaşımı silə bilməzsiniz');
  const r = await Post.deleteOne({ _id: post._id });
  if (r.deletedCount === 1) {
    await Promise.all([
      Comment.deleteMany({ post: post._id }),
      Reaction.deleteMany({ post: post._id }),
      User.updateOne({ _id: post.author, postsCount: { $gt: 0 } }, { $inc: { postsCount: -1 } }),
    ]);
    if (!isAuthor) console.warn(`🛡️ AUDIT: ${user.role} ${user._id} paylaşımı sildi ${post._id}`);
  }
  return { deleted: true };
}

// ---------- Reaksiya ----------

async function react(user, postId, type) { // type = null → reaksiyanı götür; eyni növ yenə göndərilsə də götürülür
  const post = await loadVisiblePost(user._id, postId);
  if (type !== null && !REACTIONS.includes(type)) throw new ApiError(400, 'Reaksiya növü yanlışdır');
  const existing = await Reaction.findOne({ post: post._id, user: user._id });
  let result = null;
  if (existing && (type === null || existing.type === type)) { // götür
    const r = await Reaction.deleteOne({ _id: existing._id });
    if (r.deletedCount === 1) await Post.updateOne({ _id: post._id }, { $inc: { [`reactions.${existing.type}`]: -1, reactionCount: -1 } });
  } else if (existing) { // növü dəyiş
    const r = await Reaction.updateOne({ _id: existing._id, type: existing.type }, { $set: { type } });
    if (r.modifiedCount === 1) await Post.updateOne({ _id: post._id }, { $inc: { [`reactions.${existing.type}`]: -1, [`reactions.${type}`]: 1 } });
    result = type;
  } else if (type !== null) { // yeni
    try {
      await Reaction.create({ post: post._id, user: user._id, type });
      await Post.updateOne({ _id: post._id }, { $inc: { [`reactions.${type}`]: 1, reactionCount: 1 } });
      if (String(post.author._id) !== String(user._id)) {
        socket.emitToUser(String(post.author._id), 'community:reaction', { postId: post._id, userId: user._id, username: user.username, type });
      }
    } catch (e) {
      if (e.code !== 11000) throw e; // eyni anda iki sorğu: birincisi qalır
    }
    result = type;
  }
  const fresh = await Post.findById(post._id).select('reactions reactionCount').lean();
  return { myReaction: result, reactions: Object.fromEntries(REACTIONS.map((r) => [r, (fresh && fresh.reactions && fresh.reactions[r]) || 0])), reactionCount: fresh ? fresh.reactionCount : 0 };
}

async function reactors(viewer, postId, { type, limit = 50 }) { // kim reaksiya verib
  const post = await loadVisiblePost(viewer._id, postId);
  const rows = await Reaction.find({ post: post._id, ...(type ? { type } : {}) }).sort({ createdAt: -1 }).limit(limit).populate('user', AUTHOR_FIELDS).lean();
  return rows.filter((r) => r.user && !r.user.isBanned).map((r) => ({ type: r.type, user: authorShape(r.user), at: r.createdAt }));
}

// ---------- Şərhlər ----------

const commentDTO = (c) => ({ id: c._id, postId: c.post, author: authorShape(c.author), text: c.text, createdAt: c.createdAt });

async function listComments(viewer, postId, { after, limit = 50 }) {
  const post = await loadVisiblePost(viewer._id, postId);
  const muted = await blockService.idsBlockedBy(viewer._id);
  const rows = await Comment.find({ post: post._id, author: { $nin: muted }, ...(after ? { createdAt: { $gt: new Date(after) } } : {}) })
    .sort({ createdAt: 1 }).limit(limit).populate('author', AUTHOR_FIELDS).lean();
  return rows.filter((c) => c.author && !c.author.isBanned).map(commentDTO);
}

async function addComment(user, postId, text) {
  await moderationService.assertCanPost(user);
  const post = await loadVisiblePost(user._id, postId);
  const t = clean(text);
  if (!t) throw new ApiError(400, 'Şərh boş ola bilməz');
  const c = await Comment.create({ post: post._id, author: user._id, text: t });
  await Post.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
  const full = await Comment.findById(c._id).populate('author', AUTHOR_FIELDS).lean();
  const dto = commentDTO(full);
  if (String(post.author._id) !== String(user._id)) socket.emitToUser(String(post.author._id), 'community:comment', dto);
  return dto;
}

async function deleteComment(user, commentId) { // şərh müəllifi, paylaşım müəllifi, moderator və ya admin
  if (!mongoose.isValidObjectId(commentId)) throw new ApiError(400, 'Yanlış ID');
  const c = await Comment.findById(commentId).lean();
  if (!c) throw new ApiError(404, 'Şərh tapılmadı');
  const post = await Post.findById(c.post).select('author').lean();
  const allowed = String(c.author) === String(user._id) || (post && String(post.author) === String(user._id)) || isStaff(user.role);
  if (!allowed) throw new ApiError(403, 'Bu şərhi silə bilməzsiniz');
  const r = await Comment.deleteOne({ _id: c._id });
  if (r.deletedCount === 1 && post) await Post.updateOne({ _id: post._id, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
  return { deleted: true };
}

module.exports = { feed, userPosts, getPost, createPost, updatePost, deletePost, react, reactors, listComments, addComment, deleteComment };
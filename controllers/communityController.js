const communityService = require('../services/communityService'); // icma
const asyncHandler = require('../utils/asyncHandler'); // async sarğı

const feed = asyncHandler(async (req, res) => { // lent: following | all
  res.json({ success: true, data: await communityService.feed(req.user, req.valid.query) });
});

const userPosts = asyncHandler(async (req, res) => { // istifadəçinin paylaşımları
  res.json({ success: true, data: await communityService.userPosts(req.user, req.params.userId, req.valid.query) });
});

const getPost = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await communityService.getPost(req.user, req.params.id) });
});

const createPost = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await communityService.createPost(req.user, req.body) });
});

const updatePost = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await communityService.updatePost(req.user, req.params.id, req.body) });
});

const deletePost = asyncHandler(async (req, res) => { // müəllif və ya admin
  res.json({ success: true, data: await communityService.deletePost(req.user, req.params.id) });
});

const react = asyncHandler(async (req, res) => { // { type: 'like' | ... | null }
  res.json({ success: true, data: await communityService.react(req.user, req.params.id, req.body.type) });
});

const reactors = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await communityService.reactors(req.user, req.params.id, req.valid.query) });
});

const listComments = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await communityService.listComments(req.user, req.params.id, req.valid.query) });
});

const addComment = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await communityService.addComment(req.user, req.params.id, req.body.text) });
});

const deleteComment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await communityService.deleteComment(req.user, req.params.id) });
});

module.exports = { feed, userPosts, getPost, createPost, updatePost, deletePost, react, reactors, listComments, addComment, deleteComment };
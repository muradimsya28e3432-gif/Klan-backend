// Moderasiya: istifadəçi / klan / paylaşım / şərh şikayətləri və tədbirlər (xəbərdarlıq, susdurma, dayandırma, blok)
const mongoose = require('mongoose'); // ID
const Report = require('../models/Report'); // şikayət
const Sanction = require('../models/Sanction'); // tədbirlər jurnalı
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const Post = require('../models/Post'); // paylaşım
const Comment = require('../models/Comment'); // şərh
const socket = require('./socket'); // canlı bağlantıdan atmaq
const auditService = require('./auditService'); // jurnal
const { can, isStaff } = require('../utils/permissions'); // rollar
const ApiError = require('../utils/ApiError'); // xəta sinfi

const HOUR = 3600 * 1000;
const REASONS = ['spam', 'abuse', 'harassment', 'inappropriate', 'fake', 'cheating', 'other'];
const ACTIONS = ['none', 'warn', 'mute', 'suspend', 'ban', 'delete'];
const SANCTIONS = ['warn', 'mute', 'unmute', 'suspend', 'unsuspend', 'ban', 'unban'];
const lazyNotify = () => require('./notificationService'); // dövri asılılığa qarşı

function assertNotMuted(user) { // çatda yazmaq / paylaşım etmək qadağandırsa
  if (user && user.mutedUntil && new Date(user.mutedUntil) > new Date()) {
    throw new ApiError(403, `Siz ${new Date(user.mutedUntil).toISOString()} tarixinədək susdurulmusunuz`, { mutedUntil: user.mutedUntil });
  }
}

async function assertCanPost(userOrId) { // YENİ: bazadan təzə yoxlama (socket bağlantısındakı köhnə məlumata etibar etmir)
  const id = userOrId && userOrId._id ? userOrId._id : userOrId;
  const u = await User.findById(id).select('mutedUntil').lean();
  assertNotMuted(u);
}

const isSuspended = (user) => !!(user && user.suspendedUntil && new Date(user.suspendedUntil) > new Date());

async function loadTarget(targetType, targetId) { // şikayət obyekti + sahibi + sübut nüsxəsi
  if (!mongoose.isValidObjectId(targetId)) throw new ApiError(400, 'Yanlış ID');
  if (targetType === 'user') {
    const u = await User.findById(targetId).select('username bio avatarUrl role').lean();
    if (!u) throw new ApiError(404, 'İstifadəçi tapılmadı');
    return { owner: u._id, snapshot: { username: u.username, bio: u.bio || '', avatarUrl: u.avatarUrl || '' }, staffTarget: isStaff(u.role) };
  }
  if (targetType === 'clan') {
    const c = await Clan.findById(targetId).select('name description logoUrl leader').lean();
    if (!c) throw new ApiError(404, 'Klan tapılmadı');
    return { owner: c.leader || null, snapshot: { name: c.name, description: c.description || '', logoUrl: c.logoUrl || '' } };
  }
  if (targetType === 'post') {
    const p = await Post.findById(targetId).select('author text imageUrl').lean();
    if (!p) throw new ApiError(404, 'Paylaşım tapılmadı');
    return { owner: p.author, snapshot: { text: p.text || '', imageUrl: p.imageUrl || '' } };
  }
  if (targetType === 'comment') {
    const c = await Comment.findById(targetId).select('author text post').lean();
    if (!c) throw new ApiError(404, 'Şərh tapılmadı');
    return { owner: c.author, snapshot: { text: c.text, post: c.post } };
  }
  throw new ApiError(400, 'Şikayət növü yanlışdır');
}

async function createReport(reporter, { targetType, targetId, reason, note = '' }) {
  if (!REASONS.includes(reason)) throw new ApiError(400, 'Səbəb yanlışdır');
  const t = await loadTarget(targetType, targetId);
  if (t.owner && String(t.owner) === String(reporter._id) && targetType !== 'clan') throw new ApiError(400, 'Özünüzü şikayət edə bilməzsiniz');
  if (targetType === 'user' && String(targetId) === String(reporter._id)) throw new ApiError(400, 'Özünüzü şikayət edə bilməzsiniz');
  const open = await Report.countDocuments({ reporter: reporter._id, createdAt: { $gte: new Date(Date.now() - 24 * HOUR) } });
  if (open >= 30) throw new ApiError(429, 'Bu gün çox şikayət göndərdiniz');
  let r;
  try {
    r = await Report.create({ reporter: reporter._id, targetType, targetId, targetUser: t.owner || null, reason, note: String(note || '').slice(0, 500), snapshot: t.snapshot });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bunu artıq şikayət etmisiniz');
    throw e;
  }
  if (t.owner) require('./abuseService').checkReportVolume(t.owner).catch(() => {}); // çox şikayət alan hesab siqnalı
  return { id: r._id, status: r.status, createdAt: r.createdAt };
}

async function myReports(userId, { page = 1, limit = 20 } = {}) {
  const [items, total] = await Promise.all([
    Report.find({ reporter: userId }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Report.countDocuments({ reporter: userId }),
  ]);
  return { items: items.map((r) => ({ id: r._id, targetType: r.targetType, targetId: r.targetId, reason: r.reason, status: r.status, action: r.action || null, createdAt: r.createdAt, reviewedAt: r.reviewedAt || null })), page, limit, total };
}

async function listReports({ status = 'open', targetType, targetUser, page = 1, limit = 30 } = {}) {
  const q = { ...(status && status !== 'all' ? { status } : {}), ...(targetType ? { targetType } : {}), ...(targetUser && mongoose.isValidObjectId(targetUser) ? { targetUser } : {}) };
  const [items, total] = await Promise.all([
    Report.find(q).sort({ createdAt: status === 'open' ? 1 : -1 }).skip((page - 1) * limit).limit(limit)
      .populate('reporter', 'username').populate('targetUser', 'username warnings mutedUntil suspendedUntil isBanned').populate('reviewedBy', 'username').lean(),
    Report.countDocuments(q),
  ]);
  return {
    items: items.map((r) => ({
      id: r._id, targetType: r.targetType, targetId: r.targetId, reason: r.reason, note: r.note, snapshot: r.snapshot, status: r.status, action: r.action || null,
      reporter: r.reporter ? { id: r.reporter._id, username: r.reporter.username } : null,
      targetUser: r.targetUser ? { id: r.targetUser._id, username: r.targetUser.username, warnings: r.targetUser.warnings || 0, mutedUntil: r.targetUser.mutedUntil || null, suspendedUntil: r.targetUser.suspendedUntil || null, isBanned: !!r.targetUser.isBanned } : null,
      reviewedBy: r.reviewedBy ? { id: r.reviewedBy._id, username: r.reviewedBy.username } : null, reviewedAt: r.reviewedAt || null, adminNote: r.adminNote || '', createdAt: r.createdAt,
    })),
    page, limit, total,
  };
}

async function sanction(req, userId, type, { durationHours, reason = '', reportId = null } = {}) { // req: { user, ip } (admin/moderator)
  const actor = req.user;
  if (!SANCTIONS.includes(type)) throw new ApiError(400, 'Tədbir növü yanlışdır');
  if (!mongoose.isValidObjectId(userId)) throw new ApiError(400, 'Yanlış ID');
  if (String(userId) === String(actor._id)) throw new ApiError(400, 'Özünüzə tədbir tətbiq edə bilməzsiniz');
  if ((type === 'ban' || type === 'unban') && !can(actor.role, 'users.ban')) throw new ApiError(403, 'Bloklamaq üçün admin icazəsi lazımdır');
  const target = await User.findById(userId).select('username role isBanned mutedUntil suspendedUntil warnings');
  if (!target) throw new ApiError(404, 'İstifadəçi tapılmadı');
  if (isStaff(target.role) && actor.role !== 'admin') throw new ApiError(403, 'Komanda üzvünə yalnız admin tədbir tətbiq edə bilər');
  if (target.role === 'admin') throw new ApiError(403, 'Admin-ə tədbir tətbiq etmək olmaz');

  const hours = Math.min(Math.max(Number(durationHours) || 24, 1), 24 * 365);
  const until = ['mute', 'suspend'].includes(type) ? new Date(Date.now() + hours * HOUR) : null;
  const update = {
    warn: { $inc: { warnings: 1 } },
    mute: { $set: { mutedUntil: until } },
    unmute: { $set: { mutedUntil: null } },
    suspend: { $set: { suspendedUntil: until }, $inc: { tokenVersion: 1 } }, // bütün cihazlardan çıxır
    unsuspend: { $set: { suspendedUntil: null } },
    ban: { $set: { isBanned: true }, $inc: { tokenVersion: 1 } },
    unban: { $set: { isBanned: false } },
  }[type];
  await User.updateOne({ _id: target._id }, update);
  await Sanction.create({ user: target._id, type, reason: String(reason || '').slice(0, 300), until, by: actor._id, report: reportId || null });
  if (type === 'suspend' || type === 'ban') socket.disconnectUser(String(target._id));
  auditService.log(req, `user.${type}`, { targetType: 'user', targetId: target._id, meta: { username: target.username, until, reason, reportId } });

  const TEXT = {
    warn: 'Qaydaları pozduğunuz üçün xəbərdarlıq aldınız',
    mute: `Çatda yazmağınız ${hours} saatlıq məhdudlaşdırıldı`,
    unmute: 'Çat məhdudiyyətiniz götürüldü',
    unsuspend: 'Hesabınızın dayandırılması götürüldü',
    unban: 'Hesabınızın bloku götürüldü',
  };
  if (TEXT[type]) lazyNotify().notify(target._id, { category: 'security', type: `sanction_${type}`, title: TEXT[type], body: reason || '', data: { until } }).catch(() => {});
  return { userId: target._id, type, until };
}

async function sanctionsOf(userId, { page = 1, limit = 30 } = {}) {
  const q = { user: userId };
  const [items, total] = await Promise.all([
    Sanction.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('by', 'username role').lean(),
    Sanction.countDocuments(q),
  ]);
  return { items: items.map((s) => ({ id: s._id, type: s.type, reason: s.reason, until: s.until, by: s.by ? { id: s.by._id, username: s.by.username, role: s.by.role } : null, report: s.report || null, createdAt: s.createdAt })), page, limit, total };
}

async function deleteContent(req, report) { // şikayət edilən paylaşımı / şərhi sil
  const communityService = require('./communityService');
  if (report.targetType === 'post') await communityService.deletePost(req.user, report.targetId).catch((e) => { if (e.statusCode !== 404) throw e; });
  else if (report.targetType === 'comment') await communityService.deleteComment(req.user, report.targetId).catch((e) => { if (e.statusCode !== 404) throw e; });
  else throw new ApiError(400, 'Yalnız paylaşım və şərh silinə bilər');
}

async function resolveReport(req, id, { action = 'none', dismiss = false, durationHours, note = '' } = {}) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Yanlış ID');
  if (!ACTIONS.includes(action)) throw new ApiError(400, 'Tədbir yanlışdır');
  const report = await Report.findOneAndUpdate(
    { _id: id, status: 'open' },
    { $set: { status: dismiss ? 'dismissed' : 'resolved', action: dismiss ? 'none' : action, reviewedBy: req.user._id, reviewedAt: new Date(), adminNote: String(note || '').slice(0, 300) } },
    { new: true },
  );
  if (!report) throw new ApiError(409, 'Şikayət tapılmadı və ya artıq baxılıb');
  try {
    if (!dismiss && action === 'delete') await deleteContent(req, report);
    if (!dismiss && ['warn', 'mute', 'suspend', 'ban'].includes(action)) {
      if (!report.targetUser) throw new ApiError(400, 'Bu şikayətin sahibi yoxdur');
      await sanction(req, report.targetUser, action, { durationHours, reason: note || report.reason, reportId: report._id });
    }
  } catch (e) { // tədbir alınmadısa şikayət yenidən açıq qalsın
    await Report.updateOne({ _id: report._id }, { $set: { status: 'open', action: null }, $unset: { reviewedBy: 1, reviewedAt: 1 } });
    throw e;
  }
  // eyni obyektə olan digər açıq şikayətlər də bağlanır
  await Report.updateMany({ targetType: report.targetType, targetId: report.targetId, status: 'open' }, { $set: { status: report.status, action: report.action, reviewedBy: req.user._id, reviewedAt: new Date(), adminNote: 'Eyni obyekt üzrə birlikdə baxıldı' } });
  auditService.log(req, dismiss ? 'report.dismiss' : 'report.resolve', { targetType: report.targetType, targetId: report.targetId, meta: { reportId: report._id, action: report.action, note } });
  lazyNotify().notify(report.reporter, { category: 'system', type: 'report_reviewed', title: 'Şikayətinizə baxıldı', body: dismiss ? 'Qayda pozuntusu aşkarlanmadı' : 'Tədbir görüldü. Təşəkkür edirik!', data: { reportId: report._id } }).catch(() => {});
  return { id: report._id, status: report.status, action: report.action };
}

module.exports = { assertNotMuted, assertCanPost, isSuspended, createReport, myReports, listReports, resolveReport, sanction, sanctionsOf, REASONS, ACTIONS, SANCTIONS };
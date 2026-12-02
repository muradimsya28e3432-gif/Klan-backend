// Platforma göstəriciləri: DAU, MAU, geri dönüş (retention), aktiv klanlar, döyüş iştirakı, şikayət həlli müddəti, ödəniş uğuru
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // klan
const DailyActivity = require('../models/DailyActivity'); // gündəlik aktivlik
const Duel = require('../models/Duel'); // döyüşlər
const Transaction = require('../models/Transaction'); // hədiyyələr
const Report = require('../models/Report'); // şikayətlər
const MessageReport = require('../models/MessageReport'); // mesaj şikayətləri
const PaymentOrder = require('../models/PaymentOrder'); // ödənişlər
const ledger = require('./ledgerService'); // Bakı günü

const DAY = 24 * 3600 * 1000;
const seen = new Map(); // "gün:istifadəçi" → true (eyni gün təkrar yazılmasın)

function track(userId) { // auth middleware hər sorğuda çağırır (gündə bir yazı)
  const d = ledger.dayKey();
  const k = `${d}:${userId}`;
  if (seen.has(k)) return;
  seen.set(k, true);
  if (seen.size > 200000) seen.clear();
  DailyActivity.updateOne({ day: d, user: userId }, { $setOnInsert: { day: d, user: userId } }, { upsert: true })
    .catch((e) => { if (e.code !== 11000) console.error('⚠️ Aktivlik:', e.message); });
  User.updateOne({ _id: userId }, { $set: { lastActiveAt: new Date() } }).catch(() => {});
}

const daysBack = (n) => ledger.dayKey(new Date(Date.now() - n * DAY));
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

async function distinctActive(fromDay, toDay = ledger.dayKey()) {
  const r = await DailyActivity.aggregate([{ $match: { day: { $gte: fromDay, $lte: toDay } } }, { $group: { _id: '$user' } }, { $count: 'n' }]);
  return r[0] ? r[0].n : 0;
}

async function retention(days) { // N gün əvvəl (±N gün pəncərədə) qeydiyyatdan keçənlərin neçəsi N-ci gündən sonra qayıdıb
  const to = new Date(Date.now() - days * DAY);
  const from = new Date(to.getTime() - days * DAY);
  const cohort = await User.find({ createdAt: { $gte: from, $lt: to } }).select('_id createdAt').limit(20000).lean();
  if (!cohort.length) return { cohort: 0, retained: 0, rate: null };
  let retained = 0;
  for (let i = 0; i < cohort.length; i += 500) {
    const part = cohort.slice(i, i + 500);
    const rows = await DailyActivity.aggregate([
      { $match: { user: { $in: part.map((u) => u._id) } } },
      { $group: { _id: '$user', days: { $addToSet: '$day' } } },
    ]);
    const byUser = new Map(rows.map((r) => [String(r._id), r.days]));
    for (const u of part) {
      const after = ledger.dayKey(new Date(u.createdAt.getTime() + days * DAY));
      if ((byUser.get(String(u._id)) || []).some((d) => d >= after)) retained += 1;
    }
  }
  return { cohort: cohort.length, retained, rate: pct(retained, cohort.length) };
}

async function avgResolutionHours(Model, since) {
  const r = await Model.aggregate([
    { $match: { status: { $ne: 'open' }, reviewedAt: { $gte: since } } },
    { $group: { _id: null, avg: { $avg: { $subtract: ['$reviewedAt', '$createdAt'] } }, n: { $sum: 1 } } },
  ]);
  return r[0] ? { hours: Math.round((r[0].avg / 3600000) * 10) / 10, count: r[0].n } : { hours: null, count: 0 };
}

async function overview() {
  const today = ledger.dayKey();
  const since7 = new Date(Date.now() - 7 * DAY);
  const since30 = new Date(Date.now() - 30 * DAY);
  const [dau, wau, mau, totalUsers, newUsers7, r7, r30, activeUserIds7, battleUsers, giftUsers, rep, msgRep, payments] = await Promise.all([
    DailyActivity.countDocuments({ day: today }),
    distinctActive(daysBack(6)),
    distinctActive(daysBack(29)),
    User.countDocuments({ isBanned: false }),
    User.countDocuments({ createdAt: { $gte: since7 } }),
    retention(7),
    retention(30),
    DailyActivity.distinct('user', { day: { $gte: daysBack(6) } }),
    Duel.aggregate([ // fərdi döyüş iştirakçıları + komanda heyətləri (7 gün)
      { $match: { status: 'finished', finishedAt: { $gte: since7 }, kind: { $in: ['user', 'team'] } } },
      { $project: { u: { $concatArrays: [{ $cond: [{ $eq: ['$kind', 'user'] }, ['$refA', '$refB'], []] }, { $ifNull: ['$rosterA.user', []] }, { $ifNull: ['$rosterB.user', []] }] } } },
      { $unwind: '$u' }, { $group: { _id: '$u' } },
    ]),
    Transaction.distinct('user', { type: 'gift', createdAt: { $gte: since7 } }), // döyüşə hədiyyə göndərənlər
    avgResolutionHours(Report, since30),
    avgResolutionHours(MessageReport, since30),
    PaymentOrder.aggregate([{ $match: { createdAt: { $gte: since30 } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const activeClans = (await User.distinct('clan', { _id: { $in: activeUserIds7 }, clan: { $ne: null } })).length;
  const [started7d, finished7d, cancelled7d, tStarted7d, tFinished7d] = await Promise.all([ // YENİ: başladılan və tamamlanan yarışlar
    Duel.countDocuments({ startedAt: { $gte: since7 } }),
    Duel.countDocuments({ status: 'finished', finishedAt: { $gte: since7 } }),
    Duel.countDocuments({ status: 'cancelled', updatedAt: { $gte: since7 }, startedAt: { $ne: null } }),
    require('../models/Tournament').countDocuments({ startedAt: { $gte: since7 } }),
    require('../models/Tournament').countDocuments({ status: 'finished', finishedAt: { $gte: since7 } }),
  ]);
  const participants = new Set([...battleUsers.map((x) => String(x._id)), ...giftUsers.map(String)]);
  const pay = Object.fromEntries(payments.map((p) => [p._id, p.n]));
  const repTotal = rep.count + msgRep.count;
  return {
    generatedAt: new Date(),
    users: { total: totalUsers, new7d: newUsers7 },
    dau, wau, mau, stickiness: pct(dau, mau), // DAU / MAU
    retention: { d7: r7, d30: r30 },
    clans: { total: await Clan.countDocuments(), active7d: activeClans },
    battles: {
      started7d, finished7d, cancelled7d, completionRate: pct(finished7d, started7d), // başladılan / tamamlanan döyüşlər
      tournamentsStarted7d: tStarted7d, tournamentsFinished7d: tFinished7d,
      participants7d: participants.size, participationRate: pct(participants.size, wau), // iştirak edən unikal istifadəçilər
    },
    reports: {
      resolved30d: repTotal,
      avgResolutionHours: repTotal ? Math.round((((rep.hours || 0) * rep.count + (msgRep.hours || 0) * msgRep.count) / repTotal) * 10) / 10 : null,
      open: (await Report.countDocuments({ status: 'open' })) + (await MessageReport.countDocuments({ status: 'open' })),
    },
    payments: { paid30d: pay.paid || 0, failed30d: pay.failed || 0, pending30d: pay.pending || 0, successRate: pct(pay.paid || 0, (pay.paid || 0) + (pay.failed || 0)) },
  };
}

async function daily(days = 30) { // qrafik üçün gündəlik sıra
  const n = Math.min(Math.max(days, 1), 180);
  const from = daysBack(n - 1);
  const fromDate = new Date(Date.now() - n * DAY);
  const [act, reg, gifts] = await Promise.all([
    DailyActivity.aggregate([{ $match: { day: { $gte: from } } }, { $group: { _id: '$day', n: { $sum: 1 } } }]),
    User.aggregate([{ $match: { createdAt: { $gte: fromDate } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+04:00' } }, n: { $sum: 1 } } }]),
    Transaction.aggregate([
      { $match: { type: { $in: ['gift', 'user_gift', 'clan_gift'] }, createdAt: { $gte: fromDate } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+04:00' } }, n: { $sum: 1 }, amount: { $sum: '$amount' } } },
    ]),
  ]);
  const m = (rows) => new Map(rows.map((r) => [r._id, r]));
  const A = m(act); const R = m(reg); const G = m(gifts);
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = daysBack(i);
    out.push({ day: d, dau: A.get(d) ? A.get(d).n : 0, registrations: R.get(d) ? R.get(d).n : 0, gifts: G.get(d) ? G.get(d).n : 0, giftAmount: G.get(d) ? G.get(d).amount : 0 });
  }
  return out;
}

module.exports = { track, overview, daily, retention };
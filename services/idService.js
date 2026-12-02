// Görünən ID-lər: istifadəçi "U" + 7 simvol (məs: U7KQ2M9A). Klan ID-si clanService.ensurePublicId-dədir ("K" + 6)
const crypto = require('crypto'); // təsadüfi kod
const User = require('../models/User'); // istifadəçi

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O, 1/I çıxarılıb
const genCode = (len) => {
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i += 1) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
};

const USER_ID_RE = /^U[A-Z2-9]{7}$/;
const CLAN_ID_RE = /^K[A-Z2-9]{6}$/;

async function ensureUserPublicId(userId) { // yoxdursa yaradır, varsa qaytarır
  for (let i = 0; i < 5; i += 1) {
    const id = `U${genCode(7)}`;
    try {
      const r = await User.findOneAndUpdate(
        { _id: userId, $or: [{ publicId: { $exists: false } }, { publicId: null }] },
        { $set: { publicId: id } },
        { new: true },
      ).select('publicId').lean();
      if (r) return r.publicId;
      const u = await User.findById(userId).select('publicId').lean(); // artıq var
      return u ? u.publicId : null;
    } catch (e) {
      if (e.code !== 11000) throw e; // təsadüfi təkrar → yenidən
    }
  }
  return null;
}

async function backfillUserIds(batch = 200) { // köhnə istifadəçilər üçün (taymer hissə-hissə işlədir)
  const users = await User.find({ $or: [{ publicId: { $exists: false } }, { publicId: null }] }).select('_id').limit(batch).lean();
  for (const u of users) await ensureUserPublicId(u._id);
  return users.length;
}

module.exports = { USER_ID_RE, CLAN_ID_RE, ensureUserPublicId, backfillUserIds };
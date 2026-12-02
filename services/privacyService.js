// Məxfilik parametrlərinin yoxlanması: kim mesaj yaza / döyüşə çağıra / hədiyyə göndərə bilər
const User = require('../models/User'); // istifadəçi
const Friendship = require('../models/Friendship'); // dostluq
const ApiError = require('../utils/ApiError'); // xəta sinfi

const MESSAGES = {
  privateMessages: 'Bu istifadəçi şəxsi mesaj qəbul etmir',
  battleChallenges: 'Bu istifadəçi döyüş çağırışı qəbul etmir',
  userGifts: 'Bu istifadəçi birbaşa hədiyyə qəbul etmir',
};

const areFriends = async (a, b) => !!(await Friendship.exists({ pairKey: Friendship.makeKey(a, b), status: 'accepted' }));

async function assertAllowed(fromId, targetId, key) { // key: privateMessages | battleChallenges | userGifts
  const target = await User.findById(targetId).select(`settings.${key}`).lean();
  const audience = (target && target.settings && target.settings[key]) || 'everyone'; // köhnə sənədlər: hamı
  if (audience === 'everyone') return;
  if (audience === 'friends' && (await areFriends(fromId, targetId))) return;
  throw new ApiError(403, audience === 'friends' ? `${MESSAGES[key]} (yalnız dostlardan)` : MESSAGES[key]);
}

const settingsOf = (u) => { // default-larla birlikdə
  const s = (u && u.settings) || {};
  return {
    privateMessages: s.privateMessages || 'everyone',
    battleChallenges: s.battleChallenges || 'everyone',
    userGifts: s.userGifts || 'everyone',
    showInSearch: s.showInSearch !== false,
    showGiftCollection: s.showGiftCollection !== false,
    showLocation: s.showLocation !== false, // YENİ: ölkə / şəhər
    showFriends: s.showFriends || 'everyone', // YENİ: dost siyahısı
    showAchievements: s.showAchievements !== false, // YENİ: nailiyyət və medallar
  };
};

async function canSeeAudience(viewerId, ownerId, audience) { // YENİ: "hamı / dostlar / heç kim" parametrinin yoxlanması
  if (String(viewerId) === String(ownerId)) return true;
  if (audience === 'nobody') return false;
  if (audience === 'friends') return areFriends(viewerId, ownerId);
  return true;
}

module.exports = { assertAllowed, areFriends, settingsOf, canSeeAudience };
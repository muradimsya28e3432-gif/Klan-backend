const mongoose = require('mongoose'); // MongoDB modeli yaratmaq üçün

const itemRef = { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', default: null }; // geyindirilmiş mağaza əşyası
const AUDIENCE = ['everyone', 'friends', 'nobody']; // məxfilik seçimləri

const userSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, trim: true, minlength: 3, maxlength: 20, match: /^[\p{L}0-9_]+$/u }, // hərf, rəqəm, _
    usernameLower: { type: String, required: true, unique: true, index: true }, // kiçik hərfli ad
    publicId: { type: String, unique: true, sparse: true, uppercase: true, maxlength: 12 }, // YENİ: görünən ID (məs: U7KQ2M9A), axtarış üçün
    bio: { type: String, trim: true, maxlength: 200, default: '' }, // özün haqqında
    avatarUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i }, // profil şəkli (https)
    city: { type: String, trim: true, maxlength: 30, default: '' }, // şəhər (utils/cities.js siyahısından)
    cityChangedAt: { type: Date, default: null }, // YENİ: şəhərin son dəyişmə vaxtı (şəhər təmsilçiliyi üçün tez-tez dəyişmək olmaz)
    passwordHash: { type: String, required: true, select: false }, // şifrə hash-i
    tokenVersion: { type: Number, default: 0 }, // YENİ: artırılanda bütün köhnə tokenlər etibarsız olur
    role: { type: String, enum: ['user', 'admin'], default: 'user' }, // rol
    balance: { type: Number, default: 0, min: 0, validate: { validator: Number.isInteger, message: 'Balans tam ədəd (qəpik) olmalıdır' } }, // qəpik
    totalGifted: { type: Number, default: 0, min: 0 }, // ümumi atılan hədiyyə (qəpik)
    clan: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null }, // klan
    clanRole: { type: String, enum: ['leader', 'deputy', 'officer', 'member', null], default: null }, // klandakı rol
    clanJoinedAt: { type: Date, default: null }, // klana qoşulma vaxtı
    following: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false, default: [] }, // izlədiklərim
    followersCount: { type: Number, default: 0, min: 0 },
    followingCount: { type: Number, default: 0, min: 0 },
    postsCount: { type: Number, default: 0, min: 0 }, // YENİ: icma paylaşımları
    giftsReceived: { type: Number, default: 0, min: 0 }, // YENİ: alınan hədiyyə sayı (kolleksiya)
    giftsReceivedValue: { type: Number, default: 0, min: 0 }, // YENİ: alınan hədiyyələrin dəyəri (qəpik)
    // ---------- irəliləyiş ----------
    xp: { type: Number, default: 0, min: 0 },
    level: { type: Number, default: 1, min: 1 },
    seasonPoints: { type: Number, default: 0, min: 0 }, // mövsüm xalı
    duelWins: { type: Number, default: 0, min: 0 }, // qalib tərəfi dəstəklədiyi duel sayı
    giftCount: { type: Number, default: 0, min: 0 },
    friendsCount: { type: Number, default: 0, min: 0 },
    // ---------- fərdi rəqabət ----------
    rating: { type: Number, default: 1000 }, // Elo reytinqi
    battleWins: { type: Number, default: 0, min: 0 },
    battleLosses: { type: Number, default: 0, min: 0 },
    battleDraws: { type: Number, default: 0, min: 0 },
    tournamentWins: { type: Number, default: 0, min: 0 },
    // ---------- virtual mağaza ----------
    equipped: {
      avatar: itemRef, // YENİ: mağaza avatarı
      frame: itemRef, // avatar çərçivəsi
      badge: itemRef, // nişan
      nameColor: itemRef, // ad rəngi
      title: itemRef, // titul
      bubble: itemRef, // çat balonu
    },
    // ---------- YENİ: parametrlər (məxfilik) ----------
    settings: {
      privateMessages: { type: String, enum: AUDIENCE, default: 'everyone' }, // kim şəxsi mesaj yaza bilər
      battleChallenges: { type: String, enum: AUDIENCE, default: 'everyone' }, // kim döyüşə çağıra bilər
      userGifts: { type: String, enum: AUDIENCE, default: 'everyone' }, // kim birbaşa hədiyyə göndərə bilər
      showInSearch: { type: Boolean, default: true }, // ada görə axtarışda görünsün
      showGiftCollection: { type: Boolean, default: true }, // hədiyyə kolleksiyası başqalarına görünsün
    },
    // --------------------------------------
    isBanned: { type: Boolean, default: false },
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);

userSchema.index({ following: 1 }); // "məni kim izləyir"
userSchema.index({ seasonPoints: -1 });
userSchema.index({ xp: -1 });
userSchema.index({ totalGifted: -1 });
userSchema.index({ rating: -1 });
userSchema.index({ battleWins: -1 });
userSchema.index({ clan: 1 });
userSchema.index({ city: 1 }); // YENİ: şəhər reytinqi

userSchema.pre('validate', function (next) {
  if (this.username) this.usernameLower = this.username.toLowerCase();
  next();
});

module.exports = mongoose.model('User', userSchema);
module.exports.AUDIENCE = AUDIENCE;
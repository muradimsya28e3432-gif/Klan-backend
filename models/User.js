const mongoose = require('mongoose'); // MongoDB modeli yaratmaq üçün

const itemRef = { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', default: null }; // geyindirilmiş mağaza əşyası

const userSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, trim: true, minlength: 3, maxlength: 20, match: /^[\p{L}0-9_]+$/u }, // hərf, rəqəm, _
    usernameLower: { type: String, required: true, unique: true, index: true }, // kiçik hərfli ad
    bio: { type: String, trim: true, maxlength: 200, default: '' }, // özün haqqında
    avatarUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i }, // profil şəkli (https)
    passwordHash: { type: String, required: true, select: false }, // şifrə hash-i
    role: { type: String, enum: ['user', 'admin'], default: 'user' }, // rol
    balance: { type: Number, default: 0, min: 0, validate: { validator: Number.isInteger, message: 'Balans tam ədəd (qəpik) olmalıdır' } }, // qəpik
    totalGifted: { type: Number, default: 0, min: 0 }, // ümumi atılan hədiyyə (qəpik)
    clan: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null }, // klan
    clanRole: { type: String, enum: ['leader', 'deputy', 'officer', 'member', null], default: null }, // klandakı rol
    clanJoinedAt: { type: Date, default: null }, // klana qoşulma vaxtı
    following: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false, default: [] }, // izlədiklərim
    followersCount: { type: Number, default: 0, min: 0 },
    followingCount: { type: Number, default: 0, min: 0 },
    // ---------- irəliləyiş ----------
    xp: { type: Number, default: 0, min: 0 },
    level: { type: Number, default: 1, min: 1 },
    seasonPoints: { type: Number, default: 0, min: 0 }, // mövsüm xalı (mövsüm bitəndə sıfırlanır)
    duelWins: { type: Number, default: 0, min: 0 }, // qalib tərəfi dəstəklədiyi duel sayı
    giftCount: { type: Number, default: 0, min: 0 },
    friendsCount: { type: Number, default: 0, min: 0 },
    // ---------- YENİ: fərdi rəqabət ----------
    rating: { type: Number, default: 1000 }, // Elo reytinqi (fərdi döyüşlər). min qoyulmur: köhnə sənədlər save zamanı pozulmasın
    battleWins: { type: Number, default: 0, min: 0 }, // fərdi döyüş qələbələri
    battleLosses: { type: Number, default: 0, min: 0 },
    battleDraws: { type: Number, default: 0, min: 0 },
    tournamentWins: { type: Number, default: 0, min: 0 }, // qazanılmış turnirlər
    // ---------- YENİ: virtual mağaza ----------
    equipped: { // geyindirilmiş kosmetika
      frame: itemRef, // avatar çərçivəsi
      badge: itemRef, // nişan
      nameColor: itemRef, // ad rəngi
      title: itemRef, // titul
      bubble: itemRef, // çat balonu
    },
    // --------------------------------------
    isBanned: { type: Boolean, default: false },
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);

userSchema.index({ following: 1 }); // "məni kim izləyir"
userSchema.index({ seasonPoints: -1 }); // mövsüm liderbordu
userSchema.index({ xp: -1 }); // səviyyə liderbordu
userSchema.index({ totalGifted: -1 }); // hədiyyə liderbordu
userSchema.index({ rating: -1 }); // YENİ: reytinq liderbordu
userSchema.index({ battleWins: -1 }); // YENİ: döyüş liderbordu
userSchema.index({ clan: 1 }); // klan üzvləri

userSchema.pre('validate', function (next) {
  if (this.username) this.usernameLower = this.username.toLowerCase();
  next();
});

module.exports = mongoose.model('User', userSchema);
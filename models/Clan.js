const mongoose = require('mongoose'); // mongoose

const trophySchema = new mongoose.Schema({ // kubok (mövsüm və ya turnir)
  kind: { type: String, enum: ['season', 'tournament'], default: 'season' }, // YENİ: köhnə kuboklarda yoxdur = season
  season: Number, // mövsüm nömrəsi (season üçün)
  tournament: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament' }, // YENİ: turnir (tournament üçün)
  place: Number,
  name: String,
  earnedAt: Date,
}, { _id: false });

const clanSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 24, match: /^[\p{L}0-9_ ]+$/u },
    nameLower: { type: String, required: true, unique: true, index: true },
    publicId: { type: String, unique: true, sparse: true, uppercase: true, maxlength: 12 },
    leader: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    memberCount: { type: Number, default: 1, min: 0 },
    points: { type: Number, default: 0, min: 0 }, // mövsüm xalı
    totalPoints: { type: Number, default: 0, min: 0 }, // bütün zamanların xalı (səviyyə)
    rating: { type: Number, default: 1000 }, // YENİ: klan Elo reytinqi (klan qarşılaşmaları)

    // ---------- profil ----------
    description: { type: String, trim: true, maxlength: 200, default: '' },
    rules: { type: String, trim: true, maxlength: 1000, default: '' },
    logoUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i },
    coverUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i },
    joinPolicy: { type: String, enum: ['open', 'request', 'closed'], default: 'request' },
    minLevel: { type: Number, default: 1, min: 1, max: 100 },
    inviteCode: { type: String, unique: true, sparse: true, maxlength: 12 },
    inviteExpiresAt: { type: Date },

    // ---------- statistika və uğurlar ----------
    wins: { type: Number, default: 0, min: 0 },
    losses: { type: Number, default: 0, min: 0 },
    draws: { type: Number, default: 0, min: 0 },
    achievements: { type: [String], default: [] },
    winStreak: { type: Number, default: 0, min: 0 }, // YENİ: ardıcıl qələbə seriyası
    bestWinStreak: { type: Number, default: 0, min: 0 },
    fundTotal: { type: Number, default: 0, min: 0 }, // YENİ: klan fonduna göndərilən hədiyyələrin dəyəri (qəpik)
    fundGifts: { type: Number, default: 0, min: 0 }, // YENİ: klan fonduna göndərilən hədiyyə sayı
    equipped: { // YENİ: klanın vizual əşyaları (mağazadan)
      frame: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', default: null },
      banner: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', default: null },
      badge: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', default: null },
      color: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', default: null },
    },
    trophies: { type: [trophySchema], default: [] },
  },
  { timestamps: true },
);

clanSchema.index({ points: -1 });
clanSchema.index({ totalPoints: -1 });
clanSchema.index({ rating: -1 }); // YENİ

clanSchema.pre('validate', function (next) {
  if (this.name) this.nameLower = this.name.toLowerCase().replace(/\s+/g, ' ');
  next();
});

module.exports = mongoose.model('Clan', clanSchema);
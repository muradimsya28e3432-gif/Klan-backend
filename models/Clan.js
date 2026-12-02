const mongoose = require('mongoose'); // mongoose

const clanSchema = new mongoose.Schema( // klan sxemi
  {
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 24, match: /^[\p{L}0-9_ ]+$/u }, // klan adı
    nameLower: { type: String, required: true, unique: true, index: true }, // təkrarlanma yoxlaması
    publicId: { type: String, unique: true, sparse: true, uppercase: true, maxlength: 12 }, // unikal görünən ID (məs: K7F3A9C)
    leader: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // lider
    memberCount: { type: Number, default: 1, min: 0 }, // üzv sayı
    points: { type: Number, default: 0, min: 0 }, // mövsüm xalı
    totalPoints: { type: Number, default: 0, min: 0 }, // bütün zamanların xalı (klan səviyyəsi buradan hesablanır)

    // ---------- YENİ: klan profili ----------
    description: { type: String, trim: true, maxlength: 200, default: '' }, // qısa təsvir
    rules: { type: String, trim: true, maxlength: 1000, default: '' }, // klan qaydaları və qəbul şərtləri
    logoUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i }, // loqo (https ünvanı)
    coverUrl: { type: String, trim: true, maxlength: 300, default: '', match: /^(https:\/\/\S+)?$/i }, // üz qabığı (https ünvanı)
    joinPolicy: { type: String, enum: ['open', 'request', 'closed'], default: 'request' }, // open = dərhal, request = müraciətlə, closed = yalnız dəvətlə
    minLevel: { type: Number, default: 1, min: 1, max: 100 }, // qəbul şərti: minimum oyunçu səviyyəsi
    inviteCode: { type: String, unique: true, sparse: true, maxlength: 12 }, // dəvət kodu
    inviteExpiresAt: { type: Date }, // dəvət kodunun bitmə vaxtı (yoxdursa müddətsiz)

    // ---------- YENİ: statistika və uğurlar ----------
    wins: { type: Number, default: 0, min: 0 }, // duel qələbələri
    losses: { type: Number, default: 0, min: 0 }, // məğlubiyyətlər
    draws: { type: Number, default: 0, min: 0 }, // bərabərliklər
    achievements: { type: [String], default: [] }, // açılmış nailiyyət kodları
    trophies: [{ _id: false, season: Number, place: Number, name: String, earnedAt: Date }], // mövsüm kubokları
  },
  { timestamps: true },
);

clanSchema.index({ points: -1 }); // klan liderbordu
clanSchema.index({ totalPoints: -1 }); // ümumi reytinq

clanSchema.pre('validate', function (next) { // yoxlamadan əvvəl
  if (this.name) this.nameLower = this.name.toLowerCase().replace(/\s+/g, ' '); // təmizləmə
  next();
});

module.exports = mongoose.model('Clan', clanSchema); // modeli verir
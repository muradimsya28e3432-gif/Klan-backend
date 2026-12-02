// Azərbaycan şəhər və rayonları: profil şəhəri və şəhər reytinqi üçün
const CITIES = [
  'Bakı', 'Gəncə', 'Sumqayıt', 'Mingəçevir', 'Şirvan', 'Naxçıvan', 'Lənkəran', 'Şəki', 'Yevlax', 'Xankəndi', 'Şuşa', 'Naftalan',
  'Abşeron', 'Ağcabədi', 'Ağdam', 'Ağdaş', 'Ağdərə', 'Ağstafa', 'Ağsu', 'Astara', 'Babək', 'Balakən', 'Beyləqan', 'Bərdə',
  'Biləsuvar', 'Cəbrayıl', 'Cəlilabad', 'Culfa', 'Daşkəsən', 'Füzuli', 'Gədəbəy', 'Goranboy', 'Göyçay', 'Göygöl', 'Hacıqabul',
  'İmişli', 'İsmayıllı', 'Kəlbəcər', 'Kəngərli', 'Kürdəmir', 'Laçın', 'Lerik', 'Masallı', 'Neftçala', 'Oğuz', 'Ordubad',
  'Qax', 'Qazax', 'Qəbələ', 'Qobustan', 'Quba', 'Qubadlı', 'Qusar', 'Saatlı', 'Sabirabad', 'Sədərək', 'Salyan', 'Samux',
  'Siyəzən', 'Şabran', 'Şahbuz', 'Şamaxı', 'Şəmkir', 'Şərur', 'Tərtər', 'Tovuz', 'Ucar', 'Xaçmaz', 'Xızı', 'Xocalı',
  'Xocavənd', 'Yardımlı', 'Zaqatala', 'Zəngilan', 'Zərdab',
];

const normalize = (s) => String(s || '').trim().toLocaleLowerCase('az').replace(/\s+/g, ' ');
const BY_KEY = new Map(CITIES.map((c) => [normalize(c), c]));
const canonical = (s) => BY_KEY.get(normalize(s)) || null; // "baki" yox, "bakı" → "Bakı"

module.exports = { CITIES, normalize, canonical };
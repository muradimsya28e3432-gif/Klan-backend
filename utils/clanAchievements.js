// Klan nailiyyətləri: test(clan) true qaytaranda açılır (clan.level hesablanmış səviyyədir)
const CLAN_ACHIEVEMENTS = [
  { code: 'members_5', name: 'Kiçik dəstə', description: '5 üzvə çat', test: (c) => c.memberCount >= 5 },
  { code: 'members_25', name: 'Böyük ailə', description: '25 üzvə çat', test: (c) => c.memberCount >= 25 },
  { code: 'members_100', name: 'Ordu', description: '100 üzvə çat', test: (c) => c.memberCount >= 100 },
  { code: 'level_3', name: 'Yüksəliş', description: 'Klan 3-cü səviyyəyə çatsın', test: (c) => c.level >= 3 },
  { code: 'level_5', name: 'Güclü klan', description: 'Klan 5-ci səviyyəyə çatsın', test: (c) => c.level >= 5 },
  { code: 'level_10', name: 'Əfsanəvi klan', description: 'Klan 10-cu səviyyəyə çatsın', test: (c) => c.level >= 10 },
  { code: 'first_win', name: 'İlk qələbə', description: 'Dueldə ilk qələbəni qazan', test: (c) => c.wins >= 1 },
  { code: 'wins_10', name: 'Qalib klan', description: '10 duel qələbəsi', test: (c) => c.wins >= 10 },
  { code: 'wins_50', name: 'Dayanmaz', description: '50 duel qələbəsi', test: (c) => c.wins >= 50 },
  { code: 'points_10000', name: 'Xəzinə', description: 'Cəmi 100 AZN dəyərində xal topla', test: (c) => c.totalPoints >= 10000 },
  { code: 'points_100000', name: 'Böyük xəzinə', description: 'Cəmi 1000 AZN dəyərində xal topla', test: (c) => c.totalPoints >= 100000 },
  { code: 'season_podium', name: 'Podium', description: 'Mövsümü ilk 3-də bitir', test: (c) => (c.trophies || []).length >= 1 },
  { code: 'season_champion', name: 'Mövsüm çempionu', description: 'Mövsümü 1-ci yerdə bitir', test: (c) => (c.trophies || []).some((t) => t.place === 1) },
];

module.exports = { CLAN_ACHIEVEMENTS };
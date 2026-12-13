/**
 * ============================================================================
 * js/legacy-catalog.js
 * 기존 35종 차량 데이터베이스 · 스킬 · 프로필/기록판 · 업그레이드/튜닝 ·
 * 일일 미션 · 부활 · Web Audio 2D 효과음
 *
 * 적용된 클린코드 & 디자인 패턴:
 * - Factory Helper (defineLegacyCar): 35종 차량 정의 보일러플레이트 최소화 (DRY)
 * - Persistent Store Helpers: localStorage 안전 읽기/쓰기
 * ============================================================================
 */

// ----------------------------------------------------------------------------
// 1. 기존 차량 데이터베이스 (35종) & 고유 특수 스킬
// ----------------------------------------------------------------------------
function defineLegacyCar(id, name, price, color, maxSpeed, accel, lives, perkText, icon, coinBonus, coinMultiplier, extra = {}) {
  return { id, name, price, color, maxSpeed, accel, lives, perkText, icon, coinBonus, coinMultiplier, hasMagnet: false, ...extra };
}

const CAR_DATABASE = [
  defineLegacyCar('compact', '기본 경차', 0, '#ef4444', 210, 70, 3, '코인 +1 · 코인 획득 +3%', 'fa-car-side', 1, 1.03),
  defineLegacyCar('sedan', '시티 세단', 20, '#3b82f6', 225, 80, 3, '코인 +2 · 코인 획득 +5%', 'fa-car', 2, 1.05),
  defineLegacyCar('suv', '로드 SUV', 40, '#10b981', 235, 75, 4, '코인 +2.5 · 코인 획득 +8% · 체력 +1', 'fa-truck-monster', 2.5, 1.08),
  defineLegacyCar('sports', '노란 스포츠카', 70, '#f59e0b', 245, 100, 3, '코인 +3 · 코인 획득 +10%', 'fa-car-burst', 3, 1.10),
  defineLegacyCar('police', '순찰 경찰차', 100, '#38bdf8', 250, 90, 3, '코인 +3.5 · 코인 획득 +12%', 'fa-shield-halved', 3.5, 1.12),
  defineLegacyCar('taxi', '옐로우 택시', 130, '#eab308', 255, 85, 3, '코인 +4 · 코인 획득 +13.5%', 'fa-taxi', 4, 1.135),
  defineLegacyCar('supercar', '빨간 슈퍼카', 180, '#dc2626', 260, 115, 3, '코인 +4.5 · 코인 획득 +14%', 'fa-gauge-high', 4.5, 1.14),
  defineLegacyCar('ktx', 'KTX 하이퍼카', 250, '#0284c7', 265, 130, 3, '코인 +5 · 코인 획득 +15.5%', 'fa-train-subway', 5, 1.155),
  defineLegacyCar('cybertruck', '사이버 트럭', 350, '#94a3b8', 275, 95, 5, '코인 +5.5 · 코인 획득 +15% · 장갑 강화 (체력 +2)', 'fa-truck-pickup', 5.5, 1.15),
  defineLegacyCar('phantom', '황금 롤스로이스', 500, '#fbbf24', 275, 120, 4, '코인 +6 · 코인 2배 획득 + 자석', 'fa-crown', 6, 2, { hasMagnet: true }),
  defineLegacyCar('ioniq5', '전기차 아이오닉 5', 650, '#38bdf8', 300, 108, 3, '코인 +6.5 · 코인 획득 +18% · 전기차', 'fa-car-side', 6.5, 1.18, { isElectric: true, energyUse: 0.23 }),
  defineLegacyCar('ev6', '전기차 EV6', 780, '#a78bfa', 335, 120, 3, '코인 +7 · 코인 획득 +19% · 전기차', 'fa-car', 7, 1.19, { isElectric: true, energyUse: 0.25 }),
  defineLegacyCar('model3', '전기차 모델 3', 950, '#f8fafc', 350, 132, 4, '코인 +9 · 코인 획득량 1.5배 · 전기차', 'fa-bolt', 9, 1.5, { isElectric: true, energyUse: 0.27 }),
  defineLegacyCar('ev_ioniq6', '전기차 아이오닉 6', 1100, '#67e8f9', 365, 138, 4, '코인 +9.5 · 코인 획득 +22% · 전기차', 'fa-bolt', 9.5, 1.22, { isElectric: true, energyUse: 0.26 }),
  defineLegacyCar('ev_tesla_model_s', '전기차 테슬라 모델 S', 1300, '#f87171', 380, 150, 4, '코인 +10 · 코인 획득 +25% · 전기차', 'fa-car-side', 10, 1.25, { isElectric: true, energyUse: 0.28 }),
  defineLegacyCar('ev_porsche_taycan', '전기차 포르쉐 타이칸', 1600, '#c4b5fd', 395, 165, 5, '코인 +11 · 코인 획득 +30% · 전기차', 'fa-bolt', 11, 1.30, { isElectric: true, energyUse: 0.30 }),
  defineLegacyCar('ev9', '전기차 기아 EV9', 1750, '#60a5fa', 405, 142, 6, '코인 +11.5 · 코인 획득 +28% · 전기차 · 체력 +3', 'fa-car-side', 11.5, 1.28, { isElectric: true, energyUse: 0.29 }),
  defineLegacyCar('kona_electric', '전기차 코나 일렉트릭', 1850, '#34d399', 390, 148, 5, '코인 +11 · 코인 획득 +27% · 전기차', 'fa-car', 11, 1.27, { isElectric: true, energyUse: 0.22 }),
  defineLegacyCar('tesla_model_y', '전기차 테슬라 모델 Y', 2100, '#fca5a5', 420, 160, 5, '코인 +12 · 코인 획득 +32% · 전기차', 'fa-bolt', 12, 1.32, { isElectric: true, energyUse: 0.27 }),
  defineLegacyCar('byd_seal', '전기차 BYD 씰', 2300, '#fcd34d', 435, 168, 5, '코인 +13 · 코인 획득 +35% · 전기차', 'fa-bolt', 13, 1.35, { isElectric: true, energyUse: 0.28 }),
  defineLegacyCar('ultra_premium', '울트라 프리미엄카', 1000, '#f0abfc', 400, 145, 5, '코인 +10 · 코인 획득 +20% · 최대 운행거리 3,000km', 'fa-gem', 10, 1.20, { isElectric: true, energyUse: 100 / 3000, rangeKm: 3000 }),
  defineLegacyCar('hyper_racer', '하이퍼 레이싱카', 1200, '#fb7185', 375, 150, 5, '코인 +9.5 · 코인 획득 +22%', 'fa-flag-checkered', 9.5, 1.22),
  defineLegacyCar('ultra_super_high', '울트라 슈퍼 하이스카', 1500, '#facc15', 450, 170, 6, '코인 +12 · 코인 획득 +25%', 'fa-crown', 12, 1.25),
  defineLegacyCar('long_range_tourer', '장거리 하이브리드 투어러', 2800, '#22d3ee', 430, 165, 6, '코인 +14 · 코인 획득 +40% · 최대 주행거리 5,000km', 'fa-car-side', 14, 1.40, { rangeKm: 5000 }),
  defineLegacyCar('royal_hyper_gt', '로열 하이퍼 GT', 5000, '#fbbf24', 470, 185, 7, '코인 +16 · 코인 획득 +45% · 내구도 강화', 'fa-crown', 16, 1.45),
  defineLegacyCar('aurora_electric_x', '오로라 일렉트릭 X', 7500, '#67e8f9', 490, 195, 7, '코인 +18 · 코인 획득 +50% · 전기차 고효율', 'fa-bolt', 18, 1.50, { isElectric: true, energyUse: 0.20 }),
  defineLegacyCar('infinity_tourer_5000', '인피니티 그랜드 투어러', 10000, '#c084fc', 500, 200, 8, '코인 +20 · 코인 획득 +60% · 최대 주행거리 5,000km', 'fa-gem', 20, 1.60, { isElectric: true, energyUse: 100 / 5000, rangeKm: 5000 }),
  defineLegacyCar('nebula_gt_12500', '네뷸라 GT', 12500, '#818cf8', 510, 210, 8, '코인 +22 · 코인 획득 +65% · 고성능 스포츠', 'fa-gauge-high', 22, 1.65),
  defineLegacyCar('titan_electric_15000', '타이탄 일렉트릭', 15000, '#22d3ee', 520, 220, 8, '코인 +24 · 코인 획득 +70% · 전기차 고효율', 'fa-bolt', 24, 1.70, { isElectric: true, energyUse: 0.18 }),
  defineLegacyCar('phantom_luxury_17500', '팬텀 럭셔리 리무진', 17500, '#e5e7eb', 525, 205, 10, '코인 +26 · 코인 획득 +75% · 내구도 강화', 'fa-crown', 26, 1.75),
  defineLegacyCar('vortex_hyper_20000', '보텍스 하이퍼카', 20000, '#fb7185', 540, 235, 8, '코인 +28 · 코인 획득 +80% · 초고속 가속', 'fa-flag-checkered', 28, 1.80),
  defineLegacyCar('solar_grand_tourer_22500', '솔라 그랜드 투어러', 22500, '#fbbf24', 545, 220, 9, '코인 +30 · 코인 획득 +85% · 최대 주행거리 6,000km', 'fa-sun', 30, 1.85, { isElectric: true, energyUse: 100 / 6000, rangeKm: 6000 }),
  defineLegacyCar('eclipse_x_25000', '이클립스 X', 25000, '#c084fc', 555, 245, 9, '코인 +32 · 코인 획득 +90% · 하이퍼 가속', 'fa-meteor', 32, 1.90),
  defineLegacyCar('zenith_electric_27500', '제니스 일렉트릭 Z', 27500, '#6ee7b7', 570, 250, 10, '코인 +35 · 코인 획득 +95% · 전기차 · 최대 주행거리 6,500km', 'fa-bolt', 35, 1.95, { isElectric: true, energyUse: 100 / 6500, rangeKm: 6500 }),
  defineLegacyCar('apex_ultimate_30000', '에이펙스 얼티밋', 30000, '#f472b6', 590, 270, 11, '코인 +40 · 코인 획득 2배 · 최대 주행거리 7,000km', 'fa-trophy', 40, 2.00, { isElectric: true, energyUse: 100 / 7000, rangeKm: 7000 })
];

const CAR_SKILL_DEFINITIONS = {
  acceleration: { name: '스포츠 가속', description: '가속 및 순간 부스터 반응 +20%', icon: '⚡' },
  efficiency: { name: '전기 절약', description: '연료/배터리 소모량 20% 감소', icon: '🔋' },
  armor: { name: '강화 차체', description: '20초마다 충돌 피해 1회 방어', icon: '🛡️' },
  standard: { name: '기본 주행', description: '추가 특수 스킬 없음', icon: '🚘' }
};

function getCarSkillType(car) {
  if (['suv', 'cybertruck', 'ev9', 'k_suv', 'k_truck', 'k_bus'].includes(car.id)) return 'armor';
  if (car.isElectric) return 'efficiency';
  if (['sports', 'supercar', 'hyper_racer', 'ultra_super_high', 'k_gt', 'k_supercar', 'k_hypercar', 'k_valkyrie', 'k_droptail'].includes(car.id)) return 'acceleration';
  return 'standard';
}

function getCarSkill(car) {
  return CAR_SKILL_DEFINITIONS[getCarSkillType(car)] || CAR_SKILL_DEFINITIONS.standard;
}

CAR_DATABASE.sort((a, b) => b.maxSpeed - a.maxSpeed);

// ----------------------------------------------------------------------------
// 2. 플레이어 프로필 · 주행기록판 · 업적 · 칭호 · 월별 통계
// ----------------------------------------------------------------------------
let selectedRouteIndex = 0;
let totalCoins = parseInt(localStorage.getItem('highway_coins_pc') || '0', 10);
let playerXP = Math.max(0, parseInt(localStorage.getItem('highway_xp') || '0', 10) || 0);
let playerXPKmRemainder = Math.max(0, Number(localStorage.getItem('highway_xp_km_remainder') || '0') || 0);

let achievements = [];
try {
  const saved = JSON.parse(localStorage.getItem('highway_achievements') || '[]');
  achievements = Array.isArray(saved) ? saved : [];
} catch {}
let equippedDriverTitle = localStorage.getItem('highway_equipped_title') || '';

let records = [];
try {
  const saved = JSON.parse(localStorage.getItem('highway_records') || '[]');
  records = Array.isArray(saved) ? saved : [];
} catch {}

function saveProfile() {
  localStorage.setItem('highway_xp', String(Math.max(0, Number(playerXP) || 0)));
  localStorage.setItem('highway_xp_km_remainder', String(Math.max(0, Number(playerXPKmRemainder) || 0)));
  localStorage.setItem('highway_achievements', JSON.stringify(achievements));
  localStorage.setItem('highway_records', JSON.stringify(records));
}

function getPlayerLevel() {
  return Math.floor(Math.max(0, Number(playerXP) || 0) / 100) + 1;
}

function updatePlayerLevelUI() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('recordTotalRuns', `${records.length}회`);

  const totalDistance = records.reduce((sum, r) => sum + Math.max(0, Number(r.distance) || 0), 0);
  const longestDistance = records.reduce((max, r) => Math.max(max, Math.max(0, Number(r.distance) || 0)), 0);
  const uniqueRoutes = new Set(records.map((r) => String(r.route || '').trim()).filter(Boolean)).size;
  set('recordTotalDistance', `${Math.round(totalDistance).toLocaleString()} km`);
  set('recordLongestDistance', `${Math.round(longestDistance).toLocaleString()} km`);
  set('recordUniqueRoutes', `${uniqueRoutes}개`);

  const ranks = [
    { name: '초보 운전자', target: 1 },
    { name: '일반 운전자', target: 5 },
    { name: '숙련 운전자', target: 15 },
    { name: '베테랑 운전자', target: 30 },
    { name: '프로 드라이버', target: 60 },
    { name: '전설의 드라이버', target: 100 }
  ];
  const rankIndex = ranks.reduce((idx, rank, i) => (records.length >= rank.target ? i : idx), 0);
  const currentRank = ranks[rankIndex];
  const nextRank = ranks[rankIndex + 1];
  set('recordDriverRank', currentRank.name);
  const progressEl = document.getElementById('recordRankProgress');
  if (nextRank) {
    const progress = Math.max(0, Math.min(100, ((records.length - currentRank.target) / (nextRank.target - currentRank.target)) * 100));
    set('recordNextRank', `${nextRank.target - records.length}회 더 완주`);
    if (progressEl) progressEl.style.width = `${progress}%`;
  } else {
    set('recordNextRank', '최고 등급 달성!');
    if (progressEl) progressEl.style.width = '100%';
  }
}

const DRIVING_ACHIEVEMENTS = [
  { id: 'first_finish', title: '첫 출발', icon: '🚦', desc: '노선 1회 완주', test: (m) => m.runs >= 1 },
  { id: 'five_finishes', title: '꾸준한 운전자', icon: '🚗', desc: '노선 5회 완주', test: (m) => m.runs >= 5 },
  { id: 'twenty_finishes', title: '완주 전문가', icon: '🏁', desc: '노선 20회 완주', test: (m) => m.runs >= 20 },
  { id: 'distance_1000', title: '장거리 운전자', icon: '🛣️', desc: '누적 주행거리 1,000km 달성', test: (m) => m.distance >= 1000 },
  { id: 'distance_5000', title: '대륙 횡단자', icon: '🌍', desc: '누적 주행거리 5,000km 달성', test: (m) => m.distance >= 5000 },
  { id: 'distance_20000', title: '도로의 전설', icon: '👑', desc: '누적 주행거리 20,000km 달성', test: (m) => m.distance >= 20000 },
  { id: 'route_collector', title: '노선 수집가', icon: '🗺️', desc: '서로 다른 노선 10개 완주', test: (m) => m.uniqueRoutes >= 10 }
];

const DRIVER_TITLES = [
  { id: 'rookie', name: '초보 운전자', icon: '🚘', desc: '첫 노선 완주', test: (m) => m.runs >= 1 },
  { id: 'regular', name: '도로의 단골', icon: '🛣️', desc: '노선 5회 완주', test: (m) => m.runs >= 5 },
  { id: 'expert', name: '숙련된 베테랑', icon: '⭐', desc: '노선 20회 완주', test: (m) => m.runs >= 20 },
  { id: 'tourist', name: '전국 일주 전문가', icon: '🗺️', desc: '서로 다른 노선 10개 완주', test: (m) => m.uniqueRoutes >= 10 },
  { id: 'longhaul', name: '장거리의 지배자', icon: '🌍', desc: '누적 5,000km 주행', test: (m) => m.distance >= 5000 },
  { id: 'legend', name: '전설의 드라이버', icon: '👑', desc: '누적 20,000km 주행', test: (m) => m.distance >= 20000 }
];

function getDrivingMetrics() {
  return {
    runs: records.length,
    distance: records.reduce((sum, r) => sum + Math.max(0, Number(r.distance) || 0), 0),
    uniqueRoutes: new Set(records.map((r) => String(r.route || '').trim()).filter(Boolean)).size,
    xp: Math.max(0, Number(playerXP) || 0)
  };
}

function refreshDrivingAchievements() {
  const metrics = getDrivingMetrics();
  const unlocked = new Set(achievements);
  DRIVING_ACHIEVEMENTS.forEach((item) => { if (item.test(metrics)) unlocked.add(item.id); });
  if (unlocked.size !== achievements.length) {
    achievements = Array.from(unlocked);
    saveProfile();
  }
}

function renderDrivingAchievements() {
  refreshDrivingAchievements();
  const holder = document.getElementById('recordAchievements');
  const count = document.getElementById('recordAchievementCount');
  if (!holder) return;
  const unlocked = new Set(achievements);
  if (count) count.textContent = `${DRIVING_ACHIEVEMENTS.filter((a) => unlocked.has(a.id)).length} / ${DRIVING_ACHIEVEMENTS.length} 달성`;
  holder.innerHTML = DRIVING_ACHIEVEMENTS.map((a) => {
    const done = unlocked.has(a.id);
    return `<div class="rounded-lg border ${done ? 'border-amber-400/40 bg-amber-400/10' : 'border-slate-700 bg-slate-900/60'} p-2 flex items-center gap-2">
      <div class="text-2xl">${a.icon}</div>
      <div class="min-w-0"><div class="text-sm font-black ${done ? 'text-amber-200' : 'text-slate-300'}">${a.title}</div><div class="text-[11px] text-slate-500">${a.desc}</div></div>
      <div class="ml-auto text-xs font-bold ${done ? 'text-emerald-300' : 'text-slate-600'}">${done ? '달성' : '미달성'}</div>
    </div>`;
  }).join('');
}

function renderDriverTitles() {
  const holder = document.getElementById('recordTitles');
  const equipped = document.getElementById('recordEquippedTitle');
  if (!holder) return;
  const metrics = getDrivingMetrics();
  const earned = DRIVER_TITLES.filter((t) => t.test(metrics));
  const current = earned.find((t) => t.id === equippedDriverTitle) || null;
  if (equipped) equipped.textContent = current ? `${current.icon} ${current.name}` : '칭호 없음';
  if (!current && equippedDriverTitle) {
    equippedDriverTitle = '';
    localStorage.removeItem('highway_equipped_title');
  }
  holder.innerHTML = DRIVER_TITLES.map((t) => {
    const unlocked = t.test(metrics);
    const isEquipped = equippedDriverTitle === t.id && unlocked;
    return `<div class="rounded-lg border ${isEquipped ? 'border-amber-400/50 bg-amber-400/10' : 'border-slate-700 bg-slate-900/60'} p-2">
      <div class="font-bold text-sm ${unlocked ? 'text-amber-200' : 'text-slate-500'}">${t.icon} ${t.name}</div>
      <div class="text-[11px] text-slate-500 mb-2">${t.desc}</div>
      <button type="button" data-driver-title="${t.id}" ${unlocked ? '' : 'disabled'} class="w-full rounded-md px-2 py-1.5 text-xs font-bold ${unlocked ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-slate-800 text-slate-600 cursor-not-allowed'}">${!unlocked ? '잠김' : isEquipped ? '장착 중' : '칭호 장착'}</button>
    </div>`;
  }).join('');
  holder.querySelectorAll('[data-driver-title]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const titleId = btn.getAttribute('data-driver-title');
      const title = DRIVER_TITLES.find((t) => t.id === titleId);
      if (!title || !title.test(getDrivingMetrics())) return;
      equippedDriverTitle = titleId;
      localStorage.setItem('highway_equipped_title', equippedDriverTitle);
      renderDriverTitles();
    });
  });
}

function renderMonthlyDrivingStats() {
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const monthRecords = records.filter((r) => {
      const date = new Date(Number(r.timestamp) || Date.parse(r.date) || 0);
      return Number.isFinite(date.getTime()) && `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` === key;
    });
    months.push({
      label: `${d.getMonth() + 1}월`,
      distance: monthRecords.reduce((sum, r) => sum + Math.max(0, Number(r.distance) || 0), 0),
      runs: monthRecords.length,
      xp: monthRecords.reduce((sum, r) => sum + Math.max(0, Number(r.xp) || 0), 0)
    });
  }
  const current = months[months.length - 1];
  const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
  setText('recordMonthDistance', `${Math.round(current.distance).toLocaleString()} km`);
  setText('recordMonthRuns', `${current.runs}회`);
  const chart = document.getElementById('recordMonthlyChart');
  if (chart) {
    const max = Math.max(1, ...months.map((m) => m.distance));
    chart.innerHTML = months.map((m) => {
      const height = Math.max(5, Math.round((m.distance / max) * 78));
      return `<div class="flex flex-col items-center justify-end h-[112px] min-w-0">
        <div class="text-[9px] text-slate-400 mb-1">${Math.round(m.distance)}km</div>
        <div class="w-full max-w-8 rounded-t-md bg-gradient-to-t from-cyan-700 to-cyan-300" style="height:${height}px"></div>
        <div class="text-[10px] text-slate-400 mt-1">${m.label}</div>
      </div>`;
    }).join('');
  }
}

function renderDrivingRecords() {
  const holder = document.getElementById('drivingRecordsList');
  if (!holder) return;
  updatePlayerLevelUI();
  renderDrivingAchievements();
  renderDriverTitles();
  renderMonthlyDrivingStats();
  if (!records.length) {
    holder.innerHTML = '<p class="text-center text-sm text-slate-400 py-6">아직 완주 기록이 없습니다. 노선을 완주해 첫 기록을 만들어 보세요!</p>';
    return;
  }
  holder.innerHTML = records.slice().sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).map((r, i) => `
    <div class="rounded-xl border border-slate-700 bg-slate-800/80 p-3 flex items-center justify-between gap-3">
      <div class="min-w-0"><div class="font-black text-white">${i + 1}. ${String(r.route || '알 수 없는 노선').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</div><div class="text-xs text-slate-400 mt-1">${r.date || '날짜 정보 없음'} · ${r.distance || 0}km</div></div>
      <div class="text-right shrink-0"><div class="font-black text-emerald-300">${r.time || '기록 없음'}</div></div>
    </div>`).join('');
}

function awardDrivingDistanceXP() {
  // 레벨/경험치 시스템 제거됨
}

function saveDrivingRecord() {
  const route = ROUTE_DATA[selectedRouteIndex];
  records.push({
    route: route?.title || '완주 노선',
    carId: equippedCarId || '',
    time: timerDisplay?.textContent || '00:00.00',
    distance: Math.round(Number(route?.totalDist) || currentDistance || 0),
    timestamp: Date.now(),
    date: new Date().toLocaleString('ko-KR')
  });
  if (records.length > 100) records = records.slice(-100);
  saveProfile();
  refreshDrivingAchievements();
  updatePlayerLevelUI();
}

function setupDrivingRecordsUI() {
  const modal = document.getElementById('drivingRecordsModal');
  document.getElementById('openDrivingRecordsBtn')?.addEventListener('click', () => {
    renderDrivingRecords();
    modal?.classList.remove('hidden');
    modal?.classList.add('flex');
  });
  const close = () => { modal?.classList.add('hidden'); modal?.classList.remove('flex'); };
  document.getElementById('closeDrivingRecordsBtn')?.addEventListener('click', close);
  modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });
  updatePlayerLevelUI();
}
setupDrivingRecordsUI();

// ----------------------------------------------------------------------------
// 3. 보유 차량 · 연료 · 업그레이드 · 튜닝 · 일일 미션 · 2D 오디오
// ----------------------------------------------------------------------------
let unlockedCars = JSON.parse(localStorage.getItem('highway_unlocked_pc') || '["compact"]');
let equippedCarId = localStorage.getItem('highway_equipped_pc') || 'compact';
let fuelLevel = Math.max(0, Math.min(100, Number(localStorage.getItem('highway_fuel_pc') ?? 100)));
let fuelPacks = Math.max(0, parseInt(localStorage.getItem('highway_fuel_packs_pc') || '0', 10));
let carUpgradeLevels = {};
try { carUpgradeLevels = JSON.parse(localStorage.getItem('highway_car_upgrades_pc') || '{}') || {}; } catch {}
let armorSkillCooldown = 0;

const UPGRADE_COSTS = [100, 150, 200];
const UPGRADE_SPEED_BONUS = 15;
const UPGRADE_ACCEL_BONUS = 12;
const UPGRADE_EFFICIENCY_BONUS = 0.08;

function getCarUpgradeLevel(carId = equippedCarId) {
  return Math.max(0, Math.min(3, Number(carUpgradeLevels[carId] || 0)));
}

const CAR_TUNING_STORAGE_KEY = 'highway_car_tuning_v1';
let carTuningLevels = {};
try { carTuningLevels = JSON.parse(localStorage.getItem(CAR_TUNING_STORAGE_KEY) || '{}') || {}; } catch {}
const TUNING_TYPES = [
  { id: 'speed', name: '최고속도 튜닝', icon: '🏎️', description: '최고속도 증가', costs: [200, 400, 700, 1100, 1600] },
  { id: 'accel', name: '가속력 튜닝', icon: '⚡', description: '가속 성능 증가', costs: [200, 400, 700, 1100, 1600] },
  { id: 'efficiency', name: '연료 효율 튜닝', icon: '⛽', description: '연료/배터리 소모 감소', costs: [250, 450, 750, 1200, 1700] }
];
function getCarTuningLevel(carId, typeId) {
  return Math.max(0, Math.min(5, Number(carTuningLevels[carId]?.[typeId] || 0)));
}
function saveCarTuning() {
  localStorage.setItem(CAR_TUNING_STORAGE_KEY, JSON.stringify(carTuningLevels));
}

function getCarUpgradeStats(car) {
  const level = getCarUpgradeLevel(car.id);
  const tuneSpeed = getCarTuningLevel(car.id, 'speed');
  const tuneAccel = getCarTuningLevel(car.id, 'accel');
  const tuneEfficiency = getCarTuningLevel(car.id, 'efficiency');
  return {
    level,
    maxSpeed: car.maxSpeed + level * UPGRADE_SPEED_BONUS + tuneSpeed * 6,
    accel: car.accel + level * UPGRADE_ACCEL_BONUS + tuneAccel * 4,
    fuelEfficiency: Math.min(0.45, level * UPGRADE_EFFICIENCY_BONUS + tuneEfficiency * 0.02)
  };
}

function saveUserData() {
  localStorage.setItem('highway_coins_pc', totalCoins.toString());
  localStorage.setItem('highway_unlocked_pc', JSON.stringify(unlockedCars));
  localStorage.setItem('highway_equipped_pc', equippedCarId);
  localStorage.setItem('highway_fuel_pc', String(fuelLevel));
  localStorage.setItem('highway_fuel_packs_pc', String(fuelPacks));
  localStorage.setItem('highway_car_upgrades_pc', JSON.stringify(carUpgradeLevels));
  saveCarTuning();
  if (typeof updateCoinsUI === 'function') updateCoinsUI();
  if (typeof updateFuelUI === 'function') updateFuelUI();
}

const REVIVE_COST = 100;
const REVIVE_DAILY_KEY = 'highway_revive_used_date_pc';
function getLocalDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const DAILY_MISSION_STORAGE_KEY = 'highway_daily_missions_v1';
const DAILY_MISSION_DIFFICULTIES = [
  { id: 'easy', title: '쉬움', color: 'emerald', missions: [
    { id: 'easy_coins', metric: 'coins', title: '동전 줍기', desc: '주행 중 코인 10개 획득', goal: 10, reward: 50, icon: '🪙' },
    { id: 'easy_distance', metric: 'distance', title: '가벼운 드라이브', desc: '오늘 누적 20km 주행', goal: 20, reward: 75, icon: '🚗' }
  ]},
  { id: 'normal', title: '보통', color: 'sky', missions: [
    { id: 'normal_coins', metric: 'coins', title: '알뜰한 운전자', desc: '주행 중 코인 40개 획득', goal: 40, reward: 120, icon: '💰' },
    { id: 'normal_victory', metric: 'victory', title: '첫 완주', desc: '노선 1회 완주하기', goal: 1, reward: 180, icon: '🏁' }
  ]},
  { id: 'hard', title: '어려움', color: 'orange', missions: [
    { id: 'hard_distance', metric: 'distance', title: '전국 일주 도전', desc: '오늘 누적 100km 주행', goal: 100, reward: 300, icon: '🛣️' },
    { id: 'hard_victory', metric: 'victory', title: '베테랑 드라이버', desc: '노선 2회 완주하기', goal: 2, reward: 350, icon: '🏆' }
  ]},
  { id: 'extreme', title: '완전 어려움', color: 'rose', missions: [
    { id: 'extreme_coins', metric: 'coins', title: '코인 마스터', desc: '주행 중 코인 150개 획득', goal: 150, reward: 700, icon: '👑' },
    { id: 'extreme_distance', metric: 'distance', title: '초장거리 레전드', desc: '오늘 누적 250km 주행', goal: 250, reward: 900, icon: '🔥' }
  ]}
];
const DAILY_MISSION_DEFINITIONS = DAILY_MISSION_DIFFICULTIES.flatMap((level) => level.missions);

function loadDailyMissionState() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(DAILY_MISSION_STORAGE_KEY) || 'null'); } catch {}
  if (!saved || saved.date !== getLocalDateKey()) {
    saved = { date: getLocalDateKey(), progress: { coins: 0, distance: 0, victory: 0 }, claimed: [] };
    localStorage.setItem(DAILY_MISSION_STORAGE_KEY, JSON.stringify(saved));
  }
  if (!saved.progress) saved.progress = { coins: 0, distance: 0, victory: 0 };
  if (!Array.isArray(saved.claimed)) saved.claimed = [];
  return saved;
}

let dailyMissionState = loadDailyMissionState();
function saveDailyMissionState() {
  dailyMissionState.date = getLocalDateKey();
  localStorage.setItem(DAILY_MISSION_STORAGE_KEY, JSON.stringify(dailyMissionState));
}
function refreshDailyMissionDate() {
  if (dailyMissionState.date !== getLocalDateKey()) dailyMissionState = loadDailyMissionState();
}

function addDailyMissionProgress(metric, amount) {
  refreshDailyMissionDate();
  if (!['coins', 'distance', 'victory'].includes(metric) || !Number.isFinite(amount) || amount <= 0) return;
  const current = Number(dailyMissionState.progress[metric] || 0);
  const next = current + amount;
  dailyMissionState.progress[metric] = next;
  const displayUnitChanged = metric === 'distance' ? Math.floor(current) !== Math.floor(next) : amount > 0;
  if (displayUnitChanged) {
    saveDailyMissionState();
    renderDailyMissions();
  }
}

function renderDailyMissions() {
  const list = document.getElementById('dailyMissionList');
  if (!list) return;
  refreshDailyMissionDate();
  const levelStyles = {
    easy: 'text-emerald-300 border-emerald-500/30',
    normal: 'text-sky-300 border-sky-500/30',
    hard: 'text-orange-300 border-orange-500/30',
    extreme: 'text-rose-300 border-rose-500/30'
  };
  list.innerHTML = DAILY_MISSION_DIFFICULTIES.map((level) => {
    const cards = level.missions.map((mission) => {
      const value = Math.min(mission.goal, Number(dailyMissionState.progress[mission.metric] || 0));
      const completed = value >= mission.goal;
      const claimed = dailyMissionState.claimed.includes(mission.id);
      const percent = Math.min(100, Math.round((value / mission.goal) * 100));
      const progressText = mission.metric === 'distance' ? `${Math.floor(value)} / ${mission.goal} km` : `${Math.floor(value)} / ${mission.goal}`;
      const button = claimed
        ? '<span class="text-[10px] font-black text-emerald-300">수령 완료</span>'
        : completed
          ? `<button type="button" data-claim-mission="${mission.id}" class="px-2 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-[10px]">보상 받기</button>`
          : '<span class="text-[10px] text-slate-500">진행 중</span>';
      return `<div class="bg-slate-950/80 border ${claimed ? 'border-emerald-500/30' : completed ? 'border-amber-400/60' : 'border-slate-700'} rounded-xl p-2">
        <div class="flex items-center justify-between gap-1"><span class="text-xs font-black text-white">${mission.icon} ${mission.title}</span><span class="text-[10px] font-bold text-amber-300">+${mission.reward} 코인</span></div>
        <div class="text-[10px] text-slate-400 mt-1">${mission.desc}</div>
        <div class="h-1.5 bg-slate-800 rounded-full overflow-hidden mt-2"><div class="h-full ${claimed ? 'bg-emerald-400' : 'bg-amber-400'} rounded-full" style="width:${percent}%"></div></div>
        <div class="flex items-center justify-between mt-1"><span class="text-[10px] text-slate-300">${progressText}</span>${button}</div>
      </div>`;
    }).join('');
    return `<section class="md:col-span-3 mb-1"><div class="text-xs font-black ${levelStyles[level.id]} border-b pb-1 mb-2">${level.title} 난이도</div><div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${cards}</div></section>`;
  }).join('');
}

function claimDailyMission(id) {
  refreshDailyMissionDate();
  const mission = DAILY_MISSION_DEFINITIONS.find((item) => item.id === id);
  if (!mission || dailyMissionState.claimed.includes(id)) return;
  if (Number(dailyMissionState.progress[mission.metric] || 0) < mission.goal) {
    alert('아직 미션을 완료하지 않았습니다!');
    return;
  }
  dailyMissionState.claimed.push(id);
  totalCoins += mission.reward;
  saveDailyMissionState();
  saveUserData();
  renderDailyMissions();
  alert(`${mission.title} 완료! ${mission.reward} 코인을 받았습니다.`);
}

document.getElementById('dailyMissionList')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-claim-mission]');
  if (button) claimDailyMission(button.dataset.claimMission);
});

class SoundEffects {
  constructor() { this.ctx = null; }
  init() {
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    } catch {}
  }
  playCoin() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(987.77, now);
    osc.frequency.setValueAtTime(1318.51, now + 0.08);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
    osc.connect(gain); gain.connect(this.ctx.destination);
    osc.start(now); osc.stop(now + 0.25);
  }
  playCrash() {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(30, this.ctx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.35, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.35);
    osc.connect(gain); gain.connect(this.ctx.destination);
    osc.start(); osc.stop(this.ctx.currentTime + 0.35);
  }
  playCheckpoint() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.setValueAtTime(659.25, now + 0.08);
    osc.frequency.setValueAtTime(783.99, now + 0.16);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
    osc.connect(gain); gain.connect(this.ctx.destination);
    osc.start(now); osc.stop(now + 0.3);
  }
  playVictory() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.12);
      gain.gain.setValueAtTime(0.25, now + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.01, now + i * 0.12 + 0.4);
      osc.connect(gain); gain.connect(this.ctx.destination);
      osc.start(now + i * 0.12); osc.stop(now + i * 0.12 + 0.4);
    });
  }
}
const audio = new SoundEffects();

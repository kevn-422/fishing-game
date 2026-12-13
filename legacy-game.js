/**
 * ============================================================================
 * js/legacy-game.js
 * 기존 2D 고속도로 엔진 · 차고/도감/튜닝/면허시험/시즌/시내버스
 * + window.HighwayBridge 퍼사드 + 2D/3D 뷰 모드 전환 컨트롤러
 *
 * 적용된 클린코드 & 디자인 패턴:
 * - Facade Pattern (window.HighwayBridge): 2D 레거시 상태와 Three.js 3D 엔진 분리
 * - Strategy Pattern (2D / 3D View Mode): 단일 진입점에서 2D 루프 또는 3D 엔진 선택
 * ============================================================================
 */

// ----------------------------------------------------------------------------
// 1. DOM 참조 및 2D 엔진 상태
// ----------------------------------------------------------------------------
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const startOverlay = document.getElementById('startOverlay');
const gameOverOverlay = document.getElementById('gameOverOverlay');
const victoryOverlay = document.getElementById('victoryOverlay');
const routeListContainer = document.getElementById('routeListContainer');
const carDexModal = document.getElementById('carDexModal');
const carDexGrid = document.getElementById('carDexGrid');
const carDexSearch = document.getElementById('carDexSearch');
const carDexFilter = document.getElementById('carDexFilter');

const startBtn = document.getElementById('startBtn');
const restartBtn = document.getElementById('restartBtn');
const changeRouteBtn = document.getElementById('changeRouteBtn');
const victoryRestartBtn = document.getElementById('victoryRestartBtn');
const victoryChangeRouteBtn = document.getElementById('victoryChangeRouteBtn');

const hudCoins = document.getElementById('hudCoins');
const totalBankCoins = document.getElementById('totalBankCoins');
const timerDisplay = document.getElementById('timerDisplay');
const currentRouteTitle = document.getElementById('currentRouteTitle');
const currentSegmentText = document.getElementById('currentSegmentText');
const distRemaining = document.getElementById('distRemaining');
const progressBar = document.getElementById('progressBar');
const checkpointNodes = document.getElementById('checkpointNodes');
const checkpointBanner = document.getElementById('checkpointBanner');
const checkpointBannerText = document.getElementById('checkpointBannerText');
const livesContainer = document.getElementById('livesContainer');

let gameState = 'START';
const REST_STOP_INTERVAL_KM = 100;
let nextRestStopKm = REST_STOP_INTERVAL_KM;
let restStopCoinBonus = 1;
let restStopRoadVisible = false;

let currentDistance = 0;
let lives = 3;
let maxLives = 3;
let sessionCoins = 0;
let startTime = 0;
let elapsedTime = 0;
let timerInterval = null;
let currentWaypointIndex = 0;
let roadOffset = 0;
let lastTime = 0;
let invulnerableTimer = 0;
let collisionCooldownTimer = 0;
let drivingAccidentCount = 0;
let gearMode2D = 'D';

const NUM_LANES = 4;
let laneHeight = 0;
let roadTop = 0;
let roadBottom = 0;

const player = { x: 100, y: 0, width: 70, height: 38, speed: 120, minSpeed: 80, maxSpeed: 210, accel: 70, color: '#ef4444' };
let traffic = [];
let trafficSpawnTimer = 0;
let trafficDensityLevel = 1;
let trafficDensityLabel = '원활';
let coins = [];
let particles = [];
let floatingTexts = [];
const keys = { up: false, down: false, left: false, right: false, boost: false };

function getEquippedCar() {
  return CAR_DATABASE.find((c) => c.id === equippedCarId) || CAR_DATABASE[0];
}

function updateFuelUI() {
  const equipped = getEquippedCar();
  const label = equipped.isElectric ? '배터리' : '연료';
  const bar = document.getElementById('fuelBar');
  const value = document.getElementById('fuelValue');
  const name = document.getElementById('fuelLabel');
  const count = document.getElementById('fuelPackCount');
  if (name) name.textContent = label;
  if (value) value.textContent = `${Math.ceil(fuelLevel)}%`;
  if (bar) {
    bar.style.width = `${fuelLevel}%`;
    bar.className = `h-full rounded-full ${fuelLevel <= 20 ? 'bg-red-500' : fuelLevel <= 45 ? 'bg-amber-400' : 'bg-emerald-400'}`;
  }
  if (count) count.textContent = fuelPacks;
}

function useFuelPack() {
  if (fuelPacks <= 0) { if (gameState !== 'PLAYING') alert('보유한 연료통 / 충전 팩이 없습니다. 보유한 충전 팩이 있다면 F 키로 사용하세요.'); return; }
  if (fuelLevel >= 100) { if (gameState !== 'PLAYING') alert('연료 또는 배터리가 이미 가득 찼습니다.'); return; }
  fuelPacks -= 1;
  fuelLevel = Math.min(100, fuelLevel + 40);
  saveUserData();
  addFloatingText(player.x + 25, player.y - 10, '+40% 충전', '#34d399');
}

function updateReviveButton() {
  const button = document.getElementById('reviveBtn');
  const status = document.getElementById('reviveStatus');
  if (!button || !status) return;
  const usedToday = localStorage.getItem(REVIVE_DAILY_KEY) === getLocalDateKey();
  button.disabled = usedToday || totalCoins < REVIVE_COST;
  button.classList.toggle('opacity-50', button.disabled);
  button.classList.toggle('cursor-not-allowed', button.disabled);
  if (usedToday) {
    button.innerHTML = '<i class="fa-solid fa-calendar-check"></i> 오늘 부활 사용 완료';
    status.textContent = '부활은 매일 한 번만 사용할 수 있습니다. 내일 다시 이용할 수 있어요.';
  } else if (totalCoins < REVIVE_COST) {
    button.innerHTML = '<i class="fa-solid fa-heart-pulse"></i> 부활하기 · 100 코인';
    status.textContent = `코인이 부족합니다. 현재 ${totalCoins}코인 / 필요 ${REVIVE_COST}코인`;
  } else {
    button.innerHTML = '<i class="fa-solid fa-heart-pulse"></i> 부활하기 · 100 코인 (하루 1회)';
    status.textContent = '오늘 아직 부활을 사용하지 않았습니다.';
  }
}

function startTimerLoop() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    elapsedTime = Date.now() - startTime;
    const mins = Math.floor(elapsedTime / 60000).toString().padStart(2, '0');
    const secs = Math.floor((elapsedTime % 60000) / 1000).toString().padStart(2, '0');
    const ds = Math.floor((elapsedTime % 1000) / 100).toString();
    timerDisplay.textContent = `${mins}:${secs}.${ds}0`;
  }, 100);
}

function reviveAfterCrash() {
  if (localStorage.getItem(REVIVE_DAILY_KEY) === getLocalDateKey()) {
    alert('오늘 사용할 수 있는 부활 기회를 이미 사용했습니다.');
    updateReviveButton();
    return;
  }
  if (totalCoins < REVIVE_COST) {
    alert('부활에는 100코인이 필요합니다.');
    updateReviveButton();
    return;
  }
  totalCoins -= REVIVE_COST;
  localStorage.setItem(REVIVE_DAILY_KEY, getLocalDateKey());
  lives = 1;
  fuelLevel = Math.max(fuelLevel, 10);
  invulnerableTimer = 3;
  player.speed = Math.max(player.minSpeed, 120);
  saveUserData();
  updateLivesUI();
  gameOverOverlay.classList.add('hidden');
  gameState = 'PLAYING';
  lastTime = performance.now();
  startTime = Date.now() - elapsedTime;
  startTimerLoop();
  if (window.__HIGHWAY_VIEW_MODE__ !== '2d' && window.__THREE_HIGHWAY_3D__) {
    window.__THREE_HIGHWAY_3D__.onRevive();
  } else {
    requestAnimationFrame(gameLoop);
  }
}

// ----------------------------------------------------------------------------
// 2. 휴게소 & 화면 리사이즈
// ----------------------------------------------------------------------------
function openRestStop() {
  if (gameState !== 'PLAYING' || !restStopRoadVisible) return;
  gameState = 'RESTSTOP';
  restStopRoadVisible = false;
  document.getElementById('enterRestStopRoad')?.classList.add('hidden');
  player.speed = 0;
  const modal = document.getElementById('restStopModal');
  const message = document.getElementById('restStopMessage');
  if (message) message.textContent = `${Math.floor(currentDistance)}km 지점 휴게소에 도착했습니다. 현재 연료/배터리 ${Math.ceil(fuelLevel)}% · 보유 코인 ${totalCoins}코인`;
  modal?.classList.remove('hidden');
}

function closeRestStop() {
  document.getElementById('restStopModal')?.classList.add('hidden');
  if (gameState !== 'RESTSTOP') return;
  gameState = 'PLAYING';
  lastTime = performance.now();
  if (window.__HIGHWAY_VIEW_MODE__ !== '2d' && window.__THREE_HIGHWAY_3D__) {
    window.__THREE_HIGHWAY_3D__.onResumeFromRestStop();
  } else {
    requestAnimationFrame(gameLoop);
  }
  updateFuelUI();
  saveUserData();
}

function buyRestStopService(cost, fuelAmount, bonus) {
  if (totalCoins < cost) { alert(`코인이 부족합니다. ${cost}코인이 필요합니다.`); return; }
  totalCoins -= cost;
  fuelLevel = Math.min(100, fuelLevel + fuelAmount);
  if (bonus) restStopCoinBonus = Math.max(restStopCoinBonus, bonus);
  saveUserData();
  const message = document.getElementById('restStopMessage');
  if (message) message.textContent = `서비스 이용 완료! 연료/배터리 ${Math.ceil(fuelLevel)}% · 남은 코인 ${totalCoins}코인`;
}

document.getElementById('restFuel30')?.addEventListener('click', () => buyRestStopService(40, 30, 1));
document.getElementById('restFuelFull')?.addEventListener('click', () => buyRestStopService(100, 100, 1));
document.getElementById('restSnack')?.addEventListener('click', () => buyRestStopService(20, 0, 1.1));
document.getElementById('restContinue')?.addEventListener('click', closeRestStop);
document.getElementById('enterRestStopRoad')?.addEventListener('click', openRestStop);

function checkOrientation() {
  const isPortrait = window.innerHeight > window.innerWidth && window.innerWidth < 768;
  document.getElementById('portraitWarning')?.classList.toggle('hidden', !isPortrait);
}

function resizeCanvas() {
  checkOrientation();
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = rect.width;
  canvas.height = rect.height;
  const highwayHeight = canvas.height * 0.65;
  roadTop = (canvas.height - highwayHeight) / 2;
  roadBottom = roadTop + highwayHeight;
  laneHeight = highwayHeight / NUM_LANES;
  if (gameState === 'START') {
    player.x = 120;
    player.y = roadTop + laneHeight * 1.5 - player.height / 2;
  }
}
window.addEventListener('resize', resizeCanvas);

// ----------------------------------------------------------------------------
// 3. UI 렌더러 (노선 목록 · 차고 · 도감 · 업그레이드 · 진행 바)
// ----------------------------------------------------------------------------
function updateCoinsUI() {
  totalBankCoins.textContent = Math.floor(totalCoins).toLocaleString('ko-KR');
  hudCoins.textContent = Math.floor(sessionCoins).toLocaleString('ko-KR');
  const equipped = getEquippedCar();
  document.getElementById('equippedCarName').textContent = equipped.name;
  document.getElementById('equippedCarPerk').textContent = equipped.perkText;
  const skill = getCarSkill(equipped);
  const skillElement = document.getElementById('equippedCarSkill');
  if (skillElement) skillElement.textContent = `${skill.icon} 특수 스킬: ${skill.name} · ${skill.description}`;
  document.getElementById('equippedCarIcon').style.color = equipped.color;
  updateFuelUI();
}

let routeDirectionReversed = false;

function buildDirectionalRoute(baseRoute, reversed = routeDirectionReversed) {
  if (!baseRoute) return ROUTE_DATA[0];
  if (!reversed) return baseRoute;
  const total = Number(baseRoute.totalDist) || 100;
  const origWps = Array.isArray(baseRoute.waypoints) ? baseRoute.waypoints : [];
  const revWps = origWps.slice().reverse().map((w) => ({
    ...w,
    dist: Math.max(0, Math.round(total - (Number(w.dist) || 0)))
  }));
  if (revWps.length > 0) {
    revWps[0].dist = 0;
    revWps[revWps.length - 1].dist = total;
  }
  let revTitle = baseRoute.title;
  const m = String(baseRoute.title || '').match(/^([^➔→]+?)\s*[➔→]\s*([^(\n]+?)(\s*\(.*\))?$/);
  if (m) {
    revTitle = `${m[2].trim()} ➔ ${m[1].trim()}${m[3] || ''}`;
  } else if (revWps.length >= 2) {
    revTitle = `${revWps[0].name} ➔ ${revWps[revWps.length - 1].name}`;
  }
  return {
    ...baseRoute,
    title: revTitle,
    isReversed: true,
    waypoints: revWps
  };
}

function getActiveRoute(idx = selectedRouteIndex) {
  return buildDirectionalRoute(ROUTE_DATA[idx] || ROUTE_DATA[0], routeDirectionReversed);
}

function setRouteDirection(reversed) {
  routeDirectionReversed = Boolean(reversed);
  const fwdBtn = document.getElementById('routeDirForwardBtn');
  const revBtn = document.getElementById('routeDirReverseBtn');
  if (fwdBtn) fwdBtn.classList.toggle('active', !routeDirectionReversed);
  if (revBtn) revBtn.classList.toggle('active', routeDirectionReversed);
  renderRouteList();
  setupRouteNodes();
}
window.setRouteDirection = setRouteDirection;

function renderRouteList() {
  routeListContainer.innerHTML = '';
  ROUTE_DATA.forEach((rawRoute, idx) => {
    const route = buildDirectionalRoute(rawRoute, routeDirectionReversed);
    const isSelected = idx === selectedRouteIndex;
    const card = document.createElement('div');
    card.className = `p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-2 w-full ${
      isSelected ? 'bg-slate-800/90 border-cyan-400 shadow-md ring-2 ring-cyan-400/30' : 'bg-slate-900/60 border-slate-800 hover:bg-slate-800/50'
    }`;
    const waypointsText = route.waypoints.map((w, i) => `${i + 1}. ${w.name} (${w.dist}km)`).join('  →  ');
    const todMeta = (typeof ROUTE_TOD_META !== 'undefined' && ROUTE_TOD_META[route.timeOfDay])
      ? ROUTE_TOD_META[route.timeOfDay]
      : { icon: '☀️', timeText: '13:30 낮', badgeCls: 'bg-sky-500/20 text-sky-200 border border-sky-400/40' };
    const weatherMeta = (typeof ROUTE_WEATHER_META !== 'undefined' && ROUTE_WEATHER_META[route.weather])
      ? ROUTE_WEATHER_META[route.weather]
      : { icon: '☀️', label: '맑음 · 해쨍쨍', badgeCls: 'bg-yellow-500/20 text-yellow-200 border border-yellow-400/50' };
    const roadLabel = route.roadName || `${route.title} 고속도로`;
    card.innerHTML = `
      <div class="flex flex-col gap-2 w-full min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-bold text-sm md:text-base text-white">${route.title}</span>
          <span class="text-[10px] px-2 py-0.5 rounded-full font-black bg-emerald-600/25 text-emerald-200 border border-emerald-400/50">🛣️ ${roadLabel}</span>
          <span class="text-[10px] px-2 py-0.5 rounded-full font-black ${weatherMeta.badgeCls}">${weatherMeta.icon} 날씨: ${weatherMeta.label}</span>
          ${route.hasTunnel ? `<span class="text-[10px] px-2 py-0.5 rounded-full font-black bg-amber-500/25 text-amber-200 border border-amber-400/50">🚇 터널 있음 (${route.tunnelName})</span>` : ''}
          <span class="text-[10px] px-2 py-0.5 rounded-full font-black ${routeDirectionReversed ? 'bg-fuchsia-500/20 text-fuchsia-200 border border-fuchsia-400/40' : 'bg-cyan-500/15 text-cyan-200 border border-cyan-400/35'}">${routeDirectionReversed ? '⬅️ 반대방향' : '➡️ 정방향'}</span>
          <span class="text-[10px] px-2 py-0.5 rounded-full font-black ${todMeta.badgeCls}">${todMeta.icon} ${todMeta.timeText}</span>
          <span class="text-[10px] bg-slate-700 text-slate-300 px-2 py-0.5 rounded-full font-arcade">${route.totalDist}km</span>
          <span class="text-[10px] text-slate-400">경유지 ${route.waypoints.length}곳</span>
          ${route.isSeaBridge ? '<span class="text-[10px] bg-blue-600 text-white px-1.5 py-0.5 rounded">해상대교</span>' : ''}
          <span class="ml-auto text-lg ${isSelected ? 'text-cyan-400' : 'text-slate-600'}"><i class="fa-solid ${isSelected ? 'fa-circle-check' : 'fa-circle'}"></i></span>
        </div>
        <div class="text-xs leading-6 text-slate-300 whitespace-normal break-words" title="${waypointsText}">
          ${route.waypoints.map((w, i) => `<span class="inline-block mr-1"><span class="text-cyan-400 font-bold">${i + 1}.</span> ${w.name} <span class="text-slate-500">(${w.dist}km)</span></span>${i < route.waypoints.length - 1 ? '<span class="text-amber-400 mx-1">→</span>' : ''}`).join('')}
        </div>
      </div>`;
    card.addEventListener('click', () => { selectedRouteIndex = idx; renderRouteList(); setupRouteNodes(); });
    routeListContainer.appendChild(card);
  });
}


function renderCarDex() {
  // 3D 차량 전용 도감 (2D 차량 전부 제외)
  const catalog3DIds = new Set((window.Highway3D?.CARS_3D_CATALOG || []).map((c) => c.id));
  const dexCars = CAR_DATABASE.filter((car) => car.is3DCar || catalog3DIds.has(car.id));
  const ownedCount = dexCars.filter((car) => unlockedCars.includes(car.id)).length;
  const totalCount = dexCars.length;
  const percent = totalCount ? Math.round((ownedCount / totalCount) * 100) : 0;
  document.getElementById('carDexProgress').textContent = `${ownedCount} / ${totalCount}대 (${percent}%)`;
  document.getElementById('carDexProgressBar').style.width = `${percent}%`;
  document.getElementById('carDexEquipped').textContent = getEquippedCar().name;

  const keyword = (carDexSearch?.value || '').trim().toLowerCase();
  const filter = carDexFilter?.value || 'all';
  const list = dexCars.filter((car) => {
    const owned = unlockedCars.includes(car.id);
    const skillType = getCarSkillType(car);
    if (keyword && !car.name.toLowerCase().includes(keyword) && !String(car.perkText || '').toLowerCase().includes(keyword)) return false;
    if (filter === 'owned') return owned;
    if (filter === 'locked') return !owned;
    if (['acceleration', 'efficiency', 'armor', 'standard'].includes(filter)) return skillType === filter;
    return true;
  });

  carDexGrid.innerHTML = '';
  if (!list.length) {
    carDexGrid.innerHTML = '<div class="col-span-full text-center text-slate-400 py-10">조건에 맞는 차량이 없습니다.</div>';
    return;
  }
  list.forEach((car) => {
    const owned = unlockedCars.includes(car.id);
    const skill = getCarSkill(car);
    const range = car.rangeKm || 2000;
    const card = document.createElement('div');
    card.className = `rounded-xl border p-3.5 ${owned ? 'border-cyan-500/40 bg-slate-900/90' : 'border-slate-800 bg-slate-900/50 opacity-80'}`;
    card.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5"><div class="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center text-lg" style="color:${car.color}"><i class="fa-solid ${car.icon}"></i></div><div><div class="font-black text-sm text-white">${car.name}</div><div class="text-[10px] text-slate-400">${car.isElectric ? '⚡ 전기차' : '⛽ 내연기관'}</div></div></div>
        <span class="px-2 py-0.5 rounded text-[10px] font-bold ${owned ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}">${owned ? '보유중' : '미보유'}</span>
      </div>
      <div class="grid grid-cols-2 gap-2 mt-3">
        <div class="bg-slate-950/70 rounded-lg p-2"><div class="text-[10px] text-slate-500">최고속도</div><strong class="text-sm text-cyan-300">${car.maxSpeed} km/h</strong></div>
        <div class="bg-slate-950/70 rounded-lg p-2"><div class="text-[10px] text-slate-500">가속력</div><strong class="text-sm text-white">${car.accel}</strong></div>
        <div class="bg-slate-950/70 rounded-lg p-2"><div class="text-[10px] text-slate-500">내구도</div><strong class="text-sm text-white">❤️ ${car.lives}</strong></div>
        <div class="bg-slate-950/70 rounded-lg p-2"><div class="text-[10px] text-slate-500">주행거리</div><strong class="text-sm text-white">${range.toLocaleString()} km</strong></div>
      </div>
      <div class="mt-3 rounded-lg bg-slate-950/70 border border-amber-500/20 p-2"><div class="text-[10px] text-amber-300 font-black">${skill.icon} ${skill.name}</div><div class="text-[11px] text-slate-300 mt-1">${skill.description}</div></div>
      <div class="flex justify-between items-center gap-2 mt-3 text-[10px]"><span class="text-slate-400">${car.perkText}</span><strong class="text-amber-300 whitespace-nowrap">${owned ? '수집 완료' : `${Number(car.price || 0).toLocaleString()} 코인`}</strong></div>`;
    carDexGrid.appendChild(card);
  });
}

function renderGarageGrid() {
  updateFuelUI();
  const balEl = document.getElementById('garageCoinBalance');
  if (balEl) balEl.textContent = Math.floor(totalCoins).toLocaleString('ko-KR');

  const equipped = getEquippedCar();
  const upgStats = getCarUpgradeStats(equipped);
  const upgLv = upgStats.level || 0;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('upgradeCarSummary', `[${equipped.name}] 성능을 최대 3단계까지 강화할 수 있습니다.`);
  set('upgradeLevelBadge', `Lv.${upgLv} / 3`);
  set('upgradeSpeedValue', `${upgStats.maxSpeed} km/h`);
  set('upgradeAccelValue', String(upgStats.accel));
  set('upgradeFuelValue', upgStats.fuelEfficiency > 0 ? `+${Math.round(upgStats.fuelEfficiency * 100)}% 절감` : '기본');
  const buyUpgBtn = document.getElementById('buyUpgradeBtn');
  if (buyUpgBtn) {
    if (upgLv >= 3) {
      set('upgradeNextBenefit', '최대 단계(Lv.3) 업그레이드 완료!');
      buyUpgBtn.textContent = '최대 단계 완료';
      buyUpgBtn.disabled = true;
      buyUpgBtn.className = 'px-4 py-2 rounded-lg bg-slate-700 text-slate-400 font-black text-xs cursor-not-allowed';
    } else {
      const nextCost = UPGRADE_COSTS[upgLv] || 200;
      set('upgradeNextBenefit', `다음 단계(Lv.${upgLv + 1}): 최고속도 +${UPGRADE_SPEED_BONUS}km/h · 가속력 +${UPGRADE_ACCEL_BONUS} · 효율 +${Math.round(UPGRADE_EFFICIENCY_BONUS * 100)}%`);
      buyUpgBtn.textContent = `업그레이드 · ${nextCost.toLocaleString()} 코인`;
      buyUpgBtn.disabled = false;
      buyUpgBtn.className = 'px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black text-xs cursor-pointer';
    }
  }

  const grid = document.getElementById('carGrid');
  if (!grid) return;
  const catalog3D = window.Highway3D?.CARS_3D_CATALOG || [];
  const catalog3DIds = new Set(catalog3D.map((c) => c.id));
  const list = CAR_DATABASE.filter((c) => c.is3DCar || catalog3DIds.has(c.id));
  const displayCars = list.length ? list : CAR_DATABASE;

  grid.innerHTML = displayCars.map((car) => {
    const owned = unlockedCars.includes(car.id) || Number(car.price || 0) === 0;
    const isEquipped = equippedCarId === car.id;
    const licCheck = window.HighwayLicenseBonus?.canDriveCar?.(car) || { ok: true, required: null };
    const canDrive = licCheck.ok;
    const reqLic = licCheck.required;
    const btnHtml = isEquipped
      ? '<button type="button" disabled class="w-full py-1.5 rounded-lg bg-slate-800 text-amber-300 font-black text-xs">현재 탑승 중</button>'
      : owned
        ? (canDrive
            ? `<button type="button" data-garage-equip="${car.id}" class="w-full py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-black text-xs cursor-pointer">장착하기</button>`
            : `<button type="button" data-garage-lic="${car.id}" class="w-full py-1.5 rounded-lg bg-rose-900/75 border border-rose-400/50 text-rose-100 font-black text-[11px] cursor-pointer">🪪 ${reqLic.name} 필요</button>`)
        : `<button type="button" data-garage-buy="${car.id}" class="w-full py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs cursor-pointer">🪙 ${Number(car.price || 0).toLocaleString()} 코인 구매</button>`;
    return `
      <div class="rounded-xl border p-3 flex flex-col gap-2 ${isEquipped ? 'border-amber-400 bg-amber-950/20' : owned ? 'border-emerald-500/40 bg-slate-900/90' : 'border-slate-800 bg-slate-900/60'}">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <div class="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center text-lg shrink-0" style="color:${car.color}"><i class="fa-solid ${car.icon}"></i></div>
            <div class="min-w-0">
              <div class="font-black text-xs text-white truncate">${car.name}</div>
              <div class="text-[10px] text-cyan-300">${car.maxSpeed}km/h · ❤️${car.lives}</div>
            </div>
          </div>
          <span class="px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${isEquipped ? 'bg-amber-400 text-slate-950' : owned ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}">${isEquipped ? '장착중' : owned ? '보유' : '미보유'}</span>
        </div>
        <div class="text-[10px] text-slate-400 truncate">${car.perkText || ''}</div>
        <div class="mt-auto">${btnHtml}</div>
      </div>`;
  }).join('');

  grid.querySelectorAll('[data-garage-equip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-garage-equip');
      const car = CAR_DATABASE.find((c) => c.id === id);
      const licCheck = window.HighwayLicenseBonus?.canDriveCar?.(car) || { ok: true };
      if (!licCheck.ok) { alert(`🪪 [${car?.name}] 운전에는 [${licCheck.required?.name}] 면허증이 필요합니다!`); return; }
      equippedCarId = id;
      saveUserData();
      window.__THREE_HIGHWAY_3D__?.onCarChanged?.();
      renderGarageGrid();
      window.HighwayEconomyBridge?.showToast?.(`🚘 [${car?.name}] 장착 완료!`, 2000);
    });
  });
  grid.querySelectorAll('[data-garage-lic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-garage-lic');
      const car = CAR_DATABASE.find((c) => c.id === id);
      const req = window.HighwayLicenseBonus?.getRequiredLicenseForCar?.(car);
      if (confirm(`🪪 [${car?.name}] 차량 운전에는 [${req?.name}]이 필요합니다.\n면허시험장으로 이동할까요?`)) {
        document.getElementById('garageModal')?.classList.add('hidden');
        document.getElementById('garageModal')?.classList.remove('flex');
        window.HighwayLicenseBonus?.openLicenseModal?.();
      }
    });
  });
  grid.querySelectorAll('[data-garage-buy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-garage-buy');
      const car = CAR_DATABASE.find((c) => c.id === id);
      if (!car) return;
      const cost = Number(car.price || 0);
      if (totalCoins < cost) {
        alert(`코인이 부족합니다!\n필요: ${cost.toLocaleString()}코인 / 보유: ${Math.floor(totalCoins).toLocaleString()}코인`);
        return;
      }
      totalCoins -= cost;
      if (!unlockedCars.includes(id)) unlockedCars.push(id);
      const licCheck = window.HighwayLicenseBonus?.canDriveCar?.(car) || { ok: true };
      if (licCheck.ok) equippedCarId = id;
      saveUserData();
      window.__THREE_HIGHWAY_3D__?.onCarChanged?.();
      renderGarageGrid();
      alert(licCheck.ok ? `🎉 [${car.name}] 구매 및 장착 완료!` : `🎉 [${car.name}] 구매 완료!\n🪪 운전하려면 [${licCheck.required?.name}]을 취득해 주세요.`);
    });
  });
}

function setupRouteNodes() {
  const activeRoute = getActiveRoute();
  currentRouteTitle.textContent = activeRoute.roadName ? `${activeRoute.title} · ${activeRoute.roadName}` : activeRoute.title;
  checkpointNodes.innerHTML = '';
  activeRoute.waypoints.forEach((wp, idx) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'relative flex flex-col items-center';
    const dot = document.createElement('div');
    dot.className = `w-3 h-3 rounded-full transition-all duration-300 ${idx === 0 ? 'bg-cyan-400 active-node ring-2 ring-cyan-300' : 'bg-slate-700'}`;
    dot.id = `node-${idx}`;
    const label = document.createElement('span');
    label.id = `label-${idx}`;
    label.className = `absolute top-4 text-[9px] md:text-[11px] font-bold whitespace-nowrap transition-all duration-300 ${idx === 0 ? 'text-cyan-300 font-extrabold scale-110 drop-shadow-[0_0_8px_rgba(34,211,238,0.8)]' : 'text-slate-500'}`;
    label.textContent = wp.name;
    wrapper.append(dot, label);
    checkpointNodes.appendChild(wrapper);
  });
}

let __lastProgressUiAt = 0;
let __lastRenderedWpIdx = -1;
function updateProgressUI(force = false) {
  const now = performance.now();
  if (!force && now - __lastProgressUiAt < 180) return;
  __lastProgressUiAt = now;

  const activeRoute = getActiveRoute();
  const totalDist = activeRoute.totalDist;
  progressBar.style.width = `${Math.min(100, (currentDistance / totalDist) * 100)}%`;
  distRemaining.textContent = `${Math.max(0, Math.round(totalDist - currentDistance))}km`;

  const waypoints = activeRoute.waypoints;
  let nextWpIdx = currentWaypointIndex;
  for (let i = 0; i < waypoints.length; i++) {
    if (currentDistance >= waypoints[i].dist && i > nextWpIdx) {
      nextWpIdx = i;
      triggerCheckpointBanner(waypoints[i].name);
      if (busModeActive && i > 0 && i < waypoints.length - 1) showBusStopBoarding(waypoints[i], Math.max(0, crossCountryState.completed));
      audio.playCheckpoint();
    }
  }
  currentWaypointIndex = nextWpIdx;

  if (force || __lastRenderedWpIdx !== currentWaypointIndex) {
    __lastRenderedWpIdx = currentWaypointIndex;
    for (let i = 0; i < waypoints.length; i++) {
      const node = document.getElementById(`node-${i}`);
      const label = document.getElementById(`label-${i}`);
      if (!node) continue;
      if (i <= currentWaypointIndex) {
        node.className = 'w-3 h-3 rounded-full transition-all duration-300 bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.8)]';
        if (label) label.className = 'absolute top-4 text-[9px] md:text-[11px] font-extrabold text-cyan-300 whitespace-nowrap scale-105 drop-shadow-[0_0_6px_rgba(34,211,238,0.8)]';
      } else {
        node.className = 'w-3 h-3 rounded-full transition-all duration-300 bg-slate-700';
        if (label) label.className = 'absolute top-4 text-[9px] md:text-[11px] font-bold text-slate-500 whitespace-nowrap';
      }
    }
    document.getElementById(`node-${currentWaypointIndex}`)?.classList.add('active-node', 'ring-2', 'ring-cyan-300');
    const currentWp = waypoints[currentWaypointIndex]?.name || '';
    const nextWp = waypoints[Math.min(waypoints.length - 1, currentWaypointIndex + 1)]?.name || '';
    currentSegmentText.textContent = currentWaypointIndex >= waypoints.length - 1 ? `${currentWp} 도착 완료!` : `${currentWp} ➔ ${nextWp}`;
    updateBusNextStopDisplay();
  }
}

function triggerCheckpointBanner(name) {
  checkpointBannerText.textContent = `${name} 통과!`;
  checkpointBanner.classList.remove('opacity-0', '-translate-y-4');
  checkpointBanner.classList.add('opacity-100', 'translate-y-0');
  setTimeout(() => {
    checkpointBanner.classList.remove('opacity-100', 'translate-y-0');
    checkpointBanner.classList.add('opacity-0', '-translate-y-4');
  }, 1500);
}

function updateLivesUI() {
  livesContainer.innerHTML = '';
  for (let i = 0; i < maxLives; i++) {
    const heart = document.createElement('i');
    heart.className = `fa-solid fa-heart ${i < lives ? 'text-red-500' : 'text-slate-700'}`;
    livesContainer.appendChild(heart);
  }
}

// ----------------------------------------------------------------------------
// 4. 입력 제어 & 게임 시작/재시작 (2D/3D 뷰 전략 분기)
// ----------------------------------------------------------------------------
function toggle2DPause() {
  if (window.__HIGHWAY_VIEW_MODE__ !== '2d') return;
  let overlay = document.getElementById('highwayPauseOverlay2D');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'highwayPauseOverlay2D';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:10050;display:none;align-items:center;justify-content:center;background:rgba(2,6,23,.78);backdrop-filter:blur(9px);padding:20px;';
    overlay.innerHTML = '<div style="width:min(92vw,420px);padding:28px;border:1px solid rgba(56,189,248,.65);border-radius:22px;background:linear-gradient(145deg,#0f172a,#020617);box-shadow:0 20px 70px #0009;text-align:center;color:#f8fafc"><div style="font-size:42px">⏸️</div><h2 style="font-size:25px;font-weight:900;margin:8px 0">일시정지</h2><p style="color:#cbd5e1;font-size:14px;line-height:1.7">주행이 일시정지되었습니다.<br>계속하려면 아래의 계속하기 버튼을 누르세요.</p><button id="highwayPauseResumeBtn2D" type="button" style="margin-top:18px;padding:11px 25px;border:0;border-radius:12px;background:#0891b2;color:white;font-weight:900;cursor:pointer">▶ 계속하기</button></div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#highwayPauseResumeBtn2D')?.addEventListener('click', () => toggle2DPause());
  }
  if (gameState === 'PLAYING') {
    gameState = 'PAUSED';
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    overlay.style.display = 'flex';
    ensure2DPauseButton();
  } else if (gameState === 'PAUSED') {
    gameState = 'PLAYING';
    overlay.style.display = 'none';
    startTime = Date.now() - elapsedTime;
    lastTime = performance.now();
    startTimerLoop();
    requestAnimationFrame(gameLoop);
  }
}


function ensure2DPauseButton() {
  let button = document.getElementById('highwayPauseToggleButton');
  if (!button) {
    button = document.createElement('button');
    button.id = 'highwayPauseToggleButton';
    button.type = 'button';
    button.style.cssText = 'position:fixed;top:14px;right:14px;z-index:10040;padding:11px 16px;border:1px solid rgba(103,232,249,.8);border-radius:12px;background:linear-gradient(135deg,#0e7490,#164e63);color:#fff;font-weight:900;font-size:14px;box-shadow:0 6px 22px #0008;cursor:pointer;';
    document.body.appendChild(button);
  }
  const paused = gameState === 'PAUSED';
  button.textContent = paused ? '▶ 계속하기' : '⏸ 일시정지';
  button.onclick = () => {
    if (window.__HIGHWAY_VIEW_MODE__ === '2d') {
      if (!['PLAYING', 'PAUSED'].includes(gameState)) return;
      toggle2DPause();
      ensure2DPauseButton();
    } else if (typeof window.__toggleHighway3DPause === 'function') {
      window.__toggleHighway3DPause();
    }
  };
  return button;
}

function setupPCControls() {
  // 최상단(capture: true)에서 주행 중 브라우저 새로고침(F5 / Ctrl+R) · 뒤로가기(Alt+←/→, Backspace, 마우스 사이드버튼) 완전 차단
  window.addEventListener('keydown', (e) => {
    const target = e.target;
    const isTyping = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    const isPlaying = (gameState === 'PLAYING' || Boolean(window.__THREE_HIGHWAY_3D__?.isActive?.()));

    if (isPlaying && !isTyping) {
      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'r')) {
        e.preventDefault();
        e.stopPropagation();
        window.HighwayEconomyBridge?.showToast?.('🛡️ 주행 중 실수로 새로고침되는 것을 방지했습니다.', 1800);
        return;
      }
      if ((e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) || e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.code === 'Space' || e.code === 'Enter') {
        if (document.activeElement && document.activeElement.tagName === 'BUTTON') {
          document.activeElement.blur();
        }
        e.preventDefault();
      }
    }

    if (!isTyping && !e.repeat && (e.key === 'p' || e.key === 'P') && window.__HIGHWAY_VIEW_MODE__ === '2d' && ['PLAYING', 'PAUSED'].includes(gameState)) {
      e.preventDefault();
      toggle2DPause();
      return;
    }
    if (!isTyping && isPlaying && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') keys.up = true;
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') keys.down = true;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = true;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = true;
    if (e.code === 'Space') keys.boost = true;
    if ((e.key === 'n' || e.key === 'N') && !e.repeat && !isTyping && isPlaying && window.__HIGHWAY_VIEW_MODE__ === '2d') {
      gearMode2D = gearMode2D === 'N' ? 'D' : 'N';
      addFloatingText(player.x + 20, player.y - 14, gearMode2D === 'N' ? '⚙️ 기어: 중립(N)' : '⚙️ 기어: 주행(D)', gearMode2D === 'N' ? '#38bdf8' : '#fbbf24');
    }
    if ((e.key === 'f' || e.key === 'F') && !e.repeat && !isTyping) {
      if (!startOverlay.classList.contains('hidden') && !isPlaying) {
        e.preventDefault();
        startGame();
      } else if (isPlaying) {
        useFuelPack();
      }
    }
  }, true);

  // 마우스 사이드 뒤로가기/앞으로가기 버튼으로 주행 중 페이지 이탈 방지
  window.addEventListener('mouseup', (e) => {
    if ((e.button === 3 || e.button === 4) && (gameState === 'PLAYING' || window.__THREE_HIGHWAY_3D__?.isActive?.())) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  window.addEventListener('submit', (e) => {
    e.preventDefault();
  }, true);
  window.addEventListener('keyup', (e) => {
    if (gameState === 'PLAYING' && (e.code === 'Space' || e.code === 'Enter')) {
      if (document.activeElement && document.activeElement.tagName === 'BUTTON') {
        document.activeElement.blur();
      }
      e.preventDefault();
    }
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') keys.up = false;
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') keys.down = false;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
    if (e.code === 'Space') keys.boost = false;
  });

  // 모든 버튼 클릭 후 주행 중 포커스가 남지 않도록 자동 해제
  document.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('button');
    if (btn) setTimeout(() => { try { btn.blur(); } catch {} }, 0);
  }, true);
}

function startGame() {
  // 이미 주행 중인 경우 중복 재시작(초기화) 이중 차단
  if ((gameState === 'PLAYING' || window.__THREE_HIGHWAY_3D__?.isActive?.()) && startOverlay.classList.contains('hidden') && gameOverOverlay.classList.contains('hidden') && victoryOverlay.classList.contains('hidden')) {
    return;
  }
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
  const equippedCheck = getEquippedCar();
  const licCheck = window.HighwayLicenseBonus?.canDriveCar?.(equippedCheck);
  if (licCheck && !licCheck.ok) {
    alert(`🪪 [${equippedCheck.name}] 차량을 운전하려면 [${licCheck.required.name}] 면허증이 필요합니다!\n메뉴의 '면허시험(6종)'에서 해당 자격증을 취득하거나 다른 일반 차량을 선택해 주세요.`);
    return;
  }
  if (fuelLevel <= 0) {
    alert('연료 또는 배터리가 없습니다! 보유한 충전 팩이 있다면 F 키로 충전해 주세요.');
    updateFuelUI();
    return;
  }
  audio.init();
  const equipped = getEquippedCar();
  const upgradedStats = getCarUpgradeStats(equipped);
  player.maxSpeed = upgradedStats.maxSpeed;
  player.accel = upgradedStats.accel;
  player.color = equipped.color;
  maxLives = equipped.lives;
  lives = maxLives;
  updateLivesUI();

  currentDistance = 0;
  nextRestStopKm = REST_STOP_INTERVAL_KM;
  restStopRoadVisible = false;
  document.getElementById('enterRestStopRoad')?.classList.add('hidden');
  restStopCoinBonus = 1;
  sessionCoins = 0;
  currentWaypointIndex = 0;
  busLastAnnouncedStop = -1;
  resetBusStopBell();
  traffic = [];
  trafficSpawnTimer = 0.8;
  trafficDensityLevel = 1;
  trafficDensityLabel = '원활';
  coins = [];
  particles = [];
  floatingTexts = [];
  invulnerableTimer = 0;
  collisionCooldownTimer = 0;
  drivingAccidentCount = 0;
  gearMode2D = 'D';
  armorSkillCooldown = 0;
  keys.up = keys.down = keys.left = keys.right = keys.boost = false;

  __lastRenderedWpIdx = -1;
  updateProgressUI(true);
  updateCoinsUI();
  startOverlay.classList.add('hidden');
  gameOverOverlay.classList.add('hidden');
  victoryOverlay.classList.add('hidden');

  gameState = 'PLAYING';
  if (busModeActive) {
    const busInfo = getBusInfo(Math.max(0, Number(crossCountryState.completed) || 0));
    const busRoute = ROUTE_DATA[selectedRouteIndex];
    announceBus(`${busInfo.type} ${busInfo.number}번 버스 운행을 시작합니다. 종점은 ${busRoute?.waypoints?.[busRoute.waypoints.length - 1]?.name || '종점'}입니다.`);
    updateBusNextStopDisplay();
  } else {
    document.getElementById('busNextStopDisplay')?.classList.add('hidden');
  }
  startTime = Date.now();
  lastTime = performance.now();
  startTimerLoop();

  if (window.__HIGHWAY_VIEW_MODE__ !== '2d' && window.__THREE_HIGHWAY_3D__) {
    window.__THREE_HIGHWAY_3D__.onStartGame();
  } else {
    requestAnimationFrame(gameLoop);
  }
}

startBtn.addEventListener('click', startGame);
restartBtn.addEventListener('click', (event) => {
  event.preventDefault();
  event.stopPropagation();
  if (fuelLevel <= 0) {
    gameOverOverlay.classList.add('hidden');
    alert('연료 또는 배터리가 부족합니다. 보유한 충전 팩이 있다면 F 키로 충전해 주세요.');
    return;
  }
  startGame();
});
victoryRestartBtn.addEventListener('click', startGame);
document.getElementById('openCarDexBtn')?.addEventListener('click', () => { renderCarDex(); carDexModal.classList.remove('hidden'); });
const closeCarDex = () => carDexModal.classList.add('hidden');
document.getElementById('closeCarDexBtn')?.addEventListener('click', closeCarDex);
document.getElementById('carDexDoneBtn')?.addEventListener('click', closeCarDex);
const garageModalEl = document.getElementById('garageModal');
const openGarageModal = () => {
  renderGarageGrid();
  garageModalEl?.classList.remove('hidden');
  garageModalEl?.classList.add('flex');
};
const closeGarageModal = () => {
  garageModalEl?.classList.add('hidden');
  garageModalEl?.classList.remove('flex');
};
document.getElementById('openGarageBtn')?.addEventListener('click', openGarageModal);
document.getElementById('closeGarageBtn')?.addEventListener('click', closeGarageModal);
document.getElementById('garageDoneBtn')?.addEventListener('click', closeGarageModal);
garageModalEl?.addEventListener('click', (e) => { if (e.target === garageModalEl) closeGarageModal(); });
document.getElementById('buyUpgradeBtn')?.addEventListener('click', () => {
  const car = getEquippedCar();
  const lv = getCarUpgradeLevel(car.id);
  if (lv >= 3) { alert('이미 최대 업그레이드 단계(Lv.3)입니다!'); return; }
  const cost = UPGRADE_COSTS[lv] || 200;
  if (totalCoins < cost) { alert(`코인이 부족합니다! (필요 ${cost}코인 / 보유 ${Math.floor(totalCoins)}코인)`); return; }
  totalCoins -= cost;
  carUpgradeLevels[car.id] = lv + 1;
  saveUserData();
  window.__THREE_HIGHWAY_3D__?.onCarChanged?.();
  renderGarageGrid();
  alert(`🔧 [${car.name}] Lv.${lv + 1} 업그레이드 완료!`);
});
document.getElementById('buyFuelBtn')?.addEventListener('click', () => {
  if (totalCoins < 35) { alert('코인이 부족합니다! (35코인 필요)'); return; }
  totalCoins -= 35;
  fuelPacks += 1;
  saveUserData();
  renderGarageGrid();
});
document.getElementById('useFuelBtn')?.addEventListener('click', () => {
  useFuelPack();
  renderGarageGrid();
});
carDexSearch?.addEventListener('input', renderCarDex);
carDexFilter?.addEventListener('change', renderCarDex);
changeRouteBtn.addEventListener('click', () => {
  if (gameState === 'PLAYING' || gameOverOverlay.classList.contains('hidden')) return;
  gameOverOverlay.classList.add('hidden');
  renderDailyMissions();
  startOverlay.classList.remove('hidden');
  gameState = 'START';
});
victoryChangeRouteBtn.addEventListener('click', () => {
  if (gameState === 'PLAYING' || victoryOverlay.classList.contains('hidden')) return;
  victoryOverlay.classList.add('hidden');
  startOverlay.classList.remove('hidden');
  gameState = 'START';
});
document.getElementById('reviveBtn')?.addEventListener('click', reviveAfterCrash);

// ----------------------------------------------------------------------------
// 5. 2D 고속도로 루프 & 렌더러 (2D 모드 전환 시 실행)
// ----------------------------------------------------------------------------
function getTrafficDensity() {
  const wave = 0.5 + 0.5 * Math.sin((elapsedTime || 0) / 55000);
  return Math.max(0.55, Math.min(1.45, 0.72 + wave * 0.55 + (busModeActive ? 0.08 : 0)));
}
function updateTrafficDensityLabel() {
  trafficDensityLabel = traffic.length <= 3 ? '원활' : traffic.length <= 6 ? '보통' : '혼잡';
}
function spawnTraffic() {
  const maxTraffic = Math.min(10, 5 + Math.round(getTrafficDensity() * 3));
  if (traffic.length >= maxTraffic || canvas.width < 200) return;
  const types = [
    { type: 'car', width: 65, height: 36, min: 0.58, max: 0.82, color: '#3b82f6' },
    { type: 'taxi', width: 65, height: 36, min: 0.55, max: 0.78, color: '#facc15' },
    { type: 'van', width: 78, height: 39, min: 0.50, max: 0.72, color: '#a78bfa' },
    { type: 'sports', width: 65, height: 36, min: 0.78, max: 0.96, color: '#eab308' },
    { type: 'truck', width: 95, height: 42, min: 0.38, max: 0.58, color: '#64748b' },
    { type: 'bus', width: 110, height: 44, min: 0.42, max: 0.62, color: '#10b981' }
  ];
  const vehicleDef = types[Math.floor(Math.random() * types.length)];
  const laneOrder = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
  const laneIndex = laneOrder.find((cand) => !traffic.some((v) => Math.abs((v.currentLane ?? 0) - cand) < 0.5 && v.x > canvas.width - 260));
  if (laneIndex === undefined) return;
  const laneYCenter = roadTop + laneIndex * laneHeight + laneHeight / 2;
  const cruiseSpeed = Math.max(35, player.speed * (vehicleDef.min + Math.random() * (vehicleDef.max - vehicleDef.min)));
  traffic.push({
    x: canvas.width + vehicleDef.width + 35, y: laneYCenter - vehicleDef.height / 2,
    width: vehicleDef.width, height: vehicleDef.height, speed: cruiseSpeed, cruiseSpeed,
    color: vehicleDef.color, type: vehicleDef.type, currentLane: laneIndex, targetLane: laneIndex,
    laneChangeCooldown: 1.5 + Math.random() * 2.5, aiThinkTimer: 0.2 + Math.random() * 0.8
  });
}
function spawnCoin() {
  if (coins.length >= 6) return;
  const laneIndex = Math.floor(Math.random() * NUM_LANES);
  coins.push({ x: canvas.width + 50, y: roadTop + laneIndex * laneHeight + laneHeight / 2, radius: 11 });
}
function addFloatingText(x, y, text, color = '#f59e0b') {
  floatingTexts.push({ x, y, text, color, life: 1.0 });
}
function createExplosion(x, y) {
  for (let i = 0; i < 18; i++) {
    particles.push({ x, y, vx: (Math.random() - 0.5) * 9, vy: (Math.random() - 0.5) * 9, size: Math.random() * 4 + 2, color: i % 2 === 0 ? '#f97316' : '#facc15', life: 1.0 });
  }
}
function checkCollision(r1, r2) {
  const p = 5;
  return !(r1.x + p > r2.x + r2.width - p || r1.x + r1.width - p < r2.x + p || r1.y + p > r2.y + r2.height - p || r1.y + r1.height - p < r2.y + p);
}

function handleCrash() {
  if (gameState !== 'PLAYING' || collisionCooldownTimer > 0 || invulnerableTimer > 0) return;
  const equipped = getEquippedCar();
  if (getCarSkillType(equipped) === 'armor' && armorSkillCooldown <= 0) {
    audio.playCoin();
    armorSkillCooldown = 20; invulnerableTimer = 1.2; collisionCooldownTimer = 1.2;
    addFloatingText(player.x + player.width / 2, player.y - 8, '🛡️ 충돌 방어!', '#38bdf8');
    return;
  }
  audio.playCrash();
  drivingAccidentCount += 1;
  lives = Math.max(0, lives - 1);
  updateLivesUI();
  invulnerableTimer = 2.0; collisionCooldownTimer = 2.0;
  createExplosion(player.x + player.width / 2, player.y + player.height / 2);
  canvas.parentElement.classList.add('shake');
  setTimeout(() => canvas.parentElement.classList.remove('shake'), 350);
  player.speed = 60;
  currentDistance = Math.max(0, currentDistance - 3);
  if (lives <= 0) triggerGameOver('충돌 충격으로 인해 차량 운행이 중단되었습니다.');
}

function gameLoop(timestamp) {
  if (gameState !== 'PLAYING' || window.__HIGHWAY_VIEW_MODE__ !== '2d') return;
  const dt = Math.min((timestamp - lastTime) / 1000, 0.1);
  lastTime = timestamp;

  const equipped = getEquippedCar();
  const skillType = getCarSkillType(equipped);
  const verticalSpeed = 290;
  if (keys.up) player.y -= verticalSpeed * dt;
  if (keys.down) player.y += verticalSpeed * dt;
  const accelMult = skillType === 'acceleration' ? 1.2 : 1;
  if (gearMode2D === 'N') {
    if (keys.left) player.speed = Math.max(0, player.speed - 110 * dt);
    else player.speed = Math.max(0, player.speed - (6 + player.speed * 0.14) * dt);
  } else if (keys.right || keys.boost) player.speed = Math.min(player.maxSpeed * (keys.boost ? 1.25 : 1), player.speed + player.accel * dt * (keys.boost ? 1.5 : 1) * accelMult);
  else if (keys.left) player.speed = Math.max(player.minSpeed, player.speed - 90 * dt);
  else player.speed += (120 - player.speed) * Math.min(1, dt * 1.2);

  if (player.y < roadTop || player.y + player.height > roadBottom) {
    player.y = Math.max(roadTop, Math.min(roadBottom - player.height, player.y));
    handleCrash();
  }

  const activeRoute = getActiveRoute();
  const distanceGained = (player.speed / 3600) * dt * 28;
  currentDistance += distanceGained;
  awardDrivingDistanceXP(distanceGained);
  addDailyMissionProgress('distance', distanceGained);

  const restLeft = nextRestStopKm - currentDistance;
  restStopRoadVisible = restLeft <= 15 && restLeft >= -5;
  document.getElementById('enterRestStopRoad')?.classList.toggle('hidden', !restStopRoadVisible || gameState !== 'PLAYING');
  if (restLeft < -5) { nextRestStopKm += REST_STOP_INTERVAL_KM; restStopRoadVisible = false; }

  const upgradeStats = getCarUpgradeStats(equipped);
  const combinedEff = Math.min(0.75, 1 - (1 - upgradeStats.fuelEfficiency) * (1 - (skillType === 'efficiency' ? 0.2 : 0)));
  fuelLevel = Math.max(0, fuelLevel - distanceGained * (100 / (equipped.rangeKm || 2000)) * (1 - combinedEff));
  updateFuelUI();
  if (fuelLevel <= 0) { saveUserData(); triggerGameOver(equipped.isElectric ? '배터리가 모두 소모되었습니다.' : '연료가 모두 소모되었습니다.'); return; }
  updateProgressUI();
  if (currentDistance >= activeRoute.totalDist) { triggerVictory(); return; }

  invulnerableTimer = Math.max(0, invulnerableTimer - dt);
  collisionCooldownTimer = Math.max(0, collisionCooldownTimer - dt);
  armorSkillCooldown = Math.max(0, armorSkillCooldown - dt);
  roadOffset = (roadOffset + player.speed * dt * 10) % 40;

  trafficSpawnTimer -= dt;
  if (trafficSpawnTimer <= 0) { spawnTraffic(); trafficSpawnTimer = (1.75 + Math.random() * 1.25) / getTrafficDensity(); }
  if (Math.random() < 0.045) spawnCoin();

  for (let i = traffic.length - 1; i >= 0; i--) {
    const v = traffic[i];
    v.x -= (player.speed - v.speed * 0.45) * 3.1 * dt;
    if (checkCollision(player, v)) handleCrash();
    if (v.x + v.width < -60) traffic.splice(i, 1);
  }
  updateTrafficDensityLabel();

  const pxC = player.x + player.width / 2;
  const pyC = player.y + player.height / 2;
  for (let i = coins.length - 1; i >= 0; i--) {
    const c = coins[i];
    c.x -= player.speed * 3.5 * dt;
    if (equipped.hasMagnet) {
      const dist = Math.hypot(pxC - c.x, pyC - c.y);
      if (dist < 180 && dist > 1) { c.x += ((pxC - c.x) / dist) * 260 * dt; c.y += ((pyC - c.y) / dist) * 260 * dt; }
    }
    if (Math.hypot(pxC - c.x, pyC - c.y) < c.radius + player.height / 2) {
      const earned = Number(((1 + (equipped.coinBonus || 0)) * (equipped.coinMultiplier || 1) * getRandomEventCoinMultiplier() * restStopCoinBonus).toFixed(2));
      sessionCoins += earned; totalCoins += earned;
      addDailyMissionProgress('coins', 1); saveUserData(); audio.playCoin();
      addFloatingText(c.x, c.y, `+${earned}`, '#f59e0b');
      coins.splice(i, 1); continue;
    }
    if (c.x < -50) coins.splice(i, 1);
  }

  particles = particles.filter((p) => { p.x += p.vx; p.y += p.vy; p.life -= dt * 2; return p.life > 0; });
  floatingTexts = floatingTexts.filter((ft) => { ft.y -= 30 * dt; ft.life -= dt * 1.5; return ft.life > 0; });

  window.render();
  requestAnimationFrame(gameLoop);
}

function drawScenicHighwayBackground() {
  const w = canvas.width, h = canvas.height, scroll = roadOffset;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#55b9f2'); sky.addColorStop(0.52, '#b8e8ff'); sky.addColorStop(1, '#e5f6ff');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255, 244, 170, 0.95)';
  ctx.beginPath(); ctx.arc(w * 0.82, Math.max(42, roadTop * 0.34), 27, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#72bd72'; ctx.fillRect(0, roadBottom, w, h - roadBottom);
  ctx.fillStyle = '#4b5563'; ctx.fillRect(0, roadTop, w, roadBottom - roadTop);
  ctx.fillStyle = '#e2e8f0'; ctx.fillRect(0, roadTop - 8, w, 4); ctx.fillRect(0, roadBottom + 4, w, 4);
}

function drawHorizontalCar(x, y, w, h, color, isPlayer = false, carId = 'car') {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.roundRect(3, 3, w, h, 6); ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.roundRect(0, 0, w, h, 6); ctx.fill();
  ctx.fillStyle = carId === 'phantom' ? '#fef08a' : '#0284c7';
  ctx.fillRect(isPlayer ? w - 22 : 10, 5, 12, h - 10);
  ctx.fillStyle = '#fef08a';
  ctx.fillRect(isPlayer ? w - 3 : 0, 3, 3, 6); ctx.fillRect(isPlayer ? w - 3 : 0, h - 9, 3, 6);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(isPlayer ? 0 : w - 3, 3, 3, 6); ctx.fillRect(isPlayer ? 0 : w - 3, h - 9, 3, 6);
  ctx.restore();
}

function render() {
  const activeRoute = ROUTE_DATA[selectedRouteIndex];
  const isSea = activeRoute.isSeaBridge && currentDistance >= (activeRoute.seaBridgeStartDist || 410);
  if (isSea) {
    ctx.fillStyle = '#0284c7'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#475569'; ctx.fillRect(0, roadTop, canvas.width, roadBottom - roadTop);
  } else {
    drawScenicHighwayBackground();
  }
  ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 3; ctx.setLineDash([25, 20]); ctx.lineDashOffset = -roadOffset;
  for (let i = 1; i < NUM_LANES; i++) {
    const y = roadTop + i * laneHeight;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
  }
  ctx.setLineDash([]);
  coins.forEach((c) => {
    ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(c.x, c.y, c.radius, 0, Math.PI * 2); ctx.fill();
  });
  traffic.forEach((v) => drawHorizontalCar(v.x, v.y, v.width, v.height, v.color, false, v.type));
  const equipped = getEquippedCar();
  if (invulnerableTimer <= 0 || Math.floor(Date.now() / 100) % 2 === 0) {
    drawHorizontalCar(player.x, player.y, player.width, player.height, player.color, true, equipped.id);
  }
  particles.forEach((p) => { ctx.fillStyle = p.color; ctx.globalAlpha = p.life; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; });
  floatingTexts.forEach((ft) => { ctx.fillStyle = ft.color; ctx.font = '900 14px Orbitron, sans-serif'; ctx.fillText(ft.text, ft.x, ft.y); });
  ctx.font = '900 14px Orbitron, sans-serif';
  ctx.fillStyle = gearMode2D === 'N' ? '#38bdf8' : (player.speed > 230 ? '#ef4444' : '#10b981');
  ctx.fillText(`[${gearMode2D === 'N' ? 'N 중립' : 'D'}] 속도: ${Math.round(player.speed)} km/h`, canvas.width - 210, roadBottom + 30);
}
window.render = render;

// ----------------------------------------------------------------------------
// 6. 시즌 챔피언십 · 시내버스 · 튜닝 · 면허시험 · 게임오버/완주 평가
// ----------------------------------------------------------------------------
const SEASON_STORAGE_KEY = 'highway_season_championship_v1';
const SEASON_REWARDS = [
  { id: 'rookie', points: 100, coins: 200, title: '루키 시즌 보상' },
  { id: 'bronze', points: 250, coins: 400, title: '브론즈 시즌 보상' },
  { id: 'silver', points: 500, coins: 700, title: '실버 시즌 보상' },
  { id: 'gold', points: 800, coins: 1200, title: '골드 시즌 보상' },
  { id: 'legend', points: 1200, coins: 2000, title: '시즌 레전드 보상' }
];
const getSeasonMonthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const makeEmptySeason = (month) => ({ month, points: 0, wins: 0, distance: 0, bestScore: 0, bestGrade: '-', claimed: [], history: [] });
let seasonState = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(SEASON_STORAGE_KEY) || 'null');
    const m = getSeasonMonthKey();
    if (!s || s.month !== m) return makeEmptySeason(m);
    return { ...makeEmptySeason(m), ...s, claimed: Array.isArray(s.claimed) ? s.claimed : [] };
  } catch { return makeEmptySeason(getSeasonMonthKey()); }
})();
const saveSeasonState = () => localStorage.setItem(SEASON_STORAGE_KEY, JSON.stringify(seasonState));
function getSeasonRank(points) {
  if (points >= 1200) return { name: '🏆 시즌 레전드', min: 1200, next: null };
  if (points >= 800) return { name: '👑 골드 챔피언', min: 800, next: 1200 };
  if (points >= 500) return { name: '🥇 실버 리그', min: 500, next: 800 };
  if (points >= 250) return { name: '🥈 브론즈 리그', min: 250, next: 500 };
  if (points >= 100) return { name: '🥉 루키 플러스', min: 100, next: 250 };
  return { name: '🚗 루키 리그', min: 0, next: 100 };
}
function addSeasonVictory() {
  const score = Number((document.getElementById('victoryEvalScore')?.textContent || '0').replace(/[^0-9]/g, '')) || 0;
  const dist = Math.max(0, Number(ROUTE_DATA[selectedRouteIndex]?.totalDist) || currentDistance || 0);
  const earned = Math.max(10, 20 + Math.round(score / 5) + Math.min(20, Math.floor(dist / 100)));
  seasonState.points += earned; seasonState.wins += 1; seasonState.distance += dist;
  if (score >= seasonState.bestScore) { seasonState.bestScore = score; seasonState.bestGrade = score >= 95 ? 'S' : score >= 85 ? 'A' : score >= 70 ? 'B' : 'C'; }
  saveSeasonState(); renderSeasonChampionship();
  const toast = document.getElementById('seasonAwardToast');
  if (toast) { toast.textContent = `🏆 시즌 포인트 +${earned}P 획득!`; toast.classList.remove('hidden'); setTimeout(() => toast.classList.add('hidden'), 2800); }
}
function renderSeasonChampionship() {
  const parts = seasonState.month.split('-');
  const rank = getSeasonRank(seasonState.points);
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('seasonName', `${parts[0]}년 ${Number(parts[1])}월 시즌`);
  set('seasonRank', rank.name); set('seasonPoints', String(seasonState.points));
  set('seasonWins', `${seasonState.wins}회`); set('seasonBestGrade', seasonState.bestGrade);
  set('seasonDistance', `${Math.round(seasonState.distance).toLocaleString('ko-KR')} km`);
  set('seasonClaimed', `${seasonState.claimed.length}개`);
  const bar = document.getElementById('seasonProgressBar');
  if (bar) bar.style.width = `${rank.next ? Math.min(100, ((seasonState.points - rank.min) / (rank.next - rank.min)) * 100) : 100}%`;
  set('seasonNextRank', rank.next ? `다음 리그까지 ${Math.max(0, rank.next - seasonState.points)}P` : '최고 등급 달성!');
  const holder = document.getElementById('seasonRewards');
  if (holder) {
    holder.innerHTML = SEASON_REWARDS.map((r) => {
      const claimed = seasonState.claimed.includes(r.id);
      const ready = seasonState.points >= r.points;
      return `<div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border ${claimed ? 'border-emerald-500/30 bg-emerald-950/20' : ready ? 'border-amber-400/50 bg-amber-950/20' : 'border-slate-700 bg-slate-900'} p-3"><div><div class="text-sm font-black ${claimed ? 'text-emerald-300' : 'text-white'}">${r.title}</div><div class="text-[11px] text-slate-400">${r.points}P 달성 · ${r.coins.toLocaleString()} 코인</div></div><button data-season-claim="${r.id}" ${(!ready || claimed) ? 'disabled' : ''} class="rounded-lg px-3 py-2 text-xs font-black ${claimed ? 'bg-emerald-900/60 text-emerald-300' : ready ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-500'}">${claimed ? '수령 완료' : ready ? '보상 받기' : '잠김'}</button></div>`;
    }).join('');
  }
}
(() => {
  const modal = document.getElementById('seasonChampionshipModal');
  document.getElementById('openSeasonChampionshipBtn')?.addEventListener('click', () => { renderSeasonChampionship(); modal?.classList.remove('hidden'); modal?.classList.add('flex'); });
  const close = () => { modal?.classList.add('hidden'); modal?.classList.remove('flex'); };
  document.getElementById('closeSeasonChampionshipBtn')?.addEventListener('click', close);
  modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.getElementById('seasonRewards')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-season-claim]');
    if (!btn) return;
    const reward = SEASON_REWARDS.find((r) => r.id === btn.dataset.seasonClaim);
    if (!reward || seasonState.claimed.includes(reward.id) || seasonState.points < reward.points) return;
    seasonState.claimed.push(reward.id); totalCoins += reward.coins;
    saveUserData(); saveSeasonState(); renderSeasonChampionship();
    alert(`${reward.title} 보상으로 ${reward.coins.toLocaleString()} 코인을 받았습니다!`);
  });
})();

const CROSS_COUNTRY_KEY = 'highway_cross_country_journey_v1';
let crossCountryState = (() => {
  try { const s = JSON.parse(localStorage.getItem(CROSS_COUNTRY_KEY) || 'null'); if (s && Array.isArray(s.routeIndexes)) return s; } catch {}
  return { active: false, completed: 0, routeIndexes: [], rewarded: false, paidStages: [] };
})();
let busModeActive = false;
let busStopToastTimer = null;
let busLastAnnouncedStop = -1;
let busStopRequested = false;

function getBusInfo(stage) {
  const configs = [
    { type: '간선', number: '100', color: '#2563eb', salary: 2000, destination: '주요 도시 연결 장거리 간선 노선' },
    { type: '지선', number: '4212', color: '#16a34a', salary: 1500, destination: '주거 지역과 환승 거점 연결 지선 노선' },
    { type: '간선', number: '150', color: '#2563eb', salary: 2000, destination: '도시 중심부와 외곽 거점 연결 간선 노선' }
  ];
  return configs[stage % configs.length];
}
function announceBus(msg) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(msg);
    u.lang = 'ko-KR'; u.rate = 0.92;
    window.speechSynthesis.speak(u);
  } catch {}
}
function requestBusStop() {
  if (!busModeActive || gameState !== 'PLAYING' || busStopRequested) return;
  const wps = ROUTE_DATA[selectedRouteIndex]?.waypoints || [];
  const nextStop = wps[Math.min(wps.length - 1, currentWaypointIndex + 1)];
  if (!nextStop) return;
  busStopRequested = true;
  const st = document.getElementById('busBellStatus');
  if (st) st.textContent = `🔔 ${nextStop.name} 정류장 하차 요청 완료`;
  announceBus('하차벨이 눌렸습니다. 다음 정류장에서 정차하겠습니다.');
}
window.requestBusStop = requestBusStop;
function resetBusStopBell() {
  busStopRequested = false;
  const st = document.getElementById('busBellStatus');
  if (st) st.textContent = '하차할 정류장에서 하차벨을 눌러 주세요.';
}
function updateBusNextStopDisplay() {
  const panel = document.getElementById('busNextStopDisplay');
  if (!panel) return;
  if (!busModeActive || gameState !== 'PLAYING') { panel.classList.add('hidden'); return; }
  const route = ROUTE_DATA[selectedRouteIndex];
  const wps = route?.waypoints || [];
  const info = getBusInfo(Math.max(0, Number(crossCountryState.completed) || 0));
  const nextIdx = Math.min(wps.length - 1, currentWaypointIndex + 1);
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('busDisplayRoute', `${info.type} ${info.number}번 · ${route?.title || '시내버스'}`);
  set('busNextStopName', wps[nextIdx]?.name || '종점');
  set('busStopNumber', `${Math.min(wps.length, currentWaypointIndex + 1)} / ${wps.length}`);
  const bar = document.getElementById('busRouteProgress');
  if (bar) bar.style.width = `${wps.length > 1 ? (currentWaypointIndex / (wps.length - 1)) * 100 : 0}%`;
  panel.classList.remove('hidden');
}
function showBusStopBoarding(wp, stage) {
  if (!busModeActive || !wp) return;
  const panel = document.getElementById('busStopBoarding');
  if (!panel) return;
  document.getElementById('busStopName').textContent = `🚏 ${wp.name} 정류장 도착`;
  panel.classList.remove('hidden');
  announceBus(`이번 정류장은 ${wp.name}입니다.`);
  if (busStopRequested) resetBusStopBell();
  clearTimeout(busStopToastTimer);
  busStopToastTimer = setTimeout(() => panel.classList.add('hidden'), 3600);
  updateBusNextStopDisplay();
}
function saveCrossCountryState() { localStorage.setItem(CROSS_COUNTRY_KEY, JSON.stringify(crossCountryState)); }
function renderCrossCountry() {
  const done = Math.max(0, Math.min(3, Number(crossCountryState.completed) || 0));
  const textEl = document.getElementById('crossCountryProgressText');
  if (textEl) textEl.textContent = `${done} / 3 구간`;
  const bar = document.getElementById('crossCountryProgressBar');
  if (bar) bar.style.width = `${(done / 3) * 100}%`;
}
function startCrossCountryStage() {
  if (!crossCountryState.active || crossCountryState.completed >= 3) {
    const chosen = ROUTE_DATA.map((r, i) => ({ r, i })).sort((a, b) => b.r.totalDist - a.r.totalDist).slice(0, 3);
    crossCountryState = { active: true, completed: 0, routeIndexes: chosen.map((c) => c.i), rewarded: false, paidStages: [] };
    saveCrossCountryState();
  }
  selectedRouteIndex = crossCountryState.routeIndexes[crossCountryState.completed] || 0;
  busModeActive = true;
  renderRouteList(); setupRouteNodes();
  document.getElementById('crossCountryModal')?.classList.add('hidden');
  document.getElementById('crossCountryModal')?.classList.remove('flex');
  startGame();
}
(() => {
  const modal = document.getElementById('crossCountryModal');
  document.getElementById('openCrossCountryBtn')?.addEventListener('click', () => { renderCrossCountry(); modal?.classList.remove('hidden'); modal?.classList.add('flex'); });
  const close = () => { modal?.classList.add('hidden'); modal?.classList.remove('flex'); };
  document.getElementById('closeCrossCountryBtn')?.addEventListener('click', close);
  document.getElementById('startCrossCountryBtn')?.addEventListener('click', startCrossCountryStage);
  document.getElementById('crossCountryNextBtn')?.addEventListener('click', startCrossCountryStage);
  document.getElementById('resetCrossCountryBtn')?.addEventListener('click', () => {
    if (!confirm('장거리 횡단 진행 상황을 초기화할까요?')) return;
    crossCountryState = { active: false, completed: 0, routeIndexes: [], rewarded: false, paidStages: [] };
    saveCrossCountryState(); renderCrossCountry();
  });
})();

function renderDrivingEvaluation(isComplete) {
  const route = ROUTE_DATA[selectedRouteIndex];
  const progress = Math.max(0, Math.min(1, currentDistance / Math.max(1, route?.totalDist || 1)));
  const safetyScore = Math.max(0, 50 - drivingAccidentCount * 15);
  const progressScore = Math.round(progress * 25);
  const score = Math.max(0, Math.min(100, safetyScore + progressScore + (isComplete ? 25 : 0)));
  const grade = score >= 95 ? 'S' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F';
  const prefix = isComplete ? 'victory' : 'go';
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set(`${prefix}EvalGrade`, grade);
  set(`${prefix}EvalScore`, `${score}점`);
  set(`${prefix}EvalSafety`, `${safetyScore}/50`);
  set(`${prefix}EvalProgress`, isComplete ? `${progressScore + 25}/50` : `${progressScore}/25`);
  set(`${prefix}EvalCrashes`, `${drivingAccidentCount}회`);
}

function triggerGameOver(reason) {
  if (gameState === 'GAMEOVER' || gameState === 'VICTORY') return;
  document.getElementById('restStopModal')?.classList.add('hidden');
  gameState = 'GAMEOVER';
  document.getElementById('busNextStopDisplay')?.classList.add('hidden');
  clearInterval(timerInterval);
  const activeRoute = getActiveRoute();
  document.getElementById('crashReason').textContent = reason;
  document.getElementById('goLivesRemaining').textContent = `남은 목숨: ${lives}개`;
  document.getElementById('goRouteName').textContent = activeRoute.title;
  document.getElementById('goRegion').textContent = activeRoute.waypoints[currentWaypointIndex].name;
  document.getElementById('goCoins').textContent = `+${sessionCoins} 코인`;
  document.getElementById('goTime').textContent = timerDisplay.textContent;
  renderDrivingEvaluation(false);
  gameOverOverlay.classList.remove('hidden');
  updateReviveButton();
}

function triggerVictory() {
  if (gameState === 'VICTORY') return;
  saveDrivingRecord();
  addDailyMissionProgress('victory', 1);
  document.getElementById('restStopModal')?.classList.add('hidden');
  gameState = 'VICTORY';
  clearInterval(timerInterval);
  audio.playVictory();
  const activeRoute = getActiveRoute();
  document.getElementById('victorySubtitle').textContent = `${activeRoute.title} 노선을 성공적으로 완주하였습니다!`;
  document.getElementById('victoryRouteName').textContent = activeRoute.title;
  document.getElementById('victoryCoins').textContent = `+${sessionCoins} 코인`;
  document.getElementById('finalRecordTime').textContent = timerDisplay.textContent;
  const avgKmH = Math.round((activeRoute.totalDist / Math.max(0.01, elapsedTime / 3600000)) * 0.22);
  document.getElementById('finalAvgSpeed').textContent = `${Math.min(210, Math.max(120, avgKmH))} km/h`;
  renderDrivingEvaluation(true);
  addSeasonVictory();
  victoryOverlay.classList.remove('hidden');
}

// 튜닝 & 운전면허 시험장
(() => {
  const tuningModal = document.getElementById('tuningModal');
  const tuningStats = document.getElementById('tuningStats');
  function renderTuningPanel() {
    const car = getEquippedCar();
    document.getElementById('tuningCarName').textContent = car.name;
    document.getElementById('tuningCoins').textContent = totalCoins.toLocaleString();
    tuningStats.innerHTML = '';
    TUNING_TYPES.forEach((type) => {
      const level = getCarTuningLevel(car.id, type.id);
      const nextCost = type.costs[level];
      const card = document.createElement('div');
      card.className = 'rounded-xl border border-violet-500/30 bg-slate-900 p-4 flex flex-col gap-3';
      card.innerHTML = `<div class="text-2xl">${type.icon}</div><div class="font-black text-white">${type.name}</div><div class="text-xs text-slate-400">${type.description}</div><div class="text-sm text-violet-200">Lv.${level} / 5</div><div class="h-2 rounded-full bg-slate-800 overflow-hidden"><div class="h-full bg-gradient-to-r from-violet-500 to-cyan-400" style="width:${level * 20}%"></div></div><button data-tune="${type.id}" class="rounded-lg px-3 py-2 text-xs font-black ${level >= 5 ? 'bg-slate-700 text-slate-400' : 'bg-violet-600 hover:bg-violet-500 text-white'}" ${level >= 5 ? 'disabled' : ''}>${level >= 5 ? '최대 단계' : `튜닝하기 · ${nextCost.toLocaleString()} 코인`}</button>`;
      tuningStats.appendChild(card);
    });
    tuningStats.querySelectorAll('[data-tune]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const car = getEquippedCar();
        const type = TUNING_TYPES.find((t) => t.id === btn.dataset.tune);
        const level = getCarTuningLevel(car.id, type.id);
        if (level >= 5 || totalCoins < type.costs[level]) { alert('코인이 부족하거나 최대 단계입니다.'); return; }
        totalCoins -= type.costs[level];
        if (!carTuningLevels[car.id]) carTuningLevels[car.id] = {};
        carTuningLevels[car.id][type.id] = level + 1;
        saveUserData(); renderTuningPanel();
      });
    });
  }
  document.getElementById('openTuningBtn')?.addEventListener('click', () => {
    if (gameState === 'PLAYING') { alert('주행을 종료한 뒤 튜닝할 수 있습니다.'); return; }
    renderTuningPanel(); tuningModal?.classList.remove('hidden');
  });
  const closeTuning = () => { tuningModal?.classList.add('hidden'); renderGarageGrid(); };
  document.getElementById('closeTuningBtn')?.addEventListener('click', closeTuning);
  document.getElementById('tuningDoneBtn')?.addEventListener('click', closeTuning);
})();

(() => {
  const LICENSE_STORAGE_KEY = 'highway_driving_license_v2';
  const LICENSE_TYPES = [
    {
      id: 'small',
      icon: '🛵',
      badge: '2종 소형',
      name: '소형 · 경차 면허',
      targetStyles: ['sedan', 'ev'],
      bonusPct: 10,
      rewardCoins: 150,
      rewardKRW: 50000,
      perkText: '세단·전기차 주행 수익 +10%',
      questions: [
        { q: '[소형] 고속도로에서 차량을 가속하는 기본 키는?', a: ['↑ 또는 W', '↓ 또는 S', 'N'], correct: 0 },
        { q: '[소형] 주행 중 좌측 노란색 실선(중앙선)을 넘어가면?', a: ['보너스 지급', '도로교통법 침범 과태료/범칙금 부과', '아무 일도 없음'], correct: 1 },
        { q: '[소형] 3D 차 내부 콕핏으로 시점을 전환하는 키는?', a: ['V', 'Z', 'M'], correct: 0 }
      ]
    },
    {
      id: 'normal',
      icon: '🚗',
      badge: '1종 보통',
      name: '보통 (승용·SUV) 면허',
      targetStyles: ['suv', 'luxury_suv', 'coupe', 'luxury_sedan'],
      bonusPct: 12,
      rewardCoins: 250,
      rewardKRW: 100000,
      perkText: 'SUV·쿠페·럭셔리 세단 수익 +12%',
      questions: [
        { q: '[1종 보통] 무인 CCTV 속도위반 적발 시 부과되는 과태료는?', a: ['20,000원', '무료', '100만원'], correct: 0 },
        { q: '[1종 보통] 도로 옆 주유소에서 연료/배터리를 충전하는 키는?', a: ['E', 'Q', 'P'], correct: 0 },
        { q: '[1종 보통] 아파트 단지 바로 옆 구간에 설치되는 안전 시설은?', a: ['소음방지벽 (제한 80km/h)', '해상대교', '활주로'], correct: 0 }
      ]
    },
    {
      id: 'taxi',
      icon: '🚕',
      badge: '영업용',
      name: '택시 운전자격 시험',
      targetStyles: ['taxi'],
      bonusPct: 20,
      rewardCoins: 350,
      rewardKRW: 180000,
      perkText: '택시 주행 수익 +20%',
      questions: [
        { q: '[택시 자격] 승객 안전을 위해 경찰 순찰차 단속을 피하는 최선의 방법은?', a: ['제한속도 및 황색실선 준수', '무조건 부스터 사용', '중앙선 주행'], correct: 0 },
        { q: '[택시 자격] 경찰 순찰차 현장 속도위반 단속 시 범칙금은?', a: ['9,000원', '30만원', '면제'], correct: 0 },
        { q: '[택시 자격] 야간·노을 등 시간대 변경 단축키는?', a: ['T', 'X', 'B'], correct: 0 }
      ]
    },
    {
      id: 'large',
      icon: '🚚',
      badge: '1종 대형',
      name: '대형 화물트럭 면허',
      targetStyles: ['truck'],
      bonusPct: 20,
      rewardCoins: 450,
      rewardKRW: 250000,
      perkText: '화물트럭 주행 수익 +20%',
      questions: [
        { q: '[1종 대형] 차체가 길고 무거운 대형 화물트럭 운전 시 가장 중요한 수칙은?', a: ['충분한 차간거리와 사전 감속', '급차선 변경', '갓길 고속 질주'], correct: 0 },
        { q: '[1종 대형] 무인 CCTV 황색실선(중앙선) 침범 시 과태료는?', a: ['70,000원', '5,000원', '1,000원'], correct: 0 },
        { q: '[1종 대형] 전방 도로 공사 구간 진입 시 제한속도는?', a: ['60 km/h', '180 km/h', '제한 없음'], correct: 0 }
      ]
    },
    {
      id: 'bus',
      icon: '🚌',
      badge: '버스 자격',
      name: '대형 버스 운전자격',
      targetStyles: ['bus'],
      bonusPct: 20,
      rewardCoins: 500,
      rewardKRW: 300000,
      perkText: '고속·시내버스 수익 +20%',
      questions: [
        { q: '[버스 자격] 다수의 승객을 태운 대형 버스 운행 시 사고 예방 요령은?', a: ['전방 사고/정체 시 미리 브레이크로 감속', '좁은 틈으로 무리한 추월', '중립(N) 기어로 급가속'], correct: 0 },
        { q: '[버스 자격] 경찰 현장 황색실선(중앙선) 침범 적발 시 범칙금은?', a: ['60,000원', '3,000원', '면제'], correct: 0 },
        { q: '[버스 자격] 기어 변속 중 공회전·탄력주행(중립 N) 전환 키는?', a: ['N', 'K', 'J'], correct: 0 }
      ]
    },
    {
      id: 'special',
      icon: '🏎️',
      badge: '특수 VIP',
      name: '특수 슈퍼카 · 리무진 면허',
      targetStyles: ['supercar', 'hypercar', 'roadster', 'limousine', 'police'],
      bonusPct: 12,
      rewardCoins: 700,
      rewardKRW: 500000,
      perkText: '전 차량 공통 주행 수익 +12%',
      questions: [
        { q: '[특수 면허] 300km/h 이상 초고속 주행 시 고속도로 시티 출구(IC)의 규칙은?', a: ['AI 전용 출구이므로 본선 직진 유지', '무조건 우측으로 진입', '역주행 가능'], correct: 0 },
        { q: '[특수 면허] 고속으로 앞차를 아슬아슬하게 안전 추월하면 발동하는 보너스는?', a: ['니어미스 콤보(현금 + 부스터 충전)', '연료 감소', '엔진 정지'], correct: 0 },
        { q: '[특수 면허] 서울에서 20km 이상 떨어진 시골 구간 진입 시 제한속도는?', a: ['90 km/h', '300 km/h', '30 km/h'], correct: 0 }
      ]
    }
  ];

  let licenseData = {};
  try { licenseData = JSON.parse(localStorage.getItem(LICENSE_STORAGE_KEY) || '{}') || {}; } catch {}
  let activeExam = null, qIdx = 0;
  const modal = document.getElementById('licenseModal');
  const area = document.getElementById('licenseExamArea');

  window.HighwayLicenseBonus = {
    getOwnedCount: () => Object.keys(licenseData).length,
    hasLicense: (id) => Boolean(licenseData[id]),
    getRequiredLicenseForCar: (carOrStyle) => {
      if (!carOrStyle) return null;
      const style = typeof carOrStyle === 'string'
        ? carOrStyle
        : (carOrStyle.style || window.Highway3D?.resolveCarStyle?.(carOrStyle)?.style || '');
      if (style === 'bus') return { id: 'bus', icon: '🚌', name: '대형 버스 운전자격' };
      if (style === 'taxi') return { id: 'taxi', icon: '🚕', name: '영업용 택시 운전자격' };
      if (style === 'truck') return { id: 'large', icon: '🚚', name: '1종 대형 (화물트럭) 면허' };
      // 일반 소형·승용·SUV·쿠페·EV·럭셔리·슈퍼카 등은 면허증 없이도 운전 가능
      return null;
    },
    canDriveCar: (carOrStyle) => {
      const req = window.HighwayLicenseBonus.getRequiredLicenseForCar(carOrStyle);
      if (!req) return { ok: true, required: null };
      return { ok: Boolean(licenseData[req.id]), required: req };
    },
    openLicenseModal: () => {
      if (gameState === 'PLAYING') { alert('주행을 종료한 뒤 시험장에 입장할 수 있습니다.'); return; }
      renderLevels();
      modal?.classList.remove('hidden');
    },
    getMultiplier: (carStyle) => {
      let mult = 1.0;
      LICENSE_TYPES.forEach((lv) => {
        if (!licenseData[lv.id]) return;
        if (lv.id === 'special' || lv.targetStyles.includes(carStyle)) {
          mult += lv.bonusPct / 100;
        }
      });
      return mult;
    }
  };

  function renderLevels() {
    const holder = document.getElementById('licenseLevels');
    if (!holder) return;
    holder.innerHTML = LICENSE_TYPES.map((lv) => {
      const passed = !!licenseData[lv.id];
      return `
        <div class="rounded-xl border p-3.5 transition ${passed ? 'border-emerald-400/55 bg-emerald-950/25' : 'border-amber-300/20 bg-slate-900/90 hover:border-amber-300/50'}">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xl">${lv.icon}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black ${passed ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40' : 'bg-amber-500/15 text-amber-200 border border-amber-300/35'}">${passed ? '✓ 취득 완료' : lv.badge}</span>
          </div>
          <div class="font-black text-sm text-white mt-2">${lv.name}</div>
          <div class="text-[11px] text-cyan-300 mt-1">${lv.perkText}</div>
          <div class="text-[10px] text-amber-300 mt-1.5 font-bold">보상: +${lv.rewardCoins}코인 · +${lv.rewardKRW.toLocaleString('ko-KR')}원</div>
          <button data-license="${lv.id}" class="mt-3 w-full rounded-lg px-3 py-2 text-xs font-black cursor-pointer transition ${passed ? 'bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30' : 'bg-gradient-to-r from-emerald-600 to-teal-500 hover:brightness-110 text-white'}">${passed ? '자격증 확인 / 재응시' : '시험 응시하기'}</button>
        </div>
      `;
    }).join('');
    holder.querySelectorAll('[data-license]').forEach((b) => {
      b.addEventListener('click', () => {
        activeExam = LICENSE_TYPES.find((l) => l.id === b.dataset.license);
        qIdx = 0;
        renderQ();
      });
    });
  }

  function renderQ() {
    if (!activeExam || !area) return;
    const q = activeExam.questions[qIdx];
    area.innerHTML = `
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="text-emerald-300 font-black">${activeExam.icon} ${activeExam.name} · 문항 ${qIdx + 1} / ${activeExam.questions.length}</span>
        <span class="text-amber-300 font-bold">${activeExam.badge}</span>
      </div>
      <h3 class="text-base md:text-lg font-black text-white mt-3">${q.q}</h3>
      <div class="grid gap-2 mt-4">
        ${q.a.map((ans, i) => `<button data-ans="${i}" class="rounded-xl border border-slate-700 bg-slate-800/90 hover:bg-slate-700 hover:border-amber-300/50 p-3 text-left text-sm text-slate-100 cursor-pointer transition">${i + 1}. ${ans}</button>`).join('')}
      </div>`;
    area.querySelectorAll('[data-ans]').forEach((b) => b.addEventListener('click', () => {
      if (Number(b.dataset.ans) !== q.correct) {
        area.innerHTML = `<div class="text-center py-7"><div class="text-4xl mb-2">❌</div><div class="text-rose-300 font-black text-base">불합격! 오답을 선택했습니다.</div><div class="text-xs text-slate-400 mt-1">정답을 확인하고 다시 도전해 보세요.</div><button id="retryLicenseBtn" type="button" class="mt-4 px-5 py-2 rounded-xl bg-amber-500 text-slate-950 font-black text-xs cursor-pointer">다시 응시하기</button></div>`;
        area.querySelector('#retryLicenseBtn')?.addEventListener('click', () => { qIdx = 0; renderQ(); });
        return;
      }
      qIdx++;
      if (qIdx < activeExam.questions.length) {
        renderQ();
      } else {
        const firstPass = !licenseData[activeExam.id];
        licenseData[activeExam.id] = { passedAt: Date.now() };
        localStorage.setItem(LICENSE_STORAGE_KEY, JSON.stringify(licenseData));
        if (firstPass) {
          totalCoins += activeExam.rewardCoins;
          saveUserData();
          window.HighwayEconomyBridge?.addMoneyKRW?.(activeExam.rewardKRW, false);
        }
        renderLevels();
        area.innerHTML = `
          <div class="text-center py-6">
            <div class="text-5xl">${activeExam.icon}</div>
            <h3 class="text-2xl font-black text-emerald-300 mt-2">${activeExam.name} 합격!</h3>
            <p class="text-xs text-amber-200 mt-1">${firstPass ? `최초 합격 보상: +${activeExam.rewardCoins}코인 · +${activeExam.rewardKRW.toLocaleString('ko-KR')}원 지급 완료!` : '이미 취득한 면허입니다. 모의 시험 통과!'}</p>
            <div class="inline-block mt-3 px-4 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-xs font-bold text-emerald-200">✨ 적용 효과: ${activeExam.perkText}</div>
          </div>`;
      }
    }));
  }

  document.getElementById('openLicenseBtn')?.addEventListener('click', () => {
    if (gameState === 'PLAYING') { alert('주행을 종료한 뒤 시험장에 입장할 수 있습니다.'); return; }
    renderLevels();
    modal?.classList.remove('hidden');
  });
  const close = () => modal?.classList.add('hidden');
  document.getElementById('closeLicenseBtn')?.addEventListener('click', close);
  document.getElementById('licenseDoneBtn')?.addEventListener('click', close);
})();

// ----------------------------------------------------------------------------
// 7. THREE.JS 3D ENGINE BRIDGE (Facade Pattern) & 2D/3D 뷰 모드 전환
// ----------------------------------------------------------------------------
window.HighwayBridge = {
  getRoute: () => getActiveRoute(),
  getRoutes: () => ROUTE_DATA,
  getSelectedRouteIndex: () => selectedRouteIndex,
  getEquippedCar: () => getEquippedCar(),
  getCarUpgradeStats: (car) => getCarUpgradeStats(car),
  getCarSkillType: (car) => getCarSkillType(car),
  getWeather: () => (typeof weatherCurrent !== 'undefined' ? weatherCurrent : null),
  getGameState: () => gameState,
  setGameState: (s) => { gameState = s; },
  getDistance: () => currentDistance,
  setDistance: (d) => { currentDistance = Math.max(0, d); updateProgressUI(); },
  addDistance: (km) => {
    if (!Number.isFinite(km) || km <= 0) return;
    currentDistance += km;
    awardDrivingDistanceXP(km);
    addDailyMissionProgress('distance', km);
    updateProgressUI();
  },
  getFuel: () => fuelLevel,
  setFuel: (v) => { fuelLevel = Math.max(0, Math.min(100, v)); updateFuelUI(); },
  addFuelPacks: (n = 1) => { fuelPacks = Math.max(0, (Number(fuelPacks) || 0) + Number(n || 0)); saveUserData(); updateFuelUI(); },
  getLives: () => lives,
  getMaxLives: () => maxLives,
  setLives: (v) => { lives = Math.max(0, Math.min(maxLives, v)); updateLivesUI(); },
  addAccident: () => { drivingAccidentCount += 1; },
  getCoins: () => totalCoins,
  addCoins: (n) => { const amt = Number(n) || 0; if (amt > 0) { totalCoins = Number((totalCoins + amt).toFixed(2)); saveUserData(); } },
  addSessionCoins: (n) => {
    const amt = Number(n) || 0;
    if (amt <= 0) return;
    sessionCoins = Number((sessionCoins + amt).toFixed(2));
    totalCoins = Number((totalCoins + amt).toFixed(2));
    addDailyMissionProgress('coins', 1);
    saveUserData();
  },
  spendCoins: (n) => {
    const amt = Number(n) || 0;
    if (totalCoins < amt) return false;
    totalCoins = Number((totalCoins - amt).toFixed(2));
    saveUserData();
    return true;
  },
  getUnlockedCars: () => unlockedCars,
  getEquippedCarId: () => equippedCarId,
  unlockCar: (id) => { if (!unlockedCars.includes(id)) unlockedCars.push(id); saveUserData(); renderGarageGrid(); },
  equipCar: (id) => { if (!unlockedCars.includes(id)) unlockedCars.push(id); equippedCarId = id; saveUserData(); renderGarageGrid(); },
  registerExtraCars: (cars) => {
    cars.forEach((c) => {
      if (!CAR_DATABASE.some((e) => e.id === c.id)) CAR_DATABASE.push({ ...c, is3DCar: true });
    });
    CAR_DATABASE.sort((a, b) => b.maxSpeed - a.maxSpeed);
    renderGarageGrid();
    updateCoinsUI();
  },
  getElapsedTime: () => elapsedTime,
  getKeys: () => keys,
  setSpeed: (v) => { player.speed = v; },
  isBusMode: () => busModeActive,
  playSfx: (name) => {
    audio.init();
    if (name === 'coin') audio.playCoin();
    else if (name === 'crash') audio.playCrash();
    else if (name === 'checkpoint') audio.playCheckpoint();
    else if (name === 'victory') audio.playVictory();
  },
  triggerVictory: () => triggerVictory(),
  triggerGameOver: (reason) => triggerGameOver(reason),
  startStandardGame: () => startGame(),
  returnToMenu: (forceConfirmed = false) => {
    // 주행 중 의도치 않은 메인화면 이탈 완전 차단 (명시적 사용자 확인 없이 메뉴 복귀 불가)
    if (gameState === 'PLAYING' && !forceConfirmed) {
      window.HighwayEconomyBridge?.showToast?.('🛡️ 주행 중 메인화면 이탈이 차단되었습니다.', 1800);
      return false;
    }
    gameState = 'START';
    clearInterval(timerInterval);
    document.getElementById('hud3dLayer')?.classList.add('hidden');
    startOverlay.classList.remove('hidden');
    gameOverOverlay.classList.add('hidden');
    victoryOverlay.classList.add('hidden');
    renderDailyMissions();
    return true;
  },
  getRandomEventCoinMultiplier: () => getRandomEventCoinMultiplier()
};

const VIEW_MODE_KEY = 'highway_view_mode_v1';
window.__HIGHWAY_VIEW_MODE__ = (localStorage.getItem(VIEW_MODE_KEY) === '2d') ? '2d' : '3d';
function applyHighwayViewMode(mode, persist = true) {
  const normalized = mode === '2d' ? '2d' : '3d';
  window.__HIGHWAY_VIEW_MODE__ = normalized;
  if (persist) { try { localStorage.setItem(VIEW_MODE_KEY, normalized); } catch {} }
  document.body.classList.toggle('mode-2d', normalized === '2d');
  const btn = document.getElementById('toggleViewModeBtn');
  if (btn) {
    btn.textContent = normalized === '2d' ? '🗺️ 2D 모드' : '🧊 3D 모드';
    btn.className = normalized === '2d'
      ? 'rounded-xl border border-amber-400/60 bg-amber-500/20 px-2.5 py-1.5 text-xs font-black text-amber-200 hover:bg-amber-500/30'
      : 'rounded-xl border border-sky-400/60 bg-sky-500/20 px-2.5 py-1.5 text-xs font-black text-sky-200 hover:bg-sky-500/30';
  }
  if (normalized === '2d') { resizeCanvas(); window.render(); }
  else { window.__THREE_HIGHWAY_3D__?.onModeChange?.('3d'); }
}
window.setHighwayViewMode = applyHighwayViewMode;
document.getElementById('toggleViewModeBtn')?.addEventListener('click', () => {
  if (gameState === 'PLAYING') { alert('주행을 종료한 뒤 2D / 3D 모드를 전환할 수 있습니다.'); return; }
  applyHighwayViewMode(window.__HIGHWAY_VIEW_MODE__ === '2d' ? '3d' : '2d');
});

window.onload = () => {
  saveUserData();
  renderRouteList();
  setupRouteNodes();
  resizeCanvas();
  setupPCControls();
  ensure2DPauseButton();
  window.render();
  renderDailyMissions();
  updateWeatherTimer();
  applyHighwayViewMode(window.__HIGHWAY_VIEW_MODE__, false);
  window.dispatchEvent(new CustomEvent('highway:legacyReady'));
};

/**
 * ============================================================================
 * js/routes.js
 * 특별 날씨 스케줄러 · 랜덤 이벤트 스케줄러 · 전국/국제 고속도로 노선 데이터
 *
 * 적용된 클린코드 & 디자인 패턴:
 * - Data-Driven Factory Helper (defineRoute): 중복 보일러플레이트 제거 (DRY)
 * - Persistent Scheduler Pattern: 오프라인 경과 시간까지 보정하는 절대시각 스케줄러
 * ============================================================================
 */

// ----------------------------------------------------------------------------
// 1. 특별 상황 시스템 (모든 노선 공통 적용)
// ----------------------------------------------------------------------------
const WEATHER_TYPES = [
  { name: '폭우', icon: '🌧️', cls: 'rain', desc: '강한 비가 내립니다. 안전 운전에 주의하세요!' },
  { name: '폭설', icon: '❄️', cls: 'snow', desc: '눈이 내리는 겨울 도로입니다.' },
  { name: '짙은 안개', icon: '🌫️', cls: 'fog', desc: '안개가 짙어져 시야가 흐려집니다.' },
  { name: '폭풍우', icon: '⛈️', cls: 'storm', desc: '천둥과 폭우가 동반되는 날씨입니다.' },
  { name: '폭염', icon: '🌡️', cls: 'heat', desc: '뜨거운 열기가 도로를 뒤덮습니다.' },
  { name: '맑음', icon: '☀️', cls: '', desc: '날씨가 맑아졌습니다. 쾌적한 주행을 즐기세요!' }
];

const FIRST_WEATHER_DELAY = 5 * 60 * 1000;
const WEATHER_INTERVAL = 60 * 60 * 1000;
const WEATHER_STORAGE_KEY = 'highway_weather_schedule_v1';

let weatherState;
try { weatherState = JSON.parse(localStorage.getItem(WEATHER_STORAGE_KEY) || 'null'); } catch { weatherState = null; }
if (!weatherState || !Number.isFinite(weatherState.nextAt)) {
  weatherState = { currentIndex: -1, lastIndex: -1, nextAt: Date.now() + FIRST_WEATHER_DELAY };
}

function persistWeatherState() {
  try { localStorage.setItem(WEATHER_STORAGE_KEY, JSON.stringify(weatherState)); } catch {}
}

function advanceWeatherSchedule(now = Date.now()) {
  while (now >= weatherState.nextAt) {
    let next = weatherState.currentIndex < 0 ? 0 : Math.floor(Math.random() * WEATHER_TYPES.length);
    if (weatherState.currentIndex >= 0 && WEATHER_TYPES.length > 1 && next === weatherState.lastIndex) {
      next = (next + 1) % WEATHER_TYPES.length;
    }
    weatherState.lastIndex = next;
    weatherState.currentIndex = next;
    weatherState.nextAt += (weatherState.currentIndex === 0 && weatherState.nextAt === 0) ? FIRST_WEATHER_DELAY : WEATHER_INTERVAL;
  }
  persistWeatherState();
}

advanceWeatherSchedule();
let weatherCurrent = weatherState.currentIndex >= 0 ? WEATHER_TYPES[weatherState.currentIndex] : null;

function renderSpecialWeather() {
  const visual = document.getElementById('weatherVisual');
  if (visual) visual.className = 'active ' + (weatherCurrent ? weatherCurrent.cls : '');
  const iconEl = document.getElementById('weatherIcon');
  const statusEl = document.getElementById('weatherStatus');
  const labelEl = document.getElementById('weatherCountdownLabel');
  if (iconEl) iconEl.textContent = weatherCurrent ? weatherCurrent.icon : '☀️';
  if (statusEl) statusEl.textContent = weatherCurrent ? `${weatherCurrent.name} · ${weatherCurrent.desc}` : '맑음 · 첫 특별 날씨를 기다리는 중';
  if (labelEl) labelEl.textContent = weatherCurrent ? '다음 날씨 변경까지' : '폭우 발생까지';
}

function updateWeatherTimer() {
  const now = Date.now();
  const previousIndex = weatherState.currentIndex;
  advanceWeatherSchedule(now);
  if (weatherState.currentIndex !== previousIndex) {
    weatherCurrent = weatherState.currentIndex >= 0 ? WEATHER_TYPES[weatherState.currentIndex] : null;
    renderSpecialWeather();
  }
  const left = Math.max(0, weatherState.nextAt - now);
  const totalSeconds = Math.ceil(left / 1000);
  const hh = Math.floor(totalSeconds / 3600);
  const mm = Math.floor((totalSeconds % 3600) / 60);
  const ss = totalSeconds % 60;
  const cdEl = document.getElementById('weatherCountdown');
  if (cdEl) {
    cdEl.textContent = hh > 0
      ? `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
      : `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }
  const duration = weatherCurrent ? WEATHER_INTERVAL : FIRST_WEATHER_DELAY;
  const progress = Math.min(100, Math.max(0, (1 - left / duration) * 100));
  const progEl = document.getElementById('weatherProgress');
  if (progEl) progEl.style.width = `${progress}%`;
}

renderSpecialWeather();
setInterval(updateWeatherTimer, 1000);

// ----------------------------------------------------------------------------
// 2. 랜덤 이벤트 스케줄러 (2시간 주기 / 20분 진행 / 확률 가중치)
// ----------------------------------------------------------------------------
const RANDOM_EVENT_CYCLE = 2 * 60 * 60 * 1000;
const RANDOM_EVENT_DURATION = 20 * 60 * 1000;
const RANDOM_EVENT_STORAGE_KEY = 'highway_random_event_schedule_v1';

const RANDOM_EVENT_TYPES = [
  { name: '코인 2배 이벤트', icon: '🪙', multiplier: 2, weight: 35, desc: '코인 획득량이 2배가 됩니다!' },
  { name: '코인 3배 이벤트', icon: '💰', multiplier: 3, weight: 15, desc: '코인 획득량이 3배가 됩니다!' },
  { name: '코인 1.5배 이벤트', icon: '✨', multiplier: 1.5, weight: 25, desc: '코인 획득량이 1.5배가 됩니다!' },
  { name: '대박 코인 이벤트', icon: '🎉', multiplier: 5, weight: 5, desc: '코인 획득량이 5배가 됩니다!' },
  { name: '연료 절약 이벤트', icon: '⛽', multiplier: 1, weight: 20, desc: '특별 이벤트가 진행 중입니다. 코인 보너스는 없어요!' }
];

let randomEventState;
try { randomEventState = JSON.parse(localStorage.getItem(RANDOM_EVENT_STORAGE_KEY) || 'null'); } catch { randomEventState = null; }
if (!randomEventState || !Number.isFinite(randomEventState.nextStartAt)) {
  randomEventState = { activeUntil: 0, nextStartAt: Date.now() + RANDOM_EVENT_CYCLE, eventIndex: -1 };
  try { localStorage.setItem(RANDOM_EVENT_STORAGE_KEY, JSON.stringify(randomEventState)); } catch {}
}

let activeRandomEvent = null;

function chooseRandomEvent() {
  const totalWeight = RANDOM_EVENT_TYPES.reduce((sum, item) => sum + item.weight, 0);
  let roll = Math.random() * totalWeight;
  for (let i = 0; i < RANDOM_EVENT_TYPES.length; i++) {
    roll -= RANDOM_EVENT_TYPES[i].weight;
    if (roll < 0) return i;
  }
  return 0;
}

function updateRandomEventTimer() {
  const now = Date.now();
  if (randomEventState.activeUntil > 0 && now < randomEventState.activeUntil) {
    activeRandomEvent = RANDOM_EVENT_TYPES[randomEventState.eventIndex] || null;
  } else {
    activeRandomEvent = null;
    if (randomEventState.activeUntil > 0 && now >= randomEventState.activeUntil) {
      randomEventState.activeUntil = 0;
      randomEventState.eventIndex = -1;
    }
    while (now >= randomEventState.nextStartAt + RANDOM_EVENT_DURATION) {
      randomEventState.nextStartAt += RANDOM_EVENT_CYCLE;
    }
    if (now >= randomEventState.nextStartAt && now < randomEventState.nextStartAt + RANDOM_EVENT_DURATION) {
      if (randomEventState.eventIndex < 0) randomEventState.eventIndex = chooseRandomEvent();
      randomEventState.activeUntil = randomEventState.nextStartAt + RANDOM_EVENT_DURATION;
      activeRandomEvent = RANDOM_EVENT_TYPES[randomEventState.eventIndex] || null;
    }
    if (now >= randomEventState.nextStartAt + RANDOM_EVENT_DURATION) {
      randomEventState.nextStartAt += RANDOM_EVENT_CYCLE;
    }
    try { localStorage.setItem(RANDOM_EVENT_STORAGE_KEY, JSON.stringify(randomEventState)); } catch {}
  }

  const isActive = !!activeRandomEvent && now < randomEventState.activeUntil;
  const target = isActive ? randomEventState.activeUntil : randomEventState.nextStartAt;
  const left = Math.max(0, target - now);
  const seconds = Math.ceil(left / 1000);
  const hh = Math.floor(seconds / 3600);
  const mm = Math.floor((seconds % 3600) / 60);
  const ss = seconds % 60;

  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('randomEventCountdown', `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`);
  set('randomEventCountdownLabel', isActive ? '이벤트 종료까지' : '이벤트 시작까지');
  set('randomEventIcon', isActive ? activeRandomEvent.icon : '🎁');
  set('randomEventStatus', isActive ? `${activeRandomEvent.name} 진행 중 · ${activeRandomEvent.desc}` : '다음 랜덤 이벤트를 기다리는 중');
  document.getElementById('randomEventPanel')?.classList.toggle('border-fuchsia-300', isActive);

  const phaseDuration = isActive ? RANDOM_EVENT_DURATION : (RANDOM_EVENT_CYCLE - RANDOM_EVENT_DURATION);
  const progress = Math.max(0, Math.min(100, (1 - left / phaseDuration) * 100));
  const progEl = document.getElementById('randomEventProgress');
  if (progEl) progEl.style.width = `${progress}%`;
}

function getRandomEventCoinMultiplier() {
  return (activeRandomEvent && Date.now() < randomEventState.activeUntil) ? activeRandomEvent.multiplier : 1;
}

setInterval(updateRandomEventTimer, 1000);
updateRandomEventTimer();

// ----------------------------------------------------------------------------
// 3. 전국 및 가상 국제 고속도로 노선 프리셋 (DRY Factory Helper)
// ----------------------------------------------------------------------------
const ROUTE_TOD_META = Object.freeze({
  day:    { id: 'day',    icon: '☀️', label: '클리어 데이',   timeText: '13:30 낮',   badgeCls: 'bg-sky-500/20 text-sky-200 border border-sky-400/40' },
  sunset: { id: 'sunset', icon: '🌇', label: '골든아워 노을', timeText: '18:10 노을', badgeCls: 'bg-amber-500/20 text-amber-200 border border-amber-400/45' },
  night:  { id: 'night',  icon: '🌃', label: '네온 야경',     timeText: '22:40 야간', badgeCls: 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/45' },
  dawn:   { id: 'dawn',   icon: '🌅', label: '로즈 여명',     timeText: '05:45 새벽', badgeCls: 'bg-rose-500/20 text-rose-200 border border-rose-400/45' }
});

const ROUTE_WEATHER_META = Object.freeze({
  sunny:         { id: 'sunny',         icon: '☀️', label: '맑음 · 해쨍쨍',   badgeCls: 'bg-yellow-500/20 text-yellow-200 border border-yellow-400/50' },
  partly_cloudy: { id: 'partly_cloudy', icon: '⛅', label: '구름조금 · 해',    badgeCls: 'bg-sky-500/20 text-sky-200 border border-sky-400/45' },
  cloudy:        { id: 'cloudy',        icon: '☁️', label: '흐림 · 짙은구름',  badgeCls: 'bg-slate-500/30 text-slate-200 border border-slate-400/45' },
  rain:          { id: 'rain',          icon: '🌧️', label: '비 · 우천주행',    badgeCls: 'bg-blue-500/25 text-blue-200 border border-blue-400/50' },
  storm:         { id: 'storm',         icon: '⛈️', label: '폭우 · 번개',      badgeCls: 'bg-indigo-600/30 text-indigo-200 border border-indigo-400/55' },
  snow:          { id: 'snow',          icon: '❄️', label: '눈 · 설경주행',    badgeCls: 'bg-cyan-500/20 text-cyan-100 border border-cyan-300/50' },
  fog:           { id: 'fog',           icon: '🌫️', label: '안개 주의',        badgeCls: 'bg-zinc-500/30 text-zinc-200 border border-zinc-400/45' }
});
window.ROUTE_TOD_META = ROUTE_TOD_META;
window.ROUTE_WEATHER_META = ROUTE_WEATHER_META;

const ROUTE_ROAD_NAMES = Object.freeze({
  incheon: '경인·제2경인고속도로 (120호선)',
  ulleungdo: '영동·동해울릉해상고속도로 (50호선)',
  dokdo: '영동·독도해상고속도로 (50호선)',
  geoje: '통영대전·거제고속도로 (35호선)',
  yangyang: '서울양양고속도로 (60호선)',
  cheongju: '중부고속도로 (35호선)',
  jeju: '호남·제주해상고속도로 (25호선)',
  busan: '경부고속도로 (1호선)',
  daegu: '중부내륙고속도로 (45호선)',
  jinju: '대전통영고속도로 (35호선)',
  gwangju: '천안논산·호남고속도로 (25호선)',
  pohang: '중부내륙·대구포항고속도로 (20호선)',
  gangneung: '영동고속도로 (50호선)',
  jeonju: '호남고속도로 (25호선)',
  yeosu: '순천완주고속도로 (27호선)',
  chuncheon: '서울춘천고속도로 (60호선)',
  daejeon: '경부고속도로 중부선 (1호선)',
  mokpo: '서해안고속도로 (15호선)',
  ulsan: '경부·울산고속도로 (16호선)',
  sokcho: '서울양양·동해고속도로 (60호선)',
  andong: '중앙고속도로 (55호선)',
  gunsan: '서해안·군산고속도로 (15호선)',
  pocheon: '세종포천고속도로 (29호선)',
  pyeongtaek: '평택파주고속도로 (17호선)',
  namhae: '대전통영·남해고속도로 (10호선)',
  ganghwa: '계양강화고속도로 (강화대교선)',
  gyodong: '강화·교동해상도로 (교동대교선)',
  yeongjong: '인천국제공항고속도로 (130호선)',
  daebudo: '시화방조제·대부해안고속화도로',
  seonjaedo: '시화·선재대교해안도로',
  paju: '서울문산고속도로 (17호선)',
  wonju: '광주원주고속도로 (52호선)',
  chungju: '중부내륙고속도로 충주선 (45호선)',
  jecheon: '평택제천고속도로 (40호선)',
  namwon: '광주대구·완주남원고속도로 (12호선)',
  beijing: '한중 서해횡단 아시안하이웨이 (AH1)',
  pyongyang: '평화통일고속도로 (1호선 북부연장)',
  jeju_okinawa: '동중국해 국제해상고속도로 (J-OK)',
  jeju_hanoi: '동아시아 남부초장거리 해상고속도로 (AH14)',
  seoul_osaka: '한일 대한해협 해상고속도로 (AH1-OS)',
  seoul_tokyo: '한일 도쿄횡단 국제고속도로 (AH1-TYO)',
  seoul_chuncheon: '서울양양고속도로 춘천선 (60호선)',
  seoul_jeonju: '논산천안·호남고속도로 (25호선)',
  seoul_pohang: '상주영천·새만금포항고속도로 (20호선)',
  busan_gwangju: '남해고속도로 (10호선)',
  daejeon_mokpo: '호남·서해안연결고속도로 (25호선)',
  daegu_gangneung: '중앙·동해안고속도로 (65호선)',
  gwangju_yeosu: '남해·여수순천고속도로 (10호선)',
  cheongju_sokcho: '충북·강원내륙고속도로 (40호선)',
  jeonju_busan: '광주대구·남해지선고속도로 (12호선)',
  jeju_seogwipo: '평화로·한라산횡단도로 (1135번)',
  incheon_jeju_fiction: '서해 해저초고속도로 (15호선 연장)',
  busan_ulleung_fiction: '동해 해상고속도로 (65호선 연장)',
  mokpo_jeju_fiction: '남해 해저터널 고속도로 (15호선 남부)',
  gangneung_jeju_fiction: '동해·남해 한반도종단고속도로 (65호선)',
  yeosu_geoje_fiction: '남해안 바다순환고속도로 (10호선 해안)',
  sokcho_ulsan_fiction: '동해고속도로 전구간 (65호선)',
  gunsan_heuksando_fiction: '서해 군도연결 해상고속도로',
  gwangju_gangneung_fiction: '백두대간 직통고속도로 (12·50호선)',
  pohang_jeju_fiction: '남동해 해저고속도로 (65호선 남부)',
  daejeon_baengnyeong_fiction: '서해횡단 백령해상고속도로',
  seoul_sejong: '서울세종고속도로 (29호선)',
  seoul_changwon: '중부내륙·남해고속도로 (45호선)',
  seoul_wonju: '제2영동고속도로 (52호선)',
  seoul_fukuoka_fiction: '한일 해저터널 고속도로 (AH1-FK)',
  seoul_taipei: '동중국해 타이베이 해상고속도로 (AH1-TP)',
  seoul_shanghai: '한중 상하이 해상고속도로 (AH1-SH)',
  seoul_hongkong: '동아시아 홍콩 해상고속도로 (AH1-HK)',
  seoul_singapore: '범아시아 종단 국제고속도로 (AH2-SG)',
  seoul_vladivostok: '유라시아 동해안 국제고속도로 (AH6-VL)'
});

// 특정 산악·내륙·해저 터널 구간이 있는 노선만 터널 지정 (평지·도심 노선은 터널 없음)
const ROUTE_TUNNELS = Object.freeze({
  ulleungdo: '대관령·평창터널',
  dokdo: '대관령터널',
  geoje: '육십령·덕유산터널',
  yangyang: '인제양양터널 (11km)',
  busan: '추풍령·황간터널',
  daegu: '문경새재터널',
  jinju: '육십령터널',
  pohang: '문경새재·영천터널',
  gangneung: '대관령·둔내터널',
  yeosu: '남원·순천터널',
  chuncheon: '가평·강촌터널',
  ulsan: '추풍령·언양터널',
  sokcho: '인제양양·미시령터널',
  andong: '죽령·문경터널',
  namhae: '덕유산·진주터널',
  wonju: '양평·원주터널',
  chungju: '이천·충주터널',
  jecheon: '치악산·제천터널',
  namwon: '육십령·장수터널',
  seoul_chuncheon: '가평·강촌터널',
  seoul_pohang: '문경새재터널',
  daegu_gangneung: '청송·백두대간터널',
  cheongju_sokcho: '영월·태백산맥터널',
  jeonju_busan: '지리산·함양터널',
  incheon_jeju_fiction: '서해 해저터널',
  mokpo_jeju_fiction: '진도·남해 해저터널',
  gangneung_jeju_fiction: '동해·남해 해저터널',
  yeosu_geoje_fiction: '남해 해저터널',
  gwangju_gangneung_fiction: '백두대간 직통터널',
  pohang_jeju_fiction: '대한해협 해저터널',
  seoul_changwon: '김천·밀양터널',
  seoul_wonju: '제2영동·양평터널',
  seoul_fukuoka_fiction: '대한해협 해저터널'
});

let __routeSeqIndex = 0;
function inferRouteTimeOfDay(id, title, isSeaBridge) {
  const s = `${id} ${title}`;
  if (/강릉|속초|양양|울릉|독도|포항|동해|블라디보스토크|춘천|원주|제천/.test(s)) return 'dawn';
  if (/부산|인천|대구|울산|도쿄|오사카|상하이|홍콩|싱가포르|타이베이|후쿠오카|베이징|평양|창원/.test(s)) return 'night';
  if (isSeaBridge || /제주|거제|여수|남해|목포|군산|전주|강화|교동|영종|대부|선재|백령|흑산/.test(s)) return 'sunset';
  const cycle = ['day', 'sunset', 'dawn', 'night'];
  return cycle[__routeSeqIndex % cycle.length];
}

function inferRouteWeather(id, title, isSeaBridge, seqIdx) {
  const s = `${id} ${title}`;
  if (/강릉|평창|블라디보스토크|제천|청주.*속초|원주/.test(s)) return seqIdx % 2 === 0 ? 'snow' : 'partly_cloudy';
  if (/속초|양양|춘천|가평|파주/.test(s)) return seqIdx % 2 === 0 ? 'fog' : 'sunny';
  if (/제주|오키나와|타이베이|홍콩|하노이|싱가포르/.test(s)) return ['partly_cloudy', 'rain', 'sunny', 'storm'][seqIdx % 4];
  if (isSeaBridge) return ['partly_cloudy', 'sunny', 'cloudy', 'rain', 'fog'][seqIdx % 5];
  const cycle = ['sunny', 'partly_cloudy', 'cloudy', 'rain', 'sunny', 'fog', 'storm', 'snow'];
  return cycle[seqIdx % cycle.length];
}

function defineRoute(id, title, totalDist, waypointPairs, seaBridgeStartDist = null, explicitTod = null, explicitRoadName = null, explicitWeather = null) {
  const isSea = seaBridgeStartDist !== null;
  const timeOfDay = explicitTod || inferRouteTimeOfDay(id, title, isSea);
  const weather = explicitWeather || inferRouteWeather(id, title, isSea, __routeSeqIndex);
  const roadName = explicitRoadName || ROUTE_ROAD_NAMES[id] || `${title.replace(/\s*\(.*\)/, '')} 고속도로`;
  const tunnelName = ROUTE_TUNNELS[id] || null;
  __routeSeqIndex++;
  const route = {
    id,
    title,
    roadName,
    hasTunnel: Boolean(tunnelName),
    tunnelName,
    totalDist,
    timeOfDay,
    weather,
    waypoints: waypointPairs.map(([name, dist]) => ({ name, dist }))
  };
  if (isSea) {
    route.isSeaBridge = true;
    route.seaBridgeStartDist = seaBridgeStartDist;
  }
  return route;
}

const ROUTE_DATA = [
  defineRoute('incheon', '서울 ➔ 인천', 70, [['서울', 0], ['성남', 8], ['안양', 15], ['광명', 22], ['부천', 30], ['김포', 38], ['인천공항', 48], ['송도', 56], ['인천항', 64], ['인천', 70]]),
  defineRoute('ulleungdo', '서울 ➔ 울릉도 (해상대교)', 350, [['서울', 0], ['양평', 40], ['원주', 85], ['평창', 130], ['강릉', 175], ['묵호', 200], ['동해', 220], ['해상대교1', 260], ['해상대교2', 310], ['울릉도', 350]], 220),
  defineRoute('dokdo', '서울 ➔ 독도 (해상대교)', 440, [['서울', 0], ['원주', 85], ['강릉', 175], ['동해', 220], ['삼척', 250], ['울릉도', 330], ['해상대교1', 370], ['해상대교2', 410], ['동도', 430], ['독도', 440]], 220),
  defineRoute('geoje', '서울 ➔ 거제', 400, [['서울', 0], ['수원', 40], ['천안', 85], ['대전', 140], ['덕유산', 185], ['함양', 230], ['산청', 270], ['진주', 310], ['사천', 340], ['통영', 380], ['거제', 400]]),
  defineRoute('yangyang', '서울 ➔ 양양', 180, [['서울', 0], ['남양주', 20], ['가평', 45], ['춘천', 70], ['홍천', 95], ['인제', 120], ['설악', 140], ['속초', 160], ['낙산', 170], ['양양', 180]]),
  defineRoute('cheongju', '서울 ➔ 청주', 130, [['서울', 0], ['하남', 15], ['광주', 30], ['이천', 50], ['음성', 70], ['진천', 85], ['증평', 100], ['오창', 110], ['청주공항', 120], ['청주', 130]]),
  defineRoute('jeju', '서울 ➔ 제주도 (해상대교)', 480, [['서울', 0], ['천안', 80], ['대전', 140], ['전주', 210], ['광주', 280], ['목포', 340], ['해남', 380], ['완도', 410], ['해상대교', 450], ['제주', 480]], 410),
  defineRoute('busan', '서울 ➔ 부산', 390, [['서울', 0], ['수원', 35], ['천안', 80], ['청주', 115], ['대전', 150], ['황간', 200], ['구미', 245], ['대구', 285], ['경주', 325], ['울산', 355], ['부산', 390]]),
  defineRoute('daegu', '서울 ➔ 대구', 280, [['서울', 0], ['성남', 25], ['이천', 60], ['충주', 105], ['문경', 145], ['점촌', 170], ['상주', 195], ['구미', 225], ['군위', 255], ['대구', 280]]),
  defineRoute('jinju', '서울 ➔ 진주', 320, [['서울', 0], ['의왕', 25], ['오산', 50], ['천안', 85], ['대전', 140], ['금산', 175], ['무주', 205], ['장수', 240], ['함양', 275], ['진주', 320]]),
  defineRoute('gwangju', '서울 ➔ 광주', 300, [['서울', 0], ['수원', 35], ['천안', 80], ['공주', 120], ['논산', 155], ['정안', 180], ['익산', 210], ['전주', 235], ['정읍', 265], ['광주', 300]]),
  defineRoute('pohang', '서울 ➔ 포항', 360, [['서울', 0], ['성남', 25], ['이천', 65], ['충주', 110], ['문경', 155], ['상주', 195], ['김천', 235], ['대구', 285], ['영천', 325], ['포항', 360]]),
  defineRoute('gangneung', '서울 ➔ 강릉', 220, [['서울', 0], ['구리', 20], ['남양주', 35], ['양평', 65], ['홍천', 100], ['횡성', 130], ['평창', 165], ['대관령', 190], ['강릉IC', 205], ['강릉', 220]]),
  defineRoute('jeonju', '서울 ➔ 전주', 245, [['서울', 0], ['수원', 30], ['평택', 60], ['천안', 85], ['공주', 120], ['논산', 150], ['익산', 185], ['삼례', 210], ['전주IC', 230], ['전주', 245]]),
  defineRoute('yeosu', '서울 ➔ 여수', 380, [['서울', 0], ['수원', 35], ['천안', 80], ['대전', 135], ['논산', 180], ['전주', 225], ['남원', 270], ['순천', 325], ['여수IC', 360], ['여수', 380]]),
  defineRoute('chuncheon', '서울 ➔ 춘천', 105, [['서울', 0], ['구리', 15], ['남양주', 28], ['마석', 42], ['가평', 62], ['청평', 72], ['강촌', 88], ['춘천IC', 98], ['춘천', 105]]),
  defineRoute('daejeon', '서울 ➔ 대전', 165, [['서울', 0], ['성남', 20], ['오산', 48], ['평택', 65], ['천안', 88], ['공주', 125], ['세종', 145], ['유성', 157], ['대전', 165]]),
  defineRoute('mokpo', '서울 ➔ 목포', 360, [['서울', 0], ['수원', 35], ['평택', 65], ['천안', 90], ['공주', 135], ['논산', 170], ['익산', 215], ['광주', 285], ['나주', 325], ['무안', 345], ['목포', 360]]),
  defineRoute('ulsan', '서울 ➔ 울산', 410, [['서울', 0], ['수원', 35], ['천안', 80], ['대전', 145], ['김천', 215], ['구미', 255], ['대구', 300], ['영천', 340], ['경주', 375], ['언양', 395], ['울산', 410]]),
  defineRoute('sokcho', '서울 ➔ 속초', 205, [['서울', 0], ['구리', 18], ['남양주', 32], ['가평', 58], ['춘천', 85], ['홍천', 115], ['인제', 150], ['미시령', 175], ['속초IC', 195], ['속초', 205]]),
  defineRoute('andong', '서울 ➔ 안동', 270, [['서울', 0], ['성남', 22], ['이천', 58], ['충주', 105], ['문경', 150], ['상주', 190], ['의성', 235], ['안동IC', 260], ['안동', 270]]),
  defineRoute('gunsan', '서울 ➔ 군산', 230, [['서울', 0], ['수원', 32], ['평택', 62], ['천안', 88], ['공주', 125], ['논산', 158], ['익산', 195], ['군산IC', 220], ['군산', 230]]),
  defineRoute('pocheon', '서울 ➔ 포천', 65, [['서울', 0], ['의정부', 18], ['양주', 32], ['송우리', 45], ['포천IC', 58], ['포천', 65]]),
  defineRoute('pyeongtaek', '서울 ➔ 평택', 85, [['서울', 0], ['과천', 18], ['의왕', 32], ['수원', 48], ['오산', 65], ['송탄', 76], ['평택', 85]]),
  defineRoute('namhae', '서울 ➔ 남해', 410, [['서울', 0], ['수원', 35], ['천안', 80], ['대전', 145], ['진주', 330], ['사천', 365], ['창선·삼천포대교', 390], ['남해', 410]]),
  defineRoute('ganghwa', '서울 ➔ 강화도 (해상대교)', 75, [['서울', 0], ['김포', 30], ['양촌', 42], ['강화대교 진입', 55], ['강화대교', 62], ['강화읍', 70], ['강화도', 75]], 55),
  defineRoute('gyodong', '서울 ➔ 교동도 (해상대교)', 95, [['서울', 0], ['김포', 30], ['강화읍', 65], ['교동대교 진입', 72], ['교동대교', 82], ['교동면', 90], ['교동도', 95]], 72),
  defineRoute('yeongjong', '서울 ➔ 영종도 (해상대교)', 65, [['서울', 0], ['부천', 22], ['인천', 35], ['영종대교 진입', 42], ['영종대교', 52], ['운서동', 60], ['영종도', 65]], 42),
  defineRoute('daebudo', '서울 ➔ 대부도 (해상대교)', 90, [['서울', 0], ['안산', 42], ['시화호', 58], ['시화방조제', 65], ['시화나래휴게소', 75], ['방아머리선착장', 85], ['대부도', 90]], 65),
  defineRoute('seonjaedo', '서울 ➔ 선재도 (해상대교)', 105, [['서울', 0], ['안산', 42], ['대부도', 75], ['선재대교 진입', 78], ['선재대교', 88], ['선재마을', 98], ['선재도', 105]], 78),
  defineRoute('paju', '서울 ➔ 파주', 65, [['서울', 0], ['은평', 12], ['고양', 25], ['일산', 35], ['운정', 48], ['금촌', 57], ['파주', 65]]),
  defineRoute('wonju', '서울 ➔ 원주', 125, [['서울', 0], ['구리', 18], ['남양주', 32], ['양평', 62], ['여주', 88], ['문막', 112], ['원주', 125]]),
  defineRoute('chungju', '서울 ➔ 충주', 145, [['서울', 0], ['하남', 18], ['이천', 55], ['장호원', 88], ['감곡', 108], ['앙성', 125], ['충주', 145]]),
  defineRoute('jecheon', '서울 ➔ 제천', 175, [['서울', 0], ['하남', 18], ['이천', 55], ['여주', 85], ['원주', 130], ['신림', 150], ['제천', 175]]),
  defineRoute('namwon', '서울 ➔ 남원', 315, [['서울', 0], ['수원', 35], ['천안', 82], ['대전', 145], ['금산', 185], ['무주', 225], ['장수', 275], ['남원', 315]]),
  defineRoute('beijing', '서울 ➔ 베이징 (가상 해상대교)', 980, [['서울', 0], ['인천', 45], ['인천국제항', 65], ['서해 해상대교 진입', 260], ['서해 해상대교 구간 1', 390], ['서해 해상대교 구간 2', 540], ['중국 연안 연결구간', 690], ['톈진', 850], ['랑팡', 930], ['베이징', 980]], 260),
  defineRoute('pyongyang', '서울 ➔ 평양 (가상 해상대교)', 310, [['서울', 0], ['고양', 25], ['파주', 55], ['서해 해상대교 진입', 95], ['해상대교 구간 1', 150], ['해상대교 구간 2', 205], ['북측 연결구간', 245], ['개성', 275], ['평양', 310]], 95),
  defineRoute('jeju_okinawa', '제주도 ➔ 오키나와 (가상 해상대교)', 820, [['제주도', 0], ['서귀포 해상대교 진입', 35], ['동중국해 해상대교 1구간', 220], ['동중국해 해상대교 2구간', 430], ['아마미 해상 연결구간', 610], ['나고', 740], ['오키나와', 820]], 35),
  defineRoute('jeju_hanoi', '제주도 ➔ 베트남 하노이 (가상 국제 해상대교 · 연료 3,000 이상만 가능)', 2650, [['제주도', 0], ['제주 남부 해상대교 진입', 45], ['동중국해 해상대교 1구간', 420], ['중국 남부 해상 연결구간', 950], ['하이난 연결구간', 1480], ['베트남 북부 연결구간', 2100], ['하이퐁', 2480], ['하노이', 2650]], 45),
  defineRoute('seoul_osaka', '서울 ➔ 오사카 (가상 국제 해상대교)', 950, [['서울', 0], ['수원', 45], ['대전', 165], ['부산', 390], ['부산 국제 해상대교 진입', 430], ['대한해협 해상대교', 570], ['쓰시마 연결구간', 650], ['규슈 연결구간', 760], ['고베', 900], ['오사카', 950]], 120),
  defineRoute('seoul_tokyo', '서울 ➔ 도쿄 (가상 국제 해상대교)', 1180, [['서울', 0], ['수원', 45], ['대전', 165], ['대구', 280], ['부산', 390], ['부산 국제 해상대교 진입', 430], ['대한해협 해상대교', 570], ['쓰시마 연결구간', 650], ['규슈 연결구간', 760], ['히로시마', 900], ['나고야', 1080], ['도쿄', 1180]], 120),
  defineRoute('seoul_chuncheon', '서울 ➔ 춘천', 110, [['서울', 0], ['구리', 18], ['남양주', 32], ['가평', 65], ['강촌', 88], ['춘천', 110]]),
  defineRoute('seoul_jeonju', '서울 ➔ 전주', 230, [['서울', 0], ['안성', 55], ['천안', 85], ['공주', 125], ['논산', 165], ['익산', 200], ['전주', 230]]),
  defineRoute('seoul_pohang', '서울 ➔ 포항', 360, [['서울', 0], ['이천', 55], ['충주', 110], ['문경', 165], ['김천', 225], ['대구', 290], ['영천', 325], ['포항', 360]]),
  defineRoute('busan_gwangju', '부산 ➔ 광주', 270, [['부산', 0], ['창원', 35], ['진주', 85], ['사천', 115], ['남해 연결 구간', 150], ['순천', 210], ['나주', 245], ['광주', 270]]),
  defineRoute('daejeon_mokpo', '대전 ➔ 목포', 220, [['대전', 0], ['논산', 45], ['익산', 85], ['김제', 115], ['정읍', 150], ['영암', 190], ['목포', 220]]),
  defineRoute('daegu_gangneung', '대구 ➔ 강릉', 250, [['대구', 0], ['영천', 35], ['청송', 85], ['영덕', 125], ['울진', 175], ['삼척', 215], ['강릉', 250]]),
  defineRoute('gwangju_yeosu', '광주 ➔ 여수', 120, [['광주', 0], ['보성', 45], ['벌교', 70], ['순천', 90], ['여수', 120]]),
  defineRoute('cheongju_sokcho', '청주 ➔ 속초', 240, [['청주', 0], ['증평', 25], ['충주', 70], ['제천', 110], ['영월', 150], ['평창', 190], ['양양', 220], ['속초', 240]]),
  defineRoute('jeonju_busan', '전주 ➔ 부산', 190, [['전주', 0], ['남원', 45], ['함양', 85], ['거창', 115], ['합천', 145], ['창녕', 165], ['부산', 190]]),
  defineRoute('jeju_seogwipo', '제주공항 ➔ 서귀포', 45, [['제주공항', 0], ['제주시', 8], ['애월', 18], ['한라산 남쪽 구간', 30], ['서귀포', 45]]),
  defineRoute('incheon_jeju_fiction', '인천 ➔ 제주 (가상 서해 해저고속도로)', 520, [['인천', 0], ['영종도', 65], ['가상 서해 해저터널 입구', 130], ['서해 해저터널 1구간', 195], ['서해 해저터널 2구간', 260], ['가상 해상 휴게섬', 325], ['제주 북부 진입', 390], ['제주시', 455], ['제주공항', 520]], 120),
  defineRoute('busan_ulleung_fiction', '부산 ➔ 울릉도 (가상 동해 해상고속도로)', 390, [['부산', 0], ['울산', 49], ['경주', 98], ['포항', 146], ['가상 동해 해상대교 입구', 195], ['동해 해상대교 1구간', 244], ['해상 휴게섬', 292], ['동해 해상대교 2구간', 341], ['울릉도', 390]], 95),
  defineRoute('mokpo_jeju_fiction', '목포 ➔ 제주 (가상 남해 해저터널)', 210, [['목포', 0], ['진도', 30], ['가상 진도 해저터널', 60], ['해상 인공섬', 90], ['가상 제주 해저터널', 120], ['제주 서부 진입', 150], ['한림', 180], ['제주시', 210]], 55),
  defineRoute('gangneung_jeju_fiction', '강릉 ➔ 제주 (가상 동해·남해 횡단도로)', 680, [['강릉', 0], ['동해', 68], ['삼척', 136], ['가상 동해 해상대교', 204], ['울릉 연결구간', 272], ['가상 동해 횡단터널', 340], ['부산', 408], ['거제', 476], ['가상 남해 해저터널', 544], ['제주 동부', 612], ['제주시', 680]], 180),
  defineRoute('yeosu_geoje_fiction', '여수 ➔ 거제 (가상 남해 바다순환도로)', 160, [['여수', 0], ['돌산 가상대교', 27], ['가상 남해 해상 휴게섬', 53], ['남해 가상 해상대교', 80], ['통영', 107], ['가상 해저터널', 133], ['거제', 160]], 45),
  defineRoute('sokcho_ulsan_fiction', '속초 ➔ 울산 (가상 동해안 해상고속도로)', 330, [['속초', 0], ['양양', 33], ['강릉', 66], ['동해', 99], ['삼척', 132], ['가상 동해 해상교량', 165], ['울진', 198], ['영덕', 231], ['포항', 264], ['경주', 297], ['울산', 330]], 80),
  defineRoute('gunsan_heuksando_fiction', '군산 ➔ 흑산도 (가상 서해 군도 연결도로)', 250, [['군산', 0], ['고군산군도', 42], ['가상 선유 해상대교', 83], ['가상 비안도 연결교', 125], ['가상 서해 해상휴게섬', 167], ['가거도 연결구간', 208], ['흑산도', 250]], 70),
  defineRoute('gwangju_gangneung_fiction', '광주 ➔ 강릉 (가상 백두대간 직통터널)', 290, [['광주', 0], ['담양', 48], ['가상 무주 직통터널', 97], ['가상 백두대간 지하도로', 145], ['평창', 193], ['정선', 242], ['강릉', 290]]),
  defineRoute('pohang_jeju_fiction', '포항 ➔ 제주 (가상 남동해 해저고속도로)', 570, [['포항', 0], ['경주', 71], ['울산', 142], ['부산', 214], ['가상 대한해협 해저터널', 285], ['가상 해상 환승섬', 356], ['가상 남해 해저터널', 428], ['제주 동부', 499], ['서귀포', 570]], 150),
  defineRoute('daejeon_baengnyeong_fiction', '대전 ➔ 백령도 (가상 서해 횡단고속도로)', 430, [['대전', 0], ['세종', 54], ['천안', 108], ['평택', 161], ['인천', 215], ['가상 강화 연결대교', 269], ['가상 서해 해상대교', 322], ['해상 휴게섬', 376], ['백령도', 430]], 115),
  defineRoute('seoul_sejong', '서울 ➔ 세종', 135, [['서울', 0], ['성남', 18], ['용인', 38], ['안성', 62], ['천안', 82], ['공주', 112], ['세종', 135]]),
  defineRoute('seoul_changwon', '서울 ➔ 창원', 365, [['서울', 0], ['수원', 35], ['천안', 82], ['대전', 145], ['김천', 205], ['대구', 265], ['밀양', 320], ['창원', 365]]),
  defineRoute('seoul_wonju', '서울 ➔ 원주', 125, [['서울', 0], ['구리', 18], ['남양주', 32], ['양평', 65], ['횡성', 98], ['원주', 125]]),
  defineRoute('seoul_fukuoka_fiction', '서울 ➔ 후쿠오카 (가상 한일 해저고속도로)', 620, [['서울', 0], ['수원', 45], ['천안', 105], ['대전', 165], ['대구', 245], ['부산', 405], ['가상 대한해협 해저터널 입구', 455], ['가상 대한해협 해저터널', 510], ['가상 쓰시마 연결구간', 555], ['후쿠오카', 620]], 405),
  defineRoute('seoul_taipei', '서울 ➔ 타이베이 (가상 국제 해상대교)', 1450, [['서울', 0], ['수원', 45], ['대전', 165], ['대구', 280], ['부산', 405], ['남해 해상 연결구간', 650], ['동중국해 해상대교 1구간', 900], ['동중국해 해상대교 2구간', 1180], ['대만 북부 연결구간', 1370], ['타이베이', 1450]], 405),
  defineRoute('seoul_shanghai', '서울 ➔ 상하이 (가상 국제 해상대교)', 1250, [['서울', 0], ['인천', 45], ['인천 국제항', 70], ['서해 해상대교 1구간', 350], ['서해 해상대교 2구간', 650], ['중국 산둥 연결구간', 850], ['난퉁', 1080], ['쑤저우', 1180], ['상하이', 1250]], 260),
  defineRoute('seoul_hongkong', '서울 ➔ 홍콩 (가상 국제 해상대교)', 2350, [['서울', 0], ['인천', 45], ['서해 해상대교 진입', 260], ['중국 동부 연결구간', 780], ['항저우', 1250], ['푸저우', 1700], ['샤먼', 1950], ['선전', 2250], ['홍콩', 2350]], 260),
  defineRoute('seoul_singapore', '서울 ➔ 싱가포르 (가상 국제 해상대교)', 4800, [['서울', 0], ['인천', 45], ['서해 해상대교', 260], ['중국 동부 연결구간', 1100], ['광저우', 1900], ['난닝', 2700], ['하노이 인근 연결구간', 3300], ['방콕', 3950], ['쿠알라룸푸르', 4550], ['싱가포르', 4800]], 260),
  defineRoute('seoul_vladivostok', '서울 ➔ 블라디보스토크 (가상 국제 해상대교)', 1050, [['서울', 0], ['춘천', 110], ['속초', 205], ['동해안 해상 연결구간', 360], ['동해 해상대교 1구간', 570], ['동해 해상대교 2구간', 780], ['러시아 연안 연결구간', 930], ['블라디보스토크', 1050]], 180)
];

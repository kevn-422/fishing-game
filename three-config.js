/**
 * ============================================================================
 * js/three-config.js
 * Three.js 3D 고속도로 설정 · 카탈로그 · 경제 저장소 · 오디오 퍼사드
 *
 * 적용된 클린코드 & 디자인 패턴:
 * - Single Source of Truth (CONFIG): 매직 넘버 제거 및 정책 중앙 집중화
 * - Repository + Observer Pattern (EconomyRepository): 보유 원화/환전/단속 상태 캡슐화
 * - Facade Pattern (HighwayAudio3D): Web Audio API 합성 사운드 단일 인터페이스
 * - Namespace Pattern (window.Highway3D): file:// 환경 CORS 없는 모듈 통신
 * ============================================================================
 */
((global) => {
  'use strict';

  const Highway3D = (global.Highway3D = global.Highway3D || {});

  // --------------------------------------------------------------------------
  // 1. 중앙 집중식 상수 설정 (Single Source of Truth)
  // --------------------------------------------------------------------------
  const CONFIG = Object.freeze({
    STORAGE_KEYS: Object.freeze({
      MONEY_KRW: 'highway_money_krw_v1'
    }),
    ECONOMY: Object.freeze({
      INITIAL_MONEY_KRW: 500000,      // 초기 지급 현금 50만원
      SPEEDING_FINE_KRW: 20000,       // 도로교통법(속도위반) 무인 CCTV 과태료 2만원
      SPEEDING_PENALTY_KRW: 9000,     // 도로교통법(속도위반) 경찰 현장 단속 범칙금 9천원
      YELLOW_LINE_FINE_KRW: 70000,    // 도로교통법(중앙선/황색실선 침범) CCTV 과태료 7만원
      YELLOW_LINE_PENALTY_KRW: 60000, // 도로교통법(중앙선/황색실선 침범) 경찰 현장 범칙금 6만원
      REFUEL_COST_KRW: 15000,         // 도로 옆 주유소 완충 비용
      EV_CHARGE_COST_KRW: 8000,       // 전기차 초급속 충전소 완충 비용
      EXCHANGE_RATE_KRW_PER_COIN: 1000 // 원화 ↔ 코인 환전 비율 (1,000원 = 1코인)
    }),
    ROAD: Object.freeze({
      LANE_X: Object.freeze([-5.8, -1.95, 1.95, 5.8]),
      WIDTH: 17.6,
      CHUNK_LEN: 90,
      NUM_CHUNKS: 9,
      ZONE_PATTERN: Object.freeze(['city', 'apartment', 'coastal', 'rural', 'city', 'rural', 'nature', 'apartment']),
      INITIAL_ZONES: Object.freeze(['city', 'apartment', 'coastal', 'apartment', 'city', 'coastal', 'nature', 'apartment', 'city'])
    }),
    SPEED_LIMITS: Object.freeze({
      WILDLIFE: 45,
      CONSTRUCTION: 60,
      CRASH_SITE: 60,
      APARTMENT: 80,
      RURAL: 90,
      DEFAULT: 100,
      NATURE: 110
    }),
    TRAFFIC: Object.freeze({
      AI_POOL_SIZE: 24,
      ZONE_MAX_ACTIVE: Object.freeze({
        city: 24,
        apartment: 20,
        coastal: 18,
        nature: 16,
        rural: 14
      }),
      DEBRIS_POOL_SIZE: 30,
      COIN_POOL_SIZE: 10
    }),
    MAJOR_CITIES: Object.freeze([
      '서울', '수원', '천안', '대전', '대구', '광주', '전주', '부산', '울산', '강릉', '인천'
    ]),
    CAMERA_LABELS: Object.freeze({
      chase: '3인칭 추격 시점',
      cockpit: '1인칭 차 내부 콕핏 시점',
      hood: '후드 레이싱 시점',
      engine: '3D 엔진 투시 시점'
    }),
    GEAR_MODES: Object.freeze({
      DRIVE: 'D',
      NEUTRAL: 'N'
    }),
    GEAR_LABELS: Object.freeze({
      D: '주행 (D)',
      N: '중립 (N)'
    }),
    ZONE_LABELS: Object.freeze({
      apartment: '🏢 아파트 인접 · 소음방지벽 구간',
      coastal: '🌊 해안 바다 고속도로 구간',
      city: '🏙️ 도심 고층 빌딩 구간',
      rural: '🏡 시골 마을 · 전원 주택 구간',
      nature: '⛰️ 교외 산악 고속도로 구간'
    })
  });

  // --------------------------------------------------------------------------
  // 2. 3D 고속도로 차량 10종 카탈로그 (요구사항 #2, #10)
  // --------------------------------------------------------------------------
  const CARS_3D_CATALOG = Object.freeze([
    {
      id: 'k_sedan',
      name: '아반떼 하이웨이',
      style: 'sedan',
      priceKRW: 0,
      priceCoins: 0,
      color: '#ef4444',
      accent: '#1e293b',
      maxSpeed: 205,
      accel: 78,
      lives: 3,
      engineLabel: '1.6L I4 가솔린',
      isElectric: false,
      icon: 'fa-car-side',
      desc: '균형 잡힌 주행 성능의 대한민국 대표 3D 준중형 세단',
      perkText: '3D 기본 차량 · 주행 수당 +5%',
      moneyMult: 1.05,
      coinBonus: 2,
      coinMultiplier: 1.05
    },
    {
      id: 'k_taxi',
      name: '쏘나타 옐로우 택시',
      style: 'taxi',
      priceKRW: 150000,
      priceCoins: 150,
      color: '#facc15',
      accent: '#111827',
      maxSpeed: 218,
      accel: 84,
      lives: 3,
      engineLabel: '2.0L LPG 터보',
      isElectric: false,
      icon: 'fa-taxi',
      desc: '지붕 택시 표시등과 체크무늬 사이드 라인이 돋보이는 고속 택시',
      perkText: '주행 수익(원화) +25% · 코인 +3',
      moneyMult: 1.25,
      coinBonus: 3,
      coinMultiplier: 1.1
    },
    {
      id: 'k_suv',
      name: '투싼 어반 SUV',
      style: 'suv',
      priceKRW: 300000,
      priceCoins: 300,
      color: '#10b981',
      accent: '#0f172a',
      maxSpeed: 228,
      accel: 82,
      lives: 4,
      engineLabel: '2.5L 4WD 터보',
      isElectric: false,
      icon: 'fa-truck-monster',
      desc: '높은 지상고, 루프랙, 강화 범퍼를 갖춘 튼튼한 3D 패밀리 SUV',
      perkText: '내구도 ❤️ 4 · 주행 수익 +15%',
      moneyMult: 1.15,
      coinBonus: 4,
      coinMultiplier: 1.12
    },
    {
      id: 'k_gt',
      name: '스팅어 GT 쿠페',
      style: 'coupe',
      priceKRW: 500000,
      priceCoins: 500,
      color: '#f97316',
      accent: '#18181b',
      maxSpeed: 258,
      accel: 108,
      lives: 3,
      engineLabel: '3.3L V6 트윈터보',
      isElectric: false,
      icon: 'fa-gauge-high',
      desc: '낮은 전고, 리어 윙, 듀얼 머플러를 장착한 고성능 GT 스포츠 쿠페',
      perkText: '부스터 충전 +25% · 주행 수익 +30%',
      moneyMult: 1.3,
      coinBonus: 5,
      coinMultiplier: 1.18
    },
    {
      id: 'k_police',
      name: '고속도로 암행 순찰차',
      style: 'police',
      priceKRW: 750000,
      priceCoins: 750,
      color: '#f8fafc',
      accent: '#1d4ed8',
      maxSpeed: 272,
      accel: 118,
      lives: 4,
      engineLabel: '3.5L V6 인터셉터',
      isElectric: false,
      icon: 'fa-shield-halved',
      desc: '적색/청색 교차 LED 경광등을 탑재한 고속도로 순찰 인터셉터',
      perkText: '강력한 가속 · 경찰 단속 추격 저항',
      moneyMult: 1.35,
      coinBonus: 6,
      coinMultiplier: 1.22
    },
    {
      id: 'k_ev',
      name: '아이오닉 EV 에어로',
      style: 'ev',
      priceKRW: 1000000,
      priceCoins: 1000,
      color: '#38bdf8',
      accent: '#0c4a6e',
      maxSpeed: 288,
      accel: 132,
      lives: 4,
      engineLabel: 'Dual Motor 800V EV',
      isElectric: true,
      icon: 'fa-bolt',
      desc: '픽셀 LED 라이트바와 유선형 에어로 바디의 초고효율 3D 전기차',
      perkText: '배터리 효율 +30% · 순간 가속 특화',
      moneyMult: 1.4,
      coinBonus: 8,
      coinMultiplier: 1.28,
      rangeKm: 3200
    },
    {
      id: 'k_truck',
      name: '윙바디 카고 트럭',
      style: 'truck',
      priceKRW: 1200000,
      priceCoins: 1200,
      color: '#64748b',
      accent: '#e2e8f0',
      maxSpeed: 215,
      accel: 74,
      lives: 6,
      engineLabel: '12.0L V8 디젤',
      isElectric: false,
      icon: 'fa-truck',
      desc: '대형 캡과 물류 컨테이너를 싣고 달리는 최강 내구도의 6륜 화물트럭',
      perkText: '초강력 내구도 ❤️ 6 · 화물 운송 수익 +55%',
      moneyMult: 1.55,
      coinBonus: 9,
      coinMultiplier: 1.3
    },
    {
      id: 'k_bus',
      name: '프리미엄 고속버스',
      style: 'bus',
      priceKRW: 1500000,
      priceCoins: 1500,
      color: '#2563eb',
      accent: '#f8fafc',
      maxSpeed: 226,
      accel: 80,
      lives: 6,
      engineLabel: '11.5L 코치 디젤',
      isElectric: false,
      icon: 'fa-bus',
      desc: '파노라마 대형 유리창과 우등 좌석 라인을 갖춘 장축 3D 고속버스',
      perkText: '승객 운임 수익 +65% · 내구도 ❤️ 6',
      moneyMult: 1.65,
      coinBonus: 10,
      coinMultiplier: 1.35
    },
    {
      id: 'k_supercar',
      name: '레드 V12 아펙스 슈퍼카',
      style: 'supercar',
      priceKRW: 2500000,
      priceCoins: 2500,
      color: '#dc2626',
      accent: '#111827',
      maxSpeed: 335,
      accel: 162,
      lives: 4,
      engineLabel: '6.5L V12 자연흡기',
      isElectric: false,
      icon: 'fa-fire',
      desc: '쐐기형 미드십 차체, 카본 리어윙, 쿼드 배기구의 트랙 슈퍼카',
      perkText: '최고속도 335km/h · 주행 수익 +80%',
      moneyMult: 1.8,
      coinBonus: 15,
      coinMultiplier: 1.5
    },
    {
      id: 'k_hypercar',
      name: '골드 솔라 하이퍼 GT',
      style: 'hypercar',
      priceKRW: 4000000,
      priceCoins: 4000,
      color: '#fbbf24',
      accent: '#0f172a',
      maxSpeed: 385,
      accel: 195,
      lives: 5,
      engineLabel: 'W16 쿼드터보 하이퍼',
      isElectric: false,
      icon: 'fa-crown',
      desc: '골드 크롬 도장, 액티브 에어로, 시안 언더글로우의 최강 3D 하이퍼카',
      perkText: '최고속도 385km/h · 수익 2.2배 · 코인 자석',
      moneyMult: 2.2,
      coinBonus: 22,
      coinMultiplier: 2.0,
      hasMagnet: true
    },
    {
      id: 'k_g90_lux',
      name: '제네시스 G90 프레지던트',
      style: 'luxury_sedan',
      priceKRW: 1800000,
      priceCoins: 1800,
      color: '#0f2547',
      accent: '#f5d08a',
      maxSpeed: 268,
      accel: 116,
      lives: 5,
      engineLabel: '3.5L V6 트윈터보 e-SC',
      isElectric: false,
      icon: 'fa-gem',
      desc: '딥 미드나잇 네이비 펄 도장, 크레스트 크롬 그릴, 샴페인 골드 라인의 플래그십 럭셔리 세단',
      perkText: 'VIP 의전 수익 +70% · 내구도 ❤️ 5',
      moneyMult: 1.7,
      coinBonus: 12,
      coinMultiplier: 1.4
    },
    {
      id: 'k_lux_suv',
      name: '벤테이가 로열 SUV',
      style: 'luxury_suv',
      priceKRW: 2150000,
      priceCoins: 2150,
      color: '#064e3b',
      accent: '#e2e8f0',
      maxSpeed: 282,
      accel: 126,
      lives: 6,
      engineLabel: '4.0L V8 트윈터보 4WD',
      isElectric: false,
      icon: 'fa-shield',
      desc: '브리티시 에메랄드 메탈릭 바디와 대형 다이아몬드 크롬 그릴의 최상급 럭셔리 SUV',
      perkText: 'VIP 수익 +75% · 최강 내구도 ❤️ 6',
      moneyMult: 1.75,
      coinBonus: 14,
      coinMultiplier: 1.45
    },
    {
      id: 'k_roadster',
      name: '포르토피노 오픈 로드스터',
      style: 'roadster',
      priceKRW: 2950000,
      priceCoins: 2950,
      color: '#f8fafc',
      accent: '#9f1239',
      maxSpeed: 328,
      accel: 158,
      lives: 4,
      engineLabel: '3.9L V8 오픈탑 트윈터보',
      isElectric: false,
      icon: 'fa-sun',
      desc: '펄 화이트 바디에 버건디 가죽 시트 오픈 콕핏과 크롬 롤바를 갖춘 그랜드 투어링 로드스터',
      perkText: '오픈카 감성 · 수익 +90% · 부스터 특화',
      moneyMult: 1.9,
      coinBonus: 17,
      coinMultiplier: 1.6
    },
    {
      id: 'k_limousine',
      name: '마이바흐 풀만 680 리무진',
      style: 'limousine',
      priceKRW: 3400000,
      priceCoins: 3400,
      color: '#111827',
      accent: '#eab308',
      maxSpeed: 258,
      accel: 112,
      lives: 7,
      engineLabel: '6.0L V12 VIP 바이터보',
      isElectric: false,
      icon: 'fa-champagne-glasses',
      desc: '6.4m 투톤 옵시디언 & 샴페인 골드 롱바디, 크롬 코치라인을 두른 황제급 V12 리무진',
      perkText: '초고액 VIP 수익 +115% · 최강 내구도 ❤️ 7',
      moneyMult: 2.15,
      coinBonus: 20,
      coinMultiplier: 1.8
    },
    {
      id: 'k_valkyrie',
      name: '발키리 아펙스 V12 하이퍼',
      style: 'hypercar',
      priceKRW: 5500000,
      priceCoins: 5500,
      color: '#4c1d95',
      accent: '#f5d08a',
      maxSpeed: 418,
      accel: 212,
      lives: 5,
      engineLabel: '6.5L V12 하이브리드 F1',
      isElectric: false,
      icon: 'fa-bolt-lightning',
      desc: '딥 로열 바이올렛 펄 도장과 샴페인 골드 에어로 파츠를 결합한 궁극의 418km/h 하이퍼카',
      perkText: '최고속도 418km/h · 수익 2.5배 · 코인 자석',
      moneyMult: 2.5,
      coinBonus: 28,
      coinMultiplier: 2.3,
      hasMagnet: true
    },
    {
      id: 'k_droptail',
      name: '롤스로이스 라 로즈 누아르 드롭테일',
      style: 'droptail',
      priceKRW: 12000000,
      priceCoins: 12000,
      color: '#4a0418',
      accent: '#f5d08a',
      maxSpeed: 430,
      accel: 218,
      lives: 8,
      engineLabel: '6.75L V12 비스포크 트윈터보',
      isElectric: false,
      icon: 'fa-crown',
      desc: '전국 최고가 400억대 원오프 초호화 코치빌드! 황금 환희의 여신상 · 마호가니 요트 우드 데크 · 딥 블랙 로즈 투톤',
      perkText: '👑 전국 최고가 초호화 · 수익 3.2배 · 내구도 ❤️ 8 · 코인 자석',
      moneyMult: 3.2,
      coinBonus: 36,
      coinMultiplier: 3.0,
      hasMagnet: true
    }
  ]);

  // --------------------------------------------------------------------------
  // 2-B. 고속도로 AI 특수 교통 차량 카탈로그 (구급/소방/장례/고속버스/선거홍보차)
  // --------------------------------------------------------------------------
  const SPECIAL_TRAFFIC_CATALOG = Object.freeze([
    {
      id: 'ai_ambulance',
      name: '119 응급 구급차',
      style: 'ambulance',
      color: '#f8fafc',
      accent: '#dc2626',
      maxSpeed: 150,
      isEmergency: true,
      bannerText: '🚑 119 구급차'
    },
    {
      id: 'ai_firetruck',
      name: '119 대형 소방차',
      style: 'fire_truck',
      color: '#dc2626',
      accent: '#e2e8f0',
      maxSpeed: 132,
      isEmergency: true,
      bannerText: '🚒 119 소방차'
    },
    {
      id: 'ai_hearse',
      name: '장례식 리무진 운구차',
      style: 'hearse',
      color: '#09090b',
      accent: '#e2e8f0',
      maxSpeed: 105,
      isEmergency: false,
      bannerText: '🖤 장례 운구차'
    },
    {
      id: 'ai_express_bus',
      name: '전국 프리미엄 고속버스',
      style: 'bus',
      color: '#1d4ed8',
      accent: '#f5d08a',
      maxSpeed: 112,
      isEmergency: false,
      bannerText: '🚌 고속버스'
    },
    {
      id: 'ai_wide_bus',
      name: 'M4101 빨간 광역버스 (AI 전용)',
      style: 'wide_bus',
      color: '#dc2626',
      accent: '#f8fafc',
      maxSpeed: 108,
      isEmergency: false,
      isWideBus: true,
      bannerText: '🚌 M4101 광역버스'
    },
    {
      id: 'ai_campaign_dem',
      name: '민주당 후보 홍보 유세차',
      style: 'campaign_truck',
      campaignVariant: 'democratic',
      color: '#1d4ed8',
      accent: '#ffffff',
      maxSpeed: 96,
      isEmergency: false,
      bannerText: '📢 민주당 후보 홍보차'
    },
    {
      id: 'ai_campaign_pres',
      name: '대통령 후보 홍보 유세차',
      style: 'campaign_truck',
      campaignVariant: 'president',
      color: '#b91c1c',
      accent: '#fde047',
      maxSpeed: 98,
      isEmergency: false,
      bannerText: '📢 대통령 후보 홍보차'
    }
  ]);

  /**
   * 기존 2D 차고 차량 ID도 적절한 3D 차량 스타일로 매핑하는 헬퍼
   */
  function resolveCarStyle(carObj) {
    if (!carObj) return CARS_3D_CATALOG[0];
    const direct = CARS_3D_CATALOG.find((c) => c.id === carObj.id);
    if (direct) return direct;
    const id = String(carObj.id || '').toLowerCase();
    if (id.includes('police')) return { ...CARS_3D_CATALOG[4], name: carObj.name, color: carObj.color || '#38bdf8' };
    if (id.includes('taxi')) return { ...CARS_3D_CATALOG[1], name: carObj.name, color: carObj.color || '#facc15' };
    if (id.includes('suv') || id.includes('cyber') || id.includes('ev9')) {
      return { ...CARS_3D_CATALOG[2], name: carObj.name, color: carObj.color || '#10b981' };
    }
    if (id.includes('super') || id.includes('hyper') || id.includes('vortex') || id.includes('apex') || id.includes('eclipse')) {
      return { ...CARS_3D_CATALOG[8], name: carObj.name, color: carObj.color || '#dc2626' };
    }
    if (id.includes('phantom') || id.includes('solar') || id.includes('royal')) {
      return { ...CARS_3D_CATALOG[9], name: carObj.name, color: carObj.color || '#fbbf24' };
    }
    if (carObj.isElectric || id.includes('ev') || id.includes('ioniq') || id.includes('tesla')) {
      return { ...CARS_3D_CATALOG[5], name: carObj.name, color: carObj.color || '#38bdf8', isElectric: true };
    }
    if (id.includes('sports') || id.includes('gt') || id.includes('ktx')) {
      return { ...CARS_3D_CATALOG[3], name: carObj.name, color: carObj.color || '#f97316' };
    }
    return { ...CARS_3D_CATALOG[0], name: carObj.name, color: carObj.color || '#ef4444' };
  }

  // --------------------------------------------------------------------------
  // 3. 난이도별 AI 대결 미니게임 정의 (요구사항 #4 · 난이도별 서로 다른 AI 차량)
  // --------------------------------------------------------------------------
  const AI_DUEL_TIERS = Object.freeze([
    {
      id: 'easy',
      name: '쉬움 (입문 리그)',
      badge: '🟢 쉬움',
      colorClass: 'border-emerald-400/50 bg-emerald-950/25',
      btnClass: 'from-emerald-600 to-teal-500',
      distanceKm: 3.0,
      rewardKRW: 200000,
      rewardCoins: 200,
      desc: '준중형 세단과 고속 택시 라이벌을 상대로 기본 추월 실력을 겨룹니다.',
      rivals: [
        { carId: 'k_sedan', label: '라이벌 · 아반떼', baseSpeed: 148, maxSpeed: 168, boostRate: 0.0 },
        { carId: 'k_taxi', label: '라이벌 · 총알택시', baseSpeed: 156, maxSpeed: 178, boostRate: 0.0 }
      ]
    },
    {
      id: 'normal',
      name: '보통 (하이웨이 리그)',
      badge: '🔵 보통',
      colorClass: 'border-sky-400/50 bg-sky-950/25',
      btnClass: 'from-sky-600 to-blue-600',
      distanceKm: 5.0,
      rewardKRW: 450000,
      rewardCoins: 450,
      desc: 'SUV와 GT 스포츠쿠페가 공격적으로 차선을 변경하며 추격합니다.',
      rivals: [
        { carId: 'k_suv', label: '라이벌 · 투싼 터보', baseSpeed: 182, maxSpeed: 205, boostRate: 0.12 },
        { carId: 'k_gt', label: '라이벌 · 스팅어 GT', baseSpeed: 196, maxSpeed: 222, boostRate: 0.2 },
        { carId: 'k_taxi', label: '라이벌 · 베테랑 택시', baseSpeed: 178, maxSpeed: 198, boostRate: 0.1 }
      ]
    },
    {
      id: 'hard',
      name: '어려움 (인터셉터 리그)',
      badge: '🟠 어려움',
      colorClass: 'border-amber-400/50 bg-amber-950/25',
      btnClass: 'from-amber-500 to-orange-600',
      distanceKm: 7.0,
      rewardKRW: 900000,
      rewardCoins: 900,
      desc: '암행 순찰차, 에어로 EV, V12 슈퍼카와 부스터 전면전을 벌입니다!',
      rivals: [
        { carId: 'k_police', label: '라이벌 · 암행 순찰', baseSpeed: 228, maxSpeed: 262, boostRate: 0.32 },
        { carId: 'k_ev', label: '라이벌 · 아이오닉 EV', baseSpeed: 236, maxSpeed: 270, boostRate: 0.36 },
        { carId: 'k_supercar', label: '라이벌 · 레드 V12', baseSpeed: 248, maxSpeed: 286, boostRate: 0.42 }
      ]
    },
    {
      id: 'extreme',
      name: '극한 (하이퍼 마스터)',
      badge: '🔴 극한',
      colorClass: 'border-rose-500/60 bg-rose-950/30',
      btnClass: 'from-rose-600 to-fuchsia-600',
      distanceKm: 10.0,
      rewardKRW: 2000000,
      rewardCoins: 2000,
      desc: 'V12 슈퍼카와 골드 솔라 하이퍼 GT 풀스쿼드와의 초고속 극한 대결!',
      rivals: [
        { carId: 'k_supercar', label: '마스터 · V12 아펙스', baseSpeed: 278, maxSpeed: 325, boostRate: 0.52 },
        { carId: 'k_hypercar', label: '마스터 · 골드 GT-1', baseSpeed: 294, maxSpeed: 350, boostRate: 0.62 },
        { carId: 'k_supercar', label: '마스터 · 크림슨 V12', baseSpeed: 285, maxSpeed: 332, boostRate: 0.55 },
        { carId: 'k_hypercar', label: '마스터 · 솔라 레전드', baseSpeed: 304, maxSpeed: 365, boostRate: 0.68 }
      ]
    }
  ]);

  // --------------------------------------------------------------------------
  // 4. 경제 저장소 (Repository + Observer Pattern)
  // --------------------------------------------------------------------------
  class EconomyRepository {
    constructor(config) {
      this.config = config;
      this.storageKey = config.STORAGE_KEYS.MONEY_KRW;
      this.moneyKRW = this._loadInitialMoney();
      this.sessionMoneyEarned = 0;
      this.distanceRemainderKm = 0;
      this.totalViolations = 0;
      this.listeners = new Set();
    }

    _loadInitialMoney() {
      const initial = this.config.ECONOMY.INITIAL_MONEY_KRW;
      try {
        const raw = localStorage.getItem(this.storageKey);
        if (raw === null || raw === '') {
          localStorage.setItem(this.storageKey, String(initial));
          return initial;
        }
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : initial;
      } catch {
        return initial;
      }
    }

    formatKRW(amount) {
      return `${Math.floor(Number(amount) || 0).toLocaleString('ko-KR')}원`;
    }

    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    notify() {
      const snapshot = this.getSnapshot();
      this.listeners.forEach((fn) => fn(snapshot));
    }

    getSnapshot() {
      return {
        moneyKRW: this.moneyKRW,
        sessionMoneyEarned: this.sessionMoneyEarned,
        totalViolations: this.totalViolations
      };
    }

    _persist() {
      this.moneyKRW = Math.max(0, Math.floor(this.moneyKRW));
      try {
        localStorage.setItem(this.storageKey, String(this.moneyKRW));
      } catch {}
      this.notify();
    }

    resetSession() {
      this.sessionMoneyEarned = 0;
      this.distanceRemainderKm = 0;
      this.notify();
    }

    addMoney(amount, countAsSession = false) {
      const clean = Math.floor(Number(amount) || 0);
      if (clean <= 0) return;
      this.moneyKRW += clean;
      if (countAsSession) this.sessionMoneyEarned += clean;
      this._persist();
    }

    spendMoney(amount) {
      const clean = Math.floor(Number(amount) || 0);
      if (this.moneyKRW < clean) return false;
      this.moneyKRW -= clean;
      this._persist();
      return true;
    }

    forceDeduct(amount) {
      const clean = Math.floor(Number(amount) || 0);
      this.moneyKRW = Math.max(0, this.moneyKRW - clean);
      this._persist();
    }

    recordViolation() {
      this.totalViolations += 1;
      this.notify();
    }

    earnByDistance(kmGained, speedKmh, moneyMult = 1.0) {
      this.distanceRemainderKm += kmGained;
      if (this.distanceRemainderKm < 0.08) return 0;
      const blocks = Math.floor(this.distanceRemainderKm / 0.08);
      this.distanceRemainderKm -= blocks * 0.08;
      const earned = Math.round(blocks * (1800 + speedKmh * 8) * moneyMult);
      this.addMoney(earned, true);
      return earned;
    }

    exchangeKrwToCoins(coinsAmt, bridge) {
      if (!bridge) return { ok: false, reason: 'bridge_unavailable' };
      const krwCost = coinsAmt * this.config.ECONOMY.EXCHANGE_RATE_KRW_PER_COIN;
      if (!this.spendMoney(krwCost)) {
        return { ok: false, reason: 'insufficient_krw', required: krwCost, current: this.moneyKRW };
      }
      bridge.addCoins(coinsAmt);
      this.notify();
      return { ok: true, krw: krwCost, coins: coinsAmt };
    }

    exchangeCoinsToKrw(coinsAmt, bridge) {
      if (!bridge) return { ok: false, reason: 'bridge_unavailable' };
      if (!bridge.spendCoins(coinsAmt)) {
        return { ok: false, reason: 'insufficient_coins', required: coinsAmt, current: Math.floor(bridge.getCoins()) };
      }
      const krwGain = coinsAmt * this.config.ECONOMY.EXCHANGE_RATE_KRW_PER_COIN;
      this.addMoney(krwGain, false);
      return { ok: true, krw: krwGain, coins: coinsAmt };
    }
  }

  // --------------------------------------------------------------------------
  // 5. Web Audio 3D 사운드 신디사이저 (Facade Pattern)
  // --------------------------------------------------------------------------
  class HighwayAudio3D {
    constructor() {
      this.ctx = null;
      this.engineOsc1 = null;
      this.engineOsc2 = null;
      this.engineGain = null;
      this.boostOsc = null;
      this.boostGain = null;
      this.sirenOsc = null;
      this.sirenGain = null;
      this.started = false;
    }

    init() {
      try {
        if (!this.ctx) {
          this.ctx = new (global.AudioContext || global.webkitAudioContext)();
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
        if (this.started) return;
        this.started = true;

        this.engineGain = this.ctx.createGain();
        this.engineGain.gain.value = 0.0;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 460;
        this.engineGain.connect(filter);
        filter.connect(this.ctx.destination);

        this.engineOsc1 = this.ctx.createOscillator();
        this.engineOsc1.type = 'sawtooth';
        this.engineOsc1.frequency.value = 65;
        this.engineOsc2 = this.ctx.createOscillator();
        this.engineOsc2.type = 'triangle';
        this.engineOsc2.frequency.value = 130;
        this.engineOsc1.connect(this.engineGain);
        this.engineOsc2.connect(this.engineGain);
        this.engineOsc1.start();
        this.engineOsc2.start();

        this.boostGain = this.ctx.createGain();
        this.boostGain.gain.value = 0;
        this.boostOsc = this.ctx.createOscillator();
        this.boostOsc.type = 'sine';
        this.boostOsc.frequency.value = 420;
        this.boostOsc.connect(this.boostGain);
        this.boostGain.connect(this.ctx.destination);
        this.boostOsc.start();

        this.sirenGain = this.ctx.createGain();
        this.sirenGain.gain.value = 0;
        this.sirenOsc = this.ctx.createOscillator();
        this.sirenOsc.type = 'square';
        this.sirenOsc.frequency.value = 680;
        const sFilter = this.ctx.createBiquadFilter();
        sFilter.type = 'bandpass';
        sFilter.frequency.value = 950;
        this.sirenOsc.connect(sFilter);
        sFilter.connect(this.sirenGain);
        this.sirenGain.connect(this.ctx.destination);
        this.sirenOsc.start();
      } catch {}
    }

    updateContinuous(active, rpm, isElectric, boosting, sirenActive, elapsed) {
      if (!this.ctx || !this.started) return;
      const now = this.ctx.currentTime;
      if (!active) {
        this.engineGain.gain.setTargetAtTime(0, now, 0.08);
        this.boostGain.gain.setTargetAtTime(0, now, 0.08);
        this.sirenGain.gain.setTargetAtTime(0, now, 0.08);
        return;
      }
      const norm = Math.max(0, Math.min(1, (rpm - 800) / 7700));
      const baseFreq = isElectric ? 190 + norm * 520 : 48 + norm * 165;
      this.engineOsc1.type = isElectric ? 'sine' : 'sawtooth';
      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.05);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * (isElectric ? 1.5 : 2.0), now, 0.05);
      this.engineGain.gain.setTargetAtTime(isElectric ? 0.032 : 0.048 + norm * 0.03, now, 0.06);

      if (boosting) {
        this.boostOsc.frequency.setTargetAtTime(520 + norm * 480, now, 0.05);
        this.boostGain.gain.setTargetAtTime(0.055, now, 0.04);
      } else {
        this.boostGain.gain.setTargetAtTime(0, now, 0.08);
      }

      if (sirenActive) {
        const wail = 660 + Math.sin(elapsed * 9.0) * 260;
        this.sirenOsc.frequency.setTargetAtTime(wail, now, 0.03);
        this.sirenGain.gain.setTargetAtTime(0.045, now, 0.05);
      } else {
        this.sirenGain.gain.setTargetAtTime(0, now, 0.08);
      }
    }

    _playTone(type, startFreq, endFreq, durationSec, peakGain) {
      if (!this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(startFreq, now);
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + durationSec);
        gain.gain.setValueAtTime(peakGain, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec + 0.02);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + durationSec + 0.03);
      } catch {}
    }

    playShutter() {
      this._playTone('square', 1600, 220, 0.09, 0.18);
    }

    playCrashBoom() {
      this._playTone('sawtooth', 140, 24, 0.55, 0.32);
    }

    playRefuelTick() {
      if (!this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(880, now + 0.06);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.15);
      } catch {}
    }

    // 듀얼 톤 리얼 자동차 경적(클락션)
    playHorn(durationSec = 0.28) {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        [410, 515].forEach((freq) => {
          const osc = this.ctx.createOscillator();
          const filter = this.ctx.createBiquadFilter();
          const gain = this.ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, now);
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(freq * 1.9, now);
          filter.Q.value = 1.6;
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.linearRampToValueAtTime(0.095, now + 0.02);
          gain.gain.setValueAtTime(0.085, now + Math.max(0.05, durationSec - 0.04));
          gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
          osc.connect(filter);
          filter.connect(gain);
          gain.connect(this.ctx.destination);
          osc.start(now);
          osc.stop(now + durationSec + 0.02);
        });
      } catch {}
    }

    // AI 차량 전용 경적 (승용차 높은 톤 / 트럭·버스 묵직한 에어혼 + 스테레오 패닝)
    playAiHorn(isHeavy = false, panValue = 0) {
      if (!this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const freqs = isHeavy ? [185, 232] : [465, 585];
        const dur = isHeavy ? 0.36 : 0.22;
        const panner = typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
        if (panner) {
          panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, panValue)), now);
          panner.connect(this.ctx.destination);
        }
        freqs.forEach((freq) => {
          const osc = this.ctx.createOscillator();
          const filter = this.ctx.createBiquadFilter();
          const gain = this.ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, now);
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(freq * 1.8, now);
          filter.Q.value = 1.5;
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.linearRampToValueAtTime(isHeavy ? 0.065 : 0.052, now + 0.02);
          gain.gain.setValueAtTime(isHeavy ? 0.058 : 0.045, now + Math.max(0.04, dur - 0.04));
          gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
          osc.connect(filter);
          filter.connect(gain);
          gain.connect(panner || this.ctx.destination);
          osc.start(now);
          osc.stop(now + dur + 0.02);
        });
      } catch {}
    }

    // 방향지시등(깜빡이) 릴레이 딸깍 사운드
    playBlinkerTick(high = true) {
      if (!this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(high ? 1180 : 880, now);
        gain.gain.setValueAtTime(0.045, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.038);
      } catch {}
    }
  }

  Highway3D.CONFIG = CONFIG;
  Highway3D.CARS_3D_CATALOG = CARS_3D_CATALOG;
  Highway3D.SPECIAL_TRAFFIC_CATALOG = SPECIAL_TRAFFIC_CATALOG;
  Highway3D.AI_DUEL_TIERS = AI_DUEL_TIERS;
  Highway3D.resolveCarStyle = resolveCarStyle;
  Highway3D.EconomyRepository = EconomyRepository;
  Highway3D.HighwayAudio3D = HighwayAudio3D;
})(window);

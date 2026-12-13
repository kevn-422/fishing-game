/**
 * ============================================================================
 * js/three-engine.js
 * Three.js 3D 고속도로 메인 시뮬레이션 & 게임플레이 컨트롤러
 *
 * 적용된 클린코드 & 디자인 패턴:
 * - Mediator Pattern (Highway3DEngine): 렌더러·월드·AI·충돌·단속·대결·HUD 중재
 * - Object Pool Pattern (DebrisPool, CoinPool): 런타임 GC 없는 제로-얼로케이션 풀링
 * - Strategy / Controller Separation:
 *     - EnforcementController (CCTV 과태료 20,000원 / 경찰 현장 범칙금 9,000원)
 *     - CrashController (히트스톱 · 슬로모션 · 42파편 · 화재/연기 시네마틱)
 *     - DuelController (난이도별 3D AI 라이벌 레이싱 미니게임)
 *     - CameraRigController (3인칭 / 1인칭 차 내부 콕핏 / 후드 / 엔진투시 / 충돌 궤도)
 *     - HUDController (속도계 · 엔진 · VMS · CCTV · 주유소 · 3D 상점 · 환전소 UI)
 * ============================================================================
 */
((global) => {
  'use strict';

  const Highway3D = (global.Highway3D = global.Highway3D || {});

  function boot(THREE, addons) {
    const { RoomEnvironment, EffectComposer, RenderPass, UnrealBloomPass, ShaderPass, OutputPass } = addons;
    const { CONFIG, CARS_3D_CATALOG, SPECIAL_TRAFFIC_CATALOG, AI_DUEL_TIERS, resolveCarStyle, EconomyRepository, HighwayAudio3D, createBuilders } = Highway3D;
    const { LANE_X, WIDTH: ROAD_WIDTH, CHUNK_LEN, NUM_CHUNKS, ZONE_PATTERN } = CONFIG.ROAD;

    const threeCanvas = document.getElementById('threeCanvas');
    if (!threeCanvas) return;

    // ------------------------------------------------------------------------
    // 1. 핵심 의존성 초기화 (Renderer, Scene, IBL, Lighting, Composer, Builders)
    // ------------------------------------------------------------------------
    const builders = createBuilders(THREE, addons);
    const { createAssetPipeline, createSharedTextures, ShaderLibrary, Car3DFactory, HighwayWorldBuilder, ShowroomController } = builders;

    const economy = new EconomyRepository(CONFIG);
    const sound3d = new HighwayAudio3D();
    const showroom = new ShowroomController();

    const renderer = new THREE.WebGLRenderer({
      canvas: threeCanvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false
    });
    renderer.setPixelRatio(Math.min(global.devicePixelRatio, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    // WebGL 컨텍스트 손실 시 크래시/새로고침 방지 및 복구 대기
    let webglContextLost = false;
    threeCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      webglContextLost = true;
      console.warn('[Highway3D] WebGL context lost — pausing render until restored');
    }, false);
    threeCanvas.addEventListener('webglcontextrestored', () => {
      webglContextLost = false;
      resizeThree();
    }, false);

    const assetPipeline = createAssetPipeline(renderer);
    const textures = createSharedTextures(renderer);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#7ec4f5');
    scene.fog = new THREE.Fog('#9cd2f8', 150, 620);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmremGenerator.fromScene(roomEnv, 0.04).texture;
    scene.environmentIntensity = 0.72;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 900);
    camera.position.set(0, 4.6, 10.5);

    const hemiLight = new THREE.HemisphereLight('#b5e2ff', '#3a4a3f', 0.85);
    const sunLight = new THREE.DirectionalLight('#fff5de', 2.8);
    sunLight.position.set(42, 68, -40);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.left = -40;
    sunLight.shadow.camera.right = 40;
    sunLight.shadow.camera.top = 55;
    sunLight.shadow.camera.bottom = -55;
    sunLight.shadow.camera.near = 5;
    sunLight.shadow.camera.far = 210;
    sunLight.shadow.normalBias = 0.03;
    sunLight.shadow.bias = -0.0002;
    scene.add(hemiLight, sunLight, sunLight.target);

    const boosterLight = new THREE.PointLight('#22d3ee', 0, 14, 2);
    const policeLight = new THREE.PointLight('#ef4444', 0, 22, 2);
    const crashLight = new THREE.PointLight('#f97316', 0, 24, 2);
    scene.add(boosterLight, policeLight, crashLight);

    const renderTarget = new THREE.WebGLRenderTarget(1280, 720, { type: THREE.HalfFloatType, samples: 0 });
    const composer = new EffectComposer(renderer, renderTarget);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.24, 0.24, 1.18);
    composer.addPass(bloomPass);
    const impactPass = new ShaderPass(ShaderLibrary.ImpactPostShader);
    composer.addPass(impactPass);
    composer.addPass(new OutputPass());

    function resizeThree() {
      const parent = threeCanvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(220, Math.floor(rect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      composer.setSize(w, h);
    }
    global.addEventListener('resize', resizeThree);
    resizeThree();

    const world = new HighwayWorldBuilder(scene, textures).build();

    // ------------------------------------------------------------------------
    // 2. 오브젝트 풀 & 시네마틱 고속 VFX 인프라 (Zero-Alloc Pre-Allocated)
    // ------------------------------------------------------------------------
    const DEBRIS_COUNT = CONFIG.TRAFFIC.DEBRIS_POOL_SIZE;
    const debrisMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.32, 0.16, 0.44),
      new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.35, metalness: 0.7 }),
      DEBRIS_COUNT
    );
    debrisMesh.visible = false;
    scene.add(debrisMesh);
    const debrisState = Array.from({ length: DEBRIS_COUNT }, () => ({
      x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, scale: 1
    }));
    const debrisDummy = new THREE.Object3D();

    // 2-B. 좌/우 3D 테일라이트 빛줄기 리본 (고속/야간 루비 레드 · 부스터 플라즈마 시안)
    const TRAIL_SEGMENTS = 18;
    function createTailRibbon() {
      const positions = new Float32Array(TRAIL_SEGMENTS * 2 * 3);
      const colors = new Float32Array(TRAIL_SEGMENTS * 2 * 3);
      const indices = [];
      for (let i = 0; i < TRAIL_SEGMENTS - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const colAttr = new THREE.BufferAttribute(colors, 3);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('color', colAttr);
      geo.setIndex(indices);
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      const history = Array.from({ length: TRAIL_SEGMENTS }, () => ({ x: 0, y: 0.7, z: 2.2 }));
      return { mesh, posAttr, colAttr, history };
    }
    const tailRibbons = [createTailRibbon(), createTailRibbon()];

    // 2-C. 3D 하이퍼 스피드라인 (InstancedMesh, 48개)
    const SPEEDLINE_COUNT = 48;
    const speedLineMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#bae6fd'),
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const speedLineMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.055, 0.055, 11.0), speedLineMat, SPEEDLINE_COUNT);
    speedLineMesh.frustumCulled = false;
    scene.add(speedLineMesh);
    const speedLineDummy = new THREE.Object3D();
    const speedLines = Array.from({ length: SPEEDLINE_COUNT }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      return {
        x: side * (5.2 + (i % 7) * 1.45),
        y: 1.0 + ((i * 7) % 10) * 0.65,
        z: -i * 3.8,
        lenScale: 0.6 + (i % 5) * 0.35
      };
    });

    // 2-D. 3D 골드/플라즈마 스파크 버스트 풀 (코인/부스터/니어미스 추월 공용, 36개)
    const SPARK_COUNT = 36;
    const sparkMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.8, 0.65),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const sparkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 0.09, 0.85), sparkMat, SPARK_COUNT);
    sparkMesh.frustumCulled = false;
    sparkMesh.visible = false;
    scene.add(sparkMesh);
    const sparkDummy = new THREE.Object3D();
    const sparkPool = Array.from({ length: SPARK_COUNT }, () => ({
      active: false, life: 0, maxLife: 0.5, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0
    }));
    let sparkCursor = 0;

    function spawnSparks(originX, originY, originZ, count, hexColor, spread = 8.5, forwardBias = 4.0) {
      sparkMat.color.set(hexColor).multiplyScalar(2.1);
      for (let i = 0; i < count; i++) {
        const sp = sparkPool[sparkCursor];
        sparkCursor = (sparkCursor + 1) % SPARK_COUNT;
        sp.active = true;
        sp.maxLife = 0.32 + (i % 5) * 0.07;
        sp.life = sp.maxLife;
        const ang = (i / Math.max(1, count)) * Math.PI * 2 + (sparkCursor * 0.37);
        const spd = 2.6 + (i % 4) * (spread * 0.25);
        sp.x = originX + Math.cos(ang) * 0.35;
        sp.y = originY + 0.35 + (i % 3) * 0.18;
        sp.z = originZ;
        sp.vx = Math.cos(ang) * spd;
        sp.vy = 2.2 + (i % 4) * 1.4;
        sp.vz = forwardBias + Math.sin(ang) * spd * 0.6;
      }
      sparkMesh.visible = true;
    }

    const playerCrashFxGroup = new THREE.Group();
    const pFireMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.9, 2.2, 10),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 1.0, 0.18), transparent: true, opacity: 0.88 })
    );
    pFireMesh.position.set(0, 1.2, -1.3);
    const pSmokeMeshes = [];
    for (let i = 0; i < 6; i++) {
      const sm = new THREE.Mesh(
        new THREE.SphereGeometry(0.75 + i * 0.22, 8, 8),
        new THREE.MeshStandardMaterial({ color: '#1f2937', transparent: true, opacity: 0.65, roughness: 1 })
      );
      sm.position.set(0, 1.8 + i * 0.65, -1.2 + i * 0.3);
      playerCrashFxGroup.add(sm);
      pSmokeMeshes.push(sm);
    }
    playerCrashFxGroup.add(pFireMesh);
    playerCrashFxGroup.visible = false;
    scene.add(playerCrashFxGroup);

    const coinGeo = new THREE.CylinderGeometry(0.58, 0.58, 0.16, 18);
    coinGeo.rotateX(Math.PI / 2);
    const coinMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', emissive: '#d97706', emissiveIntensity: 0.75, metalness: 0.9, roughness: 0.18 });
    const coinPool = Array.from({ length: CONFIG.TRAFFIC.COIN_POOL_SIZE }, () => {
      const m = new THREE.Mesh(coinGeo, coinMat);
      m.visible = false;
      scene.add(m);
      return { mesh: m, active: false, lane: 0, x: 0, z: -200 };
    });

    // ------------------------------------------------------------------------
    // 3. 중앙 런타임 상태 (Single State Store)
    // ------------------------------------------------------------------------
    const state = {
      active: false,
      pausedByModal: false,
      manualPaused: false,
      enforcementSlowdownTimer: 0,
      enforcementTargetSpeed: null,
      cameraMode: 'chase',
      playerCarRoot: null,
      playerCarSpec: CARS_3D_CATALOG[0],
      playerX: LANE_X[1],
      steerAngle: 0,
      speed: 95,
      maxSpeed: 215,
      accel: 78,
      rpm: 1800,
      gear: 2,
      gearMode: CONFIG.GEAR_MODES.DRIVE,
      neutralBoostWarnCooldown: 0,
      engineTemp: 86,
      turboBar: 0.3,
      booster: 100,
      boosting: false,
      wasBoosting: false,
      boosterButtonHeld: false,
      shockwave: 0,
      nearMissCombo: 0,
      nearMissTimer: 0,
      todMode: 'auto',
      todPhase: 0.34, // 첫 인상부터 화려한 골든아워→야경으로 흐르도록 초기 위상 설정
      nightFactor: 0.0,
      sunsetFactor: 0.65,
      invulnTimer: 0,
      armorCooldown: 0,
      crashTimer: 0,
      hitstopTimer: 0,
      crashSpinY: 0,
      crashTiltZ: 0,
      cameraTrauma: 0,
      pendingGameOverReason: null,
      scrollMeters: 0,
      zoneCycleIdx: 0,
      currentZone: 'city',
      speedLimit: CONFIG.SPEED_LIMITS.DEFAULT,
      construction: { active: false, z: -260, lane: 0 },
      icExit: { active: false, z: -380, cityName: '서울' },
      icEntry: { active: false, z: -260, cityName: '수원', spawnCooldown: 0 },
      regionWelcome: { active: false, z: -240, regionName: '서울', lastAnnouncedWpIdx: -1, passed: false },
      gasStation: { active: false, z: -520, playerRefueling: false, refuelTimer: 0, refuelCostPaid: false, aiInBay: null },
      wideBusStop: { active: false, z: -610, busInBay: null },
      evStation: { active: false, z: -740, playerCharging: false, chargeTimer: 0, chargeCostPaid: false },
      restArea: { active: false, z: -960, playerResting: false, restTimer: 0, visited: false },
      cctv: { active: false, z: -310, triggered: false, limit: CONFIG.SPEED_LIMITS.DEFAULT },
      speedSign: { active: false, z: -180, limit: CONFIG.SPEED_LIMITS.DEFAULT },
      aiCrashSite: { active: false, z: -460, lane: 0 },
      oppIcExit: { active: false, z: -540, cityName: '서울' },
      oppIcEntry: { active: false, z: -210, cityName: '수원', spawnCooldown: 0.8 },
      oppRegionWelcome: { active: false, z: -155, regionName: '서울' },
      oppGasStation: { active: false, z: -700, aiInBay: null },
      oppWideBusStop: { active: false, z: -360, busInBay: null },
      oppEvStation: { active: false, z: -880 },
      oppRestArea: { active: false, z: -1120 },
      oppCctv: { active: false, z: -275, limit: CONFIG.SPEED_LIMITS.DEFAULT },
      oppSpeedSign: { active: false, z: -135, limit: CONFIG.SPEED_LIMITS.DEFAULT },
      vmsGantry: { active: false, z: -195, title: '☀️ 전방 구간 원활', detail: '제한속도를 지키며 안전하게 주행하세요', stateLabel: '도로 정보' },
      wildlifeZone: { active: false, inZone: false, signZ: -250, warned: false, spawnCooldown: 1.5 },
      regionalLandmark: { active: false, z: -360, key: 'seoul' },
      season: { idx: 0, timer: 0 },
      weather: { id: 'sunny', lightningTimer: 4.5, lightningFlash: 0 },
      tunnel: { active: false, inTunnel: false, z: -560, name: '', enteredToastDone: false },
      easyDrive: true,
      blinkerMode: 'off', // 'off' | 'left' | 'right' | 'hazard'
      lastBlinkerTickPhase: -1,
      lastSafeLaneIdx: 1,
      hornCooldown: 0,
      aiGlobalHornCooldown: 0,
      icBlockWarnCooldown: 0,
      minimapAccum: 0,
      aiCars: [],
      oppositeAiCars: [],
      jamWaveActive: false,
      jamTimer: 18,
      jamLevel: '원활',
      policePursuit: { active: false, timer: 0, car: null, cooldown: 0 },
      flashAlpha: 0,
      fineContext: null,
      yellowLineCooldown: 0,
      yellowLineWarnCooldown: 0,
      duel: { active: false, tier: null, progressKm: 0, startTimeMs: 0, rivals: [] },
      fps: 60,
      frameCount: 0,
      fpsAccum: 0,
      dashUpdateAccum: 0,
      hudUpdateAccum: 0,
      lastToastTimer: null
    };

    function ensurePauseOverlay() {
      let overlay = document.getElementById('highwayPauseOverlay3D');
      if (overlay) return overlay;
      overlay = document.createElement('div');
      overlay.id = 'highwayPauseOverlay3D';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:10050;display:none;align-items:center;justify-content:center;background:rgba(2,6,23,.78);backdrop-filter:blur(9px);padding:20px;';
      overlay.innerHTML = '<div style="width:min(92vw,420px);padding:28px;border:1px solid rgba(56,189,248,.65);border-radius:22px;background:linear-gradient(145deg,#0f172a,#020617);box-shadow:0 20px 70px #0009;text-align:center;color:#f8fafc"><div style="font-size:42px">⏸️</div><h2 style="font-size:25px;font-weight:900;margin:8px 0">일시정지</h2><p style="color:#cbd5e1;font-size:14px;line-height:1.7">주행이 일시정지되었습니다.<br>계속하려면 아래의 계속하기 버튼을 누르세요.</p><button id="highwayPauseResumeBtn3D" type="button" style="margin-top:18px;padding:11px 25px;border:0;border-radius:12px;background:#0891b2;color:white;font-weight:900;cursor:pointer">▶ 계속하기</button></div>';
      document.body.appendChild(overlay);
      overlay.querySelector('#highwayPauseResumeBtn3D')?.addEventListener('click', () => setManualPaused(false));
      return overlay;
    }

    function setManualPaused(paused) {
      state.manualPaused = Boolean(paused);
      state.boosterButtonHeld = false;
      const overlay = ensurePauseOverlay();
      overlay.style.display = state.manualPaused ? 'flex' : 'none';
      const pauseButton = global.document.getElementById('highwayPauseToggleButton');
      if (pauseButton) pauseButton.textContent = state.manualPaused ? '▶ 계속하기' : '⏸ 일시정지';
      if (state.active) {
        // 주행 중 메인화면(startOverlay)이 예기치 않게 노출되는 현상 원천 차단
        const startOv = document.getElementById('startOverlay');
        if (startOv && !startOv.classList.contains('hidden')) startOv.classList.add('hidden');
      }

      if (state.manualPaused) {
        showToast('⏸️ 일시정지 · P 키를 눌러 재개', 1800);
      } else {
        showToast('▶ 주행을 재개합니다.', 1500);
      }
    }

    // 3D 모드 전용 전역 일시정지 입력: 포커스/컨트롤 바인딩 위치와 관계없이 P 키를 감지한다.
    global.document.addEventListener('keydown', (e) => {
      if (global.__HIGHWAY_VIEW_MODE__ === '2d') return;
      const target = e.target;
      const isTyping = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (isTyping || e.repeat || (e.code !== 'KeyP' && String(e.key).toLowerCase() !== 'p')) return;
      if (!state.active || state.pausedByModal) return;
      e.preventDefault();
      e.stopPropagation();
      setManualPaused(!state.manualPaused);
    }, true);


    function ensure3DPauseButton() {
      let button = global.document.getElementById('highwayPauseToggleButton');
      if (!button) {
        button = global.document.createElement('button');
        button.id = 'highwayPauseToggleButton';
        button.type = 'button';
        button.style.cssText = 'position:fixed;top:14px;right:14px;z-index:10040;padding:9px 15px;border:1px solid rgba(245,208,138,.55);border-radius:12px;background:linear-gradient(145deg,rgba(12,18,34,.92),rgba(6,10,20,.95));backdrop-filter:blur(12px);color:#fef3c7;font-weight:900;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.15);cursor:pointer;';
        global.document.body.appendChild(button);
      }
      button.textContent = state.manualPaused ? '▶ 계속하기' : '⏸ 일시정지';
      button.onclick = () => {
        if (global.__HIGHWAY_VIEW_MODE__ === '2d') {
          if (typeof global.toggle2DPause === 'function') global.toggle2DPause();
          return;
        }
        if (!state.active || state.pausedByModal) return;
        setManualPaused(!state.manualPaused);
        ensure3DPauseButton();
      };
      global.__toggleHighway3DPause = () => {
        if (global.__HIGHWAY_VIEW_MODE__ !== '2d' && state.active && !state.pausedByModal) {
          setManualPaused(!state.manualPaused);
          ensure3DPauseButton();
        }
      };
      return button;
    }
    ensure3DPauseButton();

    const _camTargetPos = new THREE.Vector3();
    const _camLookAt = new THREE.Vector3();

    function showToast(msg, durationMs = 2400) {
      const el = document.getElementById('event3dToast');
      if (!el) return;
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(state.lastToastTimer);
      state.lastToastTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
    }

    // ------------------------------------------------------------------------
    // 4. 경제 UI 옵저버 등록 (Observer Pattern)
    // ------------------------------------------------------------------------
    function syncEconomyUI() {
      const snap = economy.getSnapshot();
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      set('hudMoneyKRW', economy.formatKRW(snap.moneyKRW));
      set('startBankMoneyKRW', economy.formatKRW(snap.moneyKRW));
      set('shop3dMoney', economy.formatKRW(snap.moneyKRW));
      if (global.HighwayBridge) set('shop3dCoins', Math.floor(global.HighwayBridge.getCoins()).toLocaleString('ko-KR'));
      set('moneyEarnedSessionHud', `+${economy.formatKRW(snap.sessionMoneyEarned)}`);
      set('fineCurrentMoney', economy.formatKRW(snap.moneyKRW));
      set('violationCountHud', `${snap.totalViolations}건`);
    }
    economy.subscribe(syncEconomyUI);

    // ------------------------------------------------------------------------
    // 5. 플레이어 차량 & 카메라 리그 컨트롤러
    // ------------------------------------------------------------------------
    const CameraRigController = {
      applyVisuals() {
        const ud = state.playerCarRoot?.userData;
        if (!ud) return;
        const isCockpit = state.cameraMode === 'cockpit';
        const isEngine = state.cameraMode === 'engine';
        if (ud.cockpitGroup) ud.cockpitGroup.visible = isCockpit;
        if (ud.bodyGroup) ud.bodyGroup.visible = !isCockpit;
        if (ud.hoodMesh) {
          ud.hoodMesh.material.transparent = isEngine;
          ud.hoodMesh.material.opacity = isEngine ? 0.16 : 1.0;
          ud.hoodMesh.material.needsUpdate = true;
        }
        document.querySelectorAll('[data-cam-mode]').forEach((btn) => {
          btn.classList.toggle('active', btn.getAttribute('data-cam-mode') === state.cameraMode);
        });
      },

      setMode(mode) {
        if (!CONFIG.CAMERA_LABELS[mode]) return;
        state.cameraMode = mode;
        this.applyVisuals();
        showToast(`🎥 ${CONFIG.CAMERA_LABELS[mode]}`, 1500);
      },

      update(rawDt, speedNorm) {
        const targetFov = state.cameraMode === 'cockpit'
          ? (state.boosting ? 76 : 68)
          : (state.boosting ? 75 : 61 + speedNorm * 6);
        camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 5, rawDt);
        camera.updateProjectionMatrix();

        const shake = state.cameraTrauma * state.cameraTrauma;
        const shakeX = (Math.random() - 0.5) * shake * 1.1;
        const shakeY = (Math.random() - 0.5) * shake * 0.7;

        if (state.crashTimer > 0) {
          const angle = (1.65 - state.crashTimer) * 1.25;
          _camTargetPos.set(state.playerX + Math.sin(angle) * 8.5 + shakeX, 3.6 + shakeY, Math.cos(angle) * 8.5);
          _camLookAt.set(state.playerX, 0.9, 0);
          camera.position.lerp(_camTargetPos, 0.25);
          camera.lookAt(_camLookAt);
        } else if (state.cameraMode === 'cockpit') {
          const baseY = state.playerCarRoot?.userData?.cockpitGroup?.position?.y ?? 0.93;
          const eyeY = baseY + 0.36;
          camera.position.set(state.playerX - 0.36 + shakeX * 0.25, eyeY + shakeY * 0.2, 0.14);
          camera.lookAt(state.playerX - 0.25 + state.steerAngle * 2.2, eyeY - 0.08, -45);
        } else if (state.cameraMode === 'hood') {
          const baseY = state.playerCarRoot?.userData?.cockpitGroup?.position?.y ?? 0.93;
          camera.position.set(state.playerX + shakeX * 0.3, baseY + 0.58 + shakeY * 0.25, -0.85);
          camera.lookAt(state.playerX + state.steerAngle * 2.5, baseY + 0.1, -55);
        } else if (state.cameraMode === 'engine') {
          const engPos = state.playerCarRoot?.userData?.engineGroup?.position;
          const engZ = engPos ? engPos.z : -1.2;
          const engY = engPos ? engPos.y : 0.85;
          camera.position.set(state.playerX + 1.85, engY + 1.55, engZ - 1.35);
          camera.lookAt(state.playerX, engY + 0.12, engZ);
        } else {
          const tallOffset = (state.playerCarSpec.style === 'bus' || state.playerCarSpec.style === 'truck') ? 1.5 : 0;
          _camTargetPos.set(
            state.playerX * 0.92 + state.steerAngle * 0.8 + shakeX,
            3.95 + tallOffset + shakeY,
            9.4 + (state.boosting ? 1.15 : 0)
          );
          camera.position.lerp(_camTargetPos, Math.min(1, rawDt * 8.5));
          _camLookAt.set(state.playerX * 0.98, 1.35, -34);
          camera.lookAt(_camLookAt);
          camera.rotation.z += -state.steerAngle * 0.028 * (0.4 + speedNorm * 0.6);
        }
      }
    };

    const GearController = {
      isNeutral() {
        return state.gearMode === CONFIG.GEAR_MODES.NEUTRAL;
      },

      syncButtons() {
        document.querySelectorAll('[data-gear-mode]').forEach((btn) => {
          const mode = btn.getAttribute('data-gear-mode');
          const active = mode === state.gearMode;
          if (mode === CONFIG.GEAR_MODES.NEUTRAL) {
            btn.className = active
              ? 'px-1.5 py-0.5 rounded bg-sky-500/35 text-sky-200 ring-1 ring-sky-400/70 cursor-pointer transition'
              : 'px-1.5 py-0.5 rounded text-slate-400 hover:text-sky-200 cursor-pointer transition';
          } else {
            btn.className = active
              ? 'px-1.5 py-0.5 rounded bg-amber-500/35 text-amber-200 ring-1 ring-amber-400/70 cursor-pointer transition'
              : 'px-1.5 py-0.5 rounded text-slate-400 hover:text-amber-200 cursor-pointer transition';
          }
        });
      },

      setMode(mode, silent = false) {
        const nextMode = mode === CONFIG.GEAR_MODES.NEUTRAL
          ? CONFIG.GEAR_MODES.NEUTRAL
          : CONFIG.GEAR_MODES.DRIVE;
        const changed = state.gearMode !== nextMode;
        state.gearMode = nextMode;
        if (nextMode === CONFIG.GEAR_MODES.NEUTRAL) {
          state.boosting = false;
        }
        this.syncButtons();
        if (!silent && changed) {
          if (nextMode === CONFIG.GEAR_MODES.NEUTRAL) {
            showToast('⚙️ 기어 변속: 중립 (N) · 공회전 및 탄력주행 (W로 RPM 공회전 가능)', 2200);
          } else {
            const driveGear = Math.max(1, Math.min(6, Math.floor((state.speed / Math.max(200, state.maxSpeed)) * 5.8) + 1));
            state.gear = driveGear;
            showToast(`⚙️ 기어 변속: 주행 (D${driveGear}) · 구동력 재연결`, 1800);
          }
        }
      },

      toggle() {
        this.setMode(this.isNeutral() ? CONFIG.GEAR_MODES.DRIVE : CONFIG.GEAR_MODES.NEUTRAL);
      }
    };

    function rebuildPlayerCar3D() {
      if (state.playerCarRoot) {
        const oldUd = state.playerCarRoot.userData;
        if (oldUd?.dashTexture?.dispose) oldUd.dashTexture.dispose();
        if (oldUd?.arHudTexture?.dispose) oldUd.arHudTexture.dispose();
        scene.remove(state.playerCarRoot);
      }
      const bridgeCar = global.HighwayBridge ? global.HighwayBridge.getEquippedCar() : CARS_3D_CATALOG[0];
      const resolved = resolveCarStyle(bridgeCar);
      const upgradeStats = global.HighwayBridge
        ? global.HighwayBridge.getCarUpgradeStats(bridgeCar)
        : { maxSpeed: resolved.maxSpeed, accel: resolved.accel };

      state.playerCarSpec = {
        ...resolved,
        ...bridgeCar,
        style: resolved.style,
        engineLabel: resolved.engineLabel || (bridgeCar.isElectric ? 'Dual Motor EV' : 'V6 Turbo'),
        moneyMult: resolved.moneyMult || 1.1
      };
      state.maxSpeed = Math.max(190, upgradeStats.maxSpeed || resolved.maxSpeed);
      state.accel = Math.max(68, upgradeStats.accel || resolved.accel);

      const carRoot = Car3DFactory.build(state.playerCarSpec, textures, { isPlayer: true, withEngine: true });
      carRoot.position.set(state.playerX, 0, 0);
      scene.add(carRoot);
      state.playerCarRoot = carRoot;
      CameraRigController.applyVisuals();

      const engEl = document.getElementById('engineModelName');
      if (engEl) engEl.textContent = state.playerCarSpec.engineLabel;
    }

    // ------------------------------------------------------------------------
    // 6. 경찰 · CCTV 도로교통법 단속 컨트롤러
    //    - 속도위반: CCTV 과태료 2만원 / 경찰 범칙금 9천원
    //    - 황색실선(중앙선) 침범: CCTV 과태료 7만원 / 경찰 범칙금 6만원
    // ------------------------------------------------------------------------
    const EnforcementController = {
      openNotice(sourceType, actualSpeed, limitSpeed, locationName) {
        if (state.pausedByModal) return;
        state.pausedByModal = true;
        economy.recordViolation();
        global.HighwayIncomeSystems?.onViolation?.();
        state.fineContext = { sourceType, actualSpeed, limitSpeed, locationName };

        const modal = document.getElementById('trafficFineModal');
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        const isYellow = sourceType === 'yellow_cctv' || sourceType === 'yellow_police';
        const isPolice = sourceType === 'police' || sourceType === 'yellow_police';

        if (isYellow) {
          const fineAmt = isPolice ? CONFIG.ECONOMY.YELLOW_LINE_PENALTY_KRW : CONFIG.ECONOMY.YELLOW_LINE_FINE_KRW;
          set('fineSourceIcon', isPolice ? '🚔' : '⚠️');
          set('fineModalTitle', isPolice ? '경찰 황색실선 침범 범칙금 고지서' : 'CCTV 중앙선(황색실선) 침범 과태료 고지서');
          set('fineCamId', isPolice ? 'PATROL-09 · 중앙선(황색실선) 침범 현장 단속' : 'CAM-YL02 · 무인 황색실선 침범 감시 CCTV');
          set('fineTimestamp', new Date().toLocaleString('ko-KR'));
          set('fineLimitVal', '황색실선 내');
          set('fineActualVal', '중앙선 침범');
          set('fineOverVal', '법규 위반');
          set('fineLocationText', locationName);
          set('fineCarText', state.playerCarSpec?.name || '플레이어 차량');
          set('fineCurrentMoney', economy.formatKRW(economy.moneyKRW));
          const ruleEl = document.getElementById('fineLawName');
          if (ruleEl) ruleEl.textContent = '도로교통법 제13조 제3항 (황색실선·중앙선 침범)';

          const summaryEl = document.getElementById('fineRuleSummary');
          if (summaryEl) {
            summaryEl.innerHTML = isPolice
              ? `좌측 노란색 실선(중앙선) 침범 현장 단속으로 <strong class="text-amber-300">범칙금 ${economy.formatKRW(fineAmt)}</strong>을 납부해야 주행을 재개할 수 있습니다.`
              : `좌측 노란색 실선(중앙선) 침범 무인 단속으로 <strong class="text-rose-300">과태료 ${economy.formatKRW(fineAmt)}</strong>을 납부해야 주행을 재개할 수 있습니다.`;
          }
          const hintEl = document.getElementById('fineCrossRuleHint');
          if (hintEl) hintEl.textContent = '※ 황색실선(중앙선) 침범 = 무인 CCTV 과태료 70,000원 · 경찰 현장 단속 범칙금 60,000원';
          const fineBtn = document.getElementById('payFine20kBtn');
          const penBtn = document.getElementById('payPenalty9kBtn');
          if (fineBtn) {
            fineBtn.innerHTML = `<span>💳 황색실선 과태료 납부하기</span><span class="font-arcade text-sm mt-0.5">${economy.formatKRW(CONFIG.ECONOMY.YELLOW_LINE_FINE_KRW)}</span>`;
            fineBtn.classList.toggle('hidden', isPolice);
          }
          if (penBtn) {
            penBtn.innerHTML = `<span>👮 황색실선 범칙금 납부하기</span><span class="font-arcade text-sm mt-0.5">${economy.formatKRW(CONFIG.ECONOMY.YELLOW_LINE_PENALTY_KRW)}</span>`;
            penBtn.classList.toggle('hidden', !isPolice);
          }
        } else {
          const isCCTV = sourceType === 'cctv';
          set('fineSourceIcon', isCCTV ? '📷' : '🚔');
          set('fineModalTitle', isCCTV ? '경찰 CCTV 속도위반 과태료 고지서' : '경찰 순찰대 속도위반 범칙금 고지서');
          set('fineCamId', isCCTV ? 'CAM-01 · 무인 과속단속 CCTV (과태료)' : 'PATROL-07 · 고속도로 순찰대 현장 단속 (범칙금)');
          set('fineTimestamp', new Date().toLocaleString('ko-KR'));
          set('fineLimitVal', `${Math.round(limitSpeed)} km/h`);
          set('fineActualVal', `${Math.round(actualSpeed)} km/h`);
          set('fineOverVal', `+${Math.max(1, Math.round(actualSpeed - limitSpeed))} km/h`);
          set('fineLocationText', locationName);
          set('fineCarText', state.playerCarSpec?.name || '플레이어 차량');
          set('fineCurrentMoney', economy.formatKRW(economy.moneyKRW));
          const ruleEl = document.getElementById('fineLawName');
          if (ruleEl) ruleEl.textContent = '도로교통법 제17조 (제한속도 위반)';

          const summaryEl = document.getElementById('fineRuleSummary');
          if (summaryEl) {
            summaryEl.innerHTML = isCCTV
              ? '무인 CCTV 속도위반 적발에 따라 <strong class="text-rose-300">과태료 20,000원</strong>을 납부해야 주행을 재개할 수 있습니다.'
              : '경찰 순찰차 현장 단속 적발에 따라 <strong class="text-amber-300">범칙금 9,000원</strong>을 납부해야 주행을 재개할 수 있습니다.';
          }
          const hintEl = document.getElementById('fineCrossRuleHint');
          if (hintEl) hintEl.textContent = '※ 속도위반: CCTV 과태료 20,000원 · 순찰차 범칙금 9,000원 | 황색실선 침범: 과태료 70,000원 · 범칙금 60,000원';
          const fineBtn = document.getElementById('payFine20kBtn');
          const penBtn = document.getElementById('payPenalty9kBtn');
          if (fineBtn) {
            fineBtn.innerHTML = '<span>💳 CCTV 과태료 납부하기</span><span class="font-arcade text-sm mt-0.5">20,000원</span>';
            fineBtn.classList.toggle('hidden', !isCCTV);
          }
          if (penBtn) {
            penBtn.innerHTML = '<span>👮 경찰 범칙금 납부하기</span><span class="font-arcade text-sm mt-0.5">9,000원</span>';
            penBtn.classList.toggle('hidden', isCCTV);
          }
        }

        modal?.classList.remove('hidden');
        modal?.classList.add('flex');
      },

      settle(type) {
        const ctxType = state.fineContext?.sourceType || (type === 'fine' ? 'cctv' : 'police');
        const isYellow = ctxType === 'yellow_cctv' || ctxType === 'yellow_police';
        const amount = isYellow
          ? (type === 'fine' ? CONFIG.ECONOMY.YELLOW_LINE_FINE_KRW : CONFIG.ECONOMY.YELLOW_LINE_PENALTY_KRW)
          : (type === 'fine' ? CONFIG.ECONOMY.SPEEDING_FINE_KRW : CONFIG.ECONOMY.SPEEDING_PENALTY_KRW);
        const label = isYellow
          ? (type === 'fine' ? `황색실선 침범 과태료 ${economy.formatKRW(amount)}` : `황색실선 침범 범칙금 ${economy.formatKRW(amount)}`)
          : (type === 'fine' ? '과태료 20,000원' : '범칙금 9,000원');

        economy.forceDeduct(amount);
        const modal = document.getElementById('trafficFineModal');
        modal?.classList.add('hidden');
        modal?.classList.remove('flex');
        state.pausedByModal = false;
        state.policePursuit.active = false;
        state.policePursuit.cooldown = 14;
        state.yellowLineCooldown = 5.0;
        if (isYellow) {
          state.playerX = LANE_X[0];
          state.steerAngle = 0;
        }
        // 단속 후 제한속도보다 낮은 속도로 확실히 감속하고 잠시 가속 입력을 차단한다.
        state.enforcementTargetSpeed = Math.max(35, state.speedLimit - 12);
        state.speed = Math.min(state.speed, state.enforcementTargetSpeed);
        state.enforcementSlowdownTimer = 2.0;
        state.boosting = false;
        state.boosterButtonHeld = false;
        document.getElementById('policeAlertVignette')?.classList.remove('active');
        showToast(`✅ 도로교통법 ${label} 납부 완료! (잔액 ${economy.formatKRW(economy.moneyKRW)})`, 3000);
      }
    };

    // ------------------------------------------------------------------------
    // 7. 추돌 사고 시네마틱 컨트롤러 (Hitstop + Slow-mo + DebrisPool)
    // ------------------------------------------------------------------------
    const CrashController = {
      trigger(reasonText) {
        if (state.crashTimer > 0 || state.invulnTimer > 0) return;
        const bridge = global.HighwayBridge;
        const equipped = bridge ? bridge.getEquippedCar() : state.playerCarSpec;
        if (bridge && bridge.getCarSkillType(equipped) === 'armor' && state.armorCooldown <= 0) {
          state.armorCooldown = 20;
          state.invulnTimer = 1.6;
          bridge.playSfx('coin');
          showToast('🛡️ 강화 차체 스킬 발동! 충돌 피해를 방어했습니다!', 2200);
          return;
        }

        sound3d.playCrashBoom();
        global.HighwayIncomeSystems?.onCrash?.();
        if (bridge) {
          bridge.playSfx('crash');
          bridge.addAccident();
          const nextLives = Math.max(0, bridge.getLives() - 1);
          bridge.setLives(nextLives);
          if (nextLives <= 0 && !state.duel.active) {
            state.pendingGameOverReason = reasonText || '고속도로 추돌 사고로 차량 운행이 중단되었습니다.';
          }
        }

        state.hitstopTimer = 0.11;
        state.crashTimer = 1.65;
        state.crashSpinY = 0;
        state.crashTiltZ = 0;
        state.cameraTrauma = 1.0;
        state.speed = Math.max(25, state.speed * 0.35);

        debrisMesh.visible = true;
        for (let i = 0; i < DEBRIS_COUNT; i++) {
          const d = debrisState[i];
          d.x = state.playerX + (Math.random() - 0.5) * 1.8;
          d.y = 0.7 + Math.random() * 1.0;
          d.z = (Math.random() - 0.5) * 2.4;
          d.vx = (Math.random() - 0.5) * 16;
          d.vy = 4.5 + Math.random() * 9.5;
          d.vz = (Math.random() - 0.5) * 18 - 4;
          d.rx = Math.random() * 6;
          d.ry = Math.random() * 6;
          d.rz = Math.random() * 6;
          d.vrx = (Math.random() - 0.5) * 14;
          d.vry = (Math.random() - 0.5) * 14;
          d.scale = 0.55 + Math.random() * 0.95;
        }

        playerCrashFxGroup.visible = true;
        const detail = document.getElementById('crashCinemaDetail');
        if (detail) detail.textContent = `${reasonText} · 에어백 전개 · 긴급 복구 중...`;
        document.getElementById('crashCinemaOverlay')?.classList.remove('hidden');
      },

      update(rawDt, elapsed) {
        state.crashTimer -= rawDt;
        state.crashSpinY += rawDt * 4.2;
        state.crashTiltZ = Math.sin(elapsed * 22) * 0.28;
        state.speed = Math.max(0, state.speed - 90 * rawDt);
        state.cameraTrauma = Math.max(0, state.cameraTrauma - rawDt * 0.65);

        for (let i = 0; i < DEBRIS_COUNT; i++) {
          const d = debrisState[i];
          d.vy -= 22 * rawDt;
          d.x += d.vx * rawDt;
          d.y += d.vy * rawDt;
          d.z += d.vz * rawDt;
          if (d.y < 0.14) {
            d.y = 0.14;
            d.vy *= -0.45;
            d.vx *= 0.78;
            d.vz *= 0.78;
          }
          d.rx += d.vrx * rawDt;
          d.ry += d.vry * rawDt;
          debrisDummy.position.set(d.x, d.y, d.z);
          debrisDummy.rotation.set(d.rx, d.ry, d.rz);
          debrisDummy.scale.setScalar(d.scale);
          debrisDummy.updateMatrix();
          debrisMesh.setMatrixAt(i, debrisDummy.matrix);
        }
        debrisMesh.instanceMatrix.needsUpdate = true;

        playerCrashFxGroup.position.set(state.playerX, 0, 0);
        pFireMesh.scale.set(1 + Math.sin(elapsed * 32) * 0.25, 1 + Math.cos(elapsed * 28) * 0.3, 1);
        pSmokeMeshes.forEach((sm, idx) => {
          sm.position.y = 1.6 + ((elapsed * 3.5 + idx * 0.7) % 4.5);
          sm.scale.setScalar(0.8 + sm.position.y * 0.25);
        });
        crashLight.position.set(state.playerX, 2.5, -1.0);
        crashLight.intensity = 120 + Math.sin(elapsed * 35) * 45;

        if (state.crashTimer <= 0) {
          debrisMesh.visible = false;
          playerCrashFxGroup.visible = false;
          crashLight.intensity = 0;
          document.getElementById('crashCinemaOverlay')?.classList.add('hidden');
          state.crashSpinY = 0;
          state.crashTiltZ = 0;
          state.invulnTimer = 2.4;
          state.speed = 92;
          if (state.pendingGameOverReason && global.HighwayBridge) {
            const reason = state.pendingGameOverReason;
            state.pendingGameOverReason = null;
            state.active = false;
            document.getElementById('hud3dLayer')?.classList.add('hidden');
            global.HighwayBridge.triggerGameOver(reason);
            return true; // game over triggered
          }
        }
        return false;
      }
    };

    // ------------------------------------------------------------------------
    // 8. AI 교통체증 · 주유 · IC 출구 · 순찰차 컨트롤러
    // ------------------------------------------------------------------------
    const TrafficAIController = {
      clear() {
        state.aiCars.forEach((a) => scene.remove(a.mesh));
        state.aiCars = [];
      },

      spawnInitial() {
        // 이미 AI 풀이 생성되어 있으면 3D 메쉬/텍스처를 재사용해 GPU 메모리 누수 및 탭 새로고침 크래시 원천 방지
        if (state.aiCars.length > 0) {
          for (let i = 0; i < state.aiCars.length; i++) {
            const ai = state.aiCars[i];
            const lane = i % 4;
            const z = -42 - i * 24 - Math.random() * 10;
            ai.active = true;
            ai.mode = 'highway';
            ai.lane = lane;
            ai.targetLane = lane;
            ai.pendingLane = null;
            ai.preBlinkTimer = 0;
            ai.x = LANE_X[lane];
            ai.z = z;
            ai.speed = ai.cruiseSpeed;
            ai.braking = false;
            ai.blinkDir = 0;
            ai.nearMissed = false;
            ai.hornBadgeTimer = 0;
            ai.exitProgress = 0;
            ai.entryProgress = 0;
            ai.busBoardTimer = 0;
            ai.mesh.position.set(ai.x, 0, ai.z);
            ai.mesh.rotation.set(0, 0, 0);
            ai.mesh.visible = true;
            if (ai.statusSprite) ai.statusSprite.visible = false;
          }
          return;
        }
        this.clear();
        const count = CONFIG.TRAFFIC.AI_POOL_SIZE;
        const specialList = Array.isArray(SPECIAL_TRAFFIC_CATALOG) ? SPECIAL_TRAFFIC_CATALOG : [];
        // 구급차, 소방차, 장례식 운구차, 고속버스, 민주당 후보 유세차, 대통령 후보 유세차 고정 슬롯 배치
        const byStyle = (st, variant) => specialList.find((s) => s.style === st && (!variant || s.campaignVariant === variant));
        const specialSlots = {
          1: byStyle('ambulance'),                // 119 구급차
          2: byStyle('wide_bus'),                 // M4101 빨간 광역버스 (AI 전용)
          4: byStyle('hearse'),                   // 장례식 리무진 운구차
          6: byStyle('bus'),                      // 고속버스 1호
          8: byStyle('campaign_truck', 'democratic'), // 민주당 후보 홍보 유세차
          10: byStyle('wide_bus'),                // M4101 빨간 광역버스 2호 (AI 전용)
          12: byStyle('fire_truck'),              // 119 소방차
          15: byStyle('campaign_truck', 'president'), // 대통령 후보 홍보 유세차
          17: byStyle('bus'),                     // 고속버스 2호
          19: byStyle('wide_bus'),                // M4101 빨간 광역버스 3호 (AI 전용)
          21: byStyle('ambulance'),               // 119 구급차 2호
          24: byStyle('hearse'),                  // 장례식 리무진 운구차 2호
          27: byStyle('campaign_truck', 'democratic'), // 민주당 후보 홍보 유세차 2호
          29: byStyle('wide_bus'),                // M4101 빨간 광역버스 4호 (AI 전용)
          30: byStyle('bus'),                     // 고속버스 3호
          32: byStyle('campaign_truck', 'president')   // 대통령 후보 홍보 유세차 2호
        };

        for (let i = 0; i < count; i++) {
          const isPolice = (i === 3 || i === 11 || i === 23);
          const specialSpec = specialSlots[i] || null;
          const spec = isPolice ? CARS_3D_CATALOG[4] : (specialSpec || CARS_3D_CATALOG[i % CARS_3D_CATALOG.length]);
          const mesh = Car3DFactory.build(spec, textures);
          const lane = i % 4;
          const z = -42 - i * 24 - Math.random() * 10;
          mesh.position.set(LANE_X[lane], 0, z);
          scene.add(mesh);

          const statusSprite = textures.createLabelSprite('⛽ AI 주유 중...', 'rgba(6,78,59,0.9)', '#6ee7b7', '#34d399');
          statusSprite.position.set(0, 3.1, 0);
          statusSprite.visible = false;
          mesh.add(statusSprite);

          if (specialSpec?.bannerText) {
            const bgCol = specialSpec.style === 'ambulance' || specialSpec.style === 'fire_truck'
              ? 'rgba(153,27,27,0.92)'
              : specialSpec.campaignVariant === 'democratic'
                ? 'rgba(29,78,216,0.94)'
                : specialSpec.campaignVariant === 'president'
                  ? 'rgba(185,28,28,0.94)'
                  : specialSpec.style === 'hearse'
                    ? 'rgba(9,9,11,0.94)'
                    : 'rgba(15,23,42,0.92)';
            const borderCol = specialSpec.campaignVariant === 'president' ? '#fde047' : specialSpec.style === 'hearse' ? '#e2e8f0' : specialSpec.style === 'wide_bus' ? '#fca5a5' : '#7dd3fc';
            const tag = textures.createLabelSprite(specialSpec.bannerText, bgCol, '#ffffff', borderCol);
            tag.scale.set(4.4, 1.05, 1);
            tag.position.set(0, (specialSpec.style === 'bus' || specialSpec.style === 'wide_bus' || specialSpec.style === 'campaign_truck') ? 4.2 : 3.2, 0);
            mesh.add(tag);
          }

          const baseCruise = isPolice ? 105 : specialSpec ? Math.max(76, specialSpec.maxSpeed * 0.72) : Math.min(125, Math.max(68, spec.maxSpeed * 0.44 + Math.random() * 18));
          state.aiCars.push({
            mesh, spec, isPolice, isSpecial: Boolean(specialSpec), active: true, lane, targetLane: lane, pendingLane: null, preBlinkTimer: 0, x: LANE_X[lane], z,
            speed: baseCruise, cruiseSpeed: baseCruise, braking: false, blinkDir: 0,
            hornCooldown: 2 + Math.random() * 4, hornBadgeTimer: 0,
            laneTimer: 1.5 + Math.random() * 3, mode: 'highway', nearMissed: false,
            fuelNeed: !specialSpec && Math.random() < 0.35, refuelPct: 22, busBoardTimer: 0, exitProgress: 0, entryProgress: 0, statusSprite
          });
        }
      },

      recycle(ai, poolIndex = 0) {
        const zoneLimits = CONFIG.TRAFFIC.ZONE_MAX_ACTIVE || {};
        const maxActive = zoneLimits[state.currentZone] || 24;
        const shouldBeActive = poolIndex < maxActive;
        ai.active = shouldBeActive;
        ai.mesh.visible = shouldBeActive;

        const spawnSpacing = state.currentZone === 'city' ? 20 : state.currentZone === 'apartment' ? 24 : 28;
        const spawnZ = -440 - Math.random() * 240;
        const candidateLanes = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
        let chosenLane = candidateLanes[0];
        for (const ln of candidateLanes) {
          if (state.construction.active && state.construction.lane === ln) continue;
          const conflict = state.aiCars.some((o) => o !== ai && o.active !== false && o.lane === ln && Math.abs(o.z - spawnZ) < spawnSpacing);
          if (!conflict) { chosenLane = ln; break; }
        }
        ai.mode = 'highway';
        ai.lane = chosenLane;
        ai.targetLane = chosenLane;
        ai.pendingLane = null;
        ai.preBlinkTimer = 0;
        ai.x = LANE_X[chosenLane];
        ai.z = spawnZ;
        ai.mesh.rotation.set(0, 0, 0);
        ai.speed = ai.cruiseSpeed;
        ai.blinkDir = 0;
        ai.nearMissed = false;
        ai.hornBadgeTimer = 0;
        ai.fuelNeed = !ai.isPolice && Math.random() < 0.42;
        ai.refuelPct = 18 + Math.random() * 25;
        ai.exitProgress = 0;
        ai.entryProgress = 0;
        ai.busBoardTimer = 0;
        ai.statusSprite.visible = false;
        if (state.gasStation.aiInBay === ai) state.gasStation.aiInBay = null;
        if (state.wideBusStop.busInBay === ai) state.wideBusStop.busInBay = null;
      },

      triggerAiHorn(ai, reasonLabel = '📯 빵빵!') {
        if (state.aiGlobalHornCooldown > 0 || ai.hornCooldown > 0) return;
        state.aiGlobalHornCooldown = 2.6;
        ai.hornCooldown = 5.5 + Math.random() * 4;
        ai.hornBadgeTimer = 1.45;
        const isHeavy = ['truck', 'bus', 'fire_truck', 'campaign_truck'].includes(ai.spec.style);
        const pan = THREE.MathUtils.clamp((ai.x - state.playerX) / 10, -0.85, 0.85);
        sound3d.playAiHorn(isHeavy, pan);
        if (ai.statusSprite) {
          ai.statusSprite.userData.redraw?.(reasonLabel);
          ai.statusSprite.visible = true;
        }
      },

      spawnFromICEntry() {
        if (!state.icEntry.active || state.icEntry.z < -280 || state.icEntry.z > -10) return;
        // IC 입구가 IC 출구와 너무 가깝지 않은지 안전 검증 (출구에서 진입하는 현상 방지)
        if (state.icExit.active && Math.abs(state.icEntry.z - state.icExit.z) < 120) return;
        // 화면 밖 또는 멀리 있는 AI 차량 1대를 선택해 IC 입구 램프에서 실제로 진입시킴
        const cand = state.aiCars.find((a) => !a.isPolice && a.spec.style !== 'wide_bus' && a.mode === 'highway' && (a.active === false || a.z < -340 || a.z > 25));
        if (!cand) return;
        const alreadyNear = state.aiCars.some((o) => o !== cand && o.mode === 'entering' && o.entryProgress < 0.55);
        if (alreadyNear) return;
        const mergeClear = state.aiCars.every((o) => o === cand || o.active === false || o.mode !== 'highway' || o.targetLane !== 3 || Math.abs(o.z - (state.icEntry.z - 14)) > 26);
        if (!mergeClear) return;
        cand.active = true;
        cand.mesh.visible = true;
        cand.mode = 'entering';
        cand.entryProgress = 0;
        cand.lane = 3;
        cand.targetLane = 3;
        cand.pendingLane = null;
        cand.preBlinkTimer = 0;
        cand.blinkDir = -1; // 좌측 깜빡이 켜고 고속도로 본선으로 합류!
        cand.x = 24.8;
        cand.z = state.icEntry.z + 34;
        cand.speed = Math.max(76, cand.cruiseSpeed * 0.85);
        cand.nearMissed = false;
        cand.mesh.position.set(cand.x, 0, cand.z);
        cand.mesh.rotation.y = 0.28;
        if (cand.statusSprite) {
          cand.statusSprite.userData.redraw?.(`↙ ${state.icEntry.cityName} IC 진입 합류`);
          cand.statusSprite.visible = true;
        }
      },

      update(dt, rawDt, elapsed, speedMps, moveZ, route) {
        if (state.aiGlobalHornCooldown > 0) state.aiGlobalHornCooldown = Math.max(0, state.aiGlobalHornCooldown - rawDt);
        if (state.icEntry.active) {
          state.icEntry.spawnCooldown -= dt;
          if (state.icEntry.spawnCooldown <= 0 && state.icEntry.z > -260 && state.icEntry.z < 10) {
            state.icEntry.spawnCooldown = 1.6;
            this.spawnFromICEntry();
          }
        }
        state.jamTimer -= dt;
        if (state.jamTimer <= 0) {
          state.jamWaveActive = !state.jamWaveActive;
          state.jamTimer = state.jamWaveActive ? 16 : 22;
          if (state.jamWaveActive) showToast('🔴 고속도로 교통체증 구간 진입! AI 차량 감속 및 브레이크등 주의', 2500);
        }

        let slowCarsCount = 0;
        const zoneLimits = CONFIG.TRAFFIC.ZONE_MAX_ACTIVE || {};
        const maxActiveForZone = zoneLimits[state.currentZone] || 24;
        const jamSpeedCap = state.jamWaveActive ? 46 : 140;
        const pRoot = state.playerCarRoot;

        for (let i = 0; i < state.aiCars.length; i++) {
          const ai = state.aiCars[i];
          if (ai.active === false) {
            if (i < maxActiveForZone) {
              this.recycle(ai, i);
            } else {
              continue;
            }
          }
          const ud = ai.mesh.userData;

          if (ai.hornCooldown > 0) ai.hornCooldown = Math.max(0, ai.hornCooldown - rawDt);
          if (ai.hornBadgeTimer > 0) {
            ai.hornBadgeTimer -= rawDt;
            if (ai.hornBadgeTimer <= 0 && ai.mode === 'highway') ai.statusSprite.visible = false;
          }

          if (ai.mode === 'entering') {
            // IC 입구 전용: 우측 진입 램프(외곽 +24.8m) → 본선 4차선(LANE_X[3]) 방향으로만 정확히 합류 진입!
            ai.entryProgress += dt * 0.56;
            ai.blinkDir = -1;
            const t = Math.min(1, ai.entryProgress);
            ai.x = THREE.MathUtils.lerp(24.8, LANE_X[3], t);
            ai.z = THREE.MathUtils.lerp(state.icEntry.z + 34, state.icEntry.z - 22, t);
            ai.mesh.position.set(ai.x, 0, ai.z);
            ai.mesh.rotation.y = 0.28 * (1 - t);
            if (t >= 1) {
              ai.mode = 'highway';
              ai.lane = 3;
              ai.targetLane = 3;
              ai.x = LANE_X[3];
              ai.blinkDir = 0;
              ai.mesh.rotation.y = 0;
              ai.statusSprite.visible = false;
            }
            if (ai.z > 50 || state.icEntry.z > 65) this.recycle(ai, i);
          } else if (ai.mode === 'exiting') {
            // IC 출구 전용: 본선 4차선(LANE_X[3]) → 우측 출구 램프 외곽(+26.5m) 방향으로만 자연스럽게 이탈!
            ai.exitProgress += dt * 0.58;
            ai.blinkDir = 1;
            const t = Math.min(1, ai.exitProgress);
            ai.x = THREE.MathUtils.lerp(ai.exitStartX ?? LANE_X[3], 26.5, t);
            ai.z = state.icExit.z + THREE.MathUtils.lerp(ai.exitStartRelZ ?? 22, -40, t);
            ai.mesh.position.set(ai.x, 0, ai.z);
            ai.mesh.rotation.y = -0.28 * Math.min(1, t * 2.5);
            if (t >= 1 || ai.z > 48 || state.icExit.z > 62) this.recycle(ai, i);
          } else if (ai.mode === 'gas_enter') {
            ai.blinkDir = 1;
            ai.x = THREE.MathUtils.damp(ai.x, ROAD_WIDTH / 2 + 4.4, 4.5, dt);
            const pumpZ = state.gasStation.z - 2.5;
            ai.z = THREE.MathUtils.damp(ai.z + moveZ, pumpZ, 4.2, dt);
            ai.speed = THREE.MathUtils.damp(ai.speed, 0, 4.5, dt);
            ai.mesh.position.set(ai.x, 0, ai.z);
            if (Math.abs(ai.x - (ROAD_WIDTH / 2 + 4.4)) < 0.9 && Math.abs(ai.z - pumpZ) < 4.0) {
              ai.mode = 'gas_refuel';
              ai.statusSprite.visible = true;
            }
            if (state.gasStation.z > 55) this.recycle(ai, i);
          } else if (ai.mode === 'gas_refuel') {
            ai.blinkDir = 0;
            ai.speed = 0;
            ai.x = ROAD_WIDTH / 2 + 4.4;
            ai.z = state.gasStation.z - 2.5;
            ai.mesh.position.set(ai.x, 0, ai.z);
            ai.refuelPct = Math.min(100, ai.refuelPct + 28 * dt);
            ai.statusSprite.userData.redraw?.(`⛽ AI 주유 중 ${Math.round(ai.refuelPct)}%`);
            if (ai.refuelPct >= 100 || state.gasStation.z > 32) {
              ai.mode = 'gas_leave';
              ai.fuelNeed = false;
              ai.statusSprite.visible = false;
              if (state.gasStation.aiInBay === ai) state.gasStation.aiInBay = null;
            }
          } else if (ai.mode === 'bus_stop_enter') {
            // AI 광역버스 전용: 우측 깜빡이를 켜고 고속도로 광역버스 정류장 베이로 진입 감속
            ai.blinkDir = 1;
            ai.x = THREE.MathUtils.damp(ai.x, ROAD_WIDTH / 2 + 4.4, 4.5, dt);
            const stopZ = state.wideBusStop.z;
            ai.z = THREE.MathUtils.damp(ai.z + moveZ, stopZ, 4.2, dt);
            ai.speed = THREE.MathUtils.damp(ai.speed, 0, 4.5, dt);
            ai.mesh.position.set(ai.x, 0, ai.z);
            if (Math.abs(ai.x - (ROAD_WIDTH / 2 + 4.4)) < 0.9 && Math.abs(ai.z - stopZ) < 4.5) {
              ai.mode = 'bus_stop_board';
              ai.busBoardTimer = 0;
              ai.statusSprite.userData.redraw?.('🚌 광역버스 승객 승하차 중...');
              ai.statusSprite.visible = true;
            }
            if (state.wideBusStop.z > 60) this.recycle(ai, i);
          } else if (ai.mode === 'bus_stop_board') {
            ai.blinkDir = 1;
            ai.speed = 0;
            ai.x = ROAD_WIDTH / 2 + 4.4;
            ai.z = state.wideBusStop.z;
            ai.mesh.position.set(ai.x, 0, ai.z);
            ai.busBoardTimer += dt;
            if (ai.busBoardTimer >= 2.6 || state.wideBusStop.z > 34) {
              ai.mode = 'bus_stop_leave';
              ai.statusSprite.userData.redraw?.('🚌 광역버스 출발 · 본선 합류');
              if (state.wideBusStop.busInBay === ai) state.wideBusStop.busInBay = null;
            }
          } else if (ai.mode === 'bus_stop_leave') {
            ai.blinkDir = -1;
            ai.x = THREE.MathUtils.damp(ai.x, LANE_X[3], 3.2, dt);
            ai.speed = THREE.MathUtils.damp(ai.speed, ai.cruiseSpeed, 2.5, dt);
            ai.z += (speedMps - (ai.speed / 3.6) * 1.15) * dt;
            ai.mesh.position.set(ai.x, 0, ai.z);
            if (Math.abs(ai.x - LANE_X[3]) < 0.5) {
              ai.mode = 'highway';
              ai.lane = 3;
              ai.targetLane = 3;
              ai.blinkDir = 0;
              ai.statusSprite.visible = false;
            }
            if (ai.z > 42 || ai.z < -720) this.recycle(ai, i);
          } else if (ai.mode === 'gas_leave') {
            ai.blinkDir = -1;
            ai.x = THREE.MathUtils.damp(ai.x, LANE_X[3], 3.2, dt);
            ai.speed = THREE.MathUtils.damp(ai.speed, ai.cruiseSpeed, 2.5, dt);
            const prevAiZ = ai.z;
            ai.z += (speedMps - (ai.speed / 3.6) * 1.15) * dt;
            ai.mesh.position.set(ai.x, 0, ai.z);

            // 아슬아슬 추월(니어미스 콤보) 판정 및 3D 골드 스파크 VFX
            if (
              !ai.nearMissed &&
              state.crashTimer <= 0 &&
              !state.gasStation.playerRefueling &&
              state.speed >= 122 &&
              prevAiZ < 0 &&
              ai.z >= 0
            ) {
              const lateralGap = Math.abs(ai.x - state.playerX);
              const safeClear = (ai.mesh.userData.width + (pRoot?.userData.width || 2.0)) * 0.42;
              if (lateralGap >= safeClear && lateralGap < safeClear + 2.55) {
                ai.nearMissed = true;
                triggerNearMiss(ai.x);
              }
            }
            if (Math.abs(ai.x - LANE_X[3]) < 0.5) {
              ai.mode = 'highway';
              ai.lane = 3;
              ai.targetLane = 3;
              ai.blinkDir = 0;
            }
            if (ai.z > 42 || ai.z < -720) this.recycle(ai, i);
          } else {
            ai.laneTimer -= dt;
            // IC 출구 접근 시: 오직 IC 출구 램프 시작점(+16~+28m)의 4차선(lane 3) 차량만 우측 출구로 진출! (입구 구간 절대 금지)
            if (!ai.isPolice && ai.spec.style !== 'wide_bus' && state.icExit.active && (i % 2 === 0)) {
              const distToExit = ai.z - state.icExit.z;
              const awayFromEntry = !state.icEntry.active || Math.abs(ai.z - state.icEntry.z) > 95;
              if (awayFromEntry && ai.lane === 3 && Math.abs(ai.x - LANE_X[3]) < 0.8 && distToExit > 16 && distToExit < 28) {
                ai.mode = 'exiting';
                ai.exitProgress = 0;
                ai.exitStartX = ai.x;
                ai.exitStartRelZ = distToExit;
                ai.blinkDir = 1;
                ai.statusSprite.userData.redraw?.(`↗ ${state.icExit.cityName} IC 진출`);
                ai.statusSprite.visible = true;
                continue;
              } else if (awayFromEntry && ai.lane >= 1 && ai.lane < 3 && distToExit >= 30 && distToExit < 120 && ai.pendingLane === null && ai.targetLane === ai.lane) {
                ai.blinkDir = 1;
                ai.pendingLane = ai.lane + 1;
                ai.preBlinkTimer = 0.55;
              }
            }
            // AI 전용 광역버스가 광역버스 정류장에 접근하면 자동으로 우측 베이 정차·승하차!
            if (ai.spec.style === 'wide_bus' && state.wideBusStop.active && !state.wideBusStop.busInBay) {
              const distToStop = ai.z - state.wideBusStop.z;
              if (ai.lane >= 2 && distToStop > -12 && distToStop < 56) {
                state.wideBusStop.busInBay = ai;
                ai.mode = 'bus_stop_enter';
                ai.statusSprite.userData.redraw?.('🚌 광역버스 정류장 진입');
                ai.statusSprite.visible = true;
                continue;
              } else if (ai.lane < 3 && distToStop >= 56 && distToStop < 130 && ai.pendingLane === null && ai.targetLane === ai.lane) {
                ai.blinkDir = 1;
                ai.pendingLane = ai.lane + 1;
                ai.preBlinkTimer = 0.5;
              }
            }
            if (ai.fuelNeed && state.gasStation.active && !state.gasStation.aiInBay && ai.lane >= 2 && ai.z > state.gasStation.z - 55 && ai.z < state.gasStation.z + 10) {
              state.gasStation.aiInBay = ai;
              ai.mode = 'gas_enter';
              continue;
            }

            // 사전 예고 깜빡이(0.6초) 완료 후 차선 이동 시작
            if (ai.pendingLane !== null) {
              ai.preBlinkTimer -= dt;
              ai.blinkDir = ai.pendingLane > ai.lane ? 1 : -1;
              if (ai.preBlinkTimer <= 0) {
                ai.targetLane = ai.pendingLane;
                ai.pendingLane = null;
              }
            }

            let frontGap = 999;
            let frontSpeed = ai.cruiseSpeed;
            for (let j = 0; j < state.aiCars.length; j++) {
              if (i === j) continue;
              const other = state.aiCars[j];
              if (other.mode !== 'highway' || other.active === false) continue;
              if (Math.abs(other.x - ai.x) < 2.2 && other.z < ai.z) {
                const gap = (ai.z - other.z) - (ai.spec.style === 'bus' ? 10 : 6);
                if (gap > 0 && gap < frontGap) { frontGap = gap; frontSpeed = other.speed; }
              }
            }

            const constructionAhead = state.construction.active && ai.targetLane === state.construction.lane && ai.z > state.construction.z - 32 && ai.z < state.construction.z + 65;
            let desired = Math.min(ai.cruiseSpeed, jamSpeedCap);
            ai.braking = false;
            if (frontGap < 26 || constructionAhead) {
              desired = Math.min(desired, constructionAhead ? 32 : Math.max(22, frontSpeed - 8));
              ai.braking = true;
              // 정체 구간에서 앞차가 너무 느릴 때 가끔 AI 경적 울림
              if (frontGap < 16 && Math.abs(ai.z) < 52 && Math.random() < dt * 0.45) {
                this.triggerAiHorn(ai, '📯 빵빵! (정체)');
              }
              if ((ai.laneTimer <= 0 || constructionAhead) && ai.pendingLane === null && ai.targetLane === ai.lane) {
                const options = [ai.lane - 1, ai.lane + 1].filter((l) => l >= 0 && l < 4);
                for (const cand of options) {
                  if (state.construction.active && state.construction.lane === cand && constructionAhead) continue;
                  const clear = state.aiCars.every((o) => o === ai || o.active === false || o.mode !== 'highway' || o.targetLane !== cand || Math.abs(o.z - ai.z) > 20);
                  if (clear) {
                    ai.blinkDir = cand > ai.lane ? 1 : -1;
                    ai.pendingLane = cand;
                    ai.preBlinkTimer = constructionAhead ? 0.25 : 0.65;
                    ai.laneTimer = 2.8 + Math.random() * 2;
                    break;
                  }
                }
              }
            } else if (ai.laneTimer <= 0 && ai.pendingLane === null && ai.targetLane === ai.lane && Math.abs(ai.z) < 120) {
              // 일반 주행 중에도 자연스럽게 깜빡이 켜고 차선 변경
              ai.laneTimer = 4.2 + Math.random() * 4.5;
              const options = [ai.lane - 1, ai.lane + 1].filter((l) => l >= 0 && l < 4);
              const cand = options[Math.floor(Math.random() * options.length)];
              if (cand !== undefined) {
                const clear = state.aiCars.every((o) => o === ai || o.active === false || o.mode !== 'highway' || o.targetLane !== cand || Math.abs(o.z - ai.z) > 24);
                if (clear && Math.abs(LANE_X[cand] - state.playerX) > 2.2) {
                  ai.blinkDir = cand > ai.lane ? 1 : -1;
                  ai.pendingLane = cand;
                  ai.preBlinkTimer = 0.7;
                }
              }
            }

            // 플레이어가 AI 바로 앞/옆에 바짝 끼어들면 AI가 경고 경적 울림!
            if (
              !ai.isPolice &&
              state.speed > 45 &&
              Math.abs(ai.z) < 20 &&
              Math.abs(ai.x - state.playerX) < 2.65 &&
              ai.z > -16 && ai.z < 12
            ) {
              this.triggerAiHorn(ai, '📯 빵빵! 끼어들기 주의');
            }

            ai.speed = THREE.MathUtils.damp(ai.speed, desired, 2.2, dt);
            if (ai.speed < 62) slowCarsCount++;

            const dx = LANE_X[ai.targetLane] - ai.x;
            ai.x += dx * Math.min(1, dt * 3.8);
            ai.mesh.rotation.y = -THREE.MathUtils.clamp(dx * 0.08, -0.18, 0.18);
            if (Math.abs(dx) < 0.15) { ai.lane = ai.targetLane; if (ai.pendingLane === null) ai.blinkDir = 0; }

            const prevAiZ = ai.z;
            ai.z += (speedMps - (ai.speed / 3.6) * 1.15) * dt;
            ai.mesh.position.set(ai.x, 0, ai.z);

            // 아슬아슬 추월(니어미스 콤보) 판정 및 3D 골드 스파크 VFX
            if (
              !ai.nearMissed &&
              state.crashTimer <= 0 &&
              !state.gasStation.playerRefueling &&
              state.speed >= 122 &&
              prevAiZ < 0 &&
              ai.z >= 0
            ) {
              const lateralGap = Math.abs(ai.x - state.playerX);
              const safeClear = (ai.mesh.userData.width + (pRoot?.userData.width || 2.0)) * 0.42;
              if (lateralGap >= safeClear && lateralGap < safeClear + 2.55) {
                ai.nearMissed = true;
                triggerNearMiss(ai.x);
              }
            }

            if (ai.isPolice && !state.duel.active && !state.policePursuit.active && state.policePursuit.cooldown <= 0 && Math.abs(ai.z) < 28 && state.speed > state.speedLimit + 8) {
              state.policePursuit.active = true;
              state.policePursuit.timer = 1.65;
              state.policePursuit.car = ai;
              document.getElementById('policeAlertVignette')?.classList.add('active');
              showToast(`🚨 경찰 순찰차 속도위반 적발! (${Math.round(state.speed)} / 제한 ${state.speedLimit}km/h)`, 2400);
            }

            if (
              state.crashTimer <= 0 &&
              state.invulnTimer <= 0 &&
              !state.gasStation.playerRefueling &&
              !state.evStation.playerCharging &&
              !state.restArea.playerResting
            ) {
              const halfL = (ai.mesh.userData.length + (pRoot?.userData.length || 4.6)) * 0.44;
              const halfW = (ai.mesh.userData.width + (pRoot?.userData.width || 2.0)) * 0.42;
              if (Math.abs(ai.z) < halfL && Math.abs(ai.x - state.playerX) < halfW) {
                CrashController.trigger(`${ai.spec.name} 차량과 고속도로 추돌 사고!`);
                this.recycle(ai, i);
                continue;
              }
            }
            if (ai.z > 42 || ai.z < -740) this.recycle(ai, i);
          }

          const aiInRange = ai.active !== false && ai.z > -390 && ai.z < 50;
          ai.mesh.visible = aiInRange;
          if (!aiInRange) continue;

          const aiWheelSpin = (ai.speed / 3.6) * dt * 2.2;
          ud.wheels?.forEach((w) => { w.rotation.x -= aiWheelSpin; });
          if (ud.tailLightMat) ud.tailLightMat.emissiveIntensity = ai.braking ? 4.2 : (1.1 + state.nightFactor * 1.1);
          if (ud.headlightBeamMat) ud.headlightBeamMat.opacity = THREE.MathUtils.clamp(state.nightFactor * 0.52 + state.sunsetFactor * 0.14, 0, 0.58);
          const blinkOn = Math.floor(elapsed * 7) % 2 === 0;
          if (ud.leftBlinkMat) ud.leftBlinkMat.emissiveIntensity = (ai.blinkDir < 0 && blinkOn) ? 4.6 : 0;
          if (ud.rightBlinkMat) ud.rightBlinkMat.emissiveIntensity = (ai.blinkDir > 0 && blinkOn) ? 4.6 : 0;
          if (ud.sirenRedMesh && ud.sirenBlueMesh) {
            const flip = Math.floor(elapsed * (state.policePursuit.active ? 14 : 6)) % 2 === 0;
            ud.sirenRedMesh.material.emissiveIntensity = flip ? 4.0 : 0.2;
            ud.sirenBlueMesh.material.emissiveIntensity = flip ? 0.2 : 4.0;
          }
        }

        state.jamLevel = (state.jamWaveActive || slowCarsCount >= 6) ? '정체' : slowCarsCount >= 3 ? '서행' : '원활';

        if (state.policePursuit.cooldown > 0) state.policePursuit.cooldown -= rawDt;
        if (state.policePursuit.active) {
          state.policePursuit.timer -= rawDt;
          policeLight.position.set(state.playerX, 2.2, 5.5);
          policeLight.color.set(Math.floor(elapsed * 12) % 2 === 0 ? '#ef4444' : '#3b82f6');
          policeLight.intensity = 150;
          impactPass.uniforms.uPoliceTint.value = 0.85;
          if (state.policePursuit.timer <= 0) {
            state.policePursuit.active = false;
            policeLight.intensity = 0;
            impactPass.uniforms.uPoliceTint.value = 0;
            EnforcementController.openNotice('police', state.speed, state.speedLimit, `${route ? route.title : '고속도로'} 순찰 구간`);
          }
        } else {
          policeLight.intensity = 0;
          impactPass.uniforms.uPoliceTint.value = THREE.MathUtils.damp(impactPass.uniforms.uPoliceTint.value, 0, 6, rawDt);
        }
      }
    };

    // ------------------------------------------------------------------------
    // 8-B. 반대방향(맞은편 4차선) 풀 AI 교통 컨트롤러 (본선과 100% 동일 구성)
    //      - 경찰·구급·소방·장례·고속버스·광역버스(M4101)·유세차·일반차 풀 편성
    //      - 사전 예고 깜빡이 + 차선변경 + 급제동 브레이크등 + 정체 파동 반응
    //      - 반대편 광역버스 정류장 정차·승하차 / 주유소 진입 주유 / IC 출구·입구 진출입
    // ------------------------------------------------------------------------
    const OPP_CENTER_X = -(ROAD_WIDTH + 2.4); // -20.0
    const OPP_LANE_X = [-25.8, -21.95, -18.05, -14.2]; // 0: 외측(출구/정류장), 3: 내측(추월)
    const OppositeTrafficController = {
      clear() {
        state.oppositeAiCars.forEach((a) => scene.remove(a.mesh));
        state.oppositeAiCars = [];
      },

      spawnInitial() {
        // 이미 반대편 AI 풀이 생성되어 있으면 메쉬/텍스처 재사용으로 GPU 메모리 누수 완전 차단
        if (state.oppositeAiCars.length > 0) {
          for (let i = 0; i < state.oppositeAiCars.length; i++) {
            const opp = state.oppositeAiCars[i];
            const lane = i % 4;
            const x = OPP_LANE_X[lane];
            const z = -45 - i * 26 - Math.random() * 14;
            opp.active = true;
            opp.mode = 'highway';
            opp.lane = lane;
            opp.targetLane = lane;
            opp.pendingLane = null;
            opp.preBlinkTimer = 0;
            opp.x = x;
            opp.z = z;
            opp.speed = opp.cruiseSpeed;
            opp.braking = false;
            opp.blinkDir = 0;
            opp.exitProgress = 0;
            opp.entryProgress = 0;
            opp.busBoardTimer = 0;
            opp.mesh.position.set(x, 0, z);
            opp.mesh.rotation.y = Math.PI;
            opp.mesh.visible = true;
            if (opp.statusSprite) opp.statusSprite.visible = false;
          }
          return;
        }
        this.clear();
        const specialList = Array.isArray(SPECIAL_TRAFFIC_CATALOG) ? SPECIAL_TRAFFIC_CATALOG : [];
        const byStyle = (st, variant) => specialList.find((s) => s.style === st && (!variant || s.campaignVariant === variant));
        const specialSlots = {
          1: byStyle('ambulance'),
          2: byStyle('wide_bus'),
          4: byStyle('hearse'),
          6: byStyle('bus'),
          8: byStyle('campaign_truck', 'democratic'),
          10: byStyle('wide_bus'),
          12: byStyle('fire_truck'),
          14: byStyle('campaign_truck', 'president'),
          16: byStyle('bus'),
          18: byStyle('wide_bus'),
          20: byStyle('ambulance'),
          22: byStyle('hearse'),
          24: byStyle('wide_bus'),
          25: byStyle('campaign_truck', 'democratic')
        };
        const oppCount = 18;
        for (let i = 0; i < oppCount; i++) {
          const isPolice = (i === 3 || i === 11);
          const specialSpec = specialSlots[i] || null;
          const spec = isPolice ? CARS_3D_CATALOG[4] : (specialSpec || CARS_3D_CATALOG[(i * 3) % CARS_3D_CATALOG.length]);
          const mesh = Car3DFactory.build(spec, textures);
          const lane = i % 4;
          const x = OPP_LANE_X[lane];
          const z = -45 - i * 26 - Math.random() * 14;
          mesh.position.set(x, 0, z);
          mesh.rotation.y = Math.PI; // 플레이어를 향해 맞은편(+Z 방향)으로 주행
          scene.add(mesh);

          const statusSprite = textures.createLabelSprite('⛽ AI 주유 중...', 'rgba(6,78,59,0.9)', '#6ee7b7', '#34d399');
          statusSprite.position.set(0, 3.1, 0);
          statusSprite.visible = false;
          mesh.add(statusSprite);

          if (specialSpec?.bannerText) {
            const bgCol = specialSpec.style === 'ambulance' || specialSpec.style === 'fire_truck'
              ? 'rgba(153,27,27,0.92)'
              : specialSpec.campaignVariant === 'democratic'
                ? 'rgba(29,78,216,0.94)'
                : specialSpec.campaignVariant === 'president'
                  ? 'rgba(185,28,28,0.94)'
                  : specialSpec.style === 'hearse'
                    ? 'rgba(9,9,11,0.94)'
                    : 'rgba(15,23,42,0.92)';
            const borderCol = specialSpec.campaignVariant === 'president' ? '#fde047' : specialSpec.style === 'hearse' ? '#e2e8f0' : specialSpec.style === 'wide_bus' ? '#fca5a5' : '#7dd3fc';
            const tag = textures.createLabelSprite(specialSpec.bannerText, bgCol, '#ffffff', borderCol);
            tag.scale.set(4.4, 1.05, 1);
            tag.position.set(0, (specialSpec.style === 'bus' || specialSpec.style === 'wide_bus' || specialSpec.style === 'campaign_truck') ? 4.2 : 3.2, 0);
            mesh.add(tag);
          }

          const baseCruise = isPolice ? 108 : specialSpec ? Math.max(76, specialSpec.maxSpeed * 0.72) : Math.min(126, Math.max(72, spec.maxSpeed * 0.45 + Math.random() * 18));
          state.oppositeAiCars.push({
            mesh, spec, isPolice, isSpecial: Boolean(specialSpec), active: true,
            lane, targetLane: lane, pendingLane: null, preBlinkTimer: 0,
            x, z, speed: baseCruise, cruiseSpeed: baseCruise,
            braking: false, blinkDir: 0, laneTimer: 1.5 + Math.random() * 3.2,
            mode: 'highway', fuelNeed: !specialSpec && !isPolice && Math.random() < 0.35,
            refuelPct: 24, busBoardTimer: 0, exitProgress: 0, entryProgress: 0, statusSprite
          });
        }
      },

      recycle(opp, poolIndex = 0) {
        const zoneLimits = CONFIG.TRAFFIC.ZONE_MAX_ACTIVE || {};
        const mainMax = zoneLimits[state.currentZone] || 24;
        const maxActive = Math.min(state.oppositeAiCars.length, Math.max(14, Math.round(mainMax * 0.82)));
        const shouldBeActive = poolIndex < maxActive;
        opp.active = shouldBeActive;
        opp.mode = 'highway';
        opp.lane = opp.spec.style === 'wide_bus' ? 0 : Math.floor(Math.random() * 4);
        opp.targetLane = opp.lane;
        opp.pendingLane = null;
        opp.preBlinkTimer = 0;
        opp.x = OPP_LANE_X[opp.lane];
        opp.z = shouldBeActive ? (-440 - Math.random() * 240) : -880;
        opp.speed = opp.cruiseSpeed * (0.85 + Math.random() * 0.25);
        opp.braking = false;
        opp.blinkDir = 0;
        opp.exitProgress = 0;
        opp.entryProgress = 0;
        opp.busBoardTimer = 0;
        opp.fuelNeed = !opp.isSpecial && !opp.isPolice && Math.random() < 0.35;
        opp.refuelPct = 24;
        opp.statusSprite.visible = false;
        opp.mesh.visible = shouldBeActive;
        opp.mesh.rotation.y = Math.PI;
        if (state.oppGasStation.aiInBay === opp) state.oppGasStation.aiInBay = null;
        if (state.oppWideBusStop.busInBay === opp) state.oppWideBusStop.busInBay = null;
      },

      update(dt, elapsed, forwardSpeedMps) {
        const oppBayX = OPP_CENTER_X - ROAD_WIDTH / 2 - 4.4; // -33.2

        // 반대편 IC 입구 전용: 오직 좌측 입구 램프에서 본선 외측(lane 0)으로 진입 합류만 수행!
        if (state.active && state.oppIcEntry.active) {
          state.oppIcEntry.spawnCooldown = Math.max(0, state.oppIcEntry.spawnCooldown - dt);
          const oppEntryAwayFromExit = !state.oppIcExit.active || Math.abs(state.oppIcEntry.z - state.oppIcExit.z) > 120;
          if (oppEntryAwayFromExit && state.oppIcEntry.spawnCooldown <= 0 && state.oppIcEntry.z < -35 && state.oppIcEntry.z > -390) {
            const candidate = state.oppositeAiCars.find((o) =>
              o.active && o.mode === 'highway' && !o.isPolice && o.spec.style !== 'wide_bus' && o.z < -340
            );
            const alreadyEntering = state.oppositeAiCars.some((o) => o.mode === 'entering' && o.entryProgress < 0.55);
            const lane0Clear = state.oppositeAiCars.every((o) =>
              !o.active || o === candidate || o.mode !== 'highway' || o.targetLane !== 0 || Math.abs(o.z - (state.oppIcEntry.z + 14)) > 34
            );
            if (candidate && !alreadyEntering && lane0Clear) {
              state.oppIcEntry.spawnCooldown = 3.2;
              candidate.mode = 'entering';
              candidate.entryProgress = 0;
              candidate.lane = 0;
              candidate.targetLane = 0;
              candidate.pendingLane = null;
              candidate.preBlinkTimer = 0;
              candidate.x = -44.8;
              candidate.z = state.oppIcEntry.z - 34;
              candidate.speed = 68;
              candidate.blinkDir = 1; // 본선(+X 방향) 합류 좌측 깜빡이
              candidate.mesh.position.set(candidate.x, 0, candidate.z);
              candidate.mesh.rotation.y = Math.PI + 0.28;
              candidate.statusSprite.visible = true;
              candidate.statusSprite.userData.redraw('🛣️ 반대편 IC 진입 합류');
            }
          }
        }

        const blinkOn = Math.floor(elapsed * 7.5) % 2 === 0;
        for (let i = 0; i < state.oppositeAiCars.length; i++) {
          const opp = state.oppositeAiCars[i];
          if (!opp.active) {
            opp.mesh.visible = false;
            continue;
          }

          if (opp.mode === 'exiting') {
            // 반대편 IC 출구 전용: 본선 외측(lane 0) → 좌측 출구 램프 외곽(-46.5m)으로만 정확히 이탈!
            opp.exitProgress += dt * 0.58;
            opp.blinkDir = -1;
            const t = Math.min(1, opp.exitProgress);
            opp.x = THREE.MathUtils.lerp(opp.exitStartX ?? OPP_LANE_X[0], -46.5, t);
            opp.z = state.oppIcExit.z + THREE.MathUtils.lerp(opp.exitStartRelZ ?? -22, 40, t);
            opp.mesh.rotation.y = Math.PI - 0.28 * Math.min(1, t * 2.5);
            opp.mesh.position.set(opp.x, 0, opp.z);
            if (t >= 1 || opp.z > 65 || state.oppIcExit.z > 62) this.recycle(opp, i);
          } else if (opp.mode === 'entering') {
            // 반대편 IC 입구 전용: 좌측 진입 램프(-44.8m) → 본선 외측(OPP_LANE_X[0])으로만 정확히 합류!
            opp.entryProgress += dt * 0.56;
            opp.blinkDir = 1;
            const t = Math.min(1, opp.entryProgress);
            opp.speed = THREE.MathUtils.damp(opp.speed, opp.cruiseSpeed, 1.8, dt);
            opp.x = THREE.MathUtils.lerp(-44.8, OPP_LANE_X[0], t);
            opp.z = THREE.MathUtils.lerp(state.oppIcEntry.z - 34, state.oppIcEntry.z + 22, t);
            opp.mesh.rotation.y = Math.PI + 0.28 * (1 - t);
            opp.mesh.position.set(opp.x, 0, opp.z);
            if (t >= 1) {
              opp.mode = 'highway';
              opp.lane = 0;
              opp.targetLane = 0;
              opp.x = OPP_LANE_X[0];
              opp.blinkDir = 0;
              opp.statusSprite.visible = false;
              opp.mesh.rotation.y = Math.PI;
            }
            if (opp.z > 65 || state.oppIcEntry.z > 65) this.recycle(opp, i);
          } else if (opp.mode === 'bus_stop') {
            // 반대편 광역버스 정류장 정차 & 승하차
            opp.statusSprite.visible = true;
            opp.x = THREE.MathUtils.damp(opp.x, oppBayX, 3.8, dt);
            const dzToStop = state.oppWideBusStop.z - opp.z;
            if (dzToStop > 3) {
              opp.speed = THREE.MathUtils.damp(opp.speed, 32, 3.6, dt);
              opp.braking = true;
              opp.blinkDir = -1;
              opp.statusSprite.userData.redraw('🚌 반대편 정류장 진입');
            } else {
              opp.speed = THREE.MathUtils.damp(opp.speed, 0, 7.2, dt);
              opp.braking = true;
              opp.blinkDir = -1;
              opp.busBoardTimer -= dt;
              opp.statusSprite.userData.redraw('🚌 승객 승하차 중...');
            }
            opp.z += (forwardSpeedMps + (opp.speed / 3.6) * 1.15) * dt;
            opp.mesh.rotation.y = THREE.MathUtils.damp(opp.mesh.rotation.y, Math.PI, 4.5, dt);
            opp.mesh.position.set(opp.x, 0, opp.z);
            if (opp.busBoardTimer <= 0 || opp.z > 32) {
              opp.mode = 'bus_merge';
              opp.blinkDir = 1;
              opp.braking = false;
              opp.statusSprite.userData.redraw('🚌 본선 합류 중');
            }
          } else if (opp.mode === 'bus_merge') {
            opp.x = THREE.MathUtils.damp(opp.x, OPP_LANE_X[0], 3.2, dt);
            opp.speed = THREE.MathUtils.damp(opp.speed, opp.cruiseSpeed, 2.5, dt);
            opp.blinkDir = 1;
            opp.z += (forwardSpeedMps + (opp.speed / 3.6) * 1.15) * dt;
            opp.mesh.rotation.y = THREE.MathUtils.damp(opp.mesh.rotation.y, Math.PI + 0.14, 4, dt);
            opp.mesh.position.set(opp.x, 0, opp.z);
            if (Math.abs(opp.x - OPP_LANE_X[0]) < 0.35 || opp.z > 55) {
              opp.mode = 'highway';
              opp.lane = 0;
              opp.targetLane = 0;
              opp.blinkDir = 0;
              opp.statusSprite.visible = false;
              opp.mesh.rotation.y = Math.PI;
              if (state.oppWideBusStop.busInBay === opp) state.oppWideBusStop.busInBay = null;
            }
            if (opp.z > 65) this.recycle(opp, i);
          } else if (opp.mode === 'refuel') {
            // 반대편 주유소 베이 정차 주유
            opp.statusSprite.visible = true;
            opp.x = THREE.MathUtils.damp(opp.x, oppBayX, 4.0, dt);
            const dzToGas = state.oppGasStation.z - opp.z;
            if (dzToGas > 4) {
              opp.speed = THREE.MathUtils.damp(opp.speed, 35, 3.2, dt);
              opp.blinkDir = -1;
            } else {
              opp.speed = THREE.MathUtils.damp(opp.speed, 0, 6.5, dt);
              opp.refuelPct = Math.min(100, opp.refuelPct + dt * 36);
              opp.statusSprite.userData.redraw(`⛽ 주유 중 ${Math.round(opp.refuelPct)}%`);
            }
            opp.z += (forwardSpeedMps + (opp.speed / 3.6) * 1.15) * dt;
            opp.mesh.position.set(opp.x, 0, opp.z);
            if (opp.refuelPct >= 100 || opp.z > 32) {
              opp.mode = 'highway';
              opp.fuelNeed = false;
              opp.lane = 0;
              opp.targetLane = 0;
              opp.blinkDir = 1;
              opp.statusSprite.visible = false;
              if (state.oppGasStation.aiInBay === opp) state.oppGasStation.aiInBay = null;
            }
          } else {
            // 일반 고속도로 반대편 주행 (+Z 방향)
            let aheadGap = 999;
            let aheadSpeed = 200;
            for (let j = 0; j < state.oppositeAiCars.length; j++) {
              const other = state.oppositeAiCars[j];
              if (other === opp || !other.active || other.mode !== 'highway') continue;
              if (Math.abs(other.x - opp.x) < 2.2 && other.z > opp.z) {
                const gap = other.z - opp.z;
                if (gap < aheadGap) {
                  aheadGap = gap;
                  aheadSpeed = other.speed;
                }
              }
            }

            let targetSpeed = state.jamWaveActive ? Math.min(opp.cruiseSpeed, 46 + (i % 4) * 5) : opp.cruiseSpeed;
            opp.braking = false;
            if (aheadGap < 28) {
              targetSpeed = Math.min(targetSpeed, Math.max(22, aheadSpeed - 8));
              opp.braking = true;
            } else if (aheadGap < 46) {
              targetSpeed = Math.min(targetSpeed, aheadSpeed);
            }

            // 사전 예고 깜빡이 후 차선 변경
            if (opp.pendingLane !== null) {
              opp.preBlinkTimer -= dt;
              opp.blinkDir = opp.pendingLane > opp.lane ? 1 : -1;
              if (opp.preBlinkTimer <= 0) {
                const cand = opp.pendingLane;
                opp.pendingLane = null;
                const clear = state.oppositeAiCars.every((o) =>
                  o === opp || !o.active || o.mode !== 'highway' || o.targetLane !== cand || Math.abs(o.z - opp.z) > 22
                );
                if (clear) opp.targetLane = cand;
                else opp.blinkDir = 0;
              }
            } else {
              opp.laneTimer -= dt;
              if (opp.laneTimer <= 0) {
                opp.laneTimer = 2.6 + Math.random() * 3.4;
                if (opp.spec.style === 'wide_bus') {
                  // 광역버스는 외측(0~1차로) 우선 주행
                  const cand = opp.lane === 0 ? (Math.random() < 0.22 ? 1 : 0) : 0;
                  if (cand !== opp.lane) {
                    const clear = state.oppositeAiCars.every((o) =>
                      o === opp || !o.active || o.mode !== 'highway' || o.targetLane !== cand || Math.abs(o.z - opp.z) > 22
                    );
                    if (clear) {
                      opp.pendingLane = cand;
                      opp.preBlinkTimer = 0.65;
                      opp.blinkDir = cand > opp.lane ? 1 : -1;
                    }
                  }
                } else if (aheadGap < 34 || Math.random() < 0.28) {
                  const candidates = [opp.lane - 1, opp.lane + 1].filter((l) => l >= 0 && l < 4);
                  const cand = candidates[Math.floor(Math.random() * candidates.length)];
                  if (cand !== undefined) {
                    const clear = state.oppositeAiCars.every((o) =>
                      o === opp || !o.active || o.mode !== 'highway' || o.targetLane !== cand || Math.abs(o.z - opp.z) > 22
                    );
                    if (clear) {
                      opp.pendingLane = cand;
                      opp.preBlinkTimer = 0.65;
                      opp.blinkDir = cand > opp.lane ? 1 : -1;
                    }
                  }
                }
              }
            }

            // 반대편 광역버스 정류장 정차 진입
            if (state.active && opp.spec.style === 'wide_bus' && state.oppWideBusStop.active && !state.oppWideBusStop.busInBay) {
              const distToStop = state.oppWideBusStop.z - opp.z;
              if (distToStop > 14 && distToStop < 92) {
                if (opp.lane === 0) {
                  opp.mode = 'bus_stop';
                  opp.busBoardTimer = 2.4;
                  opp.blinkDir = -1;
                  state.oppWideBusStop.busInBay = opp;
                } else {
                  opp.targetLane = 0;
                  opp.blinkDir = -1;
                }
              }
            }

            // 반대편 주유소 진입 주유
            if (state.active && opp.fuelNeed && state.oppGasStation.active && !state.oppGasStation.aiInBay && opp.lane === 0) {
              const distToGas = state.oppGasStation.z - opp.z;
              if (distToGas > 16 && distToGas < 88) {
                opp.mode = 'refuel';
                opp.blinkDir = -1;
                state.oppGasStation.aiInBay = opp;
              }
            }

            // 반대편 IC 출구 전용 이탈: 오직 출구 램프 시작점(oppIcExit.z - 28 ~ -16)의 외측 차로(lane 0) 차량만 이탈!
            if (state.active && state.oppIcExit.active && opp.lane === 0 && Math.abs(opp.x - OPP_LANE_X[0]) < 0.8 && !opp.isPolice && opp.spec.style !== 'wide_bus') {
              const distBeforeExit = state.oppIcExit.z - opp.z;
              const awayFromOppEntry = !state.oppIcEntry.active || Math.abs(opp.z - state.oppIcEntry.z) > 95;
              if (awayFromOppEntry && distBeforeExit > 16 && distBeforeExit < 28 && (i % 2 === 0)) {
                opp.mode = 'exiting';
                opp.exitProgress = 0;
                opp.exitStartX = opp.x;
                opp.exitStartRelZ = opp.z - state.oppIcExit.z;
                opp.blinkDir = -1;
                opp.statusSprite.visible = true;
                opp.statusSprite.userData.redraw('↙ 반대편 IC 진출');
              }
            }

            opp.speed = THREE.MathUtils.damp(opp.speed, targetSpeed, opp.braking ? 5.2 : 2.2, dt);
            const targetX = OPP_LANE_X[opp.targetLane];
            const prevX = opp.x;
            opp.x = THREE.MathUtils.damp(opp.x, targetX, 4.2, dt);
            if (Math.abs(opp.x - targetX) < 0.12) {
              opp.lane = opp.targetLane;
              if (opp.pendingLane === null) opp.blinkDir = 0;
            } else {
              opp.blinkDir = targetX > prevX ? 1 : -1;
            }

            const oppMps = (opp.speed / 3.6) * 1.15;
            opp.z += (forwardSpeedMps + oppMps) * dt;
            const yawOffset = THREE.MathUtils.clamp((opp.x - prevX) * 1.6, -0.18, 0.18);
            opp.mesh.rotation.y = Math.PI + yawOffset;
            opp.mesh.position.set(opp.x, 0, opp.z);

            if (opp.z > 60) this.recycle(opp, i);
          }

          const inViewRange = opp.z > -390 && opp.z < 52;
          opp.mesh.visible = inViewRange;
          if (!inViewRange) continue;
          const ud = opp.mesh.userData;
          if (ud) {
            const spin = (opp.speed / 3.6) * dt * 2.2;
            ud.wheels?.forEach((w) => { w.rotation.x -= spin; });
            if (ud.tailLightMat) ud.tailLightMat.emissiveIntensity = opp.braking ? 4.2 : 1.5;
            // rotation.y = Math.PI 이므로 월드 -X(blinkDir < 0)가 차량 우측(rightBlinkMat), 월드 +X(blinkDir > 0)가 차량 좌측(leftBlinkMat)
            if (ud.leftBlinkMat) ud.leftBlinkMat.emissiveIntensity = (blinkOn && opp.blinkDir > 0) ? 3.8 : 0.0;
            if (ud.rightBlinkMat) ud.rightBlinkMat.emissiveIntensity = (blinkOn && opp.blinkDir < 0) ? 3.8 : 0.0;
            if (ud.headlightBeamMat) {
              ud.headlightBeamMat.opacity = THREE.MathUtils.clamp(0.18 + state.nightFactor * 0.58 + state.sunsetFactor * 0.16, 0.12, 0.72);
            }
            if (ud.sirenRedMesh && ud.sirenBlueMesh) {
              const flip = Math.floor(elapsed * 8) % 2 === 0;
              ud.sirenRedMesh.material.emissiveIntensity = flip ? 4.0 : 0.2;
              ud.sirenBlueMesh.material.emissiveIntensity = flip ? 0.2 : 4.0;
            }
          }
        }
      }
    };

    function updateSkyTraffic(rawDt, elapsed) {
      if (world.skyPlanes) {
        const strobeOn = (elapsed % 1.4) < 0.12;
        world.skyPlanes.forEach((p) => {
          p.group.position.x += p.vx * rawDt;
          p.z += p.vz * rawDt;
          if (p.z > 140) { p.z = -560; p.group.position.x = p.baseX; }
          if (p.z < -620) { p.z = 90; p.group.position.x = p.baseX; }
          p.group.position.z = p.z;
          p.group.position.y = p.baseY + Math.sin(elapsed * 0.6 + p.baseX) * 1.4;
          p.group.rotation.y = Math.atan2(-p.vx, -p.vz);
          p.group.rotation.z = -Math.sign(p.vx) * 0.08;
          if (p.strobe) p.strobe.visible = strobeOn;
        });
      }
      if (world.skyHelicopters) {
        const beaconOn = Math.floor(elapsed * 5) % 2 === 0;
        world.skyHelicopters.forEach((h) => {
          h.z += h.speedZ * rawDt;
          if (h.z > 90) h.z = -460;
          if (h.z < -500) h.z = 70;
          h.group.position.z = h.z;
          h.group.position.x = h.baseX + Math.sin(elapsed * 0.55 + h.phase) * 7.5;
          h.group.position.y = h.baseY + Math.sin(elapsed * 1.3 + h.phase) * 1.2;
          h.group.rotation.y = h.speedZ > 0 ? Math.PI : 0;
          h.group.rotation.x = 0.09;
          h.group.rotation.z = Math.cos(elapsed * 0.55 + h.phase) * 0.08;
          h.mainRotor.rotation.y += rawDt * 24;
          h.tailRotor.rotation.x += rawDt * 34;
          if (h.beacon) h.beacon.visible = beaconOn;
          if (h.searchLight) h.searchLight.material.opacity = 0.06 + state.nightFactor * 0.34;
        });
      }
      if (world.skyBirds) {
        const hideBirds = state.weather.id === 'storm' && state.nightFactor > 0.7;
        world.skyBirds.forEach((b) => {
          b.group.visible = !hideBirds;
          if (hideBirds) return;
          b.group.position.x += b.vx * rawDt;
          b.z += b.vz * rawDt;
          if (b.z > 55) {
            b.z = -320 - Math.random() * 80;
            b.group.position.x = b.baseX;
          }
          if (b.group.position.x > 115) b.group.position.x = -115;
          if (b.group.position.x < -115) b.group.position.x = 115;
          const flap = Math.sin(elapsed * b.flapSpeed + b.phase);
          b.group.position.z = b.z;
          b.group.position.y = b.baseY + Math.sin(elapsed * 1.4 + b.phase) * 1.35 + flap * 0.22;
          b.group.rotation.y = Math.atan2(-b.vx, -b.vz);
          b.group.rotation.z = -Math.sign(b.vx) * 0.06;
          // 실제 새처럼 양쪽 날개 위아래 부드러운 날갯짓
          const wingAng = flap * 0.62;
          b.wingL.rotation.z = -wingAng;
          b.wingR.rotation.z = wingAng;
        });
      }
    }

    // ------------------------------------------------------------------------
    // 9. AI 대결 미니게임 컨트롤러
    // ------------------------------------------------------------------------
    const DuelController = {
      clearRivals() {
        state.duel.rivals.forEach((r) => scene.remove(r.mesh));
        state.duel.rivals = [];
        world.finishArchGroup.visible = false;
      },

      start(tierId) {
        if (global.__HIGHWAY_VIEW_MODE__ === '2d') global.setHighwayViewMode?.('3d');
        const tier = AI_DUEL_TIERS.find((t) => t.id === tierId) || AI_DUEL_TIERS[0];
        document.getElementById('aiDuelModal')?.classList.add('hidden');
        document.getElementById('aiDuelModal')?.classList.remove('flex');
        document.getElementById('aiDuelResultModal')?.classList.add('hidden');
        document.getElementById('aiDuelResultModal')?.classList.remove('flex');

        if (global.HighwayBridge && global.HighwayBridge.getFuel() < 40) global.HighwayBridge.setFuel(100);

        state.duel.active = true;
        state.duel.tier = tier;
        state.duel.progressKm = 0;
        state.duel.startTimeMs = performance.now();

        start3DDriveSession(true);
        this.clearRivals();

        tier.rivals.forEach((rDef, idx) => {
          const spec = CARS_3D_CATALOG.find((c) => c.id === rDef.carId) || CARS_3D_CATALOG[idx % CARS_3D_CATALOG.length];
          const mesh = Car3DFactory.build(spec, textures, { isPlayer: false });
          const lane = idx % 4;
          const startOffsetZ = -18 - idx * 9;
          mesh.position.set(LANE_X[lane], 0, startOffsetZ);

          const tag = textures.createLabelSprite(`🏁 ${rDef.label}`, 'rgba(136,19,55,0.9)', '#fde047', '#fb7185');
          tag.position.set(0, 3.0, 0);
          mesh.add(tag);

          scene.add(mesh);
          state.duel.rivals.push({
            mesh, def: rDef, spec, lane, targetLane: lane, x: LANE_X[lane], z: startOffsetZ,
            progressKm: -startOffsetZ / 1000, speed: rDef.baseSpeed, laneCooldown: 1.5 + Math.random() * 2, tag
          });
        });

        document.getElementById('aiDuelHudBar')?.classList.remove('hidden');
        const tierBadge = document.getElementById('aiDuelTierBadge');
        if (tierBadge) tierBadge.textContent = `🏁 AI 대결 · ${tier.badge}`;
        showToast(`🏁 ${tier.name} 대결 시작! 목표 ${tier.distanceKm}km`, 2800);
      },

      update(dt, elapsed, kmGained) {
        if (!state.duel.active || !state.duel.tier) return false;
        const tier = state.duel.tier;
        state.duel.progressKm += kmGained;

        const remainM = (tier.distanceKm - state.duel.progressKm) * 1000;
        if (remainM < 450) {
          world.finishArchGroup.visible = true;
          world.finishArchGroup.position.set(0, 0, -remainM);
        } else {
          world.finishArchGroup.visible = false;
        }

        state.duel.rivals.forEach((r) => {
          const diffKm = state.duel.progressKm - r.progressKm;
          const rubber = THREE.MathUtils.clamp(diffKm * 180, -25, 32);
          const boostBurst = Math.sin(elapsed * 1.4 + r.lane * 2) > (1 - r.def.boostRate) ? 24 : 0;
          const targetSpd = THREE.MathUtils.clamp(r.def.baseSpeed + rubber + boostBurst, r.def.baseSpeed * 0.82, r.def.maxSpeed);
          r.speed = THREE.MathUtils.damp(r.speed, targetSpd, 2.0, dt);
          r.progressKm += (r.speed / 3600) * dt * 28;
          r.z = -(r.progressKm - state.duel.progressKm) * 850;
          r.laneCooldown -= dt;
          if (r.laneCooldown <= 0) {
            r.laneCooldown = 2.0 + Math.random() * 2.5;
            r.targetLane = Math.floor(Math.random() * 4);
          }
          r.x = THREE.MathUtils.damp(r.x, LANE_X[r.targetLane], 4.2, dt);
          r.mesh.position.set(r.x, 0, r.z);
          r.mesh.visible = r.z > -480 && r.z < 55;
          r.mesh.userData.wheels?.forEach((w) => { w.rotation.x -= (r.speed / 3.6) * dt * 2.2; });
        });

        if (state.duel.progressKm >= tier.distanceKm) {
          this.finish();
          return true;
        }
        return false;
      },

      finish() {
        const tier = state.duel.tier;
        if (!tier) return;
        const elapsedSec = (performance.now() - state.duel.startTimeMs) / 1000;
        const rank = state.duel.rivals.filter((r) => r.progressKm > state.duel.progressKm).length + 1;
        const totalRacers = state.duel.rivals.length + 1;
        const won = rank === 1;

        const prizeMult = won ? 1.0 : rank === 2 ? 0.45 : 0.2;
        const krwReward = Math.round(tier.rewardKRW * prizeMult);
        const coinReward = Math.round(tier.rewardCoins * prizeMult);
        economy.addMoney(krwReward, true);
        if (global.HighwayBridge) {
          global.HighwayBridge.addCoins(coinReward);
          global.HighwayBridge.playSfx(won ? 'victory' : 'checkpoint');
        }

        state.duel.active = false;
        state.active = false;
        this.clearRivals();
        document.getElementById('aiDuelHudBar')?.classList.add('hidden');
        document.getElementById('hud3dLayer')?.classList.add('hidden');

        const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
        const secs = (elapsedSec % 60).toFixed(2).padStart(5, '0');
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        set('aiDuelResIcon', won ? '🏆' : '🏁');
        set('aiDuelResTitle', won ? 'AI 대결 1위 우승!' : `${rank}위 완주!`);
        set('aiDuelResSub', won ? `${tier.name}의 모든 3D AI 라이벌을 제쳤습니다!` : '아쉽습니다! 더 빠른 3D 차량으로 다시 도전해 보세요.');
        set('aiDuelResRank', `${rank}위 / ${totalRacers}대`);
        set('aiDuelResTier', tier.name);
        set('aiDuelResTime', `${mins}:${secs}`);
        set('aiDuelResReward', `+${economy.formatKRW(krwReward)} · +${coinReward}코인`);

        const resModal = document.getElementById('aiDuelResultModal');
        resModal?.classList.remove('hidden');
        resModal?.classList.add('flex');
      }
    };

    // ------------------------------------------------------------------------
    // 10. 세션 시작 / 주유 / 3D 상점 / 환전소 / HUD 컨트롤러
    // ------------------------------------------------------------------------
    function getNextRouteCityName() {
      const route = global.HighwayBridge ? global.HighwayBridge.getRoute() : null;
      const dist = global.HighwayBridge ? global.HighwayBridge.getDistance() : 0;
      if (route && Array.isArray(route.waypoints) && route.waypoints.length > 0) {
        const upcoming = route.waypoints.find((w) => w.dist > dist + 1) || route.waypoints[route.waypoints.length - 1];
        if (upcoming?.name) return upcoming.name;
      }
      return CONFIG.MAJOR_CITIES[Math.floor(Math.random() * CONFIG.MAJOR_CITIES.length)];
    }

    function tryInteractRoadsideFacility() {
      if (!state.active || state.pausedByModal) return;

      // 1) 주유소: 직접 우측 주유소 베이 안으로 진입했을 때만 [E] 주유 가능
      if (state.gasStation.active && Math.abs(state.gasStation.z) < 42) {
        if (state.playerX < ROAD_WIDTH / 2 + 0.65) {
          showToast('⛽ 우측 주유소 베이 안으로 직접 운전해서 진입한 뒤 [E] 키를 누르세요!', 2400);
          return;
        }
        if (state.gasStation.playerRefueling) return;
        if (state.playerCarSpec.isElectric) {
          showToast('⚡ 전기차입니다! 전방 전기차 초급속 충전소(⚡)를 이용해 주세요.', 2400);
          return;
        }
        state.gasStation.playerRefueling = true;
        state.gasStation.refuelTimer = 0;
        state.gasStation.refuelCostPaid = false;
        showToast('⛽ 주유기 연결 완료! 연료 충전 시작...', 2200);
        return;
      }

      // 2) 전기차 초급속 충전소: 직접 우측 EV 베이 안으로 진입 후 [E]
      if (state.evStation.active && Math.abs(state.evStation.z) < 42) {
        if (state.playerX < ROAD_WIDTH / 2 + 0.65) {
          showToast('⚡ 우측 전기차 충전소 베이 안으로 직접 진입한 뒤 [E] 키를 누르세요!', 2400);
          return;
        }
        if (state.evStation.playerCharging) return;
        state.evStation.playerCharging = true;
        state.evStation.chargeTimer = 0;
        state.evStation.chargeCostPaid = false;
        showToast('⚡ 350kW 초급속 충전 케이블 연결! 배터리 급속 충전 시작...', 2200);
        return;
      }

      // 3) 하이웨이 휴게소 (주차장 안쪽 직접 진입 후 [E] 휴식/이용)
      if (state.restArea.active && Math.abs(state.restArea.z) < 56) {
        if (state.playerX < ROAD_WIDTH / 2 + 2.0) {
          showToast('🏪 우측 휴게소 주차장 안쪽으로 직접 들어가서 [E] 키를 누르세요!', 2400);
          return;
        }
        if (state.restArea.playerResting) return;
        state.restArea.playerResting = true;
        state.restArea.restTimer = 0;
        state.restArea.visited = true;
        showToast('🏪 휴게소 주차 완료! 푸드코트·카페에서 휴식 및 정비 중...', 2500);
        return;
      }

      showToast('⛽ 주변에 주유소 · 전기차 충전소 · 휴게소가 없습니다.', 1600);
    }

    function setBlinker(mode) {
      state.blinkerMode = (state.blinkerMode === mode) ? 'off' : mode;
      updateBlinkerButtonsUI();
      const labels = { off: '깜빡이 꺼짐', left: '◀ 좌측 방향지시등 ON', right: '▶ 우측 방향지시등 ON', hazard: '⚠️ 비상등 ON' };
      showToast(labels[state.blinkerMode] || '깜빡이 꺼짐', 1200);
    }

    function updateBlinkerButtonsUI() {
      document.querySelectorAll('[data-blinker-btn]').forEach((btn) => {
        const m = btn.getAttribute('data-blinker-btn');
        btn.classList.toggle('active', state.blinkerMode === m);
      });
    }

    function triggerHorn() {
      if (!state.active || state.pausedByModal || state.hornCooldown > 0) return;
      state.hornCooldown = 0.42;
      sound3d.playHorn(0.32);

      // 전방 58m 이내 같은 차선의 느린 AI 차량이 경적을 듣고 옆 빈 차선으로 양보!
      let yieldedCount = 0;
      for (let i = 0; i < state.aiCars.length; i++) {
        const ai = state.aiCars[i];
        if (ai.mode !== 'highway' || ai.isPolice) continue;
        if (ai.z < 0 && ai.z > -58 && Math.abs(ai.x - state.playerX) < 2.55) {
          const candidates = [ai.lane + 1, ai.lane - 1].filter((l) => l >= 0 && l < 4);
          for (const cand of candidates) {
            if (state.construction.active && state.construction.lane === cand && Math.abs(ai.z - state.construction.z) < 55) continue;
            const clear = state.aiCars.every((o) => o === ai || o.mode !== 'highway' || o.targetLane !== cand || Math.abs(o.z - ai.z) > 18);
            if (clear) {
              ai.blinkDir = cand > ai.lane ? 1 : -1;
              ai.targetLane = cand;
              ai.laneTimer = 3.5;
              yieldedCount++;
              break;
            }
          }
        }
      }
      showToast(yieldedCount > 0 ? '📯 빵빵! 앞차가 경적을 듣고 차선을 양보합니다!' : '📯 빵빵! 경적 울림', 1400);
    }

    function toggleEasyDrive() {
      state.easyDrive = !state.easyDrive;
      const btn = document.getElementById('toggleEasyDriveBtn');
      if (btn) {
        btn.textContent = state.easyDrive ? '🎮 쉬운조작 ON' : '🎮 수동조작';
        btn.classList.toggle('active', state.easyDrive);
      }
      showToast(state.easyDrive ? '🎮 쉬운 조작 어시스트 ON (자동 차선 정렬 + 노란선 보호)' : '🏎️ 수동 조작 모드 (직접 미세 조향)', 1800);
    }

    function start3DDriveSession(isDuelMode = false) {
      sound3d.init();
      if (!isDuelMode) {
        state.duel.active = false;
        DuelController.clearRivals();
        document.getElementById('aiDuelHudBar')?.classList.add('hidden');
      }

      rebuildPlayerCar3D();
      global.HighwayBridge?.setGameState('PLAYING');
      Object.assign(state, {
        active: true, pausedByModal: false, manualPaused: false, enforcementSlowdownTimer: 0, enforcementTargetSpeed: null, playerX: LANE_X[1], steerAngle: 0, speed: 92,
        gear: 2, gearMode: CONFIG.GEAR_MODES.DRIVE, neutralBoostWarnCooldown: 0,
        booster: 100, boosting: false, wasBoosting: false, shockwave: 0, nearMissCombo: 0, nearMissTimer: 0,
        yellowLineCooldown: 2.0, yellowLineWarnCooldown: 0,
        invulnTimer: 1.5, crashTimer: 0, hitstopTimer: 0,
        pendingGameOverReason: null, scrollMeters: 0, jamWaveActive: false, jamTimer: 14
      });
      // 선택된 노선의 출발 시간대에서 시작하되, 주행 중에는 시간이 자연스럽게 자동 흐름 (메뉴 고정 금지!)
      const activeRoute = global.HighwayBridge?.getRoute?.();
      const startTodKey = (activeRoute?.timeOfDay && ['day', 'sunset', 'night', 'dawn'].includes(activeRoute.timeOfDay))
        ? activeRoute.timeOfDay
        : 'day';
      AtmosphereController.setStartPhaseFromRoute(startTodKey);
      const startWeatherKey = activeRoute?.weather || 'sunny';
      DriveWeatherController.setWeather(startWeatherKey, true);
      const meta = global.ROUTE_TOD_META?.[startTodKey];
      const wMeta = global.ROUTE_WEATHER_META?.[startWeatherKey];
      const weatherNote = wMeta ? ` · ${wMeta.icon} ${wMeta.label}` : '';
      const tunnelNote = activeRoute?.hasTunnel ? ` · 🚇 ${activeRoute.tunnelName} 포함` : '';
      if (meta) showToast(`🎬 [${activeRoute?.title || '고속도로'}] ${meta.icon} ${meta.label}${weatherNote}${tunnelNote}`, 2800);
      SeasonController.syncButton();
      // 서울 20km 규칙을 초기 청크에도 즉시 적용
      const startDist = global.HighwayBridge ? global.HighwayBridge.getDistance() : 0;
      const startIsSea = Boolean(activeRoute && activeRoute.isSeaBridge && startDist >= (activeRoute.seaBridgeStartDist || 410));
      world.chunks.forEach((ch, idx) => {
        const zType = pickNextChunkZone(activeRoute, startDist + idx * 1.5, startIsSea, idx);
        world.applyChunkZone(ch, zType, startIsSea);
      });
      document.getElementById('nearMissBanner')?.classList.add('hidden');
      tailRibbons.forEach((r) => {
        r.mesh.visible = false;
        r.history.forEach((pt) => { pt.x = state.playerX; pt.y = 0.82; pt.z = 2.4; });
      });
      ensurePauseOverlay().style.display = 'none';
      GearController.syncButtons();
      economy.resetSession();
      state.policePursuit = { active: false, timer: 0, car: null, cooldown: 5 };

      state.speedSign = { active: true, z: -95, limit: 100 };
      world.speedLimitSignGroup.position.set(0, 0, -95);
      world.speedLimitSignGroup.visible = true;

      state.cctv = { active: true, z: -230, triggered: false, limit: 100 };
      world.cctvGantryGroup.position.set(0, 0, -230);
      world.cctvGantryGroup.visible = true;

      state.construction = { active: true, z: -360, lane: 0 };
      world.constructionGroup.position.set(LANE_X[0], 0, -360);
      world.constructionGroup.visible = true;

      const firstCity = getNextRouteCityName();
      const entryCity = getNextRouteCityName();
      // 우측 본선 시설: 입구/출구/주유소/정류장/EV/휴게소 간 최소 220m 간격 보장 (절대 겹침 방지)
      state.icEntry = { active: true, z: -240, cityName: entryCity, spawnCooldown: 0.8 };
      world.icEntrySignMat.map = textures.getICEntrySignTexture(entryCity);
      world.icEntrySignMat.needsUpdate = true;
      world.icEntryGroup.position.set(0, 0, -240);
      world.icEntryGroup.visible = true;

      state.icExit = { active: true, z: -480, cityName: firstCity };
      world.icSignMat.map = textures.getICSignTexture(firstCity);
      world.icSignMat.needsUpdate = true;
      world.icExitGroup.position.set(0, 0, -480);
      world.icExitGroup.visible = true;

      // 출발 지역 환영 3D 표지판 초기 표시 ("지금부터는 ○○ 지역입니다")
      const startRegionName = activeRoute?.waypoints?.[0]?.name || '서울';
      state.regionWelcome = { active: true, z: -155, regionName: startRegionName, lastAnnouncedWpIdx: 0, passed: false };
      world.regionSignMat.map = textures.getRegionWelcomeSignTexture(startRegionName);
      world.regionSignMat.needsUpdate = true;
      world.regionWelcomeGroup.position.set(0, 0, -155);
      world.regionWelcomeGroup.visible = true;

      state.gasStation = { active: true, z: -700, playerRefueling: false, refuelTimer: 0, refuelCostPaid: false, aiInBay: null };
      world.gasStationGroup.position.set(0, 0, -700);
      world.gasStationGroup.visible = true;

      state.wideBusStop = { active: true, z: -920, busInBay: null };
      world.wideBusStopGroup.position.set(0, 0, -920);
      world.wideBusStopGroup.visible = true;

      state.evStation = { active: true, z: -1140, playerCharging: false, chargeTimer: 0, chargeCostPaid: false };
      world.evStationGroup.position.set(0, 0, -1140);
      world.evStationGroup.visible = true;

      state.restArea = { active: true, z: -1380, playerResting: false, restTimer: 0, visited: false };
      world.restAreaGroup.position.set(0, 0, -1380);
      world.restAreaGroup.visible = true;

      // 반대편(맞은편 4차선) 대칭 시설 일괄 활성화 (입구/출구/시설 간 220m 간격 보장)
      state.oppSpeedSign = { active: true, z: -135, limit: 100 };
      world.oppSpeedLimitSignGroup.position.set(OPP_CENTER_X, 0, -135);
      world.oppSpeedLimitSignGroup.visible = true;

      state.oppCctv = { active: true, z: -275, limit: 100 };
      world.oppCctvGantryGroup.position.set(OPP_CENTER_X, 0, -275);
      world.oppCctvGantryGroup.visible = true;

      state.oppIcEntry = { active: true, z: -210, cityName: entryCity, spawnCooldown: 0.9 };
      world.oppIcEntrySignMat.map = textures.getICEntrySignTexture(entryCity);
      world.oppIcEntrySignMat.needsUpdate = true;
      world.oppIcEntryGroup.position.set(OPP_CENTER_X, 0, -210);
      world.oppIcEntryGroup.visible = true;

      state.oppWideBusStop = { active: true, z: -430, busInBay: null };
      world.oppWideBusStopGroup.position.set(OPP_CENTER_X, 0, -430);
      world.oppWideBusStopGroup.visible = true;

      state.oppIcExit = { active: true, z: -650, cityName: firstCity };
      world.oppIcSignMat.map = textures.getICSignTexture(firstCity);
      world.oppIcSignMat.needsUpdate = true;
      world.oppIcExitGroup.position.set(OPP_CENTER_X, 0, -650);
      world.oppIcExitGroup.visible = true;

      state.oppGasStation = { active: true, z: -870, aiInBay: null };
      world.oppGasStationGroup.position.set(OPP_CENTER_X, 0, -870);
      world.oppGasStationGroup.visible = true;

      state.oppEvStation = { active: true, z: -1090 };
      world.oppEvStationGroup.position.set(OPP_CENTER_X, 0, -1090);
      world.oppEvStationGroup.visible = true;

      state.oppRestArea = { active: true, z: -1330 };
      world.oppRestAreaGroup.position.set(OPP_CENTER_X, 0, -1330);
      world.oppRestAreaGroup.visible = true;

      state.oppRegionWelcome = { active: true, z: -155, regionName: startRegionName };
      world.oppRegionSignMat.map = textures.getRegionWelcomeSignTexture(startRegionName);
      world.oppRegionSignMat.needsUpdate = true;
      world.oppRegionWelcomeGroup.position.set(OPP_CENTER_X, 0, -155);
      world.oppRegionWelcomeGroup.visible = true;

      state.blinkerMode = 'off';
      updateBlinkerButtonsUI();
      state.lastSafeLaneIdx = 1;

      state.aiCrashSite = { active: true, z: -780, lane: 0 };
      world.aiCrashSceneGroup.position.set(LANE_X[0], 0, -780);
      world.aiCrashSceneGroup.visible = true;

      // 3D 안내전광판(VMS) 표지판 초기화 (화면 오버레이 없이 도로 위 표지판으로 안내)
      const roadTitle = activeRoute?.roadName || activeRoute?.title || '전국 고속도로';
      state.vmsGantry = {
        active: true,
        z: -195,
        title: `🛣️ ${roadTitle}`,
        detail: `${activeRoute?.title || '고속도로'} · 안전거리 유지 및 규정속도 준수`,
        stateLabel: '운행 안내'
      };
      world.vmsDisplay?.redraw(state.vmsGantry.title, state.vmsGantry.detail, state.vmsGantry.stateLabel, roadTitle);
      world.vmsGantryGroup.position.set(0, 0, -195);
      world.vmsGantryGroup.visible = true;

      // 야생동물 보호구역(45km/h) & 3D 야생동물 풀 초기화
      state.wildlifeZone = { active: false, inZone: false, signZ: -260, warned: false, spawnCooldown: 1.8 };
      world.wildlifeSignGroup.visible = false;
      world.wildlifePool?.forEach((a) => { a.active = false; a.mesh.visible = false; });

      // 지역별 3D 랜드마크 초기화 (IC 입구/출구 제외 구간에 배치)
      const initLmKey = resolveRegionalLandmarkKey(activeRoute, startDist);
      state.regionalLandmark = { active: true, z: -360, key: initLmKey };
      Object.entries(world.landmarksByKey || {}).forEach(([k, g]) => { g.visible = (k === initLmKey); });
      world.regionalLandmarkGroup.position.set(0, 0, -360);
      world.regionalLandmarkGroup.visible = !startIsSea;

      // 3D 고속도로 터널 초기화 (터널이 있는 특정 지역 노선에서만 활성화)
      if (activeRoute?.hasTunnel && world.tunnelGroup) {
        const tName = activeRoute.tunnelName || '고속도로 터널';
        state.tunnel = { active: true, inTunnel: false, z: -560, name: tName, enteredToastDone: false };
        if (world.tunnelSignMat) {
          world.tunnelSignMat.map = textures.getTunnelSignTexture(tName);
          world.tunnelSignMat.needsUpdate = true;
        }
        world.tunnelGroup.position.set(0, 0, -560);
        world.tunnelGroup.visible = true;
      } else {
        state.tunnel = { active: false, inTunnel: false, z: -560, name: '', enteredToastDone: false };
        if (world.tunnelGroup) world.tunnelGroup.visible = false;
      }

      debrisMesh.visible = false;
      playerCrashFxGroup.visible = false;
      ['crashCinemaOverlay', 'startOverlay', 'gameOverOverlay', 'victoryOverlay'].forEach((id) => {
        document.getElementById(id)?.classList.add('hidden');
      });
      document.getElementById('hud3dLayer')?.classList.remove('hidden');

      TrafficAIController.spawnInitial();
      OppositeTrafficController.spawnInitial();
      coinPool.forEach((c, idx) => {
        c.active = true;
        c.lane = idx % 4;
        c.x = LANE_X[c.lane];
        c.z = -55 - idx * 48;
        c.mesh.position.set(c.x, 1.0, c.z);
        c.mesh.visible = true;
      });

      syncEconomyUI();
      resizeThree();
    }

    const HUDController = {
      renderCarShopGrid() {
        const grid = document.getElementById('car3dShopGrid');
        if (!grid) return;
        const unlocked = global.HighwayBridge ? global.HighwayBridge.getUnlockedCars() : ['k_sedan'];
        const equippedId = global.HighwayBridge ? global.HighwayBridge.getEquippedCarId() : 'k_sedan';
        syncEconomyUI();

        grid.innerHTML = CARS_3D_CATALOG.map((car) => {
          const owned = car.priceKRW === 0 || unlocked.includes(car.id);
          const equipped = equippedId === car.id;
          const selected = showroom.selectedCarId === car.id;
          const licCheck = global.HighwayLicenseBonus?.canDriveCar?.(car) || { ok: true, required: null };
          const reqLic = licCheck.required;
          const canDrive = licCheck.ok;
          const licBadge = reqLic
            ? (canDrive
                ? `<span class="inline-block mt-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 font-bold text-[9px]">✅ ${reqLic.name} 보유</span>`
                : `<span class="inline-block mt-1 px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/45 text-rose-200 font-bold text-[9px]">🪪 ${reqLic.name} 필요</span>`)
            : `<span class="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400 font-bold text-[9px]">🚗 일반 면허 불필요</span>`;

          return `
            <div data-preview-car="${car.id}" class="cursor-pointer rounded-xl border p-3 transition ${selected ? 'border-cyan-400 bg-cyan-950/30 ring-1 ring-cyan-400/50' : owned ? 'border-emerald-500/40 bg-slate-900/90' : 'border-slate-800 bg-slate-900/60 hover:border-slate-600'}">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center text-base shrink-0" style="color:${car.color}"><i class="fa-solid ${car.icon}"></i></span>
                  <div class="min-w-0">
                    <div class="font-black text-xs text-white truncate">${car.name}</div>
                    <div class="text-[10px] text-cyan-300 truncate">${car.engineLabel} · ${car.maxSpeed}km/h</div>
                  </div>
                </div>
                ${equipped ? '<span class="px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-black text-[10px] shrink-0">장착중</span>' : owned ? '<span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px] shrink-0">보유</span>' : ''}
              </div>
              <div class="text-[10px] text-slate-400 mt-1.5">${car.perkText}</div>
              <div>${licBadge}</div>
              <div class="mt-2 flex gap-1.5">
                ${equipped
                  ? '<button type="button" disabled class="flex-1 py-1.5 rounded-lg bg-slate-800 text-slate-400 font-bold text-[11px]">현재 탑승 중</button>'
                  : owned
                    ? (canDrive
                        ? `<button type="button" data-equip-3d="${car.id}" class="flex-1 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-black text-[11px] cursor-pointer">장착하기 (운전)</button>`
                        : `<button type="button" data-need-license="${car.id}" class="flex-1 py-1.5 rounded-lg bg-rose-900/70 hover:bg-rose-800 border border-rose-400/50 text-rose-100 font-black text-[10px] cursor-pointer">🪪 ${reqLic.name} 취득 필요</button>`)
                    : `<button type="button" data-buy-krw="${car.id}" class="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[10px] cursor-pointer">₩ ${economy.formatKRW(car.priceKRW)}</button>
                       <button type="button" data-buy-coin="${car.id}" class="flex-1 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] cursor-pointer">🪙 ${car.priceCoins.toLocaleString()}코인</button>`
                }
              </div>
            </div>
          `;
        }).join('');

        grid.querySelectorAll('[data-preview-car]').forEach((card) => {
          card.addEventListener('click', () => {
            showroom.setCar(card.getAttribute('data-preview-car'));
            this.renderCarShopGrid();
          });
        });
        grid.querySelectorAll('[data-need-license]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const car = CARS_3D_CATALOG.find((c) => c.id === btn.getAttribute('data-need-license'));
            const req = global.HighwayLicenseBonus?.getRequiredLicenseForCar?.(car);
            if (confirm(`🪪 [${car?.name}] 차량을 운전하려면 [${req?.name}] 면허증이 필요합니다!\n지금 운전면허 시험장으로 이동할까요?`)) {
              this.closeShop();
              global.HighwayLicenseBonus?.openLicenseModal?.();
            }
          });
        });
        grid.querySelectorAll('[data-equip-3d]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.getAttribute('data-equip-3d');
            const car = CARS_3D_CATALOG.find((c) => c.id === id);
            const licCheck = global.HighwayLicenseBonus?.canDriveCar?.(car) || { ok: true };
            if (!licCheck.ok) {
              alert(`🪪 [${car?.name}] 운전에는 [${licCheck.required?.name}] 면허증이 필요합니다!`);
              return;
            }
            global.HighwayBridge?.equipCar(id);
            showroom.setCar(id);
            rebuildPlayerCar3D();
            this.renderCarShopGrid();
            showToast(`🚘 ${car?.name} 장착 완료!`);
          });
        });
        grid.querySelectorAll('[data-buy-krw]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const car = CARS_3D_CATALOG.find((c) => c.id === btn.getAttribute('data-buy-krw'));
            if (!car) return;
            if (!economy.spendMoney(car.priceKRW)) {
              alert(`보유 현금이 부족합니다!\n필요: ${economy.formatKRW(car.priceKRW)} / 현재: ${economy.formatKRW(economy.moneyKRW)}`);
              return;
            }
            global.HighwayBridge?.unlockCar(car.id);
            const licCheck = global.HighwayLicenseBonus?.canDriveCar?.(car) || { ok: true };
            if (licCheck.ok) {
              global.HighwayBridge?.equipCar(car.id);
              rebuildPlayerCar3D();
            }
            global.UnifiedGame?.onCarPurchased(car.priceCoins);
            showroom.setCar(car.id);
            this.renderCarShopGrid();
            if (licCheck.ok) {
              alert(`🎉 [${car.name}]을(를) ${economy.formatKRW(car.priceKRW)}에 구매하고 장착했습니다!`);
            } else {
              alert(`🎉 [${car.name}]을(를) ${economy.formatKRW(car.priceKRW)}에 구매했습니다!\n🪪 단, 실제 운전(장착)하려면 메뉴의 [면허시험]에서 [${licCheck.required?.name}]을 취득해 주세요.`);
            }
          });
        });
        grid.querySelectorAll('[data-buy-coin]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const car = CARS_3D_CATALOG.find((c) => c.id === btn.getAttribute('data-buy-coin'));
            if (!car || !global.HighwayBridge) return;
            if (!global.HighwayBridge.spendCoins(car.priceCoins)) {
              alert(`코인이 부족합니다!\n필요: ${car.priceCoins.toLocaleString()}코인 / 현재: ${Math.floor(global.HighwayBridge.getCoins()).toLocaleString()}코인`);
              return;
            }
            global.HighwayBridge.unlockCar(car.id);
            const licCheck = global.HighwayLicenseBonus?.canDriveCar?.(car) || { ok: true };
            if (licCheck.ok) {
              global.HighwayBridge.equipCar(car.id);
              rebuildPlayerCar3D();
            }
            global.UnifiedGame?.onCarPurchased(car.priceCoins);
            showroom.setCar(car.id);
            this.renderCarShopGrid();
            if (licCheck.ok) {
              alert(`🎉 [${car.name}]을(를) ${car.priceCoins.toLocaleString()}코인으로 구매하고 장착했습니다!`);
            } else {
              alert(`🎉 [${car.name}]을(를) ${car.priceCoins.toLocaleString()}코인으로 구매했습니다!\n🪪 단, 실제 운전(장착)하려면 메뉴의 [면허시험]에서 [${licCheck.required?.name}]을 취득해 주세요.`);
            }
          });
        });
      },

      renderAiDuelTiers() {
        const grid = document.getElementById('aiDuelTierGrid');
        if (!grid) return;
        grid.innerHTML = AI_DUEL_TIERS.map((tier) => {
          const rivalList = tier.rivals.map((r) => `<span class="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] text-slate-200">${r.label} (${r.maxSpeed}km/h)</span>`).join('');
          return `
            <div class="rounded-2xl border ${tier.colorClass} p-4 flex flex-col gap-2.5">
              <div class="flex items-center justify-between">
                <span class="font-black text-base text-white">${tier.name}</span>
                <span class="px-2 py-0.5 rounded-full bg-slate-900 text-xs font-black text-amber-300">${tier.distanceKm} km</span>
              </div>
              <p class="text-xs text-slate-300">${tier.desc}</p>
              <div class="flex flex-wrap gap-1.5">${rivalList}</div>
              <div class="text-xs font-bold text-emerald-300">🏆 1위 상금: ${economy.formatKRW(tier.rewardKRW)} + ${tier.rewardCoins.toLocaleString()}코인</div>
              <button type="button" data-start-duel="${tier.id}" class="mt-auto w-full py-2.5 rounded-xl bg-gradient-to-r ${tier.btnClass} text-white font-black text-xs shadow-lg hover:brightness-110 cursor-pointer">
                🏁 ${tier.badge} 대결 시작하기
              </button>
            </div>
          `;
        }).join('');
        grid.querySelectorAll('[data-start-duel]').forEach((btn) => {
          btn.addEventListener('click', () => DuelController.start(btn.getAttribute('data-start-duel')));
        });
      },

      openShop() {
        const modal = document.getElementById('car3dShopModal');
        if (!modal) return;
        if (state.active) state.pausedByModal = true;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        showroom.init(textures);
        this.renderCarShopGrid();
      },

      closeShop() {
        const modal = document.getElementById('car3dShopModal');
        modal?.classList.add('hidden');
        modal?.classList.remove('flex');
        const otherOpen = !document.getElementById('trafficFineModal')?.classList.contains('hidden')
          || !document.getElementById('aiDuelModal')?.classList.contains('hidden');
        if (!otherOpen) state.pausedByModal = false;
      },

      openDuel() {
        this.renderAiDuelTiers();
        const modal = document.getElementById('aiDuelModal');
        if (state.active) state.pausedByModal = true;
        modal?.classList.remove('hidden');
        modal?.classList.add('flex');
      },

      closeDuel() {
        const modal = document.getElementById('aiDuelModal');
        modal?.classList.add('hidden');
        modal?.classList.remove('flex');
        const otherOpen = !document.getElementById('trafficFineModal')?.classList.contains('hidden')
          || !document.getElementById('car3dShopModal')?.classList.contains('hidden');
        if (!otherOpen) state.pausedByModal = false;
      },

      updateTelemetry() {
        const speedInt = Math.round(state.speed);
        const overSpeed = speedInt > state.speedLimit + 5;
        const speedRatio = Math.min(1, Math.max(0, state.speed / 420));
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

        set('speedoDigitalValue', String(speedInt));
        document.getElementById('speedoNeedle')?.setAttribute('transform', `rotate(${-125 + speedRatio * 250})`);
        const arc = document.getElementById('speedoArcActive');
        if (arc) arc.style.strokeDashoffset = String(Math.round(330 * (1 - speedRatio)));

        const isNeutral = GearController.isNeutral();
        const keysNow = global.HighwayBridge ? global.HighwayBridge.getKeys() : {};
        const warnTag = document.getElementById('speedoWarningTag');
        if (warnTag) {
          if (state.boosting) { warnTag.textContent = '🔥 BOOSTER!'; warnTag.className = 'text-[9px] font-black text-cyan-300 mt-0.5'; }
          else if (overSpeed) { warnTag.textContent = `⚠️ 과속 +${speedInt - state.speedLimit}`; warnTag.className = 'text-[9px] font-black text-rose-400 mt-0.5'; }
          else if (isNeutral) {
            warnTag.textContent = (keysNow.up || speedInt < 3) ? '⚙️ 중립(N) 공회전' : '⚙️ 중립(N) 탄력주행';
            warnTag.className = 'text-[9px] font-black text-sky-300 mt-0.5';
          }
          else { warnTag.textContent = '안전운행'; warnTag.className = 'text-[9px] font-black text-emerald-400 mt-0.5'; }
        }

        set('speedLimitValue', String(state.speedLimit));
        document.getElementById('speedLimitSign')?.classList.toggle('overspeed', overSpeed);

        const gearBadge = document.getElementById('engineGearBadge');
        if (gearBadge) {
          gearBadge.textContent = isNeutral ? 'N' : (state.boosting ? 'NOS' : `D${state.gear}`);
          gearBadge.className = isNeutral
            ? 'px-2 py-0.5 rounded-md bg-sky-500/25 border border-sky-400/70 font-arcade font-black text-xs text-sky-300'
            : state.boosting
              ? 'px-2 py-0.5 rounded-md bg-cyan-500/30 border border-cyan-300/80 font-arcade font-black text-xs text-cyan-200'
              : 'px-2 py-0.5 rounded-md bg-amber-500/25 border border-amber-400/60 font-arcade font-black text-xs text-amber-300';
        }
        set('engineRpmText', `${Math.round(state.rpm).toLocaleString()} RPM`);
        const rpmBar = document.getElementById('engineRpmBar');
        if (rpmBar) rpmBar.style.width = `${Math.min(100, Math.max(8, ((state.rpm - 800) / 7700) * 100))}%`;
        set('engineTempText', `${Math.round(state.engineTemp)}°C`);
        set('engineTurboText', `${state.turboBar.toFixed(1)}B`);

        const bFill = document.getElementById('boosterBarFill');
        if (bFill) bFill.style.height = `${Math.round(state.booster)}%`;
        set('boosterPctText', `${Math.round(state.booster)}%`);

        const jamBadge = document.getElementById('trafficJamBadge');
        if (jamBadge) {
          jamBadge.textContent = state.jamLevel === '정체' ? '🔴 교통체증' : state.jamLevel === '서행' ? '🟡 서행' : '🟢 원활';
          jamBadge.className = state.jamLevel === '정체'
            ? 'px-2 py-0.5 rounded-full bg-red-500/30 text-red-300 border border-red-400/60 text-[10px]'
            : state.jamLevel === '서행'
              ? 'px-2 py-0.5 rounded-full bg-amber-500/25 text-amber-300 border border-amber-400/50 text-[10px]'
              : 'px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 border border-emerald-400/40 text-[10px]';
        }
        set('zoneStatusText', state.tunnel.inTunnel
          ? `🚇 ${state.tunnel.name} 통과 중`
          : state.wildlifeZone.inZone
            ? '🦌 야생동물 보호구역 · 제한 45km/h'
            : (CONFIG.ZONE_LABELS[state.currentZone] || '🛣️ 고속도로 주행 중'));
        const activeAiCount = state.aiCars.filter((a) => a.active !== false).length;
        set('aiCountHud', `AI ${activeAiCount}대`);

        const cctvDist = state.cctv.active && state.cctv.z < 5 ? Math.max(0, Math.round(-state.cctv.z)) : null;
        set('cctvDistBadge', cctvDist !== null ? `${cctvDist}m` : '대기');
        set('cctvStatusText', state.policePursuit.active
          ? '🚨 순찰차 추격 단속 중!'
          : (cctvDist !== null && cctvDist < 120)
            ? (overSpeed ? '⚠️ 과속 감지! 감속하세요!' : `단속 구간 통과 중 (제한 ${state.cctv.limit})`)
            : `감시 중 · 제한 ${state.speedLimit}km/h`);

        const gasPrompt = document.getElementById('gasStationPrompt');
        const gasNear = state.gasStation.active && Math.abs(state.gasStation.z) < 46;
        const evNear = state.evStation.active && Math.abs(state.evStation.z) < 46;
        const restNear = state.restArea.active && Math.abs(state.restArea.z) < 58;
        if (gasPrompt) {
          const showPrompt = gasNear || evNear || restNear || state.gasStation.playerRefueling || state.evStation.playerCharging || state.restArea.playerResting;
          gasPrompt.classList.toggle('hidden', !showPrompt);
          const refuelBtn = document.getElementById('refuelNowBtn');
          if (state.gasStation.playerRefueling) {
            const curFuel = global.HighwayBridge ? Math.ceil(global.HighwayBridge.getFuel()) : 100;
            set('gasStationTitle', `⛽ 주유 진행 중... (${curFuel}%)`);
            set('gasStationSub', '완충 후 자동으로 출발합니다!');
            if (refuelBtn) refuelBtn.textContent = '주유 중...';
          } else if (state.evStation.playerCharging) {
            const curFuel = global.HighwayBridge ? Math.ceil(global.HighwayBridge.getFuel()) : 100;
            set('gasStationTitle', `⚡ 350kW 초급속 충전 중... (${curFuel}%)`);
            set('gasStationSub', '완충 후 자동으로 출발합니다!');
            if (refuelBtn) refuelBtn.textContent = '충전 중...';
          } else if (state.restArea.playerResting) {
            set('gasStationTitle', '🏪 휴게소 휴식 · 차량 점검 중...');
            set('gasStationSub', '푸드코트 식사 + 연료 50% 보급 + 체력 회복!');
            if (refuelBtn) refuelBtn.textContent = '휴식 중...';
          } else if (gasNear) {
            const inside = state.playerX >= ROAD_WIDTH / 2 + 0.65;
            set('gasStationTitle', inside ? '⛽ 주유소 베이 진입 완료!' : '⛽ 전방 우측 주유소 진입로 ↗');
            set('gasStationSub', inside ? `지금 [E] 키를 눌러 주유 (${economy.formatKRW(CONFIG.ECONOMY.REFUEL_COST_KRW)})` : '우측 주유소 안으로 직접 들어가서 [E] 키를 누르세요');
            if (refuelBtn) refuelBtn.textContent = '주유 (E)';
          } else if (evNear) {
            const inside = state.playerX >= ROAD_WIDTH / 2 + 0.65;
            set('gasStationTitle', inside ? '⚡ 전기차 충전소 베이 진입 완료!' : '⚡ 전방 우측 전기차 초급속 충전소 ↗');
            set('gasStationSub', inside ? `지금 [E] 키를 눌러 급속 충전 (${economy.formatKRW(CONFIG.ECONOMY.EV_CHARGE_COST_KRW)})` : '우측 충전소 안으로 직접 들어가서 [E] 키를 누르세요');
            if (refuelBtn) refuelBtn.textContent = '충전 (E)';
          } else if (restNear) {
            const inside = state.playerX >= ROAD_WIDTH / 2 + 2.0;
            set('gasStationTitle', inside ? '🏪 휴게소 주차장 진입 완료!' : '🏪 전방 우측 하이웨이 휴게소 (주차장) ↗');
            set('gasStationSub', inside ? '지금 [E] 키를 눌러 휴식 & 연료/체력 회복!' : '우측 휴게소 주차장 안쪽으로 직접 들어가서 [E] 키!');
            if (refuelBtn) refuelBtn.textContent = '휴식 (E)';
          }
        }

        if (state.duel.active && state.duel.tier) {
          const rank = state.duel.rivals.filter((r) => r.progressKm > state.duel.progressKm).length + 1;
          const total = state.duel.rivals.length + 1;
          const rem = Math.max(0, state.duel.tier.distanceKm - state.duel.progressKm);
          const pct = Math.min(100, (state.duel.progressKm / state.duel.tier.distanceKm) * 100);
          set('aiDuelRankText', `${rank}위 / ${total}대`);
          set('aiDuelRemainText', `${rem.toFixed(2)} km`);
          const pBar = document.getElementById('aiDuelProgressBar');
          if (pBar) pBar.style.width = `${pct}%`;
          const leader = state.duel.rivals.reduce((best, r) => (!best || r.progressKm > best.progressKm ? r : best), null);
          if (leader) {
            const diffM = Math.round((state.duel.progressKm - leader.progressKm) * 1000);
            set('aiDuelGapText', diffM >= 0 ? `🔥 선두 질주 중! 2위와 +${diffM}m 격차` : `⚡ 선두 라이벌(${leader.def.label})과 ${Math.abs(diffM)}m 차이!`);
          }
        }
      },

      bindEvents() {
        document.getElementById('payFine20kBtn')?.addEventListener('click', () => EnforcementController.settle('fine'));
        document.getElementById('payPenalty9kBtn')?.addEventListener('click', () => EnforcementController.settle('penalty'));

        document.getElementById('openCar3dShopBtn')?.addEventListener('click', () => this.openShop());
        document.getElementById('openCar3dShopHeaderBtn')?.addEventListener('click', () => this.openShop());
        document.getElementById('closeCar3dShopBtn')?.addEventListener('click', () => this.closeShop());
        document.getElementById('showroomToggleHoodBtn')?.addEventListener('click', () => showroom.toggleHood());

        // 원화 ↔ 코인 환전소 버튼 바인딩
        document.querySelectorAll('[data-exchange]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const dir = btn.getAttribute('data-exchange');
            const coinsAmt = Number(btn.getAttribute('data-amount')) || 100;
            const fb = document.getElementById('exchangeFeedback');
            if (dir === 'krw-to-coin') {
              const res = economy.exchangeKrwToCoins(coinsAmt, global.HighwayBridge);
              if (!res.ok) {
                alert(`보유 현금이 부족합니다!\n필요: ${economy.formatKRW(res.required)} / 현재: ${economy.formatKRW(res.current)}`);
                return;
              }
              this.renderCarShopGrid();
              const msg = `✅ 환전 완료! ${economy.formatKRW(res.krw)} → +${res.coins.toLocaleString()}코인`;
              if (fb) { fb.textContent = msg; fb.className = 'text-[11px] font-bold text-amber-300'; }
              showToast(`💱 ${msg}`, 2400);
            } else if (dir === 'coin-to-krw') {
              const res = economy.exchangeCoinsToKrw(coinsAmt, global.HighwayBridge);
              if (!res.ok) {
                alert(`보유 코인이 부족합니다!\n필요: ${res.required.toLocaleString()}코인 / 현재: ${res.current.toLocaleString()}코인`);
                return;
              }
              this.renderCarShopGrid();
              const msg = `✅ 환전 완료! ${res.coins.toLocaleString()}코인 → +${economy.formatKRW(res.krw)}`;
              if (fb) { fb.textContent = msg; fb.className = 'text-[11px] font-bold text-emerald-300'; }
              showToast(`💱 ${msg}`, 2400);
            }
          });
        });

        document.getElementById('openAiDuelBtn')?.addEventListener('click', () => this.openDuel());
        document.getElementById('openAiDuelHeaderBtn')?.addEventListener('click', () => this.openDuel());
        document.getElementById('closeAiDuelBtn')?.addEventListener('click', () => this.closeDuel());

        document.getElementById('aiDuelRetryBtn')?.addEventListener('click', () => {
          if (state.duel.tier) DuelController.start(state.duel.tier.id);
        });
        document.getElementById('aiDuelDoneBtn')?.addEventListener('click', () => {
          document.getElementById('aiDuelResultModal')?.classList.add('hidden');
          document.getElementById('aiDuelResultModal')?.classList.remove('flex');
          // 닫기/X 버튼을 눌러도 강제로 메뉴화면으로 가지 않고 바로 자유 고속도로 주행으로 복귀!
          start3DDriveSession(false);
        });

        document.querySelectorAll('[data-cam-mode]').forEach((btn) => {
          btn.addEventListener('click', () => CameraRigController.setMode(btn.getAttribute('data-cam-mode')));
        });
        document.querySelectorAll('[data-tod-mode]').forEach((btn) => {
          btn.addEventListener('click', () => AtmosphereController.setMode(btn.getAttribute('data-tod-mode')));
        });
        document.querySelectorAll('[data-gear-mode]').forEach((btn) => {
          btn.addEventListener('click', () => GearController.setMode(btn.getAttribute('data-gear-mode')));
        });
        document.getElementById('toggleJamBtn')?.addEventListener('click', () => global.__THREE_HIGHWAY_3D__.triggerJamWave());
        document.getElementById('openPauseMenu3dBtn')?.addEventListener('click', () => {
          if (state.active) {
            const wasPaused = state.manualPaused;
            state.manualPaused = true;
            const ok = global.confirm('현재 고속도로 주행을 종료하고 메인 메뉴로 이동할까요?');
            if (!ok) {
              state.manualPaused = wasPaused;
              return;
            }
          }
          state.active = false;
          state.manualPaused = false;
          state.duel.active = false;
          DuelController.clearRivals();
          global.HighwayBridge?.returnToMenu(true);
        });

        const boostBtn = document.getElementById('boosterTriggerBtn');
        if (boostBtn) {
          boostBtn.addEventListener('pointerdown', () => { state.boosterButtonHeld = true; });
          boostBtn.addEventListener('pointerup', () => { state.boosterButtonHeld = false; });
          boostBtn.addEventListener('pointerleave', () => { state.boosterButtonHeld = false; });
        }

        document.getElementById('refuelNowBtn')?.addEventListener('click', tryInteractRoadsideFacility);
        document.getElementById('toggleEasyDriveBtn')?.addEventListener('click', toggleEasyDrive);
        document.getElementById('weatherCycle3dBtn')?.addEventListener('click', () => DriveWeatherController.cycle());
        document.getElementById('seasonCycle3dBtn')?.addEventListener('click', () => SeasonController.cycle());
        document.getElementById('hornHudBtn')?.addEventListener('click', triggerHorn);
        document.querySelectorAll('[data-blinker-btn]').forEach((btn) => {
          btn.addEventListener('click', () => setBlinker(btn.getAttribute('data-blinker-btn')));
        });

        // 주행 중 어떤 모달의 X(✕/×/닫기) 버튼을 눌러도 메인 메뉴(startOverlay)로 가지 않도록 전면 방어
        document.addEventListener('click', (e) => {
          if (!state.active) return;
          const btn = e.target?.closest?.('button');
          if (!btn || btn.id === 'openPauseMenu3dBtn') return;
          const txt = (btn.textContent || '').trim();
          const hasX = txt === '×' || txt === '✕' || txt === 'X' || txt.includes('닫기') || Boolean(btn.querySelector?.('.fa-xmark'));
          if (hasX) {
            setTimeout(() => {
              if (state.active) {
                document.getElementById('startOverlay')?.classList.add('hidden');
                document.getElementById('hud3dLayer')?.classList.remove('hidden');
              }
            }, 0);
          }
        }, true);

        global.addEventListener('keydown', (e) => {
          const target = e.target;
          const isTyping = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
          if (isTyping || !state.active || e.repeat || global.__HIGHWAY_VIEW_MODE__ === '2d') return;
          const k = e.key.toLowerCase();
          if (state.pausedByModal || state.manualPaused) return;
          if (k === 'v') {
            const order = ['chase', 'cockpit', 'hood', 'engine'];
            CameraRigController.setMode(order[(order.indexOf(state.cameraMode) + 1) % order.length]);
          } else if (k === 'e') {
            tryInteractRoadsideFacility();
          } else if (k === 'n') {
            GearController.toggle();
          } else if (k === 't') {
            AtmosphereController.cycle();
          } else if (k === 'y') {
            DriveWeatherController.cycle();
          } else if (k === 'g') {
            SeasonController.cycle();
          } else if (k === 'q') {
            setBlinker('left');
          } else if (k === 'c') {
            setBlinker('right');
          } else if (k === 'x') {
            e.preventDefault();
            e.stopPropagation();
            setBlinker('hazard');
          } else if (k === 'h') {
            triggerHorn();
          }
        });
      }
    };

    // ------------------------------------------------------------------------
    // 11-B. 풀 다이내믹 시네마틱 타임오브데이 & 화려한 고속 VFX 컨트롤러
    // ------------------------------------------------------------------------
    const TOD_PRESETS = {
      day: {
        label: '☀️ 클리어 데이',
        top: new THREE.Color('#0c4a9e'),
        mid: new THREE.Color('#3b8ce2'),
        horizon: new THREE.Color('#a8dcff'),
        fog: new THREE.Color('#a4d6fa'),
        sun: new THREE.Color('#fff7df'),
        sunDir: new THREE.Vector3(0.42, 0.48, -0.77).normalize(),
        sunInt: 2.9,
        hemiSky: new THREE.Color('#c2e8ff'),
        hemiGround: new THREE.Color('#3f5246'),
        hemiInt: 0.92,
        envInt: 0.78,
        oceanDeep: new THREE.Color('#03396c'),
        oceanShallow: new THREE.Color('#0ea5e9'),
        oceanFoam: new THREE.Color('#e0f2fe'),
        night: 0.0,
        sunset: 0.0,
        roadRough: 0.78,
        bloom: 0.20
      },
      sunset: {
        label: '🌇 골든아워',
        top: new THREE.Color('#1c1f4a'),
        mid: new THREE.Color('#9a3465'),
        horizon: new THREE.Color('#fb923c'),
        fog: new THREE.Color('#c86b52'),
        sun: new THREE.Color('#ffbe6b'),
        sunDir: new THREE.Vector3(0.28, 0.14, -0.95).normalize(),
        sunInt: 3.1,
        hemiSky: new THREE.Color('#fdba74'),
        hemiGround: new THREE.Color('#311e33'),
        hemiInt: 0.72,
        envInt: 0.68,
        oceanDeep: new THREE.Color('#1e1b4b'),
        oceanShallow: new THREE.Color('#b45309'),
        oceanFoam: new THREE.Color('#fde68a'),
        night: 0.25,
        sunset: 1.0,
        roadRough: 0.42,
        bloom: 0.28
      },
      night: {
        label: '🌃 네온 나이트',
        top: new THREE.Color('#020512'),
        mid: new THREE.Color('#091332'),
        horizon: new THREE.Color('#172554'),
        fog: new THREE.Color('#0b132b'),
        sun: new THREE.Color('#93c5fd'),
        sunDir: new THREE.Vector3(-0.32, 0.34, -0.88).normalize(),
        sunInt: 0.75,
        hemiSky: new THREE.Color('#38bdf8'),
        hemiGround: new THREE.Color('#0a0f1e'),
        hemiInt: 0.42,
        envInt: 0.38,
        oceanDeep: new THREE.Color('#020617'),
        oceanShallow: new THREE.Color('#0f2952'),
        oceanFoam: new THREE.Color('#38bdf8'),
        night: 1.0,
        sunset: 0.0,
        roadRough: 0.28,
        bloom: 0.34
      },
      dawn: {
        label: '🌅 로즈 여명',
        top: new THREE.Color('#172554'),
        mid: new THREE.Color('#6d3a7c'),
        horizon: new THREE.Color('#f9a8d4'),
        fog: new THREE.Color('#7a5b88'),
        sun: new THREE.Color('#fde68a'),
        sunDir: new THREE.Vector3(-0.4, 0.18, -0.9).normalize(),
        sunInt: 2.0,
        hemiSky: new THREE.Color('#fbcfe8'),
        hemiGround: new THREE.Color('#27243c'),
        hemiInt: 0.68,
        envInt: 0.62,
        oceanDeep: new THREE.Color('#172554'),
        oceanShallow: new THREE.Color('#4f46e5'),
        oceanFoam: new THREE.Color('#fbcfe8'),
        night: 0.38,
        sunset: 0.68,
        roadRough: 0.46,
        bloom: 0.26
      }
    };
    const TOD_ORDER = ['day', 'sunset', 'night', 'dawn'];
    const _cTop = new THREE.Color();
    const _cMid = new THREE.Color();
    const _cHor = new THREE.Color();
    const _cFog = new THREE.Color();
    const _cSun = new THREE.Color();
    const _cHemiSky = new THREE.Color();
    const _cHemiGnd = new THREE.Color();
    const _cOcDeep = new THREE.Color();
    const _cOcShal = new THREE.Color();
    const _cOcFoam = new THREE.Color();
    const _vSunDir = new THREE.Vector3();

    const AtmosphereController = {
      setStartPhaseFromRoute(todKey) {
        // 노선별 초기 시간대에서 출발하되, 주행 중에는 시간이 자연스럽게 자동으로 흐르도록 'auto' 유지!
        const startMap = { day: 0.06, sunset: 0.28, night: 0.54, dawn: 0.78 };
        state.todMode = 'auto';
        state.todPhase = startMap[todKey] ?? 0.06;
        document.querySelectorAll('[data-tod-mode]').forEach((btn) => {
          btn.classList.toggle('active', btn.getAttribute('data-tod-mode') === 'auto');
        });
      },

      setMode(mode, silent = false) {
        if (!['auto', 'day', 'sunset', 'night', 'dawn'].includes(mode)) return;
        state.todMode = mode;
        if (mode !== 'auto') {
          const idx = TOD_ORDER.indexOf(mode);
          if (idx >= 0) state.todPhase = idx / TOD_ORDER.length;
        }
        document.querySelectorAll('[data-tod-mode]').forEach((btn) => {
          btn.classList.toggle('active', btn.getAttribute('data-tod-mode') === state.todMode);
        });
        if (!silent) {
          const lbl = mode === 'auto' ? '✨ 시네마틱 자동 순환' : TOD_PRESETS[mode].label;
          showToast(`🎬 시간대 연출: ${lbl}`, 1600);
        }
      },

      cycle() {
        const modes = ['auto', 'day', 'sunset', 'night', 'dawn'];
        this.setMode(modes[(modes.indexOf(state.todMode) + 1) % modes.length]);
      },

      update(rawDt, elapsed) {
        const activeWeather = global.HighwayBridge ? global.HighwayBridge.getWeather() : null;
        const forceNight = Boolean(activeWeather && (activeWeather.cls === 'night' || activeWeather.cls === 'thunder'));

        let a = TOD_PRESETS.day;
        let b = TOD_PRESETS.sunset;
        let t = 0;

        if (forceNight) {
          a = TOD_PRESETS.night;
          b = TOD_PRESETS.night;
          t = 0;
        } else if (state.todMode === 'auto') {
          // 운전 중(주행 활성 & 비일시정지)일 때만 시간이 저절로 24시간 순환 (96초 = 하루)
          if (state.active && !state.manualPaused && !state.pausedByModal) {
            state.todPhase = (state.todPhase + rawDt / 96) % 1.0;
          }
          const scaled = state.todPhase * TOD_ORDER.length;
          const idxA = Math.floor(scaled) % TOD_ORDER.length;
          const idxB = (idxA + 1) % TOD_ORDER.length;
          const frac = scaled - Math.floor(scaled);
          t = THREE.MathUtils.smoothstep(frac, 0.52, 1.0);
          a = TOD_PRESETS[TOD_ORDER[idxA]];
          b = TOD_PRESETS[TOD_ORDER[idxB]];
        } else {
          a = TOD_PRESETS[state.todMode] || TOD_PRESETS.sunset;
          b = a;
          t = 0;
        }

        // 실시간 24시간 시계 칩(#highwayTimeChip)을 실제 3D 하늘 시간대와 동기화
        const timeChip = document.getElementById('highwayTimeChip');
        if (timeChip) {
          // phase 0.0 -> 09:00(낮), 0.25 -> 15:00→17:30(노을), 0.50 -> 21:00→23:00(야간), 0.75 -> 03:00→05:30(여명)
          const totalMins = Math.floor(((state.todPhase * 24 + 9) % 24) * 60);
          const hh = String(Math.floor(totalMins / 60) % 24).padStart(2, '0');
          const mm = String(totalMins % 60).padStart(2, '0');
          const phaseLabel = state.nightFactor > 0.55
            ? '🌃 야간'
            : state.sunsetFactor > 0.45
              ? (state.todPhase >= 0.65 ? '🌅 여명' : '🌇 노을')
              : '☀️ 낮';
          timeChip.textContent = `${phaseLabel} · ${hh}:${mm}${state.todMode === 'auto' && state.active ? ' (자동 진행)' : ''}`;
        }

        const wp = DriveWeatherController.getPreset();
        const dampRate = Math.min(1, rawDt * 2.8);
        _cTop.copy(a.top).lerp(b.top, t);
        _cMid.copy(a.mid).lerp(b.mid, t);
        _cHor.copy(a.horizon).lerp(b.horizon, t);
        _cFog.copy(a.fog).lerp(b.fog, t);
        if (wp.skyDesat > 0) {
          _cTop.lerp(wp.skyTint, wp.skyDesat);
          _cMid.lerp(wp.skyTint, wp.skyDesat * 0.9);
          _cHor.lerp(wp.skyTint, wp.skyDesat * 0.85);
          _cFog.lerp(wp.fogTint, wp.skyDesat * 0.95);
        }
        _cSun.copy(a.sun).lerp(b.sun, t);
        _cHemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
        _cHemiGnd.copy(a.hemiGround).lerp(b.hemiGround, t);
        _cOcDeep.copy(a.oceanDeep).lerp(b.oceanDeep, t);
        _cOcShal.copy(a.oceanShallow).lerp(b.oceanShallow, t);
        _cOcFoam.copy(a.oceanFoam).lerp(b.oceanFoam, t);
        _vSunDir.copy(a.sunDir).lerp(b.sunDir, t).normalize();

        const targetNight = THREE.MathUtils.lerp(a.night, b.night, t);
        const targetSunset = THREE.MathUtils.lerp(a.sunset, b.sunset, t);
        state.nightFactor = THREE.MathUtils.damp(state.nightFactor, targetNight, 2.8, rawDt);
        state.sunsetFactor = THREE.MathUtils.damp(state.sunsetFactor, targetSunset, 2.8, rawDt);

        world.skyMat.uniforms.uTopColor.value.lerp(_cTop, dampRate);
        world.skyMat.uniforms.uMidColor.value.lerp(_cMid, dampRate);
        world.skyMat.uniforms.uHorizonColor.value.lerp(_cHor, dampRate);
        world.skyMat.uniforms.uSunColor.value.lerp(_cSun, dampRate);
        world.skyMat.uniforms.uSunDir.value.lerp(_vSunDir, dampRate).normalize();
        world.skyMat.uniforms.uNightFactor.value = state.nightFactor;
        world.skyMat.uniforms.uSunsetFactor.value = state.sunsetFactor;
        world.skyMat.uniforms.uTime.value = elapsed;

        scene.fog.color.lerp(_cFog, dampRate);
        scene.fog.near = THREE.MathUtils.damp(scene.fog.near, wp.fogNear, 2.5, rawDt);
        scene.fog.far = THREE.MathUtils.damp(scene.fog.far, wp.fogFar, 2.5, rawDt);
        scene.background.copy(scene.fog.color);

        // 폭우(storm) 시 간헐적 번개 섬광 효과
        if (wp.storm && state.active && !state.manualPaused && !state.pausedByModal) {
          state.weather.lightningTimer -= rawDt;
          if (state.weather.lightningTimer <= 0) {
            state.weather.lightningTimer = 4.5 + Math.random() * 6.5;
            state.weather.lightningFlash = 1.0;
          }
        }
        state.weather.lightningFlash = Math.max(0, state.weather.lightningFlash - rawDt * 4.5);

        const inTunnelNow = Boolean(state.tunnel.active && state.tunnel.inTunnel);
        sunLight.color.lerp(_cSun, dampRate);
        const baseSunInt = THREE.MathUtils.lerp(a.sunInt, b.sunInt, t) * wp.sunMult + state.weather.lightningFlash * 3.8;
        const targetSunInt = inTunnelNow ? 0.22 : baseSunInt;
        sunLight.intensity = THREE.MathUtils.damp(sunLight.intensity, targetSunInt, inTunnelNow ? 7.5 : 3.2, rawDt);
        sunLight.position.copy(world.skyMat.uniforms.uSunDir.value).multiplyScalar(120);
        hemiLight.color.lerp(_cHemiSky, dampRate);
        hemiLight.groundColor.lerp(_cHemiGnd, dampRate);
        const targetHemiInt = inTunnelNow ? 0.34 : (THREE.MathUtils.lerp(a.hemiInt, b.hemiInt, t) * (0.65 + wp.sunMult * 0.35) + state.weather.lightningFlash * 1.4);
        hemiLight.intensity = THREE.MathUtils.damp(hemiLight.intensity, targetHemiInt, inTunnelNow ? 7.5 : 3.2, rawDt);
        scene.environmentIntensity = THREE.MathUtils.damp(scene.environmentIntensity, inTunnelNow ? 0.28 : THREE.MathUtils.lerp(a.envInt, b.envInt, t) * (0.65 + wp.sunMult * 0.35), inTunnelNow ? 7.5 : 3.2, rawDt);

        // 해(태양) & 태양 후광 날씨 연동 (맑음/구름조금: 선명한 해, 흐림/비/폭우: 구름에 가려짐)
        const showSun = wp.sunVisible && state.nightFactor < 0.72;
        world.sunMesh.position.copy(world.skyMat.uniforms.uSunDir.value).multiplyScalar(420);
        world.sunMesh.material.color.copy(_cSun).multiplyScalar((2.2 - state.nightFactor * 0.9) * wp.sunMult);
        world.sunMesh.scale.setScalar(wp.sunScale);
        world.sunMesh.visible = showSun;
        if (world.sunHaloMesh) {
          world.sunHaloMesh.position.copy(world.sunMesh.position);
          world.sunHaloMesh.visible = showSun && wp.sunHaloOpacity > 0.02;
          world.sunHaloMesh.material.opacity = wp.sunHaloOpacity * (1 - state.nightFactor * 0.85);
          world.sunHaloMesh.material.color.copy(_cSun);
        }

        // 구름 색상·투명도 날씨 연동 (맑음 흰구름 ↔ 흐림/비/폭우 먹구름)
        if (world.cloudsMat) {
          world.cloudsMat.color.lerp(wp.cloudColor, dampRate);
          world.cloudsMat.opacity = THREE.MathUtils.damp(world.cloudsMat.opacity, wp.cloudOpacity, 2.5, rawDt);
        }

        world.oceanMat.uniforms.uDeepColor.value.lerp(_cOcDeep, dampRate);
        world.oceanMat.uniforms.uShallowColor.value.lerp(_cOcShal, dampRate);
        world.oceanMat.uniforms.uFoamColor.value.lerp(_cOcFoam, dampRate);
        world.oceanMat.uniforms.uSunColor.value.lerp(_cSun, dampRate);
        world.oceanMat.uniforms.uSunDir.value.copy(world.skyMat.uniforms.uSunDir.value);
        world.oceanMat.uniforms.uTime.value = elapsed;

        // 야간/노을/우천 월드 재질 발광 & 가로등 밝기 차분하게 조정 (눈부심 제거 + 빗길 노면 반사)
        const m = world.mats;
        if (m) {
          const glow = Math.max(state.nightFactor, state.sunsetFactor * 0.55, wp.rain || wp.storm || wp.fog ? 0.35 : 0);
          const targetRough = Math.max(0.16, THREE.MathUtils.lerp(a.roadRough, b.roadRough, t) + wp.roadRoughDelta);
          m.road.roughness = THREE.MathUtils.damp(m.road.roughness, targetRough, 2.8, rawDt);
          m.apt.emissiveIntensity = 0.08 + glow * 1.05;
          m.skyBld.emissiveIntensity = 0.12 + glow * 1.25;
          m.lampBulb.emissiveIntensity = 0.42 + glow * 0.88;
          m.lampPool.opacity = glow * 0.14;
          m.catEyeLeft.emissiveIntensity = 0.45 + glow * 1.05;
          m.catEyeRight.emissiveIntensity = 0.45 + glow * 1.05;
          m.archEdge.emissiveIntensity = 0.52 + glow * 1.15 + (state.boosting ? 0.65 : 0);
          m.archGold.emissiveIntensity = 0.48 + glow * 1.05;
          if (m.ruralWindow) m.ruralWindow.emissiveIntensity = 0.12 + glow * 1.45;
        }

        DriveWeatherController.updateParticles(rawDt, elapsed, inTunnelNow);
        SeasonController.update(rawDt);
        return THREE.MathUtils.lerp(a.bloom, b.bloom, t);
      }
    };

    // 노선별 주행 날씨 컨트롤러 (해·구름·흐림·비·폭우·눈·안개 3D 완전 연동)
    const WEATHER_ORDER = ['sunny', 'partly_cloudy', 'cloudy', 'rain', 'storm', 'snow', 'fog'];
    const WEATHER_PRESETS = {
      sunny: {
        id: 'sunny', shortLabel: '☀️ 맑음', title: '맑음 · 해 쨍쨍',
        sunVisible: true, sunScale: 1.18, sunHaloOpacity: 0.78, sunMult: 1.12,
        cloudRatio: 0.34, cloudScale: 0.78, cloudColor: new THREE.Color('#ffffff'), cloudOpacity: 0.86,
        skyTint: new THREE.Color('#38bdf8'), fogTint: new THREE.Color('#bae6fd'), skyDesat: 0.0,
        fogNear: 165, fogFar: 640, roadRoughDelta: 0.0, rain: false, snow: false, storm: false, fog: false
      },
      partly_cloudy: {
        id: 'partly_cloudy', shortLabel: '⛅ 구름조금', title: '구름 조금 · 해와 구름',
        sunVisible: true, sunScale: 0.96, sunHaloOpacity: 0.5, sunMult: 0.94,
        cloudRatio: 0.72, cloudScale: 1.08, cloudColor: new THREE.Color('#f1f5f9'), cloudOpacity: 0.92,
        skyTint: new THREE.Color('#94a3b8'), fogTint: new THREE.Color('#cbd5e1'), skyDesat: 0.12,
        fogNear: 150, fogFar: 580, roadRoughDelta: 0.0, rain: false, snow: false, storm: false, fog: false
      },
      cloudy: {
        id: 'cloudy', shortLabel: '☁️ 흐림', title: '흐림 · 짙은 구름',
        sunVisible: false, sunScale: 0.01, sunHaloOpacity: 0.0, sunMult: 0.58,
        cloudRatio: 1.0, cloudScale: 1.52, cloudColor: new THREE.Color('#94a3b8'), cloudOpacity: 0.96,
        skyTint: new THREE.Color('#64748b'), fogTint: new THREE.Color('#94a3b8'), skyDesat: 0.45,
        fogNear: 120, fogFar: 430, roadRoughDelta: -0.08, rain: false, snow: false, storm: false, fog: false
      },
      rain: {
        id: 'rain', shortLabel: '🌧️ 비', title: '비 · 우천 빗길 주행',
        sunVisible: false, sunScale: 0.01, sunHaloOpacity: 0.0, sunMult: 0.45,
        cloudRatio: 1.0, cloudScale: 1.7, cloudColor: new THREE.Color('#475569'), cloudOpacity: 0.98,
        skyTint: new THREE.Color('#334155'), fogTint: new THREE.Color('#64748b'), skyDesat: 0.62,
        fogNear: 85, fogFar: 320, roadRoughDelta: -0.46, rain: true, snow: false, storm: false, fog: false
      },
      storm: {
        id: 'storm', shortLabel: '⛈️ 폭우', title: '폭우 · 천둥번개 주의',
        sunVisible: false, sunScale: 0.01, sunHaloOpacity: 0.0, sunMult: 0.32,
        cloudRatio: 1.0, cloudScale: 1.9, cloudColor: new THREE.Color('#1e293b'), cloudOpacity: 0.99,
        skyTint: new THREE.Color('#1e293b'), fogTint: new THREE.Color('#334155'), skyDesat: 0.78,
        fogNear: 68, fogFar: 265, roadRoughDelta: -0.52, rain: true, snow: false, storm: true, fog: false
      },
      snow: {
        id: 'snow', shortLabel: '❄️ 눈', title: '눈 · 겨울 설경 주행',
        sunVisible: true, sunScale: 0.72, sunHaloOpacity: 0.25, sunMult: 0.74,
        cloudRatio: 0.92, cloudScale: 1.35, cloudColor: new THREE.Color('#e2e8f0'), cloudOpacity: 0.95,
        skyTint: new THREE.Color('#cbd5e1'), fogTint: new THREE.Color('#e2e8f0'), skyDesat: 0.48,
        fogNear: 95, fogFar: 340, roadRoughDelta: -0.18, rain: false, snow: true, storm: false, fog: false
      },
      fog: {
        id: 'fog', shortLabel: '🌫️ 안개', title: '짙은 안개 · 전조등 주의',
        sunVisible: true, sunScale: 0.65, sunHaloOpacity: 0.22, sunMult: 0.62,
        cloudRatio: 0.88, cloudScale: 1.4, cloudColor: new THREE.Color('#cbd5e1'), cloudOpacity: 0.92,
        skyTint: new THREE.Color('#cbd5e1'), fogTint: new THREE.Color('#cbd5e1'), skyDesat: 0.68,
        fogNear: 42, fogFar: 205, roadRoughDelta: -0.12, rain: false, snow: false, storm: false, fog: true
      }
    };

    const DriveWeatherController = {
      getPreset() {
        return WEATHER_PRESETS[state.weather.id] || WEATHER_PRESETS.sunny;
      },
      syncButton() {
        const wp = this.getPreset();
        const btn = document.getElementById('weatherCycle3dBtn');
        if (btn) btn.textContent = wp.shortLabel;
      },
      setWeather(weatherId, silent = false) {
        const key = WEATHER_PRESETS[weatherId] ? weatherId : 'sunny';
        state.weather.id = key;
        state.weather.lightningFlash = 0;
        this.syncButton();
        if (!silent) {
          const wp = this.getPreset();
          showToast(`${wp.shortLabel} 주행 날씨 변경: ${wp.title}`, 2000);
        }
      },
      cycle() {
        const nextIdx = (WEATHER_ORDER.indexOf(state.weather.id) + 1) % WEATHER_ORDER.length;
        this.setWeather(WEATHER_ORDER[nextIdx], false);
      },
      updateParticles(rawDt, elapsed, inTunnelNow) {
        const wp = this.getPreset();
        const dummy = world.weatherDummy;
        if (!dummy) return;

        // 빗줄기 업데이트 (터널 내부에서는 비 차단!)
        if (world.rainMesh && world.rainData) {
          const showRain = wp.rain && !inTunnelNow;
          world.rainMesh.visible = showRain;
          if (showRain) {
            const spdMult = wp.storm ? 1.45 : 1.0;
            const fwd = (state.active && !state.manualPaused ? (state.speed / 3.6) * 0.7 : 12) * rawDt;
            for (let i = 0; i < world.rainData.length; i++) {
              const r = world.rainData[i];
              r.y -= r.spd * spdMult * rawDt;
              r.z += fwd;
              r.x -= (wp.storm ? 6.5 : 2.2) * rawDt;
              if (r.y < 0.2 || r.z > 12) {
                r.y = 22 + Math.random() * 10;
                r.z = 6 - Math.random() * 120;
                r.x = state.playerX + (Math.random() - 0.5) * 56;
              }
              dummy.position.set(r.x, r.y, r.z);
              dummy.rotation.set(0.18, 0, wp.storm ? -0.18 : -0.06);
              dummy.scale.set(1, wp.storm ? 1.35 : 1.0, 1);
              dummy.updateMatrix();
              world.rainMesh.setMatrixAt(i, dummy.matrix);
            }
            world.rainMesh.instanceMatrix.needsUpdate = true;
          }
        }

        // 눈송이 업데이트 (터널 내부에서는 눈 차단!)
        if (world.snowMesh && world.snowData) {
          const showSnow = wp.snow && !inTunnelNow;
          world.snowMesh.visible = showSnow;
          if (showSnow) {
            const fwd = (state.active && !state.manualPaused ? (state.speed / 3.6) * 0.45 : 8) * rawDt;
            for (let i = 0; i < world.snowData.length; i++) {
              const s = world.snowData[i];
              s.y -= s.spd * rawDt;
              s.z += fwd;
              s.x += Math.sin(elapsed * 2.2 + s.phase) * 2.4 * rawDt;
              if (s.y < 0.2 || s.z > 12) {
                s.y = 22 + Math.random() * 10;
                s.z = 6 - Math.random() * 115;
                s.x = state.playerX + (Math.random() - 0.5) * 58;
              }
              dummy.position.set(s.x, s.y, s.z);
              dummy.rotation.set(0, 0, 0);
              dummy.scale.setScalar(1);
              dummy.updateMatrix();
              world.snowMesh.setMatrixAt(i, dummy.matrix);
            }
            world.snowMesh.instanceMatrix.needsUpdate = true;
          }
        }
      }
    };
    DriveWeatherController.syncButton();

    // 4계절 자동·수동 전환 컨트롤러 (봄 벚꽃 → 여름 녹음 → 가을 단풍 → 겨울 설경 나무)
    const SEASON_PRESETS = [
      { key: 'spring', shortLabel: '🌸 봄', title: '봄 · 벚꽃 가로수', leaf: new THREE.Color('#f472b6'), leafAlt: new THREE.Color('#fbcfe8'), terrain: new THREE.Color('#4d7c3f'), hill: new THREE.Color('#367549'), field: new THREE.Color('#5b8a42'), snow: false },
      { key: 'summer', shortLabel: '☀️ 여름', title: '여름 · 짙은 녹음', leaf: new THREE.Color('#15803d'), leafAlt: new THREE.Color('#22c55e'), terrain: new THREE.Color('#2d5a27'), hill: new THREE.Color('#1f5434'), field: new THREE.Color('#3a7230'), snow: false },
      { key: 'autumn', shortLabel: '🍂 가을', title: '가을 · 단풍 절정', leaf: new THREE.Color('#dc2626'), leafAlt: new THREE.Color('#f59e0b'), terrain: new THREE.Color('#785a32'), hill: new THREE.Color('#854d27'), field: new THREE.Color('#a16207'), snow: false },
      { key: 'winter', shortLabel: '❄️ 겨울', title: '겨울 · 설경 나무', leaf: new THREE.Color('#475569'), leafAlt: new THREE.Color('#94a3b8'), terrain: new THREE.Color('#cbd5e1'), hill: new THREE.Color('#94a3b8'), field: new THREE.Color('#e2e8f0'), snow: true }
    ];
    let lastSnowVisible = false;
    const SeasonController = {
      getCurrent() {
        return SEASON_PRESETS[state.season.idx % SEASON_PRESETS.length];
      },
      syncButton() {
        const cur = this.getCurrent();
        const btn = document.getElementById('seasonCycle3dBtn');
        if (btn) btn.textContent = cur.shortLabel;
      },
      applySnowVisibility(isWinter) {
        if (lastSnowVisible === isWinter) return;
        lastSnowVisible = isWinter;
        if (Array.isArray(world.treeSnowCaps)) {
          for (let i = 0; i < world.treeSnowCaps.length; i++) {
            world.treeSnowCaps[i].visible = isWinter;
          }
        }
      },
      cycle(silent = false) {
        state.season.idx = (state.season.idx + 1) % SEASON_PRESETS.length;
        state.season.timer = 0;
        const cur = this.getCurrent();
        this.syncButton();
        this.applySnowVisibility(cur.snow);
        if (!silent) showToast(`${cur.shortLabel} 계절이 [${cur.title}]로 바뀌었습니다!`, 2200);
      },
      update(rawDt) {
        // 운전 중에는 48초마다 계절이 자동으로 바뀌며 가로수·산·들판 색상이 부드럽게 변한다
        if (state.active && !state.manualPaused && !state.pausedByModal) {
          state.season.timer += rawDt;
          if (state.season.timer >= 48) {
            this.cycle(false);
          }
        }
        const cur = this.getCurrent();
        const rate = Math.min(1, rawDt * 2.2);
        const m = world.mats;
        if (m) {
          if (m.treeLeaf) m.treeLeaf.color.lerp(cur.leaf, rate);
          if (m.treeLeafAlt) m.treeLeafAlt.color.lerp(cur.leafAlt, rate);
          if (m.terrain) m.terrain.color.lerp(cur.terrain, rate);
          if (m.hill) m.hill.color.lerp(cur.hill, rate);
          if (m.ruralField) m.ruralField.color.lerp(cur.field, rate);
        }
        this.applySnowVisibility(cur.snow);
      }
    };
    SeasonController.syncButton();

    // 서울 반경 20km 이상 이격 시 시골(촌/주택) 전용 존 결정 로직
    const METRO_CITY_REGEX = /^(서울|수원|성남|안양|광명|부천|인천|송도|대전|대구|광주|부산|울산|창원|도쿄|오사카|베이징|상하이|홍콩|싱가포르|타이베이|후쿠오카|하노이|평양)/;
    function isFarFromSeoul(route, distNow) {
      if (!route || !Array.isArray(route.waypoints) || route.waypoints.length === 0) return distNow >= 20;
      const seoulWp = route.waypoints.find((w) => w.name === '서울');
      if (!seoulWp) return true; // 서울 미경유 지방 노선은 서울에서 20km 이상 이격
      return Math.abs(distNow - seoulWp.dist) >= 20;
    }

    function getNearestWaypointName(route, distNow) {
      if (!route || !Array.isArray(route.waypoints) || route.waypoints.length === 0) return '서울';
      let nearest = route.waypoints[0];
      let bestGap = Math.abs(distNow - nearest.dist);
      for (let i = 1; i < route.waypoints.length; i++) {
        const g = Math.abs(distNow - route.waypoints[i].dist);
        if (g < bestGap) { bestGap = g; nearest = route.waypoints[i]; }
      }
      return nearest.name || '서울';
    }

    function pickNextChunkZone(route, distNow, isSeaBridge, seqIdx) {
      if (isSeaBridge) return 'coastal';
      const farFromSeoul = isFarFromSeoul(route, distNow);
      if (!farFromSeoul) {
        // 서울 반경 20km 이내에서는 절대 시골/촌이 나오지 않음 (도심·아파트만)
        return (seqIdx % 2 === 0) ? 'city' : 'apartment';
      }
      const wpName = getNearestWaypointName(route, distNow);
      if (/해안|속초|강릉|양양|여수|거제|남해|부산|인천|포항|울산|목포|군산|제주|대부|강화|영종|동해|삼척|울진|영덕/.test(wpName)) {
        return (seqIdx % 3 === 0) ? 'coastal' : 'rural';
      }
      if (!METRO_CITY_REGEX.test(wpName)) {
        // 서울에서 20km 이상 떨어진 시골·군·읍·면 구간: 오직 촌/주택만 표시!
        return 'rural';
      }
      return ZONE_PATTERN[seqIdx % ZONE_PATTERN.length];
    }

    // 야생동물(고라니·멧돼지) 다발 지역 판정 (산악·강원·시골·자연 지역만, 도심/아파트/해상대교 제외)
    const WILDLIFE_HABITAT_REGEX = /평창|홍천|인제|양양|태백|정선|영월|횡성|원주|춘천|강릉|속초|대관령|미시령|설악|지리산|덕유산|무주|장수|안동|의성|영주|문경|상주|제천|단양|충주|함양|산청|남원|구례|가평|양평|포천|청송|영덕|울진|영양|합천|거창|보성|담양|한라산|제주|애월|금산|군위|황간/;
    function isWildlifeHabitat(route, distNow, isSeaBridge) {
      if (isSeaBridge) return false;
      if (state.currentZone === 'city' || state.currentZone === 'apartment') return false;
      const wpName = getNearestWaypointName(route, distNow);
      return state.currentZone === 'nature' || state.currentZone === 'rural' || WILDLIFE_HABITAT_REGEX.test(wpName);
    }

    // 현재 지나는 지역에 맞는 3D 랜드마크 키 결정
    function resolveRegionalLandmarkKey(route, distNow) {
      const wpName = getNearestWaypointName(route, distNow);
      const probe = `${wpName} ${route?.title || ''}`;
      if (/제주|서귀포|한라산|애월|한림/.test(wpName)) return 'jeju';
      if (/강릉|속초|양양|춘천|원주|평창|동해|삼척|홍천|인제|횡성|대관령|미시령|설악|정선|영월|강촌/.test(wpName)) return 'gangwon';
      if (/부산|울산|창원|거제|통영|진주|사천|남해|밀양|언양/.test(wpName)) return 'busan';
      if (/대구|경주|포항|구미|안동|김천|상주|문경|영천|영덕|울진|청송|의성|군위|점촌/.test(wpName)) return 'gyeongbuk';
      if (/광주|전주|여수|순천|목포|익산|군산|나주|남원|정읍|담양|보성|벌교|무안|해남|완도|진도|김제|영암/.test(wpName)) return 'jeolla';
      if (/대전|세종|청주|천안|공주|논산|충주|제천|이천|음성|진천|증평|오창|금산|무주|장수|황간|유성/.test(wpName)) return 'daejeon';
      if (/인천|송도|영종|강화|교동|대부|선재|시화|안산|김포|부천|광명|백령/.test(wpName)) return 'incheon';
      if (/제주/.test(probe)) return 'jeju';
      if (/강릉|속초|양양|춘천|원주/.test(probe)) return 'gangwon';
      if (/부산|울산|거제|창원|남해|진주/.test(probe)) return 'busan';
      if (/대구|포항|안동/.test(probe)) return 'gyeongbuk';
      if (/광주|전주|여수|목포|군산|남원/.test(probe)) return 'jeolla';
      if (/대전|청주|세종|충주|제천/.test(probe)) return 'daejeon';
      if (/인천|강화|교동|영종|대부|선재/.test(probe)) return 'incheon';
      return 'seoul';
    }

    function triggerNearMiss(aiX) {
      state.nearMissCombo = Math.min(10, state.nearMissCombo + 1);
      state.nearMissTimer = 4.2;
      const bonusKRW = 4000 * state.nearMissCombo;
      economy.addMoney(bonusKRW, true);
      state.booster = Math.min(100, state.booster + 12);
      state.shockwave = Math.max(state.shockwave, 0.55);
      const midX = (state.playerX + aiX) * 0.5;
      spawnSparks(midX, 0.8, 0.2, 14, '#fbbf24', 9.0, 6.0);
      global.HighwayBridge?.playSfx('coin');

      const banner = document.getElementById('nearMissBanner');
      const titleEl = document.getElementById('nearMissComboText');
      const bonusEl = document.getElementById('nearMissBonusText');
      if (banner && titleEl && bonusEl) {
        titleEl.textContent = `⚡ NEAR MISS ×${state.nearMissCombo}`;
        bonusEl.textContent = `+${economy.formatKRW(bonusKRW)} · 부스터 +12%`;
        banner.classList.remove('hidden');
        banner.classList.remove('nearmiss-pop');
        void banner.offsetWidth;
        banner.classList.add('nearmiss-pop');
      }
    }

    function updateCinemaVfx(rawDt, moveZ, speedNorm, elapsed) {
      // 1) 니어미스 콤보 타이머
      if (state.nearMissTimer > 0) {
        state.nearMissTimer -= rawDt;
        if (state.nearMissTimer <= 0) {
          state.nearMissCombo = 0;
          document.getElementById('nearMissBanner')?.classList.add('hidden');
        }
      }

      // 2) 부스터 점화 순간 광학 충격파 + 배기 백파이어 스파크
      if (state.boosting && !state.wasBoosting) {
        state.shockwave = 1.0;
        spawnSparks(state.playerX, 0.55, 2.35, 18, '#38bdf8', 7.5, 12.0);
      }
      state.wasBoosting = state.boosting;
      state.shockwave = Math.max(0, state.shockwave - rawDt * 2.1);

      // 3) 좌/우 3D 테일라이트 빛줄기 리본 업데이트
      const pRoot = state.playerCarRoot;
      const showTrails = state.active && state.cameraMode !== 'cockpit' && state.crashTimer <= 0 && (state.speed > 118 || state.boosting || state.nightFactor > 0.35);
      const wid = pRoot?.userData?.width || 2.0;
      const len = pRoot?.userData?.length || 4.6;
      const trailY = state.playerCarSpec.style === 'bus' ? 1.12 : 0.82;
      const trailIntensity = state.boosting ? 1.0 : THREE.MathUtils.clamp((state.speed - 105) / 130 + state.nightFactor * 0.45, 0, 0.9);

      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const side = sideIdx === 0 ? -1 : 1;
        const ribbon = tailRibbons[sideIdx];
        ribbon.mesh.visible = showTrails && trailIntensity > 0.05;
        if (!ribbon.mesh.visible) continue;

        const hist = ribbon.history;
        for (let k = TRAIL_SEGMENTS - 1; k > 0; k--) {
          hist[k].x = hist[k - 1].x;
          hist[k].y = hist[k - 1].y;
          hist[k].z = hist[k - 1].z + Math.max(0.28, moveZ * 0.72);
        }
        hist[0].x = state.playerX + side * (wid * 0.36);
        hist[0].y = trailY;
        hist[0].z = len * 0.5 + 0.12;

        const posArr = ribbon.posAttr.array;
        const colArr = ribbon.colAttr.array;
        const halfW = state.boosting ? 0.24 : 0.14;
        const baseR = state.boosting ? 0.35 : 2.35;
        const baseG = state.boosting ? 1.75 : 0.18;
        const baseB = state.boosting ? 2.6 : 0.32;

        for (let k = 0; k < TRAIL_SEGMENTS; k++) {
          const frac = 1.0 - k / (TRAIL_SEGMENTS - 1);
          const taper = frac * halfW;
          const pt = hist[k];
          const vBase = k * 6;
          posArr[vBase] = pt.x - taper;
          posArr[vBase + 1] = pt.y;
          posArr[vBase + 2] = pt.z;
          posArr[vBase + 3] = pt.x + taper;
          posArr[vBase + 4] = pt.y;
          posArr[vBase + 5] = pt.z;

          const glow = frac * frac * trailIntensity;
          colArr[vBase] = baseR * glow;
          colArr[vBase + 1] = baseG * glow;
          colArr[vBase + 2] = baseB * glow;
          colArr[vBase + 3] = baseR * glow;
          colArr[vBase + 4] = baseG * glow;
          colArr[vBase + 5] = baseB * glow;
        }
        ribbon.posAttr.needsUpdate = true;
        ribbon.colAttr.needsUpdate = true;
      }

      // 4) 3D 하이퍼 스피드라인 업데이트
      const lineAlpha = state.active && state.crashTimer <= 0
        ? (state.boosting ? 0.62 : THREE.MathUtils.clamp((state.speed - 148) / 140, 0, 0.32))
        : 0;
      speedLineMat.opacity = THREE.MathUtils.damp(speedLineMat.opacity, lineAlpha, 6, rawDt);
      speedLineMesh.visible = speedLineMat.opacity > 0.015;
      if (speedLineMesh.visible) {
        speedLineMat.color.set(state.boosting ? '#7dd3fc' : state.sunsetFactor > 0.4 ? '#fde68a' : '#e0f2fe');
        const lineSpeed = (state.boosting ? 185 : 105) * rawDt;
        for (let i = 0; i < SPEEDLINE_COUNT; i++) {
          const sl = speedLines[i];
          sl.z += lineSpeed;
          if (sl.z > 16) sl.z -= 182;
          speedLineDummy.position.set(state.playerX * 0.55 + sl.x, sl.y, sl.z);
          speedLineDummy.scale.set(1, 1, sl.lenScale * (state.boosting ? 1.85 : 1.0));
          speedLineDummy.updateMatrix();
          speedLineMesh.setMatrixAt(i, speedLineDummy.matrix);
        }
        speedLineMesh.instanceMatrix.needsUpdate = true;
      }

      // 5) 3D 스파크 버스트 물리 업데이트
      let anySpark = false;
      for (let i = 0; i < SPARK_COUNT; i++) {
        const sp = sparkPool[i];
        if (!sp.active) {
          sparkDummy.scale.setScalar(0.0001);
          sparkDummy.updateMatrix();
          sparkMesh.setMatrixAt(i, sparkDummy.matrix);
          continue;
        }
        sp.life -= rawDt;
        if (sp.life <= 0) {
          sp.active = false;
          sparkDummy.scale.setScalar(0.0001);
          sparkDummy.updateMatrix();
          sparkMesh.setMatrixAt(i, sparkDummy.matrix);
          continue;
        }
        anySpark = true;
        sp.vy -= 18 * rawDt;
        sp.x += sp.vx * rawDt;
        sp.y = Math.max(0.08, sp.y + sp.vy * rawDt);
        sp.z += (sp.vz + moveZ * 0.35) * rawDt;
        const lifeFrac = sp.life / sp.maxLife;
        sparkDummy.position.set(sp.x, sp.y, sp.z);
        sparkDummy.rotation.set(0, Math.atan2(sp.vx, sp.vz + 1), 0);
        sparkDummy.scale.set(lifeFrac, lifeFrac, 0.5 + lifeFrac * 1.4);
        sparkDummy.updateMatrix();
        sparkMesh.setMatrixAt(i, sparkDummy.matrix);
      }
      sparkMesh.visible = anySpark;
      if (anySpark) sparkMesh.instanceMatrix.needsUpdate = true;

      // 6) 플레이어 헤드라이트 빔 & 언더글로우 실시간 반응 (터널·비·안개 진입 시 자동 점등!)
      const ud = pRoot?.userData;
      if (ud) {
        if (ud.headlightBeamMat) {
          const wpBeam = DriveWeatherController.getPreset();
          const weatherBeam = (wpBeam.fog || wpBeam.rain || wpBeam.storm) ? 0.42 : 0;
          const baseBeam = THREE.MathUtils.clamp(state.nightFactor * 0.68 + state.sunsetFactor * 0.24 + weatherBeam, 0, 0.72);
          ud.headlightBeamMat.opacity = (state.tunnel.active && state.tunnel.inTunnel) ? Math.max(baseBeam, 0.72) : baseBeam;
        }
        if (ud.underglowMat) {
          const baseUg = 0.16 + state.nightFactor * 0.56 + (state.boosting ? 0.35 : 0);
          ud.underglowMat.opacity = THREE.MathUtils.clamp(baseUg, 0.12, 0.92);
          ud.underglowMat.color.set(state.boosting ? '#38bdf8' : state.nearMissCombo >= 2 ? '#fbbf24' : (state.playerCarSpec.style === 'hypercar' || state.playerCarSpec.style === 'ev' ? '#38bdf8' : '#f5d08a'));
        }
      }
    }

    // ------------------------------------------------------------------------
    // 11-C. 실시간 고속도로 미니맵 컨트롤러 (도로 + 옆 건물 + 시설 + 전체 차량)
    // ------------------------------------------------------------------------
    const MinimapController = {
      render(elapsed) {
        const canvas = document.getElementById('highwayMinimapCanvas');
        if (!canvas || !state.active) return;
        const g = canvas.getContext('2d');
        if (!g) return;
        const w = canvas.width;
        const h = canvas.height;

        // 배경 (딥 옵시디언 레이더)
        g.fillStyle = '#060c19';
        g.fillRect(0, 0, w, h);

        // 좌표 변환: 양방향 8차선(x ∈ [-28.8, +8.8]) 중앙(-10.0)을 캔버스 정중앙에 배치해 좌우 완벽 대칭
        const cx = w * 0.595;
        const scaleX = w / 105;
        const playerScreenY = h * 0.80;
        const scaleZ = 0.68; // z 음수(전방)가 위로
        const toX = (wx) => cx + wx * scaleX;
        const toY = (wz) => playerScreenY + wz * scaleZ;

        // 1) 각 청크의 양측 건물·지형 실시간 렌더링 (좌/우 출구·입구·정류장 구간 장애물 미표시)
        for (let i = 0; i < world.chunks.length; i++) {
          const ch = world.chunks[i];
          const cz = ch.position.z;
          const yTop = toY(cz - CHUNK_LEN * 0.5);
          const yBot = toY(cz + CHUNK_LEN * 0.5);
          if (yBot < -10 || yTop > h + 10) continue;
          const chH = yBot - yTop;
          const zt = ch.userData.zoneType;
          const rightClear = Boolean(ch.userData.rightClearZone);
          const leftClear = Boolean(ch.userData.leftClearZone);

          if (zt === 'coastal') {
            if (!leftClear) {
              g.fillStyle = 'rgba(14, 116, 144, 0.48)';
              g.fillRect(0, yTop, toX(-30), chH);
            }
            if (!rightClear) {
              g.fillStyle = 'rgba(51, 65, 85, 0.85)';
              g.fillRect(toX(14), yTop + 6, 16, chH * 0.34);
              g.fillRect(toX(16), yTop + chH * 0.52, 18, chH * 0.36);
            }
          } else if (zt === 'city') {
            g.fillStyle = 'rgba(30, 58, 95, 0.88)';
            g.strokeStyle = 'rgba(56, 189, 248, 0.45)';
            g.lineWidth = 1;
            const blds = [];
            if (!leftClear) blds.push([-48, 0.1, 14, 0.32], [-46, 0.55, 13, 0.34]);
            if (!rightClear) blds.push([15, 0.08, 14, 0.34], [17, 0.52, 15, 0.35]);
            blds.forEach(([bx, fy, bw, fh]) => {
              const rx = toX(bx);
              const ry = yTop + chH * fy;
              g.fillRect(rx, ry, bw * scaleX * 0.72, chH * fh);
              g.strokeRect(rx, ry, bw * scaleX * 0.72, chH * fh);
            });
          } else if (zt === 'apartment') {
            // 양측 아파트 단지 블록 + 방음벽 표시 (좌/우 출입구 구간 장애물 제거)
            g.fillStyle = 'rgba(71, 85, 105, 0.9)';
            g.strokeStyle = 'rgba(245, 208, 138, 0.42)';
            g.lineWidth = 1;
            const apts = [];
            if (!leftClear) apts.push([-49, 0.14], [-49, 0.58]);
            if (!rightClear) apts.push([14, 0.14], [14, 0.58]);
            apts.forEach(([ax, fy]) => {
              const rx = toX(ax);
              const ry = yTop + chH * fy;
              g.fillRect(rx, ry, 18, chH * 0.28);
              g.strokeRect(rx, ry, 18, chH * 0.28);
            });
            g.strokeStyle = '#38bdf8';
            g.lineWidth = 2;
            if (ch.userData.leftBarrier?.visible) {
              g.beginPath(); g.moveTo(toX(-30), yTop); g.lineTo(toX(-30), yBot); g.stroke();
            }
            if (ch.userData.rightBarrier?.visible) {
              g.beginPath(); g.moveTo(toX(ROAD_WIDTH / 2 + 1), yTop); g.lineTo(toX(ROAD_WIDTH / 2 + 1), yBot); g.stroke();
            }
          } else if (zt === 'rural') {
            g.fillStyle = 'rgba(34, 84, 46, 0.42)';
            if (!leftClear) g.fillRect(0, yTop, toX(-30), chH);
            if (!rightClear) g.fillRect(toX(ROAD_WIDTH / 2 + 1), yTop, w - toX(ROAD_WIDTH / 2 + 1), chH);
            const houses = [];
            if (!leftClear) houses.push([-46, 0.2], [-42, 0.65]);
            if (!rightClear) houses.push([15, 0.24], [20, 0.68]);
            houses.forEach(([hx, fy]) => {
              g.fillStyle = '#d97706';
              g.fillRect(toX(hx), yTop + chH * fy, 8, 7);
              g.fillStyle = '#fef3c7';
              g.fillRect(toX(hx) + 2, yTop + chH * fy + 2, 4, 3);
            });
          } else {
            g.fillStyle = 'rgba(22, 101, 52, 0.35)';
            if (!leftClear) g.fillRect(0, yTop, toX(-30), chH);
            if (!rightClear) g.fillRect(toX(ROAD_WIDTH / 2 + 1), yTop, w - toX(ROAD_WIDTH / 2 + 1), chH);
          }
        }

        // 2) 양방향 8차선 고속도로 (좌측 반대방향 4차선 + 중앙분리대 + 우측 본선 4차선 대칭 렌더링)
        const roadL = toX(-ROAD_WIDTH / 2);
        const roadW = ROAD_WIDTH * scaleX;
        const oppRoadL = toX(-(ROAD_WIDTH * 1.5 + 2.4));

        // 반대방향 4차선 도로면 + 외측 백색 실선 + 중앙측 황색 실선 + 점선
        g.fillStyle = '#1e293b';
        g.fillRect(oppRoadL, 0, roadW, h);
        g.strokeStyle = '#cbd5e1';
        g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(oppRoadL + 1, 0); g.lineTo(oppRoadL + 1, h); g.stroke();
        g.strokeStyle = '#facc15';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(oppRoadL + roadW - 2, 0); g.lineTo(oppRoadL + roadW - 2, h); g.stroke();
        g.strokeStyle = 'rgba(148,163,184,0.45)';
        g.setLineDash([5, 6]);
        g.lineDashOffset = -(state.scrollMeters * scaleZ) % 11;
        [0.25, 0.5, 0.75].forEach((f) => {
          const lx = oppRoadL + roadW * f;
          g.beginPath(); g.moveTo(lx, 0); g.lineTo(lx, h); g.stroke();
        });
        g.setLineDash([]);

        // 본선 4차선 도로면 + 좌측 황색실선 + 우측 백색실선 + 점선
        g.fillStyle = '#1e293b';
        g.fillRect(roadL, 0, roadW, h);
        g.strokeStyle = '#facc15';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(roadL + 2, 0); g.lineTo(roadL + 2, h); g.stroke();
        g.strokeStyle = '#cbd5e1';
        g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(roadL + roadW - 1, 0); g.lineTo(roadL + roadW - 1, h); g.stroke();
        g.strokeStyle = 'rgba(148,163,184,0.45)';
        g.setLineDash([5, 6]);
        g.lineDashOffset = -(state.scrollMeters * scaleZ) % 11;
        [0.25, 0.5, 0.75].forEach((f) => {
          const lx = roadL + roadW * f;
          g.beginPath(); g.moveTo(lx, 0); g.lineTo(lx, h); g.stroke();
        });
        g.setLineDash([]);

        // 3-A) 반대편 좌측 주요 시설 (IC 출구/입구 / 주유소 / 광역버스 정류장 / EV 충전소 / 휴게소)
        if (state.oppIcExit.active) {
          const iy = toY(state.oppIcExit.z);
          if (iy > -40 && iy < h + 40) {
            g.strokeStyle = '#10b981';
            g.lineWidth = 4.5;
            g.beginPath();
            g.moveTo(oppRoadL, iy - 16);
            g.lineTo(oppRoadL - 22, iy + 16);
            g.stroke();
            g.fillStyle = '#6ee7b7';
            g.font = 'bold 7px sans-serif';
            g.fillText('↙출구', Math.max(2, oppRoadL - 25), iy + 3);
          }
        }
        if (state.oppIcEntry.active) {
          const ey = toY(state.oppIcEntry.z);
          if (ey > -40 && ey < h + 40) {
            g.strokeStyle = '#38bdf8';
            g.lineWidth = 4.5;
            g.beginPath();
            g.moveTo(oppRoadL - 22, ey - 16);
            g.lineTo(oppRoadL, ey + 16);
            g.stroke();
            g.fillStyle = '#bae6fd';
            g.font = 'bold 7px sans-serif';
            g.fillText('↘입구', Math.max(2, oppRoadL - 25), ey + 3);
          }
        }
        if (state.oppGasStation.active) {
          const gy = toY(state.oppGasStation.z);
          if (gy > -40 && gy < h + 40) {
            g.fillStyle = 'rgba(16, 185, 129, 0.75)';
            g.fillRect(oppRoadL - 15, gy - 14, 14, 28);
            g.fillStyle = '#ffffff';
            g.font = 'bold 8px sans-serif';
            g.fillText('⛽', oppRoadL - 13, gy + 3);
          }
        }
        if (state.oppWideBusStop.active) {
          const by = toY(state.oppWideBusStop.z);
          if (by > -40 && by < h + 40) {
            g.fillStyle = 'rgba(220, 38, 38, 0.85)';
            g.fillRect(oppRoadL - 20, by - 16, 19, 32);
            g.fillStyle = '#fef08a';
            g.font = 'bold 7px sans-serif';
            g.fillText('🚌M', oppRoadL - 19, by + 3);
          }
        }
        if (state.oppEvStation.active) {
          const ey = toY(state.oppEvStation.z);
          if (ey > -40 && ey < h + 40) {
            g.fillStyle = 'rgba(14, 165, 233, 0.8)';
            g.fillRect(oppRoadL - 15, ey - 14, 14, 28);
            g.fillStyle = '#ffffff';
            g.font = 'bold 8px sans-serif';
            g.fillText('⚡', oppRoadL - 13, ey + 3);
          }
        }
        if (state.oppRestArea.active) {
          const ry = toY(state.oppRestArea.z);
          if (ry > -50 && ry < h + 50) {
            g.fillStyle = 'rgba(245, 158, 11, 0.42)';
            g.fillRect(oppRoadL - 26, ry - 24, 25, 48);
            g.fillStyle = '#f59e0b';
            g.fillRect(oppRoadL - 27, ry - 16, 8, 32);
            g.fillStyle = '#fef3c7';
            g.font = 'bold 7px sans-serif';
            g.fillText('휴게P', oppRoadL - 24, ry + 3);
          }
        }

        // 3-B) 본선 우측 주요 시설 (IC 출구/입구 / 주유소 / 광역버스 정류장 / EV 충전소 / 휴게소+주차장)
        if (state.icExit.active) {
          const iy = toY(state.icExit.z);
          if (iy > -40 && iy < h + 40) {
            g.strokeStyle = '#10b981';
            g.lineWidth = 4.5;
            g.beginPath();
            g.moveTo(roadL + roadW, iy + 16);
            g.lineTo(roadL + roadW + 22, iy - 16);
            g.stroke();
            g.fillStyle = '#6ee7b7';
            g.font = 'bold 7px sans-serif';
            g.fillText('출구↗', roadL + roadW + 3, iy + 3);
          }
        }
        if (state.icEntry.active) {
          const ey = toY(state.icEntry.z);
          if (ey > -40 && ey < h + 40) {
            g.strokeStyle = '#38bdf8';
            g.lineWidth = 4.5;
            g.beginPath();
            g.moveTo(roadL + roadW + 22, ey + 16);
            g.lineTo(roadL + roadW, ey - 16);
            g.stroke();
            g.fillStyle = '#bae6fd';
            g.font = 'bold 7px sans-serif';
            g.fillText('입구↙', roadL + roadW + 3, ey + 3);
          }
        }
        if (state.gasStation.active) {
          const gy = toY(state.gasStation.z);
          if (gy > -40 && gy < h + 40) {
            g.fillStyle = 'rgba(16, 185, 129, 0.75)';
            g.fillRect(roadL + roadW + 1, gy - 14, 14, 28);
            g.fillStyle = '#ffffff';
            g.font = 'bold 8px sans-serif';
            g.fillText('⛽', roadL + roadW + 3, gy + 3);
          }
        }
        if (state.wideBusStop.active) {
          const by = toY(state.wideBusStop.z);
          if (by > -40 && by < h + 40) {
            g.fillStyle = 'rgba(220, 38, 38, 0.85)';
            g.fillRect(roadL + roadW + 1, by - 16, 19, 32);
            g.fillStyle = '#fef08a';
            g.font = 'bold 7px sans-serif';
            g.fillText('🚌M', roadL + roadW + 2, by + 3);
          }
        }
        if (state.evStation.active) {
          const ey = toY(state.evStation.z);
          if (ey > -40 && ey < h + 40) {
            g.fillStyle = 'rgba(14, 165, 233, 0.8)';
            g.fillRect(roadL + roadW + 1, ey - 14, 14, 28);
            g.fillStyle = '#ffffff';
            g.font = 'bold 8px sans-serif';
            g.fillText('⚡', roadL + roadW + 3, ey + 3);
          }
        }
        if (state.restArea.active) {
          const ry = toY(state.restArea.z);
          if (ry > -50 && ry < h + 50) {
            g.fillStyle = 'rgba(245, 158, 11, 0.42)';
            g.fillRect(roadL + roadW + 1, ry - 24, 25, 48);
            g.fillStyle = '#f59e0b';
            g.fillRect(roadL + roadW + 19, ry - 16, 8, 32);
            g.fillStyle = '#fef3c7';
            g.font = 'bold 7px sans-serif';
            g.fillText('휴게P', roadL + roadW + 2, ry + 3);
          }
        }

        // 3-C) 3D 터널 · 지역 랜드마크 · 야생동물 미니맵 표시
        if (state.tunnel.active) {
          const tyTop = toY(state.tunnel.z - 90);
          const tyBot = toY(state.tunnel.z + 90);
          if (tyBot > -10 && tyTop < h + 10) {
            g.fillStyle = 'rgba(15, 23, 42, 0.68)';
            g.fillRect(oppRoadL - 4, tyTop, (roadL + roadW + 4) - (oppRoadL - 4), tyBot - tyTop);
            g.strokeStyle = '#fb923c';
            g.lineWidth = 1.5;
            g.strokeRect(oppRoadL - 4, tyTop, (roadL + roadW + 4) - (oppRoadL - 4), tyBot - tyTop);
            g.fillStyle = '#fed7aa';
            g.font = 'bold 8px sans-serif';
            g.fillText('🚇 터널', oppRoadL + 2, (tyTop + tyBot) * 0.5 + 3);
          }
        }
        if (state.regionalLandmark.active && world.regionalLandmarkGroup?.visible) {
          const ly = toY(state.regionalLandmark.z);
          if (ly > -25 && ly < h + 25) {
            g.fillStyle = '#fbbf24';
            g.font = 'bold 9px sans-serif';
            g.fillText('🗼', roadL + roadW + 14, ly + 3);
          }
        }
        if (world.wildlifePool) {
          for (let wi = 0; wi < world.wildlifePool.length; wi++) {
            const an = world.wildlifePool[wi];
            if (!an.active) continue;
            const wy = toY(an.z);
            if (wy < -8 || wy > h + 8) continue;
            const wx = toX(an.x);
            g.fillStyle = '#f97316';
            g.beginPath();
            g.arc(wx, wy, 3.2, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = '#fef08a';
            g.lineWidth = 1;
            g.stroke();
          }
        }

        // 4-A) 반대방향 AI 차량 + 특수차량 + 깜빡이 표시 (본선과 동일 컬러 체계)
        const blink = Math.floor(elapsed * 8) % 2 === 0;
        for (let oi = 0; oi < state.oppositeAiCars.length; oi++) {
          const opp = state.oppositeAiCars[oi];
          if (opp.active === false) continue;
          const oy = toY(opp.z);
          if (oy < -6 || oy > h + 6) continue;
          const ox = toX(opp.x);
          if (opp.isPolice) g.fillStyle = blink ? '#ef4444' : '#3b82f6';
          else if (opp.spec.style === 'ambulance' || opp.spec.style === 'fire_truck') g.fillStyle = blink ? '#ff2222' : '#ffffff';
          else if (opp.spec.style === 'campaign_truck') g.fillStyle = opp.spec.campaignVariant === 'democratic' ? '#38bdf8' : '#f87171';
          else if (opp.spec.style === 'hearse') g.fillStyle = '#94a3b8';
          else if (opp.spec.style === 'wide_bus') g.fillStyle = '#ef4444';
          else if (opp.spec.style === 'bus') g.fillStyle = '#60a5fa';
          else g.fillStyle = '#93c5fd';
          g.fillRect(ox - 2.2, oy - 3.8, 4.4, 7.6);
          if (blink && opp.blinkDir !== 0) {
            g.fillStyle = '#f59e0b';
            g.fillRect(opp.blinkDir < 0 ? ox - 4.4 : ox + 2.4, oy - 1.5, 2, 3);
          }
        }

        // 4-B) 본선 AI 교통 차량 + 특수차량 표시
        for (let i = 0; i < state.aiCars.length; i++) {
          const ai = state.aiCars[i];
          if (ai.active === false) continue;
          const ay = toY(ai.z);
          if (ay < -6 || ay > h + 6) continue;
          const ax = toX(ai.x);
          if (ai.isPolice) g.fillStyle = blink ? '#ef4444' : '#3b82f6';
          else if (ai.spec.style === 'ambulance' || ai.spec.style === 'fire_truck') g.fillStyle = blink ? '#ff2222' : '#ffffff';
          else if (ai.spec.style === 'campaign_truck') g.fillStyle = ai.spec.campaignVariant === 'democratic' ? '#38bdf8' : '#f87171';
          else if (ai.spec.style === 'hearse') g.fillStyle = '#94a3b8';
          else if (ai.spec.style === 'wide_bus') g.fillStyle = '#ef4444';
          else if (ai.spec.style === 'bus') g.fillStyle = '#60a5fa';
          else g.fillStyle = '#cbd5e1';
          g.fillRect(ax - 2.2, ay - 3.8, 4.4, 7.6);
          if (blink && ai.blinkDir !== 0) {
            g.fillStyle = '#f59e0b';
            g.fillRect(ai.blinkDir < 0 ? ax - 4.4 : ax + 2.4, ay - 1.5, 2, 3);
          }
        }

        // 5) 플레이어 차량 (샴페인 골드 삼각형 + 방향지시등)
        const px = toX(state.playerX);
        const py = toY(0);
        g.fillStyle = state.boosting ? '#38bdf8' : '#fbbf24';
        g.beginPath();
        g.moveTo(px, py - 7);
        g.lineTo(px - 5, py + 5);
        g.lineTo(px + 5, py + 5);
        g.closePath();
        g.fill();
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1;
        g.stroke();

        // 미니맵 깜빡이 점멸 표시
        const bOn = Math.floor(elapsed * 6.5) % 2 === 0;
        if (bOn && state.blinkerMode !== 'off') {
          g.fillStyle = '#f59e0b';
          if (state.blinkerMode === 'left' || state.blinkerMode === 'hazard') g.fillRect(px - 9, py - 2, 3, 4);
          if (state.blinkerMode === 'right' || state.blinkerMode === 'hazard') g.fillRect(px + 6, py - 2, 3, 4);
        }
      }
    };

    // 외부 경제·수익 시스템(면허 보상 / VIP 특송 / 투자 센터) 공식 연동 퍼사드
    global.HighwayEconomyBridge = {
      getMoneyKRW: () => economy.moneyKRW,
      formatKRW: (n) => economy.formatKRW(n),
      addMoneyKRW: (amt, countAsSession = false) => economy.addMoney(amt, countAsSession),
      spendMoneyKRW: (amt) => economy.spendMoney(amt),
      showToast: (msg, ms) => showToast(msg, ms)
    };

    // ------------------------------------------------------------------------
    // 11. 레거시 브리지 연결 및 외부 훅 등록
    // ------------------------------------------------------------------------
    global.__THREE_HIGHWAY_3D__ = {
      isActive: () => Boolean(state.active),
      onStartGame: () => start3DDriveSession(false),
      onRevive: () => {
        Object.assign(state, {
          active: true, pausedByModal: false, manualPaused: false, enforcementSlowdownTimer: 0, enforcementTargetSpeed: null, crashTimer: 0, pendingGameOverReason: null,
          invulnTimer: 3.0, speed: 100, gearMode: CONFIG.GEAR_MODES.DRIVE
        });
        ensurePauseOverlay().style.display = 'none';
        GearController.syncButtons();
        document.getElementById('hud3dLayer')?.classList.remove('hidden');
      },
      onResumeFromRestStop: () => {
        state.active = true;
        state.pausedByModal = false;
      },
      onModeChange: (mode) => {
        if (mode === '3d') resizeThree();
      },
      onCarChanged: () => rebuildPlayerCar3D(),
      updateVmsSign: (msg) => {
        if (!msg) return;
        state.vmsGantry.title = msg.title || state.vmsGantry.title;
        state.vmsGantry.detail = msg.detail || state.vmsGantry.detail;
        state.vmsGantry.stateLabel = msg.state || state.vmsGantry.stateLabel;
        const routeNow = global.HighwayBridge?.getRoute?.();
        const roadName = routeNow?.roadName || routeNow?.title || '전국 고속도로';
        if (state.wildlifeZone.inZone) {
          world.vmsDisplay?.redraw('🦌 야생동물 보호구역 · 제한속도 45km/h', '고라니·멧돼지 도로 횡단 주의 · 감속 운행', '보호구역 45', roadName);
        } else {
          world.vmsDisplay?.redraw(state.vmsGantry.title, state.vmsGantry.detail, state.vmsGantry.stateLabel, roadName);
        }
      },
      setCameraMode: (m) => CameraRigController.setMode(m),
      setTimeOfDay: (m) => AtmosphereController.setMode(m, true),
      setGearMode: (m) => GearController.setMode(m),
      toggleGearMode: () => GearController.toggle(),
      startAIDuelMinigame: (tier) => DuelController.start(tier),
      open3DCarShop: () => HUDController.openShop(),
      openAIDuelModal: () => HUDController.openDuel(),
      triggerJamWave: () => {
        state.jamWaveActive = true;
        state.jamTimer = 18;
        showToast('🚦 전방 고속도로 교통체증 발생! 서행 및 차선 우회 주의', 2600);
      }
    };

    let legacyCarsRegistered = false;
    function registerCarsIntoLegacy() {
      if (legacyCarsRegistered || !global.HighwayBridge) return;
      legacyCarsRegistered = true;
      const mapped = CARS_3D_CATALOG.map((c) => ({
        id: c.id,
        name: `[3D] ${c.name}`,
        price: c.priceCoins,
        color: c.color,
        maxSpeed: c.maxSpeed,
        accel: c.accel,
        lives: c.lives,
        perkText: `${c.perkText} · ₩${economy.formatKRW(c.priceKRW)}`,
        icon: c.icon,
        coinBonus: c.coinBonus,
        coinMultiplier: c.coinMultiplier,
        hasMagnet: Boolean(c.hasMagnet),
        isElectric: Boolean(c.isElectric),
        rangeKm: c.rangeKm || 2400
      }));
      global.HighwayBridge.registerExtraCars(mapped);
      if (!global.HighwayBridge.getUnlockedCars().includes('k_sedan')) {
        global.HighwayBridge.unlockCar('k_sedan');
      }
      syncEconomyUI();
    }
    global.addEventListener('highway:legacyReady', registerCarsIntoLegacy);
    if (global.HighwayBridge) registerCarsIntoLegacy();

    HUDController.bindEvents();
    rebuildPlayerCar3D();
    TrafficAIController.spawnInitial();
    OppositeTrafficController.spawnInitial();
    syncEconomyUI();

    // ------------------------------------------------------------------------
    // 12. 메인 시뮬레이션 & 렌더 루프 (THREE.Timer + setAnimationLoop)
    // ------------------------------------------------------------------------
    const timer = new THREE.Timer();
    timer.connect(document);

    function updateWeatherAndEnvironment(rawDt, elapsed) {
      return AtmosphereController.update(rawDt, elapsed);
    }

    function updatePlayerPhysics(dt, rawDt, keys, bridge) {
      if (state.hornCooldown > 0) state.hornCooldown = Math.max(0, state.hornCooldown - rawDt);

      // 1) 주유소 정차 주유 처리
      if (state.gasStation.playerRefueling) {
        state.playerX = THREE.MathUtils.damp(state.playerX, ROAD_WIDTH / 2 + 4.4, 5, rawDt);
        state.speed = THREE.MathUtils.damp(state.speed, 0, 7, rawDt);
        state.gasStation.refuelTimer += rawDt;
        if (bridge) {
          const curFuel = bridge.getFuel();
          if (curFuel < 100) {
            bridge.setFuel(Math.min(100, curFuel + 42 * rawDt));
            if (Math.floor(state.gasStation.refuelTimer * 5) !== Math.floor((state.gasStation.refuelTimer - rawDt) * 5)) {
              sound3d.playRefuelTick();
            }
          }
          if (bridge.getFuel() >= 99.5 || state.gasStation.refuelTimer > 2.6) {
            bridge.setFuel(100);
            if (!state.gasStation.refuelCostPaid) {
              state.gasStation.refuelCostPaid = true;
              const cost = Math.min(economy.moneyKRW, CONFIG.ECONOMY.REFUEL_COST_KRW);
              if (cost > 0) economy.forceDeduct(cost);
              showToast(`⛽ 주유 완료! 연료 100% 충전 (${economy.formatKRW(cost)} 결제)`, 2500);
            }
            state.gasStation.playerRefueling = false;
            if (GearController.isNeutral()) GearController.setMode(CONFIG.GEAR_MODES.DRIVE, true);
            state.speed = 95;
          }
        }
        return;
      }

      // 2) 전기차 초급속 충전소 정차 충전 처리
      if (state.evStation.playerCharging) {
        state.playerX = THREE.MathUtils.damp(state.playerX, ROAD_WIDTH / 2 + 5.6, 5, rawDt);
        state.speed = THREE.MathUtils.damp(state.speed, 0, 7, rawDt);
        state.evStation.chargeTimer += rawDt;
        if (bridge) {
          const curFuel = bridge.getFuel();
          if (curFuel < 100) {
            bridge.setFuel(Math.min(100, curFuel + 58 * rawDt));
            if (Math.floor(state.evStation.chargeTimer * 6) !== Math.floor((state.evStation.chargeTimer - rawDt) * 6)) {
              sound3d.playRefuelTick();
            }
          }
          if (bridge.getFuel() >= 99.5 || state.evStation.chargeTimer > 2.1) {
            bridge.setFuel(100);
            if (!state.evStation.chargeCostPaid) {
              state.evStation.chargeCostPaid = true;
              const cost = Math.min(economy.moneyKRW, CONFIG.ECONOMY.EV_CHARGE_COST_KRW);
              if (cost > 0) economy.forceDeduct(cost);
              showToast(`⚡ 초급속 충전 완료! 배터리 100% (${economy.formatKRW(cost)} 결제)`, 2500);
            }
            state.evStation.playerCharging = false;
            if (GearController.isNeutral()) GearController.setMode(CONFIG.GEAR_MODES.DRIVE, true);
            state.speed = 98;
          }
        }
        return;
      }

      // 3) 휴게소 주차장 정차 휴식 처리
      if (state.restArea.playerResting) {
        state.playerX = THREE.MathUtils.damp(state.playerX, ROAD_WIDTH / 2 + 12.2, 4.5, rawDt);
        state.speed = THREE.MathUtils.damp(state.speed, 0, 7, rawDt);
        state.restArea.restTimer += rawDt;
        if (state.restArea.restTimer > 2.4) {
          if (bridge) {
            bridge.setFuel(Math.min(100, bridge.getFuel() + 50));
            const curLives = bridge.getLives();
            const maxL = bridge.getMaxLives();
            if (curLives < maxL) bridge.setLives(curLives + 1);
          }
          state.booster = 100;
          state.restArea.playerResting = false;
          if (GearController.isNeutral()) GearController.setMode(CONFIG.GEAR_MODES.DRIVE, true);
          state.speed = 95;
          showToast('🏪 휴게소 휴식 완료! 연료 +50% · 부스터 100% · 내구도 회복!', 2800);
        }
        return;
      }

      if (state.neutralBoostWarnCooldown > 0) {
        state.neutralBoostWarnCooldown = Math.max(0, state.neutralBoostWarnCooldown - rawDt);
      }

      const isNeutral = GearController.isNeutral();
      const boostInput = Boolean(keys.boost) || state.boosterButtonHeld;
      const wantBoost = !isNeutral && boostInput && state.booster > 4;
      state.boosting = wantBoost;
      if (isNeutral && boostInput && state.neutralBoostWarnCooldown <= 0) {
        state.neutralBoostWarnCooldown = 2.0;
        showToast('⚙️ 중립(N) 기어에서는 가속/부스터가 작동하지 않습니다. [N] 키로 주행(D) 전환', 2000);
      }

      if (wantBoost) {
        state.booster = Math.max(0, state.booster - 34 * dt);
      } else {
        const recharge = state.playerCarSpec.style === 'coupe' ? 14 : 10.5;
        state.booster = Math.min(100, state.booster + recharge * dt);
      }

      if (state.enforcementSlowdownTimer > 0) {
        // 단속 직후에는 가속/부스터보다 감속 처리를 우선하여 속도 복귀 버그를 방지한다.
        state.enforcementSlowdownTimer = Math.max(0, state.enforcementSlowdownTimer - dt);
        const target = Number.isFinite(state.enforcementTargetSpeed) ? state.enforcementTargetSpeed : Math.max(35, state.speedLimit - 12);
        if (state.speed > target) state.speed = Math.max(target, state.speed - 220 * dt);
        state.boosting = false;
        if (state.speed <= target + 0.5 || state.enforcementSlowdownTimer <= 0) {
          state.speed = Math.min(state.speed, target);
          state.enforcementSlowdownTimer = 0;
          state.enforcementTargetSpeed = null;
        }
      } else if (isNeutral) {
        // 중립(N): 엔진과 바퀴 구동력 분리 → 가속 페달은 RPM 공회전만 올리고, 차체는 탄력주행/자연감속
        if (keys.down) {
          state.speed = Math.max(0, state.speed - 145 * dt);
        } else {
          const coastDrag = (5.5 + state.speed * 0.14) * dt;
          state.speed = Math.max(0, state.speed - coastDrag);
        }
      } else {
        const targetMax = state.maxSpeed + (wantBoost ? 65 : 0);
        if (keys.up || wantBoost) {
          const easyAccelBoost = state.easyDrive ? 1.15 : 1.0;
          state.speed = Math.min(targetMax, state.speed + state.accel * 0.85 * easyAccelBoost * (wantBoost ? 2.15 : 1.0) * dt);
        } else if (keys.down) {
          state.speed = Math.max(24, state.speed - (state.easyDrive ? 165 : 135) * dt);
        } else {
          const cruiseTarget = state.easyDrive ? Math.min(state.speedLimit, 100) : 95;
          state.speed = THREE.MathUtils.damp(state.speed, cruiseTarget, state.easyDrive ? 1.05 : 0.7, dt);
        }
      }

      const steerInput = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      state.steerAngle = THREE.MathUtils.damp(state.steerAngle, steerInput, state.easyDrive ? 13 : 10, dt);
      const steerSpeedScale = isNeutral ? Math.min(1, state.speed / 24) : 1;
      const steerRate = state.easyDrive ? (13.4 + Math.min(4.2, state.speed * 0.016)) : (12.2 + Math.min(5, state.speed * 0.02));
      // 쉬운 조작: 좌측 노란선 접근 시 실수로 넘지 않도록 살짝 감속 저항감 제공
      const yellowResist = (state.easyDrive && steerInput < 0 && state.playerX < -6.75) ? 0.52 : 1.0;
      state.playerX += steerInput * steerRate * steerSpeedScale * yellowResist * dt;

      if (state.icBlockWarnCooldown > 0) state.icBlockWarnCooldown = Math.max(0, state.icBlockWarnCooldown - rawDt);
      const nearExit = state.icExit.active && Math.abs(state.icExit.z) < 42;
      const nearEntry = state.icEntry.active && Math.abs(state.icEntry.z) < 42;
      const nearWideBusStop = state.wideBusStop.active && Math.abs(state.wideBusStop.z) < 42;
      const nearGas = state.gasStation.active && Math.abs(state.gasStation.z) < 42;
      const nearEv = state.evStation.active && Math.abs(state.evStation.z) < 42;
      const nearRest = state.restArea.active && Math.abs(state.restArea.z) < 58;
      const inRoadsideZone = nearGas || nearEv || nearRest;

      // 쉬운 조작(LKAS): 조향 키를 뗐고 본선 위에 있을 때 가장 가까운 차선 중앙으로 부드럽게 정렬!
      if (state.easyDrive && steerInput === 0 && !inRoadsideZone && state.playerX <= ROAD_WIDTH / 2 - 0.8 && state.playerX >= -6.6) {
        let nearestIdx = 0;
        let bestDist = Infinity;
        for (let li = 0; li < LANE_X.length; li++) {
          const d = Math.abs(state.playerX - LANE_X[li]);
          if (d < bestDist) { bestDist = d; nearestIdx = li; }
        }
        state.playerX = THREE.MathUtils.damp(state.playerX, LANE_X[nearestIdx], 7.5, dt);

        // 깜빡이를 켜고 차선 변경 완료 시 안전운전 보너스 지급 + 깜빡이 자동 소등!
        if (nearestIdx !== state.lastSafeLaneIdx && bestDist < 0.45) {
          const movedDir = nearestIdx > state.lastSafeLaneIdx ? 'right' : 'left';
          if (state.blinkerMode === movedDir) {
            economy.addMoney(1500, true);
            showToast(`✨ 방향지시등 안전 차선변경! (+1,500원)`, 1500);
            state.blinkerMode = 'off';
            updateBlinkerButtonsUI();
          }
          state.lastSafeLaneIdx = nearestIdx;
        }
      }

      // IC 출구/입구 및 광역버스 전용 정류장은 플레이어 진입 차단!
      const rightBoundary = (nearExit || nearEntry || nearWideBusStop)
        ? (ROAD_WIDTH / 2 - 1.35)
        : nearRest
          ? (ROAD_WIDTH / 2 + 16.5)
          : (nearGas || nearEv)
            ? (ROAD_WIDTH / 2 + 6.4)
            : (ROAD_WIDTH / 2 - 1.35);
      // 좌측 노란색 중앙선(x ≈ -7.35)을 실제로 넘어갈 수 있도록 경계를 살짝 개방
      const leftBoundary = -(ROAD_WIDTH / 2 - 0.52);

      if (nearExit && state.playerX > ROAD_WIDTH / 2 - 1.35) {
        state.playerX = ROAD_WIDTH / 2 - 1.35;
        if (state.icBlockWarnCooldown <= 0) {
          state.icBlockWarnCooldown = 2.0;
          showToast(`⛔ ${state.icExit.cityName} IC 출구는 진입 불가! (AI 차량 전용 진출로)`, 2200);
        }
      } else if (nearEntry && state.playerX > ROAD_WIDTH / 2 - 1.35) {
        state.playerX = ROAD_WIDTH / 2 - 1.35;
        if (state.icBlockWarnCooldown <= 0) {
          state.icBlockWarnCooldown = 2.0;
          showToast(`⛔ ${state.icEntry.cityName} IC 입구는 진입 불가! (AI 합류 전용 · 합류 차량 주의)`, 2200);
        }
      } else if (nearWideBusStop && state.playerX > ROAD_WIDTH / 2 - 1.35) {
        state.playerX = ROAD_WIDTH / 2 - 1.35;
        if (state.icBlockWarnCooldown <= 0) {
          state.icBlockWarnCooldown = 2.0;
          showToast('🚌 광역버스 정류장은 AI 광역버스 전용 구역입니다!', 2000);
        }
      }
      state.playerX = Math.max(leftBoundary, Math.min(rightBoundary, state.playerX));

      // 도로교통법: 좌측 노란색 실선(중앙선) 침범 감지 및 과태료/범칙금 단속
      if (state.yellowLineCooldown > 0) state.yellowLineCooldown = Math.max(0, state.yellowLineCooldown - rawDt);
      if (state.yellowLineWarnCooldown > 0) state.yellowLineWarnCooldown = Math.max(0, state.yellowLineWarnCooldown - rawDt);
      if (!state.duel.active && state.crashTimer <= 0 && !state.pausedByModal && state.speed > 20) {
        if (state.playerX < -7.18 && state.yellowLineCooldown <= 0) {
          const nearbyPolice = state.aiCars.some((a) => a.isPolice && Math.abs(a.z) < 65);
          sound3d.playShutter();
          state.flashAlpha = 0.85;
          const activeRoute = bridge?.getRoute?.();
          const distKm = bridge ? Math.floor(bridge.getDistance()) : 0;
          EnforcementController.openNotice(
            nearbyPolice ? 'yellow_police' : 'yellow_cctv',
            state.speed,
            state.speedLimit,
            `${activeRoute ? activeRoute.title : '고속도로'} (${distKm}km 좌측 황색실선)`
          );
        } else if (state.playerX < -6.72 && state.yellowLineWarnCooldown <= 0) {
          state.yellowLineWarnCooldown = 3.2;
          showToast('⚠️ 좌측 노란색 실선(중앙선) 접근! 넘어가면 과태료 7만원 / 범칙금 6만원 부과', 2100);
        }
      }
    }

    function updatePlayerCarVisuals(dt, rawDt, elapsed, keys) {
      const speedNorm = Math.max(0, Math.min(1, state.speed / Math.max(200, state.maxSpeed)));
      const isNeutral = GearController.isNeutral();

      if (isNeutral) {
        state.gear = 0;
        const revBounce = keys.up ? Math.sin(elapsed * 38) * 180 : 0;
        const targetRpm = keys.up ? (7550 + revBounce) : 900;
        state.rpm = THREE.MathUtils.damp(state.rpm, targetRpm, keys.up ? 11 : 6.5, rawDt);
        state.engineTemp = THREE.MathUtils.damp(state.engineTemp, 82 + (keys.up ? 8 : 0), 1.5, rawDt);
        state.turboBar = THREE.MathUtils.damp(state.turboBar, keys.up ? 0.55 : 0.0, 7, rawDt);
      } else {
        state.gear = Math.min(6, Math.max(1, Math.floor(speedNorm * 5.8) + 1));
        const gearBandProgress = Math.max(0, Math.min(1, (speedNorm - (state.gear - 1) / 6) * 6));
        const targetRpm = 1100 + gearBandProgress * 5800 + (state.boosting ? 1500 : 0);
        state.rpm = THREE.MathUtils.damp(state.rpm, Math.min(8500, targetRpm), 8, rawDt);
        state.engineTemp = THREE.MathUtils.damp(state.engineTemp, 84 + speedNorm * 14 + (state.boosting ? 10 : 0), 1.5, rawDt);
        state.turboBar = THREE.MathUtils.damp(state.turboBar, (keys.up ? 1.1 : 0.2) + (state.boosting ? 1.3 : 0), 6, rawDt);
      }

      const pRoot = state.playerCarRoot;
      if (!pRoot) return speedNorm;

      pRoot.position.set(state.playerX, 0, 0);
      pRoot.rotation.y = state.crashTimer > 0 ? state.crashSpinY : -state.steerAngle * 0.085;
      pRoot.rotation.z = state.crashTimer > 0 ? state.crashTiltZ : state.steerAngle * 0.045;
      pRoot.visible = state.invulnTimer <= 0 || Math.floor(elapsed * 14) % 2 === 0;

      const ud = pRoot.userData;
      const wheelSpin = (state.speed / 3.6) * dt * 2.4;
      ud.wheels?.forEach((w) => { w.rotation.x -= wheelSpin; });
      if (ud.tailLightMat) ud.tailLightMat.emissiveIntensity = keys.down ? 3.8 : 1.15;
      const blinkPhase = Math.floor(elapsed * 6.5);
      const blinkOn = (blinkPhase % 2 === 0);
      const leftSig = state.blinkerMode === 'left' || state.blinkerMode === 'hazard' || keys.left;
      const rightSig = state.blinkerMode === 'right' || state.blinkerMode === 'hazard' || keys.right;
      if (ud.leftBlinkMat) ud.leftBlinkMat.emissiveIntensity = (leftSig && blinkOn) ? 3.4 : 0.0;
      if (ud.rightBlinkMat) ud.rightBlinkMat.emissiveIntensity = (rightSig && blinkOn) ? 3.4 : 0.0;

      // 수동 깜빡이/비상등 점멸 릴레이 사운드 + HUD 화살표 깜빡임
      if (state.blinkerMode !== 'off' && blinkPhase !== state.lastBlinkerTickPhase) {
        state.lastBlinkerTickPhase = blinkPhase;
        sound3d.playBlinkerTick(blinkOn);
      }
      const bLeftEl = document.getElementById('hudBlinkerLeft');
      const bRightEl = document.getElementById('hudBlinkerRight');
      if (bLeftEl) bLeftEl.style.opacity = (leftSig && blinkOn) ? '1' : '0.18';
      if (bRightEl) bRightEl.style.opacity = (rightSig && blinkOn) ? '1' : '0.18';
      if (ud.sirenRedMesh && ud.sirenBlueMesh) {
        const flip = Math.floor(elapsed * 10) % 2 === 0;
        ud.sirenRedMesh.material.emissiveIntensity = flip ? 3.8 : 0.2;
        ud.sirenBlueMesh.material.emissiveIntensity = flip ? 0.2 : 3.8;
      }
      if (ud.steeringWheelGroup) ud.steeringWheelGroup.rotation.z = THREE.MathUtils.damp(ud.steeringWheelGroup.rotation.z, -state.steerAngle * 0.72, 10, rawDt);
      if (ud.shiftLever) {
        const targetShiftX = isNeutral ? -0.26 : (0.04 + (state.gear - 1) * 0.065);
        ud.shiftLever.rotation.x = THREE.MathUtils.damp(ud.shiftLever.rotation.x, targetShiftX, 12, rawDt);
      }
      const pistonFreq = (state.rpm / 60) * 0.45;
      ud.pistons?.forEach((p) => { p.mesh.position.y = 0.24 + Math.sin(elapsed * pistonFreq + p.phase) * 0.065; });
      if (ud.pulleyMesh) ud.pulleyMesh.rotation.z += rawDt * (state.rpm * 0.008);
      if (ud.engineGroup?.userData?.turboMat) ud.engineGroup.userData.turboMat.emissiveIntensity = 0.4 + state.turboBar * 1.1;

      ud.boosterFlames?.forEach((f) => {
        f.visible = state.boosting;
        if (state.boosting) {
          f.material.uniforms.uTime.value = elapsed;
          f.material.uniforms.uIntensity.value = 1.25;
          f.scale.set(1, 1, 0.9 + Math.sin(elapsed * 42) * 0.25);
        }
      });
      boosterLight.position.set(state.playerX, 0.7, 3.2);
      boosterLight.intensity = state.boosting ? 110 : 0;
      return speedNorm;
    }

    function pickSafeLandmarkZ(nearZ, farZ, otherZs, minGap = 185) {
      const span = Math.max(40, nearZ - farZ);
      for (let k = 0; k < 24; k++) {
        const cand = nearZ - Math.random() * span;
        if (otherZs.every((oz) => Math.abs(cand - oz) >= minGap)) return cand;
      }
      const farthest = otherZs.reduce((m, v) => Math.min(m, v), nearZ);
      return Math.min(nearZ, farthest - minGap);
    }

    function updateRoadsideLandmarks(moveZ, elapsed, route, distNow, dt = 0.016, isSeaBridge = false) {
      const getRightZs = (excludeKey) => [
        ['icExit', state.icExit], ['icEntry', state.icEntry], ['gasStation', state.gasStation],
        ['wideBusStop', state.wideBusStop], ['evStation', state.evStation], ['restArea', state.restArea],
        ['tunnel', state.tunnel]
      ].filter(([k, obj]) => k !== excludeKey && obj.active).map(([, obj]) => obj.z);

      const getLeftZs = (excludeKey) => [
        ['oppIcExit', state.oppIcExit], ['oppIcEntry', state.oppIcEntry], ['oppGasStation', state.oppGasStation],
        ['oppWideBusStop', state.oppWideBusStop], ['oppEvStation', state.oppEvStation], ['oppRestArea', state.oppRestArea],
        ['tunnel', state.tunnel]
      ].filter(([k, obj]) => k !== excludeKey && obj.active).map(([, obj]) => obj.z);

      // 0) 특정 지역 노선 전용 3D 고속도로 터널 업데이트
      if (state.tunnel.active && world.tunnelGroup) {
        state.tunnel.z += moveZ;
        world.tunnelGroup.position.z = state.tunnel.z;
        world.tunnelGroup.visible = !isSeaBridge;
        state.tunnel.inTunnel = !isSeaBridge && Math.abs(state.tunnel.z) < 92;
        if (state.tunnel.inTunnel && !state.tunnel.enteredToastDone) {
          state.tunnel.enteredToastDone = true;
          showToast(`🚇 [${state.tunnel.name}] 진입 · 전조등 자동 점등 · 차로변경 주의!`, 2800);
          world.vmsDisplay?.redraw(`🚇 ${state.tunnel.name} 구간`, '전조등 점등 · 차로변경 금지 · 안전거리 유지', '터널 통과', route?.roadName || route?.title || '고속도로');
        }
        if (state.tunnel.z > 170) {
          const allOtherZs = [...getRightZs('tunnel'), ...getLeftZs('tunnel')];
          state.tunnel.z = pickSafeLandmarkZ(-580, -900, allOtherZs, 235);
          state.tunnel.enteredToastDone = false;
          world.tunnelGroup.position.z = state.tunnel.z;
        }
      } else {
        state.tunnel.inTunnel = false;
      }

      // 1) 야생동물 보호구역(제한속도 45km/h) & 실제 3D 고라니·멧돼지 횡단 처리 (야생동물 다발 지역만)
      const habitatNow = isWildlifeHabitat(route, distNow, isSeaBridge);
      if (habitatNow) {
        if (!state.wildlifeZone.active) {
          state.wildlifeZone.active = true;
          state.wildlifeZone.signZ = -210;
          state.wildlifeZone.warned = false;
          world.wildlifeSignGroup.position.set(0, 0, -210);
          world.wildlifeSignGroup.visible = true;
        }
        state.wildlifeZone.signZ += moveZ;
        world.wildlifeSignGroup.position.z = state.wildlifeZone.signZ;
        if (world.wildlifeSignBeaconMat) {
          world.wildlifeSignBeaconMat.emissiveIntensity = (Math.floor(elapsed * 6) % 2 === 0) ? 3.8 : 0.4;
        }
        state.wildlifeZone.inZone = state.wildlifeZone.signZ > -170 && state.wildlifeZone.signZ < 110;
        if (state.wildlifeZone.inZone && !state.wildlifeZone.warned) {
          state.wildlifeZone.warned = true;
          showToast('🦌 야생동물 보호구역 진입! 제한속도 45km/h · 고라니/멧돼지 횡단 주의!', 3200);
          world.vmsDisplay?.redraw('🦌 야생동물 보호구역 · 제한속도 45km/h', '고라니·멧돼지 출현 다발 지역 · 45km/h 서행', '보호구역 45', route?.roadName || route?.title || '고속도로');
        }
        if (state.wildlifeZone.signZ > 125) {
          state.wildlifeZone.signZ = -320 - Math.random() * 140;
          state.wildlifeZone.warned = false;
        }

        // 야생동물 보호구역 내 3D 고라니·멧돼지 실제 도로 횡단 스폰
        state.wildlifeZone.spawnCooldown = Math.max(0, state.wildlifeZone.spawnCooldown - dt);
        if (state.wildlifeZone.inZone && state.wildlifeZone.spawnCooldown <= 0 && world.wildlifePool) {
          const idleAnimal = world.wildlifePool.find((a) => !a.active);
          if (idleAnimal) {
            state.wildlifeZone.spawnCooldown = 2.6 + Math.random() * 2.4;
            idleAnimal.active = true;
            idleAnimal.dir = Math.random() < 0.5 ? -1 : 1;
            idleAnimal.x = idleAnimal.dir < 0 ? (ROAD_WIDTH / 2 + 2.8) : (-ROAD_WIDTH / 2 - 1.2);
            idleAnimal.z = -72 - Math.random() * 75;
            idleAnimal.crossSpeed = idleAnimal.species === 'deer' ? (8.2 + Math.random() * 2.8) : (6.8 + Math.random() * 2.4);
            idleAnimal.mesh.visible = true;
            idleAnimal.mesh.position.set(idleAnimal.x, 0, idleAnimal.z);
            idleAnimal.mesh.rotation.y = idleAnimal.dir < 0 ? Math.PI / 2 : -Math.PI / 2;
          }
        }
      } else {
        state.wildlifeZone.inZone = false;
        if (state.wildlifeZone.active) {
          state.wildlifeZone.signZ += moveZ;
          world.wildlifeSignGroup.position.z = state.wildlifeZone.signZ;
          if (state.wildlifeZone.signZ > 55) {
            state.wildlifeZone.active = false;
            world.wildlifeSignGroup.visible = false;
          }
        }
      }

      // 활성 3D 야생동물 달리기 애니메이션 + 플레이어 충돌 사고 처리
      if (world.wildlifePool) {
        for (let wi = 0; wi < world.wildlifePool.length; wi++) {
          const an = world.wildlifePool[wi];
          if (!an.active) continue;
          an.z += moveZ;
          an.x += an.dir * an.crossSpeed * dt;
          const hopY = Math.abs(Math.sin(elapsed * 11 + an.phase)) * (an.species === 'deer' ? 0.34 : 0.16);
          an.mesh.position.set(an.x, hopY, an.z);
          an.mesh.rotation.y = an.dir < 0 ? Math.PI / 2 : -Math.PI / 2;
          const legs = an.mesh.userData?.legs;
          if (legs && legs.length === 4) {
            const swing = Math.sin(elapsed * 14 + an.phase) * 0.68;
            legs[0].rotation.x = swing;
            legs[3].rotation.x = swing;
            legs[1].rotation.x = -swing;
            legs[2].rotation.x = -swing;
          }
          // 플레이어 차량에 야생동물이 치일 시 사고 발생 처리!
          if (
            state.crashTimer <= 0 &&
            state.invulnTimer <= 0 &&
            Math.abs(an.z) < 2.85 &&
            Math.abs(an.x - state.playerX) < 1.95
          ) {
            an.active = false;
            an.mesh.visible = false;
            CrashController.trigger(
              an.species === 'deer'
                ? '🦌 야생동물 보호구역에서 도로를 건너던 고라니와 충돌 사고가 발생했습니다!'
                : '🐗 야생동물 보호구역에서 도로를 건너던 멧돼지와 충돌 사고가 발생했습니다!'
            );
            continue;
          }
          if (an.x < -ROAD_WIDTH / 2 - 4.5 || an.x > ROAD_WIDTH / 2 + 6.0 || an.z > 28) {
            an.active = false;
            an.mesh.visible = false;
          }
        }
      }

      // 2) 3D 고속도로 대형 LED 안내전광판 표지판(VMS) 업데이트
      if (state.vmsGantry.active) {
        state.vmsGantry.z += moveZ;
        world.vmsGantryGroup.position.z = state.vmsGantry.z;
        const vmsLedOn = Math.floor(elapsed * 4.5) % 2 === 0;
        world.vmsLeds?.forEach((m) => { m.emissiveIntensity = vmsLedOn ? 3.4 : 0.35; });
        if (state.vmsGantry.z > 45) {
          state.vmsGantry.z = -310 - Math.random() * 140;
          const roadName = route?.roadName || route?.title || '전국 고속도로';
          const liveVms = global.__HIGHWAY_VMS_CURRENT__;
          if (state.wildlifeZone.inZone) {
            world.vmsDisplay?.redraw('🦌 야생동물 보호구역 · 제한 45km/h', '고라니·멧돼지 횡단 주의 · 감속 운행', '보호구역 45', roadName);
          } else if (liveVms) {
            world.vmsDisplay?.redraw(liveVms.title, liveVms.detail, liveVms.state, roadName);
          } else {
            world.vmsDisplay?.redraw(state.vmsGantry.title, state.vmsGantry.detail, state.vmsGantry.stateLabel, roadName);
          }
        }
      }

      // 3) 각 지역 맞춤 3D 랜드마크 업데이트 (고속도로 입구/출구/시설 구간 절대 제외!)
      if (state.regionalLandmark.active) {
        state.regionalLandmark.z += moveZ;
        world.regionalLandmarkGroup.position.z = state.regionalLandmark.z;
        if (world.gangwonFerrisWheel && state.regionalLandmark.key === 'gangwon') {
          world.gangwonFerrisWheel.rotation.x += dt * 0.45;
        }
        const nearRightFacility = [state.icExit, state.icEntry, state.gasStation, state.wideBusStop, state.evStation, state.restArea]
          .some((f) => f.active && Math.abs(state.regionalLandmark.z - f.z) < 135);
        const nearTunnelLm = state.tunnel.active && Math.abs(state.regionalLandmark.z - state.tunnel.z) < 170;
        world.regionalLandmarkGroup.visible = !isSeaBridge && !nearRightFacility && !nearTunnelLm;

        if (state.regionalLandmark.z > 95) {
          const nextKey = resolveRegionalLandmarkKey(route, distNow);
          state.regionalLandmark.key = nextKey;
          state.regionalLandmark.z = pickSafeLandmarkZ(-360, -680, getRightZs('landmark'), 195);
          Object.entries(world.landmarksByKey || {}).forEach(([k, grp]) => { grp.visible = (k === nextKey); });
          world.regionalLandmarkGroup.position.z = state.regionalLandmark.z;
        }
      }

      let desiredLimit = CONFIG.SPEED_LIMITS.DEFAULT;
      if (state.wildlifeZone.inZone) desiredLimit = CONFIG.SPEED_LIMITS.WILDLIFE;
      else if (state.construction.active && Math.abs(state.construction.z) < 75) desiredLimit = CONFIG.SPEED_LIMITS.CONSTRUCTION;
      else if (state.aiCrashSite.active && Math.abs(state.aiCrashSite.z) < 55) desiredLimit = CONFIG.SPEED_LIMITS.CRASH_SITE;
      else if (state.currentZone === 'apartment') desiredLimit = CONFIG.SPEED_LIMITS.APARTMENT;
      else if (state.currentZone === 'rural') desiredLimit = CONFIG.SPEED_LIMITS.RURAL;
      else if (state.currentZone === 'nature') desiredLimit = CONFIG.SPEED_LIMITS.NATURE;
      state.speedLimit = desiredLimit;

      if (state.speedSign.active) {
        state.speedSign.z += moveZ;
        world.speedLimitSignGroup.position.z = state.speedSign.z;
        if (state.speedSign.z > 25) {
          state.speedSign.z = -300 - Math.random() * 140;
          state.speedSign.limit = desiredLimit;
          world.slDiscMat.map = textures.getSpeedSignTexture(desiredLimit);
          world.slDiscMat.needsUpdate = true;
        }
      }

      if (state.construction.active) {
        state.construction.z += moveZ;
        world.constructionGroup.scale.x = state.construction.lane === 3 ? -1 : 1;
        world.constructionGroup.position.set(LANE_X[state.construction.lane], 0, state.construction.z);
        if (state.crashTimer <= 0 && state.invulnTimer <= 0 && Math.abs(state.construction.z) < 27 && Math.abs(state.playerX - LANE_X[state.construction.lane]) < 2.25) {
          CrashController.trigger('도로 공사 방호벽과 충돌했습니다!');
        }
        if (state.construction.z > 65) {
          state.construction.z = -520 - Math.random() * 220;
          state.construction.lane = Math.random() < 0.5 ? 0 : 3;
        }
      }

      if (state.icExit.active) {
        state.icExit.z += moveZ;
        world.icExitGroup.position.z = state.icExit.z;
        if (state.icExit.z > 65) {
          const nextCity = getNextRouteCityName();
          state.icExit.cityName = nextCity;
          state.icExit.z = pickSafeLandmarkZ(-460, -760, getRightZs('icExit'), 190);
          world.icSignMat.map = textures.getICSignTexture(nextCity);
          world.icSignMat.needsUpdate = true;
        }
      }

      if (state.icEntry.active) {
        state.icEntry.z += moveZ;
        world.icEntryGroup.position.z = state.icEntry.z;
        if (state.icEntry.z > 65) {
          const nextEntryCity = getNextRouteCityName();
          state.icEntry.cityName = nextEntryCity;
          state.icEntry.z = pickSafeLandmarkZ(-420, -720, getRightZs('icEntry'), 190);
          state.icEntry.spawnCooldown = 0.7;
          world.icEntrySignMat.map = textures.getICEntrySignTexture(nextEntryCity);
          world.icEntrySignMat.needsUpdate = true;
        }
      }

      // 각 지역 진입 시 "지금부터는 ○○ 지역입니다" 대형 3D 표지판 스폰 및 통과 알림
      if (route && Array.isArray(route.waypoints) && route.waypoints.length > 0) {
        let wpIdx = 0;
        for (let wi = 0; wi < route.waypoints.length; wi++) {
          if (distNow >= route.waypoints[wi].dist) wpIdx = wi;
        }
        if (wpIdx !== state.regionWelcome.lastAnnouncedWpIdx) {
          state.regionWelcome.lastAnnouncedWpIdx = wpIdx;
          const regName = route.waypoints[wpIdx]?.name || '고속도로';
          state.regionWelcome.regionName = regName;
          state.regionWelcome.z = -240;
          state.regionWelcome.active = true;
          state.regionWelcome.passed = false;
          world.regionSignMat.map = textures.getRegionWelcomeSignTexture(regName);
          world.regionSignMat.needsUpdate = true;
          world.regionWelcomeGroup.position.set(0, 0, -240);
          world.regionWelcomeGroup.visible = true;
        }
      }
      if (state.regionWelcome.active) {
        const prevRwZ = state.regionWelcome.z;
        state.regionWelcome.z += moveZ;
        world.regionWelcomeGroup.position.z = state.regionWelcome.z;
        if (prevRwZ < 0 && state.regionWelcome.z >= 0 && !state.regionWelcome.passed) {
          state.regionWelcome.passed = true;
          const cleanName = String(state.regionWelcome.regionName || '').replace(/IC$/i, '').trim() || '고속도로';
          showToast(`📍 지금부터는 [${cleanName}] 지역입니다! 안전운전 하세요.`, 2800);
        }
        if (state.regionWelcome.z > 55) {
          state.regionWelcome.active = false;
          world.regionWelcomeGroup.visible = false;
        }
      }

      if (state.gasStation.active) {
        state.gasStation.z += moveZ;
        world.gasStationGroup.position.z = state.gasStation.z;
        if (state.gasStation.z > 75 && !state.gasStation.playerRefueling) {
          state.gasStation.z = pickSafeLandmarkZ(-580, -900, getRightZs('gasStation'), 190);
          state.gasStation.aiInBay = null;
        }
      }

      if (state.wideBusStop.active) {
        state.wideBusStop.z += moveZ;
        world.wideBusStopGroup.position.z = state.wideBusStop.z;
        if (state.wideBusStop.z > 75) {
          state.wideBusStop.z = pickSafeLandmarkZ(-620, -960, getRightZs('wideBusStop'), 190);
          state.wideBusStop.busInBay = null;
        }
      }

      if (state.evStation.active) {
        state.evStation.z += moveZ;
        world.evStationGroup.position.z = state.evStation.z;
        if (state.evStation.z > 75 && !state.evStation.playerCharging) {
          state.evStation.z = pickSafeLandmarkZ(-740, -1080, getRightZs('evStation'), 190);
        }
      }

      if (state.restArea.active) {
        state.restArea.z += moveZ;
        world.restAreaGroup.position.z = state.restArea.z;
        if (state.restArea.z > 95 && !state.restArea.playerResting) {
          state.restArea.z = pickSafeLandmarkZ(-960, -1340, getRightZs('restArea'), 210);
          state.restArea.visited = false;
        }
      }

      if (state.cctv.active) {
        const prevZ = state.cctv.z;
        state.cctv.z += moveZ;
        world.cctvGantryGroup.position.z = state.cctv.z;
        const ledOn = Math.floor(elapsed * 6) % 2 === 0;
        world.cctvLeds.forEach((m) => { m.emissiveIntensity = ledOn ? 3.2 : 0.4; });

        if (prevZ < 0 && state.cctv.z >= 0 && !state.cctv.triggered) {
          state.cctv.triggered = true;
          if (state.speed > state.cctv.limit + 5 && !state.duel.active) {
            sound3d.playShutter();
            state.flashAlpha = 1.0;
            const fl = document.getElementById('cctvFlashOverlay');
            if (fl) { fl.style.opacity = '0.92'; setTimeout(() => { fl.style.opacity = '0'; }, 180); }
            EnforcementController.openNotice('cctv', state.speed, state.cctv.limit, `${route ? route.title : '경부고속도로'} (${Math.floor(distNow)}km 지점)`);
          } else {
            showToast(`📷 경찰 CCTV 안전속도 통과! (${Math.round(state.speed)} / ${state.cctv.limit} km/h)`, 1800);
          }
        }
        if (state.cctv.z > 55) {
          state.cctv.z = -380 - Math.random() * 190;
          state.cctv.triggered = false;
          state.cctv.limit = state.speedLimit;
          world.cctvSpeedSignMat.map = textures.getSpeedSignTexture(state.cctv.limit);
          world.cctvSpeedSignMat.needsUpdate = true;
        }
      }

      if (state.aiCrashSite.active) {
        state.aiCrashSite.z += moveZ;
        world.aiCrashSceneGroup.position.set(LANE_X[state.aiCrashSite.lane], 0, state.aiCrashSite.z);
        world.crashFire.scale.set(1 + Math.sin(elapsed * 26) * 0.22, 1 + Math.cos(elapsed * 22) * 0.28, 1);
        world.crashSmoke.position.y = 2.6 + ((elapsed * 1.8) % 2.5);
        const cpUd = world.crashPolice?.userData;
        if (cpUd?.sirenRedMesh && cpUd?.sirenBlueMesh) {
          const flip = Math.floor(elapsed * 9) % 2 === 0;
          cpUd.sirenRedMesh.material.emissiveIntensity = flip ? 3.8 : 0.15;
          cpUd.sirenBlueMesh.material.emissiveIntensity = flip ? 0.15 : 3.8;
        }
        if (state.crashTimer <= 0 && state.invulnTimer <= 0 && Math.abs(state.aiCrashSite.z) < 11 && Math.abs(state.playerX - LANE_X[state.aiCrashSite.lane]) < 2.2) {
          CrashController.trigger('전방 추돌 사고 현장 차량과 2차 충돌했습니다!');
        }
        if (state.aiCrashSite.z > 65) {
          state.aiCrashSite.z = -620 - Math.random() * 260;
          state.aiCrashSite.lane = Math.random() < 0.5 ? 0 : 1;
        }
      }

      // 반대편(맞은편 4차선) 대칭 시설 업데이트 & 리스폰 (본선과 완전 동일)
      if (state.oppSpeedSign.active) {
        state.oppSpeedSign.z += moveZ;
        world.oppSpeedLimitSignGroup.position.z = state.oppSpeedSign.z;
        if (state.oppSpeedSign.z > 25) {
          state.oppSpeedSign.z = -310 - Math.random() * 140;
          state.oppSpeedSign.limit = desiredLimit;
          world.oppSlDiscMat.map = textures.getSpeedSignTexture(desiredLimit);
          world.oppSlDiscMat.needsUpdate = true;
        }
      }
      if (state.oppIcExit.active) {
        state.oppIcExit.z += moveZ;
        world.oppIcExitGroup.position.z = state.oppIcExit.z;
        if (state.oppIcExit.z > 65) {
          const nextCity = getNextRouteCityName();
          state.oppIcExit.cityName = nextCity;
          state.oppIcExit.z = pickSafeLandmarkZ(-480, -780, getLeftZs('oppIcExit'), 190);
          world.oppIcSignMat.map = textures.getICSignTexture(nextCity);
          world.oppIcSignMat.needsUpdate = true;
        }
      }
      if (state.oppIcEntry.active) {
        state.oppIcEntry.z += moveZ;
        world.oppIcEntryGroup.position.z = state.oppIcEntry.z;
        if (state.oppIcEntry.z > 65) {
          const nextEntryCity = getNextRouteCityName();
          state.oppIcEntry.cityName = nextEntryCity;
          state.oppIcEntry.z = pickSafeLandmarkZ(-430, -740, getLeftZs('oppIcEntry'), 190);
          state.oppIcEntry.spawnCooldown = 0.7;
          world.oppIcEntrySignMat.map = textures.getICEntrySignTexture(nextEntryCity);
          world.oppIcEntrySignMat.needsUpdate = true;
        }
      }
      if (state.regionWelcome.active) {
        if (state.oppRegionWelcome.regionName !== state.regionWelcome.regionName) {
          state.oppRegionWelcome.regionName = state.regionWelcome.regionName;
          world.oppRegionSignMat.map = textures.getRegionWelcomeSignTexture(state.regionWelcome.regionName);
          world.oppRegionSignMat.needsUpdate = true;
        }
        state.oppRegionWelcome.active = true;
        state.oppRegionWelcome.z = state.regionWelcome.z;
        world.oppRegionWelcomeGroup.position.set(OPP_CENTER_X, 0, state.regionWelcome.z);
        world.oppRegionWelcomeGroup.visible = true;
      } else {
        state.oppRegionWelcome.active = false;
        world.oppRegionWelcomeGroup.visible = false;
      }
      if (state.oppGasStation.active) {
        state.oppGasStation.z += moveZ;
        world.oppGasStationGroup.position.z = state.oppGasStation.z;
        if (state.oppGasStation.z > 75) {
          state.oppGasStation.z = pickSafeLandmarkZ(-600, -920, getLeftZs('oppGasStation'), 190);
          state.oppGasStation.aiInBay = null;
        }
      }
      if (state.oppWideBusStop.active) {
        state.oppWideBusStop.z += moveZ;
        world.oppWideBusStopGroup.position.z = state.oppWideBusStop.z;
        if (state.oppWideBusStop.z > 75) {
          state.oppWideBusStop.z = pickSafeLandmarkZ(-640, -960, getLeftZs('oppWideBusStop'), 190);
          state.oppWideBusStop.busInBay = null;
        }
      }
      if (state.oppEvStation.active) {
        state.oppEvStation.z += moveZ;
        world.oppEvStationGroup.position.z = state.oppEvStation.z;
        if (state.oppEvStation.z > 75) {
          state.oppEvStation.z = pickSafeLandmarkZ(-780, -1120, getLeftZs('oppEvStation'), 190);
        }
      }
      if (state.oppRestArea.active) {
        state.oppRestArea.z += moveZ;
        world.oppRestAreaGroup.position.z = state.oppRestArea.z;
        if (state.oppRestArea.z > 95) {
          state.oppRestArea.z = pickSafeLandmarkZ(-1020, -1380, getLeftZs('oppRestArea'), 210);
        }
      }
      if (state.oppCctv.active) {
        state.oppCctv.z += moveZ;
        world.oppCctvGantryGroup.position.z = state.oppCctv.z;
        const oppLedOn = Math.floor(elapsed * 6) % 2 === 0;
        world.oppCctvLeds.forEach((m) => { m.emissiveIntensity = oppLedOn ? 3.2 : 0.4; });
        if (state.oppCctv.z > 55) {
          state.oppCctv.z = -390 - Math.random() * 190;
          state.oppCctv.limit = state.speedLimit;
          world.oppCctvSpeedSignMat.map = textures.getSpeedSignTexture(state.oppCctv.limit);
          world.oppCctvSpeedSignMat.needsUpdate = true;
        }
      }
    }

    function animate() {
      try {
        _animateStep();
      } catch (err) {
        console.warn('[Highway3D] frame recovery:', err);
      }
    }

    function _animateStep() {
      if (webglContextLost) return;
      timer.update();
      const rawDt = Math.min(timer.getDelta(), 0.06);
      const elapsed = timer.getElapsed();

      showroom.update(rawDt, elapsed);
      if (global.__HIGHWAY_VIEW_MODE__ === '2d') {
        sound3d.updateContinuous(false, 800, false, false, false, elapsed);
        return;
      }

      state.frameCount++;
      state.fpsAccum += rawDt;
      if (state.fpsAccum >= 0.5) {
        state.fps = Math.round(state.frameCount / state.fpsAccum);
        state.frameCount = 0;
        state.fpsAccum = 0;
        const perfEl = document.getElementById('perf3dBadge');
        if (perfEl) perfEl.textContent = `3D WebGL · ${state.fps} FPS · ${renderer.info.render.calls} draws`;
      }

      const baseBloomStrength = updateWeatherAndEnvironment(rawDt, elapsed);
      world.excavatorMixer.update(rawDt);
      updateSkyTraffic(rawDt, elapsed);

      const bridge = global.HighwayBridge;
      const route = bridge ? bridge.getRoute() : null;
      const distNow = bridge ? bridge.getDistance() : 0;
      const isSeaBridge = Boolean(route && route.isSeaBridge && distNow >= (route.seaBridgeStartDist || 410));
      world.oceanRightMesh.visible = isSeaBridge;
      world.rightTerrain.visible = !isSeaBridge;
      world.leftTerrain.visible = !isSeaBridge && state.currentZone !== 'coastal';

      if (!state.active) {
        if (route?.weather && state.weather.id !== route.weather) {
          DriveWeatherController.setWeather(route.weather, true);
        }
        sound3d.updateContinuous(false, 800, false, false, false, elapsed);
        const idleMove = 22 * rawDt;
        state.scrollMeters += idleMove;
        world.oceanMat.uniforms.uScrollZ.value = state.scrollMeters;
        world.chunks.forEach((ch) => {
          ch.position.z += idleMove;
          if (ch.position.z > CHUNK_LEN * 1.2) ch.position.z -= NUM_CHUNKS * CHUNK_LEN;
        });
        const wpIdle = DriveWeatherController.getPreset();
        const idleVisibleClouds = Math.max(4, Math.floor(world.cloudData.length * wpIdle.cloudRatio));
        for (let i = 0; i < world.cloudData.length; i++) {
          const c = world.cloudData[i];
          c.z += idleMove * 0.14;
          if (c.z > 80) c.z -= 840;
          if (i < idleVisibleClouds) {
            world.cloudDummy.position.set(c.x, c.y, c.z);
            world.cloudDummy.scale.set(c.sx * wpIdle.cloudScale, c.sy * wpIdle.cloudScale, c.sz * wpIdle.cloudScale);
          } else {
            world.cloudDummy.position.set(0, -500, 0);
            world.cloudDummy.scale.setScalar(0.0001);
          }
          world.cloudDummy.updateMatrix();
          world.cloudsMesh.setMatrixAt(i, world.cloudDummy.matrix);
        }
        world.cloudsMesh.instanceMatrix.needsUpdate = true;
        OppositeTrafficController.update(rawDt, elapsed, 22);
        updateCinemaVfx(rawDt, idleMove, 0.3, elapsed);
        bloomPass.strength = baseBloomStrength;
        impactPass.uniforms.uTime.value = elapsed;
        impactPass.uniforms.uSpeedGlow.value = 0;
        impactPass.uniforms.uShockwave.value = 0;
        camera.position.set(Math.sin(elapsed * 0.25) * 4.5, 5.2, 12.5);
        camera.lookAt(0, 1.4, -35);
        composer.render();
        return;
      }

      if (state.active) {
        // 주행 중 메인화면(startOverlay)이 예기치 않게 노출되는 현상 원천 차단
        const startOv = document.getElementById('startOverlay');
        if (startOv && !startOv.classList.contains('hidden')) startOv.classList.add('hidden');
      }

      if (state.manualPaused) {
        sound3d.updateContinuous(false, 900, false, false, false, elapsed);
        composer.render();
        return;
      }

      if (state.pausedByModal) {
        sound3d.updateContinuous(false, 900, false, false, false, elapsed);
        impactPass.uniforms.uFlash.value = Math.max(0, impactPass.uniforms.uFlash.value - rawDt * 2.5);
        composer.render();
        return;
      }

      if (state.hitstopTimer > 0) {
        state.hitstopTimer -= rawDt;
        composer.render();
        return;
      }

      const dt = state.crashTimer > 0 ? rawDt * 0.42 : rawDt;
      const keys = bridge ? bridge.getKeys() : {};

      if (state.crashTimer > 0) {
        if (CrashController.update(rawDt, elapsed)) return;
      } else {
        updatePlayerPhysics(dt, rawDt, keys, bridge);
      }

      if (state.invulnTimer > 0) state.invulnTimer = Math.max(0, state.invulnTimer - rawDt);
      if (state.armorCooldown > 0) state.armorCooldown = Math.max(0, state.armorCooldown - rawDt);

      const speedNorm = updatePlayerCarVisuals(dt, rawDt, elapsed, keys);

      const speedMps = (state.speed / 3.6) * 1.15;
      const moveZ = speedMps * dt;
      state.scrollMeters += moveZ;
      world.oceanMat.uniforms.uScrollZ.value = state.scrollMeters;

      const kmGained = (state.speed / 3600) * dt * 28;
      if (bridge) {
        bridge.setSpeed(state.speed);
        if (!state.duel.active) bridge.addDistance(kmGained);
        if (!state.gasStation.playerRefueling && !state.evStation.playerCharging && !state.restArea.playerResting) {
          const rangeKm = state.playerCarSpec.rangeKm || 1800;
          const isNeutral = GearController.isNeutral();
          const fuelBurn = isNeutral
            ? (kmGained * (100 / rangeKm) * 0.15 + (keys.up ? 0.18 : 0.025) * dt)
            : (kmGained * (100 / rangeKm) * (state.boosting ? 1.85 : 1.0));
          bridge.setFuel(bridge.getFuel() - fuelBurn);
          if (bridge.getFuel() <= 0) {
            state.active = false;
            document.getElementById('hud3dLayer')?.classList.add('hidden');
            bridge.triggerGameOver(state.playerCarSpec.isElectric ? '배터리가 모두 소모되었습니다! 주유소/충전소를 이용하세요.' : '연료가 모두 소모되었습니다! 도로 옆 주유소를 이용하세요.');
            return;
          }
        }
        if (!state.duel.active && route && bridge.getDistance() >= route.totalDist) {
          state.active = false;
          document.getElementById('hud3dLayer')?.classList.add('hidden');
          bridge.triggerVictory();
          return;
        }
      }

      const licenseMult = global.HighwayLicenseBonus?.getMultiplier?.(state.playerCarSpec.style) || 1.0;
      economy.earnByDistance(kmGained, state.speed, (state.playerCarSpec.moneyMult || 1.0) * licenseMult);
      global.HighwayIncomeSystems?.onDriveTick?.(kmGained, state.speed, state.speedLimit, rawDt);

      world.chunks.forEach((ch) => {
        ch.position.z += moveZ;
        if (ch.position.z > CHUNK_LEN * 1.15) {
          ch.position.z -= NUM_CHUNKS * CHUNK_LEN;
          state.zoneCycleIdx += 1;
          const nextZone = pickNextChunkZone(route, distNow, isSeaBridge, state.zoneCycleIdx);
          world.applyChunkZone(ch, nextZone, isSeaBridge);
        }
        // 나가는 출구(IC 출구) + 들어오는 입구(IC 입구) + 광역버스 정류장 + 주유소 + EV충전소 + 휴게소 구간:
        // 차로/시설만 깔끔히 설치하고 우측 아파트·빌딩·방음벽·시골·산 같은 모든 장애물 완전 제거!
        const cz = ch.position.z;
        const openRight =
          (state.icExit.active && Math.abs(cz - state.icExit.z) < CHUNK_LEN * 1.15) ||
          (state.icEntry.active && Math.abs(cz - state.icEntry.z) < CHUNK_LEN * 1.15) ||
          (state.wideBusStop.active && Math.abs(cz - state.wideBusStop.z) < CHUNK_LEN * 0.95) ||
          (state.gasStation.active && Math.abs(cz - state.gasStation.z) < CHUNK_LEN * 0.95) ||
          (state.evStation.active && Math.abs(cz - state.evStation.z) < CHUNK_LEN * 0.95) ||
          (state.restArea.active && Math.abs(cz - state.restArea.z) < CHUNK_LEN * 1.2);
        const landmarkClearRight =
          state.regionalLandmark.active &&
          Boolean(world.regionalLandmarkGroup?.visible) &&
          Math.abs(cz - state.regionalLandmark.z) < CHUNK_LEN * 0.62;
        const tunnelClear = state.tunnel.active && Math.abs(cz - state.tunnel.z) < 138;
        const clearRightScenery = openRight || landmarkClearRight || tunnelClear;
        const udCh = ch.userData;
        udCh.rightClearZone = openRight || tunnelClear;
        if (udCh.rightEdge) udCh.rightEdge.visible = !openRight;
        if (udCh.rightBarrier) udCh.rightBarrier.visible = !clearRightScenery && !isSeaBridge && udCh.zoneType === 'apartment';
        if (udCh.rightApt) udCh.rightApt.visible = !clearRightScenery && !isSeaBridge && udCh.zoneType === 'apartment';
        if (udCh.rightCity) udCh.rightCity.visible = !clearRightScenery && !isSeaBridge && (udCh.zoneType === 'city' || udCh.zoneType === 'coastal');
        if (udCh.rightRural) udCh.rightRural.visible = !clearRightScenery && !isSeaBridge && udCh.zoneType === 'rural';
        if (udCh.rightNature) udCh.rightNature.visible = !clearRightScenery && !isSeaBridge && udCh.zoneType === 'nature';
        if (udCh.roadsideTreesRight) udCh.roadsideTreesRight.visible = !clearRightScenery && !isSeaBridge;

        // 반대편 출구/입구/광역버스 정류장/주유소/EV충전소/휴게소 구간도 동일하게 좌측 외측 장애물 완전 제거!
        const openLeft =
          (state.oppIcExit.active && Math.abs(cz - state.oppIcExit.z) < CHUNK_LEN * 1.15) ||
          (state.oppIcEntry.active && Math.abs(cz - state.oppIcEntry.z) < CHUNK_LEN * 1.15) ||
          (state.oppWideBusStop.active && Math.abs(cz - state.oppWideBusStop.z) < CHUNK_LEN * 0.95) ||
          (state.oppGasStation.active && Math.abs(cz - state.oppGasStation.z) < CHUNK_LEN * 0.95) ||
          (state.oppEvStation.active && Math.abs(cz - state.oppEvStation.z) < CHUNK_LEN * 0.95) ||
          (state.oppRestArea.active && Math.abs(cz - state.oppRestArea.z) < CHUNK_LEN * 1.2);
        const clearLeftScenery = openLeft || tunnelClear;
        udCh.leftClearZone = clearLeftScenery;
        if (udCh.oppOuterEdge) udCh.oppOuterEdge.visible = !openLeft;
        if (udCh.leftBarrier) udCh.leftBarrier.visible = !clearLeftScenery && !isSeaBridge && udCh.zoneType === 'apartment';
        if (udCh.leftApt) udCh.leftApt.visible = !clearLeftScenery && !isSeaBridge && udCh.zoneType === 'apartment';
        if (udCh.leftCity) udCh.leftCity.visible = !clearLeftScenery && !isSeaBridge && udCh.zoneType === 'city';
        if (udCh.leftRural) udCh.leftRural.visible = !clearLeftScenery && !isSeaBridge && udCh.zoneType === 'rural';
        if (udCh.leftNature) udCh.leftNature.visible = !clearLeftScenery && !isSeaBridge && udCh.zoneType === 'nature';
        if (udCh.coastalProps) udCh.coastalProps.visible = !clearLeftScenery && (isSeaBridge || udCh.zoneType === 'coastal');
        if (udCh.roadsideTreesLeft) udCh.roadsideTreesLeft.visible = !clearLeftScenery && !isSeaBridge && udCh.zoneType !== 'coastal';
        if (ch.position.z > -CHUNK_LEN * 0.5 && ch.position.z <= CHUNK_LEN * 0.5) {
          state.currentZone = isSeaBridge ? 'coastal' : ch.userData.zoneType;
        }
      });

      const wpCloud = DriveWeatherController.getPreset();
      const visibleClouds = Math.max(4, Math.floor(world.cloudData.length * wpCloud.cloudRatio));
      for (let i = 0; i < world.cloudData.length; i++) {
        const c = world.cloudData[i];
        c.z += moveZ * 0.14;
        if (c.z > 80) c.z -= 840;
        if (i < visibleClouds) {
          world.cloudDummy.position.set(c.x, c.y, c.z);
          world.cloudDummy.scale.set(c.sx * wpCloud.cloudScale, c.sy * wpCloud.cloudScale, c.sz * wpCloud.cloudScale);
        } else {
          world.cloudDummy.position.set(0, -500, 0);
          world.cloudDummy.scale.setScalar(0.0001);
        }
        world.cloudDummy.updateMatrix();
        world.cloudsMesh.setMatrixAt(i, world.cloudDummy.matrix);
      }
      world.cloudsMesh.instanceMatrix.needsUpdate = true;

      updateRoadsideLandmarks(moveZ, elapsed, route, distNow, dt, isSeaBridge);
      TrafficAIController.update(dt, rawDt, elapsed, speedMps, moveZ, route);
      OppositeTrafficController.update(dt, elapsed, speedMps);
      if (DuelController.update(dt, elapsed, kmGained)) return;

      for (let i = 0; i < coinPool.length; i++) {
        const c = coinPool[i];
        if (!c.active) continue;
        c.z += moveZ;
        c.mesh.rotation.y += rawDt * 3.8;
        if (state.playerCarSpec.hasMagnet && Math.abs(c.z) < 28) c.x = THREE.MathUtils.damp(c.x, state.playerX, 7, dt);
        c.mesh.position.set(c.x, 1.0 + Math.sin(elapsed * 4 + i) * 0.16, c.z);
        if (Math.abs(c.z) < 2.8 && Math.abs(c.x - state.playerX) < 1.9) {
          const mult = bridge ? bridge.getRandomEventCoinMultiplier() : 1;
          const earned = Math.max(1, Math.round((1 + (state.playerCarSpec.coinBonus || 1)) * (state.playerCarSpec.coinMultiplier || 1) * mult));
          bridge?.addSessionCoins(earned);
          bridge?.playSfx('coin');
          spawnSparks(c.x, 1.0, c.z, 12, '#fde047', 6.5, 3.0);
          syncEconomyUI();
          c.z = -380 - Math.random() * 160;
          c.lane = Math.floor(Math.random() * 4);
          c.x = LANE_X[c.lane];
        } else if (c.z > 18) {
          c.z = -360 - Math.random() * 180;
          c.lane = Math.floor(Math.random() * 4);
          c.x = LANE_X[c.lane];
        }
      }

      updateCinemaVfx(rawDt, moveZ, speedNorm, elapsed);
      CameraRigController.update(rawDt, speedNorm);

      if (state.cameraMode === 'cockpit') {
        state.dashUpdateAccum += rawDt;
        if (state.dashUpdateAccum >= 0.10) {
          state.dashUpdateAccum = 0;
          const bPhaseOn = Math.floor(elapsed * 6.5) % 2 === 0;
          Car3DFactory.updateCockpitDashboard(state.playerCarRoot, {
            speed: state.speed,
            overSpeed: state.speed > state.speedLimit + 5,
            boosting: state.boosting,
            gear: GearController.isNeutral() ? 'N' : (state.boosting ? 'NOS' : `D${state.gear}`),
            rpm: state.rpm,
            laneNorm: THREE.MathUtils.clamp(state.playerX / 6.5, -1, 1),
            speedLimit: state.speedLimit,
            fuel: bridge ? bridge.getFuel() : 100,
            booster: state.booster,
            leftBlink: bPhaseOn && (state.blinkerMode === 'left' || state.blinkerMode === 'hazard' || Boolean(keys.left)),
            rightBlink: bPhaseOn && (state.blinkerMode === 'right' || state.blinkerMode === 'hazard' || Boolean(keys.right)),
            nightFactor: state.nightFactor,
            regionName: state.regionWelcome.regionName || getNearestWaypointName(route, distNow),
            zoneLabel: state.currentZone === 'apartment' ? '아파트·방음벽' : state.currentZone === 'coastal' ? '해안도로' : state.currentZone === 'rural' ? '시골·전원주택' : '고속도로'
          });
        }
      }

      impactPass.uniforms.uTime.value = elapsed;
      impactPass.uniforms.uChroma.value = THREE.MathUtils.damp(impactPass.uniforms.uChroma.value, state.boosting ? 0.92 : state.crashTimer > 0 ? 1.25 : 0.0, 8, rawDt);
      impactPass.uniforms.uShockwave.value = state.shockwave;
      const targetSpeedGlow = state.boosting ? 1.0 : THREE.MathUtils.clamp((state.speed - 165) / 145, 0, 0.45);
      impactPass.uniforms.uSpeedGlow.value = THREE.MathUtils.damp(impactPass.uniforms.uSpeedGlow.value, targetSpeedGlow, 6, rawDt);
      state.flashAlpha = Math.max(0, state.flashAlpha - rawDt * 3.0);
      impactPass.uniforms.uFlash.value = Math.min(1.0, state.flashAlpha + state.weather.lightningFlash * 0.36);
      bloomPass.strength = state.boosting ? Math.max(0.56, baseBloomStrength + 0.16) : baseBloomStrength;

      sound3d.updateContinuous(true, state.rpm, Boolean(state.playerCarSpec.isElectric), state.boosting, state.policePursuit.active, elapsed);
      state.hudUpdateAccum += rawDt;
      if (state.hudUpdateAccum >= 0.08) {
        state.hudUpdateAccum = 0;
        HUDController.updateTelemetry();
      }
      state.minimapAccum += rawDt;
      if (state.minimapAccum >= 0.10) {
        state.minimapAccum = 0;
        MinimapController.render(elapsed);
      }
      composer.render();
    }

    renderer.setAnimationLoop(animate);

    // ------------------------------------------------------------------------
    // 13. QA & 프로파일러 진단 훅
    // ------------------------------------------------------------------------
    global.__THREE_GAME_DIAGNOSTICS__ = {
      assetPipeline,
      getSnapshot: () => ({
        fps: state.fps,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        active: state.active,
        paused: state.manualPaused,
        cameraMode: state.cameraMode,
        speed: Math.round(state.speed),
        speedLimit: state.speedLimit,
        gear: GearController.isNeutral() ? 'N' : `D${state.gear}`,
        gearMode: state.gearMode,
        rpm: Math.round(state.rpm),
        booster: Math.round(state.booster),
        moneyKRW: economy.moneyKRW,
        coins: global.HighwayBridge ? global.HighwayBridge.getCoins() : 0,
        cars3DCount: CARS_3D_CATALOG.length,
        aiCount: state.aiCars.length,
        jamLevel: state.jamLevel,
        currentZone: state.currentZone,
        duelActive: state.duel.active,
        violations: economy.totalViolations
      }),
      setCameraMode: (m) => CameraRigController.setMode(m),
      setTimeOfDay: (m) => AtmosphereController.setMode(m, true),
      setGearMode: (m) => GearController.setMode(m),
      triggerTestCCTVFine: () => EnforcementController.openNotice('cctv', 138, 80, '경부고속도로 서울 아파트 구간'),
      triggerTestPoliceFine: () => EnforcementController.openNotice('police', 142, 100, '경부고속도로 순찰 구간'),
      triggerTestCrash: () => CrashController.trigger('테스트 고속도로 추돌 사고 연출'),
      triggerTestJam: () => global.__THREE_HIGHWAY_3D__.triggerJamWave(),
      startQuickDrive: () => global.HighwayBridge?.startStandardGame(),
      startDuel: (tier) => DuelController.start(tier || 'hard')
    };
  }

  Highway3D.boot = boot;
})(window);

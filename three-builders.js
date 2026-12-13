/**
 * ============================================================================
 * js/three-builders.js
 * Three.js 3D 에셋 파이프라인 · 텍스처 · GLSL 셰이더 · 차량/월드/쇼룸 빌더
 *
 * 적용된 클린코드 & 디자인 패턴:
 * - Dependency Injection: THREE 및 Addons를 외부에서 주입받아 file:// 환경 완벽 호환
 * - Factory Pattern: TextureAtlasFactory, ShaderLibrary, Car3DFactory
 * - Builder Pattern: HighwayWorldBuilder (도로·바다·시티·아파트 방음벽·공사·출구·주유소·CCTV)
 * - Controller Pattern: ShowroomController (360° 3D 차량 쇼룸 OrbitControls + Raycaster)
 * ============================================================================
 */
((global) => {
  'use strict';

  const Highway3D = (global.Highway3D = global.Highway3D || {});

  function createBuilders(THREE, addons) {
    const { RoomEnvironment, OrbitControls, GLTFLoader, DRACOLoader, KTX2Loader, BufferGeometryUtils } = addons;
    const { CONFIG, CARS_3D_CATALOG } = Highway3D;
    const { LANE_X, WIDTH: ROAD_WIDTH, CHUNK_LEN, NUM_CHUNKS, INITIAL_ZONES } = CONFIG.ROAD;

    // ------------------------------------------------------------------------
    // 1. 에셋 파이프라인 (threejs-loaders / threejs-asset-pipeline)
    // ------------------------------------------------------------------------
    THREE.Cache.enabled = true;
    const loadingManager = new THREE.LoadingManager();
    loadingManager.onError = (url) => console.warn('[3D AssetRegistry] load fallback:', url);

    function createAssetPipeline(renderer) {
      const gltfLoader = new GLTFLoader(loadingManager);
      try {
        gltfLoader.setDRACOLoader(new DRACOLoader(loadingManager));
        const ktx2 = new KTX2Loader(loadingManager).detectSupport(renderer);
        gltfLoader.setKTX2Loader(ktx2);
      } catch {
        // 프로시저럴 3D 키트가 기본 권위 에셋으로 동작
      }
      return {
        gltfLoader,
        customModels: new Map(),
        async registerExternalGLB(id, url) {
          const gltf = await gltfLoader.loadAsync(url);
          this.customModels.set(id, gltf.scene);
          return gltf.scene;
        }
      };
    }

    // ------------------------------------------------------------------------
    // 2. 프로시저럴 PBR 캔버스 텍스처 팩토리 (Factory + Flyweight Cache)
    // ------------------------------------------------------------------------
    function makeCanvasTex(w, h, drawFn, repeatX = 1, repeatY = 1, maxAniso = 8) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      drawFn(g, w, h);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = Math.min(16, maxAniso);
      tex.needsUpdate = true;
      return tex;
    }

    function createSharedTextures(renderer) {
      const maxAniso = renderer.capabilities.getMaxAnisotropy();

      const roadMap = makeCanvasTex(512, 512, (g, w, h) => {
        g.fillStyle = '#2c323d';
        g.fillRect(0, 0, w, h);
        for (let i = 0; i < 4200; i++) {
          const v = 35 + Math.floor(Math.random() * 28);
          g.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
          g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
        const laneCenters = [w * 0.16, w * 0.39, w * 0.61, w * 0.84];
        g.fillStyle = 'rgba(15, 18, 24, 0.28)';
        laneCenters.forEach((cx) => {
          g.fillRect(cx - 26, 0, 14, h);
          g.fillRect(cx + 12, 0, 14, h);
        });
        g.fillStyle = '#facc15';
        g.fillRect(w * 0.045, 0, 7, h);
        g.fillRect(w * 0.062, 0, 4, h);
        g.fillStyle = '#f8fafc';
        g.fillRect(w * 0.945, 0, 7, h);
        g.fillStyle = '#e2e8f0';
        [0.275, 0.5, 0.725].forEach((frac) => {
          const lx = Math.floor(w * frac) - 3;
          for (let y = 18; y < h; y += 128) g.fillRect(lx, y, 6, 62);
        });
      }, 1, 8, maxAniso);

      const apartmentMap = makeCanvasTex(512, 512, (g, w, h) => {
        g.fillStyle = '#dde3ea';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#1e3a5f';
        g.fillRect(0, 0, w, 46);
        g.fillStyle = '#f59e0b';
        g.fillRect(0, 46, w, 10);
        g.fillStyle = '#ffffff';
        g.font = '900 28px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('하이웨이 파크 101동', w / 2, 34);
        const rows = 10;
        const cols = 6;
        const padX = 18;
        const cellW = (w - padX * 2) / cols;
        const cellH = (h - 70) / rows;
        for (let r = 0; r < rows; r++) {
          const y = 64 + r * cellH;
          g.fillStyle = '#cbd5e1';
          g.fillRect(0, y + cellH - 6, w, 6);
          for (let c = 0; c < cols; c++) {
            const x = padX + c * cellW + 5;
            const lit = ((r * 7 + c * 13) % 5) === 0;
            g.fillStyle = lit ? '#fef08a' : '#334155';
            g.fillRect(x, y + 6, cellW - 10, cellH - 16);
            g.strokeStyle = '#94a3b8';
            g.lineWidth = 2;
            g.strokeRect(x, y + cellH * 0.45, cellW - 10, cellH * 0.35);
          }
        }
      }, 1, 1, maxAniso);

      const skyscraperMap = makeCanvasTex(256, 512, (g, w, h) => {
        g.fillStyle = '#0f172a';
        g.fillRect(0, 0, w, h);
        for (let y = 8; y < h - 8; y += 18) {
          for (let x = 8; x < w - 8; x += 22) {
            const rnd = (x * 19 + y * 31) % 11;
            g.fillStyle = rnd < 3 ? '#38bdf8' : rnd === 4 ? '#fef08a' : '#1e293b';
            g.fillRect(x, y, 16, 11);
          }
        }
        g.fillStyle = '#0ea5e9';
        g.fillRect(0, 0, w, 8);
      }, 1, 1, maxAniso);

      const constructionMap = makeCanvasTex(256, 64, (g, w, h) => {
        g.fillStyle = '#f97316';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#f8fafc';
        for (let x = -64; x < w + 64; x += 48) {
          g.beginPath();
          g.moveTo(x, 0);
          g.lineTo(x + 22, 0);
          g.lineTo(x + 4, h);
          g.lineTo(x - 18, h);
          g.closePath();
          g.fill();
        }
      }, 2, 1, maxAniso);

      const gasCanopyMap = makeCanvasTex(512, 128, (g, w, h) => {
        const grad = g.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, '#047857');
        grad.addColorStop(0.5, '#059669');
        grad.addColorStop(1, '#0284c7');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#facc15';
        g.fillRect(0, h - 14, w, 14);
        g.fillStyle = '#ffffff';
        g.font = '900 44px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('⛽ EX-OIL 주유소 · ⚡ EV 충전', w / 2, 74);
      }, 1, 1, maxAniso);

      const contactShadowMap = makeCanvasTex(128, 128, (g, w, h) => {
        const grad = g.createRadialGradient(w / 2, h / 2, 8, w / 2, h / 2, w / 2);
        grad.addColorStop(0, 'rgba(0,0,0,0.72)');
        grad.addColorStop(0.65, 'rgba(0,0,0,0.35)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
      }, 1, 1, 1);

      const speedSignCache = new Map();
      function getSpeedSignTexture(limit) {
        if (speedSignCache.has(limit)) return speedSignCache.get(limit);
        const tex = makeCanvasTex(256, 256, (g, w, h) => {
          g.clearRect(0, 0, w, h);
          g.fillStyle = '#f8fafc';
          g.beginPath();
          g.arc(w / 2, h / 2, 118, 0, Math.PI * 2);
          g.fill();
          g.lineWidth = 24;
          g.strokeStyle = '#dc2626';
          g.stroke();
          g.fillStyle = '#0f172a';
          g.font = '900 96px Orbitron, sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(String(limit), w / 2, h / 2 + 4);
        }, 1, 1, maxAniso);
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        speedSignCache.set(limit, tex);
        return tex;
      }

      const icSignCache = new Map();
      function getICSignTexture(cityName) {
        if (icSignCache.has(cityName)) return icSignCache.get(cityName);
        const tex = makeCanvasTex(512, 220, (g, w, h) => {
          g.fillStyle = '#006a38';
          g.fillRect(0, 0, w, h);
          g.strokeStyle = '#ffffff';
          g.lineWidth = 10;
          g.strokeRect(10, 10, w - 20, h - 20);
          g.fillStyle = '#facc15';
          g.font = '900 30px "Noto Sans KR", sans-serif';
          g.textAlign = 'left';
          g.fillText('고속도로 출구 · EXIT (AI 전용)', 32, 56);
          g.fillStyle = '#ffffff';
          g.font = '900 66px "Noto Sans KR", sans-serif';
          g.fillText(`${cityName} IC`, 34, 142);
          g.font = '900 72px sans-serif';
          g.textAlign = 'right';
          g.fillText('↗', w - 34, 146);
          g.fillStyle = '#cbd5e1';
          g.font = '700 22px "Noto Sans KR", sans-serif';
          g.textAlign = 'left';
          g.fillText('하이패스 · 일반 차량 진출로 (플레이어 본선 직진)', 34, 190);
        }, 1, 1, maxAniso);
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        icSignCache.set(cityName, tex);
        return tex;
      }

      const icEntrySignCache = new Map();
      function getICEntrySignTexture(cityName) {
        if (icEntrySignCache.has(cityName)) return icEntrySignCache.get(cityName);
        const tex = makeCanvasTex(512, 220, (g, w, h) => {
          g.fillStyle = '#0f4c81';
          g.fillRect(0, 0, w, h);
          g.strokeStyle = '#ffffff';
          g.lineWidth = 10;
          g.strokeRect(10, 10, w - 20, h - 20);
          g.fillStyle = '#fde047';
          g.font = '900 28px "Noto Sans KR", sans-serif';
          g.textAlign = 'left';
          g.fillText('고속도로 진입로 · ENTRY (AI 합류 전용)', 30, 56);
          g.fillStyle = '#ffffff';
          g.font = '900 62px "Noto Sans KR", sans-serif';
          g.fillText(`${cityName} IC 입구`, 32, 138);
          g.font = '900 68px sans-serif';
          g.textAlign = 'right';
          g.fillText('↙', w - 30, 142);
          g.fillStyle = '#bae6fd';
          g.font = '700 21px "Noto Sans KR", sans-serif';
          g.textAlign = 'left';
          g.fillText('⛔ 플레이어 역진입 불가 · 합류 AI 차량 주의', 32, 188);
        }, 1, 1, maxAniso);
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        icEntrySignCache.set(cityName, tex);
        return tex;
      }

      const regionWelcomeCache = new Map();
      function getRegionWelcomeSignTexture(regionName) {
        const clean = String(regionName || '고속도로').replace(/IC$/i, '').trim() || '고속도로';
        if (regionWelcomeCache.has(clean)) return regionWelcomeCache.get(clean);
        const tex = makeCanvasTex(1024, 280, (g, w, h) => {
          const grad = g.createLinearGradient(0, 0, w, h);
          grad.addColorStop(0, '#064e3b');
          grad.addColorStop(0.5, '#065f46');
          grad.addColorStop(1, '#0f3d6e');
          g.fillStyle = grad;
          g.fillRect(0, 0, w, h);
          g.strokeStyle = '#f5d08a';
          g.lineWidth = 12;
          g.strokeRect(10, 10, w - 20, h - 20);
          g.strokeStyle = 'rgba(255,255,255,0.45)';
          g.lineWidth = 3;
          g.strokeRect(22, 22, w - 44, h - 44);
          g.fillStyle = '#fde68a';
          g.font = '900 30px "Noto Sans KR", sans-serif';
          g.textAlign = 'center';
          g.fillText('📍 지역 경계 안내 · WELCOME TO REGION', w / 2, 68);
          g.fillStyle = '#ffffff';
          g.font = '900 66px "Noto Sans KR", sans-serif';
          g.fillText(`지금부터는 ${clean} 지역입니다`, w / 2, 168);
          g.fillStyle = '#bae6fd';
          g.font = '700 26px "Noto Sans KR", sans-serif';
          g.fillText('전국 고속도로 안전운전 · 즐거운 여행 되세요', w / 2, 232);
        }, 1, 1, maxAniso);
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        regionWelcomeCache.set(clean, tex);
        return tex;
      }

      const tunnelSignCache = new Map();
      function getTunnelSignTexture(tunnelName) {
        const clean = String(tunnelName || '고속도로 터널').trim() || '고속도로 터널';
        if (tunnelSignCache.has(clean)) return tunnelSignCache.get(clean);
        const tex = makeCanvasTex(1024, 256, (g, w, h) => {
          const grad = g.createLinearGradient(0, 0, w, h);
          grad.addColorStop(0, '#0f172a');
          grad.addColorStop(0.5, '#1e293b');
          grad.addColorStop(1, '#0f172a');
          g.fillStyle = grad;
          g.fillRect(0, 0, w, h);
          g.strokeStyle = '#fb923c';
          g.lineWidth = 12;
          g.strokeRect(8, 8, w - 16, h - 16);
          g.fillStyle = '#fbbf24';
          g.font = '900 32px "Noto Sans KR", sans-serif';
          g.textAlign = 'center';
          g.fillText('🚇 전방 터널 진입 · 전조등 점등 · 차로변경 금지', w / 2, 62);
          g.fillStyle = '#ffffff';
          g.font = '900 72px "Noto Sans KR", sans-serif';
          g.fillText(clean, w / 2, 158);
          g.fillStyle = '#38bdf8';
          g.font = '700 26px "Noto Sans KR", sans-serif';
          g.fillText('TUNNEL SAFETY ZONE · 감속 및 안전거리 유지', w / 2, 218);
        }, 1, 1, maxAniso);
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tunnelSignCache.set(clean, tex);
        return tex;
      }

      const cctvSignMap = makeCanvasTex(512, 160, (g, w, h) => {
        g.fillStyle = '#0f172a';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#ef4444';
        g.lineWidth = 10;
        g.strokeRect(8, 8, w - 16, h - 16);
        g.fillStyle = '#facc15';
        g.font = '900 40px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('📷 경찰 과속단속 CCTV', w / 2, 72);
        g.fillStyle = '#fca5a5';
        g.font = '700 26px "Noto Sans KR", sans-serif';
        g.fillText('속도위반 과태료 2만원 · 순찰차 범칙금 9천원', w / 2, 122);
      }, 1, 1, maxAniso);
      cctvSignMap.wrapS = THREE.ClampToEdgeWrapping;
      cctvSignMap.wrapT = THREE.ClampToEdgeWrapping;

      const arrowBoardMap = makeCanvasTex(256, 128, (g, w, h) => {
        g.fillStyle = '#111827';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#f59e0b';
        g.lineWidth = 6;
        g.strokeRect(4, 4, w - 8, h - 8);
        g.fillStyle = '#fbbf24';
        g.font = '900 44px sans-serif';
        g.textAlign = 'center';
        g.fillText('◀ ◀ ◀', w / 2, 62);
        g.font = '900 24px "Noto Sans KR", sans-serif';
        g.fillText('도로공사 · 서행 60', w / 2, 106);
      }, 1, 1, maxAniso);

      function createLabelSprite(text, bgColor = 'rgba(15,23,42,0.88)', textColor = '#ffffff', borderColor = '#38bdf8') {
        const c = document.createElement('canvas');
        c.width = 384;
        c.height = 96;
        const g = c.getContext('2d');
        function redraw(newText) {
          g.clearRect(0, 0, c.width, c.height);
          g.fillStyle = bgColor;
          g.beginPath();
          g.roundRect(8, 12, c.width - 16, c.height - 24, 18);
          g.fill();
          g.strokeStyle = borderColor;
          g.lineWidth = 4;
          g.stroke();
          g.fillStyle = textColor;
          g.font = '900 32px "Noto Sans KR", sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(newText, c.width / 2, c.height / 2 + 2);
        }
        redraw(text);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
        const sprite = new THREE.Sprite(mat);
        sprite.scale.set(4.8, 1.2, 1);
        sprite.userData.redraw = (t) => {
          redraw(t);
          tex.needsUpdate = true;
        };
        return sprite;
      }

      const apartmentEmissiveMap = makeCanvasTex(512, 512, (g, w, h) => {
        g.fillStyle = '#000000';
        g.fillRect(0, 0, w, h);
        const rows = 10;
        const cols = 6;
        const padX = 18;
        const cellW = (w - padX * 2) / cols;
        const cellH = (h - 70) / rows;
        for (let r = 0; r < rows; r++) {
          const y = 64 + r * cellH;
          for (let c = 0; c < cols; c++) {
            const x = padX + c * cellW + 5;
            const hVal = (r * 13 + c * 29) % 11;
            if (hVal < 4) {
              g.fillStyle = hVal === 0 ? '#fde68a' : hVal === 1 ? '#fef3c7' : hVal === 2 ? '#fed7aa' : '#bae6fd';
              g.fillRect(x + 2, y + 8, cellW - 14, cellH - 20);
            }
          }
        }
        g.fillStyle = '#38bdf8';
        g.fillRect(0, 46, w, 6);
      }, 1, 1, maxAniso);

      const skyscraperEmissiveMap = makeCanvasTex(256, 512, (g, w, h) => {
        g.fillStyle = '#000000';
        g.fillRect(0, 0, w, h);
        for (let y = 8; y < h - 8; y += 18) {
          for (let x = 8; x < w - 8; x += 22) {
            const rnd = (x * 19 + y * 31) % 13;
            if (rnd < 3) {
              g.fillStyle = '#38bdf8';
              g.fillRect(x, y, 16, 11);
            } else if (rnd === 4 || rnd === 7) {
              g.fillStyle = '#fde68a';
              g.fillRect(x, y, 16, 11);
            } else if (rnd === 9) {
              g.fillStyle = '#f472b6';
              g.fillRect(x, y, 16, 11);
            }
          }
        }
        g.fillStyle = '#38bdf8';
        g.fillRect(0, 0, w, 10);
      }, 1, 1, maxAniso);

      const plateMap = makeCanvasTex(256, 64, (g, w, h) => {
        g.fillStyle = '#f8fafc';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#1d4ed8';
        g.fillRect(0, 0, 26, h);
        g.fillStyle = '#facc15';
        g.font = '900 13px sans-serif';
        g.textAlign = 'center';
        g.fillText('KOR', 13, 40);
        g.strokeStyle = '#0f172a';
        g.lineWidth = 4;
        g.strokeRect(2, 2, w - 4, h - 4);
        g.fillStyle = '#0f172a';
        g.font = '900 32px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('77가 2026', w / 2 + 12, h / 2 + 2);
      }, 1, 1, maxAniso);

      const lightPoolMap = makeCanvasTex(128, 128, (g, w, h) => {
        const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
        grad.addColorStop(0, 'rgba(255,244,214,0.85)');
        grad.addColorStop(0.45, 'rgba(253,224,155,0.32)');
        grad.addColorStop(1, 'rgba(253,224,155,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
      }, 1, 1, 1);

      const headlightBeamMap = makeCanvasTex(128, 256, (g, w, h) => {
        const grad = g.createLinearGradient(0, h, 0, 0);
        grad.addColorStop(0, 'rgba(240,249,255,0.78)');
        grad.addColorStop(0.35, 'rgba(186,230,253,0.34)');
        grad.addColorStop(1, 'rgba(186,230,253,0.0)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(w * 0.36, h);
        g.lineTo(w * 0.64, h);
        g.lineTo(w * 0.98, 0);
        g.lineTo(w * 0.02, 0);
        g.closePath();
        g.fill();
      }, 1, 1, 1);

      const campaignDemMap = makeCanvasTex(512, 220, (g, w, h) => {
        const grad = g.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#0f3d99');
        grad.addColorStop(1, '#1d4ed8');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#38bdf8';
        g.fillRect(0, 0, w, 24);
        g.fillStyle = '#facc15';
        g.fillRect(0, h - 18, w, 18);
        g.strokeStyle = '#ffffff';
        g.lineWidth = 6;
        g.strokeRect(10, 10, w - 20, h - 20);
        g.fillStyle = '#ffffff';
        g.font = '900 30px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('기호 1 · 더불어민주당', w / 2, 74);
        g.fillStyle = '#fde047';
        g.font = '900 44px "Noto Sans KR", sans-serif';
        g.fillText('대통령 후보 유세차', w / 2, 134);
        g.fillStyle = '#e0f2fe';
        g.font = '700 22px "Noto Sans KR", sans-serif';
        g.fillText('국민과 함께 미래로 · 안전운전 캠페인', w / 2, 180);
      }, 1, 1, maxAniso);

      const campaignPresMap = makeCanvasTex(512, 220, (g, w, h) => {
        const grad = g.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#991b1b');
        grad.addColorStop(1, '#dc2626');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#facc15';
        g.fillRect(0, 0, w, 22);
        g.fillRect(0, h - 18, w, 18);
        g.strokeStyle = '#fef08a';
        g.lineWidth = 6;
        g.strokeRect(10, 10, w - 20, h - 20);
        g.fillStyle = '#fef08a';
        g.font = '900 28px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('제21대 대통령 선거 후보 홍보', w / 2, 72);
        g.fillStyle = '#ffffff';
        g.font = '900 44px "Noto Sans KR", sans-serif';
        g.fillText('대통령 후보 유세차량', w / 2, 132);
        g.fillStyle = '#fde68a';
        g.font = '700 22px "Noto Sans KR", sans-serif';
        g.fillText('대한민국 고속도로 발전 · 국민행복 공약', w / 2, 180);
      }, 1, 1, maxAniso);

      const evStationCanopyMap = makeCanvasTex(512, 128, (g, w, h) => {
        const grad = g.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, '#0284c7');
        grad.addColorStop(0.5, '#0ea5e9');
        grad.addColorStop(1, '#06b6d4');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#e0f2fe';
        g.fillRect(0, h - 12, w, 12);
        g.fillStyle = '#ffffff';
        g.font = '900 42px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('⚡ E-PIT 전기차 초급속 충전소', w / 2, 74);
      }, 1, 1, maxAniso);

      const restAreaSignMap = makeCanvasTex(512, 144, (g, w, h) => {
        const grad = g.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, '#0f172a');
        grad.addColorStop(0.5, '#1e3a5f');
        grad.addColorStop(1, '#064e3b');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#f5d08a';
        g.lineWidth = 8;
        g.strokeRect(6, 6, w - 12, h - 12);
        g.fillStyle = '#fef3c7';
        g.font = '900 42px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('🏪 하이웨이 프리미엄 휴게소', w / 2, 70);
        g.fillStyle = '#7dd3fc';
        g.font = '700 24px "Noto Sans KR", sans-serif';
        g.fillText('푸드코트 · 카페 · 대형 주차장 완비', w / 2, 114);
      }, 1, 1, maxAniso);

      const parkingLotMap = makeCanvasTex(512, 512, (g, w, h) => {
        g.fillStyle = '#2b3340';
        g.fillRect(0, 0, w, h);
        for (let i = 0; i < 2400; i++) {
          const v = 36 + Math.floor(Math.random() * 20);
          g.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
          g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
        // 주차장 흰색 구획선 6칸
        g.strokeStyle = '#f8fafc';
        g.lineWidth = 6;
        const rows = 6;
        const stepY = h / rows;
        for (let r = 0; r <= rows; r++) {
          const y = r * stepY;
          g.beginPath();
          g.moveTo(w * 0.22, y);
          g.lineTo(w * 0.88, y);
          g.stroke();
        }
        g.beginPath();
        g.moveTo(w * 0.88, 0);
        g.lineTo(w * 0.88, h);
        g.stroke();
        // 주차칸 P 마킹
        g.fillStyle = 'rgba(248, 250, 252, 0.72)';
        g.font = '900 34px Orbitron, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        for (let r = 0; r < rows; r++) {
          if (r === 2) {
            g.fillStyle = 'rgba(56, 189, 248, 0.35)';
            g.fillRect(w * 0.24, r * stepY + 6, w * 0.62, stepY - 12);
            g.fillStyle = '#bae6fd';
            g.fillText('VIP P', w * 0.55, (r + 0.5) * stepY);
          } else {
            g.fillStyle = 'rgba(248, 250, 252, 0.65)';
            g.fillText('P', w * 0.55, (r + 0.5) * stepY);
          }
        }
      }, 1, 1, maxAniso);

      const wideBusStopSignMap = makeCanvasTex(512, 160, (g, w, h) => {
        const grad = g.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, '#991b1b');
        grad.addColorStop(0.55, '#dc2626');
        grad.addColorStop(1, '#1d4ed8');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#ffffff';
        g.lineWidth = 8;
        g.strokeRect(6, 6, w - 12, h - 12);
        g.fillStyle = '#fde047';
        g.font = '900 26px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText('EX-HUB · 고속도로 환승 정류장 (AI 전용)', w / 2, 48);
        g.fillStyle = '#ffffff';
        g.font = '900 44px "Noto Sans KR", sans-serif';
        g.fillText('🚌 광역버스 정류장', w / 2, 106);
        g.fillStyle = '#e0f2fe';
        g.font = '700 21px "Noto Sans KR", sans-serif';
        g.fillText('M4101 · M5107 · 9401 직행좌석 정차 구역', w / 2, 140);
      }, 1, 1, maxAniso);

      const wideBusLedMap = makeCanvasTex(256, 64, (g, w, h) => {
        g.fillStyle = '#090d16';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#ef4444';
        g.fillRect(4, 6, 74, h - 12);
        g.fillStyle = '#ffffff';
        g.font = '900 24px Orbitron, sans-serif';
        g.textAlign = 'center';
        g.fillText('M4101', 41, 41);
        g.fillStyle = '#fde047';
        g.font = '900 24px "Noto Sans KR", sans-serif';
        g.textAlign = 'left';
        g.fillText('광역급행 · 강남', 88, 41);
      }, 1, 1, maxAniso);

      let __aiPlateCounter = 0;
      const PLATE_HANGUL_PRIVATE = ['가', '나', '다', '라', '마', '거', '너', '더', '러', '머', '고', '노', '도', '로', '모', '허', '하', '호'];
      const PLATE_HANGUL_COMMERCIAL = ['아', '바', '사', '자'];
      const PLATE_REGIONS = ['서울', '경기', '인천', '부산', '대구', '대전', '광주', '충남', '강원'];

      function createUniqueAIPlateTexture(carSpec = {}) {
        __aiPlateCounter += 1;
        const seed = __aiPlateCounter * 7919 + Math.floor(Math.random() * 9000);
        const style = carSpec.style || 'sedan';
        const isCommercial = ['taxi', 'bus', 'wide_bus', 'truck'].includes(style);
        const isEmergency = ['police', 'ambulance', 'fire_truck'].includes(style);
        const isEv = Boolean(carSpec.isElectric || style === 'ev');

        const num4 = String(1000 + (seed % 9000));
        let plateText = '';
        let bg = '#f8fafc';
        let fg = '#0f172a';
        let sideColor = '#1d4ed8';
        let sideTag = 'KOR';

        if (isEmergency) {
          const prefix = style === 'police' ? '998' : '999';
          const ch = PLATE_HANGUL_PRIVATE[seed % PLATE_HANGUL_PRIVATE.length];
          plateText = `${prefix}${ch} ${num4}`;
          bg = '#f8fafc';
          fg = '#0f172a';
          sideColor = '#dc2626';
          sideTag = '119';
          if (style === 'police') { sideColor = '#1d4ed8'; sideTag = '112'; }
        } else if (isCommercial) {
          const region = PLATE_REGIONS[seed % PLATE_REGIONS.length];
          const num2 = String(70 + (seed % 28));
          const ch = PLATE_HANGUL_COMMERCIAL[seed % PLATE_HANGUL_COMMERCIAL.length];
          plateText = `${region}${num2}${ch} ${num4}`;
          bg = '#facc15';
          fg = '#111827';
          sideColor = '#ca8a04';
          sideTag = '영업';
        } else if (isEv) {
          const num3 = String(100 + (seed % 800));
          const ch = PLATE_HANGUL_PRIVATE[seed % PLATE_HANGUL_PRIVATE.length];
          plateText = `${num3}${ch} ${num4}`;
          bg = '#7dd3fc';
          fg = '#0c4a6e';
          sideColor = '#0284c7';
          sideTag = 'EV';
        } else {
          const num3 = String(100 + (seed % 850));
          const ch = PLATE_HANGUL_PRIVATE[seed % PLATE_HANGUL_PRIVATE.length];
          plateText = `${num3}${ch} ${num4}`;
        }

        return makeCanvasTex(256, 64, (g, w, h) => {
          g.fillStyle = bg;
          g.fillRect(0, 0, w, h);
          g.fillStyle = sideColor;
          g.fillRect(0, 0, 32, h);
          g.fillStyle = '#ffffff';
          g.font = '900 12px "Noto Sans KR", sans-serif';
          g.textAlign = 'center';
          g.fillText(sideTag, 16, 38);
          g.strokeStyle = '#0f172a';
          g.lineWidth = 4;
          g.strokeRect(2, 2, w - 4, h - 4);
          g.fillStyle = fg;
          g.font = isCommercial ? '900 24px "Noto Sans KR", sans-serif' : '900 28px "Noto Sans KR", sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(plateText, w / 2 + 15, h / 2 + 2);
        }, 1, 1, 4);
      }

      const wildlifeSignMap = makeCanvasTex(384, 384, (g, w, h) => {
        g.fillStyle = '#facc15';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#111827';
        g.lineWidth = 14;
        g.strokeRect(10, 10, w - 20, h - 20);
        g.fillStyle = '#dc2626';
        g.fillRect(22, 22, w - 44, 62);
        g.fillStyle = '#ffffff';
        g.font = '900 32px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('야생동물 보호구역', w / 2, 54);
        g.fillStyle = '#111827';
        g.font = '900 108px sans-serif';
        g.fillText('🦌', w / 2, 168);
        g.fillStyle = '#991b1b';
        g.font = '900 34px "Noto Sans KR", sans-serif';
        g.fillText('야생동물 출현 주의', w / 2, 260);
        g.fillStyle = '#111827';
        g.font = '900 40px Orbitron, "Noto Sans KR", sans-serif';
        g.fillText('제한속도 45 km/h', w / 2, 326);
      }, 1, 1, maxAniso);

      function createDynamicVmsTexture() {
        const c = document.createElement('canvas');
        c.width = 768;
        c.height = 192;
        const g = c.getContext('2d');
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(8, maxAniso);

        function redraw(title = '☀️ 전방 구간 원활', sub = '제한속도를 지키며 안전하게 주행하세요', stateLabel = '도로 정보', roadName = '고속도로') {
          g.fillStyle = '#050914';
          g.fillRect(0, 0, c.width, c.height);
          // 미세 LED 도트 매트릭스 배경 그리드
          g.fillStyle = 'rgba(148,163,184,0.06)';
          for (let y = 8; y < c.height; y += 8) {
            for (let x = 8; x < c.width; x += 8) g.fillRect(x, y, 2, 2);
          }
          g.strokeStyle = '#38bdf8';
          g.lineWidth = 6;
          g.strokeRect(4, 4, c.width - 8, c.height - 8);
          // 상단 LED 상태 헤더 바
          g.fillStyle = '#0b192c';
          g.fillRect(10, 10, c.width - 20, 38);
          g.fillStyle = '#4ade80';
          g.font = '900 20px "Noto Sans KR", sans-serif';
          g.textAlign = 'left';
          g.textBaseline = 'middle';
          g.fillText(`🛣️ ${String(roadName || '전국 고속도로').slice(0, 26)} · VMS 안내전광판`, 24, 30);
          g.fillStyle = /주의|정체|사고|야생동물|공사/.test(`${title} ${stateLabel}`) ? '#f87171' : '#fbbf24';
          g.textAlign = 'right';
          g.fillText(`● ${String(stateLabel || '실시간').slice(0, 14)}`, c.width - 24, 30);

          // 중앙 대형 LED 메인 안내 문구
          const isAlert = /야생동물|정체|공사|사고|주의|긴급/.test(String(title));
          g.fillStyle = isAlert ? '#fde047' : '#fef08a';
          g.font = '900 44px "Noto Sans KR", sans-serif';
          g.textAlign = 'center';
          g.fillText(String(title || '안전운전').slice(0, 24), c.width / 2, 98);

          // 하단 보조 안내 문구
          g.fillStyle = '#86efac';
          g.font = '700 22px "Noto Sans KR", sans-serif';
          g.fillText(String(sub || '전방 상황을 확인하세요').slice(0, 44), c.width / 2, 154);

          tex.needsUpdate = true;
        }
        redraw();
        return { tex, redraw };
      }

      return {
        roadMap,
        apartmentMap,
        apartmentEmissiveMap,
        skyscraperMap,
        skyscraperEmissiveMap,
        constructionMap,
        gasCanopyMap,
        evStationCanopyMap,
        restAreaSignMap,
        wideBusStopSignMap,
        wideBusLedMap,
        parkingLotMap,
        campaignDemMap,
        campaignPresMap,
        contactShadowMap,
        cctvSignMap,
        arrowBoardMap,
        plateMap,
        wildlifeSignMap,
        createUniqueAIPlateTexture,
        createDynamicVmsTexture,
        lightPoolMap,
        headlightBeamMap,
        getSpeedSignTexture,
        getICSignTexture,
        getICEntrySignTexture,
        getRegionWelcomeSignTexture,
        getTunnelSignTexture,
        createLabelSprite
      };
    }

    // ------------------------------------------------------------------------
    // 3. 커스텀 GLSL 셰이더 라이브러리 (NaN-safe · HDR-ready)
    // ------------------------------------------------------------------------
    const ShaderLibrary = {
      createSkyDomeMaterial() {
        return new THREE.ShaderMaterial({
          side: THREE.BackSide,
          depthWrite: false,
          uniforms: {
            uTime: { value: 0 },
            uSunDir: { value: new THREE.Vector3(0.45, 0.38, -0.8).normalize() },
            uTopColor: { value: new THREE.Color('#0c4a9e') },
            uMidColor: { value: new THREE.Color('#3886d8') },
            uHorizonColor: { value: new THREE.Color('#93d5ff') },
            uSunColor: { value: new THREE.Color('#fff5cc') },
            uNightFactor: { value: 0.0 },
            uSunsetFactor: { value: 0.0 }
          },
          vertexShader: /* glsl */ `
            varying vec3 vWorldDir;
            void main() {
              vWorldDir = normalize(position + vec3(1e-5));
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uSunDir;
            uniform vec3 uTopColor;
            uniform vec3 uMidColor;
            uniform vec3 uHorizonColor;
            uniform vec3 uSunColor;
            uniform float uNightFactor;
            uniform float uSunsetFactor;
            varying vec3 vWorldDir;

            float hash31(vec3 p) {
              p = fract(p * vec3(443.897, 441.423, 437.195));
              p += dot(p, p.yzx + 19.19);
              return fract((p.x + p.y) * p.z);
            }

            void main() {
              vec3 dir = normalize(vWorldDir + vec3(1e-5));
              float h = clamp(dir.y, 0.0, 1.0);

              vec3 lowerSky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
              vec3 sky = mix(lowerSky, uTopColor, pow(max(0.0001, h), 0.62));

              // 노을/여명 지평선 시네마틱 글로우 밴드
              float horizonBand = exp(-abs(dir.y) * 9.5);
              vec3 sunsetTint = mix(vec3(1.0, 0.45, 0.2), vec3(0.96, 0.68, 0.35), smoothstep(0.0, 0.35, h));
              sky += sunsetTint * horizonBand * uSunsetFactor * 0.55;

              // 태양 / 달 디스크 및 대기 코로나
              vec3 sunD = normalize(uSunDir + vec3(1e-5));
              float sunDot = max(dot(dir, sunD), 0.0);
              float halo = pow(max(0.0001, sunDot), mix(10.0, 18.0, uNightFactor)) * mix(0.62, 0.25, uNightFactor);
              float wideGlow = pow(max(0.0001, sunDot), 3.2) * (0.22 + uSunsetFactor * 0.48) * (1.0 - uNightFactor * 0.85);
              float disc = smoothstep(0.9962, 0.9988, sunDot) * mix(2.4, 1.4, uNightFactor);
              vec3 col = sky + uSunColor * (halo + wideGlow + disc);

              // 야간 별빛 및 은하수 성운 힌트
              if (uNightFactor > 0.02 && h > 0.04) {
                vec3 starCell = floor(dir * 260.0);
                float rnd = hash31(starCell);
                float star = step(0.9955, rnd);
                float twinkle = 0.6 + 0.4 * sin(uTime * (2.2 + fract(rnd * 37.0) * 4.5) + rnd * 90.0);
                float starMask = smoothstep(0.04, 0.25, h) * uNightFactor;
                vec3 starCol = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.92, 0.72), fract(rnd * 13.7));
                col += starCol * star * twinkle * starMask * 1.85;

                // 도심 지평선 미세 네온 반사광
                col += vec3(0.14, 0.22, 0.46) * horizonBand * uNightFactor * 0.48;
              }

              gl_FragColor = vec4(col, 1.0);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }
          `
        });
      },

      createOceanMaterial() {
        return new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uScrollZ: { value: 0 },
            uSunDir: { value: new THREE.Vector3(0.45, 0.38, -0.8).normalize() },
            uSunColor: { value: new THREE.Color('#fff5e0') },
            uDeepColor: { value: new THREE.Color('#03396c') },
            uShallowColor: { value: new THREE.Color('#0ea5e9') },
            uFoamColor: { value: new THREE.Color('#e0f2fe') }
          },
          vertexShader: /* glsl */ `
            uniform float uTime;
            uniform float uScrollZ;
            varying vec3 vWorldPos;
            varying float vWave;
            void main() {
              vec3 pos = position;
              float wz = pos.y + uScrollZ * 0.18;
              float w1 = sin(pos.x * 0.14 + uTime * 2.2) * 0.35;
              float w2 = cos(wz * 0.16 - uTime * 1.7) * 0.28;
              float w3 = sin((pos.x + wz) * 0.09 + uTime * 2.8) * 0.18;
              pos.z += (w1 + w2 + w3);
              vWave = w1 + w2 + w3;
              vec4 wp = modelMatrix * vec4(pos, 1.0);
              vWorldPos = wp.xyz;
              gl_Position = projectionMatrix * viewMatrix * wp;
            }
          `,
          fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uSunDir;
            uniform vec3 uSunColor;
            uniform vec3 uDeepColor;
            uniform vec3 uShallowColor;
            uniform vec3 uFoamColor;
            varying vec3 vWorldPos;
            varying float vWave;
            void main() {
              vec3 viewDir = normalize(cameraPosition - vWorldPos + vec3(1e-5));
              vec3 n = normalize(vec3(
                cos(vWorldPos.x * 0.25 + uTime * 2.1) * 0.18,
                1.0,
                sin(vWorldPos.z * 0.22 - uTime * 1.8) * 0.18
              ));
              float fresnel = pow(max(0.0001, 1.0 - max(dot(viewDir, n), 0.0)), 3.0);
              vec3 baseCol = mix(uDeepColor, uShallowColor, clamp(vWave * 0.55 + 0.5, 0.0, 1.0));
              vec3 halfV = normalize(normalize(uSunDir + vec3(1e-5)) + viewDir + vec3(1e-5));
              float spec = pow(max(0.0001, dot(n, halfV)), 64.0) * 2.3;
              float foam = smoothstep(0.42, 0.72, vWave) * 0.35;
              vec3 col = mix(baseCol, uFoamColor, fresnel * 0.45 + foam) + uSunColor * spec;
              gl_FragColor = vec4(col, 1.0);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }
          `
        });
      },

      createBoosterFlameMaterial() {
        return new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          uniforms: {
            uTime: { value: 0 },
            uIntensity: { value: 0 }
          },
          vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform float uIntensity;
            varying vec2 vUv;
            void main() {
              float pulse = 0.82 + 0.18 * sin(uTime * 54.0 + vUv.y * 20.0);
              float tipFade = smoothstep(0.0, 0.8, vUv.y);
              float core = pow(max(0.0001, 1.0 - abs(vUv.x - 0.5) * 2.0), 1.5);
              vec3 outerCol = vec3(0.18, 0.72, 2.2);
              vec3 innerCol = vec3(2.2, 2.4, 3.0);
              vec3 col = mix(outerCol, innerCol, core * tipFade) * pulse * uIntensity;
              float alpha = tipFade * clamp(uIntensity, 0.0, 1.0) * 0.95;
              gl_FragColor = vec4(col, alpha);
            }
          `
        });
      },

      ImpactPostShader: {
        uniforms: {
          tDiffuse: { value: null },
          uChroma: { value: 0 },
          uFlash: { value: 0 },
          uPoliceTint: { value: 0 },
          uShockwave: { value: 0 },
          uSpeedGlow: { value: 0 },
          uVignette: { value: 0.34 },
          uTime: { value: 0 }
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D tDiffuse;
          uniform float uChroma;
          uniform float uFlash;
          uniform float uPoliceTint;
          uniform float uShockwave;
          uniform float uSpeedGlow;
          uniform float uVignette;
          uniform float uTime;
          varying vec2 vUv;
          void main() {
            vec2 centered = vUv - 0.5;
            float dist = length(centered);
            vec2 uv = vUv;

            // 부스터/임팩트 광학 충격파 링 굴절 (NaN-safe 제곱)
            if (uShockwave > 0.001) {
              float ringPos = (1.0 - uShockwave) * 0.82;
              float dRing = (dist - ringPos) * 14.0;
              float ring = exp(-(dRing * dRing)) * uShockwave;
              uv += normalize(centered + vec2(1e-5)) * ring * 0.032;
            }

            vec2 offset = centered * (uChroma * 0.018 + uSpeedGlow * 0.007) * dist;
            float r = texture2D(tDiffuse, clamp(uv + offset, 0.001, 0.999)).r;
            float g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
            float b = texture2D(tDiffuse, clamp(uv - offset, 0.001, 0.999)).b;
            vec3 col = vec3(r, g, b);

            // 고속/부스터 가장자리 플라즈마 시네마틱 글로우
            if (uSpeedGlow > 0.001) {
              float edge = smoothstep(0.32, 0.78, dist);
              vec3 boostHalo = mix(vec3(0.08, 0.45, 0.95), vec3(0.95, 0.78, 0.35), 0.32 + 0.25 * sin(uTime * 6.0));
              col += boostHalo * edge * uSpeedGlow * 0.32;
            }

            if (uPoliceTint > 0.001) {
              float side = step(0.5, vUv.x);
              float pulse = step(0.0, sin(uTime * 16.0));
              vec3 sirenCol = mix(vec3(1.0, 0.15, 0.15), vec3(0.15, 0.45, 1.0), abs(side - pulse));
              col += sirenCol * smoothstep(0.28, 0.72, dist) * uPoliceTint * 0.42;
            }

            // 고급 시네마틱 비네팅
            float vig = 1.0 - smoothstep(0.42, 0.92, dist) * uVignette;
            col *= vig;

            col = mix(col, vec3(1.8, 1.85, 2.0), clamp(uFlash, 0.0, 1.0));
            gl_FragColor = vec4(col, 1.0);
          }
        `
      }
    };

    // ------------------------------------------------------------------------
    // 4. 3D 차량 · 콕핏 · 엔진 팩토리 (Factory + Flyweight Shared Materials)
    // ------------------------------------------------------------------------
    const sharedWheelTireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 18);
    sharedWheelTireGeo.rotateZ(Math.PI / 2);
    const sharedWheelRimGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.36, 10);
    sharedWheelRimGeo.rotateZ(Math.PI / 2);
    const sharedSpokeGeo = new THREE.BoxGeometry(0.05, 0.52, 0.055);
    const sharedHubGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.39, 8);
    sharedHubGeo.rotateZ(Math.PI / 2);
    const sharedCaliperGeo = new THREE.BoxGeometry(0.14, 0.22, 0.16);
    const sharedExhaustGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.24, 8);
    sharedExhaustGeo.rotateX(Math.PI / 2);
    const sharedHeadLightGeo = new THREE.BoxGeometry(0.46, 0.16, 0.08);
    const sharedDrlGeo = new THREE.BoxGeometry(0.52, 0.04, 0.09);
    const sharedTailLightGeo = new THREE.BoxGeometry(0.48, 0.17, 0.08);
    const sharedBlinkRGeo = new THREE.BoxGeometry(0.18, 0.14, 0.1);
    const sharedBlinkFGeo = new THREE.BoxGeometry(0.18, 0.13, 0.1);
    const sharedTireMat = new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.85, metalness: 0.08 });
    const sharedRimMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.22, metalness: 0.88 });
    const sharedCaliperMat = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.35, metalness: 0.5 });
    const sharedGlassMat = new THREE.MeshPhysicalMaterial({
      color: '#0a1e33', roughness: 0.05, metalness: 0.18, clearcoat: 1.0, clearcoatRoughness: 0.04, transparent: true, opacity: 0.86
    });
    const sharedDarkTrimMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.48, metalness: 0.45 });
    const sharedChromeMat = new THREE.MeshPhysicalMaterial({ color: '#f1f5f9', roughness: 0.08, metalness: 0.98, clearcoat: 0.8 });
    const sharedGoldTrimMat = new THREE.MeshPhysicalMaterial({ color: '#f5d08a', roughness: 0.14, metalness: 0.95, clearcoat: 0.9 });
    const sharedLeatherMat = new THREE.MeshStandardMaterial({ color: '#881337', roughness: 0.65, metalness: 0.08 });
    const sharedDiscMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.25, metalness: 0.92 });
    const sharedDrlMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: new THREE.Color('#e0f2fe'), emissiveIntensity: 3.0, roughness: 0.08 });

    const VEHICLE_DIMENSIONS = {
      sedan:        { len: 4.6,  wid: 1.98, bodyH: 0.68, cabinH: 0.56, cabinLen: 2.15, cabinZ: 0.25,  groundY: 0.44 },
      luxury_sedan: { len: 5.15, wid: 2.06, bodyH: 0.66, cabinH: 0.54, cabinLen: 2.55, cabinZ: 0.28,  groundY: 0.40 },
      limousine:    { len: 6.35, wid: 2.12, bodyH: 0.70, cabinH: 0.58, cabinLen: 3.65, cabinZ: 0.35,  groundY: 0.40 },
      taxi:         { len: 4.6,  wid: 1.98, bodyH: 0.68, cabinH: 0.56, cabinLen: 2.15, cabinZ: 0.25,  groundY: 0.44 },
      police:       { len: 4.6,  wid: 1.98, bodyH: 0.68, cabinH: 0.56, cabinLen: 2.15, cabinZ: 0.25,  groundY: 0.44 },
      suv:          { len: 4.9,  wid: 2.12, bodyH: 0.86, cabinH: 0.72, cabinLen: 2.85, cabinZ: 0.35,  groundY: 0.52 },
      luxury_suv:   { len: 5.15, wid: 2.18, bodyH: 0.88, cabinH: 0.70, cabinLen: 3.0,  cabinZ: 0.32,  groundY: 0.50 },
      coupe:        { len: 4.85, wid: 2.16, bodyH: 0.54, cabinH: 0.44, cabinLen: 1.9,  cabinZ: 0.15,  groundY: 0.36 },
      roadster:     { len: 4.78, wid: 2.14, bodyH: 0.54, cabinH: 0.40, cabinLen: 1.75, cabinZ: 0.22,  groundY: 0.35 },
      supercar:     { len: 4.85, wid: 2.16, bodyH: 0.54, cabinH: 0.44, cabinLen: 1.9,  cabinZ: 0.15,  groundY: 0.36 },
      hypercar:     { len: 5.05, wid: 2.20, bodyH: 0.52, cabinH: 0.42, cabinLen: 1.92, cabinZ: 0.15,  groundY: 0.34 },
      droptail:     { len: 5.55, wid: 2.18, bodyH: 0.64, cabinH: 0.42, cabinLen: 1.82, cabinZ: 0.20,  groundY: 0.37 },
      truck:          { len: 7.6,  wid: 2.48, bodyH: 0.95, cabinH: 1.45, cabinLen: 2.1,  cabinZ: -2.35, groundY: 0.58 },
      bus:            { len: 9.4,  wid: 2.52, bodyH: 2.25, cabinH: 0.3,  cabinLen: 8.6,  cabinZ: 0,     groundY: 0.56 },
      wide_bus:       { len: 9.6,  wid: 2.52, bodyH: 2.28, cabinH: 0.32, cabinLen: 8.8,  cabinZ: 0,     groundY: 0.56 },
      ambulance:      { len: 5.7,  wid: 2.18, bodyH: 1.65, cabinH: 0.28, cabinLen: 4.8,  cabinZ: 0.2,   groundY: 0.48 },
      fire_truck:     { len: 8.2,  wid: 2.50, bodyH: 1.95, cabinH: 0.35, cabinLen: 7.4,  cabinZ: 0,     groundY: 0.58 },
      hearse:         { len: 6.4,  wid: 2.10, bodyH: 0.72, cabinH: 0.78, cabinLen: 4.2,  cabinZ: 0.55,  groundY: 0.40 },
      campaign_truck: { len: 6.8,  wid: 2.38, bodyH: 0.92, cabinH: 1.4,  cabinLen: 2.0,  cabinZ: -2.1,  groundY: 0.54 },
      ev:             { len: 4.8,  wid: 2.04, bodyH: 0.64, cabinH: 0.52, cabinLen: 2.45, cabinZ: 0.1,   groundY: 0.42 }
    };

    const Car3DFactory = {
      build(carSpec, textures, options = {}) {
        const isPlayer = Boolean(options.isPlayer);
        const style = carSpec.style || 'sedan';
        const dim = VEHICLE_DIMENSIONS[style] || VEHICLE_DIMENSIONS.sedan;
        const { len, wid, bodyH, cabinH, cabinLen, cabinZ, groundY } = dim;

        const root = new THREE.Group();
        const bodyGroup = new THREE.Group();
        root.add(bodyGroup);

        const isLuxClass = ['luxury_sedan', 'luxury_suv', 'roadster', 'limousine', 'supercar', 'hypercar', 'droptail'].includes(style);
        const useHighShader = isPlayer || Boolean(options.withEngine);
        const paintMat = useHighShader
          ? new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(carSpec.color || '#ef4444'),
              roughness: isLuxClass ? 0.11 : 0.18,
              metalness: isLuxClass ? 0.82 : 0.56,
              clearcoat: 1.0,
              clearcoatRoughness: 0.05
            })
          : new THREE.MeshStandardMaterial({
              color: new THREE.Color(carSpec.color || '#ef4444'),
              roughness: isLuxClass ? 0.22 : 0.30,
              metalness: isLuxClass ? 0.72 : 0.48
            });
        const accentMat = useHighShader
          ? new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(carSpec.accent || '#1e293b'),
              roughness: 0.24,
              metalness: 0.72,
              clearcoat: 0.85
            })
          : new THREE.MeshStandardMaterial({
              color: new THREE.Color(carSpec.accent || '#1e293b'),
              roughness: 0.34,
              metalness: 0.6
            });

        // 접촉 그림자 & 하부 스커트
        const shadowPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(wid * 1.45, len * 1.25),
          new THREE.MeshBasicMaterial({ map: textures.contactShadowMap, transparent: true, depthWrite: false })
        );
        shadowPlane.rotation.x = -Math.PI / 2;
        shadowPlane.position.y = 0.03;
        root.add(shadowPlane);

        const skirt = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.98, 0.22, len * 0.98), sharedDarkTrimMat);
        skirt.position.y = groundY - 0.06;
        bodyGroup.add(skirt);

        const hoodMesh = this._buildChassis(bodyGroup, style, dim, paintMat, accentMat, carSpec, textures);
        const { sirenRedMesh, sirenBlueMesh } = this._buildAccessories(bodyGroup, style, dim, accentMat);
        const lightMats = this._buildLightsAndExhausts(bodyGroup, style, dim, textures, isPlayer, carSpec, Boolean(options.noPlate));
        const wheels = this._buildWheels(root, style, dim, isPlayer || Boolean(options.withEngine));
        const engineData = (isPlayer || options.withEngine)
          ? this._buildEngineBay(bodyGroup, carSpec, style, dim)
          : { engineGroup: new THREE.Group(), pistons: [], pulleyMesh: null };
        const cockpitData = isPlayer
          ? this._buildCockpitAndBooster(root, bodyGroup, dim, paintMat)
          : { cockpitGroup: null, steeringWheelGroup: null, shiftLever: null, dashCanvasCtx: null, dashTexture: null, arHudCtx: null, arHudTexture: null, cockpitAmbientMat: null, boosterFlames: [] };

        root.userData = {
          style,
          length: len,
          width: wid,
          bodyGroup,
          hoodMesh,
          wheels,
          tailLightMat: lightMats.tailLightMat,
          headLightMat: lightMats.headLightMat,
          headlightBeamMat: lightMats.headlightBeamMat,
          underglowMat: lightMats.underglowMat,
          leftBlinkMat: lightMats.leftBlinkMat,
          rightBlinkMat: lightMats.rightBlinkMat,
          sirenRedMesh,
          sirenBlueMesh,
          ...engineData,
          ...cockpitData
        };
        // AI 차량은 바닥 컨택트 섀도우가 있으므로 섀도우맵 투사를 꺼서 GPU 랙 대폭 절감
        if (!isPlayer && !options.withEngine) {
          root.traverse((obj) => { if (obj.isMesh) obj.castShadow = false; });
        }
        return root;
      },

      _buildChassis(bodyGroup, style, dim, paintMat, accentMat, carSpec = {}, textures = null) {
        const { len, wid, bodyH, cabinH, cabinLen, cabinZ, groundY } = dim;
        if (style === 'ambulance') {
          const van = new THREE.Mesh(new THREE.BoxGeometry(wid, bodyH, len), paintMat);
          van.position.set(0, groundY + bodyH * 0.5, 0);
          van.castShadow = true;
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.04, 0.28, len - 0.1), accentMat);
          stripe.position.set(0, groundY + bodyH * 0.44, 0);
          const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.86, 0.72, 0.12), sharedGlassMat);
          frontGlass.position.set(0, groundY + bodyH * 0.72, -len * 0.5 - 0.02);
          // 양측 적십자 마크
          [-1, 1].forEach((side) => {
            const cV = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.58, 0.18), accentMat);
            cV.position.set(side * (wid * 0.5 + 0.02), groundY + bodyH * 0.72, 0.6);
            const cH = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.58), accentMat);
            cH.position.set(side * (wid * 0.5 + 0.02), groundY + bodyH * 0.72, 0.6);
            bodyGroup.add(cV, cH);
          });
          bodyGroup.add(van, stripe, frontGlass);
          return null;
        }
        if (style === 'fire_truck') {
          const cab = new THREE.Mesh(new THREE.BoxGeometry(wid, bodyH, 2.5), paintMat);
          cab.position.set(0, groundY + bodyH * 0.5, -len * 0.5 + 1.3);
          cab.castShadow = true;
          const rearBox = new THREE.Mesh(new THREE.BoxGeometry(wid, bodyH * 0.94, len - 2.7), paintMat);
          rearBox.position.set(0, groundY + bodyH * 0.47, 1.3);
          rearBox.castShadow = true;
          const shutterMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.3, metalness: 0.85 });
          const shutter = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.05, bodyH * 0.62, len - 3.6), shutterMat);
          shutter.position.set(0, groundY + bodyH * 0.46, 1.35);
          const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.86, 0.85, 0.12), sharedGlassMat);
          frontGlass.position.set(0, groundY + bodyH * 0.68, -len * 0.5 - 0.02);
          // 상단 확장 사다리(래더)
          [-0.42, 0.42].forEach((lx) => {
            const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, len * 0.78), sharedChromeMat);
            rail.position.set(lx, groundY + bodyH + 0.26, 0.65);
            bodyGroup.add(rail);
          });
          for (let rz = -1.8; rz <= 3.2; rz += 0.65) {
            const rung = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.08, 0.08), sharedChromeMat);
            rung.position.set(0, groundY + bodyH + 0.26, rz);
            bodyGroup.add(rung);
          }
          bodyGroup.add(cab, rearBox, shutter, frontGlass);
          return null;
        }
        if (style === 'hearse') {
          const main = new THREE.Mesh(new THREE.BoxGeometry(wid, bodyH, len), paintMat);
          main.position.set(0, groundY + bodyH * 0.5, 0);
          main.castShadow = true;
          const glassBox = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.86, cabinH, cabinLen), sharedGlassMat);
          glassBox.position.set(0, groundY + bodyH + cabinH * 0.48, cabinZ);
          const roof = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.88, 0.1, cabinLen + 0.1), paintMat);
          roof.position.set(0, groundY + bodyH + cabinH + 0.02, cabinZ);
          const silverTrim = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.04, 0.06, len * 0.94), sharedChromeMat);
          silverTrim.position.set(0, groundY + bodyH * 0.82, 0);
          // 내부 백색 국화 장식대 실루엣
          const floral = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.52, 0.38, 2.2), new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.75 }));
          floral.position.set(0, groundY + bodyH + 0.22, 1.15);
          bodyGroup.add(main, glassBox, roof, silverTrim, floral);
          return null;
        }
        if (style === 'campaign_truck') {
          const cab = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.92, 1.8, 2.1), paintMat);
          cab.position.set(0, groundY + 0.9, -len * 0.5 + 1.1);
          cab.castShadow = true;
          const wind = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.82, 0.78, 0.12), sharedGlassMat);
          wind.position.set(0, groundY + 1.24, -len * 0.5 - 0.02);
          const stage = new THREE.Mesh(new THREE.BoxGeometry(wid * 1.0, 0.45, len - 2.3), paintMat);
          stage.position.set(0, groundY + 0.25, 1.15);
          const ledTex = carSpec.campaignVariant === 'democratic' ? textures?.campaignDemMap : textures?.campaignPresMap;
          const panelMat = new THREE.MeshStandardMaterial({
            map: ledTex || null,
            color: '#ffffff',
            emissive: new THREE.Color('#ffffff'),
            emissiveMap: ledTex || null,
            emissiveIntensity: 0.78,
            roughness: 0.25
          });
          const ledBox = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.96, 2.2, len - 2.6), panelMat);
          ledBox.position.set(0, groundY + 1.55, 1.15);
          ledBox.castShadow = true;
          // 상단 선거 유세 확성기(스피커 혼 2개)
          [-0.65, 0.65].forEach((sx) => {
            const horn = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.52, 10), sharedChromeMat);
            horn.rotation.x = Math.PI / 2;
            horn.position.set(sx, groundY + 2.86, -0.45);
            bodyGroup.add(horn);
          });
          bodyGroup.add(cab, wind, stage, ledBox);
          return null;
        }
        if (style === 'truck') {
          const cab = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.95, 1.95, 2.3), paintMat);
          cab.position.set(0, groundY + 0.92, -len * 0.5 + 1.25);
          cab.castShadow = true;
          const wind = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.86, 0.82, 0.12), sharedGlassMat);
          wind.position.set(0, groundY + 1.32, -len * 0.5 + 0.1);
          const cargo = new THREE.Mesh(
            new THREE.BoxGeometry(wid * 1.02, 2.42, len - 2.6),
            new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.45, metalness: 0.25 })
          );
          cargo.position.set(0, groundY + 1.25, 1.22);
          cargo.castShadow = true;
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(wid * 1.04, 0.24, len - 2.7), accentMat);
          stripe.position.set(0, groundY + 1.25, 1.22);
          bodyGroup.add(cab, wind, cargo, stripe);
          return null;
        }
        if (style === 'bus' || style === 'wide_bus') {
          const busMain = new THREE.Mesh(new THREE.BoxGeometry(wid, bodyH, len), paintMat);
          busMain.position.set(0, groundY + bodyH * 0.5, 0);
          busMain.castShadow = true;
          const busStripe = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.04, 0.36, len - 0.1), accentMat);
          busStripe.position.set(0, groundY + bodyH * 0.32, 0);
          const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.05, 0.92, len - 0.8), sharedGlassMat);
          sideGlass.position.set(0, groundY + bodyH * 0.68, 0.1);
          const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.88, 1.25, 0.12), sharedGlassMat);
          frontGlass.position.set(0, groundY + bodyH * 0.64, -len * 0.5 - 0.02);
          bodyGroup.add(busMain, busStripe, sideGlass, frontGlass);
          if (style === 'wide_bus') {
            // 빨간 광역버스 전용 전면 발광 LED 행선판 + 지붕 에어컨 유닛 + 골드 하단 띠
            const ledBoard = new THREE.Mesh(
              new THREE.PlaneGeometry(wid * 0.72, 0.36),
              new THREE.MeshBasicMaterial({ map: textures?.wideBusLedMap || null, color: '#ffffff' })
            );
            ledBoard.position.set(0, groundY + bodyH - 0.22, -len * 0.5 - 0.06);
            ledBoard.rotation.y = Math.PI;
            const ledFront = new THREE.Mesh(
              new THREE.PlaneGeometry(wid * 0.72, 0.36),
              new THREE.MeshBasicMaterial({ map: textures?.wideBusLedMap || null, color: '#ffffff' })
            );
            ledFront.position.set(0, groundY + bodyH - 0.22, -len * 0.5 - 0.07);
            const acUnit = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 3.6), accentMat);
            acUnit.position.set(0, groundY + bodyH + 0.14, 0.4);
            const goldBand = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.05, 0.12, len - 0.2), sharedGoldTrimMat);
            goldBand.position.set(0, groundY + bodyH * 0.16, 0);
            bodyGroup.add(ledBoard, ledFront, acUnit, goldBand);
          }
          return null;
        }

        const mainBody = new THREE.Mesh(new THREE.BoxGeometry(wid, bodyH, len), paintMat);
        mainBody.position.set(0, groundY + bodyH * 0.5, 0);
        mainBody.castShadow = true;
        mainBody.receiveShadow = true;

        // 럭셔리 에어로 프론트 스플리터 & 측면 크롬 사이드 실 트림
        const trimMat = (style === 'limousine' || style === 'luxury_sedan' || style === 'hypercar' || style === 'droptail') ? sharedGoldTrimMat : sharedChromeMat;
        const splitter = new THREE.Mesh(new THREE.BoxGeometry(wid * 1.02, 0.07, 0.34), sharedDarkTrimMat);
        splitter.position.set(0, groundY - 0.04, -len * 0.5 - 0.04);
        const splitterLip = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.96, 0.035, 0.08), trimMat);
        splitterLip.position.set(0, groundY - 0.02, -len * 0.5 - 0.19);
        bodyGroup.add(splitter, splitterLip);

        [-1, 1].forEach((side) => {
          const sill = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.065, len * 0.72), trimMat);
          sill.position.set(side * (wid * 0.5 + 0.01), groundY + 0.06, 0);
          const beltLine = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, len * 0.82), trimMat);
          beltLine.position.set(side * (wid * 0.5 + 0.01), groundY + bodyH - 0.06, 0.06);
          bodyGroup.add(sill, beltLine);
        });

        const hoodMat = style === 'limousine' ? sharedGoldTrimMat.clone() : paintMat.clone();
        const hoodMesh = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.86, 0.14, len * 0.34), hoodMat);
        hoodMesh.position.set(0, groundY + bodyH + 0.04, -len * 0.29);
        hoodMesh.rotation.x = 0.07;
        hoodMesh.castShadow = true;

        // 럭셔리 후드 엠블럼 오너먼트
        const emblemBase = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.04, 10), trimMat);
        emblemBase.position.set(0, groundY + bodyH + 0.09, -len * 0.45);
        bodyGroup.add(emblemBase);

        if (style === 'roadster' || style === 'droptail') {
          // 오픈탑 로드스터 & 롤스로이스 라 로즈 누아르 드롭테일 전용 오픈 럭셔리 캐빈
          const isDroptail = style === 'droptail';
          const windshield = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.84, 0.44, 0.08), sharedGlassMat);
          windshield.position.set(0, groundY + bodyH + 0.22, -0.62);
          windshield.rotation.x = -0.46;
          const wsFrame = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.88, 0.055, 0.095), isDroptail ? sharedGoldTrimMat : sharedChromeMat);
          wsFrame.position.set(0, groundY + bodyH + 0.43, -0.52);
          const tub = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.80, 0.2, 1.45), sharedDarkTrimMat);
          tub.position.set(0, groundY + bodyH + 0.02, 0.14);
          [-0.44, 0.44].forEach((sx) => {
            const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.54, 0.16), sharedLeatherMat);
            seatBack.position.set(sx, groundY + bodyH + 0.22, 0.56);
            seatBack.rotation.x = -0.18;
            const headRest = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.18, 0.12), isDroptail ? sharedGoldTrimMat : sharedLeatherMat);
            headRest.position.set(sx, groundY + bodyH + 0.53, 0.62);
            const rollBar = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.034, 8, 16, Math.PI), isDroptail ? sharedGoldTrimMat : sharedChromeMat);
            rollBar.position.set(sx, groundY + bodyH + 0.43, 0.78);
            bodyGroup.add(seatBack, headRest, rollBar);
          });
          bodyGroup.add(windshield, wsFrame, tub);

          if (isDroptail) {
            // 전국 최고가 초호화 코치빌드 전용: 마호가니 요트 우드 테일 데크 + 황금 환희의 여신상 + 투르비용 콕핏 시계 + 골드 코치라인
            const woodMat = new THREE.MeshPhysicalMaterial({ color: '#5c2810', roughness: 0.18, metalness: 0.12, clearcoat: 1.0, clearcoatRoughness: 0.05 });
            const yachtDeck = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.84, 0.08, 1.65), woodMat);
            yachtDeck.position.set(0, groundY + bodyH + 0.04, 1.72);
            const deckGoldTrim = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.88, 0.035, 1.72), sharedGoldTrimMat);
            deckGoldTrim.position.set(0, groundY + bodyH + 0.02, 1.72);
            // 본닛 최전방 황금 환희의 여신상 (Spirit of Ecstasy)
            const statuePedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.08, 10), sharedGoldTrimMat);
            statuePedestal.position.set(0, groundY + bodyH + 0.12, -len * 0.47);
            const statueBody = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.24, 8), sharedGoldTrimMat);
            statueBody.position.set(0, groundY + bodyH + 0.26, -len * 0.47);
            const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.03), sharedGoldTrimMat);
            wingL.position.set(-0.08, groundY + bodyH + 0.27, -len * 0.44);
            wingL.rotation.z = 0.42;
            const wingR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.03), sharedGoldTrimMat);
            wingR.position.set(0.08, groundY + bodyH + 0.27, -len * 0.44);
            wingR.rotation.z = -0.42;
            // 센터 황금 투르비용 시계 & 보석형 골드 사이드 핀
            const clockJewel = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 14), sharedGoldTrimMat);
            clockJewel.rotation.x = Math.PI / 2;
            clockJewel.position.set(0, groundY + bodyH + 0.22, -0.34);
            bodyGroup.add(yachtDeck, deckGoldTrim, statuePedestal, statueBody, wingL, wingR, clockJewel);
          }
        } else {
          const cabin = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.84, cabinH, cabinLen), sharedGlassMat);
          cabin.position.set(0, groundY + bodyH + cabinH * 0.45, cabinZ);
          cabin.castShadow = true;

          const roofMat = style === 'police' ? accentMat : style === 'limousine' ? sharedGoldTrimMat : paintMat;
          const roof = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.82, 0.09, cabinLen * 0.8), roofMat);
          roof.position.set(0, groundY + bodyH + cabinH * 0.92, cabinZ + 0.06);

          // 파노라마 글래스 선루프
          if (['luxury_sedan', 'luxury_suv', 'limousine', 'ev', 'coupe'].includes(style)) {
            const sunRoof = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.62, 0.04, cabinLen * 0.58), sharedGlassMat);
            sunRoof.position.set(0, groundY + bodyH + cabinH * 0.96, cabinZ + 0.04);
            bodyGroup.add(sunRoof);
          }
          bodyGroup.add(cabin, roof);
        }

        // 시그니처 럭셔리 크롬/골드 판테온 프론트 그릴 + 수직 슬랫
        const grilleW = ['luxury_sedan', 'luxury_suv', 'limousine', 'droptail'].includes(style) ? wid * 0.68 : wid * 0.58;
        const grilleH = ['luxury_suv', 'suv', 'droptail'].includes(style) ? bodyH * 0.56 : bodyH * 0.44;
        const grille = new THREE.Mesh(new THREE.BoxGeometry(grilleW, grilleH, 0.12), sharedDarkTrimMat);
        grille.position.set(0, groundY + bodyH * 0.42, -len * 0.5 - 0.03);
        const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(grilleW + 0.08, grilleH + 0.07, 0.08), trimMat);
        grilleFrame.position.set(0, groundY + bodyH * 0.42, -len * 0.5 - 0.01);
        bodyGroup.add(mainBody, hoodMesh, grilleFrame, grille);

        const slatCount = style === 'droptail' ? 9 : ['luxury_sedan', 'luxury_suv', 'limousine'].includes(style) ? 7 : 5;
        for (let si = 0; si < slatCount; si++) {
          const sx = -grilleW * 0.42 + (grilleW * 0.84) * (si / (slatCount - 1));
          const slat = new THREE.Mesh(new THREE.BoxGeometry(0.028, grilleH * 0.86, 0.04), trimMat);
          slat.position.set(sx, groundY + bodyH * 0.42, -len * 0.5 - 0.08);
          bodyGroup.add(slat);
        }

        [-1, 1].forEach((side) => {
          const mir = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.13, 0.22), paintMat);
          mir.position.set(side * (wid * 0.52), groundY + bodyH + 0.18, -0.45);
          const mirChrome = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.2), trimMat);
          mirChrome.position.set(side * (wid * 0.52), groundY + bodyH + 0.24, -0.45);
          bodyGroup.add(mir, mirChrome);
        });
        return hoodMesh;
      },

      _buildAccessories(bodyGroup, style, dim, accentMat) {
        const { len, wid, bodyH, cabinH, cabinLen, cabinZ, groundY } = dim;
        let sirenRedMesh = null;
        let sirenBlueMesh = null;

        if (style === 'taxi') {
          const taxiSign = new THREE.Mesh(
            new THREE.BoxGeometry(0.62, 0.22, 0.26),
            new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#facc15', emissiveIntensity: 1.5 })
          );
          taxiSign.position.set(0, groundY + bodyH + cabinH + 0.12, cabinZ - 0.1);
          bodyGroup.add(taxiSign);
        } else if (style === 'suv') {
          [-0.68, 0.68].forEach((rx) => {
            const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, cabinLen * 0.85), sharedChromeMat);
            rail.position.set(rx, groundY + bodyH + cabinH + 0.06, cabinZ + 0.05);
            bodyGroup.add(rail);
          });
        } else if (style === 'coupe' || style === 'supercar' || style === 'hypercar') {
          const wingW = (style === 'supercar' || style === 'hypercar') ? wid * 1.04 : wid * 0.88;
          const wingH = style === 'supercar' ? 0.32 : 0.22;
          const wing = new THREE.Mesh(new THREE.BoxGeometry(wingW, 0.07, 0.34), accentMat);
          wing.position.set(0, groundY + bodyH + wingH, len * 0.44);
          bodyGroup.add(wing);
          [-wingW * 0.34, wingW * 0.34].forEach((sx) => {
            const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, wingH, 0.22), sharedDarkTrimMat);
            strut.position.set(sx, groundY + bodyH + wingH * 0.5, len * 0.44);
            bodyGroup.add(strut);
          });
          if (style === 'hypercar') {
            const underglow = new THREE.Mesh(
              new THREE.PlaneGeometry(wid * 0.9, len * 0.88),
              new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.45, side: THREE.DoubleSide })
            );
            underglow.rotation.x = -Math.PI / 2;
            underglow.position.y = 0.08;
            bodyGroup.add(underglow);
          }
        } else if (style === 'police' || style === 'ambulance' || style === 'fire_truck' || style === 'campaign_truck') {
          const barY = (style === 'ambulance' || style === 'fire_truck')
            ? groundY + bodyH + 0.08
            : style === 'campaign_truck'
              ? groundY + 1.88
              : groundY + bodyH + cabinH + 0.06;
          const barZ = (style === 'ambulance' || style === 'fire_truck' || style === 'campaign_truck') ? -len * 0.5 + 1.05 : cabinZ - 0.05;
          const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.1, 0.28), sharedDarkTrimMat);
          barBase.position.set(0, barY, barZ);
          const colA = style === 'campaign_truck' ? '#facc15' : '#ef4444';
          const colB = style === 'fire_truck' ? '#ef4444' : style === 'ambulance' ? '#ffffff' : style === 'campaign_truck' ? '#38bdf8' : '#3b82f6';
          sirenRedMesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.5, 0.18, 0.26),
            new THREE.MeshStandardMaterial({ color: colA, emissive: colA, emissiveIntensity: 3.2 })
          );
          sirenRedMesh.position.set(-0.3, barY + 0.1, barZ);
          sirenBlueMesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.5, 0.18, 0.26),
            new THREE.MeshStandardMaterial({ color: colB, emissive: colB, emissiveIntensity: 3.2 })
          );
          sirenBlueMesh.position.set(0.3, barY + 0.1, barZ);
          bodyGroup.add(barBase, sirenRedMesh, sirenBlueMesh);
        } else if (style === 'ev') {
          const pixelBar = new THREE.Mesh(
            new THREE.BoxGeometry(wid * 0.88, 0.1, 0.08),
            new THREE.MeshStandardMaterial({ color: '#67e8f9', emissive: '#22d3ee', emissiveIntensity: 2.2 })
          );
          pixelBar.position.set(0, groundY + bodyH * 0.65, -len * 0.5 - 0.04);
          bodyGroup.add(pixelBar);
        }

        return { sirenRedMesh, sirenBlueMesh };
      },

      _buildLightsAndExhausts(bodyGroup, style, dim, textures, isPlayer, carSpec = {}, noPlate = false) {
        const { len, wid, bodyH, groundY } = dim;
        const headLightMat = new THREE.MeshStandardMaterial({ color: '#fefce8', emissive: new THREE.Color('#fffbeb'), emissiveIntensity: 2.2, roughness: 0.1 });
        const tailLightMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: new THREE.Color('#ff2442'), emissiveIntensity: 1.35, roughness: 0.18 });
        const leftBlinkMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: new THREE.Color('#f59e0b'), emissiveIntensity: 0.0, roughness: 0.2 });
        const rightBlinkMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: new THREE.Color('#f59e0b'), emissiveIntensity: 0.0, roughness: 0.2 });

        const lightY = ['bus', 'wide_bus', 'ambulance', 'fire_truck'].includes(style) ? groundY + 0.55 : groundY + bodyH * 0.58;
        [-1, 1].forEach((side) => {
          const hl = new THREE.Mesh(sharedHeadLightGeo, headLightMat);
          hl.position.set(side * (wid * 0.34), lightY, -len * 0.5 - 0.03);
          const drl = new THREE.Mesh(sharedDrlGeo, sharedDrlMat);
          drl.position.set(side * (wid * 0.34), lightY + 0.1, -len * 0.5 - 0.04);
          const tl = new THREE.Mesh(sharedTailLightGeo, tailLightMat);
          tl.position.set(side * (wid * 0.34), lightY, len * 0.5 + 0.03);
          const bl = new THREE.Mesh(sharedBlinkRGeo, side < 0 ? leftBlinkMat : rightBlinkMat);
          bl.position.set(side * (wid * 0.45), lightY - 0.12, len * 0.5 + 0.03);
          const blF = new THREE.Mesh(sharedBlinkFGeo, side < 0 ? leftBlinkMat : rightBlinkMat);
          blF.position.set(side * (wid * 0.45), lightY - 0.12, -len * 0.5 - 0.03);
          bodyGroup.add(hl, drl, tl, bl, blF);
        });

        // 프리미엄 풀와이드 LED 리어 라이트바 & 디퓨저
        if (!['truck', 'bus', 'wide_bus', 'ambulance', 'fire_truck', 'campaign_truck'].includes(style)) {
          const rearBar = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.78, 0.065, 0.07), tailLightMat);
          rearBar.position.set(0, lightY + 0.02, len * 0.5 + 0.035);
          const rearDiffuser = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.84, 0.16, 0.12), sharedDarkTrimMat);
          rearDiffuser.position.set(0, groundY + 0.06, len * 0.5 + 0.02);
          bodyGroup.add(rearBar, rearDiffuser);
        }

        // AI 차량 전용: 각 차량마다 고유 한국 번호판(앞면 + 뒷면 양쪽 부착, 차종별 흰색/노란 영업용/파란 EV/998·999 긴급)
        if (!isPlayer && !noPlate && textures?.createUniqueAIPlateTexture) {
          const uniqueTex = textures.createUniqueAIPlateTexture(carSpec);
          const plateMat = new THREE.MeshStandardMaterial({
            map: uniqueTex,
            roughness: 0.32,
            metalness: 0.18,
            emissive: new THREE.Color('#ffffff'),
            emissiveMap: uniqueTex,
            emissiveIntensity: 0.32
          });
          const plateW = ['bus', 'wide_bus', 'truck', 'fire_truck'].includes(style) ? 0.68 : 0.58;
          const plateH = ['bus', 'wide_bus', 'truck', 'fire_truck'].includes(style) ? 0.19 : 0.16;
          const plateY = ['bus', 'wide_bus', 'truck', 'fire_truck'].includes(style) ? groundY + 0.28 : groundY + 0.22;

          const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(plateW, plateH), plateMat);
          rearPlate.position.set(0, plateY, len * 0.5 + 0.06);
          const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(plateW, plateH), plateMat);
          frontPlate.rotation.y = Math.PI;
          frontPlate.position.set(0, plateY, -len * 0.5 - 0.10);
          bodyGroup.add(rearPlate, frontPlate);
        }

        // 야간/노을 헤드라이트 바닥 투사 빔 (Additive Soft Cone Card)
        const headlightBeamMat = new THREE.MeshBasicMaterial({
          map: textures?.headlightBeamMap || null,
          color: '#e0f2fe',
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide
        });
        const beamLen = isPlayer ? 22 : 12;
        const beamWid = isPlayer ? wid * 2.5 : wid * 1.8;
        const beamMesh = new THREE.Mesh(new THREE.PlaneGeometry(beamWid, beamLen), headlightBeamMat);
        beamMesh.rotation.x = -Math.PI / 2;
        beamMesh.position.set(0, 0.06, -len * 0.5 - beamLen * 0.5 + 0.4);
        bodyGroup.add(beamMesh);

        // 플레이어 전용 럭셔리 언더글로우 (야간·부스터 연동)
        let underglowMat = null;
        if (isPlayer) {
          underglowMat = new THREE.MeshBasicMaterial({
            map: textures?.lightPoolMap || null,
            color: style === 'hypercar' || style === 'ev' ? '#38bdf8' : '#f5d08a',
            transparent: true,
            opacity: 0.25,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide
          });
          const ugMesh = new THREE.Mesh(new THREE.PlaneGeometry(wid * 1.9, len * 1.45), underglowMat);
          ugMesh.rotation.x = -Math.PI / 2;
          ugMesh.position.set(0, 0.045, 0);
          bodyGroup.add(ugMesh);
        }

        const exhaustOffsets = (style === 'supercar' || style === 'hypercar' || style === 'droptail') ? [-0.55, -0.35, 0.35, 0.55] : [-0.46, 0.46];
        exhaustOffsets.forEach((ex) => {
          const pipe = new THREE.Mesh(sharedExhaustGeo, sharedChromeMat);
          pipe.position.set(ex, groundY + 0.06, len * 0.5 + 0.08);
          bodyGroup.add(pipe);
        });
        return { tailLightMat, headLightMat, headlightBeamMat, underglowMat, leftBlinkMat, rightBlinkMat };
      },

      _buildWheels(root, style, dim, isPlayer = false) {
        const { len, wid } = dim;
        const wheels = [];
        const wheelZ = (style === 'truck' || style === 'fire_truck') ? [-len * 0.36, len * 0.15, len * 0.36] : [-len * 0.32, len * 0.32];
        const wheelScale = ['truck', 'bus', 'wide_bus', 'fire_truck', 'campaign_truck'].includes(style) ? 1.24 : ['suv', 'luxury_suv', 'ambulance'].includes(style) ? 1.14 : 1.02;
        const isLuxRim = ['luxury_sedan', 'luxury_suv', 'roadster', 'limousine', 'supercar', 'hypercar', 'droptail'].includes(style);

        wheelZ.forEach((wz) => {
          [-1, 1].forEach((side) => {
            const wGroup = new THREE.Group();
            wGroup.position.set(side * (wid * 0.5 - 0.06), 0.42 * wheelScale, wz);
            const tire = new THREE.Mesh(sharedWheelTireGeo, sharedTireMat);
            tire.scale.setScalar(wheelScale);
            tire.castShadow = isPlayer;
            const rim = new THREE.Mesh(sharedWheelRimGeo, isLuxRim ? sharedChromeMat : sharedRimMat);
            rim.scale.setScalar(wheelScale);
            const hub = new THREE.Mesh(sharedHubGeo, isLuxRim ? sharedGoldTrimMat : sharedChromeMat);
            hub.scale.setScalar(wheelScale);
            wGroup.add(tire, rim, hub);

            if (isPlayer) {
              const disc = new THREE.Mesh(sharedWheelRimGeo, sharedDiscMat);
              disc.scale.set(wheelScale * 0.75, wheelScale * 0.85, wheelScale * 0.85);
              const cal = new THREE.Mesh(sharedCaliperGeo, isLuxRim ? sharedGoldTrimMat : sharedCaliperMat);
              cal.position.set(side * 0.12, 0.06, 0.12);
              wGroup.add(disc, cal);
              for (let s = 0; s < 5; s++) {
                const spoke = new THREE.Mesh(sharedSpokeGeo, isLuxRim ? sharedChromeMat : sharedRimMat);
                spoke.position.x = side * 0.175 * wheelScale;
                spoke.rotation.x = (s / 5) * Math.PI;
                spoke.scale.setScalar(wheelScale);
                wGroup.add(spoke);
              }
            }

            root.add(wGroup);
            wheels.push(wGroup);
          });
        });
        return wheels;
      },

      _buildEngineBay(bodyGroup, carSpec, style, dim) {
        const { len, bodyH, groundY } = dim;
        const engineGroup = new THREE.Group();
        const pistons = [];
        const engZ = (style === 'supercar' || style === 'hypercar') ? 0.65 : -len * 0.28;
        engineGroup.position.set(0, groundY + bodyH * 0.46, engZ);

        const block = new THREE.Mesh(
          new THREE.BoxGeometry(0.82, 0.36, 1.05),
          new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.35, metalness: 0.85 })
        );
        engineGroup.add(block);

        [-0.26, 0.26].forEach((vx) => {
          const cover = new THREE.Mesh(
            new THREE.BoxGeometry(0.22, 0.12, 0.96),
            new THREE.MeshStandardMaterial({ color: carSpec.isElectric ? '#0284c7' : '#dc2626', roughness: 0.28, metalness: 0.72 })
          );
          cover.position.set(vx, 0.22, 0);
          engineGroup.add(cover);
        });

        const pGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.18, 10);
        for (let i = 0; i < 6; i++) {
          const p = new THREE.Mesh(pGeo, sharedChromeMat);
          p.position.set(i % 2 === 0 ? -0.18 : 0.18, 0.26, (Math.floor(i / 2) - 1) * 0.3);
          engineGroup.add(p);
          pistons.push({ mesh: p, phase: i * 1.05 });
        }

        const turbo = new THREE.Mesh(
          new THREE.TorusGeometry(0.12, 0.05, 8, 16),
          new THREE.MeshStandardMaterial({ color: '#f97316', emissive: '#f97316', emissiveIntensity: 0.5, metalness: 0.8, roughness: 0.25 })
        );
        turbo.position.set(0, 0.24, -0.42);
        engineGroup.add(turbo);
        engineGroup.userData.turboMat = turbo.material;

        const pulleyMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 14), sharedChromeMat);
        pulleyMesh.rotation.x = Math.PI / 2;
        pulleyMesh.position.set(0, 0.04, -0.56);
        engineGroup.add(pulleyMesh);

        bodyGroup.add(engineGroup);
        return { engineGroup, pistons, pulleyMesh };
      },

      _buildCockpitAndBooster(root, bodyGroup, dim, paintMat) {
        const { len, bodyH, groundY } = dim;
        const cockpitGroup = new THREE.Group();
        cockpitGroup.visible = false;
        cockpitGroup.position.set(0, groundY + bodyH * 0.72, -0.15);

        // 1인칭 시점 앞유리 너머로 은은하게 보이는 내 차 보닛 힌트
        const bonnetHint = new THREE.Mesh(
          new THREE.BoxGeometry(1.66, 0.08, 1.35),
          paintMat ? paintMat.clone() : sharedDarkTrimMat
        );
        bonnetHint.position.set(0, -0.02, -1.48);
        bonnetHint.rotation.x = 0.06;
        cockpitGroup.add(bonnetHint);

        // 프리미엄 카본·알칸타라 대시보드 + 골드/시안 랩어라운드 무드등(앰비언트 라이트)
        const dashMat = new THREE.MeshPhysicalMaterial({ color: '#0c111d', roughness: 0.58, metalness: 0.28, clearcoat: 0.35 });
        const dashBase = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.44, 0.66), dashMat);
        dashBase.position.set(0, -0.06, -0.68);
        const dashUpperLip = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.06, 0.44), new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.4 }));
        dashUpperLip.position.set(0, 0.16, -0.62);

        const cockpitAmbientMat = new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: new THREE.Color('#38bdf8'),
          emissiveIntensity: 2.6,
          roughness: 0.12
        });
        const ambientUpper = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.022, 0.035), cockpitAmbientMat);
        ambientUpper.position.set(0, 0.055, -0.35);
        const ambientLower = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.016, 0.03), cockpitAmbientMat);
        ambientLower.position.set(0, -0.15, -0.36);

        // 좌/우 크롬 원형 에어벤트(터빈 송풍구 4구) + 무드등 링
        [-0.74, -0.12, 0.34, 0.74].forEach((vx) => {
          const ventOuter = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 8, 18), sharedChromeMat);
          ventOuter.position.set(vx, -0.03, -0.34);
          const ventGlow = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.006, 6, 16), cockpitAmbientMat);
          ventGlow.position.set(vx, -0.03, -0.335);
          cockpitGroup.add(ventOuter, ventGlow);
        });
        cockpitGroup.add(dashBase, dashUpperLip, ambientUpper, ambientLower);

        // 초고해상도 와이드 파노라마 디지털 클러스터 (768x220)
        const dashCanvas = document.createElement('canvas');
        dashCanvas.width = 768;
        dashCanvas.height = 220;
        const dashCanvasCtx = dashCanvas.getContext('2d');
        const dashTexture = new THREE.CanvasTexture(dashCanvas);
        dashTexture.colorSpace = THREE.SRGBColorSpace;
        const dashFrame = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.39, 0.03), sharedGoldTrimMat);
        dashFrame.position.set(-0.04, 0.16, -0.405);
        dashFrame.rotation.x = -0.16;
        const dashScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.34, 0.36), new THREE.MeshBasicMaterial({ map: dashTexture }));
        dashScreen.position.set(-0.04, 0.16, -0.388);
        dashScreen.rotation.x = -0.16;
        cockpitGroup.add(dashFrame, dashScreen);

        // 앞유리 홀로그램 AR 헤드업 디스플레이 (AR HUD)
        const arCanvas = document.createElement('canvas');
        arCanvas.width = 384;
        arCanvas.height = 160;
        const arHudCtx = arCanvas.getContext('2d');
        const arHudTexture = new THREE.CanvasTexture(arCanvas);
        arHudTexture.colorSpace = THREE.SRGBColorSpace;
        const arHudMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(0.56, 0.23),
          new THREE.MeshBasicMaterial({ map: arHudTexture, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        arHudMesh.position.set(-0.36, 0.39, -0.58);
        arHudMesh.rotation.x = -0.06;
        cockpitGroup.add(arHudMesh);

        // 슈퍼카 럭셔리 스티어링 휠 (골드 12시 마커 + 패들시프터 + 골드 중앙 엠블럼)
        const steeringWheelGroup = new THREE.Group();
        steeringWheelGroup.position.set(-0.40, 0.08, -0.21);
        steeringWheelGroup.rotation.x = -0.34;
        const rim = new THREE.Mesh(
          new THREE.TorusGeometry(0.22, 0.027, 14, 36),
          new THREE.MeshPhysicalMaterial({ color: '#0f172a', roughness: 0.38, metalness: 0.4, clearcoat: 0.7 })
        );
        const topMarker = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.052, 0.062), sharedGoldTrimMat);
        topMarker.position.set(0, 0.22, 0);
        const wheelGlowArc = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.006, 6, 20, Math.PI * 0.5), cockpitAmbientMat);
        wheelGlowArc.rotation.z = Math.PI * 0.25;
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.05, 18), sharedDarkTrimMat);
        hub.rotation.x = Math.PI / 2;
        const hubRing = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.008, 8, 18), sharedGoldTrimMat);
        hubRing.position.z = 0.026;
        const spokeH = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.036, 0.03), sharedChromeMat);
        const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.2, 0.03), sharedChromeMat);
        spokeV.position.set(0, -0.1, 0);
        // 좌/우 알루미늄 패들 시프터
        [-0.17, 0.17].forEach((px) => {
          const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.014), sharedGoldTrimMat);
          paddle.position.set(px, 0.04, -0.04);
          steeringWheelGroup.add(paddle);
        });
        steeringWheelGroup.add(rim, topMarker, wheelGlowArc, hub, hubRing, spokeH, spokeV);
        cockpitGroup.add(steeringWheelGroup);

        // 센터 콘솔 + 앰비언트 사이드 라인 + 크리스탈 기어노브
        const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.94), dashMat);
        consoleBox.position.set(0.08, -0.22, -0.12);
        [-0.17, 0.17].forEach((cx) => {
          const cLine = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.015, 0.86), cockpitAmbientMat);
          cLine.position.set(0.08 + cx, -0.085, -0.12);
          cockpitGroup.add(cLine);
        });
        const shiftLever = new THREE.Group();
        shiftLever.position.set(0.08, -0.08, -0.16);
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.22, 10), sharedGoldTrimMat);
        stick.position.y = 0.1;
        const knob = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.048, 1),
          new THREE.MeshPhysicalMaterial({ color: '#e0f2fe', emissive: '#38bdf8', emissiveIntensity: 0.65, roughness: 0.05, metalness: 0.2, clearcoat: 1.0 })
        );
        knob.position.y = 0.22;
        shiftLever.add(stick, knob);
        cockpitGroup.add(consoleBox, shiftLever);

        // A필러 + A필러 무드등 라인 + 루프 헤더 + 프레임리스 룸미러
        [-0.86, 0.86].forEach((px) => {
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.76, 0.12), sharedDarkTrimMat);
          pillar.position.set(px, 0.42, -0.45);
          pillar.rotation.x = 0.42;
          const pGlow = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.68, 0.02), cockpitAmbientMat);
          pGlow.position.set(px - Math.sign(px) * 0.048, 0.42, -0.40);
          pGlow.rotation.x = 0.42;
          cockpitGroup.add(pillar, pGlow);
        });
        const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.1, 0.30), sharedDarkTrimMat);
        roofHeader.position.set(0, 0.75, -0.26);
        const roofAmbient = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.014, 0.02), cockpitAmbientMat);
        roofAmbient.position.set(0, 0.70, -0.22);
        const mirrorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.105, 0.042), sharedGoldTrimMat);
        mirrorFrame.position.set(0, 0.63, -0.35);
        const rearMirror = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.088, 0.046), new THREE.MeshPhysicalMaterial({ color: '#1e3a5f', metalness: 0.96, roughness: 0.05, clearcoat: 1.0 }));
        rearMirror.position.set(0, 0.63, -0.348);
        cockpitGroup.add(roofHeader, roofAmbient, mirrorFrame, rearMirror);
        root.add(cockpitGroup);

        const boosterFlames = [];
        const flameMat = ShaderLibrary.createBoosterFlameMaterial();
        const flameGeo = new THREE.ConeGeometry(0.2, 2.2, 12, 1, true);
        flameGeo.rotateX(Math.PI / 2);
        [-0.46, 0.46].forEach((fx) => {
          const flame = new THREE.Mesh(flameGeo, flameMat);
          flame.position.set(fx, groundY + 0.08, len * 0.5 + 1.15);
          flame.visible = false;
          bodyGroup.add(flame);
          boosterFlames.push(flame);
        });

        return { cockpitGroup, steeringWheelGroup, shiftLever, dashCanvasCtx, dashTexture, arHudCtx, arHudTexture, cockpitAmbientMat, boosterFlames };
      },

      updateCockpitDashboard(carRoot, telemetry) {
        const ud = carRoot?.userData;
        const ctx2 = ud?.dashCanvasCtx;
        const tex = ud?.dashTexture;
        if (!ctx2 || !tex) return;
        const w = 768;
        const h = 220;

        // 럭셔리 다크 그라데이션 배경
        const bg = ctx2.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0, '#040915');
        bg.addColorStop(0.5, '#0b1429');
        bg.addColorStop(1, '#040915');
        ctx2.fillStyle = bg;
        ctx2.fillRect(0, 0, w, h);

        // 상단 샴페인 골드 헤어라인 + F1 RPM 시프트 LED 12구 바
        const rpmFrac = Math.min(1, Math.max(0, (telemetry.rpm - 800) / 7700));
        for (let i = 0; i < 12; i++) {
          const lit = (i / 12) <= rpmFrac;
          ctx2.fillStyle = !lit ? '#1e293b' : i < 6 ? '#34d399' : i < 9 ? '#fbbf24' : '#ef4444';
          ctx2.fillRect(190 + i * 32, 10, 24, 9);
        }

        // 좌/우 방향지시등 인디케이터
        ctx2.font = '900 28px sans-serif';
        ctx2.textAlign = 'center';
        ctx2.fillStyle = telemetry.leftBlink ? '#fbbf24' : '#1e293b';
        ctx2.fillText('◀', 42, 42);
        ctx2.fillStyle = telemetry.rightBlink ? '#fbbf24' : '#1e293b';
        ctx2.fillText('▶', w - 42, 42);

        // 좌측 프리미엄 원형 속도계 클러스터
        const sx = 152, sy = 122, sr = 76;
        ctx2.beginPath();
        ctx2.arc(sx, sy, sr, Math.PI * 0.78, Math.PI * 2.22);
        ctx2.strokeStyle = '#1e293b';
        ctx2.lineWidth = 13;
        ctx2.lineCap = 'round';
        ctx2.stroke();

        const spdFrac = Math.min(1, Math.max(0, telemetry.speed / 380));
        const spdGrad = ctx2.createLinearGradient(sx - sr, sy, sx + sr, sy);
        spdGrad.addColorStop(0, '#38bdf8');
        spdGrad.addColorStop(0.55, '#f5d08a');
        spdGrad.addColorStop(1, '#f43f5e');
        ctx2.beginPath();
        ctx2.arc(sx, sy, sr, Math.PI * 0.78, Math.PI * 0.78 + Math.PI * 1.44 * spdFrac);
        ctx2.strokeStyle = telemetry.overSpeed ? '#ef4444' : spdGrad;
        ctx2.lineWidth = 13;
        ctx2.stroke();

        ctx2.fillStyle = telemetry.overSpeed ? '#fca5a5' : '#ffffff';
        ctx2.font = '900 50px Orbitron, sans-serif';
        ctx2.fillText(`${Math.round(telemetry.speed)}`, sx, sy + 10);
        ctx2.fillStyle = '#f5d08a';
        ctx2.font = '700 14px Orbitron, sans-serif';
        ctx2.fillText('KM/H', sx, sy + 32);

        // 중앙 기어 & 차선 AR 어시스트 모니터
        ctx2.strokeStyle = 'rgba(245, 208, 138, 0.45)';
        ctx2.lineWidth = 2;
        ctx2.strokeRect(272, 34, 224, 166);
        ctx2.fillStyle = telemetry.gear === 'N' ? '#38bdf8' : telemetry.gear === 'NOS' ? '#22d3ee' : '#f5d08a';
        ctx2.font = '900 32px Orbitron, sans-serif';
        ctx2.fillText(telemetry.gear, 384, 72);

        // 중앙 미니 도로 차선 시각화
        ctx2.fillStyle = '#172033';
        ctx2.fillRect(326, 84, 116, 104);
        ctx2.strokeStyle = '#facc15';
        ctx2.lineWidth = 2;
        ctx2.beginPath(); ctx2.moveTo(332, 86); ctx2.lineTo(332, 186); ctx2.stroke();
        ctx2.strokeStyle = '#38bdf8';
        ctx2.setLineDash([7, 6]);
        ctx2.beginPath(); ctx2.moveTo(384, 86); ctx2.lineTo(384, 186); ctx2.stroke();
        ctx2.setLineDash([]);
        ctx2.fillStyle = telemetry.boosting ? '#38bdf8' : '#fbbf24';
        ctx2.beginPath();
        ctx2.moveTo(384 + telemetry.laneNorm * 34, 136);
        ctx2.lineTo(374 + telemetry.laneNorm * 34, 162);
        ctx2.lineTo(394 + telemetry.laneNorm * 34, 162);
        ctx2.closePath();
        ctx2.fill();

        // 우측 프리미엄 내비 & 차량 상태 정보 카드
        ctx2.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx2.fillRect(514, 34, 230, 166);
        ctx2.strokeStyle = 'rgba(56, 189, 248, 0.5)';
        ctx2.strokeRect(514, 34, 230, 166);

        // 제한속도 표지
        ctx2.fillStyle = '#ffffff';
        ctx2.beginPath();
        ctx2.arc(554, 76, 25, 0, Math.PI * 2);
        ctx2.fill();
        ctx2.strokeStyle = '#dc2626';
        ctx2.lineWidth = 5;
        ctx2.stroke();
        ctx2.fillStyle = '#0f172a';
        ctx2.font = '900 20px Orbitron, sans-serif';
        ctx2.fillText(String(telemetry.speedLimit), 554, 83);

        ctx2.textAlign = 'left';
        ctx2.fillStyle = '#fef3c7';
        ctx2.font = '900 18px "Noto Sans KR", sans-serif';
        ctx2.fillText(String(telemetry.regionName || telemetry.zoneLabel || '고속도로').slice(0, 10), 592, 72);
        ctx2.fillStyle = '#7dd3fc';
        ctx2.font = '700 14px "Noto Sans KR", sans-serif';
        ctx2.fillText(telemetry.zoneLabel.slice(0, 11), 592, 95);

        // 연료 & NOS 프로그레스 바
        ctx2.fillStyle = '#cbd5e1';
        ctx2.font = '700 13px "Noto Sans KR", sans-serif';
        ctx2.fillText(`연료 ${Math.ceil(telemetry.fuel)}%`, 530, 132);
        ctx2.fillStyle = '#1e293b';
        ctx2.fillRect(530, 138, 196, 10);
        ctx2.fillStyle = '#34d399';
        ctx2.fillRect(530, 138, 196 * Math.min(1, Math.max(0, telemetry.fuel / 100)), 10);

        ctx2.fillStyle = '#7dd3fc';
        ctx2.fillText(`NITRO ${Math.round(telemetry.booster)}%`, 530, 172);
        ctx2.fillStyle = '#1e293b';
        ctx2.fillRect(530, 178, 196, 10);
        ctx2.fillStyle = telemetry.boosting ? '#38bdf8' : '#f5d08a';
        ctx2.fillRect(530, 178, 196 * Math.min(1, Math.max(0, telemetry.booster / 100)), 10);

        tex.needsUpdate = true;

        // 앞유리 AR 홀로그램 HUD 업데이트
        const ar = ud.arHudCtx;
        const arTex = ud.arHudTexture;
        if (ar && arTex) {
          ar.clearRect(0, 0, 384, 160);
          ar.strokeStyle = telemetry.boosting ? 'rgba(56,189,248,0.85)' : telemetry.overSpeed ? 'rgba(248,113,113,0.9)' : 'rgba(245,208,138,0.68)';
          ar.lineWidth = 3;
          ar.beginPath();
          ar.moveTo(26, 26); ar.lineTo(14, 26); ar.lineTo(14, 134); ar.lineTo(26, 134);
          ar.moveTo(358, 26); ar.lineTo(370, 26); ar.lineTo(370, 134); ar.lineTo(358, 134);
          ar.stroke();

          ar.textAlign = 'center';
          ar.fillStyle = telemetry.overSpeed ? '#fca5a5' : telemetry.boosting ? '#7dd3fc' : '#fef3c7';
          ar.font = '900 58px Orbitron, sans-serif';
          ar.fillText(`${Math.round(telemetry.speed)}`, 192, 82);
          ar.fillStyle = '#7dd3fc';
          ar.font = '700 18px Orbitron, sans-serif';
          ar.fillText(`KM/H · ${telemetry.gear} · 제한 ${telemetry.speedLimit}`, 192, 114);
          if (telemetry.leftBlink) { ar.fillStyle = '#fbbf24'; ar.font = '900 32px sans-serif'; ar.fillText('◀', 66, 80); }
          if (telemetry.rightBlink) { ar.fillStyle = '#fbbf24'; ar.font = '900 32px sans-serif'; ar.fillText('▶', 318, 80); }
          arTex.needsUpdate = true;
        }

        // 실내 랩어라운드 무드등 실시간 색상 연동
        if (ud.cockpitAmbientMat) {
          const col = telemetry.overSpeed ? '#f43f5e' : telemetry.boosting ? '#38bdf8' : '#f5d08a';
          ud.cockpitAmbientMat.color.set(col);
          ud.cockpitAmbientMat.emissive.set(col);
          ud.cockpitAmbientMat.emissiveIntensity = telemetry.boosting ? 3.8 : (1.8 + (telemetry.nightFactor || 0) * 1.8);
        }
      }
    };

    // ------------------------------------------------------------------------
    // 5. 3D 고속도로 월드 빌더 (Builder Pattern)
    // ------------------------------------------------------------------------
    class HighwayWorldBuilder {
      constructor(scene, textures) {
        this.scene = scene;
        this.textures = textures;
        this.treeSnowCaps = [];
        this.mats = {
          road: new THREE.MeshStandardMaterial({ map: textures.roadMap, roughness: 0.78, metalness: 0.12 }),
          concrete: new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.85, metalness: 0.1 }),
          rail: new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.32, metalness: 0.8 }),
          lampPost: new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.38, metalness: 0.82 }),
          lampBulb: new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#f59e0b', emissiveIntensity: 0.72 }),
          lampPool: new THREE.MeshBasicMaterial({
            map: textures.lightPoolMap,
            color: '#fde68a',
            transparent: true,
            opacity: 0.0,
            blending: THREE.AdditiveBlending,
            depthWrite: false
          }),
          catEyeLeft: new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#f59e0b', emissiveIntensity: 0.85, roughness: 0.15 }),
          catEyeRight: new THREE.MeshStandardMaterial({ color: '#e0f2fe', emissive: '#38bdf8', emissiveIntensity: 0.85, roughness: 0.15 }),
          archEdge: new THREE.MeshStandardMaterial({ color: '#f8fafc', emissive: '#38bdf8', emissiveIntensity: 1.8, roughness: 0.15 }),
          archGold: new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#f59e0b', emissiveIntensity: 1.6, roughness: 0.2 }),
          apt: new THREE.MeshStandardMaterial({
            map: textures.apartmentMap,
            emissive: new THREE.Color('#ffffff'),
            emissiveMap: textures.apartmentEmissiveMap,
            emissiveIntensity: 0.15,
            roughness: 0.72,
            metalness: 0.08
          }),
          skyBld: new THREE.MeshStandardMaterial({
            map: textures.skyscraperMap,
            emissive: new THREE.Color('#ffffff'),
            emissiveMap: textures.skyscraperEmissiveMap,
            emissiveIntensity: 0.25,
            roughness: 0.22,
            metalness: 0.72
          }),
          barrierGlass: new THREE.MeshPhysicalMaterial({ color: '#bae6fd', roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.48, side: THREE.DoubleSide }),
          barrierFrame: new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.45, metalness: 0.78 }),
          barrierBase: new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.85 }),
          treeTrunk: new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.9 }),
          treeLeaf: new THREE.MeshStandardMaterial({ color: '#f9a8d4', roughness: 0.84 }),
          treeLeafAlt: new THREE.MeshStandardMaterial({ color: '#fbcfe8', roughness: 0.86 }),
          treeSnowCap: new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.92 }),
          terrain: new THREE.MeshStandardMaterial({ color: '#4d7c3f', roughness: 0.92, metalness: 0.02 }),
          hill: new THREE.MeshStandardMaterial({ color: '#2f6845', roughness: 0.92 }),
          ruralWallA: new THREE.MeshStandardMaterial({ color: '#e7dcc8', roughness: 0.9 }),
          ruralWallB: new THREE.MeshStandardMaterial({ color: '#d8c3a5', roughness: 0.92 }),
          ruralRoofTile: new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.78, metalness: 0.12 }),
          ruralRoofRed: new THREE.MeshStandardMaterial({ color: '#991b1b', roughness: 0.75 }),
          ruralRoofBlue: new THREE.MeshStandardMaterial({ color: '#1d4ed8', roughness: 0.72 }),
          ruralWindow: new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#fbbf24', emissiveIntensity: 0.45, roughness: 0.2 }),
          ruralField: new THREE.MeshStandardMaterial({ color: '#4d7c3f', roughness: 0.95 }),
          ruralGreenhouse: new THREE.MeshPhysicalMaterial({ color: '#e2e8f0', roughness: 0.3, transparent: true, opacity: 0.55 })
        };
      }

      build() {
        const worldGroup = new THREE.Group();
        this.scene.add(worldGroup);

        const skyParts = this._buildSkyAndClouds();
        const skyTrafficParts = this._buildSkyTraffic();
        const oceanParts = this._buildOceanAndTerrain();
        const { chunks, applyChunkZone } = this._buildChunks(worldGroup);
        const constructionParts = this._buildConstructionSite();
        const icParts = this._buildICExit();
        const icEntryParts = this._buildICEntry();
        const regionWelcomeParts = this._buildRegionWelcomeGantry();
        const gasParts = this._buildGasStation();
        const evStationParts = this._buildEvChargingStation();
        const restAreaParts = this._buildRestArea();
        const wideBusStopParts = this._buildWideBusStop();
        const cctvParts = this._buildCCTVGantry();
        const speedSignParts = this._buildSpeedLimitSign();
        const crashParts = this._buildAICrashScene();
        const finishArchGroup = this._buildFinishArch();
        const vmsParts = this._buildVmsGantry();
        const wildlifeParts = this._buildWildlifeSystem();
        const regionalLandmarkParts = this._buildRegionalLandmarks();
        const tunnelParts = this._buildHighwayTunnel();

        // 반대편(맞은편 4차선) 대칭 시설 일괄 생성 (OPP_CENTER_X = -20.0, Y축 180도 회전으로 외측 좌측에 완벽 대칭 배치)
        const OPP_CENTER_X = -(ROAD_WIDTH + 2.4);
        const placeOpposite = (grp) => {
          grp.position.set(OPP_CENTER_X, 0, -400);
          grp.rotation.y = Math.PI;
          return grp;
        };
        const oppIcRaw = this._buildICExit({ isOpposite: true });
        placeOpposite(oppIcRaw.icExitGroup);
        const oppIcEntryRaw = this._buildICEntry({ isOpposite: true });
        placeOpposite(oppIcEntryRaw.icEntryGroup);
        const oppRegionRaw = this._buildRegionWelcomeGantry();
        placeOpposite(oppRegionRaw.regionWelcomeGroup);
        const oppGasRaw = this._buildGasStation({ isOpposite: true });
        placeOpposite(oppGasRaw.gasStationGroup);
        const oppEvRaw = this._buildEvChargingStation({ isOpposite: true });
        placeOpposite(oppEvRaw.evStationGroup);
        const oppRestRaw = this._buildRestArea({ isOpposite: true });
        placeOpposite(oppRestRaw.restAreaGroup);
        const oppBusRaw = this._buildWideBusStop({ isOpposite: true });
        placeOpposite(oppBusRaw.wideBusStopGroup);
        const oppCctvRaw = this._buildCCTVGantry();
        placeOpposite(oppCctvRaw.cctvGantryGroup);
        const oppSpeedRaw = this._buildSpeedLimitSign();
        placeOpposite(oppSpeedRaw.speedLimitSignGroup);

        return {
          worldGroup,
          mats: this.mats,
          chunks,
          applyChunkZone,
          ...skyParts,
          ...skyTrafficParts,
          ...oceanParts,
          ...constructionParts,
          ...icParts,
          ...icEntryParts,
          ...regionWelcomeParts,
          ...gasParts,
          ...evStationParts,
          ...restAreaParts,
          ...wideBusStopParts,
          ...cctvParts,
          ...speedSignParts,
          ...crashParts,
          ...vmsParts,
          ...wildlifeParts,
          ...regionalLandmarkParts,
          ...tunnelParts,
          treeSnowCaps: this.treeSnowCaps,
          finishArchGroup,
          oppIcExitGroup: oppIcRaw.icExitGroup,
          oppIcSignMat: oppIcRaw.icSignMat,
          oppIcEntryGroup: oppIcEntryRaw.icEntryGroup,
          oppIcEntrySignMat: oppIcEntryRaw.icEntrySignMat,
          oppRegionWelcomeGroup: oppRegionRaw.regionWelcomeGroup,
          oppRegionSignMat: oppRegionRaw.regionSignMat,
          oppGasStationGroup: oppGasRaw.gasStationGroup,
          oppEvStationGroup: oppEvRaw.evStationGroup,
          oppRestAreaGroup: oppRestRaw.restAreaGroup,
          oppWideBusStopGroup: oppBusRaw.wideBusStopGroup,
          oppCctvGantryGroup: oppCctvRaw.cctvGantryGroup,
          oppCctvSpeedSignMat: oppCctvRaw.cctvSpeedSignMat,
          oppCctvLeds: oppCctvRaw.cctvLeds,
          oppSpeedLimitSignGroup: oppSpeedRaw.speedLimitSignGroup,
          oppSlDiscMat: oppSpeedRaw.slDiscMat
        };
      }

      _buildSkyAndClouds() {
        const skyMat = ShaderLibrary.createSkyDomeMaterial();
        this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(520, 32, 20), skyMat));

        const sunMesh = new THREE.Mesh(
          new THREE.SphereGeometry(19, 20, 16),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 2.15, 1.45) })
        );
        sunMesh.position.set(170, 145, -340);
        this.scene.add(sunMesh);

        const sunHaloMat = new THREE.SpriteMaterial({
          map: this.textures.lightPoolMap,
          color: '#fef08a',
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const sunHaloMesh = new THREE.Sprite(sunHaloMat);
        sunHaloMesh.scale.set(105, 105, 1);
        sunHaloMesh.position.copy(sunMesh.position);
        this.scene.add(sunHaloMesh);

        const CLOUD_COUNT = 54;
        const cloudsMat = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.94,
          metalness: 0.0,
          transparent: true,
          opacity: 0.94
        });
        const cloudsMesh = new THREE.InstancedMesh(
          new THREE.SphereGeometry(1, 10, 8),
          cloudsMat,
          CLOUD_COUNT
        );
        const cloudDummy = new THREE.Object3D();
        const cloudData = [];
        for (let i = 0; i < CLOUD_COUNT; i++) {
          const cluster = Math.floor(i / 3);
          const item = {
            x: (cluster % 6 - 2.5) * 95 + (Math.random() - 0.5) * 28,
            y: 58 + (cluster % 4) * 14 + (Math.random() - 0.5) * 4,
            z: -60 - Math.floor(cluster / 6) * 140 + (Math.random() - 0.5) * 25,
            sx: 12 + Math.random() * 14,
            sy: 4.2 + Math.random() * 3.5,
            sz: 9 + Math.random() * 10
          };
          cloudData.push(item);
          cloudDummy.position.set(item.x, item.y, item.z);
          cloudDummy.scale.set(item.sx, item.sy, item.sz);
          cloudDummy.updateMatrix();
          cloudsMesh.setMatrixAt(i, cloudDummy.matrix);
        }
        cloudsMesh.instanceMatrix.needsUpdate = true;
        this.scene.add(cloudsMesh);

        // 3D 날씨 강수 파티클 (비·폭우 빗줄기 & 눈송이 InstancedMesh, Zero-Alloc)
        const weatherDummy = new THREE.Object3D();
        const RAIN_COUNT = 140;
        const rainMat = new THREE.MeshBasicMaterial({
          color: '#bae6fd',
          transparent: true,
          opacity: 0.52,
          depthWrite: false
        });
        const rainMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.045, 2.35, 0.045), rainMat, RAIN_COUNT);
        rainMesh.frustumCulled = false;
        rainMesh.visible = false;
        const rainData = Array.from({ length: RAIN_COUNT }, () => ({
          x: (Math.random() - 0.5) * 58,
          y: Math.random() * 28,
          z: 8 - Math.random() * 125,
          spd: 32 + Math.random() * 14
        }));
        this.scene.add(rainMesh);

        const SNOW_COUNT = 130;
        const snowMat = new THREE.MeshBasicMaterial({
          color: '#f8fafc',
          transparent: true,
          opacity: 0.85,
          depthWrite: false
        });
        const snowMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.12, 5, 4), snowMat, SNOW_COUNT);
        snowMesh.frustumCulled = false;
        snowMesh.visible = false;
        const snowData = Array.from({ length: SNOW_COUNT }, (_, idx) => ({
          x: (Math.random() - 0.5) * 60,
          y: Math.random() * 28,
          z: 8 - Math.random() * 120,
          spd: 4.5 + Math.random() * 3.5,
          phase: idx * 0.65
        }));
        this.scene.add(snowMesh);

        return {
          skyMat,
          sunMesh,
          sunHaloMesh,
          cloudsMat,
          cloudsMesh,
          cloudData,
          cloudDummy,
          rainMesh,
          rainData,
          snowMesh,
          snowData,
          weatherDummy
        };
      }

      _buildSkyTraffic() {
        const planes = [];
        const helicopters = [];
        const bodyWhite = new THREE.MeshPhysicalMaterial({ color: '#f8fafc', roughness: 0.25, metalness: 0.35, clearcoat: 0.7 });
        const wingBlue = new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.35, metalness: 0.45 });
        const goldStripe = new THREE.MeshStandardMaterial({ color: '#f5d08a', roughness: 0.25, metalness: 0.75 });
        const navRed = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.2, 0.2) });
        const navGreen = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 3.2, 0.4) });
        const strobeWhite = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.5, 3.5, 3.8) });
        const contrailMat = new THREE.MeshBasicMaterial({ color: '#f8fafc', transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });

        // 1) 3D 상공 여객기 2대 (비행운 + 좌/우 항행등 + 쌍발 엔진)
        for (let i = 0; i < 2; i++) {
          const pGroup = new THREE.Group();
          const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.0, 14.5, 12), bodyWhite);
          fuselage.rotation.x = Math.PI / 2;
          const nose = new THREE.Mesh(new THREE.ConeGeometry(1.15, 3.4, 12), bodyWhite);
          nose.rotation.x = -Math.PI / 2;
          nose.position.z = -8.9;
          const tailCone = new THREE.Mesh(new THREE.ConeGeometry(1.0, 3.8, 12), bodyWhite);
          tailCone.rotation.x = Math.PI / 2;
          tailCone.position.z = 9.1;
          const mainWing = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.28, 3.4), bodyWhite);
          mainWing.position.set(0, -0.2, -0.4);
          const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.2, 3.2), i === 0 ? wingBlue : goldStripe);
          tailFin.position.set(0, 2.1, 7.6);
          const tailH = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.22, 1.8), bodyWhite);
          tailH.position.set(0, 0.4, 8.0);
          [-3.8, 3.8].forEach((ex) => {
            const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, 2.5, 10), sharedChromeMat);
            eng.rotation.x = Math.PI / 2;
            eng.position.set(ex, -0.8, -1.2);
            const trail = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 44), contrailMat);
            trail.rotation.x = -Math.PI / 2;
            trail.position.set(ex, -0.7, 23);
            pGroup.add(eng, trail);
          });
          const lightL = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 6), navRed);
          lightL.position.set(-8.8, -0.1, -0.2);
          const lightR = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 6), navGreen);
          lightR.position.set(8.8, -0.1, -0.2);
          const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 6), strobeWhite);
          strobe.position.set(0, 4.3, 8.0);
          pGroup.add(fuselage, nose, tailCone, mainWing, tailFin, tailH, lightL, lightR, strobe);

          const initX = i === 0 ? -55 : 68;
          const initY = i === 0 ? 64 : 82;
          const initZ = i === 0 ? -240 : -420;
          pGroup.position.set(initX, initY, initZ);
          this.scene.add(pGroup);
          planes.push({
            group: pGroup,
            strobe,
            baseX: initX,
            baseY: initY,
            z: initZ,
            vx: i === 0 ? 7.5 : -6.2,
            vz: i === 0 ? 34 : -28
          });
        }

        // 2) 3D 고속도로 순찰·구조 헬리콥터 2대 (고속 회전 메인/테일 로터 + 서치라이트)
        const heliColors = ['#1d4ed8', '#dc2626'];
        for (let i = 0; i < 2; i++) {
          const hGroup = new THREE.Group();
          const hMat = new THREE.MeshPhysicalMaterial({ color: heliColors[i], roughness: 0.28, metalness: 0.55, clearcoat: 0.8 });
          const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.0, 4.8), hMat);
          const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.25, 1.9), sharedGlassMat);
          canopy.position.set(0, 0.2, -2.0);
          const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.48, 5.8, 8), hMat);
          boom.rotation.x = Math.PI / 2;
          boom.position.set(0, 0.35, 4.8);
          const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.8, 0.9), goldStripe);
          fin.position.set(0, 0.9, 7.6);
          [-1.05, 1.05].forEach((sx) => {
            const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4.6, 6), sharedChromeMat);
            skid.rotation.x = Math.PI / 2;
            skid.position.set(sx, -1.45, -0.1);
            hGroup.add(skid);
          });

          const mainRotor = new THREE.Group();
          mainRotor.position.set(0, 1.42, 0);
          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.7, 8), sharedDarkTrimMat);
          mast.position.y = -0.2;
          const blade1 = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.07, 0.32), sharedDarkTrimMat);
          const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.07, 8.8), sharedDarkTrimMat);
          mainRotor.add(mast, blade1, blade2);

          const tailRotor = new THREE.Group();
          tailRotor.position.set(0.32, 1.15, 7.6);
          const tBlade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.75, 0.2), sharedChromeMat);
          tailRotor.add(tBlade);

          const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 6), navRed);
          beacon.position.set(0, 1.9, 7.6);
          const searchLight = new THREE.Mesh(
            new THREE.ConeGeometry(2.6, 16, 10, 1, true),
            new THREE.MeshBasicMaterial({ color: '#fef9c3', transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
          );
          searchLight.position.set(0, -8.5, -2.6);
          searchLight.rotation.x = -0.25;

          hGroup.add(cabin, canopy, boom, fin, mainRotor, tailRotor, beacon, searchLight);
          const hx = i === 0 ? 24 : -34;
          const hy = i === 0 ? 27 : 34;
          const hz = i === 0 ? -130 : -310;
          hGroup.position.set(hx, hy, hz);
          this.scene.add(hGroup);
          helicopters.push({
            group: hGroup,
            mainRotor,
            tailRotor,
            beacon,
            searchLight,
            baseX: hx,
            baseY: hy,
            z: hz,
            speedZ: i === 0 ? 18 : -16,
            phase: i * 3.1
          });
        }

        // 3) 하늘을 나는 3D 새 무리 (갈매기 & 철새 V자 편대 14마리 · 실시간 날갯짓)
        const birds = [];
        const birdWhiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.6 });
        const birdGrayMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.68 });
        const birdWingTipMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.72 });
        const birdBeakMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.5 });

        const birdBodyGeo = new THREE.CapsuleGeometry(0.24, 0.85, 4, 8);
        birdBodyGeo.rotateX(Math.PI / 2);
        const birdHeadGeo = new THREE.SphereGeometry(0.22, 6, 6);
        const birdBeakGeo = new THREE.ConeGeometry(0.08, 0.34, 5);
        birdBeakGeo.rotateX(-Math.PI / 2);
        const birdTailGeo = new THREE.BoxGeometry(0.42, 0.05, 0.45);
        const birdWingInnerGeo = new THREE.BoxGeometry(1.15, 0.06, 0.46);
        const birdWingTipGeo = new THREE.BoxGeometry(0.55, 0.05, 0.34);

        for (let b = 0; b < 14; b++) {
          const flockIdx = b < 7 ? 0 : 1;
          const slot = b % 7;
          const isGull = flockIdx === 0;
          const featherMat = isGull ? birdWhiteMat : birdGrayMat;

          const bGroup = new THREE.Group();
          const body = new THREE.Mesh(birdBodyGeo, featherMat);
          const head = new THREE.Mesh(birdHeadGeo, featherMat);
          head.position.set(0, 0.12, -0.62);
          const beak = new THREE.Mesh(birdBeakGeo, birdBeakMat);
          beak.position.set(0, 0.1, -0.92);
          const tail = new THREE.Mesh(birdTailGeo, birdWingTipMat);
          tail.position.set(0, 0.04, 0.75);

          const wingL = new THREE.Group();
          wingL.position.set(-0.18, 0.08, -0.05);
          const wL1 = new THREE.Mesh(birdWingInnerGeo, featherMat);
          wL1.position.set(-0.56, 0, 0);
          const wL2 = new THREE.Mesh(birdWingTipGeo, birdWingTipMat);
          wL2.position.set(-1.32, 0, 0.05);
          wingL.add(wL1, wL2);

          const wingR = new THREE.Group();
          wingR.position.set(0.18, 0.08, -0.05);
          const wR1 = new THREE.Mesh(birdWingInnerGeo, featherMat);
          wR1.position.set(0.56, 0, 0);
          const wR2 = new THREE.Mesh(birdWingTipGeo, birdWingTipMat);
          wR2.position.set(1.32, 0, 0.05);
          wingR.add(wR1, wR2);

          bGroup.add(body, head, beak, tail, wingL, wingR);
          const scale = isGull ? 1.08 : 0.88;
          bGroup.scale.setScalar(scale);

          // V자 편대 배치 (도로 상공에서 잘 보이게 고도 16~34m 분포)
          const vRank = Math.ceil(slot / 2);
          const vSide = slot === 0 ? 0 : (slot % 2 === 1 ? -1 : 1);
          const initX = (flockIdx === 0 ? -18 : 16) + vSide * vRank * 4.4;
          const initY = (flockIdx === 0 ? 18 : 27) + vRank * 1.1;
          const initZ = (flockIdx === 0 ? -85 : -235) + vRank * 4.2;
          bGroup.position.set(initX, initY, initZ);
          this.scene.add(bGroup);

          birds.push({
            group: bGroup,
            wingL,
            wingR,
            baseX: initX,
            baseY: initY,
            z: initZ,
            vx: flockIdx === 0 ? 4.2 : -3.8,
            vz: flockIdx === 0 ? 13.5 : 16.5,
            flapSpeed: (isGull ? 6.2 : 8.4) + (slot % 3) * 0.45,
            phase: b * 0.85
          });
        }

        return { skyPlanes: planes, skyHelicopters: helicopters, skyBirds: birds };
      }

      _buildOceanAndTerrain() {
        const oceanMat = ShaderLibrary.createOceanMaterial();
        const oceanGeo = new THREE.PlaneGeometry(540, 1100, 48, 64);
        const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
        oceanMesh.rotation.x = -Math.PI / 2;
        oceanMesh.position.set(-304, -1.4, -300);
        this.scene.add(oceanMesh);

        const oceanRightMesh = new THREE.Mesh(oceanGeo, oceanMat);
        oceanRightMesh.rotation.x = -Math.PI / 2;
        oceanRightMesh.position.set(282, -1.4, -300);
        oceanRightMesh.visible = false;
        this.scene.add(oceanRightMesh);

        const terrainMat = this.mats.terrain;
        const rightTerrain = new THREE.Mesh(new THREE.PlaneGeometry(360, 1100), terrainMat);
        rightTerrain.rotation.x = -Math.PI / 2;
        rightTerrain.position.set(190, -0.35, -300);
        rightTerrain.receiveShadow = true;
        this.scene.add(rightTerrain);

        const leftTerrain = new THREE.Mesh(new THREE.PlaneGeometry(360, 1100), terrainMat);
        leftTerrain.rotation.x = -Math.PI / 2;
        leftTerrain.position.set(-212, -0.35, -300);
        leftTerrain.receiveShadow = true;
        this.scene.add(leftTerrain);

        return { oceanMat, oceanMesh, oceanRightMesh, leftTerrain, rightTerrain };
      }

      _buildSoundproofBarrierWall(sideX) {
        const g = new THREE.Group();
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.0, CHUNK_LEN), this.mats.barrierBase);
        base.position.set(sideX, 0.5, 0);
        const glassPanel = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.6, CHUNK_LEN), this.mats.barrierGlass);
        glassPanel.position.set(sideX, 2.8, 0);
        g.add(base, glassPanel);

        const frameGeos = [];
        const topG = new THREE.BoxGeometry(0.28, 0.18, CHUNK_LEN);
        topG.translate(sideX, 4.65, 0);
        frameGeos.push(topG);
        const midG = new THREE.BoxGeometry(0.24, 0.12, CHUNK_LEN);
        midG.translate(sideX, 2.8, 0);
        frameGeos.push(midG);
        for (let z = -CHUNK_LEN / 2 + 3; z <= CHUNK_LEN / 2 - 3; z += 9) {
          const postG = new THREE.BoxGeometry(0.26, 4.7, 0.26);
          postG.translate(sideX, 2.35, z);
          frameGeos.push(postG);
        }
        const merged = BufferGeometryUtils.mergeGeometries(frameGeos, false);
        frameGeos.forEach((fg) => fg.dispose());
        if (merged) g.add(new THREE.Mesh(merged, this.mats.barrierFrame));
        g.visible = false;
        return g;
      }

      _buildApartmentComplex(sideSign) {
        const g = new THREE.Group();
        const baseX = sideSign * 24;
        for (let i = 0; i < 2; i++) {
          const h = 30 + (i % 2) * 10;
          const apt = new THREE.Mesh(new THREE.BoxGeometry(16, h, 30), this.mats.apt);
          apt.position.set(baseX + sideSign * (i * 4), h / 2, -22 + i * 44);
          apt.castShadow = true;
          apt.receiveShadow = true;
          const roofBox = new THREE.Mesh(new THREE.BoxGeometry(7, 3.2, 8), this.mats.concrete);
          roofBox.position.set(baseX + sideSign * (i * 4), h + 1.6, -22 + i * 44);
          g.add(apt, roofBox);
        }
        g.visible = false;
        return g;
      }

      _buildCitySkyline(sideSign) {
        const g = new THREE.Group();
        const specs = [
          { x: 34, z: -26, w: 14, h: 48, d: 14 },
          { x: 52, z: -4, w: 18, h: 72, d: 18 },
          { x: 38, z: 24, w: 15, h: 38, d: 16 },
          { x: 64, z: 30, w: 20, h: 58, d: 20 }
        ];
        specs.forEach((b, idx) => {
          const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), this.mats.skyBld);
          m.position.set(sideSign * b.x, b.h / 2, b.z);
          g.add(m);
          if (idx === 1) {
            const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2.2, 18, 8), this.mats.rail);
            spire.position.set(sideSign * b.x, b.h + 9, b.z);
            const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.25, 0.25) }));
            beacon.position.set(sideSign * b.x, b.h + 18.2, b.z);
            g.add(spire, beacon);
          }
        });
        g.visible = false;
        return g;
      }

      _buildCoastalProps() {
        const g = new THREE.Group();
        const wall = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.0, CHUNK_LEN), this.mats.concrete);
        wall.position.set(-14.5, 0.2, 0);
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.6, 16, 12), new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 }));
        tower.position.set(-28, 7.2, -12);
        const topRed = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 3.2, 12), new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.45 }));
        topRed.position.set(-28, 13.8, -12);
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 2.3, 1.2) }));
        lamp.position.set(-28, 16.4, -12);
        const hull = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 34), new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.65 }));
        hull.position.set(-82, 0.6, 14);
        const containers = new THREE.Mesh(new THREE.BoxGeometry(8.5, 4.5, 22), new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.55 }));
        containers.position.set(-82, 4.8, 12);
        g.add(wall, tower, topRed, lamp, hull, containers);
        g.visible = false;
        return g;
      }

      _buildNatureProps(sideSign) {
        const g = new THREE.Group();
        const hill = new THREE.Mesh(new THREE.ConeGeometry(34, 26, 7), this.mats.hill);
        hill.position.set(sideSign * 56, 12, 0);
        g.add(hill);
        for (let z = -36; z <= 36; z += 18) {
          const tx = sideSign * (17 + (Math.abs(z) % 10));
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.45, 2.6, 6), this.mats.treeTrunk);
          trunk.position.set(tx, 1.3, z);
          const foliage = new THREE.Mesh(new THREE.ConeGeometry(2.1, 5.4, 7), z % 36 === 0 ? this.mats.treeLeafAlt : this.mats.treeLeaf);
          foliage.position.set(tx, 4.4, z);
          const snow = new THREE.Mesh(new THREE.ConeGeometry(1.35, 2.2, 7), this.mats.treeSnowCap);
          snow.position.set(tx, 5.95, z);
          snow.visible = false;
          this.treeSnowCaps.push(snow);
          g.add(trunk, foliage, snow);
        }
        g.visible = false;
        return g;
      }

      _buildRuralVillage(sideSign) {
        const g = new THREE.Group();
        const roofMats = [this.mats.ruralRoofTile, this.mats.ruralRoofRed, this.mats.ruralRoofBlue];
        const houses = [
          { x: 20, z: -28, w: 8.5, h: 3.6, d: 7.2, roofIdx: 0 },
          { x: 32, z: 4,   w: 9.2, h: 4.0, d: 8.0, roofIdx: 1 },
          { x: 21, z: 30,  w: 7.8, h: 3.4, d: 6.8, roofIdx: 2 }
        ];

        // 시골 논밭 패치
        const field = new THREE.Mesh(new THREE.PlaneGeometry(58, CHUNK_LEN - 6), this.mats.ruralField);
        field.rotation.x = -Math.PI / 2;
        field.position.set(sideSign * 42, -0.26, 0);
        g.add(field);

        // 전통/전원 시골 단독주택 & 돌담 (고층 건물/아파트 없음)
        houses.forEach((hs, idx) => {
          const hx = sideSign * hs.x;
          const wall = new THREE.Mesh(
            new THREE.BoxGeometry(hs.w, hs.h, hs.d),
            idx % 2 === 0 ? this.mats.ruralWallA : this.mats.ruralWallB
          );
          wall.position.set(hx, hs.h / 2, hs.z);
          wall.castShadow = true;
          wall.receiveShadow = true;

          // 4면 박공/기와 지붕
          const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(hs.w, hs.d) * 0.76, 2.6, 4), roofMats[hs.roofIdx]);
          roof.rotation.y = Math.PI / 4;
          roof.position.set(hx, hs.h + 1.25, hs.z);
          roof.castShadow = true;

          // 굴뚝
          const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.5, 0.65), this.mats.concrete);
          chimney.position.set(hx + sideSign * 1.4, hs.h + 1.8, hs.z - 1.2);

          // 도로 쪽 따뜻한 주택 창문 2개
          const winFaceX = hx - sideSign * (hs.w / 2 + 0.04);
          [-1.5, 1.5].forEach((wz) => {
            const win = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.15), this.mats.ruralWindow);
            win.rotation.y = sideSign > 0 ? -Math.PI / 2 : Math.PI / 2;
            win.position.set(winFaceX, hs.h * 0.56, hs.z + wz);
            g.add(win);
          });

          // 낮은 시골 돌담
          const fence = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.15, hs.d + 3.6), this.mats.concrete);
          fence.position.set(hx - sideSign * (hs.w / 2 + 2.1), 0.58, hs.z);

          g.add(wall, roof, chimney, fence);
        });

        // 농가 비닐하우스 (반원형 터널 온실)
        const ghGeo = new THREE.CylinderGeometry(3.2, 3.2, 16, 12, 1, false, 0, Math.PI);
        ghGeo.rotateX(Math.PI / 2);
        const gh = new THREE.Mesh(ghGeo, this.mats.ruralGreenhouse);
        gh.rotation.z = Math.PI / 2;
        gh.position.set(sideSign * 44, 0, -14);
        g.add(gh);

        // 마을 정자나무(둥근 잎 시골 나무 · 계절 연동)
        [-10, 16].forEach((tz, ti) => {
          const tx = sideSign * 16.5;
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 3.0, 6), this.mats.treeTrunk);
          trunk.position.set(tx, 1.5, tz);
          const crown = new THREE.Mesh(new THREE.SphereGeometry(2.5, 9, 8), ti % 2 === 0 ? this.mats.treeLeaf : this.mats.treeLeafAlt);
          crown.position.set(tx, 4.2, tz);
          const snow = new THREE.Mesh(new THREE.SphereGeometry(1.9, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), this.mats.treeSnowCap);
          snow.position.set(tx, 4.95, tz);
          snow.visible = false;
          this.treeSnowCaps.push(snow);
          g.add(trunk, crown, snow);
        });

        g.visible = false;
        return g;
      }

      _buildChunks(worldGroup) {
        const chunks = [];
        // 도로 곳곳 계절별 3D 가로수 공유 지오메트리 (드로우콜·메모리 절감)
        const roadTrunkGeo = new THREE.CylinderGeometry(0.24, 0.36, 2.7, 6);
        const roadCrownRoundGeo = new THREE.SphereGeometry(2.05, 8, 7);
        const roadCrownConeGeo = new THREE.ConeGeometry(1.85, 4.6, 7);
        const roadSnowRoundGeo = new THREE.SphereGeometry(1.62, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.52);
        const roadSnowConeGeo = new THREE.ConeGeometry(1.22, 1.9, 7);
        const buildRoadsideTreeRow = (sideSign, shiftX, seedOffset) => {
          const row = new THREE.Group();
          const zSlots = [-35, -12, 11, 34];
          zSlots.forEach((tz, idx) => {
            const isRound = (idx + seedOffset) % 2 === 0;
            const xOff = sideSign * (11.6 + ((idx * 1.3 + seedOffset) % 2.4));
            const tx = shiftX + xOff;
            const scale = 0.88 + ((idx + seedOffset) % 3) * 0.14;
            const trunk = new THREE.Mesh(roadTrunkGeo, this.mats.treeTrunk);
            trunk.position.set(tx, 1.35 * scale, tz);
            trunk.scale.setScalar(scale);
            const leafMat = (idx + seedOffset) % 3 === 0 ? this.mats.treeLeafAlt : this.mats.treeLeaf;
            const crown = new THREE.Mesh(isRound ? roadCrownRoundGeo : roadCrownConeGeo, leafMat);
            crown.position.set(tx, (isRound ? 3.85 : 4.2) * scale, tz);
            crown.scale.setScalar(scale);
            const snow = new THREE.Mesh(isRound ? roadSnowRoundGeo : roadSnowConeGeo, this.mats.treeSnowCap);
            snow.position.set(tx, (isRound ? 4.45 : 5.55) * scale, tz);
            snow.scale.setScalar(scale);
            snow.visible = false;
            this.treeSnowCaps.push(snow);
            row.add(trunk, crown, snow);
          });
          return row;
        };

        for (let i = 0; i < NUM_CHUNKS; i++) {
          const chunk = new THREE.Group();
          chunk.position.z = -i * CHUNK_LEN;

          const road = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH, CHUNK_LEN), this.mats.road);
          road.rotation.x = -Math.PI / 2;
          road.receiveShadow = true;
          chunk.add(road);

          // 좌측 반대방향(맞은편) 4차선 고속도로 + 중앙분리대 + 맞은편 외측 가드레일(출입구 시 자동 개방)
          const OPP_CENTER_X = -(ROAD_WIDTH + 2.4); // -20.0
          const oppRoad = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH, CHUNK_LEN), this.mats.road);
          oppRoad.rotation.x = -Math.PI / 2;
          oppRoad.rotation.z = Math.PI;
          oppRoad.position.set(OPP_CENTER_X, 0, 0);
          oppRoad.receiveShadow = true;
          const medianWall = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.92, CHUNK_LEN), this.mats.concrete);
          medianWall.position.set(-ROAD_WIDTH / 2 - 1.2, 0.46, 0);
          const oppInnerCurb = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, CHUNK_LEN), this.mats.concrete);
          oppInnerCurb.position.set(OPP_CENTER_X + ROAD_WIDTH / 2 + 0.35, 0.27, 0);
          const oppInnerRail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, CHUNK_LEN), this.mats.rail);
          oppInnerRail.position.set(OPP_CENTER_X + ROAD_WIDTH / 2 + 0.38, 0.85, 0);
          const oppOuterEdge = new THREE.Group();
          const oppOuterCurb = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, CHUNK_LEN), this.mats.concrete);
          oppOuterCurb.position.set(OPP_CENTER_X - ROAD_WIDTH / 2 - 0.35, 0.27, 0);
          const oppOuterRail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, CHUNK_LEN), this.mats.rail);
          oppOuterRail.position.set(OPP_CENTER_X - ROAD_WIDTH / 2 - 0.38, 0.85, 0);
          oppOuterEdge.add(oppOuterCurb, oppOuterRail);
          chunk.add(oppRoad, medianWall, oppInnerCurb, oppInnerRail, oppOuterEdge);

          const leftEdge = new THREE.Group();
          const rightEdge = new THREE.Group();
          [-1, 1].forEach((s) => {
            const curb = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, CHUNK_LEN), this.mats.concrete);
            curb.position.set(s * (ROAD_WIDTH / 2 + 0.35), 0.27, 0);
            const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, CHUNK_LEN), this.mats.rail);
            rail.position.set(s * (ROAD_WIDTH / 2 + 0.38), 0.85, 0);
            if (s < 0) leftEdge.add(curb, rail);
            else rightEdge.add(curb, rail);
          });
          chunk.add(leftEdge, rightEdge);

          // 양방향(본선 + 반대편) 가로등 개수 절반 축소(90m당 1쌍) & 은은한 밝기 조정 (눈부심 + 랙 동시 절감)
          const lampPoolGeo = new THREE.PlaneGeometry(11, 14);
          [0].forEach((lz) => {
            [-1, 1].forEach((side) => {
              const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.18, 9.5, 6), this.mats.lampPost);
              pole.position.set(side * (ROAD_WIDTH / 2 + 1.1), 4.75, lz);
              const arm = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.14, 0.16), this.mats.lampPost);
              arm.position.set(side * (ROAD_WIDTH / 2 - 0.2), 9.25, lz);
              const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.30), this.mats.lampBulb);
              bulb.position.set(side * (ROAD_WIDTH / 2 - 1.35), 9.14, lz);
              if (side > 0) rightEdge.add(pole, arm, bulb);
              else chunk.add(pole, arm, bulb);
            });
            const oppInnerArm = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.14, 0.16), this.mats.lampPost);
            oppInnerArm.position.set(OPP_CENTER_X + (ROAD_WIDTH / 2 - 0.2), 9.25, lz);
            const oppInnerBulb = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.30), this.mats.lampBulb);
            oppInnerBulb.position.set(OPP_CENTER_X + (ROAD_WIDTH / 2 - 1.35), 9.14, lz);
            chunk.add(oppInnerArm, oppInnerBulb);

            const oppOuterPole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.18, 9.5, 6), this.mats.lampPost);
            oppOuterPole.position.set(OPP_CENTER_X - (ROAD_WIDTH / 2 + 1.1), 4.75, lz);
            const oppOuterArm = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.14, 0.16), this.mats.lampPost);
            oppOuterArm.position.set(OPP_CENTER_X - (ROAD_WIDTH / 2 - 0.2), 9.25, lz);
            const oppOuterBulb = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.30), this.mats.lampBulb);
            oppOuterBulb.position.set(OPP_CENTER_X - (ROAD_WIDTH / 2 - 1.35), 9.14, lz);
            oppOuterEdge.add(oppOuterPole, oppOuterArm, oppOuterBulb);

            const pool = new THREE.Mesh(lampPoolGeo, this.mats.lampPool);
            pool.rotation.x = -Math.PI / 2;
            pool.position.set(0, 0.035, lz);
            const oppPool = new THREE.Mesh(lampPoolGeo, this.mats.lampPool);
            oppPool.rotation.x = -Math.PI / 2;
            oppPool.position.set(OPP_CENTER_X, 0.035, lz);
            chunk.add(pool, oppPool);
          });

          // 본선 + 반대편 양측 가드레일 LED 반사경(표지병) 스트립 (간격 최적화로 드로우콜 절감)
          for (let cz = -CHUNK_LEN / 2 + 15; cz < CHUNK_LEN / 2; cz += 30) {
            const studL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.45), this.mats.catEyeLeft);
            studL.position.set(-ROAD_WIDTH / 2 - 0.25, 0.94, cz);
            const studR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.45), this.mats.catEyeRight);
            studR.position.set(ROAD_WIDTH / 2 + 0.25, 0.94, cz);
            rightEdge.add(studR);

            const oppStudInner = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.45), this.mats.catEyeLeft);
            oppStudInner.position.set(OPP_CENTER_X + ROAD_WIDTH / 2 + 0.25, 0.94, cz);
            const oppStudOuter = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.45), this.mats.catEyeRight);
            oppStudOuter.position.set(OPP_CENTER_X - ROAD_WIDTH / 2 - 0.25, 0.94, cz);
            oppOuterEdge.add(oppStudOuter);

            chunk.add(studL, oppStudInner);
          }

          // 3청크마다 본선 + 반대편 쌍둥이 시네마틱 럭셔리 하이웨이 LED 아치 게이트 배치
          if (i % 3 === 1) {
            [0, OPP_CENTER_X].forEach((archCenterX) => {
              const archGroup = new THREE.Group();
              archGroup.position.x = archCenterX;
              const pL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 10.6, 0.9), this.mats.lampPost);
              pL.position.set(-ROAD_WIDTH / 2 - 0.95, 5.3, 0);
              const pR = new THREE.Mesh(new THREE.BoxGeometry(0.65, 10.6, 0.9), this.mats.lampPost);
              pR.position.set(ROAD_WIDTH / 2 + 0.95, 5.3, 0);
              const topBeam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 2.6, 0.55, 0.95), this.mats.lampPost);
              topBeam.position.set(0, 10.4, 0);
              const neonTop = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 1.8, 0.14, 0.24), this.mats.archEdge);
              neonTop.position.set(0, 10.05, 0.42);
              const neonGold = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH * 0.55, 0.1, 0.22), this.mats.archGold);
              neonGold.position.set(0, 10.74, 0.42);
              const sideStripL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 8.8, 0.2), this.mats.archEdge);
              sideStripL.position.set(-ROAD_WIDTH / 2 - 0.56, 5.0, 0.42);
              const sideStripR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 8.8, 0.2), this.mats.archEdge);
              sideStripR.position.set(ROAD_WIDTH / 2 + 0.56, 5.0, 0.42);
              archGroup.add(pL, pR, topBeam, neonTop, neonGold, sideStripL, sideStripR);
              chunk.add(archGroup);
            });
          }

          // 좌측 건물/풍경 레이어는 맞은편 반대방향 4차선 바깥쪽(-20m 오프셋)에 배치해 도로와 겹치지 않게 함
          const LEFT_SHIFT = -(ROAD_WIDTH + 2.4);
          const leftApt = this._buildApartmentComplex(-1);
          leftApt.position.x = LEFT_SHIFT;
          const leftCity = this._buildCitySkyline(-1);
          leftCity.position.x = LEFT_SHIFT;
          const coastalProps = this._buildCoastalProps();
          coastalProps.position.x = LEFT_SHIFT;
          const leftNature = this._buildNatureProps(-1);
          leftNature.position.x = LEFT_SHIFT;
          const leftRural = this._buildRuralVillage(-1);
          leftRural.position.x = LEFT_SHIFT;

          const roadsideTreesRight = buildRoadsideTreeRow(1, 0, i);
          const roadsideTreesLeft = buildRoadsideTreeRow(-1, LEFT_SHIFT, i + 1);

          const layers = {
            leftApt,
            rightApt: this._buildApartmentComplex(1),
            leftBarrier: this._buildSoundproofBarrierWall(LEFT_SHIFT - ROAD_WIDTH / 2 - 0.85),
            rightBarrier: this._buildSoundproofBarrierWall(ROAD_WIDTH / 2 + 0.85),
            leftCity,
            rightCity: this._buildCitySkyline(1),
            coastalProps,
            leftNature,
            rightNature: this._buildNatureProps(1),
            leftRural,
            rightRural: this._buildRuralVillage(1),
            roadsideTreesRight,
            roadsideTreesLeft
          };
          chunk.add(...Object.values(layers));
          chunk.userData = { index: i, zoneType: 'city', rightEdge, oppOuterEdge, ...layers };
          worldGroup.add(chunk);
          chunks.push(chunk);
        }

        function applyChunkZone(chunk, zoneType, isSeaBridge) {
          const ud = chunk.userData;
          ud.zoneType = zoneType;
          ud.leftApt.visible = false;
          ud.rightApt.visible = false;
          ud.leftBarrier.visible = false;
          ud.rightBarrier.visible = false;
          ud.leftCity.visible = false;
          ud.rightCity.visible = false;
          ud.coastalProps.visible = false;
          ud.leftNature.visible = false;
          ud.rightNature.visible = false;
          ud.leftRural.visible = false;
          ud.rightRural.visible = false;
          if (ud.roadsideTreesRight) ud.roadsideTreesRight.visible = !isSeaBridge;
          if (ud.roadsideTreesLeft) ud.roadsideTreesLeft.visible = !isSeaBridge && zoneType !== 'coastal';

          if (isSeaBridge) {
            ud.coastalProps.visible = true;
            return;
          }
          if (zoneType === 'rural') {
            // 시골 구간(서울 20km 이상): 오직 촌·단독주택 마을만 표시 (빌딩/아파트 없음)
            ud.leftRural.visible = true;
            ud.rightRural.visible = true;
          } else if (zoneType === 'apartment') {
            // 요구사항 #5: 아파트가 도로 바로 옆에 있는 경우에만 소음방지벽 표시
            ud.leftApt.visible = true;
            ud.leftBarrier.visible = true;
            ud.rightApt.visible = true;
            ud.rightBarrier.visible = true;
          } else if (zoneType === 'coastal') {
            ud.coastalProps.visible = true;
            ud.rightCity.visible = true;
          } else if (zoneType === 'city') {
            ud.leftCity.visible = true;
            ud.rightCity.visible = true;
          } else {
            ud.leftNature.visible = true;
            ud.rightNature.visible = true;
          }
        }

        chunks.forEach((ch, idx) => applyChunkZone(ch, INITIAL_ZONES[idx % INITIAL_ZONES.length], false));
        return { chunks, applyChunkZone };
      }

      _buildConstructionSite() {
        const constructionGroup = new THREE.Group();
        const conPatch = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 56), new THREE.MeshStandardMaterial({ color: '#1c2028', roughness: 0.96 }));
        conPatch.rotation.x = -Math.PI / 2;
        conPatch.position.y = 0.04;
        constructionGroup.add(conPatch);

        const conBarrierMat = new THREE.MeshStandardMaterial({ map: this.textures.constructionMap, roughness: 0.65 });
        const coneMat = new THREE.MeshStandardMaterial({ color: '#f97316', emissive: '#ea580c', emissiveIntensity: 0.35 });
        for (let z = -26; z <= 26; z += 5.2) {
          const b = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.05, 4.4), conBarrierMat);
          b.position.set(1.9, 0.52, z);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.85, 8), coneMat);
          cone.position.set(2.3, 0.42, z + 2.2);
          constructionGroup.add(b, cone);
        }

        const arrowFrame = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.5, 0.28), sharedDarkTrimMat);
        arrowFrame.position.set(0, 2.2, 26);
        const arrowFace = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.35), new THREE.MeshBasicMaterial({ map: this.textures.arrowBoardMap }));
        arrowFace.position.set(0, 2.2, 26.16);
        const arrowPole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.0, 8), sharedDarkTrimMat);
        arrowPole.position.set(0, 1.0, 26);
        constructionGroup.add(arrowFrame, arrowFace, arrowPole);

        const excavator = new THREE.Group();
        excavator.position.set(-0.2, 0, -4);
        const exYellowMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.4, metalness: 0.35 });
        const exTrack = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 3.2), sharedDarkTrimMat);
        exTrack.position.y = 0.28;
        const exCab = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.35, 2.1), exYellowMat);
        exCab.position.set(0, 1.25, 0.2);
        exCab.castShadow = true;
        const exArmPivot = new THREE.Group();
        exArmPivot.name = 'ExcavatorArm';
        exArmPivot.position.set(0, 1.5, -0.75);
        const exBoom = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 2.8), exYellowMat);
        exBoom.position.set(0, 0.65, -1.2);
        exBoom.rotation.x = 0.45;
        const exBucket = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.55, 0.72), sharedDarkTrimMat);
        exBucket.position.set(0, 0.1, -2.55);
        exArmPivot.add(exBoom, exBucket);
        excavator.add(exTrack, exCab, exArmPivot);
        constructionGroup.add(excavator);

        const worker = new THREE.Group();
        worker.position.set(0.7, 0, 14);
        const wTorso = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.8, 0.35), new THREE.MeshStandardMaterial({ color: '#bef264', emissive: '#84cc16', emissiveIntensity: 0.45 }));
        wTorso.position.y = 1.05;
        const wHead = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: '#facc15' }));
        wHead.position.y = 1.68;
        const wLegs = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.7, 0.3), sharedDarkTrimMat);
        wLegs.position.y = 0.35;
        worker.add(wTorso, wHead, wLegs);
        constructionGroup.add(worker);

        const excavatorMixer = new THREE.AnimationMixer(excavator);
        const digTrack = new THREE.NumberKeyframeTrack('ExcavatorArm.rotation[x]', [0, 1.2, 2.4], [0.15, -0.45, 0.15]);
        excavatorMixer.clipAction(new THREE.AnimationClip('excavatorDig', 2.4, [digTrack])).play();

        constructionGroup.visible = false;
        this.scene.add(constructionGroup);
        return { constructionGroup, excavatorMixer };
      }

      _buildICExit(opts = {}) {
        const isOpposite = Boolean(opts.isOpposite);
        const icExitGroup = new THREE.Group();
        const rampRoad = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 72), new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.85 }));
        rampRoad.rotation.x = -Math.PI / 2;
        rampRoad.rotation.z = -0.26;
        rampRoad.position.set(17.5, 0.03, -8);
        icExitGroup.add(rampRoad);

        const gantryPillarL = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 9.5, 8), this.mats.rail);
        gantryPillarL.position.set(ROAD_WIDTH / 2 + 0.6, 4.75, 16);
        const gantryPillarR = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 9.5, 8), this.mats.rail);
        gantryPillarR.position.set(ROAD_WIDTH / 2 + 12.5, 4.75, 16);
        const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.45, 0.45), this.mats.rail);
        gantryBeam.position.set(ROAD_WIDTH / 2 + 6.5, 8.8, 16);
        const icSignMat = new THREE.MeshBasicMaterial({ map: this.textures.getICSignTexture('서울') });
        const icSignBoard = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 3.6), icSignMat);
        icSignBoard.position.set(ROAD_WIDTH / 2 + 5.8, 7.6, 16.35);

        const tollArch = new THREE.Mesh(
          new THREE.BoxGeometry(9.2, 1.4, 2.2),
          new THREE.MeshStandardMaterial({ color: '#1d4ed8', emissive: '#1e40af', emissiveIntensity: 0.55 })
        );
        tollArch.position.set(22.5, 5.2, -24);
        tollArch.rotation.y = -0.26;

        if (!isOpposite) {
          const blockerBar = new THREE.Mesh(
            new THREE.BoxGeometry(0.25, 0.5, 16),
            new THREE.MeshStandardMaterial({ map: this.textures.constructionMap, emissive: '#991b1b', emissiveIntensity: 0.35 })
          );
          blockerBar.position.set(ROAD_WIDTH / 2 + 0.75, 1.05, 4);
          const blockerLabel = this.textures.createLabelSprite('⛔ AI 전용 출구 (본선 직진)', 'rgba(127,29,29,0.9)', '#fecaca', '#ef4444');
          blockerLabel.position.set(ROAD_WIDTH / 2 + 3.2, 3.2, 10);
          icExitGroup.add(blockerBar, blockerLabel);
        }

        icExitGroup.add(gantryPillarL, gantryPillarR, gantryBeam, icSignBoard, tollArch);
        icExitGroup.visible = false;
        this.scene.add(icExitGroup);
        return { icExitGroup, icSignMat };
      }

      _buildICEntry(opts = {}) {
        const isOpposite = Boolean(opts.isOpposite);
        const icEntryGroup = new THREE.Group();
        // 우측에서 고속도로 본선(전방 -Z 방향)으로 합류하는 진입 램프
        const rampRoad = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 74), new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.85 }));
        rampRoad.rotation.x = -Math.PI / 2;
        rampRoad.rotation.z = 0.26;
        rampRoad.position.set(17.5, 0.03, 8);
        icEntryGroup.add(rampRoad);

        const gantryPillarL = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 9.5, 8), this.mats.rail);
        gantryPillarL.position.set(ROAD_WIDTH / 2 + 0.6, 4.75, -14);
        const gantryPillarR = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 9.5, 8), this.mats.rail);
        gantryPillarR.position.set(ROAD_WIDTH / 2 + 12.5, 4.75, -14);
        const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.45, 0.45), this.mats.rail);
        gantryBeam.position.set(ROAD_WIDTH / 2 + 6.5, 8.8, -14);
        const icEntrySignMat = new THREE.MeshBasicMaterial({ map: this.textures.getICEntrySignTexture('수원') });
        const icEntrySignBoard = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 3.6), icEntrySignMat);
        icEntrySignBoard.position.set(ROAD_WIDTH / 2 + 5.8, 7.6, -13.65);

        // 진입 게이트 아치 (파란 하이패스 진입 아치)
        const entryArch = new THREE.Mesh(
          new THREE.BoxGeometry(9.2, 1.4, 2.2),
          new THREE.MeshStandardMaterial({ color: '#0284c7', emissive: '#0369a1', emissiveIntensity: 0.65 })
        );
        entryArch.position.set(22.5, 5.2, 24);
        entryArch.rotation.y = 0.26;

        // 플레이어 진입 차단 바 & 안내 라벨 (본선 전용)
        if (!isOpposite) {
          const blockerBar = new THREE.Mesh(
            new THREE.BoxGeometry(0.25, 0.5, 16),
            new THREE.MeshStandardMaterial({ map: this.textures.constructionMap, emissive: '#991b1b', emissiveIntensity: 0.35 })
          );
          blockerBar.position.set(ROAD_WIDTH / 2 + 0.75, 1.05, -4);
          const blockerLabel = this.textures.createLabelSprite('⛔ 진입 불가 · AI 본선 합류로', 'rgba(127,29,29,0.92)', '#fde68a', '#f97316');
          blockerLabel.position.set(ROAD_WIDTH / 2 + 3.4, 3.2, -10);
          icEntryGroup.add(blockerBar, blockerLabel);
        }

        icEntryGroup.add(gantryPillarL, gantryPillarR, gantryBeam, icEntrySignBoard, entryArch);
        icEntryGroup.visible = false;
        this.scene.add(icEntryGroup);
        return { icEntryGroup, icEntrySignMat };
      }

      _buildRegionWelcomeGantry() {
        const regionWelcomeGroup = new THREE.Group();
        const pL = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 10.6, 8), this.mats.rail);
        pL.position.set(-ROAD_WIDTH / 2 - 0.9, 5.3, 0);
        const pR = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 10.6, 8), this.mats.rail);
        pR.position.set(ROAD_WIDTH / 2 + 0.9, 5.3, 0);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 2.8, 0.65, 0.65), this.mats.rail);
        beam.position.set(0, 10.2, 0);
        const goldStrip = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 2.2, 0.14, 0.22), this.mats.archGold);
        goldStrip.position.set(0, 10.62, 0.32);

        const regionSignMat = new THREE.MeshBasicMaterial({ map: this.textures.getRegionWelcomeSignTexture('서울') });
        const board = new THREE.Mesh(new THREE.PlaneGeometry(14.6, 3.9), regionSignMat);
        board.position.set(0, 8.3, 0.40);
        const boardBack = new THREE.Mesh(new THREE.BoxGeometry(14.9, 4.15, 0.35), sharedDarkTrimMat);
        boardBack.position.set(0, 8.3, 0.2);

        regionWelcomeGroup.add(pL, pR, beam, goldStrip, boardBack, board);
        regionWelcomeGroup.visible = false;
        this.scene.add(regionWelcomeGroup);
        return { regionWelcomeGroup, regionSignMat };
      }

      _buildGasStation(opts = {}) {
        const isOpposite = Boolean(opts.isOpposite);
        const gasStationGroup = new THREE.Group();
        const gasBayRoad = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 76), new THREE.MeshStandardMaterial({ color: '#3b4252', roughness: 0.8 }));
        gasBayRoad.rotation.x = -Math.PI / 2;
        gasBayRoad.position.set(ROAD_WIDTH / 2 + 5.8, 0.03, 0);

        const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(11.0, 1.15, 28), new THREE.MeshStandardMaterial({ color: '#059669', roughness: 0.3, metalness: 0.3 }));
        canopyRoof.position.set(ROAD_WIDTH / 2 + 7.2, 6.2, 0);
        canopyRoof.castShadow = true;
        const canopyFrontSign = new THREE.Mesh(new THREE.PlaneGeometry(10.8, 2.2), new THREE.MeshBasicMaterial({ map: this.textures.gasCanopyMap }));
        canopyFrontSign.position.set(ROAD_WIDTH / 2 + 7.2, 6.2, 14.05);
        const canopySideSign = new THREE.Mesh(new THREE.PlaneGeometry(27.6, 1.8), new THREE.MeshBasicMaterial({ map: this.textures.gasCanopyMap }));
        canopySideSign.rotation.y = -Math.PI / 2;
        canopySideSign.position.set(ROAD_WIDTH / 2 + 1.65, 6.2, 0);
        gasStationGroup.add(gasBayRoad, canopyRoof, canopyFrontSign, canopySideSign);

        [-10, 0, 10].forEach((pz) => {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 6.0, 10), sharedChromeMat);
          col.position.set(ROAD_WIDTH / 2 + 8.6, 3.0, pz);
          gasStationGroup.add(col);
        });
        [-8, -2.5, 3.5, 9].forEach((pz, idx) => {
          const isEV = idx >= 2;
          const pump = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.1, 0.85), new THREE.MeshStandardMaterial({ color: isEV ? '#0284c7' : '#f59e0b', roughness: 0.35, metalness: 0.4 }));
          pump.position.set(ROAD_WIDTH / 2 + 8.4, 1.05, pz);
          const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.45), new THREE.MeshBasicMaterial({ color: isEV ? '#67e8f9' : '#fef08a' }));
          screen.rotation.y = -Math.PI / 2;
          screen.position.set(ROAD_WIDTH / 2 + 7.9, 1.45, pz);
          gasStationGroup.add(pump, screen);
        });

        const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.6, 8.2, 0.7), new THREE.MeshStandardMaterial({ color: '#064e3b', roughness: 0.4 }));
        pylon.position.set(ROAD_WIDTH / 2 + 4.5, 4.1, 32);
        const gasBadge = this.textures.createLabelSprite(isOpposite ? '⛽ 반대편 주유소' : '⛽ 주유소 · EV 충전 [E]', 'rgba(6,78,59,0.92)', '#6ee7b7', '#34d399');
        gasBadge.position.set(ROAD_WIDTH / 2 + 4.5, 9.4, 32);
        gasStationGroup.add(pylon, gasBadge);

        gasStationGroup.visible = false;
        this.scene.add(gasStationGroup);
        return { gasStationGroup };
      }

      _buildEvChargingStation(opts = {}) {
        const isOpposite = Boolean(opts.isOpposite);
        const evStationGroup = new THREE.Group();
        const bayRoad = new THREE.Mesh(
          new THREE.PlaneGeometry(12.5, 78),
          new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.72, metalness: 0.12 })
        );
        bayRoad.rotation.x = -Math.PI / 2;
        bayRoad.position.set(ROAD_WIDTH / 2 + 6.2, 0.035, 0);

        // 청록색 EV 전용 바닥 구역 마킹
        const evPad = new THREE.Mesh(
          new THREE.PlaneGeometry(7.2, 26),
          new THREE.MeshStandardMaterial({ color: '#0369a1', emissive: '#0284c7', emissiveIntensity: 0.35, roughness: 0.6 })
        );
        evPad.rotation.x = -Math.PI / 2;
        evPad.position.set(ROAD_WIDTH / 2 + 6.4, 0.045, 0);

        // 미래형 화이트 & 시안 LED 아치 캐노피
        const canopyMat = new THREE.MeshPhysicalMaterial({ color: '#f8fafc', roughness: 0.22, metalness: 0.3, clearcoat: 0.8 });
        const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.85, 28), canopyMat);
        canopyRoof.position.set(ROAD_WIDTH / 2 + 7.4, 6.1, 0);
        canopyRoof.castShadow = true;

        const ledStripMat = new THREE.MeshStandardMaterial({ color: '#67e8f9', emissive: '#06b6d4', emissiveIntensity: 2.6 });
        const ledTrim = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.16, 28.2), ledStripMat);
        ledTrim.position.set(ROAD_WIDTH / 2 + 7.4, 5.65, 0);

        const canopyFront = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 2.0), new THREE.MeshBasicMaterial({ map: this.textures.evStationCanopyMap }));
        canopyFront.position.set(ROAD_WIDTH / 2 + 7.4, 6.2, 14.08);
        const canopySide = new THREE.Mesh(new THREE.PlaneGeometry(27.6, 1.7), new THREE.MeshBasicMaterial({ map: this.textures.evStationCanopyMap }));
        canopySide.rotation.y = -Math.PI / 2;
        canopySide.position.set(ROAD_WIDTH / 2 + 1.65, 6.2, 0);

        evStationGroup.add(bayRoad, evPad, canopyRoof, ledTrim, canopyFront, canopySide);

        [-10, 0, 10].forEach((pz) => {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 5.9, 10), sharedChromeMat);
          col.position.set(ROAD_WIDTH / 2 + 9.4, 2.95, pz);
          evStationGroup.add(col);
        });

        // 350kW 초급속 EV 충전기 4기
        [-8, -2.5, 3.5, 9].forEach((pz) => {
          const charger = new THREE.Mesh(
            new THREE.BoxGeometry(0.85, 2.3, 0.72),
            new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.25, metalness: 0.35 })
          );
          charger.position.set(ROAD_WIDTH / 2 + 9.2, 1.15, pz);
          const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.75), ledStripMat);
          screen.rotation.y = -Math.PI / 2;
          screen.position.set(ROAD_WIDTH / 2 + 8.76, 1.48, pz);
          evStationGroup.add(charger, screen);
        });

        // 충전 중인 AI 전기차 1대 배치
        const parkedEv = Car3DFactory.build(CARS_3D_CATALOG[5], this.textures);
        parkedEv.position.set(ROAD_WIDTH / 2 + 5.8, 0, -8.5);
        evStationGroup.add(parkedEv);

        const evBadge = this.textures.createLabelSprite(isOpposite ? '⚡ 반대편 EV 초급속 충전소' : '⚡ 전기차 초급속 충전소 · 진입 후 [E]', 'rgba(8,47,73,0.92)', '#bae6fd', '#38bdf8');
        evBadge.position.set(ROAD_WIDTH / 2 + 5.0, 9.2, 28);
        evStationGroup.add(evBadge);

        evStationGroup.visible = false;
        this.scene.add(evStationGroup);
        return { evStationGroup };
      }

      _buildRestArea(opts = {}) {
        const isOpposite = Boolean(opts.isOpposite);
        const restAreaGroup = new THREE.Group();
        const baseX = ROAD_WIDTH / 2;

        // 1) 넓은 진입로 + 휴게소 광장 아스팔트
        const plaza = new THREE.Mesh(
          new THREE.PlaneGeometry(34, 118),
          new THREE.MeshStandardMaterial({ color: '#2b3340', roughness: 0.84, metalness: 0.06 })
        );
        plaza.rotation.x = -Math.PI / 2;
        plaza.position.set(baseX + 17, 0.032, 0);
        restAreaGroup.add(plaza);

        // 2) 주차장 구획선 바닥 (주차칸 6면 + VIP 주차칸)
        const parkingFloor = new THREE.Mesh(
          new THREE.PlaneGeometry(13.5, 58),
          new THREE.MeshStandardMaterial({ map: this.textures.parkingLotMap, roughness: 0.82 })
        );
        parkingFloor.rotation.x = -Math.PI / 2;
        parkingFloor.position.set(baseX + 11.5, 0.046, 0);
        restAreaGroup.add(parkingFloor);

        // 주차장 카스토퍼 + 주차된 3D 차량 3대 (중간 VIP 칸은 플레이어 직접 주차용으로 비워둠!)
        const parkedSpecs = [
          { idx: 0, z: -23.5, rotY: Math.PI / 2 },
          { idx: 2, z: -14.0, rotY: Math.PI / 2 },
          { idx: 10, z: 14.5, rotY: Math.PI / 2 },
          { idx: 7, z: 25.5, rotY: Math.PI / 2 }
        ];
        parkedSpecs.forEach((p) => {
          const spec = CARS_3D_CATALOG[p.idx] || CARS_3D_CATALOG[0];
          const car = Car3DFactory.build(spec, this.textures);
          car.rotation.y = p.rotY;
          car.position.set(baseX + 12.2, 0, p.z);
          restAreaGroup.add(car);
        });

        // 보도블록(인도) 단차
        const sidewalk = new THREE.Mesh(
          new THREE.BoxGeometry(3.2, 0.22, 62),
          new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.88 })
        );
        sidewalk.position.set(baseX + 19.6, 0.11, 0);
        restAreaGroup.add(sidewalk);

        // 3) 휴게소 본관 건물 — 안쪽 내부(푸드코트/카페/테이블/조명)까지 완전 구현!
        const bldX = baseX + 26.5;
        const bldW = 11.5;
        const bldH = 6.2;
        const bldLen = 54;

        // 실내 타일 바닥
        const indoorFloor = new THREE.Mesh(
          new THREE.PlaneGeometry(bldW, bldLen),
          new THREE.MeshStandardMaterial({ color: '#f1e8d6', roughness: 0.38, metalness: 0.08 })
        );
        indoorFloor.rotation.x = -Math.PI / 2;
        indoorFloor.position.set(bldX, 0.24, 0);

        // 뒷벽 & 좌우 측벽 & 천장/지붕 캐노피
        const wallMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.65 });
        const innerWallMat = new THREE.MeshStandardMaterial({ color: '#fef3c7', roughness: 0.72 });
        const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.6, bldH, bldLen), innerWallMat);
        backWall.position.set(bldX + bldW / 2, bldH / 2, 0);
        const sideWallN = new THREE.Mesh(new THREE.BoxGeometry(bldW, bldH, 0.6), wallMat);
        sideWallN.position.set(bldX, bldH / 2, -bldLen / 2);
        const sideWallS = new THREE.Mesh(new THREE.BoxGeometry(bldW, bldH, 0.6), wallMat);
        sideWallS.position.set(bldX, bldH / 2, bldLen / 2);
        const roof = new THREE.Mesh(
          new THREE.BoxGeometry(bldW + 4.2, 0.9, bldLen + 2.4),
          new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.4, metalness: 0.55 })
        );
        roof.position.set(bldX - 1.2, bldH + 0.45, 0);
        roof.castShadow = true;

        // 전면 투명 파노라마 유리 파사드 (안쪽 내부가 훤히 들여다보임)
        const glassFacade = new THREE.Mesh(
          new THREE.PlaneGeometry(bldLen - 1.2, bldH - 0.5),
          new THREE.MeshPhysicalMaterial({ color: '#bae6fd', roughness: 0.08, transparent: true, opacity: 0.24, side: THREE.DoubleSide })
        );
        glassFacade.rotation.y = -Math.PI / 2;
        glassFacade.position.set(bldX - bldW / 2, bldH / 2, 0);

        // 건물 전면 대형 프리미엄 간판
        const mainSign = new THREE.Mesh(new THREE.PlaneGeometry(24, 3.2), new THREE.MeshBasicMaterial({ map: this.textures.restAreaSignMap }));
        mainSign.rotation.y = -Math.PI / 2;
        mainSign.position.set(bldX - bldW / 2 - 2.15, bldH + 0.5, 0);

        restAreaGroup.add(indoorFloor, backWall, sideWallN, sideWallS, roof, glassFacade, mainSign);

        // 내부 푸드코트 주문 카운터 + 발광 메뉴 보드 + 카페 바
        const counterMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.55 });
        const counter = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.15, 28), counterMat);
        counter.position.set(bldX + 2.6, 0.82, 0);
        const menuBoard = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 1.4, 24),
          new THREE.MeshStandardMaterial({ color: '#fef9c3', emissive: '#fde68a', emissiveIntensity: 1.55 })
        );
        menuBoard.position.set(bldX + 4.9, 3.8, 0);
        restAreaGroup.add(counter, menuBoard);

        // 내부 식탁 & 의자 6세트 + 실내 천장 따뜻한 조명 패널
        const tableMat = new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.5 });
        const chairMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.6 });
        const ceilingLightMat = new THREE.MeshStandardMaterial({ color: '#fffbeb', emissive: '#fde68a', emissiveIntensity: 2.2 });
        for (let tz = -20; tz <= 20; tz += 8) {
          const tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.12, 2.4), tableMat);
          tableTop.position.set(bldX - 2.2, 1.05, tz);
          const tableLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.85, 8), chairMat);
          tableLeg.position.set(bldX - 2.2, 0.62, tz);
          const chairL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.72, 1.6), chairMat);
          chairL.position.set(bldX - 3.4, 0.6, tz);
          const chairR = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.72, 1.6), chairMat);
          chairR.position.set(bldX - 1.0, 0.6, tz);
          const lampPanel = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 3.2), ceilingLightMat);
          lampPanel.position.set(bldX - 0.5, bldH - 0.18, tz);
          restAreaGroup.add(tableTop, tableLeg, chairL, chairR, lampPanel);
        }

        // 휴게소 진입 대형 안내 표지판
        const restBadge = this.textures.createLabelSprite(isOpposite ? '🏪 반대편 하이웨이 휴게소' : '🏪 하이웨이 휴게소 · 주차장 진입 후 [E]', 'rgba(15,23,42,0.94)', '#fef3c7', '#f5d08a');
        restBadge.scale.set(6.2, 1.45, 1);
        restBadge.position.set(baseX + 7.5, 9.6, 44);
        restAreaGroup.add(restBadge);

        restAreaGroup.visible = false;
        this.scene.add(restAreaGroup);
        return { restAreaGroup };
      }

      _buildWideBusStop(opts = {}) {
        const isOpposite = Boolean(opts.isOpposite);
        const wideBusStopGroup = new THREE.Group();
        const baseX = ROAD_WIDTH / 2;

        // 1) 우측 광역버스 전용 정차 차로 (파란 버스전용차로 바닥 + 붉은 경계선)
        const busBayRoad = new THREE.Mesh(
          new THREE.PlaneGeometry(9.2, 82),
          new THREE.MeshStandardMaterial({ color: '#1e3a5f', roughness: 0.78, metalness: 0.08 })
        );
        busBayRoad.rotation.x = -Math.PI / 2;
        busBayRoad.position.set(baseX + 4.6, 0.036, 0);

        const redLaneLine = new THREE.Mesh(
          new THREE.PlaneGeometry(0.45, 76),
          new THREE.MeshBasicMaterial({ color: '#ef4444' })
        );
        redLaneLine.rotation.x = -Math.PI / 2;
        redLaneLine.position.set(baseX + 0.4, 0.048, 0);

        // 2) 승강장 플랫폼 (인도)
        const platform = new THREE.Mesh(
          new THREE.BoxGeometry(4.4, 0.34, 42),
          new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.85 })
        );
        platform.position.set(baseX + 10.6, 0.17, 0);

        // 3) 모던 유리 쉘터 캐노피 + 기둥 + 대형 광역버스 정류장 간판
        const shelterRoof = new THREE.Mesh(
          new THREE.BoxGeometry(4.8, 0.45, 34),
          new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.35, metalness: 0.3 })
        );
        shelterRoof.position.set(baseX + 10.6, 4.6, 0);
        shelterRoof.castShadow = true;

        const shelterBackGlass = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 3.8, 32),
          new THREE.MeshPhysicalMaterial({ color: '#bae6fd', roughness: 0.1, transparent: true, opacity: 0.42 })
        );
        shelterBackGlass.position.set(baseX + 12.6, 2.3, 0);

        const stopSignFront = new THREE.Mesh(
          new THREE.PlaneGeometry(18, 2.8),
          new THREE.MeshBasicMaterial({ map: this.textures.wideBusStopSignMap })
        );
        stopSignFront.rotation.y = -Math.PI / 2;
        stopSignFront.position.set(baseX + 8.15, 5.2, 0);

        [-14, -5, 5, 14].forEach((pz) => {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 4.5, 8), sharedChromeMat);
          post.position.set(baseX + 12.2, 2.25, pz);
          wideBusStopGroup.add(post);
        });

        // 4) 버스 도착정보 LED 전광판 (BIS) + 벤치 2개
        const bisStand = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 1.4), sharedDarkTrimMat);
        bisStand.position.set(baseX + 9.4, 1.8, 12);
        const bisScreen = new THREE.Mesh(
          new THREE.PlaneGeometry(1.15, 1.8),
          new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#f59e0b', emissiveIntensity: 1.6 })
        );
        bisScreen.rotation.y = -Math.PI / 2;
        bisScreen.position.set(baseX + 9.2, 2.2, 12);
        wideBusStopGroup.add(bisStand, bisScreen);

        [-7, 4].forEach((bz) => {
          const bench = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.55, 3.8), new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.6 }));
          bench.position.set(baseX + 11.4, 0.62, bz);
          wideBusStopGroup.add(bench);
        });

        // 5) 광역버스를 기다리는 3D 승객 4명
        const coatColors = ['#1d4ed8', '#0f766e', '#7c3aed', '#ea580c'];
        [-9, -3, 2, 7].forEach((pz, idx) => {
          const person = new THREE.Group();
          const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.78, 0.34), new THREE.MeshStandardMaterial({ color: coatColors[idx], roughness: 0.7 }));
          torso.position.y = 1.08;
          const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), new THREE.MeshStandardMaterial({ color: '#fed7aa', roughness: 0.7 }));
          head.position.y = 1.68;
          const legs = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.68, 0.28), sharedDarkTrimMat);
          legs.position.y = 0.36;
          person.add(torso, head, legs);
          person.position.set(baseX + 9.6, 0.34, pz);
          wideBusStopGroup.add(person);
        });

        // 정류장 안내 표지판 스프라이트
        const busBadge = this.textures.createLabelSprite(isOpposite ? '🚌 반대편 광역버스 정류장' : '🚌 광역버스 정류장 · AI 전용', 'rgba(153,27,27,0.94)', '#fef08a', '#ef4444');
        busBadge.scale.set(5.4, 1.3, 1);
        busBadge.position.set(baseX + 5.2, 8.6, 26);

        wideBusStopGroup.add(busBayRoad, redLaneLine, platform, shelterRoof, shelterBackGlass, stopSignFront, busBadge);
        wideBusStopGroup.visible = false;
        this.scene.add(wideBusStopGroup);
        return { wideBusStopGroup };
      }

      _buildCCTVGantry() {
        const cctvGantryGroup = new THREE.Group();
        const gL = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 8.2, 8), this.mats.rail);
        gL.position.set(-ROAD_WIDTH / 2 - 0.8, 4.1, 0);
        const gR = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 8.2, 8), this.mats.rail);
        gR.position.set(ROAD_WIDTH / 2 + 0.8, 4.1, 0);
        const gTop = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 2.4, 0.55, 0.55), this.mats.rail);
        gTop.position.set(0, 7.9, 0);
        const cctvSign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.2), new THREE.MeshBasicMaterial({ map: this.textures.cctvSignMap }));
        cctvSign.position.set(-2.4, 7.9, 0.34);
        const cctvSpeedSignMat = new THREE.MeshBasicMaterial({ map: this.textures.getSpeedSignTexture(100), transparent: true });
        const cctvSpeedSign = new THREE.Mesh(new THREE.CircleGeometry(1.35, 28), cctvSpeedSignMat);
        cctvSpeedSign.position.set(4.8, 7.9, 0.34);
        cctvGantryGroup.add(gL, gR, gTop, cctvSign, cctvSpeedSign);

        const cctvLeds = [];
        LANE_X.forEach((lx) => {
          const camBox = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.85), sharedDarkTrimMat);
          camBox.position.set(lx, 7.15, 0.32);
          const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.2, 12), sharedChromeMat);
          lens.rotation.x = Math.PI / 2;
          lens.position.set(lx, 7.12, 0.78);
          const ledMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ff1111', emissiveIntensity: 3.0 });
          const led = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), ledMat);
          led.position.set(lx + 0.18, 7.26, 0.78);
          cctvLeds.push(ledMat);
          cctvGantryGroup.add(camBox, lens, led);
        });

        const loopStrip = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH - 1.2, 0.35), new THREE.MeshBasicMaterial({ color: '#facc15' }));
        loopStrip.rotation.x = -Math.PI / 2;
        loopStrip.position.set(0, 0.04, 1.5);
        cctvGantryGroup.add(loopStrip);

        cctvGantryGroup.visible = false;
        this.scene.add(cctvGantryGroup);
        return { cctvGantryGroup, cctvSpeedSignMat, cctvLeds };
      }

      _buildSpeedLimitSign() {
        const speedLimitSignGroup = new THREE.Group();
        const slPost = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4.4, 8), this.mats.rail);
        slPost.position.set(ROAD_WIDTH / 2 + 1.2, 2.2, 0);
        const slDiscMat = new THREE.MeshBasicMaterial({ map: this.textures.getSpeedSignTexture(100), transparent: true });
        const slDisc = new THREE.Mesh(new THREE.CircleGeometry(1.15, 24), slDiscMat);
        slDisc.position.set(ROAD_WIDTH / 2 + 1.2, 4.4, 0.14);
        speedLimitSignGroup.add(slPost, slDisc);
        speedLimitSignGroup.visible = false;
        this.scene.add(speedLimitSignGroup);
        return { speedLimitSignGroup, slDiscMat };
      }

      _buildAICrashScene() {
        const aiCrashSceneGroup = new THREE.Group();
        const crashCar1 = Car3DFactory.build(CARS_3D_CATALOG[0], this.textures);
        crashCar1.rotation.set(0, 0.55, 0.14);
        crashCar1.position.set(-0.3, 0, -2.5);
        const crashCar2 = Car3DFactory.build(CARS_3D_CATALOG[2], this.textures);
        crashCar2.rotation.y = -0.32;
        crashCar2.position.set(0.4, 0, 2.8);
        const crashPolice = Car3DFactory.build(CARS_3D_CATALOG[4], this.textures);
        crashPolice.rotation.y = 0.18;
        crashPolice.position.set(0.2, 0, 10.5);

        const tri = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.85, 3), new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 1.5 }));
        tri.position.set(0, 0.45, 16);
        const crashFire = new THREE.Mesh(new THREE.ConeGeometry(0.95, 2.4, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.9, 0.15), transparent: true, opacity: 0.85 }));
        crashFire.position.set(0, 1.3, 0.1);
        const crashSmoke = new THREE.Mesh(new THREE.SphereGeometry(1.45, 10, 8), new THREE.MeshStandardMaterial({ color: '#1f2937', transparent: true, opacity: 0.72, roughness: 1 }));
        crashSmoke.position.set(0, 3.2, 0.2);
        const crashLabel = this.textures.createLabelSprite('🚨 전방 추돌 사고 현장 (서행)', 'rgba(127,29,29,0.9)', '#fde68a', '#f97316');
        crashLabel.position.set(0, 4.8, 0);

        aiCrashSceneGroup.add(crashCar1, crashCar2, crashPolice, tri, crashFire, crashSmoke, crashLabel);
        aiCrashSceneGroup.visible = false;
        this.scene.add(aiCrashSceneGroup);
        return { aiCrashSceneGroup, crashPolice, crashFire, crashSmoke };
      }

      _buildFinishArch() {
        const finishArchGroup = new THREE.Group();
        const fPillarL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 9.5, 1.1), this.mats.rail);
        fPillarL.position.set(-ROAD_WIDTH / 2 - 0.6, 4.75, 0);
        const fPillarR = new THREE.Mesh(new THREE.BoxGeometry(1.1, 9.5, 1.1), this.mats.rail);
        fPillarR.position.set(ROAD_WIDTH / 2 + 0.6, 4.75, 0);
        const checkerTex = makeCanvasTex(512, 128, (g, w, h) => {
          const sz = 32;
          for (let y = 0; y < h; y += sz) {
            for (let x = 0; x < w; x += sz) {
              g.fillStyle = ((x / sz + y / sz) % 2 === 0) ? '#ffffff' : '#0f172a';
              g.fillRect(x, y, sz, sz);
            }
          }
          g.fillStyle = 'rgba(225, 29, 72, 0.88)';
          g.fillRect(110, 24, 292, 80);
          g.fillStyle = '#ffffff';
          g.font = '900 42px Orbitron, sans-serif';
          g.textAlign = 'center';
          g.fillText('FINISH 🏁', w / 2, 78);
        }, 1, 1, 8);
        const fBanner = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 2.2, 2.8, 0.7), new THREE.MeshBasicMaterial({ map: checkerTex }));
        fBanner.position.set(0, 8.2, 0);
        finishArchGroup.add(fPillarL, fPillarR, fBanner);
        finishArchGroup.visible = false;
        this.scene.add(finishArchGroup);
        return finishArchGroup;
      }

      // 3D 고속도로 대형 LED 안내전광판 표지판 (화면 오버레이 대신 도로 위 표지판에 표시)
      _buildVmsGantry() {
        const vmsGantryGroup = new THREE.Group();
        const pL = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 10.4, 8), this.mats.rail);
        pL.position.set(-ROAD_WIDTH / 2 - 0.9, 5.2, 0);
        const pR = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 10.4, 8), this.mats.rail);
        pR.position.set(ROAD_WIDTH / 2 + 0.9, 5.2, 0);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 2.8, 0.58, 0.62), this.mats.rail);
        beam.position.set(0, 9.9, 0);

        const housing = new THREE.Mesh(new THREE.BoxGeometry(14.2, 3.55, 0.55), sharedDarkTrimMat);
        housing.position.set(0, 8.2, 0.15);

        const vmsDisplay = this.textures.createDynamicVmsTexture();
        const screenMat = new THREE.MeshBasicMaterial({ map: vmsDisplay.tex });
        const screen = new THREE.Mesh(new THREE.PlaneGeometry(13.6, 3.2), screenMat);
        screen.position.set(0, 8.2, 0.46);

        // 양쪽 상단 깜빡이는 황색 경고 LED 램프
        const vmsLeds = [];
        [-6.65, 6.65].forEach((lx) => {
          const ledMat = new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#f59e0b', emissiveIntensity: 3.0 });
          const led = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), ledMat);
          led.position.set(lx, 10.25, 0.35);
          vmsLeds.push(ledMat);
          vmsGantryGroup.add(led);
        });

        vmsGantryGroup.add(pL, pR, beam, housing, screen);
        vmsGantryGroup.visible = false;
        this.scene.add(vmsGantryGroup);
        return { vmsGantryGroup, vmsDisplay, vmsLeds };
      }

      // 3D 야생동물 보호구역(제한속도 45km/h) 표지판 + 실제 도로 횡단 3D 고라니·멧돼지 풀
      _buildWildlifeSystem() {
        const wildlifeSignGroup = new THREE.Group();
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 5.4, 8), this.mats.rail);
        post.position.set(ROAD_WIDTH / 2 + 1.45, 2.7, 0);
        const signBack = new THREE.Mesh(new THREE.BoxGeometry(2.85, 2.85, 0.14), sharedDarkTrimMat);
        signBack.position.set(ROAD_WIDTH / 2 + 1.45, 4.35, 0);
        const signFront = new THREE.Mesh(
          new THREE.PlaneGeometry(2.75, 2.75),
          new THREE.MeshBasicMaterial({ map: this.textures.wildlifeSignMap })
        );
        signFront.position.set(ROAD_WIDTH / 2 + 1.45, 4.35, 0.09);
        const wildlifeSignBeaconMat = new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#f59e0b', emissiveIntensity: 3.4 });
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), wildlifeSignBeaconMat);
        beacon.position.set(ROAD_WIDTH / 2 + 1.45, 5.95, 0);
        wildlifeSignGroup.add(post, signBack, signFront, beacon);
        wildlifeSignGroup.visible = false;
        this.scene.add(wildlifeSignGroup);

        const deerCoat = new THREE.MeshStandardMaterial({ color: '#a16236', roughness: 0.78 });
        const deerBelly = new THREE.MeshStandardMaterial({ color: '#e7d3b7', roughness: 0.85 });
        const antlerMat = new THREE.MeshStandardMaterial({ color: '#d6c3a5', roughness: 0.65 });
        const hoofMat = new THREE.MeshStandardMaterial({ color: '#1c1917', roughness: 0.7 });
        const boarCoat = new THREE.MeshStandardMaterial({ color: '#443225', roughness: 0.88 });
        const boarSnoutMat = new THREE.MeshStandardMaterial({ color: '#b47b6a', roughness: 0.7 });
        const tuskMat = new THREE.MeshStandardMaterial({ color: '#fef9c3', roughness: 0.35 });

        const createDeerMesh = () => {
          const g = new THREE.Group();
          const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 1.55), deerCoat);
          body.position.set(0, 1.05, 0);
          body.castShadow = true;
          const belly = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 1.32), deerBelly);
          belly.position.set(0, 0.76, 0);
          const neck = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.75, 0.34), deerCoat);
          neck.position.set(0, 1.52, -0.62);
          neck.rotation.x = 0.28;
          const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.56), deerCoat);
          head.position.set(0, 1.88, -0.84);
          const tail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.22), deerBelly);
          tail.position.set(0, 1.18, 0.84);
          [-0.14, 0.14].forEach((ex) => {
            const ear = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.12), deerCoat);
            ear.position.set(ex * 1.15, 2.08, -0.72);
            ear.rotation.z = -Math.sign(ex) * 0.35;
            const antMain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.45, 6), antlerMat);
            antMain.position.set(ex * 0.8, 2.22, -0.78);
            antMain.rotation.z = -Math.sign(ex) * 0.32;
            const antTip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.24, 6), antlerMat);
            antTip.position.set(ex * 1.45, 2.34, -0.82);
            antTip.rotation.z = Math.sign(ex) * 0.25;
            g.add(ear, antMain, antTip);
          });
          const legs = [];
          [[-0.2, -0.52], [0.2, -0.52], [-0.2, 0.52], [0.2, 0.52]].forEach(([lx, lz]) => {
            const pivot = new THREE.Group();
            pivot.position.set(lx, 0.82, lz);
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.78, 0.16), deerCoat);
            leg.position.y = -0.39;
            const hoof = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.12, 0.18), hoofMat);
            hoof.position.y = -0.78;
            pivot.add(leg, hoof);
            g.add(pivot);
            legs.push(pivot);
          });
          g.add(body, belly, neck, head, tail);
          const warnTag = this.textures.createLabelSprite('🦌 야생동물 횡단 주의!', 'rgba(180,83,9,0.92)', '#fef08a', '#facc15');
          warnTag.scale.set(3.4, 0.85, 1);
          warnTag.position.set(0, 2.9, 0);
          g.add(warnTag);
          g.userData = { species: 'deer', legs };
          return g;
        };

        const createBoarMesh = () => {
          const g = new THREE.Group();
          const body = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.68, 1.38), boarCoat);
          body.position.set(0, 0.76, 0);
          body.castShadow = true;
          const head = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.5, 0.52), boarCoat);
          head.position.set(0, 0.78, -0.82);
          const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.24, 8), boarSnoutMat);
          snout.rotation.x = Math.PI / 2;
          snout.position.set(0, 0.68, -1.12);
          [-0.18, 0.18].forEach((tx) => {
            const tusk = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.24, 6), tuskMat);
            tusk.position.set(tx, 0.72, -1.08);
            tusk.rotation.z = -Math.sign(tx) * 0.45;
            tusk.rotation.x = -0.35;
            const ear = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.12), boarCoat);
            ear.position.set(tx * 1.15, 1.08, -0.76);
            g.add(tusk, ear);
          });
          const mane = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 1.05), hoofMat);
          mane.position.set(0, 1.14, -0.1);
          const legs = [];
          [[-0.24, -0.45], [0.24, -0.45], [-0.24, 0.45], [0.24, 0.45]].forEach(([lx, lz]) => {
            const pivot = new THREE.Group();
            pivot.position.set(lx, 0.48, lz);
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.46, 0.18), boarCoat);
            leg.position.y = -0.23;
            pivot.add(leg);
            g.add(pivot);
            legs.push(pivot);
          });
          g.add(body, head, snout, mane);
          const warnTag = this.textures.createLabelSprite('🐗 멧돼지 출현! 감속!', 'rgba(127,29,29,0.92)', '#fde68a', '#f97316');
          warnTag.scale.set(3.4, 0.85, 1);
          warnTag.position.set(0, 2.25, 0);
          g.add(warnTag);
          g.userData = { species: 'boar', legs };
          return g;
        };

        const wildlifePool = [];
        for (let i = 0; i < 4; i++) {
          const isDeer = i % 2 === 0;
          const mesh = isDeer ? createDeerMesh() : createBoarMesh();
          mesh.visible = false;
          this.scene.add(mesh);
          wildlifePool.push({
            mesh,
            species: isDeer ? 'deer' : 'boar',
            active: false,
            x: 14,
            z: -260,
            dir: -1, // -1: 우→좌 횡단, +1: 좌→우 횡단
            crossSpeed: isDeer ? 9.5 : 8.2,
            phase: i * 1.7
          });
        }
        return { wildlifeSignGroup, wildlifeSignBeaconMat, wildlifePool };
      }

      // 각 지역 대표 3D 랜드마크 8종 (입구·출구·시설 제외 구간 우측 외곽에 웅장하게 전시)
      _buildRegionalLandmarks() {
        const regionalLandmarkGroup = new THREE.Group();
        const baseX = ROAD_WIDTH / 2 + 24;
        const landmarksByKey = {};
        let gangwonFerrisWheel = null;

        const whiteSteel = new THREE.MeshPhysicalMaterial({ color: '#e2e8f0', roughness: 0.25, metalness: 0.72, clearcoat: 0.6 });
        const glassTower = new THREE.MeshPhysicalMaterial({ color: '#38bdf8', emissive: '#0284c7', emissiveIntensity: 0.45, roughness: 0.12, metalness: 0.65, clearcoat: 1.0 });
        const stoneMat = new THREE.MeshStandardMaterial({ color: '#a8a29e', roughness: 0.88 });
        const basaltMat = new THREE.MeshStandardMaterial({ color: '#3f3f46', roughness: 0.92 });
        const hanokRoofMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.72, metalness: 0.18 });
        const hanokRedMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.55 });
        const neonCyan = new THREE.MeshStandardMaterial({ color: '#67e8f9', emissive: '#06b6d4', emissiveIntensity: 2.4 });
        const neonGold = new THREE.MeshStandardMaterial({ color: '#fde68a', emissive: '#f59e0b', emissiveIntensity: 2.4 });
        const neonRed = new THREE.MeshStandardMaterial({ color: '#fca5a5', emissive: '#ef4444', emissiveIntensity: 2.6 });

        const makeBadge = (text, bg, border) => {
          const sp = this.textures.createLabelSprite(text, bg, '#ffffff', border);
          sp.scale.set(7.5, 1.75, 1);
          return sp;
        };

        // 1) 서울/수도권: N서울타워 + 롯데월드타워
        {
          const g = new THREE.Group();
          const hill = new THREE.Mesh(new THREE.ConeGeometry(14, 10, 10), this.mats.mountain);
          hill.position.set(baseX + 2, 5, 0);
          const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, 24, 12), whiteSteel);
          shaft.position.set(baseX + 2, 20, 0);
          const deck = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 3.4, 4.5, 14), glassTower);
          deck.position.set(baseX + 2, 32, 0);
          const deckRing = new THREE.Mesh(new THREE.TorusGeometry(4.35, 0.28, 8, 24), neonRed);
          deckRing.rotation.x = Math.PI / 2;
          deckRing.position.set(baseX + 2, 34.1, 0);
          const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.55, 12, 8), neonCyan);
          spire.position.set(baseX + 2, 40, 0);
          // 옆 롯데월드타워 (초고층 테이퍼 유리 타워)
          const lotte = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 5.2, 54, 6), glassTower);
          lotte.position.set(baseX + 16, 27, -14);
          const lotteGlow = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.45, 2.5, 6), neonGold);
          lotteGlow.position.set(baseX + 16, 53, -14);
          const badge = makeBadge('🗼 서울 · N서울타워 & 롯데월드타워', 'rgba(15,23,42,0.92)', '#38bdf8');
          badge.position.set(baseX + 2, 16, 12);
          g.add(hill, shaft, deck, deckRing, spire, lotte, lotteGlow, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.seoul = g;
        }

        // 2) 인천/서해안: 인천대교 주탑 & 송도 트라이보울
        {
          const g = new THREE.Group();
          const pylonL = new THREE.Mesh(new THREE.BoxGeometry(1.6, 36, 1.8), whiteSteel);
          pylonL.position.set(baseX + 4, 18, -7);
          pylonL.rotation.x = 0.14;
          const pylonR = new THREE.Mesh(new THREE.BoxGeometry(1.6, 36, 1.8), whiteSteel);
          pylonR.position.set(baseX + 4, 18, 7);
          pylonR.rotation.x = -0.14;
          const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.8, 12), neonCyan);
          crossBeam.position.set(baseX + 4, 16, 0);
          const triBowl = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 3.2, 6.2, 12), glassTower);
          triBowl.position.set(baseX + 14, 3.1, 10);
          const triRim = new THREE.Mesh(new THREE.TorusGeometry(7.3, 0.28, 8, 24), neonCyan);
          triRim.rotation.x = Math.PI / 2;
          triRim.position.set(baseX + 14, 6.2, 10);
          const badge = makeBadge('🌉 인천 · 인천대교 & 송도 트라이보울', 'rgba(8,47,73,0.92)', '#38bdf8');
          badge.position.set(baseX + 2, 15, 14);
          g.add(pylonL, pylonR, crossBeam, triBowl, triRim, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.incheon = g;
        }

        // 3) 대전/충청: 대전 한빛탑 (엑스포 과학공원)
        {
          const g = new THREE.Group();
          const base = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 6.8, 5, 14), stoneMat);
          base.position.set(baseX + 4, 2.5, 0);
          const body = new THREE.Mesh(new THREE.ConeGeometry(3.4, 36, 14), whiteSteel);
          body.position.set(baseX + 4, 22, 0);
          const ringDisc = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.5, 1.4, 24), glassTower);
          ringDisc.position.set(baseX + 4, 21, 0);
          const neonRing = new THREE.Mesh(new THREE.TorusGeometry(8.7, 0.35, 8, 32), neonCyan);
          neonRing.rotation.x = Math.PI / 2;
          neonRing.position.set(baseX + 4, 21, 0);
          const topOrb = new THREE.Mesh(new THREE.SphereGeometry(2.1, 12, 10), neonGold);
          topOrb.position.set(baseX + 4, 40.5, 0);
          const badge = makeBadge('🛸 대전 · 한빛탑 엑스포 과학공원', 'rgba(30,27,75,0.92)', '#67e8f9');
          badge.position.set(baseX + 2, 14, 12);
          g.add(base, body, ringDisc, neonRing, topOrb, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.daejeon = g;
        }

        // 4) 대구/경북: 경주 첨성대 & 대구 83타워
        {
          const g = new THREE.Group();
          const cheomBase = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.2, 7.2), stoneMat);
          cheomBase.position.set(baseX + 1, 1.1, 6);
          const cheomMid = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3.6, 12.5, 16), stoneMat);
          cheomMid.position.set(baseX + 1, 8.2, 6);
          const cheomTop = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.2, 5.6), stoneMat);
          cheomTop.position.set(baseX + 1, 15.0, 6);
          const cheomDoor = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 0.6), sharedDarkTrimMat);
          cheomDoor.position.set(baseX - 2.1, 8.4, 6);
          // 대구 83타워
          const t83Shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.4, 34, 8), whiteSteel);
          t83Shaft.position.set(baseX + 14, 17, -10);
          const t83Deck = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 3.2, 4.8, 8), neonGold);
          t83Deck.position.set(baseX + 14, 32, -10);
          const t83Spire = new THREE.Mesh(new THREE.ConeGeometry(0.8, 10, 8), neonRed);
          t83Spire.position.set(baseX + 14, 39.5, -10);
          const badge = makeBadge('🏯 경북 · 경주 첨성대 & 대구 83타워', 'rgba(69,26,3,0.92)', '#f5d08a');
          badge.position.set(baseX + 2, 19, 6);
          g.add(cheomBase, cheomMid, cheomTop, cheomDoor, t83Shaft, t83Deck, t83Spire, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.gyeongbuk = g;
        }

        // 5) 부산/울산/경남: 광안대교 & 해운대 마린시티
        {
          const g = new THREE.Group();
          [-10, 10].forEach((pz) => {
            const p1 = new THREE.Mesh(new THREE.BoxGeometry(1.8, 32, 1.8), whiteSteel);
            p1.position.set(baseX + 3, 16, pz);
            const pGlow = new THREE.Mesh(new THREE.BoxGeometry(2.0, 28, 0.4), neonCyan);
            pGlow.position.set(baseX + 2.0, 16, pz);
            g.add(p1, pGlow);
          });
          const cable = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 24), neonGold);
          cable.position.set(baseX + 3, 27, 0);
          const marine1 = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.8, 42, 10), glassTower);
          marine1.position.set(baseX + 16, 21, -6);
          const marine2 = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.0, 34, 10), glassTower);
          marine2.position.set(baseX + 15, 17, 8);
          const badge = makeBadge('🌉 부산 · 광안대교 & 해운대 마린시티', 'rgba(12,74,110,0.92)', '#38bdf8');
          badge.position.set(baseX + 2, 15, 14);
          g.add(cable, marine1, marine2, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.busan = g;
        }

        // 6) 광주/전라: 전주 한옥마을 풍남문
        {
          const g = new THREE.Group();
          const stoneBase = new THREE.Mesh(new THREE.BoxGeometry(12, 5.2, 18), stoneMat);
          stoneBase.position.set(baseX + 4, 2.6, 0);
          const archGate = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 12.4, 12), sharedDarkTrimMat);
          archGate.rotation.z = Math.PI / 2;
          archGate.position.set(baseX + 4, 2.2, 0);
          const pavilion1 = new THREE.Mesh(new THREE.BoxGeometry(9.2, 4.2, 14.5), hanokRedMat);
          pavilion1.position.set(baseX + 4, 7.2, 0);
          const roof1 = new THREE.Mesh(new THREE.ConeGeometry(10.8, 3.6, 4), hanokRoofMat);
          roof1.rotation.y = Math.PI / 4;
          roof1.position.set(baseX + 4, 10.6, 0);
          const pavilion2 = new THREE.Mesh(new THREE.BoxGeometry(6.4, 3.4, 10.2), hanokRedMat);
          pavilion2.position.set(baseX + 4, 13.0, 0);
          const roof2 = new THREE.Mesh(new THREE.ConeGeometry(8.2, 3.4, 4), hanokRoofMat);
          roof2.rotation.y = Math.PI / 4;
          roof2.position.set(baseX + 4, 16.0, 0);
          const badge = makeBadge('🏯 호남 · 전주 한옥마을 풍남문', 'rgba(127,29,29,0.92)', '#fde047');
          badge.position.set(baseX + 2, 20, 0);
          g.add(stoneBase, archGate, pavilion1, roof1, pavilion2, roof2, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.jeolla = g;
        }

        // 7) 강원: 속초아이 대관람차(실제 회전!) & 평창 스키점프대
        {
          const g = new THREE.Group();
          const legA = new THREE.Mesh(new THREE.BoxGeometry(0.9, 18, 0.9), whiteSteel);
          legA.position.set(baseX + 4, 9, -4.5);
          legA.rotation.x = 0.25;
          const legB = new THREE.Mesh(new THREE.BoxGeometry(0.9, 18, 0.9), whiteSteel);
          legB.position.set(baseX + 4, 9, 4.5);
          legB.rotation.x = -0.25;
          const wheel = new THREE.Group();
          wheel.position.set(baseX + 4, 17, 0);
          const rimOuter = new THREE.Mesh(new THREE.TorusGeometry(10.5, 0.42, 8, 28), neonCyan);
          rimOuter.rotation.y = Math.PI / 2;
          const rimInner = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.24, 6, 20), neonGold);
          rimInner.rotation.y = Math.PI / 2;
          wheel.add(rimOuter, rimInner);
          for (let k = 0; k < 8; k++) {
            const ang = (k / 8) * Math.PI * 2;
            const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.22, 21, 0.22), whiteSteel);
            spoke.rotation.x = ang;
            const cab = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.5, 1.3), k % 2 === 0 ? neonRed : neonGold);
            cab.position.set(0, Math.cos(ang) * 10.5, Math.sin(ang) * 10.5);
            wheel.add(spoke, cab);
          }
          gangwonFerrisWheel = wheel;
          // 평창 알펜시아 스키점프 타워
          const jumpTower = new THREE.Mesh(new THREE.BoxGeometry(4.2, 28, 4.2), whiteSteel);
          jumpTower.position.set(baseX + 16, 14, -14);
          const jumpRamp = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.9, 20), neonCyan);
          jumpRamp.position.set(baseX + 16, 15, -6);
          jumpRamp.rotation.x = 0.55;
          const badge = makeBadge('🎡 강원 · 속초 대관람차 & 평창 점프대', 'rgba(15,23,42,0.92)', '#67e8f9');
          badge.position.set(baseX + 4, 30, 0);
          g.add(legA, legB, wheel, jumpTower, jumpRamp, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.gangwon = g;
        }

        // 8) 제주/국제: 제주 돌하르방 & 성산일출봉
        {
          const g = new THREE.Group();
          const body = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 9.5, 12), basaltMat);
          body.position.set(baseX + 2, 4.75, 6);
          const head = new THREE.Mesh(new THREE.SphereGeometry(2.6, 12, 10), basaltMat);
          head.position.set(baseX + 2, 10.6, 6);
          const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 3.9, 0.85, 14), basaltMat);
          hatBrim.position.set(baseX + 2, 12.6, 6);
          const hatTop = new THREE.Mesh(new THREE.SphereGeometry(2.4, 12, 8), basaltMat);
          hatTop.position.set(baseX + 2, 13.8, 6);
          const nose = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.8, 1.0), basaltMat);
          nose.position.set(baseX - 0.5, 10.4, 6);
          // 성산일출봉 분화구
          const peak = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 13.5, 19, 12), this.mats.hill);
          peak.position.set(baseX + 16, 9.5, -10);
          const badge = makeBadge('🗿 제주 · 돌하르방 & 성산일출봉', 'rgba(6,78,59,0.92)', '#34d399');
          badge.position.set(baseX + 2, 17.5, 6);
          g.add(body, head, hatBrim, hatTop, nose, peak, badge);
          g.visible = false;
          regionalLandmarkGroup.add(g);
          landmarksByKey.jeju = g;
        }

        regionalLandmarkGroup.visible = false;
        this.scene.add(regionalLandmarkGroup);
        return { regionalLandmarkGroup, landmarksByKey, gangwonFerrisWheel };
      }

      _buildHighwayTunnel() {
        const TUNNEL_LEN = 180;
        const HALF_LEN = TUNNEL_LEN / 2;
        const OPP_CENTER_X = -(ROAD_WIDTH + 2.4); // -20.0
        const tunnelGroup = new THREE.Group();

        const innerWallMat = new THREE.MeshStandardMaterial({
          color: '#1e2430',
          roughness: 0.92,
          metalness: 0.08,
          side: THREE.DoubleSide
        });
        const portalMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.86, metalness: 0.1 });
        const portalDarkMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.9 });
        const tunnelLampMat = new THREE.MeshStandardMaterial({
          color: '#ffedd5',
          emissive: '#fb923c',
          emissiveIntensity: 2.4,
          roughness: 0.2
        });
        const exitLightMat = new THREE.MeshStandardMaterial({
          color: '#bbf7d0',
          emissive: '#22c55e',
          emissiveIntensity: 2.0,
          roughness: 0.25
        });
        const tunnelSignMat = new THREE.MeshBasicMaterial({
          map: this.textures.getTunnelSignTexture('대관령 터널')
        });

        // 쌍굴(본선 x=0, 반대편 x=-20) 반원형 콘크리트 아치 터널
        const archGeo = new THREE.CylinderGeometry(10.6, 10.6, TUNNEL_LEN, 18, 1, true, Math.PI * 0.5, Math.PI);
        archGeo.rotateX(Math.PI / 2);
        const outerShellGeo = new THREE.CylinderGeometry(11.3, 11.3, TUNNEL_LEN, 14, 1, true, Math.PI * 0.5, Math.PI);
        outerShellGeo.rotateX(Math.PI / 2);

        [0, OPP_CENTER_X].forEach((cx) => {
          const innerArch = new THREE.Mesh(archGeo, innerWallMat);
          innerArch.position.set(cx, 0.05, 0);
          const outerShell = new THREE.Mesh(outerShellGeo, this.mats.hill);
          outerShell.position.set(cx, 0.25, 0);
          tunnelGroup.add(innerArch, outerShell);

          // 터널 내부 천장 나트륨 LED 조명 스트립 & 벽면 비상구 유도등
          for (let z = -HALF_LEN + 14; z <= HALF_LEN - 14; z += 26) {
            const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.18, 4.6), tunnelLampMat);
            lamp.position.set(cx, 10.25, z);
            tunnelGroup.add(lamp);

            const exitL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 1.15), exitLightMat);
            exitL.position.set(cx - 10.1, 2.3, z);
            const exitR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 1.15), exitLightMat);
            exitR.position.set(cx + 10.1, 2.3, z);
            tunnelGroup.add(exitL, exitR);
          }

          // 터널 입구(z=+90) & 출구(z=-90) 콘크리트 아치 포털 링
          [HALF_LEN, -HALF_LEN].forEach((pz) => {
            const headerBeam = new THREE.Mesh(new THREE.BoxGeometry(22.4, 3.6, 2.4), portalMat);
            headerBeam.position.set(cx, 11.8, pz);
            const leftWing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 13.6, 2.6), portalDarkMat);
            leftWing.position.set(cx - 10.6, 6.8, pz);
            const rightWing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 13.6, 2.6), portalDarkMat);
            rightWing.position.set(cx + 10.6, 6.8, pz);
            tunnelGroup.add(headerBeam, leftWing, rightWing);
          });
        });

        // 터널 중앙부 두 굴 사이 콘크리트 격벽 및 상단 산악 지붕 능선
        const centerWall = new THREE.Mesh(new THREE.BoxGeometry(2.4, 13.6, TUNNEL_LEN + 2.4), portalDarkMat);
        centerWall.position.set(OPP_CENTER_X / 2, 6.8, 0);
        const mountainCap = new THREE.Mesh(new THREE.BoxGeometry(58, 9.5, TUNNEL_LEN - 2), this.mats.hill);
        mountainCap.position.set(OPP_CENTER_X / 2, 15.8, 0);
        const mountainSlopeL = new THREE.Mesh(new THREE.ConeGeometry(28, 30, 6), this.mats.hill);
        mountainSlopeL.position.set(OPP_CENTER_X - 24, 14, 0);
        mountainSlopeL.scale.set(1.1, 1.0, 3.1);
        const mountainSlopeR = new THREE.Mesh(new THREE.ConeGeometry(28, 30, 6), this.mats.hill);
        mountainSlopeR.position.set(24, 14, 0);
        mountainSlopeR.scale.set(1.1, 1.0, 3.1);
        tunnelGroup.add(centerWall, mountainCap, mountainSlopeL, mountainSlopeR);

        // 터널 입구 대형 안내 표지판 (본선 정면 + 반대편 정면)
        const signFrameMain = new THREE.Mesh(new THREE.BoxGeometry(11.6, 2.95, 0.32), sharedDarkTrimMat);
        signFrameMain.position.set(0, 11.75, HALF_LEN + 1.25);
        const signFaceMain = new THREE.Mesh(new THREE.PlaneGeometry(11.1, 2.65), tunnelSignMat);
        signFaceMain.position.set(0, 11.75, HALF_LEN + 1.44);

        const signFrameOpp = new THREE.Mesh(new THREE.BoxGeometry(11.6, 2.95, 0.32), sharedDarkTrimMat);
        signFrameOpp.position.set(OPP_CENTER_X, 11.75, HALF_LEN + 1.25);
        const signFaceOpp = new THREE.Mesh(new THREE.PlaneGeometry(11.1, 2.65), tunnelSignMat);
        signFaceOpp.position.set(OPP_CENTER_X, 11.75, HALF_LEN + 1.44);

        tunnelGroup.add(signFrameMain, signFaceMain, signFrameOpp, signFaceOpp);
        tunnelGroup.visible = false;
        this.scene.add(tunnelGroup);
        return { tunnelGroup, tunnelSignMat, tunnelLampMat };
      }
    }

    // ------------------------------------------------------------------------
    // 6. 3D 차량 쇼룸 컨트롤러 (OrbitControls + Raycaster)
    // ------------------------------------------------------------------------
    class ShowroomController {
      constructor() {
        this.initialized = false;
        this.renderer = null;
        this.scene = null;
        this.camera = null;
        this.controls = null;
        this.carRoot = null;
        this.selectedCarId = CARS_3D_CATALOG[0].id;
        this.hoodOpen = false;
        this.textures = null;
        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2();
      }

      init(sharedTextures) {
        if (this.initialized) return;
        const canvas = document.getElementById('showroom3dCanvas');
        if (!canvas) return;

        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(global.devicePixelRatio, 2));
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#070d1a');
        const pmrem = new THREE.PMREMGenerator(renderer);
        const room = new RoomEnvironment();
        scene.environment = pmrem.fromScene(room, 0.04).texture;
        scene.environmentIntensity = 0.85;
        room.dispose();
        pmrem.dispose();

        const camera = new THREE.PerspectiveCamera(42, 1.5, 0.1, 80);
        camera.position.set(5.4, 2.6, 5.8);

        const controls = new OrbitControls(camera, canvas);
        controls.enableDamping = true;
        controls.dampingFactor = 0.06;
        controls.autoRotate = true;
        controls.autoRotateSpeed = 1.4;
        controls.minDistance = 3.2;
        controls.maxDistance = 14;
        controls.maxPolarAngle = Math.PI / 2 - 0.04;
        controls.target.set(0, 0.9, 0);

        const pedestal = new THREE.Mesh(
          new THREE.CylinderGeometry(4.4, 4.75, 0.36, 56),
          new THREE.MeshPhysicalMaterial({ color: '#090e1a', roughness: 0.14, metalness: 0.85, clearcoat: 1.0, clearcoatRoughness: 0.08 })
        );
        pedestal.position.y = -0.18;
        pedestal.receiveShadow = true;
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(4.48, 0.055, 14, 72),
          new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#f59e0b', emissiveIntensity: 2.2 })
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.015;
        const innerRing = new THREE.Mesh(
          new THREE.TorusGeometry(3.85, 0.028, 12, 64),
          new THREE.MeshStandardMaterial({ color: '#e0f2fe', emissive: '#38bdf8', emissiveIntensity: 1.8 })
        );
        innerRing.rotation.x = Math.PI / 2;
        innerRing.position.y = 0.02;
        const key = new THREE.DirectionalLight('#fff5dc', 2.9);
        key.position.set(6, 10, 6);
        key.castShadow = true;
        const rim = new THREE.DirectionalLight('#38bdf8', 1.6);
        rim.position.set(-7, 5, -6);
        scene.add(pedestal, ring, innerRing, key, rim, new THREE.HemisphereLight('#bae6fd', '#0f172a', 0.95));

        canvas.addEventListener('pointerdown', (ev) => {
          if (!this.carRoot) return;
          const rect = canvas.getBoundingClientRect();
          this.pointer.set(
            ((ev.clientX - rect.left) / rect.width) * 2 - 1,
            -((ev.clientY - rect.top) / rect.height) * 2 + 1
          );
          this.raycaster.setFromCamera(this.pointer, camera);
          if (this.raycaster.intersectObject(this.carRoot, true).length > 0 && ev.detail === 2) {
            this.toggleHood();
          }
        });

        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.controls = controls;
        this.textures = sharedTextures;
        this.initialized = true;
        this.setCar(this.selectedCarId);
      }

      setCar(carId) {
        const spec = CARS_3D_CATALOG.find((c) => c.id === carId) || CARS_3D_CATALOG[0];
        this.selectedCarId = spec.id;
        this.hoodOpen = false;
        if (this.initialized) {
          if (this.carRoot) {
            const oldHoodMat = this.carRoot.userData?.hoodMesh?.material;
            this.scene.remove(this.carRoot);
            if (oldHoodMat && typeof oldHoodMat.dispose === 'function') oldHoodMat.dispose();
          }
          this.carRoot = Car3DFactory.build(spec, this.textures, { withEngine: true, noPlate: true });
          this.scene.add(this.carRoot);
        }
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        set('showroomCarTitle', spec.name);
        set('showroomCarEngine', spec.engineLabel);
        set('showroomCarDesc', spec.desc);
        set('showroomStatSpeed', `${spec.maxSpeed} km/h`);
        set('showroomStatAccel', String(spec.accel));
        set('showroomStatLives', `❤️ ${spec.lives}`);
      }

      toggleHood() {
        this.hoodOpen = !this.hoodOpen;
        const hood = this.carRoot?.userData?.hoodMesh;
        if (hood) {
          hood.material.transparent = this.hoodOpen;
          hood.material.opacity = this.hoodOpen ? 0.18 : 1.0;
          hood.material.needsUpdate = true;
        }
        const btn = document.getElementById('showroomToggleHoodBtn');
        if (btn) btn.textContent = this.hoodOpen ? '🚘 보닛 닫기' : '⚙️ 엔진룸 보기';
      }

      update(dt, elapsed) {
        const modal = document.getElementById('car3dShopModal');
        if (!this.initialized || !modal || modal.classList.contains('hidden')) return;
        const canvas = this.renderer.domElement;
        const rect = canvas.parentElement.getBoundingClientRect();
        if (rect.width > 10 && rect.height > 10) {
          if (canvas.width !== Math.floor(rect.width * this.renderer.getPixelRatio())) {
            this.camera.aspect = rect.width / rect.height;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(rect.width, rect.height, false);
          }
        }
        this.controls.update(dt);
        const ud = this.carRoot?.userData;
        if (ud) {
          ud.pistons?.forEach((p) => { p.mesh.position.y = 0.24 + Math.sin(elapsed * 18 + p.phase) * 0.06; });
          if (ud.pulleyMesh) ud.pulleyMesh.rotation.z += dt * 14;
          if (ud.sirenRedMesh && ud.sirenBlueMesh) {
            const flip = Math.floor(elapsed * 8) % 2 === 0;
            ud.sirenRedMesh.material.emissiveIntensity = flip ? 3.5 : 0.2;
            ud.sirenBlueMesh.material.emissiveIntensity = flip ? 0.2 : 3.5;
          }
        }
        this.renderer.render(this.scene, this.camera);
      }
    }

    return {
      createAssetPipeline,
      createSharedTextures,
      ShaderLibrary,
      Car3DFactory,
      HighwayWorldBuilder,
      ShowroomController
    };
  }

  Highway3D.createBuilders = createBuilders;
})(window);

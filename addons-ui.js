/**
 * ============================================================================
 * js/addons-ui.js
 * 부가 UI/확장 모듈 (업적·칭호 / 야간·라디오 / 140+ 글로벌 커스텀 노선 /
 * 상하단 동시 테마 / 커브 구간 연출 / 통합 레벨·XP 시스템)
 * ============================================================================
 */

// ----------------------------------------------------------------------------
// 1. 업적 및 칭호 시스템 (Module Pattern)
// ----------------------------------------------------------------------------
const AchSystem = (() => {
  const LIST = [
    { id: 'start',     title: '초보 운전자',     desc: '게임을 처음 실행했습니다.',         check: () => true },
    { id: 'boost_5',   title: '질주 본능',       desc: '부스터(Space)를 5회 사용했습니다.', check: (s) => s.boosts >= 5 },
    { id: 'boost_20',  title: '음속의 제왕',     desc: '부스터(Space)를 20회 사용했습니다.', check: (s) => s.boosts >= 20 },
    { id: 'time_1m',   title: '도로 위의 베테랑', desc: '누적 주행 시간 1분을 달성했습니다.', check: (s) => s.playSec >= 60 },
    { id: 'time_5m',   title: '장거리 트러커',   desc: '누적 주행 시간 5분을 달성했습니다.', check: (s) => s.playSec >= 300 },
    { id: 'coin_500',  title: '알부자 드라이버', desc: '보유 코인 500개를 돌파했습니다.',   check: (s) => s.maxCoins >= 500 },
    { id: 'coin_2000', title: '하이웨이 재벌',   desc: '보유 코인 2,000개를 돌파했습니다.', check: (s) => s.maxCoins >= 2000 },
    { id: 'all_ach',   title: '전설의 레이서',   desc: '다른 업적을 5개 이상 달성했습니다.', check: (s) => s.unlockedCount >= 5 }
  ];

  let stats = JSON.parse(localStorage.getItem('ach_stats_v1')) || { boosts: 0, playSec: 0, maxCoins: 0 };
  let unlocked = JSON.parse(localStorage.getItem('ach_unlocked_v1')) || ['start'];
  let equipped = localStorage.getItem('ach_equipped_v1') || '초보 운전자';

  function save() {
    localStorage.setItem('ach_stats_v1', JSON.stringify(stats));
    localStorage.setItem('ach_unlocked_v1', JSON.stringify(unlocked));
    localStorage.setItem('ach_equipped_v1', equipped);
  }

  function showToast(title) {
    const t = document.getElementById('ach-toast');
    const titleEl = document.getElementById('ach-toast-title');
    if (!t || !titleEl) return;
    titleEl.textContent = `[${title}]`;
    t.style.display = 'flex';
    setTimeout(() => { t.style.display = 'none'; }, 3200);
  }

  function check() {
    stats.unlockedCount = unlocked.length;
    let newAch = null;
    LIST.forEach((a) => {
      if (!unlocked.includes(a.id) && a.check(stats)) {
        unlocked.push(a.id);
        newAch = a;
      }
    });
    if (newAch) {
      save();
      showToast(newAch.title);
    }
  }

  function updateUI() {
    const el = document.getElementById('ach-current-title');
    if (el) el.textContent = equipped;
  }

  function render() {
    const box = document.getElementById('ach-list');
    if (!box) return;
    box.innerHTML = LIST.map((a) => {
      const ok = unlocked.includes(a.id);
      const eq = equipped === a.title;
      return `
        <div style="padding:12px; border-radius:12px; border:1px solid ${ok ? '#f59e0b66' : '#1e293b'}; background:${ok ? '#1e293b' : '#020617'}; opacity:${ok ? 1 : 0.55}; display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <div>
            <div style="font-weight:bold; font-size:14px; color:${ok ? '#fbbf24' : '#94a3b8'};">
              ${ok ? '🏅' : '🔒'} ${a.title} ${eq ? '<span style="font-size:10px; background:#f59e0b; color:#000; padding:2px 6px; border-radius:99px; margin-left:4px;">장착중</span>' : ''}
            </div>
            <div style="font-size:12px; color:#94a3b8; margin-top:3px;">${a.desc}</div>
          </div>
          <div>
            ${ok
              ? (eq
                  ? '<button disabled style="padding:6px 10px; background:#334155; color:#cbd5e1; border:none; border-radius:8px; font-size:12px; font-weight:bold;">사용중</button>'
                  : `<button onclick="AchSystem.equip('${a.title}')" style="padding:6px 12px; background:#f59e0b; color:#000; border:none; border-radius:8px; font-size:12px; font-weight:bold; cursor:pointer;">장착</button>`)
              : '<span style="font-size:11px; color:#64748b; font-weight:bold;">미달성</span>'
            }
          </div>
        </div>
      `;
    }).join('');
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') { stats.boosts++; save(); check(); }
  });

  updateUI();
  return {
    open: () => { render(); const m = document.getElementById('ach-modal'); if (m) m.style.display = 'flex'; },
    close: () => { const m = document.getElementById('ach-modal'); if (m) m.style.display = 'none'; },
    equip: (t) => { equipped = t; save(); updateUI(); render(); },
    addClear: () => { stats.clears = (stats.clears || 0) + 1; save(); check(); }
  };
})();

// ----------------------------------------------------------------------------
// 2. 야간 주행 / 천둥번개 날씨 확장 및 가상 라디오 (Decorator Pattern)
// ----------------------------------------------------------------------------
(() => {
  if (typeof WEATHER_TYPES !== 'undefined' && !WEATHER_TYPES.some((w) => w.name === '야간 주행')) {
    WEATHER_TYPES.push(
      { name: '야간 주행', icon: '🌙', cls: 'night', desc: '밤 도로입니다. 헤드라이트 불빛으로 전방을 비춥니다!' },
      { name: '천둥번개', icon: '⚡', cls: 'thunder', desc: '번개가 번쩍이며 비가 몰아치는 폭풍우 구간입니다!' }
    );
  }

  const origR = window.render;
  if (origR) {
    window.render = function () {
      origR.apply(this, arguments);
      const activeW = typeof weatherCurrent !== 'undefined' ? weatherCurrent : null;
      if (activeW && (activeW.cls === 'night' || activeW.cls === 'thunder')) {
        ctx.save();
        ctx.fillStyle = activeW.cls === 'night' ? 'rgba(2, 6, 23, 0.86)' : 'rgba(5, 10, 25, 0.75)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const pX = player.x + player.width / 2;
        const pY = player.y + player.height / 2;
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.arc(pX + 30, pY, 140, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };
  }
})();

// ----------------------------------------------------------------------------
// 3. 글로벌 커스텀 노선 + 경유지 테마 + 상하단 실시간 테마 동기화 통합 컨트롤러
// ----------------------------------------------------------------------------
(() => {
  const ALL_WORLD_CITIES = [
    { name: '서울', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '부산', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '인천', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '대구', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '대전', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '광주', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '울산', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '강릉', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '속초', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '제주도', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '전주', region: '대한민국', group: 'kr', theme: 'sunset' },
    { name: '경주', region: '대한민국', group: 'kr', theme: 'sunset' },
    { name: '춘천', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '여수', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '거제', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '수원', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '청주', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '창원', region: '대한민국', group: 'kr', theme: 'neon' },
    { name: '포항', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '목포', region: '대한민국', group: 'kr', theme: 'sea' },
    { name: '도쿄', region: '일본', group: 'asia', theme: 'cyber' },
    { name: '오사카', region: '일본', group: 'asia', theme: 'neon' },
    { name: '교토', region: '일본', group: 'asia', theme: 'sunset' },
    { name: '후쿠오카', region: '일본', group: 'asia', theme: 'sea' },
    { name: '삿포로', region: '일본', group: 'asia', theme: 'snow' },
    { name: '베이징', region: '중국', group: 'asia', theme: 'sunset' },
    { name: '상하이', region: '중국', group: 'asia', theme: 'cyber' },
    { name: '홍콩', region: '중국', group: 'asia', theme: 'cyber' },
    { name: '타이베이', region: '대만', group: 'asia', theme: 'neon' },
    { name: '싱가포르', region: '싱가포르', group: 'asia', theme: 'sea' },
    { name: '방콕', region: '태국', group: 'asia', theme: 'sunset' },
    { name: '하노이', region: '베트남', group: 'asia', theme: 'sunset' },
    { name: '다낭', region: '베트남', group: 'asia', theme: 'sea' },
    { name: '뉴욕', region: '미국', group: 'us', theme: 'cyber' },
    { name: '로스앤젤레스', region: '미국', group: 'us', theme: 'sunset' },
    { name: '샌프란시스코', region: '미국', group: 'us', theme: 'sea' },
    { name: '라스베이거스', region: '미국', group: 'us', theme: 'neon' },
    { name: '시애틀', region: '미국', group: 'us', theme: 'rain' },
    { name: '토론토', region: '캐나다', group: 'us', theme: 'snow' },
    { name: '밴쿠버', region: '캐나다', group: 'us', theme: 'snow' },
    { name: '런던', region: '영국', group: 'eu', theme: 'rain' },
    { name: '파리', region: '프랑스', group: 'eu', theme: 'sunset' },
    { name: '로마', region: '이탈리아', group: 'eu', theme: 'sunset' },
    { name: '베를린', region: '독일', group: 'eu', theme: 'neon' },
    { name: '취리히', region: '스위스', group: 'eu', theme: 'snow' },
    { name: '레이캬비크', region: '아이슬란드', group: 'eu', theme: 'snow' },
    { name: '이스탄불', region: '튀르키예', group: 'eu', theme: 'sunset' },
    { name: '블라디보스토크', region: '러시아', group: 'eu', theme: 'snow' },
    { name: '시드니', region: '호주', group: 'au', theme: 'sea' },
    { name: '두바이', region: '아랍에미리트', group: 'me', theme: 'desert' },
    { name: '카이로', region: '이집트', group: 'af', theme: 'desert' }
  ];

  function getCityTheme(cityName) {
    const found = ALL_WORLD_CITIES.find((c) => c.name === cityName);
    if (found) return found.theme;
    if (/제주|부산|인천|시드니|싱가포르|속초|강릉|울산/.test(cityName)) return 'sea';
    if (/토론토|밴쿠버|모스크바|취리히|삿포로|레이캬비크/.test(cityName)) return 'snow';
    if (/두바이|카이로|리야드/.test(cityName)) return 'desert';
    if (/런던|시애틀|더블린/.test(cityName)) return 'rain';
    if (/도쿄|뉴욕|상하이|홍콩/.test(cityName)) return 'cyber';
    return 'neon';
  }

  if (typeof ROUTE_DATA !== 'undefined') {
    ROUTE_DATA.forEach((route) => {
      route.waypoints?.forEach((wp) => { if (!wp.theme) wp.theme = getCityTheme(wp.name); });
    });
  }

  function populateCitySelects() {
    const startSel = document.getElementById('customRouteStartSelect');
    const endSel = document.getElementById('customRouteEndSelect');
    const wpSel = document.getElementById('customRouteWaypointsSelect');
    if (!startSel || !endSel || !wpSel) return;

    startSel.innerHTML = '';
    endSel.innerHTML = '';
    wpSel.innerHTML = '';
    ALL_WORLD_CITIES.forEach((city, idx) => {
      const label = `${city.name} [${city.region}]`;
      const o1 = new Option(label, city.name);
      const o2 = new Option(label, city.name, false, idx === 1);
      const o3 = new Option(label, city.name);
      startSel.appendChild(o1);
      endSel.appendChild(o2);
      wpSel.appendChild(o3);
    });
    updateAutoWaypoints();
  }

  function updateAutoWaypoints() {
    const startSel = document.getElementById('customRouteStartSelect');
    const endSel = document.getElementById('customRouteEndSelect');
    const wpSel = document.getElementById('customRouteWaypointsSelect');
    if (!startSel || !endSel || !wpSel) return;
    const startObj = ALL_WORLD_CITIES.find((c) => c.name === startSel.value);
    const endObj = ALL_WORLD_CITIES.find((c) => c.name === endSel.value);
    const hubs = ['도쿄', '싱가포르', '홍콩', '두바이', '방콕', '로스앤젤레스', '런던', '뉴욕'];

    Array.from(wpSel.options).forEach((opt) => {
      if (opt.value === startSel.value || opt.value === endSel.value) { opt.selected = false; return; }
      const cityObj = ALL_WORLD_CITIES.find((c) => c.name === opt.value);
      if (!cityObj || !startObj || !endObj) { opt.selected = false; return; }
      opt.selected = (startObj.group === endObj.group && cityObj.group === startObj.group)
        ? ['대전', '대구', '상하이', '파리'].includes(opt.value)
        : hubs.includes(opt.value);
    });
  }

  document.addEventListener('change', (e) => {
    if (e.target.id === 'customRouteStartSelect' || e.target.id === 'customRouteEndSelect') updateAutoWaypoints();
  });

  const titleBar = document.querySelector('#startOverlay .flex.justify-between.items-center.border-b');
  if (titleBar && !document.getElementById('openCustomModalBtn')) {
    const btnContainer = titleBar.querySelector('.flex.items-center.gap-2\\.5') || titleBar;
    const customBtn = document.createElement('button');
    customBtn.id = 'openCustomModalBtn';
    customBtn.innerHTML = '<i class="fa-solid fa-earth-americas"></i> 글로벌 노선 설계';
    customBtn.className = 'cursor-pointer px-3.5 py-2 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-black text-xs md:text-sm rounded-xl shadow-lg transition transform active:scale-95 flex items-center gap-1.5';
    customBtn.onclick = () => {
      populateCitySelects();
      document.getElementById('customRouteModal')?.classList.remove('hidden');
    };
    btnContainer.appendChild(customBtn);
  }

  document.getElementById('closeCustomModal')?.addEventListener('click', () => {
    document.getElementById('customRouteModal')?.classList.add('hidden');
  });

  document.getElementById('saveCustomRouteBtn')?.addEventListener('click', () => {
    const titleInput = document.getElementById('customRouteTitle')?.value.trim() || '월드 드라이브 코스';
    const startCity = document.getElementById('customRouteStartSelect')?.value || '서울';
    const endCity = document.getElementById('customRouteEndSelect')?.value || '부산';
    const totalDist = parseInt(document.getElementById('customRouteDist')?.value, 10) || 1500;
    const wpSel = document.getElementById('customRouteWaypointsSelect');
    const selectedWps = wpSel ? Array.from(wpSel.selectedOptions).map((o) => o.value) : [];

    let seq = [startCity, ...selectedWps, endCity].filter((c, i, arr) => arr.indexOf(c) === i);
    if (seq.length < 2) seq = [startCity, endCity];

    const waypoints = seq.map((name, idx) => ({
      name,
      dist: Math.round((totalDist / (seq.length - 1)) * idx),
      theme: getCityTheme(name)
    }));
    waypoints[waypoints.length - 1].dist = totalDist;

    if (typeof ROUTE_DATA !== 'undefined') {
      ROUTE_DATA.unshift({ id: `custom_${Date.now()}`, title: titleInput, totalDist, isCustom: true, waypoints });
      selectedRouteIndex = 0;
      if (typeof renderRouteList === 'function') renderRouteList();
      if (typeof setupRouteNodes === 'function') setupRouteNodes();
      window.UnifiedGame?.onRouteCreated();
    }
    document.getElementById('customRouteModal')?.classList.add('hidden');
    alert(`[${titleInput}] 글로벌 테마 노선이 생성되었습니다!\n출발: ${startCity} ➔ 목적지: ${endCity} (총 ${totalDist}km)`);
  });

  // 커스텀 노선 삭제 버튼 연동
  const origRenderList = window.renderRouteList;
  if (typeof origRenderList === 'function') {
    window.renderRouteList = function () {
      origRenderList.apply(this, arguments);
      document.querySelectorAll('#routeListContainer > div').forEach((item, idx) => {
        const routeObj = typeof ROUTE_DATA !== 'undefined' ? ROUTE_DATA[idx] : null;
        if (routeObj && routeObj.isCustom && !item.querySelector('.delete-custom-btn')) {
          const delBtn = document.createElement('button');
          delBtn.innerHTML = '🗑️';
          delBtn.className = 'delete-custom-btn ml-2 px-2 py-1 bg-red-600/80 hover:bg-red-500 text-white rounded text-xs transition';
          delBtn.title = '이 커스텀 노선 삭제';
          delBtn.onclick = (e) => {
            e.stopPropagation();
            if (confirm(`[${routeObj.title}] 노선을 삭제하시겠습니까?`)) {
              ROUTE_DATA.splice(idx, 1);
              selectedRouteIndex = 0;
              window.renderRouteList();
              if (typeof setupRouteNodes === 'function') setupRouteNodes();
            }
          };
          (item.querySelector('span') || item).appendChild(delBtn);
        }
      });
    };
    setTimeout(() => window.renderRouteList(), 200);
  }

  // 2D 모드 커브 & 테마 오버레이 데코레이터
  const curveIndices = new Set([2, 7, 12, 16, 21]);
  const origR = window.render;
  if (origR) {
    window.render = function () {
      const activeRoute = typeof ROUTE_DATA !== 'undefined' && ROUTE_DATA[selectedRouteIndex] ? ROUTE_DATA[selectedRouteIndex] : { waypoints: [], totalDist: 100 };
      const wpCount = activeRoute.waypoints.length || 10;
      const curIdx = Math.min(wpCount - 1, Math.floor((currentDistance / (activeRoute.totalDist || 100)) * wpCount));
      let currentTheme = 'neon';
      activeRoute.waypoints.forEach((wp) => { if (currentDistance >= wp.dist && wp.theme) currentTheme = wp.theme; });

      ctx.save();
      if (curveIndices.has(curIdx)) ctx.translate(Math.sin(currentDistance * 0.08) * 25, 0);
      origR.apply(this, arguments);

      const overlays = {
        sea: 'rgba(14, 116, 144, 0.15)',
        snow: 'rgba(241, 245, 249, 0.12)',
        sunset: 'rgba(249, 115, 22, 0.15)',
        desert: 'rgba(234, 179, 8, 0.15)',
        rain: 'rgba(71, 85, 105, 0.22)',
        cyber: 'rgba(217, 70, 239, 0.12)'
      };
      if (overlays[currentTheme]) {
        ctx.fillStyle = overlays[currentTheme];
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.restore();
    };
  }
})();

// ----------------------------------------------------------------------------
// 4. 초보자 가이드 UI (레벨/XP 시스템 제거됨 · 하위 호환 안전 스텁 유지)
// ----------------------------------------------------------------------------
(() => {
  // 기존 레벨 UI DOM 요소가 남아 있다면 제거
  document.getElementById('levelDisplay')?.remove();
  document.getElementById('new-level-ui')?.remove();

  const guideBtn = document.getElementById('beginner-guide-btn');
  const guidePanel = document.getElementById('beginner-guide-panel');
  const guideClose = document.getElementById('beginner-guide-close');
  guideBtn?.addEventListener('click', () => {
    if (guidePanel) guidePanel.style.display = guidePanel.style.display === 'none' ? 'block' : 'none';
  });
  guideClose?.addEventListener('click', () => {
    if (guidePanel) guidePanel.style.display = 'none';
  });

  const noopUnified = {
    getState: () => ({}),
    gainXp() {},
    addLevel() {},
    onCarPurchased() {},
    onRouteCreated() {},
    onCollectionCompleted() {}
  };
  window.UnifiedGame = noopUnified;
  window.LevelSystem = noopUnified;
})();

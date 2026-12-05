/* ============================================================
   电脑音乐遥控器 · 手机端逻辑
   ============================================================ */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const els = {
    connDot: $('connDot'),
    pcName: $('pcName'),
    banner: $('banner'),
    bannerText: $('bannerText'),
    retryBtn: $('retryBtn'),
    settingsBtn: $('settingsBtn'),
    artImg: $('artImg'),
    artFallback: $('artFallback'),
    title: $('title'),
    artist: $('artist'),
    chips: $('chips'),
    progressRow: $('progressRow'),
    seek: $('seek'),
    timeNow: $('timeNow'),
    timeTotal: $('timeTotal'),
    shuffleBtn: $('shuffleBtn'),
    prevBtn: $('prevBtn'),
    playBtn: $('playBtn'),
    playIcon: $('playIcon'),
    nextBtn: $('nextBtn'),
    repeatBtn: $('repeatBtn'),
    modeRow: $('modeRow'),
    modeChips: $('modeChips'),
    modeHint: $('modeHint'),
    muteBtn: $('muteBtn'),
    volIcon: $('volIcon'),
    volume: $('volume'),
    volNum: $('volNum'),
    emptyState: $('emptyState'),
    refreshBtn: $('refreshBtn'),
    appChip: $('appChip'),
    footerHint: $('footerHint'),
    toast: $('toast'),
  };

  const state = {
    status: null,
    sessionId: null,
    draggingProgress: false,
    draggingVolume: false,
    volumeHoldUntil: 0,
    connected: null,
    failures: 0,
    basePos: 0,
    baseAt: 0,
    rate: 1,
    pollTimer: null,
    tickTimer: null,
    sending: false,
  };

  const ERROR_TEXT = {
    AGENT_OFFLINE: '电脑端程序未连接，请检查黑窗口是否还在运行',
    AGENT_TIMEOUT: '电脑响应超时，稍后再试',
    NO_SESSION: '电脑上没有正在播放的音乐',
    VOLUME_UNAVAILABLE: '这台电脑无法调节音量',
    ACTION_FAILED: '电脑拒绝了这次操作',
    UNKNOWN_ACTION: '不支持的操作',
    NETWORK: '连接不上电脑，请检查 Wi-Fi',
  };

  /* ------------------------- 工具 ------------------------- */

  function fmtTime(ms) {
    if (!isFinite(ms) || ms < 0) ms = 0;
    const total = Math.floor(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      return h + ':' + String(m % 60).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
    return m + ':' + String(s).padStart(2, '0');
  }

  function buf(v) {
    return Math.max(0, Math.min(1, v));
  }

  let toastTimer = null;
  function toast(text) {
    els.toast.textContent = text;
    els.toast.hidden = false;
    requestAnimationFrame(() => els.toast.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('show');
      setTimeout(() => { els.toast.hidden = true; }, 240);
    }, 2200);
  }

  function buzz(ms) {
    if (navigator.vibrate) {
      try { navigator.vibrate(ms || 8); } catch (e) { /* ignore */ }
    }
  }

  function setFill(input, percent) {
    input.style.setProperty('--fill', buf(percent) * 100 + '%');
  }

  async function api(path, options) {
    let res;
    try {
      res = await fetch(path, Object.assign({ cache: 'no-store' }, options || {}));
    } catch (e) {
      const err = new Error('NETWORK');
      err.code = 'NETWORK';
      throw err;
    }
    let body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok) {
      const err = new Error((body && body.code) || 'HTTP_' + res.status);
      err.code = body && body.code;
      throw err;
    }
    return body;
  }

  /* ------------------------- 轮询 ------------------------- */

  function schedule(delay) {
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(() => poll(), delay);
  }

  async function poll(force) {
    clearTimeout(state.pollTimer);
    let query = force ? '?force=1' : '?';
    if (state.sessionId) {
      query += (force ? '&' : '') + 'session=' + encodeURIComponent(state.sessionId);
    }
    try {
      const body = await api('/api/status' + query);
      state.failures = 0;
      setConnected(true);
      applyStatus(body.data);
    } catch (err) {
      state.failures += 1;
      if (state.failures >= 2) {
        setConnected(false, err.code);
      }
    } finally {
      const hidden = document.visibilityState === 'hidden';
      schedule(hidden ? 4000 : state.connected ? 1000 : 1500);
    }
  }

  function setConnected(ok, code) {
    if (state.connected === ok && ok) return;
    state.connected = ok;
    els.connDot.classList.toggle('online', ok);
    els.connDot.classList.toggle('offline', !ok);
    els.banner.hidden = ok;
    if (!ok) {
      els.bannerText.textContent = ERROR_TEXT[code] || '与电脑的连接已断开';
      setDisabled(true);
    } else {
      setDisabled(false);
    }
  }

  function setDisabled(value) {
    const buttons = [els.playBtn, els.prevBtn, els.nextBtn, els.shuffleBtn, els.repeatBtn, els.muteBtn];
    buttons.forEach((b) => {
      b.disabled = value;
      b.style.opacity = value ? '0.4' : '';
      b.style.pointerEvents = value ? 'none' : '';
    });
  }

  /* ------------------------- 渲染 ------------------------- */

  function applyStatus(data) {
    state.status = data;
    const has = !!data.hasSession;

    if (data.pcName) els.pcName.textContent = data.pcName;

    if (!has) {
      els.title.textContent = '未在播放';
      els.artist.textContent = '在电脑上打开音乐即可开始遥控';
      els.progressRow.hidden = true;
      els.emptyState.hidden = false;
      els.chips.hidden = true;
      els.appChip.textContent = '电脑音乐遥控器';
      showArt(null);
      renderPlayState('stopped');
      renderTransportFlags({});
      setDisabled(true);
    } else {
      setDisabled(false);
      els.title.textContent = data.title || '未知曲目';
      const artistBits = [data.artist, data.album].filter(Boolean);
      els.artist.textContent = artistBits.join(' · ') || data.appName || '';
      els.emptyState.hidden = true;

      const duration = Number(data.durationMs) || 0;
      if (duration > 0 && data.canSeek !== false) {
        els.progressRow.hidden = false;
        els.seek.max = String(duration);
        els.timeTotal.textContent = fmtTime(duration);
        state.basePos = Number(data.positionMs) || 0;
        state.baseAt = Date.now();
        state.rate = Number(data.rate) || 1;
        updateProgress();
      } else {
        els.progressRow.hidden = true;
      }

      els.appChip.textContent = '正在播放：' + (data.appName || '未知应用');
      renderPlayState(data.status);
      renderTransportFlags(data);
      showArt(data.artKey);
      renderChips(data.sessions || []);
    }

    renderVolume(data);
    renderNeteaseModes(data);
  }

  /* ------------------------- 网易云播放模式 ------------------------- */

  const MODE_LABELS = {
    heartbeat: '心动',
    loop: '列表循环',
    singleloop: '单曲循环',
    shuffle: '随机',
    order: '顺序',
  };

  let neState = { available: false, mode: '' };

  function buildModeChips(current, enabled) {
    els.modeChips.innerHTML = '';
    const order = ['heartbeat', 'loop', 'singleloop', 'shuffle', 'order'];
    order.forEach((key) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mode-chip' + (key === current ? ' on' : '') + (enabled ? '' : ' off');
      btn.dataset.mode = key;
      btn.textContent = MODE_LABELS[key] || key;
      btn.setAttribute('aria-pressed', key === current ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (neState.available && btn.classList.contains('on')) return;
        buzz(10);
        if (neState.available) setNeteaseMode(key, btn);
        else activateNetease(key, btn);
      });
      els.modeChips.appendChild(btn);
    });
  }

  function renderNeteaseModes(data) {
    if (!els.modeRow) return;
    const ne = (data && data.netease) || null;
    if (!data || !data.hasSession || !ne || !ne.supported) {
      els.modeRow.hidden = true;
      els.modeChips.innerHTML = '';
      els.modeChips.dataset.mode = '';
      neState = { available: false, mode: '' };
      return;
    }
    els.modeRow.hidden = false;

    /* 无论 CDP 开没开都把 5 个模式摆出来：不可用时点一下会自动启用再切过去 */
    const mode = ne.mode || '';
    const key = mode + '|' + (ne.available ? '1' : '0');
    neState = { available: !!ne.available, mode: mode };
    if (els.modeChips.dataset.mode !== key) {
      els.modeChips.dataset.mode = key;
      buildModeChips(mode, !!ne.available);
    }

    if (!ne.available) {
      els.modeHint.textContent =
        ne.reason === 'CDP_OFF' ? '点任意模式即可启用（会重启网易云）' : '暂时连不上，点模式重试';
    } else if (ne.transient) {
      els.modeHint.textContent = (ne.modeTitle || '') + ' · 同步中…';
    } else {
      els.modeHint.textContent = ne.modeTitle || '';
    }
  }

  async function setNeteaseMode(mode, btn) {
    btn.classList.add('pending');
    els.modeChips.querySelectorAll('.mode-chip').forEach((b) => {
      b.classList.toggle('on', b === btn);
      b.classList.remove('off');
    });
    try {
      const body = await api('/api/netease/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: mode }),
      });
      if (!body || !body.ok) throw new Error((body && body.code) || 'MODE_FAILED');
      els.modeHint.textContent = (body.data && body.data.title) || MODE_LABELS[mode] || '';
      els.modeChips.dataset.mode = mode + '|1';
      neState = { available: true, mode: mode };
      toast('已切换到' + (MODE_LABELS[mode] || mode));
    } catch (err) {
      toast('切换失败：' + (err.message || '未知错误'));
      els.modeChips.dataset.mode = '';
    } finally {
      btn.classList.remove('pending');
      setTimeout(() => poll(true), 400);
    }
  }

  async function activateNetease(modeKey, btn) {
    const all = () => Array.prototype.slice.call(els.modeChips.querySelectorAll('.mode-chip'));
    all().forEach((b) => b.classList.add('pending'));
    els.modeHint.textContent = '正在重启网易云…';
    try {
      const body = await api('/api/netease/activation', { method: 'POST' });
      if (!body || !body.ok) throw new Error((body && (body.data && body.data.error)) || 'ACTIVATION_FAILED');
      toast('已重启网易云，稍等几秒');
      els.modeHint.textContent = '等待网易云就绪…';
      /* 客户端重启后页面要重新加载，状态会先报不可用，这里多试几次 */
      let ready = false;
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        try {
          const res = await api('/api/status?force=1');
          const st = res && res.data;
          if (st && st.netease && st.netease.available) { ready = true; break; }
        } catch (err) {
          /* 继续等 */
        }
      }
      if (!ready) {
        toast('网易云还没就绪，稍后下拉刷新试试');
        els.modeChips.dataset.mode = '';
        return;
      }
      toast('播放模式已就绪');
      const target = modeKey ? all().find((b) => b.dataset.mode === modeKey) : null;
      if (modeKey && (target || btn)) {
        await setNeteaseMode(modeKey, target || btn);
      } else {
        poll(true);
      }
    } catch (err) {
      toast('启用失败：' + (err.message || '未知错误'));
      els.modeChips.dataset.mode = '';
    } finally {
      all().forEach((b) => b.classList.remove('pending'));
    }
  }

  function renderPlayState(statusText) {
    const playing = statusText === 'playing';
    els.playIcon.innerHTML = '<use href="#' + (playing ? 'i-pause' : 'i-play') + '"></use>';
    els.playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
  }

  function renderTransportFlags(data) {
    const flag = (btn, on) => {
      btn.classList.toggle('on', !!on);
      btn.disabled = false;
    };
    flag(els.shuffleBtn, data.shuffle);
    if (typeof data.repeat === 'number' && data.repeat > 0) {
      els.repeatBtn.classList.add('on');
      els.repeatBtn.innerHTML = '<svg><use href="#' + (data.repeat === 1 ? 'i-repeat-one' : 'i-repeat') + '"></use></svg>';
    } else {
      els.repeatBtn.classList.remove('on');
      els.repeatBtn.innerHTML = '<svg><use href="#i-repeat"></use></svg>';
    }
    if (data.canNext === false) els.nextBtn.style.opacity = '0.35';
    else els.nextBtn.style.opacity = '';
    if (data.canPrev === false) els.prevBtn.style.opacity = '0.35';
    else els.prevBtn.style.opacity = '';
  }

  function showArt(key) {
    if (!key) {
      els.artImg.hidden = true;
      els.artImg.removeAttribute('src');
      els.artImg.dataset.key = '';
      els.artFallback.hidden = false;
      return;
    }
    if (els.artImg.dataset.key === key && !els.artImg.hidden) return;
    if (els.artImg.dataset.pending === key) return;
    els.artImg.dataset.pending = key;

    let attempt = 0;
    const tryLoad = () => {
      attempt += 1;
      const probe = new Image();
      probe.onload = () => {
        els.artImg.src = probe.src;
        els.artImg.dataset.key = key;
        els.artImg.dataset.pending = '';
        els.artImg.hidden = false;
        els.artFallback.hidden = true;
      };
      probe.onerror = () => {
        els.artImg.dataset.pending = '';
        /* 电脑端刚切歌时封面可能还没取到，稍等重试，失败就保持占位图 */
        if (attempt < 3) {
          els.artImg.dataset.pending = key;
          setTimeout(tryLoad, 700 * attempt);
        }
      };
      probe.src = '/api/art?key=' + encodeURIComponent(key) + (attempt > 1 ? '&r=' + attempt : '');
    };
    tryLoad();
  }

  function renderChips(sessions) {
    const list = (sessions || []).filter((s) => s && s.id);
    if (list.length < 2) {
      els.chips.hidden = true;
      els.chips.innerHTML = '';
      return;
    }
    const active = (state.status && state.status.sessionId) || '';
    els.chips.hidden = false;
    els.chips.innerHTML = '';
    list.forEach((s) => {
      const btn = document.createElement('button');
      btn.className = 'chip' + (s.id === active ? ' active' : '');
      btn.innerHTML = '<span class="chip-dot"></span>' + (s.appName || s.id);
      btn.addEventListener('click', () => {
        buzz(8);
        state.sessionId = s.id === active ? null : s.id;
        poll(true);
      });
      els.chips.appendChild(btn);
    });
  }

  function renderVolume(data) {
    const now = Date.now();
    if (state.draggingVolume || now < state.volumeHoldUntil) return;
    const level = typeof data.volume === 'number' ? data.volume : null;
    const muted = !!data.muted;
    if (level === null) {
      els.volNum.textContent = '--';
      return;
    }
    els.volume.value = String(Math.round(level * 100));
    setFill(els.volume, level);
    els.volNum.textContent = muted ? '静音' : Math.round(level * 100) + '%';
    updateVolumeIcon(level, muted);
  }

  function updateVolumeIcon(level, muted) {
    const ref = muted || level <= 0.001 ? 'i-mute' : level < 0.45 ? 'i-vol-low' : 'i-vol';
    els.volIcon.innerHTML = '<use href="#' + ref + '"></use>';
  }

  function updateProgress() {
    if (!state.status || !state.status.hasSession) return;
    const duration = Number(state.status.durationMs) || 0;
    if (duration <= 0) return;

    if (state.draggingProgress) return;

    let pos = state.basePos;
    if (state.status.status === 'playing') {
      pos += (Date.now() - state.baseAt) * state.rate;
    }
    pos = Math.max(0, Math.min(duration, pos));
    els.seek.value = String(Math.round(pos));
    els.seek.max = String(duration);
    setFill(els.seek, pos / duration);
    els.timeNow.textContent = fmtTime(pos);
  }

  /* ------------------------- 指令 ------------------------- */

  async function sendAction(action, extra, options) {
    const opts = options || {};
    const payload = Object.assign({}, extra, { action: action });
    const sid = state.sessionId || (state.status && state.status.sessionId);
    if (sid) payload.sessionId = sid;

    try {
      const body = await api('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!body || !body.ok) {
        throw Object.assign(new Error((body && body.code) || 'ACTION_FAILED'), { code: body && body.code });
      }
      if (opts.refresh !== false) {
        setTimeout(() => poll(true), 160);
      }
      return body.data;
    } catch (err) {
      toast(ERROR_TEXT[err.code] || ERROR_TEXT.ACTION_FAILED);
      return null;
    }
  }

  function optimisticToggle() {
    if (!state.status || !state.status.hasSession) return;
    const playing = state.status.status === 'playing';
    state.status.status = playing ? 'paused' : 'playing';
    state.basePos = Number(els.seek.value) || state.basePos;
    state.baseAt = Date.now();
    renderPlayState(state.status.status);
  }

  /* ------------------------- 事件绑定 ------------------------- */

  els.playBtn.addEventListener('click', () => {
    buzz(12);
    optimisticToggle();
    sendAction('toggle');
  });

  els.prevBtn.addEventListener('click', () => {
    buzz(10);
    sendAction('prev');
  });

  els.nextBtn.addEventListener('click', () => {
    buzz(10);
    sendAction('next');
  });

  els.shuffleBtn.addEventListener('click', () => {
    buzz(8);
    const on = !(state.status && state.status.shuffle);
    state.status.shuffle = on;
    renderTransportFlags(state.status);
    sendAction('shuffle', { target: on ? 'on' : 'off' });
  });

  els.repeatBtn.addEventListener('click', () => {
    buzz(8);
    sendAction('repeat');
  });

  els.muteBtn.addEventListener('click', () => {
    buzz(8);
    const data = state.status || {};
    const muted = !data.muted;
    data.muted = muted;
    updateVolumeIcon(typeof data.volume === 'number' ? data.volume : 0.5, muted);
    els.volNum.textContent = muted ? '静音' : Math.round((data.volume || 0) * 100) + '%';
    sendAction('mute');
  });

  els.seek.addEventListener('pointerdown', () => {
    state.draggingProgress = true;
  });

  els.seek.addEventListener('input', () => {
    state.draggingProgress = true;
    const duration = Number(els.seek.max) || 1;
    const value = Number(els.seek.value);
    setFill(els.seek, value / duration);
    els.timeNow.textContent = fmtTime(value);
  });

  els.seek.addEventListener('change', async () => {
    const value = Number(els.seek.value);
    state.draggingProgress = false;
    state.basePos = value;
    state.baseAt = Date.now();
    const duration = Number(els.seek.max) || 1;
    /* 网易云的进度由界面读取，seek 也只能点它自己的进度条 */
    if (state.status && state.status.seekSource === 'netease') {
      try {
        await api('/api/netease/seek', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fraction: Math.min(1, Math.max(0, value / duration)) }),
        });
      } catch (err) {
        toast('拖动失败：' + (err.message || '未知错误'));
      }
    } else {
      await sendAction('seek', { value: value }, { refresh: false });
    }
    setTimeout(() => poll(true), 200);
  });

  els.seek.addEventListener('pointercancel', () => {
    state.draggingProgress = false;
  });

  els.volume.addEventListener('pointerdown', () => {
    state.draggingVolume = true;
  });

  els.volume.addEventListener('input', () => {
    state.draggingVolume = true;
    const level = Number(els.volume.value) / 100;
    setFill(els.volume, level);
    els.volNum.textContent = Math.round(level * 100) + '%';
    updateVolumeIcon(level, false);
  });

  els.volume.addEventListener('change', async () => {
    const level = Number(els.volume.value) / 100;
    state.draggingVolume = false;
    state.volumeHoldUntil = Date.now() + 700;
    buzz(6);
    await sendAction('volume', { value: Math.round(level * 100) / 100 }, { refresh: false });
    setTimeout(() => poll(true), 250);
  });

  els.retryBtn.addEventListener('click', () => {
    poll(true);
  });

  els.refreshBtn.addEventListener('click', () => {
    buzz(8);
    poll(true);
    setTimeout(() => poll(true), 400);
  });

  if (typeof window.MusicRemoteNative !== 'undefined') {
    els.settingsBtn.hidden = false;
    els.footerHint.textContent = '安卓 App';
    els.settingsBtn.addEventListener('click', () => {
      try { window.MusicRemoteNative.switchServer(); } catch (e) { /* ignore */ }
    });
  }

  /* ------------------------- 键盘（桌面浏览器调试用） ------------------------- */

  document.addEventListener('keydown', (e) => {
    if (e.target && /input|textarea/i.test(e.target.tagName)) return;
    switch (e.code) {
      case 'Space':
        e.preventDefault();
        optimisticToggle();
        sendAction('toggle');
        break;
      case 'ArrowRight':
        e.preventDefault();
        sendAction('next');
        break;
      case 'ArrowLeft':
        e.preventDefault();
        sendAction('prev');
        break;
      case 'ArrowUp':
        e.preventDefault();
        sendAction('volumeUp');
        break;
      case 'ArrowDown':
        e.preventDefault();
        sendAction('volumeDown');
        break;
      case 'KeyM':
        sendAction('mute');
        break;
      default:
        break;
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      poll(true);
    }
  });

  /* ------------------------- 启动 ------------------------- */

  setFill(els.seek, 0);
  setFill(els.volume, 0.5);
  setInterval(updateProgress, 250);
  poll(true);
})();

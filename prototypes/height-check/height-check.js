// カメラの高さの検証ページ。8th Wall Engine（バイナリ版）の SLAM と Absolute Scale でカメラの位置を取り、高さと傾きを表示・記録する。
// 使う関数・設定名は 8thwall.org のドキュメント（XrController.configure / pipelineModule / recenter、XR8.run、
// CameraPipelineModule の onUpdate など）で確かめたもの。計算は pose.js（Pose）にある。
(() => {
  const STORE_KEY = 'height-check-records';
  const LENS_KEY = 'height-check-lens';
  const TRACE_INTERVAL = 100; // 経過の記録の間隔（ミリ秒）
  const $ = (id) => document.getElementById(id);
  const canvas = $('camera');

  let latest = null;   // 最後のフレームの値（Pose.reading）
  let startY = null;   // 起動・リセット後の最初のフレームの y
  let ground = null;   // 地面で0合わせしたときの値 {y, lensCm}。リセットすると座標が変わるので消す
  let running = false;
  let records = load();

  // 経過の記録（起動してからの位置。メモリーにだけ持つ）
  const trace = [];
  let traceStart = null, lastTrace = -Infinity, lastState = '';
  function addTrace(event) {
    if (traceStart === null) return;
    const r = latest || {};
    trace.push({ t: performance.now() - traceStart, event, x: r.x, y: r.y, z: r.z, pitch: r.pitch, roll: r.roll, status: r.status, reason: r.reason });
    $('trace-count').textContent = trace.length;
  }

  // ---- 外への通信の監視（index.html の CSP で止めたもの） ----
  const blocked = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    const item = `${e.violatedDirective || e.effectiveDirective}: ${e.blockedURI || '(inline)'}`;
    blocked.push(item);
    $('blocked').hidden = false;
    $('blocked').textContent = `読み込み・通信を止めました（${blocked.length}件）：${blocked.slice(-3).join(' / ')}`;
    $('blocked-count').textContent = `${blocked.length}件を止めました：${blocked.join(' / ')}`;
    // 開発サーバー（tools/dev-server.py）の画面にも出す。ほかのサーバーでは失敗するだけ
    fetch('/csp-report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: location.pathname, directive: e.violatedDirective, blocked: e.blockedURI, source: e.sourceFile, line: e.lineNumber }) })
      .catch(() => {});
  });

  // ---- 8th Wall の読み込み ----
  const onLoaded = () => {
    $('engine-state').textContent = '読み込みました。';
    $('start').disabled = false;
  };
  if (window.XR8) onLoaded(); else window.addEventListener('xrloaded', onLoaded, { once: true });
  setTimeout(() => {
    if (!window.XR8) $('engine-state').textContent = '8th Wall Engine を読み込めません。vendor/xr/ があるか確かめてください（README の「準備」）。';
  }, 15000);

  // ---- 起動 ----
  $('start').addEventListener('click', () => {
    // iPhone の Safari では、動きのセンサーの許可はタップの中で求める必要があるので、ボタンから起動する
    $('start').disabled = true;
    $('engine-state').textContent = 'カメラを起動しています…';
    try {
      start();
    } catch (err) {
      showError(err);
    }
  });

  function start() {
    const XR8 = window.XR8;
    XR8.XrController.configure({ scale: 'absolute', disableWorldTracking: false });
    XR8.addCameraPipelineModules([
      XR8.GlTextureRenderer.pipelineModule(), // カメラ映像を canvas に描く
      XR8.XrController.pipelineModule(),      // SLAM。processCpuResult.reality に位置と向きが入る
      {
        name: 'heightcheck',
        requiredPermissions: () => [XR8.XrPermissions.permissions().DEVICE_MOTION, XR8.XrPermissions.permissions().DEVICE_ORIENTATION],
        onCameraStatusChange: ({ status }) => {
          if (status === 'failed') showError('カメラを起動できませんでした。設定 → Safari → カメラ で許可してから、ページを読み込み直してください。');
        },
        onStart: () => {
          running = true;
          traceStart = performance.now();
          addTrace('起動');
          $('start-screen').hidden = true;
          $('record').disabled = false;
          $('zero').disabled = false;
          $('reset').disabled = false;
        },
        onUpdate: ({ processCpuResult }) => {
          const r = Pose.reading(processCpuResult && processCpuResult.reality);
          if (!r) return;
          if (startY === null) startY = r.y;
          latest = r;
          const state = `${r.status} ${r.reason}`;
          if (state !== lastState) { lastState = state; addTrace(`トラッキング ${state}`); lastTrace = performance.now(); }
          if (performance.now() - lastTrace >= TRACE_INTERVAL) { lastTrace = performance.now(); addTrace(''); }
          show(r);
        },
        onException: (err) => showError(err),
      },
    ]);
    sizeCanvas();
    // PC で画面だけ確かめるときは ?any を付ける（スマートフォン以外でも起動を試す）
    const any = new URLSearchParams(location.search).has('any');
    XR8.run({ canvas, allowedDevices: any ? XR8.XrConfig.device().ANY : XR8.XrConfig.device().MOBILE });
  }

  function sizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(canvas.clientHeight * dpr);
  }
  window.addEventListener('resize', () => { if (running) sizeCanvas(); });

  function showError(err) {
    const text = typeof err === 'string' ? err : `エラー：${(err && (err.message || err.toString())) || err}`;
    console.error(err);
    $('start-screen').hidden = false;
    $('engine-state').textContent = text;
    $('start').disabled = true;
  }

  // ---- 表示 ----
  const num = (v, d) => (v === null || v === undefined ? '--' : v.toFixed(d));

  function statusLabel(r) {
    if (r.status === 'NORMAL') return '正常';
    if (r.status === 'LIMITED') return r.reason === 'INITIALIZING' ? '初期化中' : '不安定';
    return r.status || '不明';
  }

  function show(r) {
    const h = Pose.height(r.y, ground);
    $('height').textContent = h === null ? '--.-' : h.toFixed(1);
    $('rise').textContent = startY === null ? '--' : `${r.y >= startY ? '+' : ''}${((r.y - startY) * 100).toFixed(1)}`;
    $('pitch').textContent = num(r.pitch, 1);
    $('roll').textContent = num(r.roll, 1);
    $('status').textContent = statusLabel(r);
    $('reason').textContent = r.reason && r.reason !== 'UNSPECIFIED' && r.reason !== 'UNDEFINED' ? `(${r.reason})` : '';
    $('raw-y').textContent = num(r.y, 3);
    $('zero-state').textContent = ground
      ? `0合わせ済み（地面の y ${ground.y.toFixed(3)} m、レンズ ${ground.lensCm} cm）`
      : '0合わせ前（地面に立てて「0合わせ」を押してください）';
    $('start-y').textContent = num(startY, 3);
    const guide = $('guide');
    if (r.status !== 'NORMAL') {
      guide.hidden = false;
      guide.textContent = r.reason === 'INITIALIZING'
        ? 'iPhone をゆっくり左右に動かし、床や地面の模様を映してください。'
        : 'トラッキングが不安定です。ゆっくり動かし、模様のある明るい所を映してください。';
    } else {
      guide.hidden = true;
    }
  }

  // ---- 記録 ----
  $('record').addEventListener('click', () => {
    if (!latest) return;
    const prev = records[records.length - 1];
    const r = { time: new Date().toISOString(), ...latest, heightCm: Pose.height(latest.y, ground), startY,
      groundY: ground ? ground.y : null, groundLensCm: ground ? ground.lensCm : null, measuredCm: '',
      motion: prev ? prev.motion || '' : '', note: '' };
    records.push(r);
    addTrace(`記録 #${records.length}`);
    save();
    render();
    openMeasure(r);
  });

  // ---- 記録の直後に実測を入れる ----
  let measuring = null;
  function openMeasure(r) {
    measuring = r;
    $('measure-title').textContent = `記録 #${records.length}：表示の高さ ${r.heightCm === null ? '（0合わせ前）' : `${r.heightCm.toFixed(1)} cm`}`;
    $('measure-value').value = '';
    $('measure-motion').value = r.motion || '';
    $('measure-note').value = '';
    $('measure-sheet').hidden = false;
    $('measure-value').focus();
  }
  $('measure-save').addEventListener('click', () => {
    if (!measuring) return;
    measuring.measuredCm = $('measure-value').value.trim();
    measuring.motion = $('measure-motion').value;
    measuring.note = $('measure-note').value;
    save();
    render();
    measuring = null;
    $('measure-sheet').hidden = true;
  });
  $('measure-later').addEventListener('click', () => {
    if (measuring) { measuring.motion = $('measure-motion').value; save(); render(); }
    measuring = null;
    $('measure-sheet').hidden = true;
  });

  $('reset').addEventListener('click', () => {
    window.XR8.XrController.recenter(); // 起動時の位置・向きに戻し、トラッキングをやり直す
    addTrace('リセット');
    startY = null;
    latest = null;
    ground = null; // 座標がやり直しになるので、0合わせもやり直す
  });

  // ---- 地面で0合わせ ----
  $('zero-lens').value = localStorage.getItem(LENS_KEY) || '15';
  $('zero').addEventListener('click', () => { $('zero-sheet').hidden = false; });
  $('zero-cancel').addEventListener('click', () => { $('zero-sheet').hidden = true; });
  $('zero-apply').addEventListener('click', () => {
    const lensCm = parseFloat($('zero-lens').value);
    if (!(lensCm >= 0 && lensCm <= 50)) { alert('レンズの高さは 0〜50 cm で入れてください。'); return; }
    if (!latest || latest.status !== 'NORMAL') { alert('トラッキングが「正常」のときに合わせてください。'); return; }
    ground = { y: latest.y, lensCm };
    try { localStorage.setItem(LENS_KEY, String(lensCm)); } catch { /* 次回は初めの値に戻るだけ */ }
    addTrace(`0合わせ（レンズ ${lensCm} cm）`);
    $('zero-sheet').hidden = true;
  });

  $('toggle-list').addEventListener('click', () => { $('list').hidden = false; render(); });
  $('close-list').addEventListener('click', () => { $('list').hidden = true; });
  $('credit').addEventListener('click', () => { $('list').hidden = false; $('about').open = true; render(); });

  function download(text, name) {
    const blob = new Blob([text], { type: 'text/csv' });
    const a = document.createElement('a');
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  $('download').addEventListener('click', () => download(Pose.csv(records), 'height-check'));
  $('download-trace').addEventListener('click', () => {
    if (!trace.length) { alert('経過の記録はまだありません（カメラを起動すると残り始めます）。'); return; }
    download(Pose.traceCsv(trace), 'height-trace');
  });

  $('clear').addEventListener('click', () => {
    if (!records.length || !confirm(`${records.length}件の記録をすべて消します。元に戻せません。`)) return;
    records = [];
    save();
    render();
  });

  function render() {
    $('count').textContent = records.length;
    const tbody = $('rows');
    tbody.textContent = '';
    records.forEach((r, i) => {
      const tr = document.createElement('tr');
      const td = (text) => { const c = document.createElement('td'); c.textContent = text; tr.appendChild(c); return c; };
      const diff = Pose.difference(r);
      td(i + 1);
      td(new Date(r.time).toLocaleTimeString('ja-JP'));
      td(num(r.heightCm, 1));
      const measured = document.createElement('input');
      measured.type = 'text';
      measured.inputMode = 'decimal';
      measured.value = r.measuredCm;
      measured.placeholder = 'cm';
      const diffCell = document.createElement('td');
      measured.addEventListener('input', () => {
        r.measuredCm = measured.value.trim();
        save();
        diffCell.textContent = num(Pose.difference(r), 1);
      });
      td('').appendChild(measured);
      diffCell.textContent = num(diff, 1);
      tr.appendChild(diffCell);
      td(`${num(r.pitch, 1)} / ${num(r.roll, 1)}`);
      td(statusLabel(r));
      td(r.motion || '');
      const note = document.createElement('input');
      note.type = 'text';
      note.className = 'note';
      note.value = r.note;
      note.placeholder = '床・テーブルなど';
      note.addEventListener('input', () => { r.note = note.value; save(); });
      td('').appendChild(note);
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '消す';
      del.addEventListener('click', () => { records.splice(i, 1); save(); render(); });
      td('').appendChild(del);
      tbody.appendChild(tr);
    });
  }

  function load() {
    let list;
    try { list = JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { list = []; }
    // 0合わせを入れる前の記録は、高さが y × 100（地面からの高さではない）なので外す。x・y・z は残る
    for (const r of list) if (!('groundY' in r)) { r.heightCm = null; r.groundY = null; r.groundLensCm = null; }
    return list;
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(records)); } catch { /* 保存できなくても一覧は使える */ }
  }

  render();
})();

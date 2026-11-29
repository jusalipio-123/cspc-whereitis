// public/js/avatar.js
// CSPC WhereITis — profile picture editor (My reports page).
// Pick a photo -> a dialog opens (like Facebook's) where the person can drag to reposition,
// zoom, rotate, centre, and choose "Fill" (crop to the circle) or "Fit" (show the whole photo).
// Save uploads a 512x512 JPEG of exactly what the circle shows; Cancel throws it away.
// Everything is drawn on a <canvas>; the server still validates the bytes it receives.
(function () {
  'use strict';

  var form = document.querySelector('[data-avatar-form]');
  if (!form) return;
  var input = form.querySelector('[data-avatar-input]');
  var msg = form.querySelector('[data-avatar-msg]');
  if (!input) return;

  var S = 600;          // logical stage size (canvas pixels)
  var OUT = 512;        // saved picture size
  var MAX_FILE = 30 * 1024 * 1024;

  function say(text) {
    if (!msg) return;
    msg.textContent = text || '';
    msg.hidden = !text;
  }

  // ---------- styles (injected once, so no stylesheet needs to be edited or re-cached) ----------
  var css = '' +
    '.avc{position:fixed;top:0;right:0;bottom:0;left:0;z-index:1000;display:none;align-items:center;justify-content:center;padding:1rem;background:rgba(8,12,20,.6);overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}' +
    '.avc.is-open{display:flex}' +
    '.avc__panel{width:min(26rem,100%);background:var(--card,#fff);color:var(--ink,inherit);border:1px solid var(--border,#d9dee7);border-radius:16px;box-shadow:0 24px 60px -20px rgba(0,0,0,.5);padding:1rem 1.1rem 1.1rem;display:flex;flex-direction:column;gap:.85rem;margin:auto;max-height:100%;overflow-y:auto;box-sizing:border-box}' +
    '.avc__head{display:flex;align-items:center;justify-content:space-between;gap:.5rem}' +
    '.avc__head h2{margin:0;font-size:1.1rem}' +
    '.avc__x{width:36px;height:36px;border-radius:50%;border:0;background:transparent;color:inherit;font-size:1.5rem;line-height:1;cursor:pointer}' +
    '.avc__x:hover{background:var(--brand-050,rgba(0,0,0,.06))}' +
    '.avc__stage{position:relative;flex:none;width:20rem;max-width:100%;height:20rem;margin:0 auto;border-radius:12px;overflow:hidden;background:#fff;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}' +
    '.avc__stage.is-drag{cursor:grabbing}' +
    '.avc__stage canvas{display:block;width:100%;height:100%}' +
    '.avc__mask{position:absolute;top:0;right:0;bottom:0;left:0;border-radius:50%;box-shadow:0 0 0 999px rgba(0,0,0,.55),inset 0 0 0 2px rgba(255,255,255,.85);pointer-events:none}' +
    '.avc__hint{margin:0;text-align:center;font-size:.82rem;color:var(--muted,#667085)}' +
    '.avc__zoom{display:flex;align-items:center;gap:.6rem}' +
    '.avc__zoom input{flex:1;min-width:0;accent-color:var(--brand,#1d4ed8)}' +
    '.avc__zbtn{flex:none;width:34px;height:34px;border-radius:50%;border:1px solid var(--border,#d9dee7);background:var(--card,#fff);color:inherit;font-size:1.2rem;line-height:1;cursor:pointer}' +
    '.avc__zbtn:hover{border-color:var(--brand,#1d4ed8)}' +
    '.avc__tools{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.5rem}' +
    '.avc__seg{display:inline-flex;border:1px solid var(--border,#d9dee7);border-radius:999px;overflow:hidden}' +
    '.avc__seg button{border:0;background:transparent;color:inherit;padding:.4rem .9rem;font:inherit;font-size:.85rem;cursor:pointer}' +
    '.avc__seg button[aria-pressed="true"]{background:var(--brand,#1d4ed8);color:var(--on-brand,#fff)}' +
    '.avc__chip{border:1px solid var(--border,#d9dee7);background:transparent;color:inherit;border-radius:999px;padding:.4rem .9rem;font:inherit;font-size:.85rem;cursor:pointer}' +
    '.avc__chip:hover{border-color:var(--brand,#1d4ed8)}' +
    '.avc__err{margin:0;text-align:center;font-size:.85rem;color:var(--accent-red,#c0392b)}' +
    '.avc__foot{display:flex;justify-content:flex-end;gap:.5rem;padding:.5rem 0 0;position:sticky;bottom:-1px;background:var(--card,#fff)}' +
    '@media (max-width:520px){.avc{padding:0;align-items:flex-end}.avc__panel{width:100%;border-radius:16px 16px 0 0;border-left:0;border-right:0;border-bottom:0;padding-bottom:calc(1rem + env(safe-area-inset-bottom,0px));margin:0}.avc__foot .btn{flex:1;height:46px}.avc__zbtn{width:40px;height:40px}.avc__x{width:42px;height:42px}}' +
    '@media (pointer:coarse){.avatar-edit__btn{width:40px!important;height:40px!important}.avatar-edit__btn svg{width:20px!important;height:20px!important}}' +
    '[data-avatar-form] .my-hero__avatar{cursor:pointer}' +
    '.avm{position:fixed;z-index:1001;min-width:12.5rem;background:var(--card,#fff);color:var(--ink,inherit);border:1px solid var(--border,#d9dee7);border-radius:12px;box-shadow:0 16px 40px -14px rgba(0,0,0,.45);padding:.35rem}' +
    '.avm__item{display:flex;align-items:center;gap:.65rem;width:100%;border:0;background:transparent;color:inherit;font:inherit;font-size:.92rem;text-align:left;padding:.65rem .75rem;border-radius:8px;cursor:pointer}' +
    '.avm__item:hover,.avm__item:focus-visible{background:var(--brand-050,rgba(0,0,0,.06));outline:none}' +
    '.avm__item svg{flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
    '.avm__item--danger{color:var(--accent-red,#c0392b)}' +
    '@media (prefers-reduced-motion:no-preference){.avc.is-open .avc__panel{animation:avcIn .18s ease-out}}' +
    '@keyframes avcIn{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}';
  var styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  // ---------- dialog (built once) ----------
  var root = document.createElement('div');
  root.className = 'avc';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'avc-title');
  root.innerHTML = '' +
    '<div class="avc__panel">' +
      '<div class="avc__head"><h2 id="avc-title">Update profile picture</h2>' +
        '<button type="button" class="avc__x" data-avc-close aria-label="Close">&times;</button></div>' +
      '<div class="avc__stage" data-avc-stage><canvas width="' + S + '" height="' + S + '"></canvas><div class="avc__mask"></div></div>' +
      '<p class="avc__hint">Drag the photo to reposition it</p>' +
      '<div class="avc__zoom">' +
        '<button type="button" class="avc__zbtn" data-avc-out aria-label="Zoom out">&minus;</button>' +
        '<input type="range" min="1" max="4" step="0.01" value="1" data-avc-zoom aria-label="Zoom">' +
        '<button type="button" class="avc__zbtn" data-avc-in aria-label="Zoom in">+</button>' +
      '</div>' +
      '<div class="avc__tools">' +
        '<div class="avc__seg" role="group" aria-label="Display">' +
          '<button type="button" data-avc-mode="fill" aria-pressed="true">Fill</button>' +
          '<button type="button" data-avc-mode="fit" aria-pressed="false">Fit</button>' +
        '</div>' +
        '<button type="button" class="avc__chip" data-avc-rotate>Rotate</button>' +
        '<button type="button" class="avc__chip" data-avc-center>Center</button>' +
      '</div>' +
      '<p class="avc__err" data-avc-err role="alert" hidden></p>' +
      '<div class="avc__foot">' +
        '<button type="button" class="btn btn--ghost btn--sm" data-avc-cancel>Cancel</button>' +
        '<button type="button" class="btn btn--primary btn--sm" data-avc-save>Save</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(root);

  function $(sel) { return root.querySelector(sel); }
  var stage = $('[data-avc-stage]');
  var canvas = stage.querySelector('canvas');
  var ctx = canvas.getContext('2d');
  var zoomEl = $('[data-avc-zoom]');
  var errEl = $('[data-avc-err]');
  var saveBtn = $('[data-avc-save]');
  var cancelBtn = $('[data-avc-cancel]');
  var modeBtns = root.querySelectorAll('[data-avc-mode]');

  // Keep the stage square and small enough that the controls and Save button stay on screen.
  function sizeStage() {
    var vh = window.innerHeight || document.documentElement.clientHeight || 700;
    var panelW = root.querySelector('.avc__panel').clientWidth || 320;
    var avail = Math.min(320, panelW - 36, Math.max(176, vh - 330));
    stage.style.width = avail + 'px';
    stage.style.height = avail + 'px';
  }
  window.addEventListener('resize', function () { if (root.classList.contains('is-open')) sizeStage(); });
  window.addEventListener('orientationchange', function () { setTimeout(function () { if (root.classList.contains('is-open')) sizeStage(); }, 200); });

  // ---------- state ----------
  var img = null, objectUrl = null, saving = false;
  var st = { x: 0, y: 0, zoom: 1, rot: 0, mode: 'fill' };

  function dims() {
    var odd = st.rot % 2 === 1;
    return { w: odd ? img.naturalHeight : img.naturalWidth, h: odd ? img.naturalWidth : img.naturalHeight };
  }
  function baseScale() {
    var d = dims();
    return st.mode === 'fit' ? S / Math.max(d.w, d.h) : S / Math.min(d.w, d.h);
  }
  function clamp() {
    var d = dims(), sc = baseScale() * st.zoom;
    var mx = Math.max(0, (d.w * sc - S) / 2), my = Math.max(0, (d.h * sc - S) / 2);
    st.x = Math.max(-mx, Math.min(mx, st.x));
    st.y = Math.max(-my, Math.min(my, st.y));
  }
  function draw(c, size) {
    var k = size / S;
    c.fillStyle = '#fff';
    c.fillRect(0, 0, size, size);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.save();
    c.translate(size / 2 + st.x * k, size / 2 + st.y * k);
    c.rotate(st.rot * Math.PI / 2);
    var sc = baseScale() * st.zoom * k;
    c.scale(sc, sc);
    c.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    c.restore();
  }
  function render() {
    if (!img) return;
    clamp();
    draw(ctx, S);
    zoomEl.value = String(st.zoom);
  }
  function setZoom(z) {
    st.zoom = Math.max(1, Math.min(4, z));
    render();
  }
  function setMode(m) {
    st.mode = m;
    for (var i = 0; i < modeBtns.length; i++) {
      modeBtns[i].setAttribute('aria-pressed', modeBtns[i].getAttribute('data-avc-mode') === m ? 'true' : 'false');
    }
    render();
  }
  function showError(text) {
    errEl.textContent = text || '';
    errEl.hidden = !text;
  }

  // ---------- open / close ----------
  function open(image) {
    img = image;
    st = { x: 0, y: 0, zoom: 1, rot: 0, mode: 'fill' };
    showError('');
    setMode('fill');
    root.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    sizeStage();
    saving = false;
    saveBtn.disabled = false; saveBtn.textContent = 'Save';
    cancelBtn.disabled = false;
    render();
    saveBtn.focus();
  }
  function close() {
    if (saving) return;
    root.classList.remove('is-open');
    document.body.style.overflow = '';
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    img = null;
    input.value = '';
  }

  // ---------- dragging, pinch, wheel ----------
  var pointers = {}, dragLast = null, pinchStart = null;
  function count() { return Object.keys(pointers).length; }
  function scaleFactor() { return S / stage.getBoundingClientRect().width; }

  stage.addEventListener('pointerdown', function (e) {
    if (!img) return;
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    stage.classList.add('is-drag');
    if (count() === 1) { dragLast = { x: e.clientX, y: e.clientY }; pinchStart = null; }
    else if (count() === 2) {
      var p = Object.keys(pointers).map(function (id) { return pointers[id]; });
      pinchStart = { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), zoom: st.zoom };
    }
  });
  stage.addEventListener('pointermove', function (e) {
    if (!pointers[e.pointerId]) return;
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (count() === 2 && pinchStart) {
      var p = Object.keys(pointers).map(function (id) { return pointers[id]; });
      var d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      if (pinchStart.d > 0) setZoom(pinchStart.zoom * d / pinchStart.d);
    } else if (count() === 1 && dragLast) {
      var f = scaleFactor();
      st.x += (e.clientX - dragLast.x) * f;
      st.y += (e.clientY - dragLast.y) * f;
      dragLast = { x: e.clientX, y: e.clientY };
      render();
    }
  });
  function endPointer(e) {
    delete pointers[e.pointerId];
    if (count() === 0) { stage.classList.remove('is-drag'); dragLast = null; pinchStart = null; }
    else if (count() === 1) {
      var id = Object.keys(pointers)[0];
      dragLast = { x: pointers[id].x, y: pointers[id].y }; pinchStart = null;
    }
  }
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);
  stage.addEventListener('wheel', function (e) {
    if (!img) return;
    e.preventDefault();
    setZoom(st.zoom - e.deltaY * 0.0015);
  }, { passive: false });

  // ---------- controls ----------
  zoomEl.addEventListener('input', function () { setZoom(parseFloat(zoomEl.value) || 1); });
  $('[data-avc-in]').addEventListener('click', function () { setZoom(st.zoom + 0.2); });
  $('[data-avc-out]').addEventListener('click', function () { setZoom(st.zoom - 0.2); });
  $('[data-avc-rotate]').addEventListener('click', function () { st.rot = (st.rot + 1) % 4; st.x = 0; st.y = 0; render(); });
  $('[data-avc-center]').addEventListener('click', function () { st.x = 0; st.y = 0; st.zoom = 1; render(); });
  for (var i = 0; i < modeBtns.length; i++) {
    modeBtns[i].addEventListener('click', function () { setMode(this.getAttribute('data-avc-mode')); });
  }
  cancelBtn.addEventListener('click', close);
  $('[data-avc-close]').addEventListener('click', close);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && root.classList.contains('is-open')) close();
  });

  // ---------- save ----------
  saveBtn.addEventListener('click', function () {
    if (!img || saving) return;
    saving = true;
    saveBtn.disabled = true; cancelBtn.disabled = true; saveBtn.textContent = 'Saving\u2026';
    showError('');
    var out = document.createElement('canvas');
    out.width = OUT; out.height = OUT;
    draw(out.getContext('2d'), OUT);

    function fail(text) {
      saving = false;
      saveBtn.disabled = false; cancelBtn.disabled = false; saveBtn.textContent = 'Save';
      showError(text);
    }

    out.toBlob(function (blob) {
      if (!blob) { fail('Couldn\u2019t prepare that picture. Please try again.'); return; }
      var data = new FormData();
      data.append('photo', blob, 'profile.jpg');
      fetch(form.getAttribute('action'), { method: 'POST', body: data, credentials: 'same-origin' })
        .then(function (res) {
          // The server answers with a redirect back to My reports (with a success/error banner).
          window.location.href = res.url || '/my-reports';
        })
        .catch(function () { fail('Couldn\u2019t upload the picture. Check your connection and try again.'); });
    }, 'image/jpeg', 0.9);
  });

  // ---------- choosing a file ----------
  // Clicking the picture: with a photo it opens a small menu (change / remove), without one it
  // goes straight to the file picker.
  var pic = form.querySelector('.my-hero__avatar');
  var hasPhoto = form.hasAttribute('data-has-photo');
  var removeForm = document.querySelector('[data-avatar-remove-form]');
  var menu = null;

  function closeMenu() {
    if (!menu) return;
    menu.remove(); menu = null;
    if (pic) pic.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', outside, true);
    document.removeEventListener('keydown', menuKey, true);
    window.removeEventListener('resize', closeMenu);
    window.removeEventListener('scroll', closeMenu, true);
  }
  function outside(e) { if (menu && !menu.contains(e.target) && !pic.contains(e.target)) closeMenu(); }
  function menuKey(e) { if (e.key === 'Escape') { closeMenu(); pic.focus(); } }

  function openMenu() {
    if (menu) { closeMenu(); return; }
    menu = document.createElement('div');
    menu.className = 'avm';
    menu.setAttribute('role', 'menu');
    menu.innerHTML =
      '<button type="button" class="avm__item" role="menuitem" data-avm-change>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>Change photo</button>' +
      '<button type="button" class="avm__item avm__item--danger" role="menuitem" data-avm-remove>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg>Remove photo</button>';
    document.body.appendChild(menu);
    var r = pic.getBoundingClientRect();
    var w = menu.offsetWidth;
    menu.style.top = Math.round(r.bottom + 8) + 'px';
    menu.style.left = Math.max(8, Math.min(Math.round(r.left), window.innerWidth - w - 8)) + 'px';
    pic.setAttribute('aria-expanded', 'true');
    menu.querySelector('[data-avm-change]').addEventListener('click', function () { closeMenu(); input.click(); });
    menu.querySelector('[data-avm-remove]').addEventListener('click', function () {
      closeMenu();
      if (!removeForm) return;
      if (removeForm.requestSubmit) removeForm.requestSubmit();
      else if (confirm(removeForm.getAttribute('data-confirm'))) removeForm.submit();
    });
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', menuKey, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    menu.querySelector('[data-avm-change]').focus();
  }

  if (pic) {
    pic.setAttribute('role', 'button');
    pic.setAttribute('tabindex', '0');
    pic.setAttribute('aria-label', hasPhoto ? 'Profile picture options' : 'Add a profile picture');
    if (hasPhoto) { pic.setAttribute('aria-haspopup', 'menu'); pic.setAttribute('aria-expanded', 'false'); }
    var activate = function () { if (hasPhoto) openMenu(); else input.click(); };
    pic.addEventListener('click', activate);
    pic.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  }

  input.addEventListener('change', function () {
    say('');
    var file = input.files && input.files[0];
    if (!file) return;
    var looksLikeImage = /^image\//.test(file.type) ||
      /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|tiff?|svg|ico|jfif)$/i.test(file.name || '');
    if (!looksLikeImage) { input.value = ''; say('Please choose an image file.'); return; }
    if (file.size > MAX_FILE) { input.value = ''; say('That file is too large. Choose one under 30 MB.'); return; }

    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(file);
    var image = new Image();
    image.onload = function () {
      if (!image.naturalWidth || !image.naturalHeight) { input.value = ''; say('We couldn\u2019t read that image.'); return; }
      open(image);
    };
    image.onerror = function () {
      if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
      input.value = '';
      say('Your browser couldn\u2019t open that image format. Try a JPG, PNG or WebP.');
    };
    image.src = objectUrl;
  });
})();

// public/js/lightbox.js
// Full-screen photo viewer. Any <figure data-zoom> holding an <img> becomes
// clickable; the real photo opens in a dark overlay. Placeholder images
// ("no photo") are never zoomable. Close: X, backdrop, Esc. Inside the viewer:
// click / double-tap = zoom 1x <-> 2.5x, drag = pan, mouse wheel = zoom.
(function () {
  'use strict';

  var PLACEHOLDER = '/img/placeholder.svg';
  var overlay, imgEl, caption, closeBtn, lastFocus;
  var scale = 1, tx = 0, ty = 0, drag = null, moved = false;

  function isReal(img) {
    var src = img.getAttribute('src') || '';
    return src && src.indexOf(PLACEHOLDER) === -1;
  }

  function apply() {
    imgEl.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
    imgEl.classList.toggle('lb__img--zoomed', scale > 1);
  }

  function reset() { scale = 1; tx = 0; ty = 0; apply(); }

  function setScale(next) {
    scale = Math.max(1, Math.min(5, next));
    if (scale === 1) { tx = 0; ty = 0; }
    apply();
  }

  function build() {
    overlay = document.createElement('div');
    overlay.className = 'lb';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Photo viewer');
    overlay.hidden = true;
    overlay.innerHTML =
      '<button type="button" class="lb__close" aria-label="Close photo (Esc)">&times;</button>' +
      '<img class="lb__img" alt="" draggable="false">' +
      '<p class="lb__cap"></p>' +
      '<p class="lb__hint">Click to zoom &middot; drag to move &middot; Esc to close</p>';
    document.body.appendChild(overlay);
    imgEl = overlay.querySelector('.lb__img');
    caption = overlay.querySelector('.lb__cap');
    closeBtn = overlay.querySelector('.lb__close');

    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });

    imgEl.addEventListener('pointerdown', function (e) {
      moved = false;
      drag = { x: e.clientX, y: e.clientY, tx: tx, ty: ty };
      try { imgEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    imgEl.addEventListener('pointermove', function (e) {
      if (!drag || scale === 1) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      tx = drag.tx + dx; ty = drag.ty + dy; apply();
    });
    imgEl.addEventListener('pointerup', function () { drag = null; });
    imgEl.addEventListener('pointercancel', function () { drag = null; });
    imgEl.addEventListener('click', function () {
      if (moved) { moved = false; return; }
      setScale(scale > 1 ? 1 : 2.5);
    });
    overlay.addEventListener('wheel', function (e) {
      e.preventDefault();
      setScale(scale * (e.deltaY < 0 ? 1.15 : 0.87));
    }, { passive: false });
  }

  function open(img) {
    if (!overlay) build();
    lastFocus = document.activeElement;
    reset();
    imgEl.src = img.currentSrc || img.src;
    imgEl.alt = img.alt || '';
    caption.textContent = img.alt || '';
    overlay.hidden = false;
    document.documentElement.classList.add('lb-open');
    closeBtn.focus();
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    imgEl.removeAttribute('src');
    document.documentElement.classList.remove('lb-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener('keydown', function (e) {
    if (!overlay || overlay.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') { e.preventDefault(); closeBtn.focus(); } // keep focus inside
    else if (e.key === '+' || e.key === '=') setScale(scale * 1.25);
    else if (e.key === '-') setScale(scale * 0.8);
  });

  function mark(fig) {
    var img = fig.querySelector('img');
    if (!img) return;
    // Re-check on every click: onerror may swap a broken photo for the placeholder.
    fig.classList.toggle('zoomable', isReal(img));
    img.addEventListener('error', function () { fig.classList.toggle('zoomable', isReal(img)); });
    img.addEventListener('load', function () { fig.classList.toggle('zoomable', isReal(img)); });
    if (isReal(img)) {
      fig.setAttribute('tabindex', '0');
      fig.setAttribute('role', 'button');
      fig.setAttribute('aria-label', 'View photo full screen');
    }
  }

  function activate(fig) {
    var img = fig.querySelector('img');
    if (img && isReal(img)) open(img);
  }

  function init() {
    var figs = document.querySelectorAll('figure[data-zoom]');
    Array.prototype.forEach.call(figs, function (fig) {
      mark(fig);
      fig.addEventListener('click', function () { activate(fig); });
      fig.addEventListener('keydown', function (e) {
        if ((e.key === 'Enter' || e.key === ' ') && fig.classList.contains('zoomable')) {
          e.preventDefault(); activate(fig);
        }
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

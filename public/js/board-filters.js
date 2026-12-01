// CSPC WhereITis: phone filter sheet + sort dropdown for the Lost board and Claim centre.
(function () {
  'use strict';
  var root = document.documentElement;
  var sheet = document.getElementById('bd-filters');
  var opener = document.querySelector('[data-filters-open]');
  var lastFocus = null;

  function openSheet() {
    if (!sheet) return;
    lastFocus = document.activeElement;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    root.classList.add('filters-open');
    if (opener) opener.setAttribute('aria-expanded', 'true');
    var c = sheet.querySelector('.sheet__close');
    if (c) c.focus();
  }
  function closeSheet() {
    if (!root.classList.contains('filters-open')) return;
    root.classList.remove('filters-open');
    if (sheet) { sheet.removeAttribute('role'); sheet.removeAttribute('aria-modal'); }
    if (opener) opener.setAttribute('aria-expanded', 'false');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-filters-open]')) { openSheet(); return; }
    if (e.target.closest('[data-filters-close]')) { closeSheet(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
  document.addEventListener('change', function (e) {
    var sel = e.target.closest ? e.target.closest('select[data-nav]') : null;
    if (sel && sel.value) window.location.href = sel.value;
  });
  if (window.matchMedia) {
    var mq = window.matchMedia('(min-width: 861px)');
    var onWide = function (m) { if (m.matches) closeSheet(); };
    if (mq.addEventListener) mq.addEventListener('change', onWide); else if (mq.addListener) mq.addListener(onWide);
  }
})();

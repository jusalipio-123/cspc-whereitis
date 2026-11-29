// public/js/nav-menu.js
// CSPC WhereITis — header profile dropdown (<details data-profile-menu>) and
// bottom navigation upward menu sheet ([data-dock-sheet]).
(function () {
  'use strict';
  var menu = document.querySelector('[data-profile-menu]');
   if (menu) {
    function closeMenu(returnFocus) {
      if (!menu.open) return;
      menu.open = false;
      if (returnFocus) {
        var s = menu.querySelector('summary');
        if (s) s.focus();
      }
  }

    document.addEventListener('click', function (e) {
      if (menu.open && !menu.contains(e.target)) closeMenu(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.open) closeMenu(true);
    });
    menu.addEventListener('focusout', function (e) {
      if (menu.open && e.relatedTarget && !menu.contains(e.relatedTarget)) closeMenu(false);
    });
    menu.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () { closeMenu(false); });
    });
  }

  // Bottom navigation "More" sheet
  var sheet = document.querySelector('[data-dock-sheet]');
  var moreBtn = document.querySelector('[data-dock-more]');
  if (!sheet || !moreBtn) return;

  function openSheet() {
    sheet.hidden = false;
    requestAnimationFrame(function () {
      sheet.classList.add('is-open');
    });
    moreBtn.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
    var closeBtn = sheet.querySelector('.dock-sheet__close');
    if (closeBtn) closeBtn.focus();
  }
  function closeSheet(returnFocus) {
    if (!sheet.classList.contains('is-open') && sheet.hidden) return;
    sheet.classList.remove('is-open');
    moreBtn.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
    setTimeout(function () {
      if (!sheet.classList.contains('is-open')) sheet.hidden = true;
    }, 220);
    if (returnFocus) moreBtn.focus();
  }

  moreBtn.addEventListener('click', function () {
    if (sheet.classList.contains('is-open')) closeSheet(true);
    else openSheet();
  });
sheet.querySelectorAll('[data-dock-sheet-close]').forEach(function (el) {
    el.addEventListener('click', function () { closeSheet(true); });

  });
  sheet.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () {
      closeSheet(false);
    });
  });
   document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && sheet.classList.contains('is-open')) {
      closeSheet(true);
    }
  });
})();

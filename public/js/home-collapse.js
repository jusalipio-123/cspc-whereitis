// public/js/home-collapse.js
// Home page, phones: lets the "Why trust WhereITis?" row open and close the
// three trust items. Without this script the items simply stay visible, and on
// wider screens CSS hides the toggle, so nothing changes there.
(function () {
  var strip = document.querySelector('[data-trust-strip]');
  var btn = strip && strip.querySelector('[data-trust-toggle]');
  if (!strip || !btn) return;

  strip.classList.add('is-collapsible');
  btn.addEventListener('click', function () {
    var open = strip.classList.toggle('is-open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
})();

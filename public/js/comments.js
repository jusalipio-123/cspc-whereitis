// public/js/comments.js
// Profile popover on report comments: click a commenter's picture or name to open a small card
// with a "Message" button. Click outside, press Escape, or open another one to close it.
(function () {
  'use strict';
  var open = null; // { pop, triggers }

  function setExpanded(triggers, value) {
    triggers.forEach(function (t) { t.setAttribute('aria-expanded', value ? 'true' : 'false'); });
  }

  function close(returnFocus) {
    if (!open) return;
    open.pop.hidden = true;
    setExpanded(open.triggers, false);
    if (returnFocus) open.triggers[open.triggers.length - 1].focus();
    open = null;
  }

  document.addEventListener('click', function (e) {
    var trigger = e.target.closest ? e.target.closest('[data-profile]') : null;
    if (trigger) {
      var comment = trigger.closest('.comment');
      var pop = comment && comment.querySelector('.profile-pop');
      if (!pop) return;
      var same = open && open.pop === pop;
      close(false);
      if (!same) {
        pop.hidden = false;
        var triggers = Array.prototype.slice.call(comment.querySelectorAll('[data-profile]'));
        setExpanded(triggers, true);
        open = { pop: pop, triggers: triggers };
      }
      return;
    }
    if (open && !open.pop.contains(e.target)) close(false);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && open) close(true);
  });
})();

// public/js/chat.js
// CSPC WhereITis — chat page behaviour: open at the newest message, auto-growing
// input, Enter to send (Shift+Enter = new line), send button state, char counter,
// and protection against double-sending.
(function () {
  'use strict';

  var log = document.getElementById('chat-log');
  var form = document.getElementById('chat-form');
  if (!log || !form) return;

  var input = form.querySelector('[data-chat-input]');
  var send = form.querySelector('[data-chat-send]');
  var count = form.querySelector('[data-chat-count]');
  var max = input ? parseInt(input.getAttribute('data-max'), 10) || 1000 : 1000;

  // Open the conversation at the newest message (no animation on first paint).
  function toBottom(smooth) {
    if (!smooth) log.style.scrollBehavior = 'auto';
    log.scrollTop = log.scrollHeight;
    if (!smooth) log.style.scrollBehavior = '';
  }
  toBottom(false);
  window.addEventListener('load', function () { toBottom(false); });


  // ---- Phone: keep the conversation glued to the visible area (keyboard open / closed) ----
  // chat.css pins <main class="chat-page"> to --vvh / --vvtop. When the on-screen keyboard opens or closes,
  // the browser may scroll the page; we reset that and re-measure so the header (back arrow) never leaves the screen.
  var page = document.querySelector('.chat-page');
  var vv = window.visualViewport;
  var phone = window.matchMedia ? window.matchMedia('(max-width: 860px)') : { matches: false };
  function fit() {
    if (!page || !phone.matches) { document.documentElement.style.removeProperty('--vvh'); document.documentElement.style.removeProperty('--vvtop'); return; }
    var h = vv ? vv.height : window.innerHeight;
    var top = vv ? vv.offsetTop : 0;
    document.documentElement.style.setProperty('--vvh', h + 'px');
    document.documentElement.style.setProperty('--vvtop', top + 'px');
    if (window.scrollY || document.documentElement.scrollTop) window.scrollTo(0, 0);
  }
  var keepBottom = function () { fit(); toBottom(false); };
  if (vv) {
    vv.addEventListener('resize', keepBottom);
    vv.addEventListener('scroll', fit);
  }
  window.addEventListener('resize', keepBottom);
  window.addEventListener('orientationchange', function () { setTimeout(keepBottom, 250); });
  window.addEventListener('scroll', function () { if (phone.matches && window.scrollY) window.scrollTo(0, 0); }, { passive: true });
  fit();

  // ---- Reactions: tap the smiley next to a message, pick one; tap your own again to remove it ----
  var EMOJI = { like: '\uD83D\uDC4D', heart: '\u2764\uFE0F', haha: '\uD83D\uDE06', angry: '\uD83D\uDE20' };
  var ORDER = ['like', 'heart', 'haha', 'angry'];

  function paint(li, r) {
    var chips = li.querySelector('[data-chips]');
    if (chips) {
      chips.textContent = '';
      ORDER.forEach(function (k) {
        if (r.counts && r.counts[k]) {
          var e = document.createElement('span');
          e.className = 'msg__chip-emoji';
          e.textContent = EMOJI[k];
          chips.appendChild(e);
        }
      });
      if (r.total > 1) {
        var n = document.createElement('span');
        n.className = 'msg__chip-count';
        n.textContent = String(r.total);
        chips.appendChild(n);
      }
      chips.hidden = !r.total;
    }
    li.classList.toggle('msg--reacted', r.total > 0);
    li.querySelectorAll('.msg__pick').forEach(function (b) {
      var on = r.mine === b.value;
      b.classList.toggle('is-mine', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  var openPicker = null;      // the <li class="msg"> whose picker is showing
  var openedAt = 0;           // when it opened (to ignore the tail of the same long-press)
  var LONG_PRESS_MS = 450;

  function closePicker() {
    if (!openPicker) return;
    var p = openPicker.querySelector('.msg__picker');
    if (p) p.hidden = true;
    openPicker.classList.remove('msg--pick-below');
    openPicker = null;
  }

  function showPicker(li) {
    if (openPicker === li) return;
    closePicker();
    var p = li.querySelector('.msg__picker');
    if (!p) return;
    // Near the top of the scroll area there is no room above the bubble: open it below instead.
    li.classList.toggle('msg--pick-below', li.offsetTop - log.scrollTop < 64);
    p.hidden = false;
    openPicker = li;
    openedAt = Date.now();
  }

  // Laptop: right-click a message.
  log.addEventListener('contextmenu', function (e) {
    var bubble = e.target.closest ? e.target.closest('.msg__bubble') : null;
    if (!bubble) return;
    e.preventDefault();
    showPicker(bubble.closest('.msg'));
  });

  // Phone: long-press a message (finger held still for LONG_PRESS_MS).
  var pressTimer = null, pressBubble = null, startX = 0, startY = 0;
  function cancelPress() {
    if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
    if (pressBubble) { pressBubble.classList.remove('is-pressing'); pressBubble = null; }
  }
  log.addEventListener('touchstart', function (e) {
    var bubble = e.target.closest ? e.target.closest('.msg__bubble') : null;
    if (!bubble || e.touches.length !== 1) return;
    cancelPress();
    startX = e.touches[0].clientX; startY = e.touches[0].clientY;
    pressBubble = bubble;
    pressTimer = setTimeout(function () {
      var b = pressBubble;
      cancelPress();
      if (b) {
        if (navigator.vibrate) { try { navigator.vibrate(15); } catch (err) { /* ignore */ } }
        showPicker(b.closest('.msg'));
      }
    }, LONG_PRESS_MS);
    // Small delay before the "pressed" tint so a normal scroll swipe never flashes it.
    setTimeout(function () { if (pressBubble === bubble) bubble.classList.add('is-pressing'); }, 150);
  }, { passive: true });
  log.addEventListener('touchmove', function (e) {
    if (!pressTimer) return;
    var t = e.touches[0];
    if (Math.abs(t.clientX - startX) > 10 || Math.abs(t.clientY - startY) > 10) cancelPress(); // it is a scroll
  }, { passive: true });
  ['touchend', 'touchcancel'].forEach(function (n) { log.addEventListener(n, cancelPress, { passive: true }); });

  // Choose a reaction.
  log.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f.classList || !f.classList.contains('msg__picker')) return;
    var btn = e.submitter || document.activeElement;
    if (!btn || !btn.value || !window.fetch) return; // no fetch: a normal form post + redirect still works
    e.preventDefault();
    var li = f.closest('.msg');
    closePicker();
    var body = new URLSearchParams();
    body.set('reaction', btn.value);
    fetch(f.getAttribute('action'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    }).then(function (res) { return res.ok ? res.json() : Promise.reject(new Error('react failed')); })
      .then(function (data) { if (data && data.reactions && li) paint(li, data.reactions); })
      .catch(function () { f.submit(); });
  });

  // Tapping anywhere else, scrolling the chat, or pressing Escape closes the picker.
  document.addEventListener('pointerdown', function (e) {
    if (!openPicker || Date.now() - openedAt < 700) return;
    if (!openPicker.querySelector('.msg__picker').contains(e.target)) closePicker();
  });
  log.addEventListener('scroll', function () { if (Date.now() - openedAt > 700) closePicker(); }, { passive: true });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePicker(); });

  if (!input || !send) return;

  function grow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 150) + 'px';
  }

  function update() {
    var len = input.value.length;
    send.disabled = input.value.trim().length === 0;
    if (count) {
      if (len >= max * 0.8) {
        count.hidden = false;
        count.textContent = len + ' / ' + max;
        count.classList.toggle('is-near', len >= max * 0.95);
      } else {
        count.hidden = true;
      }
    }
    grow();
  }

  input.addEventListener('input', update);
  input.addEventListener('focus', function () { setTimeout(keepBottom, 300); });
  input.addEventListener('blur', function () { setTimeout(function () { fit(); window.scrollTo(0, 0); }, 120); });

  // Enter sends; Shift+Enter inserts a new line. Ignored while composing (IME).
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (input.value.trim().length > 0) {
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.submit();
      }
    }
  });

  var sending = false;
  form.addEventListener('submit', function (e) {
    if (sending || input.value.trim().length === 0) {
      e.preventDefault();
      return;
    }
    sending = true;
    send.disabled = true;
  });

  update();
  // If the server sent the form back with an error, keep the cursor in the box.
  if (input.getAttribute('aria-invalid') === 'true') {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
})();

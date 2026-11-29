// public/js/inbox.js
// CSPC WhereITis — Inbox: opening an unread notification marks it as read.
// Progressive enhancement: the link always works on its own; this only tells the
// server (fire-and-forget) that the notification was opened. Without JavaScript,
// "Mark all read" still clears everything.
(function () {
  'use strict';

  document.addEventListener('click', function (e) {
    var row = e.target.closest ? e.target.closest('a[data-read-url]') : null;
    if (!row) return;
    var url = row.getAttribute('data-read-url');
    if (!url || row.getAttribute('data-read-sent')) return;
    row.setAttribute('data-read-sent', '1');
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([''], { type: 'application/x-www-form-urlencoded' }));
      } else if (window.fetch) {
        fetch(url, { method: 'POST', keepalive: true, redirect: 'manual', credentials: 'same-origin' });
      }
    } catch (err) { /* never block navigation */ }
    row.classList.remove('is-unread');
  });
})();

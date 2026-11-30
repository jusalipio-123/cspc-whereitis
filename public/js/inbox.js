// public/js/inbox.js
// CSPC WhereITis — Inbox: opening an unread notification marks it as read.
// The link still navigates without JavaScript; with JavaScript, the read update
// completes before navigation so the notification is gone when the user returns.
(function () {
  'use strict';

  document.addEventListener('click', function (e) {
    var row = e.target.closest ? e.target.closest('a[data-read-url]') : null;
    if (!row) return;
    var url = row.getAttribute('data-read-url');
    if (!url || row.getAttribute('data-read-sent')) return;
    e.preventDefault();
    row.setAttribute('data-read-sent', '1');
    var href = row.href;
    var listItem = row.closest('li');
    if (listItem) listItem.hidden = true;

    function continueToNotification() {
      window.location.assign(href);
    }

    if (window.fetch) {
      fetch(url, { method: 'POST', keepalive: true, credentials: 'same-origin' })
        .then(function (response) {
          if (!response.ok) throw new Error('Notification could not be marked as read.');
          continueToNotification();
        })
        .catch(function () {
          if (listItem) listItem.hidden = false;
          row.removeAttribute('data-read-sent');
          var status = document.getElementById('inbox-read-status');
          if (status) {
            status.hidden = false;
            status.textContent = 'Could not mark this notification as read. Please try again.';
          }
        });
    } else {
      try {
        if (navigator.sendBeacon) {
          var tokenMeta = document.querySelector('meta[name="csrf-token"]');
          var token = tokenMeta ? tokenMeta.getAttribute('content') || '' : '';
          navigator.sendBeacon(
            url,
            new Blob(['_csrf=' + encodeURIComponent(token)], { type: 'application/x-www-form-urlencoded' })
          );
        }
      } catch (err) { /* navigation still works without a read receipt */ }
      continueToNotification();
    }
  });

  window.addEventListener('pageshow', function (e) {
    if (e.persisted) window.location.reload();
  });
})();

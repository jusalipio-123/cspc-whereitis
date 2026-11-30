// CSPC WhereITis — public/js/csrf-fetch.js
// -----------------------------------------------------------------------
// middleware/csrf.js rejects every POST/PUT/PATCH/DELETE that does not carry
// the signed token. Server-rendered <form>s get a hidden _csrf input injected,
// but fetch() calls made from JavaScript (Ask WhereITis, the Nexus scanner,
// Google sign-in, the admin map...) did not, so the server answered 403 and the
// browser showed "Something went wrong".
//
// This tiny wrapper adds the X-CSRF-Token header (read from the
// <meta name="csrf-token"> tag in partials/head.ejs) to same-origin unsafe
// requests. It never touches cross-origin requests, so the token is never
// sent to another site, and it leaves a request alone if a header is already set.
// -----------------------------------------------------------------------
(function () {
  'use strict';
  if (!window.fetch || window.__csrfFetchPatched) return;
  window.__csrfFetchPatched = true;

  var UNSAFE = /^(POST|PUT|PATCH|DELETE)$/i;
  var nativeFetch = window.fetch.bind(window);

  function token() {
    var m = document.querySelector('meta[name="csrf-token"]');
    return m ? (m.getAttribute('content') || '') : '';
  }

  window.fetch = function (input, init) {
    try {
      var isReq = typeof Request !== 'undefined' && input instanceof Request;
      var method = String((init && init.method) || (isReq && input.method) || 'GET');
      var url = new URL(isReq ? input.url : String(input), window.location.href);
      var t = token();

      if (t && UNSAFE.test(method) && url.origin === window.location.origin) {
        var headers = new Headers((init && init.headers) || (isReq ? input.headers : undefined));
        if (!headers.has('X-CSRF-Token')) headers.set('X-CSRF-Token', t);
        init = Object.assign({ credentials: 'same-origin' }, init || {}, { headers: headers });
      }
    } catch (e) { /* never block a request because of this helper */ }
    return nativeFetch(input, init);
  };
})();

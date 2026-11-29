// public/js/avatar.js
// CSPC WhereITis — profile picture picker (My reports page).
// Progressive enhancement: the form works without JavaScript (the server checks the file).
// With JavaScript the chosen photo is centre-cropped to a square, shrunk to 512 px and
// re-encoded as a small JPEG before upload, so phone photos of several MB become ~60 KB,
// and the person sees a live preview with Save / Cancel before anything is stored.
(function () {
  'use strict';

  var form = document.querySelector('[data-avatar-form]');
  if (!form) return;

  var input = form.querySelector('[data-avatar-input]');
  var preview = form.querySelector('[data-avatar-preview]');
  var bar = form.querySelector('[data-avatar-bar]');
  var save = form.querySelector('[data-avatar-save]');
  var cancel = form.querySelector('[data-avatar-cancel]');
  var msg = form.querySelector('[data-avatar-msg]');
  if (!input || !preview || !bar) return;

  var SIZE = 512;
  var originalHTML = preview.innerHTML;
  var objectUrl = null;

  function say(text) {
    if (!msg) return;
    msg.textContent = text || '';
    msg.hidden = !text;
  }

  function reset() {
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    input.value = '';
    preview.innerHTML = originalHTML;
    bar.classList.remove('is-open');
    if (save) save.disabled = false;
  }

  function showPreview(blob) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(blob);
    preview.innerHTML = '';
    var img = document.createElement('img');
    img.alt = 'New profile picture preview';
    img.src = objectUrl;
    preview.appendChild(img);
    bar.classList.add('is-open');
  }

  // Centre-crop to a square and shrink. Resolves with a JPEG Blob.
  function squareJpeg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var side = Math.min(img.naturalWidth, img.naturalHeight);
          var out = Math.min(SIZE, side);
          var canvas = document.createElement('canvas');
          canvas.width = out; canvas.height = out;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';                       // transparent PNGs get a white backdrop
          ctx.fillRect(0, 0, out, out);
          var sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2;
          ctx.drawImage(img, sx, sy, side, side, 0, 0, out, out);
          canvas.toBlob(function (blob) {
            URL.revokeObjectURL(url);
            blob ? resolve(blob) : reject(new Error('encode'));
          }, 'image/jpeg', 0.88);
        } catch (err) { URL.revokeObjectURL(url); reject(err); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  input.addEventListener('change', function () {
    say('');
    var file = input.files && input.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) { reset(); say('Choose an image file (JPG, PNG, WebP or GIF).'); return; }

    squareJpeg(file).then(function (blob) {
      // Swap the chosen file for the small square version.
      try {
        var dt = new DataTransfer();
        dt.items.add(new File([blob], 'profile.jpg', { type: 'image/jpeg' }));
        input.files = dt.files;
      } catch (err) {
        // Very old browser: upload the original; the server will still validate it.
        if (file.size > 2 * 1024 * 1024) { reset(); say('That photo is larger than 2 MB. Choose a smaller image.'); return; }
      }
      showPreview(blob);
    }).catch(function () {
      reset();
      say('We couldn\u2019t read that image. Try a JPG or PNG.');
    });
  });

  if (cancel) cancel.addEventListener('click', function () { say(''); reset(); });

  form.addEventListener('submit', function (e) {
    if (!input.files || !input.files[0]) { e.preventDefault(); say('Choose a photo first.'); return; }
    if (save) { save.disabled = true; save.textContent = 'Saving\u2026'; }
  });
})();

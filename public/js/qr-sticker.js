// public/js/qr-sticker.js
// CSPC WhereITis — Digital QR Code Stickers Modal + Live/Upload QR Scanner
(function () {
  var CODE_RE = /^(?:CSPC-)?LF-\d{4}-[A-Z0-9]{3,10}$/i;
  var PATH_CODE_RE = /^\/(?:qr|reports)\/((?:CSPC-)?LF-\d{4}-[A-Z0-9]{3,10})(?:\/.*)?$/i;

  var jsQrPromise = null;
  function loadJsQR() {
    if (typeof window.jsQR === 'function') return Promise.resolve(window.jsQR);
    if (jsQrPromise) return jsQrPromise;
    jsQrPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = '/js/vendor/jsQR.js';
      s.async = true;
      s.onload = function () {
        if (typeof window.jsQR === 'function') resolve(window.jsQR);
        else reject(new Error('QR decoder did not initialize'));
      };
      s.onerror = function () {
        jsQrPromise = null;
        reject(new Error('Could not load QR decoder'));
      };
      document.head.appendChild(s);
    });
    return jsQrPromise;
  }

  function extractCode(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    if (CODE_RE.test(s)) return s.toUpperCase();
    if (/^https?:\/\//i.test(s) || s.charAt(0) === '/') {
      try {
        var u = new URL(s, window.location.origin);
        var m = PATH_CODE_RE.exec(u.pathname);
        if (m) return m[1].toUpperCase();
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  /* ===== DIGITAL QR CODE STICKERS MODAL ===== */
  var stickerModal = document.querySelector('[data-qr-sticker-modal]');
  var scannerModal = document.querySelector('[data-qr-scanner-modal]');
  var activeOpener = null;

  function openStickerModal(opts) {
    if (!stickerModal || !opts) return;
    var code = extractCode(opts.code);
    if (!code) return;
    var title = String(opts.title || 'Tagged Item').trim() || 'Tagged Item';

    var titleEl = stickerModal.querySelector('[data-sticker-title]');
    var codeEl = stickerModal.querySelector('[data-sticker-code]');
    var qrEl = stickerModal.querySelector('[data-sticker-qr]');
    var sheetLink = stickerModal.querySelector('[data-sticker-print-link]');

    if (titleEl) titleEl.textContent = title;
    if (codeEl) codeEl.textContent = code;
    if (qrEl) {
      qrEl.src = '/qr/' + encodeURIComponent(code) + '/image.svg';
      qrEl.alt = 'QR code for ' + code;
    }
    if (sheetLink) {
      sheetLink.href = '/qr/' + encodeURIComponent(code) + '/print';
    }

    stickerModal.hidden = false;
    document.body.style.overflow = 'hidden';
    var closeBtn = stickerModal.querySelector('.qr-modal__close');
    if (closeBtn) closeBtn.focus();
  }

  function closeStickerModal() {
    if (!stickerModal || stickerModal.hidden) return;
    stickerModal.hidden = true;
    if (!scannerModal || scannerModal.hidden) document.body.style.overflow = '';
    if (activeOpener && typeof activeOpener.focus === 'function') {
      activeOpener.focus();
      activeOpener = null;
    }
  }

  function printActiveSticker() {
    document.body.setAttribute('data-printing-sticker', '1');
    var cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      document.body.removeAttribute('data-printing-sticker');
    }
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1500);
  }

  if (stickerModal) {
    stickerModal.querySelectorAll('[data-sticker-close]').forEach(function (el) {
      el.addEventListener('click', closeStickerModal);
    });
    var printBtn = stickerModal.querySelector('[data-sticker-print]');
    if (printBtn) {
      printBtn.addEventListener('click', printActiveSticker);
    }
    var openScanBtn = stickerModal.querySelector('[data-sticker-open-scan]');
    if (openScanBtn) {
      openScanBtn.addEventListener('click', function () {
        closeStickerModal();
        openScannerModal();
      });
    }
  }

  // Trigger sticker modal from any [data-open-sticker] button/link
  document.addEventListener('click', function (e) {
    var trigger = e.target.closest('[data-open-sticker]');
    if (!trigger) return;
    var code = trigger.getAttribute('data-sticker-code');
    if (!code) return;
    e.preventDefault();
    activeOpener = trigger;
    openStickerModal({
      code: code,
      title: trigger.getAttribute('data-sticker-title') || 'Tagged Item',
    });
  });

  // Trigger standalone print buttons (e.g. /qr/:code/sticker or /qr/:code/print)
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-print-page]');
    if (!btn) return;
    e.preventDefault();
    window.print();
  });

  /* ===== QR CODE SCANNER (MODAL + DEDICATED PAGE) ===== */
  var activeScanners = [];
  var modalScannerRoot = null;
  var activeScanTarget = null;
  var activeScanProofTypeTarget = null;

  function initScanner(root) {
    if (!root || root.dataset.qrInit === '1') return null;
    root.dataset.qrInit = '1';

    var video = root.querySelector('[data-qr-video]');
    var placeholder = root.querySelector('[data-qr-placeholder]');
    var startBtn = root.querySelector('[data-qr-start]');
    var stopBtn = root.querySelector('[data-qr-stop]');
    var fileInput = root.querySelector('[data-qr-file]');
    var statusEl = root.querySelector('[data-qr-status]');
    var manualForm = root.querySelector('[data-qr-manual-form]');
    var manualInput = root.querySelector('[data-qr-manual-input]');

    var stream = null;
    var rafId = 0;
    var lastScanAt = 0;
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var detector = null;
    var decodedHandled = false;
    if (typeof window.BarcodeDetector === 'function') {
      try {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch (err) {
        detector = null;
      }
    }

    function setStatus(msg, isError) {
      if (!statusEl) return;
      if (!msg) {
        statusEl.hidden = true;
        statusEl.textContent = '';
        statusEl.classList.remove('is-error');
        return;
      }
      statusEl.hidden = false;
      statusEl.textContent = msg;
      statusEl.classList.toggle('is-error', !!isError);
    }

    function handleDecoded(rawText) {
      if (decodedHandled) return true;
      var code = extractCode(rawText);
      if (!code) {
        setStatus('Scanned QR code is not a CSPC WhereITis sticker.', true);
        return false;
      }
      stopCamera(true);
      decodedHandled = true;
      if (root === modalScannerRoot && activeScanTarget) {
        var target = activeScanTarget;
        var proofTypeTarget = activeScanProofTypeTarget;
        target.value = code;
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        if (proofTypeTarget) {
          proofTypeTarget.value = 'qr_code';
          proofTypeTarget.dispatchEvent(new Event('change', { bubbles: true }));
        }
        closeScannerModal();
        target.focus();
        return true;
      }
      setStatus('Sticker found (' + code + '). Opening...', false);
      window.location.href = '/qr/' + encodeURIComponent(code);
      return true;
    }

    function stopCamera(keepStatus) {
      startId++;
      starting = false;
      if (startBtn) startBtn.disabled = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (stream) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        stream = null;
      }
      if (video) {
        video.srcObject = null;
        video.hidden = true;
      }
      if (placeholder) placeholder.hidden = false;
      if (startBtn) startBtn.hidden = false;
      if (stopBtn) stopBtn.hidden = true;
    }

    function tick(now) {
      if (!stream || !video) return;
      if (video.readyState >= 2 && video.videoWidth > 0 && now - lastScanAt >= 150) {
        lastScanAt = now;
        if (detector) {
          detector.detect(video).then(function (codes) {
            if (codes && codes.length && codes[0].rawValue) {
              handleDecoded(codes[0].rawValue);
            }
          }).catch(function () {});
        }
        if (typeof window.jsQR === 'function' && ctx) {
          var w = video.videoWidth;
          var h = video.videoHeight;
          var scale = Math.min(1, 720 / Math.max(w, h));
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          var res = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
          if (res && res.data && handleDecoded(res.data)) return;
        }
      }
      rafId = requestAnimationFrame(tick);
    }

    var startId = 0;      // bumps on every start/stop so stale async results are ignored
    var starting = false;

    var IN_APP_RE = /FBAN|FBAV|FB_IAB|Instagram|Messenger|Line\/|MicroMessenger|Snapchat|TikTok|; wv\)/i;

    function cameraErrorMessage(err) {
      var name = (err && err.name) || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        var hint = IN_APP_RE.test(navigator.userAgent || '')
          ? ' This looks like an in-app browser (Facebook, Messenger, etc.) which blocks the camera: open this page in Chrome or Safari instead.'
          : ' Tap the lock / camera icon next to the address bar, set Camera to Allow, then tap Start Camera again (iPhone: Settings > Safari > Camera).';
        return 'Camera access is blocked.' + hint + ' You can also upload a QR photo or type the code below.';
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
        return 'No camera was found on this device. Upload a QR photo or type the code below.';
      }
      if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
        return 'The camera is being used by another app or tab. Close it and try again.';
      }
      return 'Could not start the camera' + (name ? ' (' + name + ')' : '') + '. Upload a QR photo or type the code below.';
    }

    // Ask for the rear camera first; if the device rejects those constraints,
    // fall back to any camera. A permission denial is NOT retried.
    function requestStream() {
      var gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      return gum({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      }).catch(function (err) {
        var name = (err && err.name) || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') throw err;
        return gum({ video: true, audio: false });
      });
    }

    function startCamera() {
      if (starting || stream) return;
      decodedHandled = false;
      if (!window.isSecureContext) {
        setStatus('The camera only works on a secure (https://) connection. Open the site with https, or upload a QR photo / type the code below.', true);
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('Camera access is not available in this browser. Upload a QR photo or type the code below.', true);
        return;
      }
      if (!video) return;

      var myId = ++startId;
      starting = true;
      if (startBtn) startBtn.disabled = true;
      setStatus('Requesting camera... tap Allow when your browser asks.', false);

      // iOS Safari needs these as real attributes/properties, not just markup.
      video.muted = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');

      // getUserMedia must be called straight from the tap (no awaiting anything
      // first), otherwise mobile browsers can drop the permission prompt.
      requestStream().then(function (s) {
        if (myId !== startId) { // user closed/stopped while the prompt was open
          s.getTracks().forEach(function (t) { t.stop(); });
          return;
        }
        stream = s;
        video.srcObject = s;
        video.hidden = false;
        if (placeholder) placeholder.hidden = true;
        if (startBtn) startBtn.hidden = true;
        if (stopBtn) stopBtn.hidden = false;
        setStatus('Point your camera at the QR sticker.', false);

        var p = video.play();
        if (p && typeof p.catch === 'function') p.catch(function () {});

        // Load the JS decoder in the background; BarcodeDetector (if present) works meanwhile.
        loadJsQR().catch(function () {
          if (!detector && myId === startId) {
            setStatus('The QR decoder could not load. Upload a QR photo or type the code below.', true);
          }
        });
        rafId = requestAnimationFrame(tick);
      }).catch(function (err) {
        if (myId !== startId) return;
        if (window.console && console.warn) console.warn('[qr] camera error', err);
        stopCamera(true);
        setStatus(cameraErrorMessage(err), true);
      }).then(function () {
        if (myId === startId) starting = false;
        if (startBtn) startBtn.disabled = false;
      });
    }

    if (startBtn) startBtn.addEventListener('click', startCamera);
    if (stopBtn) stopBtn.addEventListener('click', function () {
      stopCamera();
      setStatus('', false);
    });

    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        decodedHandled = false;
        setStatus('Reading QR code from image...', false);
        loadJsQR().then(function (jsQR) {
          var url = URL.createObjectURL(file);
          var img = new Image();
          img.onload = function () {
            try {
              var maxSide = 1200;
              var scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
              canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
              canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              var decoded = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
              if (decoded && decoded.data) {
                handleDecoded(decoded.data);
              } else {
                setStatus('No QR code could be read from that photo. Try a sharper picture or enter the code below.', true);
              }
            } finally {
              URL.revokeObjectURL(url);
              fileInput.value = '';
            }
          };
          img.onerror = function () {
            URL.revokeObjectURL(url);
            fileInput.value = '';
            setStatus('Could not read that image file.', true);
          };
          img.src = url;
        }).catch(function () {
          setStatus('QR image decoder could not load.', true);
        });
      });
    }

    if (manualForm && manualInput) {
      manualForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var code = extractCode(manualInput.value);
        if (!code) {
          setStatus('Enter a valid code like CSPC-LF-2026-5T3D8 or LF-2026-0001.', true);
          manualInput.focus();
          return;
        }
        decodedHandled = false;
        handleDecoded(code);
      });
    }

    var controller = { stopCamera: stopCamera, setStatus: setStatus };
    activeScanners.push(controller);
    return controller;
  }

  var modalScannerController = null;
  if (scannerModal) {
    modalScannerRoot = scannerModal.querySelector('[data-qr-scanner-root]');
    modalScannerController = initScanner(modalScannerRoot);
    scannerModal.querySelectorAll('[data-scanner-close]').forEach(function (el) {
      el.addEventListener('click', closeScannerModal);
    });
  }

  function openScannerModal(target, proofTypeTarget) {
    activeScanTarget = target || null;
    activeScanProofTypeTarget = proofTypeTarget || null;
    if (!scannerModal) {
      window.location.href = '/qr/scan';
      return;
    }
    scannerModal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (modalScannerController) modalScannerController.setStatus('', false);
    var closeBtn = scannerModal.querySelector('.qr-modal__close');
    if (closeBtn) closeBtn.focus();
  }

  function closeScannerModal() {
    if (!scannerModal || scannerModal.hidden) return;
    if (modalScannerController) modalScannerController.stopCamera();
    scannerModal.hidden = true;
    activeScanTarget = null;
    activeScanProofTypeTarget = null;
    if (!stickerModal || stickerModal.hidden) document.body.style.overflow = '';
  }

  document.addEventListener('click', function (e) {
    var openBtn = e.target.closest('[data-open-qr-scanner]');
    if (!openBtn) return;
    if (!scannerModal) return;
    e.preventDefault();
    var targetId = openBtn.getAttribute('data-qr-scanner-target');
    var proofTypeTargetId = openBtn.getAttribute('data-qr-proof-type-target');
    var target = targetId ? document.getElementById(targetId) : null;
    var proofTypeTarget = proofTypeTargetId ? document.getElementById(proofTypeTargetId) : null;
    if ((targetId && !target) || (proofTypeTargetId && !proofTypeTarget)) return;
    // Close bottom dock sheet if open
    var sheet = document.querySelector('[data-dock-sheet]');
    if (sheet && sheet.classList.contains('is-open')) {
      var closeSheetBtn = sheet.querySelector('[data-dock-sheet-close]');
      if (closeSheetBtn) closeSheetBtn.click();
    }
    openScannerModal(target, proofTypeTarget);
  });

  // Init dedicated /qr/scan page if present
  document.querySelectorAll('[data-qr-scanner-page]').forEach(function (el) {
    initScanner(el);
  });

  // Escape closes whichever QR modal is open
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (scannerModal && !scannerModal.hidden) closeScannerModal();
    else if (stickerModal && !stickerModal.hidden) closeStickerModal();
  });

  window.addEventListener('pagehide', function () {
    activeScanners.forEach(function (s) { s.stopCamera(); });
  });

  // Auto-open sticker modal right after creating a belonging or ?sticker=CODE
  var autoEl = document.querySelector('[data-auto-sticker-code]');
  if (autoEl) {
    var autoCode = autoEl.getAttribute('data-auto-sticker-code');
    var autoTitle = autoEl.getAttribute('data-auto-sticker-title') || 'Tagged Item';
    if (autoCode) {
      openStickerModal({ code: autoCode, title: autoTitle });
    }
  }
})();
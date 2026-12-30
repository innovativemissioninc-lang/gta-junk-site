/* Sends form photos to the CRM: shrinks them on the phone, uploads one by one, then lets the form go.
   Whatever happens here, the form itself is always sent. Server side: netlify/lib/crm-web-photos.js */
(function(){
  var MAX_FILES = 12, STILLS = 5, SIDE = 1600, GIVE_UP = 40000, AT_ONCE = 3;
  function shrink(src, w, h){
    var s = Math.min(1, SIDE / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    var q = 0.82, d = c.toDataURL('image/jpeg', q);
    while (d.length > 1800000 && q > 0.4) { q -= 0.15; d = c.toDataURL('image/jpeg', q); }
    return d.split(',')[1];
  }
  function within(p, ms){ return Promise.race([p, new Promise(function(_, no){ setTimeout(function(){ no(new Error('slow')); }, ms); })]); }
  function photo(file){
    return within(new Promise(function(ok, no){
      var u = URL.createObjectURL(file), i = new Image();
      i.onload = function(){ try { ok([shrink(i, i.naturalWidth, i.naturalHeight)]); } catch(e){ no(e); } URL.revokeObjectURL(u); };
      i.onerror = function(){ URL.revokeObjectURL(u); no(new Error('unreadable')); };
      i.src = u;
    }), 20000);
  }
  function video(file){ // a few still pictures out of the video
    return within(new Promise(function(ok, no){
      var v = document.createElement('video'), u = URL.createObjectURL(file), out = [], k = 0;
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.onloadeddata = function(){ next(); };
      v.onseeked = function(){ try { if (v.videoWidth) out.push(shrink(v, v.videoWidth, v.videoHeight)); } catch(e){} k++; next(); };
      v.onerror = function(){ no(new Error('unreadable')); };
      function next(){ if (k >= STILLS || !isFinite(v.duration)) { URL.revokeObjectURL(u); return out.length ? ok(out) : no(new Error('empty')); } v.currentTime = v.duration * (k + 0.5) / STILLS; }
      v.src = u; v.load();
    }), 30000);
  }
  function send(set, n, data){
    var go = function(){ return fetch('/api/form-photo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ set: set, n: n, data: data }) }).then(function(r){ if (!r.ok) throw new Error('http ' + r.status); }); };
    return within(go(), 25000).catch(function(){ return within(go(), 25000); });
  }
  document.querySelectorAll('form[name]').forEach(function(f){
    var inp = f.querySelector('input[type=file]'), setBox = f.querySelector('input[name=photo_set]'), noteBox = f.querySelector('input[name=photo_note]');
    if (!inp || !setBox || !noteBox) return;
    noteBox.value = ''; // this script is running, so the "may not have arrived" warning in the page is not needed
    var busy = false;
    f.addEventListener('submit', function(e){
      if (busy) { e.preventDefault(); return; }
      var files = Array.prototype.slice.call(inp.files || []);
      if (!files.length) return;
      e.preventDefault(); busy = true;
      var btn = f.querySelector('button[type=submit]'), n = 0, sent = 0, okFiles = 0, done = false;
      var list = files.slice(0, MAX_FILES), next = 0, finished = 0;
      var set = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(14)), function(b){ return ('0' + b.toString(16)).slice(-2); }).join('');
      if (btn) { btn.disabled = true; btn.setAttribute('aria-live', 'polite'); }
      function fill(){
        var missing = list.length - okFiles;
        setBox.value = sent ? set : '';
        noteBox.value = (files.length > MAX_FILES ? 'Chose ' + files.length + ' files, first ' + MAX_FILES + ' sent. ' : '') + (missing > 0 ? missing + ' file(s) could not be sent. Ask the customer to text them.' : '');
        inp.disabled = true; // the pictures are already in; an empty file box keeps the form small
      }
      function finish(){
        if (done) return; done = true; fill();
        if (btn) btn.textContent = 'Sending your details…';
        HTMLFormElement.prototype.submit.call(f);
      }
      // Leaving while photos are still going: send the details anyway, so the enquiry is never lost.
      window.addEventListener('pagehide', function(){
        if (done) return; done = true; fill();
        try { navigator.sendBeacon('/', new Blob([new URLSearchParams(new FormData(f)).toString()], { type: 'application/x-www-form-urlencoded' })); } catch(e){}
      });
      setTimeout(finish, GIVE_UP);
      function show(){ if (btn && !done) btn.textContent = 'Sending photos, ' + finished + ' of ' + list.length + ' done…'; }
      function one(file){
        var isVideo = /^video\//.test(file.type) || /\.(mp4|mov|m4v|webm|3gp)$/i.test(file.name);
        return (isVideo ? video(file) : photo(file)).then(function(pics){
          return pics.reduce(function(c, d){ return c.then(function(){ if (done || n >= 24) return; return send(set, n++, d).then(function(){ sent++; }); }); }, Promise.resolve());
        }).then(function(){ okFiles++; }, function(){}).then(function(){ finished++; show(); });
      }
      function worker(){ return next < list.length && !done ? one(list[next++]).then(worker) : Promise.resolve(); }
      show();
      var lanes = []; for (var i = 0; i < AT_ONCE; i++) lanes.push(worker());
      Promise.all(lanes).then(finish, finish);
    });
  });
  // Coming back with the Back button: make the form usable again.
  window.addEventListener('pageshow', function(e){ if (e.persisted) location.reload(); });
})();

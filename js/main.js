/*
 * Boots the clock and keeps it fitted to the screen.
 * Picks the phone, tablet or desktop layout from the window size, stretches the layout's height to the
 * screen's shape, and scales it to fill the window. It updates on resize and rotation.
 */
(function () {
  'use strict';
  var stage = document.getElementById('stage');
  var app = document.getElementById('app');
  var BASE = { mobile: [390, 844], tablet: [820, 1180], desktop: [1440, 900] };
  var params = new URLSearchParams(location.search);

  // Scale so the layout's design size fits, then grow the canvas in the other direction so it covers
  // the whole window exactly: no bands, no scrolling, at any size or shape.
  function layout() {
    var w = window.innerWidth || document.documentElement.clientWidth;
    var h = window.innerHeight || document.documentElement.clientHeight;
    var device = params.get('device') || (w < 600 ? 'mobile' : w / h >= 1.15 ? 'desktop' : 'tablet');
    if (!BASE[device]) device = 'tablet';
    var scale = Math.min(w / BASE[device][0], h / BASE[device][1]);
    return { device: device, W: Math.ceil(w / scale), H: Math.ceil(h / scale), scale: scale };
  }

  var current = layout();
  function applyScale() {
    app.style.width = current.W + 'px';
    app.style.height = current.H + 'px';
    app.style.transform = 'scale(' + current.scale + ')';
  }
  applyScale();

  var lang = params.get('lang');
  var view = SolarTermRuntime.mount(app, Component, document.getElementById('clock-template'), function () {
    var p = { device: current.device, fitW: current.W, fitH: current.H };
    if (lang === 'zh' || lang === 'en') p.language = lang;
    return p;
  });

  // keep the page background in step with the clock's sky, so any edge around the scaled clock blends in
  function syncBackground() {
    var root = app.firstElementChild;
    if (root) stage.style.background = root.style.background || '';
  }
  syncBackground();
  setInterval(syncBackground, 2000);

  var t = null;
  window.addEventListener('resize', function () {
    clearTimeout(t);
    t = setTimeout(function () { current = layout(); applyScale(); view.refresh(); }, 80);
  });
})();

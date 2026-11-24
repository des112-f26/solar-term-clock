/*
 * Tiny template runtime for the Solar Term Clock.
 * Reads the <template id="clock-template"> markup, which uses:
 *   {{path}}                       values from renderVals() (dotted lookups only)
 *   <sc-if value="{{cond}}">       conditional blocks
 *   <sc-for list="{{xs}}" as="x">  repeated blocks
 *   onClick="{{fn}}" etc.          event handlers
 * and keeps the page in sync by patching the existing DOM in place (so inputs keep focus
 * and running animations are not interrupted).
 */
(function () {
  'use strict';
  var XHTML = 'http://www.w3.org/1999/xhtml';
  var HOLE = /\{\{([^}]+)\}\}/g;
  var EVT = { onclick: 'click', onkeydown: 'keydown', onpointerdown: 'pointerdown', onpointermove: 'pointermove',
    onpointerup: 'pointerup', onpointercancel: 'pointercancel', oninput: 'input' };

  function lookup(path, scope) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (path === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    var parts = path.split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function interp(raw, scope) {
    return raw.replace(HOLE, function (_, p) { var v = lookup(p, scope); return v == null ? '' : String(v); });
  }
  function evalAttr(raw, scope) {
    var m = raw.match(/^\s*\{\{([^}]+)\}\}\s*$/);
    return m ? lookup(m[1], scope) : interp(raw, scope);
  }

  // template DOM -> descriptor tree
  function compile(node) {
    if (node.nodeType === 3) return { t: 'text', raw: node.nodeValue };
    if (node.nodeType !== 1) return null;
    var name = node.localName, kids = [], src = node.content || node;
    for (var i = 0; i < src.childNodes.length; i++) { var d = compile(src.childNodes[i]); if (d) kids.push(d); }
    if (name === 'sc-if') return { t: 'if', value: node.getAttribute('value'), children: kids };
    if (name === 'sc-for') return { t: 'for', list: node.getAttribute('list'), as: node.getAttribute('as'), children: kids };
    var attrs = [];
    for (var j = 0; j < node.attributes.length; j++) attrs.push([node.attributes[j].name, node.attributes[j].value]);
    return { t: 'el', tag: name, ns: node.namespaceURI || XHTML, attrs: attrs, children: kids };
  }

  // descriptor + data -> virtual nodes
  function build(desc, scope, out) {
    if (desc.t === 'text') { out.push({ t: 'text', text: desc.raw.indexOf('{{') >= 0 ? interp(desc.raw, scope) : desc.raw }); return; }
    if (desc.t === 'if') { if (evalAttr(desc.value, scope)) desc.children.forEach(function (c) { build(c, scope, out); }); return; }
    if (desc.t === 'for') {
      var list = evalAttr(desc.list, scope) || [];
      for (var i = 0; i < list.length; i++) {
        var sc = Object.create(scope); sc[desc.as] = list[i]; sc.$index = i;
        desc.children.forEach(function (c) { build(c, sc, out); });
      }
      return;
    }
    var v = { t: 'el', tag: desc.tag, ns: desc.ns, attrs: {}, events: {}, props: {}, children: [] };
    var isField = desc.tag === 'input' || desc.tag === 'select' || desc.tag === 'textarea';
    desc.attrs.forEach(function (a) {
      var k = a[0], raw = a[1];
      if (k.indexOf('hint-') === 0) return;
      var val = raw.indexOf('{{') >= 0 ? evalAttr(raw, scope) : raw;
      if (/^on[a-z]+$/.test(k)) {
        if (typeof val === 'function') {
          var type = k === 'onchange' ? (desc.tag === 'select' ? 'change' : 'input') : (EVT[k] || k.slice(2));
          v.events[type] = val;
        }
        return;
      }
      if (k === 'value' && isField) { v.props.value = val == null ? '' : String(val); return; }
      if (val === false) { if (k.indexOf('aria-') === 0) v.attrs[k] = 'false'; return; }
      if (val == null) return;
      v.attrs[k] = val === true ? 'true' : String(val);
    });
    desc.children.forEach(function (c) { build(c, scope, v.children); });
    out.push(v);
  }

  // patch real DOM to match virtual nodes
  function createNode(v) {
    if (v.t === 'text') return document.createTextNode(v.text);
    var el = v.ns === XHTML ? document.createElement(v.tag) : document.createElementNS(v.ns, v.tag);
    el.__a = {}; el.__h = {};
    patchEl(el, v);
    return el;
  }
  function patchEl(el, v) {
    var old = el.__a || {}, k;
    for (k in old) if (!(k in v.attrs)) el.removeAttribute(k);
    for (k in v.attrs) if (old[k] !== v.attrs[k]) el.setAttribute(k, v.attrs[k]);
    el.__a = v.attrs;
    var h = el.__h || (el.__h = {});
    for (k in h) h[k] = null;
    for (k in v.events) {
      if (!(k in h)) (function (type) { el.addEventListener(type, function (e) { var fn = el.__h[type]; if (fn) fn(e); }); })(k);
      h[k] = v.events[k];
    }
    patchChildren(el, v.children);
    if ('value' in v.props && el.value !== v.props.value) el.value = v.props.value;
  }
  function same(d, v) {
    if (v.t === 'text') return d.nodeType === 3;
    return d.nodeType === 1 && d.localName === v.tag && (d.namespaceURI || XHTML) === v.ns;
  }
  function patchChildren(parent, vs) {
    var doms = parent.childNodes;
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i], d = doms[i];
      if (!d) { parent.appendChild(createNode(v)); continue; }
      if (!same(d, v)) { parent.replaceChild(createNode(v), d); continue; }
      if (v.t === 'text') { if (d.nodeValue !== v.text) d.nodeValue = v.text; } else patchEl(d, v);
    }
    while (doms.length > vs.length) parent.removeChild(parent.lastChild);
  }

  // minimal component base class (same API the clock was written against)
  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (u, cb) {
    var upd = typeof u === 'function' ? u(this.state, this.props) : u;
    if (upd) this.state = Object.assign({}, this.state, upd);
    this.__app.schedule(cb);
  };
  DCLogic.prototype.forceUpdate = function (cb) { this.__app.schedule(cb); };

  function mount(root, Comp, tplEl, getProps) {
    var descs = [];
    for (var i = 0; i < tplEl.content.childNodes.length; i++) { var d = compile(tplEl.content.childNodes[i]); if (d) descs.push(d); }
    var inst = new Comp(getProps());
    var pending = false, cbs = [];
    function render() {
      inst.props = getProps();
      var vals = inst.renderVals(), out = [];
      descs.forEach(function (d) { build(d, vals, out); });
      patchChildren(root, out);
    }
    inst.__app = {
      schedule: function (cb) {
        if (cb) cbs.push(cb);
        if (pending) return;
        pending = true;
        Promise.resolve().then(function () {
          pending = false; render();
          var list = cbs; cbs = [];
          list.forEach(function (f) { f(); });
        });
      }
    };
    render();
    if (inst.componentDidMount) inst.componentDidMount();
    return { instance: inst, refresh: function () { inst.__app.schedule(); } };
  }

  window.DCLogic = DCLogic;
  window.SolarTermRuntime = { mount: mount };
})();

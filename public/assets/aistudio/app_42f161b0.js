/* 司南 Sinan · UI Demo — 路由与交互
   纯原生 JS，无构建、无依赖；file:// 直接打开可用。
   接口全部为空实现（mock），接入点见 js/data.js 顶部 TODO(M1)。 */

(function () {
  "use strict";

  /* ---------------- 小工具 ---------------- */
  function q(sel, root) { return (root || document).querySelector(sel); }
  function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function store(k, v) {
    if (v === undefined) {
      var raw = localStorage.getItem(k);
      return raw == null ? null : JSON.parse(raw);
    }
    localStorage.setItem(k, JSON.stringify(v));
  }
  function del(k) { localStorage.removeItem(k); }

  /* ---------------- 图标（统一线性风格） ---------------- */
  var ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5 16 16"/>',
    chevD: '<path d="m6 9 6 6 6-6"/>',
    chevR: '<path d="m9 6 6 6-6 6"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4h-4"/>',
    send: '<path d="m22 2-11 11"/><path d="M22 2 15 21l-4-8-8-4Z"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
    check: '<path d="m5 13 4 4L19 7"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    term: '<path d="m4 17 6-5-6-5"/><path d="M12 19h8"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    folderAdd: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M12 11v6M9 14h6"/>',
    upload: '<path d="M12 16V4M6 10l6-6 6 6"/><path d="M4 20h16"/>',
    download: '<path d="M12 4v12M6 10l6 6 6-6"/><path d="M4 20h16"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    shield: '<path d="M12 3 5 6v5c0 4.7 3 8 7 10 4-2 7-5.3 7-10V6Z"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
    bolt: '<path d="M13 2 4 14h6l-1 8 9-12h-6Z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    chip: '<rect x="7" y="7" width="10" height="10" rx="2"/><rect x="10" y="10" width="4" height="4" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.2 5-5 2.2 2.2-5Z"/>',
    gear: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>',
    alert: '<path d="M12 3 2.5 20h19Z"/><path d="M12 10v4M12 17.2v.3"/>',
    down: '<path d="m6 7 6 6 6-6M6 13l6 6 6-6"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
    pulse: '<path d="M3 12h4l2.5-6 4 12L16 12h5"/>',
    pause: '<path d="M9 6v12M15 6v12"/>',
    edit: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17Z"/><path d="m13.5 6.5 3 3"/>',
    dot: '<circle cx="12" cy="12" r="8"/>',
    clip: '<rect x="7" y="5" width="10" height="15" rx="2"/><path d="M10 5V4a2 2 0 0 1 4 0v1"/><path d="M9.5 11.5h5M9.5 15h5"/>',
    more: '<circle cx="12" cy="5.5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="18.5" r="1.7"/>',
    pf: '<path d="M4 8h9"/><path d="m10 5 3 3-3 3"/><path d="M20 16h-9"/><path d="m14 13-3 3 3 3"/>'
  };
  function ic(name, size) {
    return '<svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' +
      (size ? ' style="--od-icon-size:' + size + '"' : '') + '>' + ICONS[name] + "</svg>";
  }

  /* 示意二维码：固定种子生成纹理，不承载真实载荷；颜色走 .qm/.qf/.qc 类（tokens 变量） */
  function qrSVG(seed) {
    var m = [];
    function finder(x, y) {
      m.push('<rect x="' + x + '" y="' + y + '" width="7" height="7" class="qf"/>');
      m.push('<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" class="qm"/>');
    }
    var s = 0;
    for (var i = 0; i < seed.length; i++) s = (s * 31 + seed.charCodeAt(i)) >>> 0;
    function rnd() { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967295; }
    for (var y = 0; y < 25; y++) {
      for (var x = 0; x < 25; x++) {
        var inF = (x < 8 && y < 8) || (x > 16 && y < 8) || (x < 8 && y > 16);
        var inC = x > 9 && x < 15 && y > 9 && y < 15;
        if (!inF && !inC && rnd() > .52) m.push('<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="1" height="1" class="qm"/>');
      }
    }
    finder(2, 2); finder(16, 2); finder(2, 16);
    m.push('<path d="M16.5 10.5 14.8 14l-3.6 1.7 1.7-3.5Z" class="qc"/>');
    return '<svg viewBox="0 0 29 29" aria-label="配对二维码（示意）">' + m.join("") + "</svg>";
  }

  /* ---------------- 常量与状态 ---------------- */
  var STATUS = {
    running: { text: "运行中", cls: "badge-run" },
    idle:    { text: "空闲",   cls: "badge-neutral" },
    waiting: { text: "等待确认", cls: "badge-warn" },
    stopped: { text: "已停止", cls: "badge-off" },
    error:   { text: "错误",   cls: "badge-err" }
  };
  var CH = { "LAN": "badge-ok", "Tailscale": "badge-ok", "公网": "badge-warn", "Relay": "badge-warn", "SSH": "badge-accent", "离线": "badge-off" };
  var CH_LABEL = { "LAN": "局域网", "Tailscale": "Tailscale", "公网": "公网", "Relay": "中继", "SSH": "SSH", "离线": "离线" };
  var DAV = { "LAN": "lan", "Tailscale": "ts", "公网": "pub", "Relay": "relay", "SSH": "ssh", "离线": "off" };
  var VAULT_IDS = ["hosts", "keychain", "pf", "snippets", "known", "logs"];
  var VAULT_TITLES = { hosts: "主机 · Hosts", keychain: "密钥 · Keychain", pf: "端口转发", snippets: "Snippets", known: "Known Hosts", logs: "日志" };
  var AG_STATE = { ok: ["正常", "badge-ok"], update: ["待更新", "badge-warn"], unknown: ["未知", "badge-off"] };

  var savedPrefs = store("sn.prefs") || {};
  var state = {
    route: { tab: "devices", name: "list", id: null },
    hist: [],
    scroll: {},
    devChannel: "all",
    sesF: { device: "all", agent: "all", q: "" },
    drawerTab: "run",
    devSection: "over",
    filePath: {},
    addTab: "windows",
    pairArmed: false, pairDone: false, pairTimer: null,
    cmdTab: "windows",
    stream: null,
    term: null,
    termTimers: [],
    layers: [],
    settings: SN.SETTINGS
  };
  if (savedPrefs.memFilters) {
    var f = store("sn.filters");
    if (f) { state.devChannel = f.devChannel || "all"; state.sesF = f.sesF || state.sesF; }
  }

  function saveFilters() {
    var prefs = store("sn.prefs") || {};
    if (prefs.memFilters) store("sn.filters", { devChannel: state.devChannel, sesF: state.sesF });
  }
  function savePrefs(patch) {
    var p = store("sn.prefs") || {};
    for (var k in patch) p[k] = patch[k];
    store("sn.prefs", p);
  }
  function prefs() { return store("sn.prefs") || {}; }

  /* ---------------- 主题 ---------------- */
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function applyTheme() {
    var t = prefs().theme || "system";
    var resolved = t === "system" ? (mq && mq.matches ? "dark" : "light") : t;
    document.documentElement.setAttribute("data-theme-resolved", resolved);
  }
  if (mq && mq.addEventListener) mq.addEventListener("change", function () { if ((prefs().theme || "system") === "system") applyTheme(); });

  /* ---------------- 提示 / 复制 ---------------- */
  function toast(text, kind) {
    var wrap = q("#toast-wrap");
    var el = document.createElement("div");
    el.className = "toast" + (kind === "err" ? " t-err" : "");
    el.innerHTML = ic(kind === "err" ? "alert" : "check") + "<span>" + esc(text) + "</span>";
    wrap.appendChild(el);
    setTimeout(function () {
      el.classList.add("out");
      setTimeout(function () { el.remove(); }, 260);
    }, 2300);
  }
  function copyText(text, msg) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(function () { toast(msg || "已复制"); }, fallback);
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;left:-999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(msg || "已复制");
    }
  }

  /* ---------------- 审计 ---------------- */
  function addAudit(devName, act, res) {
    SN.AUDIT.unshift({ t: "刚刚", dev: devName, act: act, res: res || "ok" });
    if (SN.AUDIT.length > 30) SN.AUDIT.pop();
  }

  /* ---------------- 路由 ---------------- */
  var appMain = null, phoneScreen = null;
  function routeKey(r) { return r.tab + "/" + r.name + "/" + (r.id || ""); }
  function go(tab, name, id) {
    state.hist.push(state.route);
    if (state.hist.length > 40) state.hist.shift();
    setRoute({ tab: tab, name: name || "list", id: id || null });
  }
  function back() {
    var prev = state.hist.pop() || { tab: "devices", name: "list", id: null };
    setRoute(prev);
  }
  function setRoute(r) {
    if (state.stream) stopStream(true);
    if (state.termTimers && state.termTimers.length) state.termTimers.forEach(clearTimeout);
    state.termTimers = [];
    state.term = null;
    closeAllLayers();
    var old = q(".screen-body, .chat-body", appMain);
    if (old) state.scroll[routeKey(state.route)] = old.scrollTop;
    state.route = r;
    if (r.name === "detail") { state.devSection = "over"; }
    render();
    syncHash();
  }
  function hashFor(r) {
    if (r.tab === "devices") {
      if (r.name === "term" && r.id) return "#/devices/" + r.id + "/term";
      if (r.name === "detail") return "#/devices/" + r.id;
      if (r.name === "add") return "#/devices/add";
      return "#/devices";
    }
    if (r.tab === "sinan") return r.name === "chat" ? "#/sinan/" + r.id : "#/sinan";
    if (r.tab === "settings") {
      if (r.name === "audit") return "#/settings/audit";
      if (r.name === "vault" && r.id) return "#/settings/" + r.id;
      return "#/settings";
    }
    return "#/devices";
  }
  function parseHash(h) {
    var m = (h || "").replace(/^#\/?/, "").split("/");
    if (m[0] === "devices") {
      if (m[1] === "add") return { tab: "devices", name: "add", id: null };
      if (m[1] && SN.device(m[1])) {
        if (m[2] === "term") return { tab: "devices", name: "term", id: m[1] };
        return { tab: "devices", name: "detail", id: m[1] };
      }
      return { tab: "devices", name: "list", id: null };
    }
    if (m[0] === "sinan") {
      if (m[1] && SN.session(m[1])) return { tab: "sinan", name: "chat", id: m[1] };
      return { tab: "sinan", name: "list", id: null };
    }
    if (m[0] === "settings") {
      if (m[1] === "audit") return { tab: "settings", name: "audit", id: null };
      if (VAULT_IDS.indexOf(m[1]) > -1) return { tab: "settings", name: "vault", id: m[1] };
      return { tab: "settings", name: "list", id: null };
    }
    return null;
  }
  var hashLock = false;
  function syncHash() {
    hashLock = true;
    try { location.hash = hashFor(state.route); } catch (e) {}
    setTimeout(function () { hashLock = false; }, 0);
  }
  window.addEventListener("hashchange", function () {
    if (hashLock) return;
    var r = parseHash(location.hash);
    if (r) { state.hist.push(state.route); setRoute(r); }
  });

  /* ---------------- 渲染骨架 ---------------- */
  function headerHTML(opt) {
    return '<header class="app-header">' +
      (opt.back ? '<button class="icon-btn pressable" data-act="back" aria-label="返回">' + ic("back") + "</button>" : "") +
      '<div class="head-stack"><h1 class="h-title' + (opt.mono ? " mono" : "") + '">' +
      (opt.titleHTML ? opt.titleHTML : esc(opt.title) +
      (opt.count ? '<span class="h-count mono">' + esc(opt.count) + "</span>" : "")) +
      (opt.sub ? '<span class="h-sub mono">' + esc(opt.sub) + "</span>" : opt.subHTML ? '<span class="h-sub mono">' + opt.subHTML + "</span>" : "") + "</h1></div>" +
      (opt.right || "") +
      "</header>";
  }

  function render() {
    var r = state.route;
    qa(".tabbar .tab").forEach(function (t) {
      if (t.dataset.tab === r.tab) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    });
    var html = "";
    if (r.tab === "devices") {
      if (r.name === "add") html = viewAdd();
      else if (r.name === "term" && SN.device(r.id)) html = viewTerm(SN.device(r.id));
      else if (r.name === "detail" && SN.device(r.id)) html = viewDetail(SN.device(r.id));
      else html = viewDevices();
    } else if (r.tab === "sinan") {
      if (r.name === "chat" && SN.session(r.id)) html = viewChat(SN.session(r.id));
      else html = viewSessions();
    } else if (r.tab === "settings") {
      if (r.name === "audit") html = viewAudit();
      else if (r.name === "vault") html = viewVault(r.id);
      else html = viewSettings();
    }
    appMain.innerHTML = html;
    var body = q(".screen-body, .chat-body", appMain);
    if (body) {
      var sk = routeKey(r);
      if (r.name === "chat") {
        body.scrollTop = body.scrollHeight;
        bindChatScroll(body);
      } else {
        body.scrollTop = state.scroll[sk] || 0;
      }
    }
    if (r.name === "chat") { var s = SN.session(r.id); if (s) s.unread = 0; }
    if (r.name === "term") termInit();
  }

  /* ================= 设备 Tab ================= */
  function hbHTML(arr, big) {
    var out = "";
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      out += '<i class="' + (v === 2 ? "on" : v === 1 ? "warn" : "") + '"></i>';
    }
    return '<span class="hb"' + (big ? ' style="height:20px"' : "") + ' role="img" aria-label="24 小时心跳">' + out + "</span>";
  }
  function sigHTML(d) {
    var lvl = d.status === "offline" ? 0 : (d.latency <= 30 ? 3 : (d.latency <= 120 ? 2 : 1));
    return '<span class="sig s' + lvl + '" role="img" aria-label="信号 ' + lvl + '/3"><i class="b1"></i><i class="b2"></i><i class="b3"></i></span>';
  }
  function devRowHTML(d) {
    var offline = d.status === "offline";
    var badge = offline
      ? '<span class="badge badge-off">离线</span>'
      : '<span class="badge ' + (CH[d.channel] || "badge-neutral") + '">' + esc(d.channel) + " · " + d.latency + "ms</span>";
    return '<div class="dev-row pressable" role="button" tabindex="0" data-act="dev-open" data-id="' + esc(d.id) + '">' +
      '<span class="dev-line">' +
      '<i class="sdot ' + (offline ? "sdot-off" : "sdot-ok") + '"></i>' +
      '<span class="d-name mono od-truncate">' + esc(d.name) + "</span>" +
      badge +
      '<span style="flex:1"></span>' +
      sigHTML(d) +
      "</span>" +
      '<span class="dev-sub"><span class="mono">' + esc(d.os) + " · " + esc(d.arch) + '</span><span class="dev-last">' + (offline && d.manual ? "手动添加" : esc(d.lastActive) + "活跃") + "</span></span>" +
      "</div>";
  }
  function devChannels() {
    var order = ["LAN", "Tailscale", "公网", "Relay", "离线"];
    var set = {};
    SN.DEVICES.forEach(function (d) { set[d.channel] = true; });
    return order.filter(function (c) { return set[c]; });
  }
  function devListHTML() {
    var list = SN.DEVICES.filter(function (d) {
      return state.devChannel === "all" || d.channel === state.devChannel;
    });
    if (!list.length) {
      return '<div class="empty">' + ic("chip", "2rem") + '<div class="e-title">无匹配设备</div>' +
        '<button class="btn btn-sm btn-outline" data-act="dev-clear">清除筛选</button></div>';
    }
    return list.map(devRowHTML).join("");
  }
  function viewDevices() {
    var n = SN.DEVICES.length;
    var on = SN.DEVICES.filter(function (d) { return d.status === "online"; }).length;
    var chans = devChannels();
    var countHTML = '<span class="h-count mono">' + on + "/" + n + " 在线</span>";
    var picker = chans.length > 1
      ? '<button class="h-picker" data-act="dev-channel-menu" aria-expanded="' + (state.devChannel !== "all") + '" aria-label="按连接方式筛选">设备' + ic("chevD") + countHTML + "</button>"
      : '<span class="h-picker" style="cursor:default">设备' + countHTML + "</span>";
    var activeChip = state.devChannel !== "all"
      ? '<div style="margin-bottom:10px"><button class="chip" data-act="dev-clear" aria-pressed="true">通道：' + esc(CH_LABEL[state.devChannel] || state.devChannel) + " " + ic("close", ".8rem") + "</button></div>"
      : "";
    return '<div class="screen">' +
      headerHTML({ titleHTML: picker, right: '<button class="icon-btn pressable" data-variant="accent" data-act="add-open" aria-label="添加设备">' + ic("plus") + "</button>" }) +
      '<div class="screen-body" style="padding:4px 16px 16px">' + activeChip +
      '<div id="dev-list">' + devListHTML() + "</div>" +
      "</div></div>";
  }

  /* ---- SSH 终端（演示：连接过程与命令输出均为本地模拟） ---- */
  function viewTerm(d) {
    var chips = (d.os === "Windows" ? ["help", "uptime", "dir", "Get-Process", "status"] : ["help", "uptime", "df -h", "docker ps", "status"]).map(function (c) {
      return '<button class="chip pressable" data-act="term-quick" data-cmd="' + esc(c) + '">' + esc(c) + "</button>";
    }).join("");
    return '<div class="screen">' +
      headerHTML({ back: true, title: d.name, mono: true,
        subHTML: "SSH · " + esc(d.status === "offline" ? "离线" : d.channel + " · " + d.latency + "ms") + ' · <span data-term-status>连接中</span>',
        right: '<button class="icon-btn pressable" data-act="term-menu" aria-label="更多操作">' + ic("more") + "</button>" }) +
      '<div class="term-body" data-termbody></div>' +
      '<div class="term-chips">' + chips + '<button class="chip pressable" data-termretry data-act="term-retry" hidden>重试连接</button></div>' +
      '<div class="term-inputbar"><span class="term-ps1 mono" data-termps1>…</span>' +
      '<input data-termin disabled aria-label="终端命令输入">' +
      '<button class="icon-btn pressable" data-act="term-paste" aria-label="粘贴">' + ic("clip") + "</button>" +
      '<button class="icon-btn pressable" data-act="term-send" aria-label="执行" style="color:var(--accent)">' + ic("chevR") + "</button></div>" +
      "</div>";
  }
  function bannerFor(dev) {
    if (dev.os === "Windows") {
      return ["Microsoft Windows [版本 10.0.26200.3472]", "(c) Microsoft Corporation。保留所有权利。", ""];
    }
    if (dev.name.indexOf("nas") > -1) return ["Welcome to Debian 12 (bookworm) · Linux 6.1.0 x86_64", ""];
    return ["Welcome to Ubuntu 24.04 LTS (GNU/Linux 6.8.0-45-generic)", ""];
  }
  function initialCwd(d) {
    if (d.workdirs && d.workdirs[0]) return d.workdirs[0];
    return d.os === "Windows" ? "C:\\Users\\" + d.user : "/home/" + d.user;
  }
  function resolveCwd(d, cwd, arg) {
    var win = d.os === "Windows";
    var home = win ? "C:\\Users\\" + d.user : "/home/" + d.user;
    arg = (arg || "").trim();
    if (!arg || arg === "~") return home;
    if (arg.charAt(0) === "~") arg = home + arg.slice(1);
    var abs = win ? /^[A-Za-z]:/.test(arg) : arg.charAt(0) === "/";
    var out = abs ? [] : cwd.split(/[\\/]+/).filter(function (p) { return p; });
    var parts = arg.split(/[\\/]+/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p || p === ".") continue;
      if (p === "..") { if (out.length) out.pop(); continue; }
      if (win && /^[A-Za-z]:$/.test(p)) { out = [p]; continue; }
      out.push(p);
    }
    if (win) return out.length ? out.join("\\") : "C:";
    return "/" + out.join("/");
  }
  function filesForCwd(d, cwd) {
    if (!d.files) return null;
    var segs = cwd.split(/[\\/]+/).filter(function (p) { return p && !/^[A-Za-z]:$/.test(p); });
    var node = d.files;
    for (var i = 0; i < segs.length; i++) {
      var next = null;
      (node.dirs || []).forEach(function (x) { if (x.name === segs[i]) next = x; });
      if (!next) return node;
      node = next;
    }
    return node;
  }
  function promptFor(dev, cwd) {
    if (dev.os === "Windows") return "PS " + cwd + ">";
    var home = "/home/" + dev.user;
    var shown = cwd.indexOf(home) === 0 ? "~" + cwd.slice(home.length) : cwd;
    return dev.user + "@" + dev.name + ":" + (shown || "/") + "$";
  }
  function termPrint(segs) {
    var body = q("[data-termbody]");
    segs.forEach(function (s) {
      var d = document.createElement("div");
      d.className = "term-line" + (s[1] ? " " + s[1] : "");
      d.textContent = s[0];
      body.appendChild(d);
    });
    body.scrollTop = body.scrollHeight;
  }
  function termTimer(fn, ms) {
    var t = setTimeout(fn, ms);
    state.termTimers.push(t);
  }
  function termConnect() {
    var d = SN.device(state.route.id);
    var st = state.term;
    st.connected = false;
    st.busy = true;
    var retry = q("[data-termretry]");
    retry.setAttribute("hidden", "");
    var input = q("[data-termin]");
    input.setAttribute("disabled", "");
    input.value = "";
    q("[data-termps1]").textContent = "…";
    var badge = q("[data-term-status]");
    badge.textContent = "连接中";
    badge.style.color = "var(--warn)";
    termPrint([["正在连接 " + d.ip + ":" + d.port + " · 通道 " + (d.status === "offline" ? "离线" : d.channel), "term-dim"]]);
    if (d.status === "offline") {
      termTimer(function () { termPrint([["等待响应…", "term-dim"]]); }, 700);
      termTimer(function () {
        termPrint([["超时：设备不可达（演示环境）", "term-err"], [""], ["点下面的「重试连接」，或者先回去。", "term-dim"]]);
        badge.textContent = "未连接";
        badge.style.color = "var(--err)";
        st.busy = false;
        retry.removeAttribute("hidden");
      }, 1900);
      return;
    }
    termTimer(function () {
      termPrint([["已建立加密通道 · 往返 " + d.latency + "ms", "term-dim"], ["认证 · publickey · " + d.keyId, "term-dim"], [""]]);
    }, 800);
    termTimer(function () {
      termPrint(bannerFor(d).map(function (l) { return [l, ""]; }));
    }, 1150);
    termTimer(function () {
      st.connected = true;
      st.busy = false;
      q("[data-termps1]").textContent = promptFor(d, st.cwd);
      badge.textContent = "已连接";
      badge.style.color = "var(--ok)";
      input.removeAttribute("disabled");
      input.placeholder = "输入命令，Enter 执行";
      input.focus();
    }, 1400);
  }
  function termInit() {
    state.termTimers = [];
    state.term = { dev: SN.device(state.route.id), connected: false, busy: false, cwd: initialCwd(SN.device(state.route.id)) };
    q("[data-termbody]").scrollTop = 0;
    termConnect();
  }
  function termSubmit(raw, clearInput) {
    var st = state.term;
    var d = st.dev;
    var input = q("[data-termin]");
    var cmd = (raw !== undefined ? raw : input.value).trim();
    if (raw === undefined || clearInput) input.value = "";
    if (!st.connected) { if (!st.busy && cmd) toast("未连接", "err"); return; }
    if (!cmd) return;
    termPrint([[promptFor(d, st.cwd) + " " + cmd, ""]]);
    var lower = cmd.toLowerCase();
    if (lower === "clear") {
      q("[data-termbody]").innerHTML = "";
      return;
    }
    if (lower === "exit" || lower === "logout") {
      termPrint([["logout", ""], ["Connection to " + d.ip + " closed.", "term-dim"]]);
      st.connected = false;
      var inp = q("[data-termin]");
      if (inp) inp.setAttribute("disabled", "");
      toast("已断开");
      termTimer(function () { back(); }, 650);
      return;
    }
    if (lower === "pwd") { termPrint([[st.cwd, "term-dim"]]); return; }
    if (/^(cd|set-location)(\s|$)/i.test(cmd)) {
      var arg = cmd.replace(/^(cd|set-location)\s*/i, "").replace(/^["']|["']$/g, "");
      st.cwd = resolveCwd(d, st.cwd, arg);
      q("[data-termps1]").textContent = promptFor(d, st.cwd);
      return;
    }
    var out = termExec(d, st, cmd);
    if (out.length) termPrint(out);
  }
  function termExec(d, st, cmd) {
    var lower = cmd.toLowerCase();
    var isWin = d.os === "Windows";
    if (lower === "help") return [[isWin
      ? "可用命令: help pwd cd status uptime dir Get-Process ping <目标> clear exit"
      : "可用命令: help pwd cd status uptime df free ls docker ps ping <目标> clear exit", "term-dim"]];
    if (lower === "status") {
      var runs = SN.SESSIONS.filter(function (s) { return s.device === d.id && s.status === "running"; }).length;
      return [
        ["司南 agent   " + d.agentVer + " · 通道 " + (d.status === "offline" ? "离线" : d.channel + " " + d.latency + "ms"), "term-ok"],
        ["运行中会话   " + runs + " 个 · 扩展执行 " + (d.sec.extExec ? "开" : "关"), "term-ok"],
        ["证书指纹     SHA256:9F:2C…F419 · 剩余 86 天", "term-ok"]
      ];
    }
    if (lower === "uptime") return isWin
      ? [["系统运行时长: " + d.uptime + " · 负载正常", ""]]
      : [[" 14:32:07 up " + d.uptime + ",  1 user,  load average: 0.15, 0.10, 0.08", ""]];
    if (lower === "df" || lower === "df -h") return isWin
      ? [["C:\\            953G  512G  441G  54%", ""]]
      : [["Filesystem      Size  Used Avail Use% Mounted on", ""], ["/dev/nvme0n1p2  931G  412G  472G  47% /", ""]];
    if (lower === "free" || lower === "free -m") return isWin
      ? [["内存: 32 GB · 已用 12 GB · 可用 19 GB", ""]]
      : [["               total    used    free", ""], ["Mem:            32G     12G     19G", ""]];
    if (lower === "docker ps" || lower === "docker") {
      if (isWin) return [["docker : 无法将“docker”识别为 cmdlet、函数或可运行程序。", "term-err"]];
      return [
        ["CONTAINER ID   IMAGE                STATUS      NAMES", ""],
        ["3f2a91c0e7b8   sinan-agent:0.3.1    Up 6 days   sinan-agent", ""],
        ["8c1d2b4f9a03   portainer/portainer  Up 12 days  portainer", ""]
      ];
    }
    if (lower === "ls" || lower === "dir") {
      var node = filesForCwd(d, st.cwd);
      var lines = [];
      if (node) {
        (node.dirs || []).slice(0, 4).forEach(function (x) { lines.push([x.name + (isWin ? "" : "/"), "term-ok"]); });
        (node.files || []).slice(0, 4).forEach(function (x) { lines.push([x.name, ""]); });
      }
      return lines.length ? lines : [["（空目录）", "term-dim"]];
    }
    if (lower === "get-process") {
      if (!isWin) return [["bash: get-process: 未找到命令", "term-err"]];
      return [
        [" NPM(K)    PM(M)      Id  ProcessName", ""],
        ["    210    512.4    4812  sinan-agent", ""],
        ["    120    256.1    2264  chrome", ""]
      ];
    }
    if (lower.indexOf("ping") === 0) {
      var target = cmd.slice(4).trim() || d.ip;
      var l = d.latency || 60;
      return [
        ["正在 Ping " + target + " 具有 32 字节的数据:", ""],
        ["来自 " + target + " 的回复: 字节=32 时间=" + l + "ms TTL=64", ""],
        ["来自 " + target + " 的回复: 字节=32 时间=" + Math.max(1, l - 1) + "ms TTL=64", ""],
        ["往返估计 " + l + "ms", "term-dim"]
      ];
    }
    return isWin
      ? [[cmd + " : 无法将“" + cmd + "”识别为 cmdlet、函数或脚本文件。", "term-err"]]
      : [["bash: " + cmd.split(" ")[0] + ": 未找到命令", "term-err"]];
  }

  function viewAdd() {
    var P = SN.PAIRING;
    return '<div class="screen">' +
      headerHTML({ back: true, title: "添加设备" }) +
      '<div class="screen-body" style="padding:4px 16px 16px">' +
      '<div class="set-note" style="padding:0 2px 10px">新机器安装 agent 后主动连接你的 hub，无需公网 IP。</div>' +
      '<div class="card"><span class="field-label">一次性配对码 · ' + esc(P.ttl) + "</span>" +
      '<div class="pair-code"><span data-pair-code>' + esc(P.code) + "</span>" +
      '<button class="icon-btn pressable" data-act="add-copy-code" aria-label="复制配对码">' + ic("copy") + "</button>" +
      '<button class="icon-btn pressable" data-act="add-refresh-code" aria-label="换一个配对码">' + ic("refresh") + "</button></div></div>" +
      '<div class="card" style="margin-top:10px"><div class="qr-box">' + qrSVG(P.code) + "</div>" +
      '<div class="xs faint" style="text-align:center;margin-top:6px">示意图形，不可扫描</div></div>' +
      '<div class="card" style="margin-top:10px"><span class="field-label">接入步骤</span>' +
      '<div class="seg" role="tablist"><button role="tab" data-act="add-tab" data-k="windows" aria-selected="' + (state.cmdTab === "windows") + '">Windows</button>' +
      '<button role="tab" data-act="add-tab" data-k="linux" aria-selected="' + (state.cmdTab === "linux") + '">Linux</button></div>' +
      '<div class="cmd-block"><button class="icon-btn cmd-copy pressable" data-act="add-copy-cmd" aria-label="复制命令">' + ic("copy") + "</button>" +
      "<code data-cmd>" + esc(P.commands[state.cmdTab]) + "</code></div>" +
      '<div class="set-note" style="padding:10px 2px 2px">安装后运行其中的 pair 命令：agent 以配对码向 hub 换取设备令牌（一次性消费），此后长期使用令牌与证书通信。</div></div>' +
      '<div class="card" style="margin-top:10px"><span class="field-label">设备身份标识</span><dl class="kv" style="margin-top:8px">' +
      "<dt>配对码</dt><dd>一次性票据，用后作废</dd>" +
      "<dt>机器码</dt><dd>agent 首次运行时生成，标识这台机器</dd>" +
      "<dt>节点指纹</dt><dd>自签 CA 证书 SHA256 前 16 位</dd></dl>" +
      '<div class="xs faint" style="margin-top:8px">接入后 hub 下发 device_id，面板以此识别设备。</div></div>' +
      '<div class="card" style="margin-top:10px"><span class="field-label">核对证书指纹（防中间人）</span>' +
      '<div class="finger">' + esc(P.fingerprint) + "</div>" +
      '<div class="xs faint" style="margin-top:8px">与设备侧显示的指纹比对一致后再继续</div>' +
      '<button class="btn btn-accent" style="width:100%;margin-top:12px" data-act="add-verify">' + ic("shield") + "核对完了，等它上线</button></div>" +
      '<div class="waiting" data-wait hidden>' +
      '<span class="pulse-ring">' + ic("compass") + "</span>" +
      '<div class="small muted">正在等待 <span class="mono" style="color:var(--accent)">' + esc(P.newDevice) + " 接入…</span></div>" +
      '<button class="btn btn-ghost btn-sm" data-act="add-simulate">模拟设备接入</button></div>' +
      "</div></div>";
  }

  function pairComplete() {
    if (state.pairDone) return;
    state.pairDone = true;
    clearTimeout(state.pairTimer);
    var P = SN.PAIRING;
    SN.DEVICES.push({
      id: P.newDevice, name: P.newDevice,
      os: "Linux", arch: "arm64",
      channel: "LAN", latency: 5, status: "online",
      ip: "192.168.1.42", lastActive: "刚刚",
      user: "nathaniel", port: "22", keyId: "sinan-ed25519",
      workdirs: ["~/work", "/tmp"],
      agentVer: "sinan-agent 0.3.1", uptime: "0 分钟",
      diag: "通道正常 · 证书有效 90 天",
      heartbeat: [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2],
      agents: [{ name: "pi", ver: "v1.3.0", path: "/usr/local/bin/pi", state: "ok" }],
      sec: { extExec: false, roOutside: true, revoked: false },
      files: {
        name: "根目录", dirs: [
          { name: "work", dirs: [], files: [{ name: "hello.sh", size: "1 KB", mtime: "刚刚" }] }
        ],
        files: [{ name: "readme.txt", size: "1 KB", mtime: "刚刚" }]
      }
    });
    addAudit(P.newDevice, "设备接入 · 配对完成", "ok");
    toast(P.newDevice + " 已接入");
    state.pairArmed = false;
    if (state.route.tab === "devices" && state.route.name === "add") {
      go("devices", "detail", P.newDevice);
    }
  }

  function fileNode(dev) {
    var node = dev.files, path = state.filePath[dev.id] || [];
    for (var i = 0; i < path.length; i++) {
      if (!node || !node.dirs || !node.dirs[path[i]]) return null;
      node = node.dirs[path[i]];
    }
    return node;
  }
  function crumbsHTML(dev) {
    var path = state.filePath[dev.id] || [];
    var html = '<button data-act="file-crumb" data-idx="-1"' + (path.length ? "" : ' aria-current="location"') + ">根目录</button>";
    var node = dev.files;
    for (var i = 0; i < path.length; i++) {
      node = node.dirs[path[i]];
      html += ic("chevR") + '<button data-act="file-crumb" data-idx="' + i + '"' + (i === path.length - 1 ? ' aria-current="location"' : "") + ">" + esc(node.name) + "</button>";
    }
    return html;
  }
  function filesHTML(dev) {
    if (dev.status === "offline" || !dev.files) {
      return '<div class="empty">' + ic("alert", "2rem") + '<div class="e-title">设备离线</div>' +
        '<div class="e-hint">无法读取文件系统，等设备恢复在线后重试</div>' +
        '<button class="btn btn-sm btn-outline" data-act="offline-retry" data-id="' + esc(dev.id) + '">重试</button></div>';
    }
    var node = fileNode(dev);
    var rows = "";
    (node.dirs || []).forEach(function (dir, i) {
      rows += '<button class="file-row" data-act="file-open" data-idx="' + i + '">' + ic("folder") +
        '<span class="f-main"><span class="f-name">' + esc(dir.name) + '</span><span class="f-meta">目录 · ' + ((dir.dirs || []).length + (dir.files || []).length) + " 项</span></span>" +
        ic("chevR", "1rem").replace('class="od-icon"', 'class="od-icon chev"') + "</button>";
    });
    (node.files || []).forEach(function (f, i) {
      rows += '<button class="file-row" data-act="file-menu" data-idx="' + i + '">' + ic("file") +
        '<span class="f-main"><span class="f-name">' + esc(f.name) + '</span><span class="f-meta">' + esc(f.size) + " · " + esc(f.mtime) + "</span></span>" +
        ic("chevR", "1rem").replace('class="od-icon"', 'class="od-icon chev"') + "</button>";
    });
    if (!rows) {
      rows = '<div class="empty" style="padding:28px">' + ic("folder", "1.6rem") + '<div class="e-title">此目录为空</div><div class="e-hint">上传文件或新建文件夹试试</div></div>';
    }
    return '<div class="crumbs" aria-label="路径">' + crumbsHTML(dev) + "</div>" +
      '<div class="od-row" style="--od-gap:8px;margin:4px 0 6px">' +
      '<button class="btn btn-sm btn-outline pressable" data-act="file-up">' + ic("upload") + "上传</button>" +
      '<button class="btn btn-sm btn-outline pressable" data-act="file-mkdir">' + ic("folderAdd") + "新建文件夹</button></div>" +
      "<div>" + rows + "</div>";
  }
  function agentsHTML(dev) {
    var off = dev.status === "offline";
    var rows = dev.agents.map(function (a) {
      var st = AG_STATE[off ? "unknown" : a.state] || AG_STATE.unknown;
      return '<div class="agent-row"><span class="a-main"><span class="a-name">' + esc(a.name) + ' <span class="mono xs faint">' + esc(a.ver) + "</span></span>" +
        '<span class="a-path">' + esc(a.path) + "</span></span>" +
        '<span class="badge ' + st[1] + '">' + st[0] + "</span>" +
        '<button class="btn btn-sm btn-outline pressable" data-act="agent-session" data-dev="' + esc(dev.id) + '" data-agent="' + esc(a.name) + '"' + (off ? " disabled" : "") + ">新会话</button></div>";
    }).join("");
    if (off) rows += '<div class="xs faint" style="padding:10px 2px">设备离线，检测状态不可用</div>';
    return rows;
  }
  function overHTML(dev) {
    var audits = SN.AUDIT.filter(function (a) { return a.dev === dev.name; }).slice(0, 3);
    var list = audits.length ? audits.map(function (a) {
      return '<div class="audit-item"><span class="a-time">' + esc(a.t) + '</span><span class="a-body"><span class="a-act">' + esc(a.act) +
        '</span><span class="a-dev">' + esc(a.dev) + '</span></span><span class="a-res">' + resIC(a.res) + "</span></div>";
    }).join("") : '<div class="xs faint" style="padding:8px 0">本设备暂无审计记录</div>';
    return '<div class="card"><span class="field-label">24 小时心跳</span>' + hbHTML(dev.heartbeat, true) + "</div>" +
      '<div class="card" style="margin-top:10px"><span class="field-label">本设备最近审计</span>' + list + "</div>";
  }
  function secHTML(dev) {
    var off = dev.status === "offline" || dev.sec.revoked;
    function sw(name, label, help, checked, key) {
      return '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">' + label + "</span>" +
        (help ? '<span class="set-help">' + help + "</span>" : "") + "</span>" +
        '<span class="switch"><input type="checkbox" data-switch="' + key + '" data-dev="' + esc(dev.id) + '"' + (checked ? " checked" : "") + (off ? " disabled" : "") + ' aria-label="' + label + '"><span class="track"></span><span class="knob"></span></span></div>';
    }
    return '<div class="set-group">' + sw("", "允许扩展执行", "白名单之外的命令需逐条确认", dev.sec.extExec, "ext") +
      sw("", "白名单外只读", "未列入白名单的路径一律禁止写入", dev.sec.roOutside, "ro") +
      '<button class="set-row" data-act="dev-rename" data-id="' + esc(dev.id) + '"><span class="set-main"><span class="set-title">修改设备备注名</span><span class="set-help">当前：' + esc(dev.name) + "</span></span>" + ic("chevR") + "</button>" +
      '<button class="set-row" data-act="sec-revoke" data-id="' + esc(dev.id) + '" style="color:var(--err)"><span class="set-main"><span class="set-title">吊销设备令牌</span><span class="set-help">吊销后设备需重新配对</span></span>' + ic("chevR") + "</button>" +
      '<button class="set-row" data-act="dev-remove" data-id="' + esc(dev.id) + '" style="color:var(--err)"><span class="set-main"><span class="set-title">移除设备</span><span class="set-help">仅从控制台移除，不动设备本身</span></span>' + ic("chevR") + "</button>" +
      "</div>";
  }
  function viewDetail(dev) {
    var off = dev.status === "offline";
    var segBtn = function (v, label) {
      return '<button role="tab" data-act="detail-tab" data-v="' + v + '" aria-selected="' + (state.devSection === v) + '">' + label + "</button>";
    };
    var body = "";
    if (state.devSection === "over") body = overHTML(dev);
    else if (state.devSection === "agents") body = '<div class="card">' + agentsHTML(dev) + "</div>";
    else if (state.devSection === "files") body = '<div class="card">' + filesHTML(dev) + "</div>";
    else body = secHTML(dev);
    return '<div class="screen">' +
      headerHTML({ back: true, title: dev.name, mono: true, sub: dev.os + " · " + dev.arch }) +
      '<div class="screen-body" style="padding:4px 16px 16px">' +
      '<div class="card"><dl class="kv">' +
      "<dt>当前路径</dt><dd class=\"mono\">" + (off ? "离线" : esc(dev.channel) + " 直连 · " + esc(dev.ip)) + "</dd>" +
      "<dt>往返延迟</dt><dd class=\"mono\">" + (off ? "—" : dev.latency + " ms") + "</dd>" +
      "<dt>Agent 版本</dt><dd class=\"mono\">" + esc(dev.agentVer) + "</dd>" +
      "<dt>运行时长</dt><dd>" + esc(dev.uptime) + "</dd>" +
      "<dt>最后活跃</dt><dd>" + esc(dev.lastActive) + "</dd></dl>" +
      '<div class="od-row" style="--od-gap:8px;margin-top:10px"><i class="sdot ' + (off ? "sdot-off" : "sdot-ok") + '"></i>' +
      '<span class="small ' + (off ? "" : "muted") + '" style="color:' + (off ? "var(--err)" : "var(--fg-2)") + '">' + esc(dev.diag) + "</span></div>" +
      '<button class="btn btn-accent" style="width:100%;margin-top:12px" data-act="dev-term" data-id="' + esc(dev.id) + '">' + ic("term") + "SSH 连接 · 打开终端</button></div>" +
      '<div class="seg" style="margin-top:12px" role="tablist">' + segBtn("over", "概览") + segBtn("agents", "Agents") + segBtn("files", "文件") + segBtn("sec", "安全") + "</div>" +
      '<div data-detail-body style="margin-top:12px">' + body + "</div>" +
      "</div></div>";
  }

  /* ================= Sinan Tab ================= */
  function avatarHTML(agentId) {
    var a = SN.agent(agentId);
    var color = a ? a.color : "accent";
    return '<span class="avatar avatar-' + color + '">' + esc(a ? a.short : "?") + "</span>";
  }
  function sesRowHTML(s) {
    var st = STATUS[s.status] || STATUS.idle;
    var dev = SN.device(s.device);
    var a = SN.agent(s.agent);
    var devName = dev ? dev.name : (s.device === "__local" ? "本机" : s.device);
    var prev = "";
    for (var i = s.messages.length - 1; i >= 0; i--) {
      var m = s.messages[i];
      if (m.t === "user" || m.t === "agent") { prev = m.text; break; }
      if (m.t === "tool") { prev = "[" + m.name + "] " + (m.cmd || ""); break; }
    }
    prev = prev.replace(/\s+/g, " ").slice(0, 60);
    return '<button class="ses-row" data-act="ses-open" data-id="' + esc(s.id) + '">' +
      avatarHTML(s.agent) +
      '<span class="ses-main"><span class="ses-line1"><span class="s-name">' + esc(s.name) + '</span><span class="s-time">' + esc(s.updated) + "</span></span>" +
      '<span class="ses-line2"><span class="s-dev">' + esc(devName) + " · " + esc(a ? a.name : s.agent) + '</span><span class="s-prev">' + esc(prev) + "</span></span></span>" +
      '<span class="ses-side"><span class="badge ' + st.cls + '">' + (s.status === "running" ? '<i class="sdot sdot-run sdot-pulse" style="width:6px;height:6px"></i>' : "") + st.text + "</span>" +
      (s.unread ? '<span class="unread">' + s.unread + "</span>" : "") + "</span></button>";
  }
  function sesListHTML() {
    var f = state.sesF;
    var list = SN.SESSIONS.filter(function (s) {
      if (f.device !== "all" && s.device !== f.device) return false;
      if (f.agent !== "all" && s.agent !== f.agent) return false;
      if (f.q) {
        var hay = s.name.toLowerCase();
        for (var i = 0; i < s.messages.length; i++) hay += " " + String(s.messages[i].text || s.messages[i].cmd || "").toLowerCase();
        if (hay.indexOf(f.q.toLowerCase()) === -1) return false;
      }
      return true;
    });
    if (!list.length) {
      return '<div class="empty">' + ic("compass", "2rem") + '<div class="e-title">无匹配会话</div>' +
        '<button class="btn btn-sm btn-outline" data-act="ses-clear">清除筛选</button></div>';
    }
    return list.map(sesRowHTML).join("");
  }
  function viewSessions() {
    var f = state.sesF;
    var devLabel = f.device === "all" ? "全部设备" : (SN.device(f.device) || {}).name || f.device;
    var agLabel = f.agent === "all" ? "全部 Agent" : (SN.agent(f.agent) || {}).name || f.agent;
    return '<div class="screen">' +
      headerHTML({ title: "Sinan",
        right: '<button class="icon-btn pressable" data-act="drawer-open" data-t="run" aria-label="运行中任务" style="color:var(--running)">' + ic("bolt") + "</button>" +
          '<button class="icon-btn pressable" data-act="drawer-open" data-t="audit" aria-label="审计记录">' + ic("clock") + "</button>" +
          '<button class="btn btn-sm btn-accent pressable" data-act="ses-new">' + ic("plus") + "新建</button>" }) +
      '<div class="screen-body" style="padding:0 0 16px">' +
      '<div class="filter-bar">' +
      '<button class="chip" data-act="ses-filter-dev" aria-expanded="false">' + esc(devLabel) + " " + ic("chevD") + "</button>" +
      '<button class="chip" data-act="ses-filter-agent" aria-expanded="false">' + esc(agLabel) + " " + ic("chevD") + "</button>" +
      '<div class="search">' + ic("search") + '<input type="search" placeholder="搜会话或消息" data-sesq value="' + esc(f.q) + '" aria-label="搜索会话"></div></div>' +
      '<div class="set-group" id="ses-list" style="margin-top:10px">' + sesListHTML() + "</div>" +
      "</div></div>";
  }

  /* ---- 聊天 ---- */
  function toolBadge(m) {
    if (m.state === "done") return '<span class="badge badge-ok">完成 ' + esc(m.ms || "") + "</span>";
    if (m.state === "running") return '<span class="badge badge-run"><span class="od-icon spin" style="--od-icon-size:.75rem;display:inline-flex">' + ICONS.refresh.replace("<path", "<g><path").replace("</path>", "</path></g>") + " 运行中</span>";
    if (m.state === "wait") return '<span class="badge badge-warn">等待确认</span>';
    if (m.state === "fail") return '<span class="badge badge-err">失败</span>';
    return "";
  }
  function msgHTML(m, idx) {
    if (m.t === "sys") return '<div class="msg-sys"><span>' + esc(m.text) + "</span></div>";
    if (m.t === "user") return '<div class="msg msg-user"><div class="bubble">' + esc(m.text) + "</div></div>";
    if (m.t === "agent") {
      var a = SN.agentByName(m.tag || "");
      return '<div class="msg msg-agent"><div><span class="a-tag">' + esc(m.tag || "agent") + "</span>" +
        '<div class="bubble" data-bubble="' + idx + '">' + esc(m.text) + "</div></div></div>";
    }
    if (m.t === "tool") {
      var open = m.state === "wait" ? " open" : "";
      var out = (m.cmd ? "$ " + m.cmd + "\n" : "") + (m.out || "");
      var acts = "";
      if (m.state === "wait") {
        acts = '<div class="tool-acts"><button class="btn btn-sm btn-accent" data-act="tool-confirm" data-mi="' + idx + '">确认执行</button>' +
          '<button class="btn btn-sm btn-danger" data-act="tool-reject" data-mi="' + idx + '">拒绝</button></div>';
      }
      return '<div class="tool-card' + open + '" data-mi="' + idx + '">' +
        '<button class="tool-head" data-act="tool-toggle" data-mi="' + idx + '" aria-expanded="' + (open ? "true" : "false") + '">' +
        ic("term") + '<span class="t-name">' + esc(m.name) + " · " + esc((m.cmd || "").slice(0, 40)) + "</span>" + toolBadge(m) +
        ic("chevR").replace('class="od-icon"', 'class="od-icon chev"') + "</button>" +
        '<div class="tool-body"><pre class="tool-out">' + esc(out) + "</pre>" + acts + "</div></div>";
    }
    return "";
  }
  function chatSub(s) {
    var dev = SN.device(s.device);
    var a = SN.agent(s.agent);
    var ch = s.device === "__local" ? "BYOK" : (dev ? (dev.status === "offline" ? "离线" : dev.channel) : "—");
    return (dev ? dev.name : (s.device === "__local" ? "本机" : s.device)) + " · " + (a ? a.name : s.agent) + " · " + ch;
  }
  function viewChat(s) {
    var dev = SN.device(s.device);
    var off = dev && dev.status === "offline";
    var stream = state.stream && state.stream.sesId === s.id;
    var busy = s.status === "running" || stream;
    var msgs = s.messages.map(function (m, i) { return msgHTML(m, i); }).join("");
    var chips = SN.QUICK.map(function (t) {
      return '<button class="chip pressable" data-act="quick" data-text="' + esc(t) + '">' + esc(t) + "</button>";
    }).join("");
    return '<div class="screen screen-chat">' +
      headerHTML({ back: true, title: s.name, sub: chatSub(s),
        right: '<span class="badge ' + (STATUS[s.status] || STATUS.idle).cls + '" data-chat-status>' + (STATUS[s.status] || STATUS.idle).text + "</span>" }) +
      (off ? '<div class="offline-banner">' + ic("alert") + "<span>设备离线，消息先存着</span></div>" : "") +
      '<div class="chat-body" data-transcript>' + msgs +
      '<button class="jump-btn" data-act="jump-bottom" aria-label="跳到底部" hidden>' + ic("down") + "</button>" +
      "</div>" +
      '<div class="composer"><div class="composer-chips">' + chips + "</div>" +
      '<div class="composer-row"><textarea data-composer rows="1" placeholder="' + (off ? "离线中，发不了" : "输入指令，Enter 发送") + '"' + (off ? " disabled" : "") + ' aria-label="消息输入"></textarea>' +
      '<button class="send-btn' + (busy ? " stop" : "") + '" data-act="' + (busy ? "stop" : "send") + '" data-ses="' + esc(s.id) + '" aria-label="' + (busy ? "停止" : "发送") + '" ' + (off ? "disabled" : "") + ">" +
      (busy ? ic("stop") : ic("send")) + "</button></div></div>" +
      "</div>";
  }
  function bindChatScroll(body) {
    var btn = q(".jump-btn", body);
    body.addEventListener("scroll", function () {
      var far = body.scrollTop + body.clientHeight < body.scrollHeight - 160;
      if (far) btn.removeAttribute("hidden"); else btn.setAttribute("hidden", "");
    }, { passive: true });
  }

  /* ================= 设置 Tab ================= */
  function vaultRow(id, icon, title, help, count) {
    return '<button class="set-row" data-act="vault-open" data-v="' + id + '">' + ic(icon) +
      '<span class="set-main"><span class="set-title">' + title + "</span>" +
      (help ? '<span class="set-help">' + help + "</span>" : "") + "</span>" +
      '<span class="set-side mono xs">' + count + "</span>" + ic("chevR") + "</button>";
  }
  function sheetHosts() {
    return SN.DEVICES.map(function (d) {
      var cls = CH[d.channel] || "badge-off";
      return '<button class="vrow" data-act="host-edit" data-id="' + esc(d.id) + '">' +
        '<span class="dav dav-' + (DAV[d.channel] || "off") + ' dav-sm">' + esc(d.name.charAt(0).toUpperCase()) + "</span>" +
        '<span class="v-main"><span class="v-name mono">' + esc(d.name) + '</span><span class="v-meta">' + esc(d.user) + "@" + esc(d.ip) + ":" + esc(d.port) + " · " + esc(d.keyId) + "</span></span>" +
        '<span class="badge ' + cls + '">' + esc(CH_LABEL[d.channel] || d.channel) + "</span>" +
        ic("chevR", "1rem") + "</button>";
    }).join("");
  }
  function vaultKeychainHTML() {
    var rows = SN.KEYCHAIN.map(function (k, i) {
      return '<div class="vrow" style="cursor:default"><span class="v-main"><span class="v-name mono">' + esc(k.name) + '</span><span class="v-meta">' + esc(k.fp) + " · 加入于 " + esc(k.added) + "</span></span>" +
        '<span class="badge badge-neutral">' + esc(k.type) + '</span><button class="icon-btn pressable" data-act="kc-del" data-i="' + i + '" aria-label="删除密钥">' + ic("trash") + "</button></div>";
    }).join("");
    return rows || vaultEmpty("暂无密钥，点击右上角添加");
  }
  function vaultPFHTML() {
    var cls = { Local: "badge-ok", Remote: "badge-run", Dynamic: "badge-warn" };
    var rows = SN.PF_RULES.map(function (r, i) {
      return '<div class="vrow" style="cursor:default"><span class="badge ' + (cls[r.kind] || "badge-neutral") + '">' + esc(r.kind) + '</span><span class="v-main"><span class="v-name">' + esc(r.name) + '</span><span class="v-meta">' + esc(r.map) + " · " + esc(r.via) + '</span></span><button class="icon-btn pressable" data-act="pf-del" data-i="' + i + '" aria-label="删除规则">' + ic("trash") + "</button></div>";
    }).join("");
    return rows || vaultEmpty("暂无转发规则，点击右上角添加");
  }
  function vaultSnippetsHTML() {
    var rows = SN.SNIPPETS.map(function (s, i) {
      return '<div class="vrow" style="cursor:default"><span class="v-main"><span class="v-name">' + esc(s.name) + '</span><span class="v-meta">' + esc(s.cmd) + '</span></span><button class="icon-btn pressable" data-act="sn-del" data-i="' + i + '" aria-label="删除片段">' + ic("trash") + "</button></div>";
    }).join("");
    return rows || vaultEmpty("暂无内容，点击右上角添加");
  }
  function vaultKnownHTML() {
    var rows = SN.KNOWN_HOSTS.map(function (k, i) {
      return '<div class="vrow" style="cursor:default"><span class="v-main"><span class="v-name mono">' + esc(k.addr) + '</span><span class="v-meta">' + esc(k.fp) + '</span></span><button class="icon-btn pressable" data-act="kn-del" data-i="' + i + '" aria-label="删除记录">' + ic("trash") + "</button></div>";
    }).join("");
    return rows || vaultEmpty("暂无内容，点击右上角添加");
  }
  function sheetLogs() {
    var rows = SN.CONN_LOGS.map(function (l) {
      return '<div><span class="term-dim">[' + esc(l.t) + ']</span> ' + esc(l.line) + "</div>";
    }).join("");
    return '<div class="log-box">' + (rows || "日志为空") + "</div>";
  }
  function vaultEmpty(text) {
    return '<div class="empty" style="padding:28px">' + ic("folder", "1.6rem") + '<div class="e-hint">' + esc(text) + "</div></div>";
  }
  function vaultNote(id) {
    if (id === "hosts") return '<div class="set-note" style="padding:12px 2px 2px">点击主机编辑地址、端口与密钥；右上角添加新主机。</div>';
    if (id === "pf") return '<div class="set-note" style="padding:12px 2px 2px">Local：本地端口 → 远处服务；Remote：把内网服务暴露出去；Dynamic：SOCKS5 代理。</div>';
    if (id === "known") return '<div class="set-note" style="padding:12px 2px 2px">正常使用中核对指纹后会自动加入，这里也可以手动维护。</div>';
    return "";
  }
  function viewVault(id) {
    var addable = id !== "logs";
    var right = addable
      ? '<button class="icon-btn pressable" data-variant="accent" data-act="vault-add" data-v="' + esc(id) + '" aria-label="添加">' + ic("plus") + "</button>"
      : '<button class="icon-btn pressable" data-act="logs-clear" aria-label="清空日志">' + ic("trash") + "</button>";
    return '<div class="screen">' +
      headerHTML({ back: true, title: VAULT_TITLES[id] || id, right: right }) +
      '<div class="screen-body" style="padding:4px 16px 16px">' +
      '<div class="set-group" style="padding:4px 16px 12px">' +
      (id === "hosts" ? sheetHosts() : id === "keychain" ? vaultKeychainHTML() : id === "pf" ? vaultPFHTML() : id === "snippets" ? vaultSnippetsHTML() : id === "known" ? vaultKnownHTML() : sheetLogs()) +
      "</div>" + vaultNote(id) +
      "</div></div>";
  }
  function mockFp() {
    var h = "0123456789ABCDEF";
    var s = "SHA256:";
    for (var i = 0; i < 6; i++) {
      s += h[Math.floor(Math.random() * 16)] + h[Math.floor(Math.random() * 16)];
      if (i < 5) s += ":";
    }
    return s;
  }
  function fieldInvalid(sel, msg) {
    var f = q(sel);
    f.classList.add("invalid");
    var err = q(".field-err", f);
    if (err && msg) err.textContent = msg;
  }
  function pwFail(msg) {
    q("[data-pw-field]").classList.add("invalid");
    q("[data-pw-err]").textContent = msg;
  }
  function vaultAddDialog(id) {
    if (id === "hosts") {
      var keyOpts = SN.KEYCHAIN.map(function (k) {
        return '<option value="' + esc(k.name) + '">' + esc(k.name) + "</option>";
      }).join("");
      openDialog({
        title: "手动添加主机",
        body: '<div class="field" data-va-field><label class="field-label" for="ha-name">主机名</label><input class="input input-mono" id="ha-name" placeholder="例如：vps-backup-07">' +
          '<span class="field-err">必填，不能重名</span></div>' +
          '<div class="od-row" style="--od-gap:8px"><div class="field od-fill" style="min-width:0"><label class="field-label" for="ha-addr">地址</label><input class="input input-mono" id="ha-addr" placeholder="IP 或域名"></div>' +
          '<div class="field od-fill" style="min-width:0"><label class="field-label" for="ha-port">端口</label><input class="input input-mono" id="ha-port" value="22" inputmode="numeric"></div></div>' +
          '<div class="field"><label class="field-label" for="ha-user">用户名</label><input class="input input-mono" id="ha-user" placeholder="root"></div>' +
          '<div class="field"><label class="field-label" for="ha-key">密钥</label><select class="input input-mono" id="ha-key">' + keyOpts + "</select></div>",
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "添加", cls: "btn-accent", act: "host-add" }]
      });
      q("#ha-name").focus();
      return;
    }
    if (id === "keychain") {
      var tOpts = ["Ed25519", "RSA 4096", "ECDSA P-256"].map(function (t) {
        return '<option value="' + t + '">' + t + "</option>";
      }).join("");
      openDialog({
        title: "添加密钥",
        body: '<div class="field" data-va-field><label class="field-label" for="kc-name">名称</label><input class="input input-mono" id="kc-name" placeholder="例如：vps-ed25519">' +
          '<span class="field-err">必填，不能重名</span></div>' +
          '<div class="field"><label class="field-label" for="kc-type">类型</label><select class="input" id="kc-type">' + tOpts + "</select></div>" +
          '<div class="set-note" style="padding:10px 2px 2px">演示里指纹是随机编的</div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "添加", cls: "btn-accent", act: "kc-add" }]
      });
      q("#kc-name").focus();
      return;
    }
    if (id === "pf") {
      var kinds = ["Local", "Remote", "Dynamic"].map(function (k) {
        return '<option value="' + k + '">' + k + "</option>";
      }).join("");
      openDialog({
        title: "添加转发规则",
        body: '<div class="od-row" style="--od-gap:8px"><div class="field" style="width:110px"><label class="field-label" for="pf-kind">类型</label><select class="input" id="pf-kind">' + kinds + "</select></div>" +
          '<div class="field od-fill" data-va-field style="min-width:0"><label class="field-label" for="pf-name">名称</label><input class="input" id="pf-name" placeholder="规则名"><span class="field-err">名称和映射都要填</span></div></div>' +
          '<div class="field"><label class="field-label" for="pf-map">映射</label><input class="input input-mono" id="pf-map" placeholder="127.0.0.1:8080 → 10.8.0.34:5000"></div>' +
          '<div class="field"><label class="field-label" for="pf-via">经哪台设备</label><input class="input input-mono" id="pf-via" value="经 desk-win-01"></div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "添加", cls: "btn-accent", act: "pf-add" }]
      });
      q("#pf-name").focus();
      return;
    }
    if (id === "snippets") {
      openDialog({
        title: "添加片段",
        body: '<div class="field" data-va-field><label class="field-label" for="sn-name">名称</label><input class="input" id="sn-name" placeholder="例如：清缓存"><span class="field-err">都要填</span></div>' +
          '<div class="field"><label class="field-label" for="sn-cmd">命令</label><textarea class="input input-mono" id="sn-cmd" rows="2" placeholder="docker system prune -af"></textarea></div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "添加", cls: "btn-accent", act: "sn-add" }]
      });
      q("#sn-name").focus();
      return;
    }
    if (id === "known") {
      openDialog({
        title: "添加已知主机",
        body: '<div class="field" data-va-field><label class="field-label" for="kn-addr">地址</label><input class="input input-mono" id="kn-addr" placeholder="host 或 IP"><span class="field-err">地址必填</span></div>' +
          '<div class="field"><label class="field-label" for="kn-fp">指纹（留空自动生成）</label><input class="input input-mono" id="kn-fp" placeholder="SHA256:…"></div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "添加", cls: "btn-accent", act: "kn-add" }]
      });
      q("#kn-addr").focus();
    }
  }
  function chipGroup(act, items, cur) {
    return items.map(function (it) {
      return '<button class="chip" data-act="' + act + '" data-v="' + it[0] + '" aria-pressed="' + (cur === it[0]) + '">' + it[1] + "</button>";
    }).join("");
  }
  function prefsHelpText() {
    var p = prefs();
    var t = { system: "跟随系统", dark: "黑夜", light: "白天" }[p.theme || "system"];
    var f = { s: "小字号", m: "标准字号", l: "大字号" }[p.font || "m"];
    var d = { cozy: "舒适", compact: "紧凑" }[p.density || "cozy"];
    return t + " · " + f + " · " + d + (p.memFilters ? " · 记住筛选" : "");
  }
  function refreshPrefsHelp() {
    var el = q("[data-prefs-help]");
    if (el) el.textContent = prefsHelpText();
  }
  function prefsSheetHTML() {
    var theme = prefs().theme || "system";
    var font = prefs().font || "m";
    var density = prefs().density || "cozy";
    var mem = !!(prefs().memFilters);
    return '<div class="set-group">' +
      '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">显示主题</span><span class="set-help">跟随系统会自动切换明暗</span></span>' +
      '<span class="od-cluster" style="--od-gap:6px;justify-content:flex-end">' + chipGroup("set-theme", [["system", "跟随系统"], ["dark", "黑夜"], ["light", "白天"]], theme) + "</span></div>" +
      '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">字体大小</span></span>' +
      '<span class="od-cluster" style="--od-gap:6px;justify-content:flex-end">' + chipGroup("set-font", [["s", "小"], ["m", "标准"], ["l", "大"]], font) + "</span></div>" +
      '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">列表密度</span></span>' +
      '<span class="od-cluster" style="--od-gap:6px;justify-content:flex-end">' + chipGroup("set-density", [["cozy", "舒适"], ["compact", "紧凑"]], density) + "</span></div>" +
      '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">记住筛选</span></span>' +
      '<span class="switch"><input type="checkbox" data-switch="mem" aria-label="记住筛选"' + (mem ? " checked" : "") + '><span class="track"></span><span class="knob"></span></span></div></div>';
  }
  function viewSettings() {
    var S = state.settings;
    var byok = S.byok, ts = S.tailscale;
    var chanGroups = [
      { key: "LAN",       cap: "局域网 · 同网直连" },
      { key: "公网",      cap: "公网 HTTPS · 已验证的手机通路" },
      { key: "Tailscale", cap: "Tailscale · 虚拟内网", toggle: true },
      { key: "SSH",       cap: "SSH · 人工登录兜底", always: true },
      { key: "Relay",     cap: "中继 Relay · NAT 后的最后一条路" },
      { key: "离线",      cap: "离线" }
    ];
    var tsRow =
      '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">启用 Tailscale</span><span class="set-help" data-ts-help>' + (ts.enabled ? esc(ts.status) : "未启用") + "</span></span>" +
      '<span class="switch"><input type="checkbox" data-switch="ts" aria-label="启用 Tailscale"' + (ts.enabled ? " checked" : "") + '><span class="track"></span><span class="knob"></span></span></div>';
    var sections = chanGroups.filter(function (g) {
      if (g.always || g.toggle) return true;
      return SN.DEVICES.some(function (d) { return d.channel === g.key; });
    }).map(function (g) {
      var rows = SN.DEVICES.filter(function (d) { return d.channel === g.key; }).map(function (d) {
        var ok = d.status === "online";
        var meta = ok
          ? "出站连接 hub · " + d.latency + "ms"
          : (d.manual ? esc(d.user) + "@" + esc(d.ip) + ":" + esc(d.port) + " · 兜底通道" : "下一步：检查设备网络后重连");
        var mark = ok
          ? '<span class="mono xs" style="color:var(--ok)">通</span>'
          : (d.manual
            ? '<span class="mono xs" style="color:var(--fg-3)">未连</span>'
            : '<span class="mono xs" style="color:var(--err)">不通</span>');
        return '<div class="tun-row"><span class="v-main"><span class="v-name mono">' + esc(d.name) + '</span><span class="v-meta mono">' + meta + '</span></span>' + mark + "</div>";
      }).join("");
      var hint = "";
      if (g.key === "SSH" && !SN.DEVICES.some(function (d) { return d.channel === "SSH"; })) {
        hint = '<div class="set-note" style="padding:6px 0 2px">没有仅 SSH 的主机；到 Value 主机页右上角手动加一台。</div>';
      }
      return '<div class="set-cap">' + g.cap + "</div>" +
        '<div class="set-group" style="padding:4px 16px 8px">' + (g.toggle ? tsRow : "") + rows + hint + "</div>";
    }).join("");
    return '<div class="screen">' +
      headerHTML({ title: "设置" }) +
      '<div class="screen-body" style="padding:4px 16px 16px">' +

      '<div class="set-cap">Value · 主机与连接</div><div class="set-group">' +
      vaultRow("hosts", "chip", "主机 Hosts", "地址、端口、用户与密钥", SN.DEVICES.length) +
      vaultRow("keychain", "key", "密钥", "", SN.KEYCHAIN.length) +
      vaultRow("pf", "pf", "端口转发", "", SN.PF_RULES.length) +
      vaultRow("snippets", "term", "Snippets", "", SN.SNIPPETS.length) +
      vaultRow("known", "shield", "Known Hosts", "", SN.KNOWN_HOSTS.length) +
      vaultRow("logs", "pulse", "日志", "", SN.CONN_LOGS.length) +
      "</div>" +

      '<div class="set-cap">连接与穿透</div>' + sections +
      '<div class="set-note" style="padding:10px 4px 2px">agent 自动挑最快的路上 hub；SSH 留给人登录救急，不走业务</div>' +

      '<div class="set-cap">独立模式（BYOK）</div><div class="set-group">' +
      '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">启用独立模式</span><span class="set-help">使用自己的 API Key 对话，仅保存在本机</span></span>' +
      '<span class="switch"><input type="checkbox" data-switch="byok" aria-label="启用独立模式"' + (byok.enabled ? " checked" : "") + '><span class="track"></span><span class="knob"></span></span></div>' +
      '<button class="set-row' + (byok.enabled ? "" : " dim") + '" data-byok-extra data-act="byok-detail"' + (byok.enabled ? "" : " disabled") + '><span class="set-main"><span class="set-title">供应商与模型</span><span class="set-help" data-byok-provider-label>' + esc(byok.provider) + " · " + esc(byok.model) + "</span></span>" + ic("chevR") + "</button>" +
      (byok.enabled ? '<button class="set-row" data-act="byok-chat">' + ic("compass") + '<span class="set-main"><span class="set-title">进入独立对话</span><span class="set-help">与 ' + esc(byok.provider) + " · " + esc(byok.model) + ' 对话</span></span>' + ic("chevR") + "</button>" : "") +
      "</div>" +

      '<div class="set-cap">外观与交互</div><div class="set-group">' +
      '<button class="set-row" data-act="prefs-open">' + ic("gear") +
      '<span class="set-main"><span class="set-title">主题 / 字号 / 密度</span><span class="set-help" data-prefs-help>' + prefsHelpText() + "</span></span>" + ic("chevR") + "</button></div>" +

      '<div class="set-cap">安全与审计</div><div class="set-group">' +
      '<button class="set-row" data-act="audit-open"><span class="set-main"><span class="set-title">最近审计</span><span class="set-help">设备操作、执行与令牌变更</span></span>' + ic("chevR") + "</button>" +
      '<button class="set-row" data-act="sess-mgmt"><span class="set-main"><span class="set-title">活跃会话</span><span class="set-help">查看并结束运行中的会话</span></span>' +
      '<span class="set-side mono xs">' + SN.SESSIONS.filter(function (s) { return s.status === "running"; }).length + "</span>" + ic("chevR") + "</button>" +
      '<button class="set-row" data-act="pwd-open"><span class="set-main"><span class="set-title">修改管理密码</span></span>' + ic("chevR") + "</button>" +
      '<button class="set-row" data-act="demo-reset"><span class="set-main"><span class="set-title">重置演示数据</span><span class="set-help">恢复初始演示数据</span></span>' + ic("chevR") + "</button>" +
      '<div class="set-row" style="cursor:default"><span class="set-main"><span class="set-title">关于</span><span class="set-help">版本 0.3.1 · 演示数据，接口未接入</span></span></div>' +
      "</div></div></div>";
  }
  function viewAudit() {
    var list = SN.AUDIT.map(function (a) {
      return '<div class="audit-item"><span class="a-time">' + esc(a.t) + '</span><span class="a-body"><span class="a-act">' + esc(a.act) +
        '</span><span class="a-dev">' + esc(a.dev) + '</span></span><span class="a-res">' + resIC(a.res) + "</span></div>";
    }).join("");
    return '<div class="screen">' +
      headerHTML({ back: true, title: "最近审计", sub: "共 " + SN.AUDIT.length + " 条记录" }) +
      '<div class="screen-body" style="padding:4px 16px 16px"><div class="card">' + list + "</div></div></div>";
  }
  function resIC(res) {
    if (res === "ok") return '<span class="badge badge-ok">正常</span>';
    if (res === "warn") return '<span class="badge badge-warn">警告</span>';
    return '<span class="badge badge-err">异常</span>';
  }

  /* ---------------- 遮罩层引擎 ---------------- */
  function topLayer() { return state.layers[state.layers.length - 1] || null; }
  function openLayer(kind, html, opener) {
    var layer = document.createElement("div");
    layer.className = "layer" + (kind === "dialog" ? " dialog-wrap" : "");
    if (kind === "dialog") layer.classList.add("layer");
    layer.innerHTML = (kind === "dialog" ? "" : "") +
      '<button class="scrim" aria-label="关闭"></button>' + html;
    phoneScreen.appendChild(layer);
    state.layers.push(layer);
    layer._opener = opener || (document.activeElement && document.activeElement.closest("[data-act]"));
    var focusable = q(".sheet-head .icon-btn, .dialog .btn-accent, .dialog input, .menu-item, .sheet .btn-accent", layer);
    if (focusable) setTimeout(function () { focusable.focus(); }, 60);
    return layer;
  }
  function closeLayer(layer) {
    if (!layer) return;
    layer.classList.add("closing");
    setTimeout(function () {
      if (layer.parentNode) layer.parentNode.removeChild(layer);
      var i = state.layers.indexOf(layer);
      if (i > -1) state.layers.splice(i, 1);
      var op = layer._opener;
      if (op && op.isConnected) op.focus();
    }, 240);
  }
  function closeAllLayers() {
    qa(".layer", phoneScreen).forEach(function (l) {
      if (l.parentNode) l.parentNode.removeChild(l);
    });
    state.layers = [];
  }
  function openSheet(title, bodyHTML, opener, flat) {
    return openLayer("sheet",
      '<div class="sheet" role="dialog" aria-label="' + esc(title) + '"><div class="sheet-head"><h2 class="sh-title">' + esc(title) +
      '</h2><button class="icon-btn pressable" data-act="layer-close" aria-label="关闭">' + ic("close") + "</button></div>" +
      '<div class="sheet-body' + (flat ? " flat" : "") + '">' + bodyHTML + "</div></div>", opener);
  }
  function openDialog(opt) {
    var acts = (opt.actions || []).map(function (a) {
      return '<button class="btn ' + (a.cls || "btn-outline") + '" data-act="' + a.act + '"' + dataAttrsHTML(a) + ">" + esc(a.label) + "</button>";
    }).join("");
    return openLayer("dialog",
      '<div class="dialog" role="dialog" aria-label="' + esc(opt.title) + '"><h3>' + esc(opt.title) + "</h3>" +
      (opt.text ? '<p class="d-text">' + opt.text + "</p>" : "") + (opt.body || "") +
      '<div class="d-acts">' + acts + "</div></div>");
  }

  /* ---------------- 抽屉：运行中 / 审计 ---------------- */
  function drawerBodyHTML() {
    if (state.drawerTab === "run") {
      var runs = SN.SESSIONS.filter(function (s) { return s.status === "running" || s.status === "waiting"; });
      if (!runs.length) return '<div class="empty" style="padding:24px">' + ic("bolt", "1.6rem") + '<div class="e-title">暂无运行中的任务</div></div>';
      return runs.map(function (s) {
        var dev = SN.device(s.device), a = SN.agent(s.agent);
        return '<div class="mini-run"><span class="m-main"><span class="m-name">' + esc(s.name) + "</span>" +
          '<span class="m-meta">' + esc(dev ? dev.name : s.device) + " · " + esc(a ? a.name : s.agent) + " · " + (STATUS[s.status] || STATUS.idle).text + "</span></span>" +
          '<button class="btn btn-sm btn-danger pressable" data-act="drawer-stop" data-id="' + esc(s.id) + '">停止</button></div>';
      }).join("");
    }
    return SN.AUDIT.map(function (a) {
      return '<div class="audit-item"><span class="a-time">' + esc(a.t) + '</span><span class="a-body"><span class="a-act">' + esc(a.act) +
        '</span><span class="a-dev">' + esc(a.dev) + '</span></span><span class="a-res">' + resIC(a.res) + "</span></div>";
    }).join("");
  }
  function openDrawer(tab, opener) {
    state.drawerTab = tab;
    var running = SN.SESSIONS.filter(function (s) { return s.status === "running"; }).length;
    var body = '<div class="drawer-tabs" role="tablist">' +
      '<button role="tab" data-act="drawer-tab" data-t="run" aria-selected="' + (tab === "run") + '">运行中（' + running + "）</button>" +
      '<button role="tab" data-act="drawer-tab" data-t="audit" aria-selected="' + (tab === "audit") + '">审计</button></div>' +
      '<div data-drawer-body style="margin-top:8px">' + drawerBodyHTML() + "</div>";
    openSheet("后台任务", body, opener);
  }

  /* ---------------- 菜单 ---------------- */
  function openMenuSheet(title, items, opener) {
    var html = items.map(function (it) {
      var attrs = "";
      if (it.dataAttrs) {
        attrs = Object.keys(it.dataAttrs).map(function (k) {
          return " data-" + k + '="' + esc(it.dataAttrs[k]) + '"';
        }).join("");
      } else if (it.v !== undefined) {
        attrs = ' data-v="' + esc(it.v) + '"';
      }
      return '<button class="menu-item' + (it.danger ? " danger" : "") + '" data-act="' + it.act + '"' + attrs +
        (it.selected ? ' aria-selected="true"' : "") + ">" + ic("check", "1.125rem").replace('class="od-icon"', 'class="od-icon mi-check"') +
        '<span class="mi-label">' + esc(it.label) + (it.sub ? ' <span class="mi-sub">' + esc(it.sub) + "</span>" : "") + "</span></button>";
    }).join("");
    return openSheet(title, html, opener, true);
  }

  /* ---------------- 流式回复引擎 ---------------- */
  function transcriptEl() { return q("[data-transcript]", appMain); }
  function chatSession() {
    var r = state.route;
    return r.tab === "sinan" && r.name === "chat" ? SN.session(r.id) : null;
  }
  function setChatStatus(s) {
    var st = STATUS[s.status] || STATUS.idle;
    var b = q("[data-chat-status]", appMain);
    b.className = "badge " + st.cls;
    b.textContent = st.text;
    q(".app-header .h-sub", appMain).textContent = chatSub(s);
    setComposer(s, !!(state.stream && state.stream.sesId === s.id));
  }
  function setComposer(s, streaming) {
    var dev = s ? SN.device(s.device) : null;
    var off = dev && dev.status === "offline";
    var busy = streaming || (s && s.status === "running");
    var btn = q(".send-btn", appMain);
    btn.className = "send-btn" + (busy ? " stop" : "");
    btn.setAttribute("data-act", busy ? "stop" : "send");
    btn.setAttribute("aria-label", busy ? "停止" : "发送");
    btn.innerHTML = busy ? ic("stop") : ic("send");
    if (!off) q("[data-composer]", appMain).placeholder = "输入指令，Enter 发送";
  }
  function showTyping() {
    var tr = transcriptEl();
    removeTyping();
    var d = document.createElement("div");
    d.className = "msg msg-agent";
    d.setAttribute("data-typing", "");
    d.innerHTML = '<div class="typing"><i></i><i></i><i></i></div>';
    tr.insertBefore(d, q(".jump-btn", tr));
    pinScroll();
  }
  function removeTyping() {
    qa("[data-typing]", appMain).forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
  }
  function pinScroll() {
    var tr = transcriptEl();
    if (!tr) return;
    if (tr.scrollTop + tr.clientHeight > tr.scrollHeight - 220) tr.scrollTop = tr.scrollHeight;
  }
  function appendSys(text) {
    chatSession().messages.push({ t: "sys", text: text });
    var tr = transcriptEl();
    var d = document.createElement("div");
    d.className = "msg-sys";
    d.innerHTML = "<span>" + esc(text) + "</span>";
    tr.insertBefore(d, q(".jump-btn", tr));
    pinScroll();
  }
  function appendAgentStream(text, done) {
    var s = chatSession();
    var tr = transcriptEl();
    removeTyping();
    var jb = q(".jump-btn", tr);
    var w = document.createElement("div");
    w.className = "msg msg-agent";
    w.innerHTML = "<div><span class='a-tag'>" + esc(done.tag || "agent") + "</span><div class='bubble'><span data-type></span><span class='cursor'></span></div></div>";
    tr.insertBefore(w, jb);
    var target = q("[data-type]", w);
    var cur = q(".cursor", w);
    var i = 0;
    var stream = state.stream;
    function tick() {
      if (!state.stream || state.stream !== stream || stream.cancelled) return;
      var step = 1 + Math.floor(Math.random() * 2);
      i = Math.min(text.length, i + step);
      target.textContent = text.slice(0, i);
      pinScroll();
      if (i >= text.length) {
        cur.remove();
        if (s) { s.messages.push({ t: "agent", tag: done.tag, text: text }); }
        nextStep();
      } else {
        stream.timers.push(setTimeout(tick, 18));
      }
    }
    stream.timers.push(setTimeout(tick, 60));
  }
  function appendToolCard(tool) {
    var s = chatSession();
    var tr = transcriptEl();
    var idx = s.messages.length;
    s.messages.push({ t: "tool", name: tool.name, cmd: tool.cmd, state: "running", ms: "", out: "" });
    var d = document.createElement("div");
    d.innerHTML = msgHTML({ t: "tool", name: tool.name, cmd: tool.cmd, state: "running", ms: "", out: "" }, idx);
    tr.insertBefore(d.firstChild, q(".jump-btn", tr));
    pinScroll();
    return idx;
  }
  function finishToolCard(idx, ms, out, fail) {
    var m = chatSession().messages[idx];
    m.state = fail ? "fail" : "done";
    m.ms = ms;
    m.out = out;
    var card = q('.tool-card[data-mi="' + idx + '"]', appMain);
    var badge = q(".badge", q(".tool-head", card));
    badge.className = "badge " + (fail ? "badge-err" : "badge-ok");
    badge.textContent = fail ? "失败" : "完成 " + ms;
    q(".tool-out", card).textContent = (m.cmd ? "$ " + m.cmd + "\n" : "") + (out || "");
  }
  function pickScript(text) {
    for (var i = 0; i < SN.REPLY_SCRIPTS.length; i++) {
      if (SN.REPLY_SCRIPTS[i].match.test(text)) return SN.REPLY_SCRIPTS[i].steps;
    }
    return SN.DEFAULT_REPLY.steps;
  }
  function nextStep() {
    var stream = state.stream;
    if (!stream || stream.cancelled) return;
    if (stream.i >= stream.steps.length) { endStream(); return; }
    var step = stream.steps[stream.i++];
    var s = chatSession();
    stream.timers.push(setTimeout(function () {
      if (!state.stream || state.stream.cancelled) return;
      if (step.agent) {
        appendAgentStream(step.agent, { tag: stream.tag });
      } else if (step.tool) {
        var idx = appendToolCard(step.tool);
        stream.timers.push(setTimeout(function () {
          if (!state.stream || state.stream.cancelled) return;
          finishToolCard(idx, step.tool.ms, step.tool.out);
          nextStep();
        }, 900 + Math.min(2200, (step.tool.out || "").length * 8)));
      }
    }, 420));
  }
  function startStream(sesId, userText) {
    var s = SN.session(sesId);
    if (!s) return;
    var a = SN.agent(s.agent);
    state.stream = { sesId: sesId, steps: pickScript(userText), i: 0, tag: a ? a.name : "agent", timers: [], cancelled: false };
    s.status = "running";
    s.updated = "刚刚";
    setChatStatus(s);
    showTyping();
    nextStep();
  }
  function endStream() {
    var s = chatSession();
    state.stream = null;
    removeTyping();
    if (s && s.status === "running") { s.status = "idle"; s.updated = "刚刚"; }
    setChatStatus(s);
  }
  function stopStream(silent) {
    var st = state.stream;
    var s = chatSession() || (st ? SN.session(st.sesId) : null);
    if (st) { st.timers.forEach(clearTimeout); st.cancelled = true; }
    state.stream = null;
    removeTyping();
    if (!silent && s) {
      s.status = "stopped";
      s.updated = "刚刚";
      s.messages.forEach(function (m) { if (m.t === "tool" && m.state === "running") { m.state = "fail"; m.out = "已手动停止"; } });
      appendSys("已手动停止");
      var tr = transcriptEl();
      qa(".tool-card[data-mi]", tr).forEach(function (card) {
        var mi = +card.getAttribute("data-mi");
        var m = s.messages[mi];
        if (m && m.state === "fail" && m.out === "已手动停止") {
          var badge = q(".badge", q(".tool-head", card));
          badge.className = "badge badge-err";
          badge.textContent = "失败";
          q(".tool-out", card).textContent = (m.cmd ? "$ " + m.cmd + "\n" : "") + "已手动停止";
        }
      });
      toast("已停止");
    }
    if (s) setChatStatus(s);
  }
  function sendCurrent() {
    var s = chatSession();
    var ta = q("[data-composer]", appMain);
    var text = ta.value.trim();
    if (!text) return;
    if (state.stream && state.stream.sesId === s.id) return;
    if (SN.device(s.device) && SN.device(s.device).status === "offline") { toast("设备离线，无法发送", "err"); return; }
    s.messages.push({ t: "user", text: text });
    s.updated = "刚刚";
    var tr = transcriptEl();
    var d = document.createElement("div");
    d.className = "msg msg-user";
    d.innerHTML = '<div class="bubble">' + esc(text) + "</div>";
    tr.insertBefore(d, q(".jump-btn", tr));
    ta.value = "";
    ta.style.height = "auto";
    pinScroll();
    startStream(s.id, text);
  }

  /* 弹窗内容 */
  function byId(id) { return document.getElementById(id); }
  function cwdOptions(devId, sel) {
    var d = SN.device(devId);
    var list = (d && d.workdirs) || [];
    return list.map(function (p) {
      return '<option value="' + esc(p) + '"' + (p === sel ? " selected" : "") + ">" + esc(p) + "</option>";
    }).join("");
  }
  function newSessionDialog(opener, prefDev) {
    var devs = SN.DEVICES.filter(function (d) { return d.status === "online"; });
    if (!devs.length) { toast("没有在线设备", "err"); return; }
    var first = prefDev && SN.device(prefDev) && SN.device(prefDev).status === "online" ? prefDev : devs[0].id;
    var opts = devs.map(function (d) {
      return '<option value="' + esc(d.id) + '"' + (d.id === first ? " selected" : "") + ">" + esc(d.name) + "</option>";
    }).join("");
    var agOpts = SN.AGENTS.filter(function (a) { return a.id !== "byok"; }).map(function (a) {
      return '<option value="' + esc(a.id) + '">' + esc(a.name) + "</option>";
    }).join("");
    openDialog({
      title: "新建 Session",
      body: '<div class="field"><label class="field-label" for="ns-dev">目标设备</label><select class="input" id="ns-dev">' + opts + "</select></div>" +
        '<div class="field"><label class="field-label" for="ns-cwd">工作路径</label><select class="input input-mono" id="ns-cwd">' + cwdOptions(first) + "</select></div>" +
        '<div class="field"><label class="field-label" for="ns-agent">Agent</label><select class="input" id="ns-agent">' + agOpts + "</select></div>" +
        '<div class="field" data-ns-field><label class="field-label" for="ns-task">初始任务</label>' +
        '<textarea class="input" id="ns-task" rows="2" placeholder="要做的事，一句话"></textarea>' +
        '<span class="field-err">请填写任务内容</span></div>',
      actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "创建并开始", cls: "btn-accent", act: "ses-create" }]
    });
    q("#ns-task").focus();
  }
  function confirmDialog(opt) {
    openDialog({
      title: opt.title,
      text: opt.text,
      actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: opt.okLabel, cls: opt.okCls || "btn-accent", act: opt.okAct, dataAttrs: opt.dataAttrs }]
    });
  }
  /* 把附加参数序列化成 data-* 属性，交给全局委托分发 */
  function dataAttrsHTML(a) {
    if (!a || !a.dataAttrs) return "";
    return Object.keys(a.dataAttrs).map(function (k) {
      return " data-" + k + '="' + esc(a.dataAttrs[k]) + '"';
    }).join("");
  }

  /* ---------------- 事件动作表 ---------------- */
  var ACT = {
    "tab": function (el) { go(el.dataset.tab); },
    "back": function () { back(); },
    "layer-close": function () { closeLayer(topLayer()); },

    /* 设备 */
    "add-open": function () { clearTimeout(state.pairTimer); state.pairTimer = null; state.pairDone = false; state.pairArmed = false; go("devices", "add"); },
    "dev-channel-menu": function (el) {
      var items = [{ act: "dev-channel-set", v: "all", label: "全部通道", selected: state.devChannel === "all" }];
      devChannels().forEach(function (c) {
        var n = SN.DEVICES.filter(function (d) { return d.channel === c; }).length;
        items.push({ act: "dev-channel-set", v: c, label: CH_LABEL[c] || c, sub: n + " 台", selected: state.devChannel === c });
      });
      openMenuSheet("按连接方式筛选", items, el);
    },
    "dev-channel-set": function (el) {
      state.devChannel = el.dataset.v;
      saveFilters();
      closeLayer(topLayer());
      render();
    },
    "dev-clear": function () {
      state.devChannel = "all";
      saveFilters();
      render();
    },
    "dev-open": function (el) { go("devices", "term", el.dataset.id); },
    "dev-term": function (el) { go("devices", "term", el.dataset.id || state.route.id); },
    "offline-retry": function (el) {
      el.innerHTML = '<span class="spin" style="display:inline-flex">' + ic("refresh", ".875rem") + "</span> 重试中";
      setTimeout(function () {
        toast("设备仍离线，请稍后重试", "err");
      }, 1300);
    },
    "agent-session": function (el) {
      var d = SN.device(el.dataset.dev);
      var a = SN.agentByName(el.dataset.agent);
      if (d.status === "offline") { toast("设备离线", "err"); return; }
      openDialog({
        title: "发起新会话",
        text: "在 " + d.name + " 上跑 " + el.dataset.agent,
        body: '<div class="field"><label class="field-label" for="ag-cwd">工作路径</label><select class="input input-mono" id="ag-cwd">' + cwdOptions(dev) + "</select></div>" +
          '<div class="field" data-ns-field><label class="field-label" for="ag-task">任务</label>' +
          '<textarea class="input" id="ag-task" rows="2" placeholder="要做的事，一句话"></textarea>' +
          '<span class="field-err">请填写任务内容</span></div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "启动", cls: "btn-accent", act: "agent-session-go", dataAttrs: { dev: dev, agent: a ? a.id : "claude" } }]
      });
    },
    "agent-session-go": function (el) {
      var data = el.dataset;
      var task = q("#ag-task");
      var cwd = q("#ag-cwd");
      var text = task ? task.value.trim() : "";
      if (!text) {
        var f = q("[data-ns-field]");
        if (f) f.classList.add("invalid");
        return;
      }
      closeLayer(topLayer());
      createSession(data.dev, data.agent, text, cwd ? cwd.value : "");
    },

    /* 添加设备 */
    "add-copy-code": function () { copyText(SN.PAIRING.code, "配对码复制了"); },
    "add-refresh-code": function () {
      var chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      function seg(n) {
        var s = "";
        for (var i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
        return s;
      }
      SN.PAIRING.code = "SN-" + seg(4) + "-" + seg(4);
      q("[data-pair-code]").textContent = SN.PAIRING.code;
      q(".qr-box").innerHTML = qrSVG(SN.PAIRING.code);
      toast("配对码已更新");
    },
    "add-tab": function (el) {
      state.cmdTab = el.dataset.k;
      qa('[data-act="add-tab"]').forEach(function (b) { b.setAttribute("aria-selected", b === el ? "true" : "false"); });
      q("[data-cmd]").textContent = SN.PAIRING.commands[state.cmdTab];
    },
    "add-copy-cmd": function () { copyText(SN.PAIRING.commands[state.cmdTab], "命令复制了"); },
    "add-verify": function (el) {
      q("[data-wait]").removeAttribute("hidden");
      if (!state.pairArmed) {
        state.pairArmed = true;
        toast("指纹核对通过，等待接入");
        state.pairTimer = setTimeout(pairComplete, 6500);
      }
      el.setAttribute("disabled", "");
    },
    "add-simulate": function () { if (state.pairArmed) pairComplete(); else toast("请先核对证书指纹"); },

    /* 设备详情 */
    "detail-tab": function (el) {
      state.devSection = el.dataset.v;
      qa('[data-act="detail-tab"]').forEach(function (b) { b.setAttribute("aria-selected", b === el ? "true" : "false"); });
      var d = SN.device(state.route.id);
      var body = q("[data-detail-body]");
      if (state.devSection === "over") body.innerHTML = overHTML(d);
      else if (state.devSection === "agents") body.innerHTML = '<div class="card">' + agentsHTML(d) + "</div>";
      else if (state.devSection === "files") body.innerHTML = '<div class="card">' + filesHTML(d) + "</div>";
      else body.innerHTML = secHTML(d);
    },
    "file-crumb": function (el) {
      var d = SN.device(state.route.id);
      var idx = +el.dataset.idx;
      state.filePath[d.id] = idx < 0 ? [] : (state.filePath[d.id] || []).slice(0, idx + 1);
      q("[data-detail-body]").innerHTML = '<div class="card">' + filesHTML(d) + "</div>";
    },
    "file-open": function (el) {
      var d = SN.device(state.route.id);
      state.filePath[d.id] = (state.filePath[d.id] || []).concat([+el.dataset.idx]);
      q("[data-detail-body]").innerHTML = '<div class="card">' + filesHTML(d) + "</div>";
    },
    "file-menu": function (el) {
      var d = SN.device(state.route.id);
      var idx = +el.dataset.idx;
      var f = fileNode(d).files[idx];
      openMenuSheet(f.name, [
        { act: "file-dl", v: String(idx), label: "下载到本机", sub: f.size },
        { act: "file-del-ask", v: String(idx), label: "删除文件", danger: true }
      ], el);
    },
    "file-dl": function (el) {
      closeLayer(topLayer());
      toast("已开始下载");
      addAudit(SN.device(state.route.id).name, "白名单文件下载", "ok");
    },
    "file-del-ask": function (el) {
      var d = SN.device(state.route.id);
      var f = fileNode(d).files[+el.dataset.v];
      closeLayer(topLayer());
      confirmDialog({
        title: "删除文件？",
        text: '<span class="mono">' + esc(f.name) + "</span>，删了就找不回来，会记进审计。",
        okLabel: "删", okCls: "btn-danger-solid", okAct: "file-del"
      });
      topLayer()._delIdx = +el.dataset.v;
    },
    "file-del": function (el) {
      var layer = topLayer();
      var idx = layer._delIdx;
      closeLayer(layer);
      var d = SN.device(state.route.id);
      var node = fileNode(d);
      addAudit(d.name, "删除文件 " + node.files[idx].name, "warn");
      node.files.splice(idx, 1);
      toast("已删除");
      q("[data-detail-body]").innerHTML = '<div class="card">' + filesHTML(d) + "</div>";
    },
    "file-up": function () {
      var d = SN.device(state.route.id);
      var node = fileNode(d);
      var n = node.files.length + 1;
      node.files.push({ name: "upload-" + n + ".log", size: Math.ceil(Math.random() * 900) + " KB", mtime: "刚刚" });
      addAudit(d.name, "上传文件 upload-" + n + ".log", "ok");
      toast("已上传（演示）");
      q("[data-detail-body]").innerHTML = '<div class="card">' + filesHTML(d) + "</div>";
    },
    "file-mkdir": function (opener) {
      openDialog({
        title: "新建文件夹",
        body: '<div class="field" data-mk-field><label class="field-label" for="mk-name">文件夹名</label>' +
          '<input class="input input-mono" id="mk-name" placeholder="例如：scripts">' +
          '<span class="field-err">必填，不能重名</span></div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "创建", cls: "btn-accent", act: "mkdir-yes" }]
      });
      q("#mk-name").focus();
    },
    "mkdir-yes": function () {
      var name = q("#mk-name").value.trim();
      var d = SN.device(state.route.id);
      var node = fileNode(d);
      if (!name || node.dirs.some(function (x) { return x.name === name; })) {
        q("[data-mk-field]").classList.add("invalid");
        return;
      }
      node.dirs.push({ name: name, dirs: [], files: [] });
      closeLayer(topLayer());
      addAudit(d.name, "新建文件夹 " + name, "ok");
      toast("已创建");
      q("[data-detail-body]").innerHTML = '<div class="card">' + filesHTML(d) + "</div>";
    },
    "sec-revoke": function (el) {
      var d = SN.device(el.dataset.id);
      confirmDialog({
        title: "吊销设备令牌？",
        text: esc(d.name) + " 会断开全部连接，重新配对才能恢复。",
        okLabel: "吊销", okCls: "btn-danger-solid", okAct: "sec-revoke-yes"
      });
      topLayer()._devId = d.id;
    },
    "sec-revoke-yes": function () {
      var layer = topLayer();
      var d = SN.device(layer._devId);
      closeLayer(layer);
      d.sec.revoked = true;
      addAudit(d.name, "吊销设备令牌", "warn");
      toast("已吊销，设备将离线");
      setTimeout(function () {
        d.status = "offline";
        d.channel = "离线";
        d.latency = null;
        d.lastActive = "刚刚";
        d.diag = "离线 · 令牌已吊销，需重新配对";
        addAudit(d.name, "心跳丢失 · 标记离线", "err");
        if (state.route.name === "detail" && state.route.id === d.id) render();
        toast(d.name + " 已离线", "err");
      }, 2400);
    },
    "dev-rename": function (el) {
      var d = SN.device(el.dataset.id);
      openDialog({
        title: "改备注名",
        body: '<div class="field" data-rn-field><label class="field-label" for="rn-name">新名称</label>' +
          '<input class="input input-mono" id="rn-name" value="' + esc(d.name) + '">' +
          '<span class="field-err">必填</span></div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "保存", cls: "btn-accent", act: "rename-yes" }]
      });
      topLayer()._devId = d.id;
      var inp = q("#rn-name");
      inp.focus();
      inp.select();
    },
    "rename-yes": function () {
      var layer = topLayer();
      var name = q("#rn-name").value.trim();
      if (!name) { q("[data-rn-field]").classList.add("invalid"); return; }
      SN.device(layer._devId).name = name;
      closeLayer(layer);
      toast("已保存");
      render();
    },
    "dev-remove": function (el) {
      var d = SN.device(el.dataset.id);
      confirmDialog({
        title: "移除设备？",
        text: esc(d.name) + " 从面板移除，会话和审计记录都留着。",
        okLabel: "移除", okCls: "btn-danger-solid", okAct: "dev-remove-yes"
      });
      topLayer()._devId = d.id;
    },
    "dev-remove-yes": function () {
      var layer = topLayer();
      var d = SN.device(layer._devId);
      closeLayer(layer);
      SN.DEVICES.splice(SN.DEVICES.indexOf(d), 1);
      addAudit(d.name, "设备移除", "warn");
      toast(d.name + " 已移除");
      if (state.route.tab === "devices" && state.route.name === "list") render();
      else go("devices", "list");
    },

    /* Sinan */
    "ses-open": function (el) { go("sinan", "chat", el.dataset.id); },
    "ses-new": function (el) { newSessionDialog(el); },
    "ses-create": function () {
      var dev = byId("ns-dev"), ag = byId("ns-agent"), task = byId("ns-task"), cwd = byId("ns-cwd");
      var text = task ? task.value.trim() : "";
      if (!text) {
        var f = q("[data-ns-field]");
        if (f) f.classList.add("invalid");
        return;
      }
      var devId = dev ? dev.value : SN.DEVICES[0].id;
      var agId = ag ? ag.value : "claude";
      closeLayer(topLayer());
      createSession(devId, agId, text, cwd ? cwd.value : "");
    },
    "ses-filter-dev": function (el) {
      var items = [{ act: "ses-dev", v: "all", label: "全部设备", selected: state.sesF.device === "all" }];
      SN.DEVICES.forEach(function (d) {
        items.push({ act: "ses-dev", v: d.id, label: d.name, sub: d.channel, selected: state.sesF.device === d.id });
      });
      openMenuSheet("按设备筛选", items, el);
    },
    "ses-dev": function (el) {
      state.sesF.device = el.dataset.v;
      saveFilters();
      closeLayer(topLayer());
      var list = q("#ses-list");
      if (list) list.innerHTML = sesListHTML();
      else render();
      var chip = q('[data-act="ses-filter-dev"]');
      if (chip) chip.innerHTML = esc(state.sesF.device === "all" ? "全部设备" : (SN.device(state.sesF.device) || {}).name || "") + " " + ic("chevD");
    },
    "ses-filter-agent": function (el) {
      var items = [{ act: "ses-agent", v: "all", label: "全部 Agent", selected: state.sesF.agent === "all" }];
      SN.AGENTS.filter(function (a) { return a.id !== "byok"; }).forEach(function (a) {
        items.push({ act: "ses-agent", v: a.id, label: a.name, selected: state.sesF.agent === a.id });
      });
      openMenuSheet("按 Agent 筛选", items, el);
    },
    "ses-agent": function (el) {
      state.sesF.agent = el.dataset.v;
      saveFilters();
      closeLayer(topLayer());
      var list = q("#ses-list");
      if (list) list.innerHTML = sesListHTML();
      else render();
      var chip = q('[data-act="ses-filter-agent"]');
      if (chip) chip.innerHTML = esc(state.sesF.agent === "all" ? "全部 Agent" : (SN.agent(state.sesF.agent) || {}).name || "") + " " + ic("chevD");
    },
    "ses-clear": function () {
      state.sesF = { device: "all", agent: "all", q: "" };
      saveFilters();
      var inp = q("[data-sesq]");
      if (inp) inp.value = "";
      render();
    },
    "drawer-open": function (el) { openDrawer(el.dataset.t, el); },
    "drawer-tab": function (el) {
      state.drawerTab = el.dataset.t;
      qa('[data-act="drawer-tab"]').forEach(function (b) { b.setAttribute("aria-selected", b === el ? "true" : "false"); });
      var body = q("[data-drawer-body]");
      if (body) body.innerHTML = drawerBodyHTML();
    },
    "drawer-stop": function (el) {
      var s = SN.session(el.dataset.id);
      s.status = "stopped";
      s.updated = "刚刚";
      s.messages.forEach(function (m) { if (m.t === "tool" && m.state === "running") { m.state = "fail"; m.out = "已手动停止"; } });
      addAudit(SN.device(s.device) ? SN.device(s.device).name : s.device, "停止会话「" + s.name + "」", "warn");
      toast("已停止");
      q("[data-drawer-body]").innerHTML = drawerBodyHTML();
      var n = SN.SESSIONS.filter(function (x) { return x.status === "running"; }).length;
      q('[data-act="drawer-tab"][data-t="run"]').textContent = "运行中（" + n + "）";
    },
    "audit-open": function () { closeAllLayers(); go("settings", "audit"); },

    /* 演示重置 */
    "demo-reset": function () {
      confirmDialog({ title: "重置演示数据？", text: "将清除本地偏好与全部改动，恢复初始演示数据。", okLabel: "重置", okCls: "btn-danger-solid", okAct: "demo-reset-yes" });
    },
    "demo-reset-yes": function () {
      ["sn.prefs", "sn.filters"].forEach(function (k) { del(k); });
      location.reload();
    },

    /* SSH 终端 */
    "term-menu": function (el) {
      var d = SN.device(state.route.id);
      openMenuSheet(d.name, [
        { act: "term-goto", v: "over", label: "设备信息与诊断" },
        { act: "term-goto", v: "files", label: "白名单文件" },
        { act: "term-goto", v: "agents", label: "Agent 管理" },
        { act: "term-goto", v: "sec", label: "安全开关" },
        { act: "agent-session", dataAttrs: { dev: d.id, agent: "Claude Code" }, label: "新建会话" },
        { act: "term-exit", label: "断开连接", danger: true }
      ], el);
    },
    "term-goto": function (el) {
      state.devSection = el.dataset.v;
      closeAllLayers();
      go("devices", "detail", state.route.id);
    },
    "term-quick": function (el) { termSubmit(el.dataset.cmd); },
    "term-send": function () { var inp = q("[data-termin]"); termSubmit(inp.value, true); },
    "term-paste": function () {
      var inp = q("[data-termin]");
      if (inp.hasAttribute("disabled")) { toast("未连接", "err"); return; }
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function (t) {
          if (!t) { toast("剪贴板是空的", "err"); return; }
          inp.value += t;
          inp.focus();
          toast("已粘贴");
        }, function () { toast("无法读取剪贴板，请长按输入框粘贴", "err"); });
      } else { toast("无法读取剪贴板，请长按输入框粘贴", "err"); }
    },
    "term-retry": function () { termConnect(); },
    "term-exit": function () {
      var d = SN.device(state.route.id);
      termPrint([["logout", ""], ["Connection to " + d.ip + " closed.", "term-dim"]]);
      closeAllLayers();
      toast("已断开");
      setTimeout(function () { back(); }, 500);
    },

    /* Value · 主机与连接 */
    "vault-open": function (el) { go("settings", "vault", el.dataset.v); },
    "vault-add": function (el) { vaultAddDialog(el.dataset.v); },
    "logs-clear": function () {
      SN.CONN_LOGS.splice(0, SN.CONN_LOGS.length);
      addAudit("本机", "清空连接日志", "warn");
      toast("已清空");
      render();
    },
    "kc-add": function () {
      var n = q("#kc-name").value.trim();
      if (!n) { fieldInvalid("[data-va-field]"); return; }
      if (SN.KEYCHAIN.some(function (k) { return k.name === n; })) { fieldInvalid("[data-va-field]", "重名了"); return; }
      SN.KEYCHAIN.push({ name: n, type: q("#kc-type").value, fp: mockFp(), added: "刚刚" });
      closeLayer(topLayer());
      addAudit("本机", "添加密钥 " + n, "ok");
      toast("已添加");
      render();
    },
    "kc-del": function (el) {
      var i = +el.dataset.i;
      var k = SN.KEYCHAIN[i];
      SN.KEYCHAIN.splice(i, 1);
      addAudit("本机", "删除密钥 " + k.name, "warn");
      toast("已删除");
      render();
    },
    "pf-add": function () {
      var n = q("#pf-name").value.trim();
      var m = q("#pf-map").value.trim();
      if (!n || !m) { fieldInvalid("[data-va-field]"); return; }
      var via = q("#pf-via").value.trim();
      SN.PF_RULES.push({ kind: q("#pf-kind").value, name: n, map: m, via: via || "经 desk-win-01" });
      closeLayer(topLayer());
      addAudit("本机", "添加转发规则 " + n, "ok");
      toast("已添加");
      render();
    },
    "pf-del": function (el) {
      var i = +el.dataset.i;
      var n = SN.PF_RULES[i].name;
      SN.PF_RULES.splice(i, 1);
      addAudit("本机", "删除转发规则 " + n, "warn");
      toast("已删除");
      render();
    },
    "sn-add": function () {
      var n = q("#sn-name").value.trim();
      var c = q("#sn-cmd").value.trim();
      if (!n || !c) { fieldInvalid("[data-va-field]"); return; }
      SN.SNIPPETS.push({ name: n, cmd: c });
      closeLayer(topLayer());
      toast("已添加");
      render();
    },
    "sn-del": function (el) {
      SN.SNIPPETS.splice(+el.dataset.i, 1);
      toast("已删除");
      render();
    },
    "kn-add": function () {
      var a = q("#kn-addr").value.trim();
      if (!a) { fieldInvalid("[data-va-field]"); return; }
      var fp = q("#kn-fp").value.trim();
      SN.KNOWN_HOSTS.push({ addr: a, fp: fp || mockFp() });
      closeLayer(topLayer());
      toast("已添加");
      render();
    },
    "kn-del": function (el) {
      SN.KNOWN_HOSTS.splice(+el.dataset.i, 1);
      toast("已删除");
      render();
    },
    "host-add": function () {
      var n = q("#ha-name").value.trim();
      var a = q("#ha-addr").value.trim();
      if (!n) { fieldInvalid("[data-va-field]", "必填"); return; }
      if (SN.DEVICES.some(function (d) { return d.name === n; })) { fieldInvalid("[data-va-field]", "重名了"); return; }
      if (!a) { fieldInvalid("[data-va-field]", "地址必填"); return; }
      var port = q("#ha-port").value.trim();
      var user = q("#ha-user").value.trim();
      SN.DEVICES.push({
        id: "manual-" + Date.now().toString(36), name: n,
        os: "Linux", arch: "未知",
        channel: "SSH", latency: null, status: "offline",
        ip: a, lastActive: "—",
        user: user || "root",
        port: port || "22",
        keyId: q("#ha-key").value,
        workdirs: [],
        manual: true,
        agentVer: "—", uptime: "—",
        diag: "手动加的 SSH 主机，登录救急用",
        heartbeat: [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
        agents: [],
        sec: { extExec: false, roOutside: true, revoked: false },
        files: null
      });
      closeLayer(topLayer());
      addAudit(n, "手动添加 SSH 主机", "ok");
      toast("已添加，未安装 agent");
      render();
    },
    "host-del": function (el) {
      var d = SN.device(el.dataset.id);
      closeLayer(topLayer());
      confirmDialog({
        title: "移除主机？",
        text: esc(d.name) + " 从面板移除，会话和审计记录都留着。",
        okLabel: "移除", okCls: "btn-danger-solid", okAct: "host-del-yes"
      });
      topLayer()._devId = d.id;
    },
    "host-del-yes": function () {
      var layer = topLayer();
      var d = SN.device(layer._devId);
      closeLayer(layer);
      SN.DEVICES.splice(SN.DEVICES.indexOf(d), 1);
      addAudit(d.name, "主机移除", "warn");
      toast("已移除");
      render();
    },
    "byok-chat": function () {
      if (!state.settings.byok.enabled) { toast("请先启用独立模式", "err"); return; }
      var s = SN.session("local-chat");
      if (!s) {
        s = {
          id: "local-chat", name: "独立对话", device: "__local", agent: "byok",
          status: "idle", unread: 0, updated: "刚刚",
          messages: [
            { t: "sys", text: "独立模式 · " + state.settings.byok.provider + " · " + state.settings.byok.model },
            { t: "agent", tag: "独立模式", text: "独立模式已连接。当前为演示回复，配置真实 API Key 后由模型直接生成。" }
          ]
        };
        SN.SESSIONS.unshift(s);
      }
      go("sinan", "chat", s.id);
    },
    "host-edit": function (el) {
      var d = SN.device(el.dataset.id);
      var keyOpts = SN.KEYCHAIN.map(function (k) {
        return '<option value="' + esc(k.name) + '"' + (d.keyId === k.name ? " selected" : "") + ">" + esc(k.name) + "</option>";
      }).join("");
      var grpOpts = ["LAN", "Tailscale", "公网", "Relay"].map(function (c) {
        return '<option value="' + c + '"' + (d.channel === c ? " selected" : "") + ">" + (CH_LABEL[c] || c) + "</option>";
      }).join("");
      openSheet("主机设置 · " + d.name,
        '<div class="field"><label class="field-label" for="he-addr">地址</label><input class="input input-mono" id="he-addr" value="' + esc(d.ip) + '"></div>' +
        '<div class="od-row" style="--od-gap:8px"><div class="field od-fill" style="min-width:0"><label class="field-label" for="he-port">端口</label><input class="input input-mono" id="he-port" inputmode="numeric" value="' + esc(d.port) + '"></div>' +
        '<div class="field od-fill" style="min-width:0"><label class="field-label" for="he-user">用户名</label><input class="input input-mono" id="he-user" value="' + esc(d.user) + '"></div></div>' +
        '<div class="field"><label class="field-label" for="he-key">密钥（Keychain）</label><select class="input input-mono" id="he-key">' + keyOpts + "</select></div>" +
        '<div class="field"><label class="field-label" for="he-group">连接方式分组</label><select class="input" id="he-group">' + grpOpts + "</select></div>" +
        '<button class="btn btn-accent" style="width:100%;margin-top:14px" data-act="host-save" data-id="' + esc(d.id) + '">保存</button>' +
        '<button class="set-row" data-act="host-del" data-id="' + esc(d.id) + '" style="color:var(--err);margin-top:10px"><span class="set-main"><span class="set-title">移除这台主机</span><span class="set-help">只从面板删，设备本身不动</span></span></button>', el);
    },
    "host-save": function (el) {
      var d = SN.device(el.dataset.id);
      d.ip = q("#he-addr").value.trim() || d.ip;
      d.port = q("#he-port").value.trim() || "22";
      d.user = q("#he-user").value.trim() || d.user;
      d.keyId = q("#he-key").value;
      if (d.status !== "offline") d.channel = q("#he-group").value;
      addAudit(d.name, "改了主机连接信息", "ok");
      closeLayer(topLayer());
      toast("已保存");
      if (state.route.tab === "devices" && state.route.name === "list") render();
    },
    "byok-detail": function (el) {
      var S = state.settings.byok;
      openSheet("独立模式（BYOK）",
        '<button class="set-row" data-act="byok-provider" style="border-radius:12px;border:1px solid var(--divider)"><span class="set-main"><span class="set-title">API 供应商</span></span><span class="set-side" data-byok-provider-label>' + esc(S.provider) + " " + ic("chevR") + "</span></button>" +
        '<div class="field" style="margin-top:12px"><label class="field-label" for="bk-model">模型</label><input class="input input-mono" id="bk-model" data-byok-model value="' + esc(S.model) + '"></div>' +
        '<div class="field"><label class="field-label" for="bk-key">API Key</label>' +
        '<span class="od-row" style="--od-gap:8px"><input class="input input-mono od-fill" id="bk-key" data-byok-key style="min-width:0" type="password" value="' + esc(S.key) + '" placeholder="sk-…">' +
        '<button class="icon-btn pressable" data-act="byok-eye" aria-label="显示或隐藏 Key" style="border:1px solid var(--divider);border-radius:10px;background:var(--input)">' + ic("eye") + "</button></span></div>" +
        '<div class="set-note" style="padding:12px 2px 2px">Key 只存本机。</div>', el);
    },

    /* 聊天 */
    "tool-toggle": function (el) {
      var card = el.closest(".tool-card");
      var open = card.classList.toggle("open");
      el.setAttribute("aria-expanded", open ? "true" : "false");
    },
    "tool-confirm": function (el) {
      var s = chatSession();
      var card = el.closest(".tool-card");
      var mi = +card.getAttribute("data-mi");
      var m = s.messages[mi];
      if (m.state !== "wait") return;
      m.state = "running";
      var badge = q(".badge", q(".tool-head", card));
      badge.className = "badge badge-run";
      badge.textContent = "运行中";
      q(".tool-acts", card).remove();
      s.status = "running";
      s.updated = "刚刚";
      setChatStatus(s);
      setTimeout(function () {
        finishToolCard(mi, "4.2s", "active\n（重启完成，耗时 4.2s）");
        if (!state.stream) {
          state.stream = { sesId: s.id, steps: [{ agent: "重启完成，第 7 项通过。部署前检查清单全部通过，可以部署。" }], i: 0, tag: (SN.agent(s.agent) || {}).name || "agent", timers: [], cancelled: false };
          nextStep();
        }
      }, 1500);
    },
    "tool-reject": function (el) {
      var s = chatSession();
      var card = el.closest(".tool-card");
      var mi = +card.getAttribute("data-mi");
      var m = s.messages[mi];
      if (m.state !== "wait") return;
      m.state = "fail";
      m.out = "已拒绝：用户取消了本次重启";
      finishToolCard(mi, "", m.out, true);
      q(".tool-acts", card).remove();
      s.status = "idle";
      s.updated = "刚刚";
      setChatStatus(s);
      appendSys("已拒绝该步骤");
      if (!state.stream) {
        state.stream = { sesId: s.id, steps: [{ agent: "好的，已取消重启。第 7 项保持未核验，其余 6 项均通过，需要时再继续。" }], i: 0, tag: (SN.agent(s.agent) || {}).name || "agent", timers: [], cancelled: false };
        nextStep();
      }
    },
    "quick": function (el) {
      var ta = q("[data-composer]", appMain);
      if (ta) { ta.value = el.dataset.text; ta.focus(); autoGrow(ta); }
    },
    "send": function () { sendCurrent(); },
    "stop": function () { stopStream(false); },
    "jump-bottom": function () {
      var tr = transcriptEl();
      if (tr) tr.scrollTo({ top: tr.scrollHeight, behavior: "smooth" });
    },

    /* 设置 */
    "set-theme": function (el) {
      savePrefs({ theme: el.dataset.v });
      applyTheme();
      chipPress(el);
      refreshPrefsHelp();
    },
    "set-font": function (el) {
      savePrefs({ font: el.dataset.v });
      document.documentElement.setAttribute("data-font", el.dataset.v);
      chipPress(el);
      refreshPrefsHelp();
    },
    "set-density": function (el) {
      savePrefs({ density: el.dataset.v });
      document.documentElement.setAttribute("data-density", el.dataset.v);
      chipPress(el);
      refreshPrefsHelp();
    },
    "prefs-open": function (el) { openSheet("外观与交互", prefsSheetHTML(), el); },
    "byok-provider": function (el) {
      var items = SN.SETTINGS.providers.map(function (p) {
        return { act: "byok-provider-set", v: p, label: p, selected: state.settings.byok.provider === p };
      });
      openMenuSheet("选择 API 供应商", items, el);
    },
    "byok-provider-set": function (el) {
      state.settings.byok.provider = el.dataset.v;
      closeLayer(topLayer());
      q("[data-byok-provider-label]").textContent = el.dataset.v + " · " + state.settings.byok.model;
      var model = q("[data-byok-model]");
      if (el.dataset.v === "Anthropic") model.value = "claude-opus-5";
      toast("换好了");
    },
    "byok-eye": function (el) {
      var inp = q("[data-byok-key]");
      var show = inp.getAttribute("type") === "password";
      inp.setAttribute("type", show ? "text" : "password");
      el.style.color = show ? "var(--accent)" : "";
    },
    "pwd-open": function () {
      openDialog({
        title: "修改管理密码",
        body: '<div class="field" data-pw-field><label class="field-label" for="pw-old">当前密码</label><input class="input" type="password" id="pw-old" autocomplete="current-password"></div>' +
          '<div class="field"><label class="field-label" for="pw-new">新密码（至少 8 位）</label><input class="input" type="password" id="pw-new" autocomplete="new-password"></div>' +
          '<div class="field"><label class="field-label" for="pw-new2">确认新密码</label><input class="input" type="password" id="pw-new2" autocomplete="new-password">' +
          '<span class="field-err" data-pw-err>两次输入不一致</span></div>',
        actions: [{ label: "取消", cls: "btn-outline", act: "layer-close" }, { label: "确认修改", cls: "btn-accent", act: "pwd-save" }]
      });
      var inp = q("#pw-old");
      if (inp) setTimeout(function () { inp.focus(); }, 80);
    },
    "pwd-save": function () {
      var o = q("#pw-old").value, n = q("#pw-new").value, n2 = q("#pw-new2").value;
      var field = q("[data-pw-field]");
      field.classList.remove("invalid");
      if (!o || !n || !n2) return pwFail("三项都填");
      if (n.length < 8) return pwFail("新密码至少 8 位");
      if (n !== n2) return pwFail("两次输入不一致");
      closeLayer(topLayer());
      addAudit("本机", "管理密码修改", "ok");
      toast("已保存");
    },
    "sess-mgmt": function (el) {
      var runs = SN.SESSIONS.filter(function (s) { return s.status === "running"; });
      var body = runs.length ? runs.map(function (s) {
        var dev = SN.device(s.device);
        return '<div class="mini-run"><span class="m-main"><span class="m-name">' + esc(s.name) + "</span>" +
          '<span class="m-meta">' + esc(dev ? dev.name : s.device) + " · 活跃中</span></span>" +
          '<button class="btn btn-sm btn-danger pressable" data-act="sess-revoke" data-id="' + esc(s.id) + '">结束</button></div>';
      }).join("") : '<div class="empty" style="padding:20px"><div class="e-title">暂无活跃会话</div></div>';
      openSheet("活跃会话", body, el);
    },
    "sess-revoke": function (el) {
      var s = SN.session(el.dataset.id);
      s.status = "stopped";
      s.updated = "刚刚";
      toast("已结束会话「" + s.name + "」");
      var layer = topLayer();
      if (layer) {
        var body = q(".sheet-body", layer);
        if (body) {
          var runs = SN.SESSIONS.filter(function (x) { return x.status === "running"; });
          body.innerHTML = runs.map(function (x) {
            var dev = SN.device(x.device);
            return '<div class="mini-run"><span class="m-main"><span class="m-name">' + esc(x.name) + "</span>" +
              '<span class="m-meta">' + esc(dev ? dev.name : x.device) + " · 活跃中</span></span>" +
              '<button class="btn btn-sm btn-danger pressable" data-act="sess-revoke" data-id="' + esc(x.id) + '">结束</button></div>';
          }).join("") || '<div class="empty" style="padding:20px"><div class="e-title">暂无活跃会话</div></div>';
        }
      }
    }
  };

  function chipPress(el) {
    qa(".chip", el.parentNode).forEach(function (c) { c.setAttribute("aria-pressed", c === el ? "true" : "false"); });
  }

  function createSession(devId, agId, task, cwd) {
    var dev = SN.device(devId);
    var s = {
      id: "s-" + (SN.SESSIONS.length + 1) + "-" + Date.now().toString(36),
      name: task.length > 14 ? task.slice(0, 14) + "…" : task,
      device: devId, agent: agId, cwd: cwd || "",
      status: "running", unread: 0, updated: "刚刚",
      messages: [
        { t: "sys", text: "会话已创建" + (cwd ? " · 工作路径 " + cwd : "") },
        { t: "user", text: task }
      ]
    };
    SN.SESSIONS.unshift(s);
    addAudit(dev ? dev.name : devId, "新建会话「" + s.name + "」", "ok");
    go("sinan", "chat", s.id);
    setTimeout(function () {
      if (state.route.name === "chat" && state.route.id === s.id) {
        startStream(s.id, task);
      }
    }, 350);
  }

  /* ---------------- 开关（change 委托） ---------------- */
  var SWITCH = {
    "ext": function (input, d) {
      d.sec.extExec = input.checked;
      addAudit(d.name, (input.checked ? "允许" : "关闭") + "扩展执行", input.checked ? "warn" : "ok");
      toast(input.checked ? "已开启，白名单外命令需逐条确认" : "已关闭");
    },
    "ro": function (input, d) {
      d.sec.roOutside = input.checked;
      toast(input.checked ? "已开启" : "已关闭");
    },
    "mem": function () {
      var on = q('[data-switch="mem"]').checked;
      savePrefs({ memFilters: on });
      if (on) saveFilters(); else del("sn.filters");
      refreshPrefsHelp();
      toast(on ? "将记住筛选条件" : "不再记忆筛选条件");
    },
    "ts": function (input) {
      state.settings.tailscale.enabled = input.checked;
      q("[data-ts-help]").textContent = input.checked ? state.settings.tailscale.status : "未启用";
      toast(input.checked ? "已启用 Tailscale" : "已停用 Tailscale");
    },
    "byok": function (input) {
      state.settings.byok.enabled = input.checked;
      toast(input.checked ? "独立模式已启用" : "独立模式已停用");
      render();
    }
  };

  /* ---------------- 全局事件 ---------------- */
  function bindGlobal() {
    var lpTimer = null, lpFired = false;
    function lpStart(e) {
      var row = e.target.closest(".dev-row");
      if (!row) return;
      lpFired = false;
      var id = row.getAttribute("data-id");
      lpTimer = setTimeout(function () {
        lpFired = true;
        var d = SN.device(id);
        confirmDialog({
          title: "移除设备？",
          text: "长按唤出的：移除 " + esc(d.name) + "，会话和审计记录都留着。",
          okLabel: "移除", okCls: "btn-danger-solid", okAct: "dev-remove-yes"
        });
        topLayer()._devId = id;
      }, 550);
    }
    function lpCancel() { clearTimeout(lpTimer); }
    document.addEventListener("touchstart", lpStart, { passive: true });
    document.addEventListener("touchend", lpCancel);
    document.addEventListener("touchmove", lpCancel);
    document.addEventListener("mousedown", lpStart);
    document.addEventListener("mouseup", lpCancel);
    document.addEventListener("mouseleave", lpCancel);
    document.addEventListener("contextmenu", function (e) {
      if (e.target.closest(".dev-row")) e.preventDefault();
    });
    document.addEventListener("click", function (e) {
      if (lpFired) { lpFired = false; return; }
      var scrim = e.target.closest(".scrim");
      if (scrim) { closeLayer(scrim.closest(".layer")); return; }
      var tline = e.target.closest(".term-line");
      if (tline) { copyText(tline.textContent, "已复制"); return; }
      var el = e.target.closest("[data-act]");
      if (!el) return;
      var fn = ACT[el.dataset.act];
      if (fn) fn(el, e);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        var top = topLayer();
        if (top) { closeLayer(top); return; }
      }
      var target = e.target;
      if (e.key === "Enter" && target.matches && target.matches("[data-composer]")) {
        if (!e.shiftKey) { e.preventDefault(); sendCurrent(); }
      }
      if (e.key === "Enter" && target.matches && target.matches("[data-termin]")) {
        e.preventDefault();
        termSubmit(target.value, true);
      }
      if (e.key === "Enter" && target.matches && target.matches("input.input")) {
        var dlg = target.closest(".dialog");
        if (dlg) {
          var btn = q(".d-acts .btn-accent", dlg);
          if (btn) btn.click();
        }
      }
      if ((e.key === "Enter" || e.key === " ") && target.matches && target.matches('.dev-row[role="button"]')) {
        e.preventDefault();
        target.click();
      }
    });
    document.addEventListener("input", function (e) {
      var t = e.target;
      if (t.matches && t.matches("[data-sesq]")) {
        state.sesF.q = t.value;
        saveFilters();
        var list2 = q("#ses-list");
        if (list2) list2.innerHTML = sesListHTML();
      } else if (t.matches && t.matches("[data-composer]")) {
        autoGrow(t);
      } else if (t.matches && t.matches("[data-byok-model]")) {
        state.settings.byok.model = t.value;
      } else if (t.matches && t.matches("[data-byok-key]")) {
        state.settings.byok.key = t.value;
      }
    });
    document.addEventListener("change", function (e) {
      var t = e.target;
      if (t.id === "ns-dev") {
        var sel = q("#ns-cwd");
        if (sel) sel.innerHTML = cwdOptions(t.value);
        return;
      }
      if (!t.matches || !t.matches("input[type=checkbox][data-switch]")) return;
      var key = t.getAttribute("data-switch");
      if (key === "mem") { SWITCH.mem(); return; }
      var devId = t.getAttribute("data-dev");
      var d = devId ? SN.device(devId) : null;
      var fn = SWITCH[key];
      if (fn) fn(t, d);
    });
  }
  function autoGrow(ta) {
    ta.style.height = "auto";
    ta.style.height = Math.min(96, ta.scrollHeight) + "px";
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    appMain = document.getElementById("app-main");
    phoneScreen = q(".phone-screen");
    if (!appMain || !phoneScreen) return;
    var tw = document.getElementById("toast-wrap");
    if (tw) phoneScreen.appendChild(tw);
    applyTheme();
    document.documentElement.setAttribute("data-font", prefs().font || "m");
    document.documentElement.setAttribute("data-density", prefs().density || "cozy");
    var r = parseHash(location.hash);
    if (r) state.route = r;
    bindGlobal();
    render();
    syncHash();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

(function () {
  "use strict";

  const PLUGIN_ID = "splitview";
  const STATE_KEY = "node-red-contrib-splitview.state";
  const TAB_LIST = "#red-ui-workspace-tabs";
  const TAB = "li.red-ui-tab";
  let started = false;
  let menu = null;
  let frame = null;
  let divider = null;
  let observer = null;
  let resizeHandler = null;
  let workspaceInlineStyle = null;
  let dropBridge = null;
  let paletteDrag = null;
  let dividerDrag = null;
  let state = { direction: null, primary: null, secondary: null, ratio: 0.5 };

  function query() { return new URLSearchParams(window.location.search); }
  function isChild() { return query().get("splitviewPane") === "1"; }
  function tabId(tab) {
    const value = $(tab).data("tabId") || tab.getAttribute("data-tab-id") || tab.getAttribute("data-workspace-id");
    if (value) return String(value);
    const link = tab.querySelector("a.red-ui-tab-label");
    const href = link && link.getAttribute("href");
    return href && href[0] === "#" ? href.slice(1).replace(/^flow\//, "") : "";
  }
  function activeId() {
    const active = document.querySelector(TAB_LIST + " " + TAB + ".active, " + TAB_LIST + " " + TAB + ".red-ui-tab-active");
    if (active) return tabId(active);
    try { return String(RED.workspaces.active() || ""); } catch (err) { return ""; }
  }
  function selectFlow(id) {
    if (!id) return;
    try { if (RED.workspaces && RED.workspaces.show) RED.workspaces.show(id); } catch (err) {}
    const tabs = document.querySelectorAll(TAB_LIST + " " + TAB);
    for (let i = 0; i < tabs.length; i += 1) if (tabId(tabs[i]) === id) { const link = tabs[i].querySelector("a.red-ui-tab-label") || tabs[i]; link.click(); break; }
  }
  function childStart() {
    document.documentElement.classList.add("splitview-child");
    const id = query().get("flow");
    const attempt = function () { selectFlow(id); };
    setTimeout(attempt, 200); setTimeout(attempt, 800); setTimeout(attempt, 1600);
    window.addEventListener("message", function (event) {
      if (event.origin !== window.location.origin || !event.data || event.data.source !== PLUGIN_ID) return;
      if (event.data.type === "show") selectFlow(event.data.flow);
      if (event.data.type === "palette-drop") receivePaletteDrop(event.data);
    });
    document.addEventListener("click", function (event) {
      const button = event.target.closest && event.target.closest(".red-ui-sidebar-tab-bar button");
      if (!button) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      window.parent.postMessage({
        source: PLUGIN_ID,
        type: "sidebar-action",
        tab: button.getAttribute("data-tab-id") || "",
        label: button.getAttribute("aria-label") || ""
      }, window.location.origin);
    }, true);
    try { window.parent.postMessage({ source: PLUGIN_ID, type: "ready" }, window.location.origin); } catch (err) {}
  }
  function receivePaletteDrop(data) {
    const chart = $("#red-ui-workspace-chart");
    if (!chart.length || typeof chart.droppable !== "function") return;
    let handler = null;
    try { handler = chart.droppable("option", "drop"); } catch (err) {}
    if (typeof handler !== "function") return;
    const width = Math.max(20, Number(data.width) || 120);
    const height = Math.max(20, Number(data.height) || 30);
    const draggable = $("<div>", { class: "red-ui-palette-node", "data-palette-type": data.nodeType }).appendTo(document.body);
    const helper = $("<div>").css({ position: "fixed", left: data.x - width / 2, top: data.y - height / 2, width: width, height: height }).appendTo(document.body);
    const dropEvent = $.Event("drop", { clientX: data.x, clientY: data.y, pageX: data.x, pageY: data.y });
    try {
      handler.call(chart[0], dropEvent, { draggable: draggable, helper: helper });
    } catch (err) {
      console.error("[splitview] Secondary palette drop failed.", err);
      try { RED.notify("Could not add the node to the secondary flow.", { type: "error", timeout: 2500 }); } catch (notifyErr) {}
    } finally {
      draggable.remove(); helper.remove();
    }
  }
  function save() { try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (err) {} }
  function clampRatio(value) { return Math.max(0.2, Math.min(0.8, Number(value) || 0.5)); }
  function load() { try { const value = JSON.parse(localStorage.getItem(STATE_KEY) || "{}"); state = { direction: value.direction, primary: value.primary, secondary: value.secondary, ratio: clampRatio(value.ratio) }; } catch (err) {} }
  function removeMenu() { if (menu) menu.remove(); menu = null; }
  function menuButton(label, icon, action) {
    return $("<button>", { type: "button", class: "splitview-menu-item" }).append($("<i>", { class: icon }), $("<span>", { text: label })).on("click", function (event) { event.preventDefault(); event.stopPropagation(); removeMenu(); action(); });
  }
  function openMenu(event, id) {
    removeMenu();
    menu = $("<div>", { class: "splitview-menu", role: "menu" }).appendTo(document.body);
    const parent = $("<div>", { class: "splitview-menu-parent" }).appendTo(menu);
    $("<button>", { type: "button", class: "splitview-menu-item" }).append($("<i>", { class: "fa fa-columns" }), $("<span>", { text: "Splitscreen" }), $("<i>", { class: "fa fa-caret-right splitview-caret" })).appendTo(parent);
    const sub = $("<div>", { class: "splitview-submenu" }).appendTo(parent);
    menuButton("Split Below", "fa fa-arrows-v", function () { openSplit(id, "below"); }).appendTo(sub);
    menuButton("Split Right", "fa fa-arrows-h", function () { openSplit(id, "right"); }).appendTo(sub);
    menu.css({ left: Math.min(event.clientX, window.innerWidth - 205), top: Math.min(event.clientY, window.innerHeight - 100) });
  }
  function flowUrl(id) {
    const url = new URL(window.location.href);
    url.searchParams.set("splitviewPane", "1"); url.searchParams.set("flow", id); url.hash = "flow/" + id;
    return url.toString();
  }
  function workspaceRect() {
    const el = document.querySelector("#red-ui-workspace");
    if (!el) return null;
    // Measure Node-RED's complete usable workspace, not the already-shrunk
    // primary pane. This keeps the midpoint correct with palette/sidebar open.
    document.body.classList.remove("splitview-right", "splitview-below");
    if (workspaceInlineStyle === null) el.removeAttribute("style");
    else el.setAttribute("style", workspaceInlineStyle);
    const rect = el.getBoundingClientRect();
    document.body.classList.add("splitview-" + state.direction);
    return rect;
  }
  function layout() {
    if (!frame || !divider) return;
    const rect = workspaceRect(); if (!rect || rect.width < 1 || rect.height < 1) return;
    const workspace = document.querySelector("#red-ui-workspace");
    const gap = 8;
    const right = state.direction === "right";
    if (right) {
      const available = rect.width - gap;
      const paneWidth = available * clampRatio(state.ratio);
      const secondaryWidth = available - paneWidth;
      workspace.style.setProperty("width", paneWidth + "px", "important");
      workspace.style.setProperty("height", rect.height + "px", "important");
      workspace.style.setProperty("right", "auto", "important");
      workspace.style.setProperty("bottom", "auto", "important");
      divider.style.cssText = "left:" + (rect.left + paneWidth) + "px;top:" + rect.top + "px;height:" + rect.height + "px;width:" + gap + "px";
      frame.style.cssText = "left:" + (rect.left + paneWidth + gap) + "px;top:" + rect.top + "px;width:" + secondaryWidth + "px;height:" + rect.height + "px";
    } else {
      const available = rect.height - gap;
      const paneHeight = available * clampRatio(state.ratio);
      const secondaryHeight = available - paneHeight;
      workspace.style.setProperty("width", rect.width + "px", "important");
      workspace.style.setProperty("height", paneHeight + "px", "important");
      workspace.style.setProperty("right", "auto", "important");
      workspace.style.setProperty("bottom", "auto", "important");
      divider.style.cssText = "left:" + rect.left + "px;top:" + (rect.top + paneHeight) + "px;width:" + rect.width + "px;height:" + gap + "px";
      frame.style.cssText = "left:" + rect.left + "px;top:" + (rect.top + paneHeight + gap) + "px;width:" + rect.width + "px;height:" + secondaryHeight + "px";
    }
    positionDropBridge();
  }
  function buildDivider() {
    divider = document.createElement("div"); divider.className = "splitview-divider";
    const swap = document.createElement("button"); swap.className = "splitview-swap"; swap.title = "Swap flows"; swap.setAttribute("aria-label", "Swap flows"); swap.innerHTML = '<i class="fa ' + (state.direction === "below" ? "fa-arrows-v" : "fa-arrows-h") + '"></i>'; swap.onclick = swapFlows; divider.appendChild(swap);
    const close = document.createElement("button"); close.className = "splitview-close"; close.title = "Close split view"; close.setAttribute("aria-label", "Close split view"); close.innerHTML = '<i class="fa fa-times"></i>'; close.onclick = closeSplit; divider.appendChild(close);
    divider.addEventListener("pointerdown", startDividerDrag);
    document.body.appendChild(divider);
  }
  function startDividerDrag(event) {
    if (event.button !== 0 || event.target.closest("button")) return;
    event.preventDefault();
    divider.setPointerCapture(event.pointerId);
    dividerDrag = { pointerId: event.pointerId };
    document.body.classList.add("splitview-resizing");
    divider.addEventListener("pointermove", moveDivider);
    divider.addEventListener("pointerup", stopDividerDrag);
    divider.addEventListener("pointercancel", stopDividerDrag);
  }
  function moveDivider(event) {
    if (!dividerDrag || event.pointerId !== dividerDrag.pointerId) return;
    const rect = workspaceRect(); if (!rect) return;
    state.ratio = clampRatio(state.direction === "right" ? (event.clientX - rect.left) / (rect.width - 8) : (event.clientY - rect.top) / (rect.height - 8));
    layout();
  }
  function stopDividerDrag(event) {
    if (!dividerDrag || (event && event.pointerId !== dividerDrag.pointerId)) return;
    dividerDrag = null; save();
    document.body.classList.remove("splitview-resizing");
    if (divider) {
      divider.removeEventListener("pointermove", moveDivider);
      divider.removeEventListener("pointerup", stopDividerDrag);
      divider.removeEventListener("pointercancel", stopDividerDrag);
    }
  }
  function openSplit(id, direction, ratio) {
    closeSplit(false);
    state = { direction: direction, primary: activeId(), secondary: id, ratio: clampRatio(ratio) }; save();
    const workspace = document.querySelector("#red-ui-workspace");
    workspaceInlineStyle = workspace ? workspace.getAttribute("style") : null;
    document.body.classList.add("splitview-active", "splitview-" + direction);
    frame = document.createElement("iframe"); frame.className = "splitview-frame"; frame.title = "Secondary Node-RED flow"; frame.src = flowUrl(id); document.body.appendChild(frame);
    buildDivider(); resizeHandler = layout; window.addEventListener("resize", resizeHandler); requestAnimationFrame(layout); setTimeout(layout, 100);
  }
  function closeSplit(clear) {
    if (clear !== false) { state = { direction: null, primary: null, secondary: null }; save(); }
    if (resizeHandler) window.removeEventListener("resize", resizeHandler); resizeHandler = null;
    stopDividerDrag(); removeDropBridge();
    if (frame) frame.remove(); if (divider) divider.remove(); frame = divider = null;
    document.body.classList.remove("splitview-active", "splitview-right", "splitview-below");
    const workspace = document.querySelector("#red-ui-workspace");
    if (workspace) {
      if (workspaceInlineStyle === null) workspace.removeAttribute("style");
      else workspace.setAttribute("style", workspaceInlineStyle);
    }
    workspaceInlineStyle = null;
  }
  function swapFlows() {
    const current = activeId() || state.primary; const other = state.secondary;
    state.primary = other; state.secondary = current; save(); selectFlow(other);
    if (frame && frame.contentWindow) frame.contentWindow.postMessage({ source: PLUGIN_ID, type: "show", flow: current }, window.location.origin);
  }
  function positionDropBridge() {
    if (!dropBridge || !frame) return;
    const rect = frame.getBoundingClientRect();
    dropBridge.style.left = rect.left + "px"; dropBridge.style.top = rect.top + "px";
    dropBridge.style.width = rect.width + "px"; dropBridge.style.height = rect.height + "px";
  }
  function createDropBridge() {
    if (!frame || dropBridge) return;
    dropBridge = document.createElement("div"); dropBridge.className = "splitview-drop-bridge";
    document.body.appendChild(dropBridge); positionDropBridge();
  }
  function removeDropBridge() { if (dropBridge) dropBridge.remove(); dropBridge = null; }
  function paletteNodeFromEvent(event) {
    return event.target.closest && event.target.closest(".red-ui-palette-node[data-palette-type]");
  }
  function onPalettePress(event) {
    if (event.button !== 0 || !frame) return;
    const node = paletteNodeFromEvent(event); if (!node) return;
    const rect = node.getBoundingClientRect();
    paletteDrag = { nodeType: node.getAttribute("data-palette-type"), width: rect.width, height: rect.height };
    createDropBridge();
  }
  function onPaletteRelease(event) {
    if (!paletteDrag) return;
    if (frame) {
      const rect = frame.getBoundingClientRect();
      if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
        frame.contentWindow.postMessage({ source: PLUGIN_ID, type: "palette-drop", nodeType: paletteDrag.nodeType, width: paletteDrag.width, height: paletteDrag.height, x: event.clientX - rect.left, y: event.clientY - rect.top }, window.location.origin);
      }
    }
    paletteDrag = null; removeDropBridge();
  }
  function onMessage(event) {
    if (event.origin !== window.location.origin || !event.data || event.data.source !== PLUGIN_ID) return;
    if (event.data.type === "sidebar-action") {
      let selector = event.data.tab ? '.red-ui-sidebar-tab-bar button[data-tab-id="' + CSS.escape(event.data.tab) + '"]' : "";
      let button = selector ? document.querySelector(selector) : null;
      if (!button && event.data.label) button = Array.from(document.querySelectorAll(".red-ui-sidebar-tab-bar button")).find(function (item) { return item.getAttribute("aria-label") === event.data.label; });
      if (button) button.click();
    }
  }
  function onContext(event) {
    const tab = event.target.closest && event.target.closest(TAB); if (!tab || !tab.closest(TAB_LIST)) return;
    const id = tabId(tab); if (!id || id === activeId()) return;
    event.preventDefault(); event.stopImmediatePropagation(); openMenu(event, id);
  }
  function onTabPress(event) {
    if (event.button !== 2) return;
    const tab = event.target.closest && event.target.closest(TAB);
    if (!tab || !tab.closest(TAB_LIST)) return;
    const id = tabId(tab);
    if (!id || id === activeId()) return;
    // Node-RED activates workspace tabs on mousedown. Blocking the inactive
    // tab's secondary-button press here preserves the primary flow until the
    // contextmenu event opens our split-view choices.
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function start() {
    if (started) return; started = true;
    if (isChild()) { childStart(); return; }
    load();
    document.addEventListener("pointerdown", onTabPress, true);
    document.addEventListener("mousedown", onTabPress, true);
    document.addEventListener("contextmenu", onContext, true);
    document.addEventListener("mousedown", onPalettePress, true);
    document.addEventListener("mouseup", onPaletteRelease, true);
    window.addEventListener("message", onMessage);
    document.addEventListener("mousedown", function (event) { if (menu && menu[0] && !menu[0].contains(event.target)) removeMenu(); }, true);
    if (state.direction && state.primary && state.secondary) setTimeout(function () { const restored = Object.assign({}, state); selectFlow(restored.primary); openSplit(restored.secondary, restored.direction, restored.ratio); }, 500);
  }
  function stop() { if (!started) return; started = false; document.removeEventListener("pointerdown", onTabPress, true); document.removeEventListener("mousedown", onTabPress, true); document.removeEventListener("contextmenu", onContext, true); document.removeEventListener("mousedown", onPalettePress, true); document.removeEventListener("mouseup", onPaletteRelease, true); window.removeEventListener("message", onMessage); removeMenu(); closeSplit(false); if (observer) observer.disconnect(); }
  if (window.RED && RED.plugins && typeof RED.plugins.registerPlugin === "function") RED.plugins.registerPlugin(PLUGIN_ID, { type: "splitview", name: "Split View", onadd: start, onremove: stop }); else $(start);
})();

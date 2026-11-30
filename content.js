(() => {
  "use strict";

  const panelSelector = '[aria-label="Document tabs"]';
  const treeSelector = '[role="tree"]';
  const rowSelector = '[role="treeitem"]';
  const groupSelector = '[role="group"]';
  const scopeSelector = treeSelector + ", " + groupSelector;
  const toggleSelector = '[role="button"][aria-label="Subtabs"][aria-expanded]';

  const filteredAttribute = "data-bgdt-filtered";
  const normalize = (text) => text.normalize("NFC").toLocaleLowerCase();

  let current;
  let updateFrame;

  function readTabs(tree) {
    const tabs = [];
    const byScope = new Map();
    const groupsByScope = new Map();

    for (const node of tree.querySelectorAll(rowSelector + ", " + groupSelector)) {
      const scope = node.parentElement.closest(scopeSelector);
      if (node.matches(groupSelector)) {
        if (!groupsByScope.has(scope)) groupsByScope.set(scope, []);
        groupsByScope.get(scope).push(node);
        continue;
      }

      const name = node.getAttribute("aria-label")?.trim();
      if (!name) continue;
      const tab = { row: node, name, index: tabs.length, parent: null, unit: node };
      tabs.push(tab);
      if (!byScope.has(scope)) byScope.set(scope, []);
      byScope.get(scope).push(tab);
    }

    for (const [scope, peers] of byScope) {
      for (const tab of peers) {
        // Include siblings such as the tab's outline, while leaving other tabs alone.
        for (let wrapper = tab.row.parentElement; wrapper !== scope;
             wrapper = wrapper.parentElement) {
          if (peers.some((peer) => peer !== tab && wrapper.contains(peer.row))) break;
          tab.unit = wrapper;
        }
      }
    }

    for (const [scope, groups] of groupsByScope) {
      const peers = byScope.get(scope) ?? [];
      for (const group of groups) {
        // Docs can put the child group beside the wrapper containing its parent row.
        let owner = peers.find((tab) => tab.row.contains(group));
        for (let wrapper = group.parentElement; !owner && wrapper !== scope;
             wrapper = wrapper.parentElement) {
          const enclosed = peers.filter((tab) => wrapper.contains(tab.row));
          if (enclosed.length > 1) break;
          if (enclosed.length === 1 &&
              (enclosed[0].row.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING) &&
              groups.filter((candidate) => wrapper.contains(candidate)).length === 1) {
            owner = enclosed[0];
          }
        }
        for (const child of byScope.get(group) ?? []) child.parent = owner ?? null;
      }
    }

    return tabs.filter((tab) => {
      tab.path = [];
      for (let item = tab; item; item = item.parent) tab.path.unshift(item);
      // Require a complete path so a hidden row is never mistaken for a root tab.
      return tab.path[0].row.parentElement.closest(scopeSelector) === tree;
    });
  }

  function subtabsToggle(tab) {
    const toggles = [...tab.row.querySelectorAll(toggleSelector)].filter((toggle) =>
      toggle.closest(rowSelector) === tab.row &&
      toggle.getAttribute("aria-hidden") !== "true"
    );
    return toggles.length === 1 ? toggles[0] : null;
  }

  const tabKey = (tab) => JSON.stringify(tab.path.map(({ index, name }) => [index, name]));

  function findHeader(tree) {
    const panel = tree.closest(panelSelector);
    const name = panel.getAttribute("aria-label");
    const titleSelector = ':is([role="heading"], h1, h2, h3, h4, h5, h6)';
    const addSelector = ':is(button, [role="button"])[aria-label="Add tab"]';

    for (let section = tree; section && section !== panel; section = section.parentElement) {
      for (let sibling = section.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        const titles = sibling.matches(titleSelector) ? [sibling] : sibling.querySelectorAll(titleSelector);
        const title = [...titles].find((element) => element.textContent.trim() === name);
        if (!title) continue;

        const add = [...sibling.querySelectorAll(addSelector)].find((element) =>
          element.getClientRects().length && getComputedStyle(element).visibility === "visible" &&
          !element.closest('[aria-hidden="true"]')
        );
        if (add) {
          // Mount next to the title and Add tab control, in their nearest shared container.
          let container = title.parentElement;
          while (!container.contains(add)) container = container.parentElement;
          return { container, before: null };
        }

        // Keep the viewer toolbar beside the title when the Add tab control is absent.
        return {
          container: title.parentElement,
          before: sibling === title ? section : null
        };
      }
    }
    return null;
  }

  function buildSearch(tree, { container, before }) {
    applyFilter(tree, new Set());
    container.querySelector(":scope > .bgdt-search")?.remove();
    const host = document.createElement("div");
    host.className = "bgdt-search";

    const field = document.createElement("input");
    field.type = "search";
    field.placeholder = "Search tabs";
    field.setAttribute("aria-label", "Search tabs");
    field.autocomplete = "off";

    const collapse = document.createElement("button");
    collapse.type = "button";
    collapse.textContent = "Collapse all";
    collapse.title = "Collapse all document tabs";

    const controls = document.createElement("div");
    controls.className = "bgdt-controls";
    controls.append(field, collapse);

    const status = document.createElement("div");
    status.setAttribute("role", "status");
    status.hidden = true;

    host.append(controls, status);
    if (!before) container.setAttribute("data-bgdt-header-row", "");
    container.insertBefore(host, before);

    const view = {
      tree, container, host, field, collapse, status,
      query: "", opened: new Set(), attempted: new Set(), busy: false
    };
    collapse.addEventListener("click", () => {
      field.value = "";
      collapseBranches(view, true);
    });
    return view;
  }

  function handleSearchKey(view, event) {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      view.field.value = "";
      render(view);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "Enter") return;

    const first = readTabs(view.tree).find((tab) =>
      view.query && normalize(tab.name).includes(view.query) && tab.row.getClientRects().length
    );
    if (!first) return;
    event.preventDefault();
    if (event.key === "Enter") first.row.click();
    else first.row.focus();
  }

  // Register before Docs' editor listeners. Keep the input's native editing and IME defaults.
  for (const type of ["keydown", "keypress", "keyup", "beforeinput", "input",
    "compositionstart", "compositionupdate", "compositionend", "copy", "cut", "paste",
    "pointerdown", "mousedown", "click"]) {
    window.addEventListener(type, (event) => {
      const view = current;
      if (!view || event.target !== view.field) return;
      event.stopImmediatePropagation();

      if (type === "pointerdown") view.field.focus({ preventScroll: true });
      if (type === "keydown") handleSearchKey(view, event);
      if (type === "input") render(view);
    }, true);
  }

  function clickSubtabs(view, toggle) {
    const searchFocused = document.activeElement === view.field;
    toggle.click();
    if (searchFocused && view.field.isConnected && document.activeElement !== view.field) {
      view.field.focus({ preventScroll: true });
    }
  }

  function applyFilter(tree, hidden) {
    for (const element of tree.querySelectorAll(`[${filteredAttribute}]`)) {
      if (!hidden.has(element)) element.removeAttribute(filteredAttribute);
    }
    for (const element of hidden) element.toggleAttribute(filteredAttribute, true);
  }

  async function collapseBranches(view, all) {
    if (view.busy) return;
    view.busy = true;
    view.collapse.disabled = true;
    if (all) render(view);
    const tabs = readTabs(view.tree);
    const selectedPath = new Set(
      (tabs.find((tab) => tab.row.getAttribute("aria-selected") === "true")?.path ?? [])
        .map(tabKey)
    );
    const toCollapse = new Set(tabs.filter((tab) => {
      const key = tabKey(tab);
      return all || (view.opened.has(key) && !selectedPath.has(key));
    }).map(tabKey));
    view.opened.clear();

    try {
      // Work from the leaves up so a parent cannot hide a child toggle mid-collapse.
      while (current === view && view.tree.isConnected && toCollapse.size) {
        const target = readTabs(view.tree).reverse().find((tab) =>
          toCollapse.has(tabKey(tab)) &&
          subtabsToggle(tab)?.getAttribute("aria-expanded") === "true"
        );
        if (!target) break;
        toCollapse.delete(tabKey(target));
        clickSubtabs(view, subtabsToggle(target));
        await new Promise(requestAnimationFrame);
      }
    } finally {
      view.busy = false;
      view.collapse.disabled = false;
      if (current === view) render(view);
    }
  }

  function render(view) {
    const query = normalize(view.field.value.trim());
    if (query !== view.query) {
      view.query = query;
      view.attempted.clear();
    }

    if (!query) {
      applyFilter(view.tree, new Set());
      view.status.hidden = true;
      if (view.opened.size && !view.busy) collapseBranches(view, false);
      return;
    }

    const tabs = readTabs(view.tree);
    const matches = tabs.filter((tab) => normalize(tab.name).includes(query));
    const visible = new Set(matches.flatMap((tab) => tab.path));
    const parents = new Set(matches.flatMap((tab) => tab.path.slice(0, -1)));

    applyFilter(view.tree, new Set(tabs.filter((tab) => !visible.has(tab)).map((tab) => tab.unit)));
    view.status.textContent = matches.length ? "" : "No matching tabs";
    view.status.hidden = Boolean(matches.length);
    if (view.busy) return;

    // A nested toggle becomes usable after its outer branch has rendered.
    for (const tab of parents) {
      const key = tabKey(tab);
      const toggle = subtabsToggle(tab);
      if (toggle?.getAttribute("aria-expanded") === "true") {
        view.attempted.delete(key);
        continue;
      }
      if (view.attempted.has(key) || toggle?.getAttribute("aria-expanded") !== "false" ||
          !toggle.getClientRects().length) continue;
      view.attempted.add(key);
      view.opened.add(key);
      clickSubtabs(view, toggle);
    }
  }

  function update() {
    updateFrame = undefined;
    const candidates = [...document.querySelectorAll(panelSelector + " " + treeSelector)];
    const visibleTree = candidates.find((candidate) =>
      candidate.querySelector(rowSelector) && candidate.getClientRects().length
    );
    // Docs can briefly hide the existing tree while laying out the editor.
    const tree = visibleTree ?? (candidates.includes(current?.tree) ? current.tree : undefined);
    const header = tree ? findHeader(tree) : null;
    if (current?.tree !== tree || current?.container !== header?.container ||
        (current && current.host.parentElement !== current.container)) {
      if (current) {
        applyFilter(current.tree, new Set());
        current.container.removeAttribute("data-bgdt-header-row");
        current.host.remove();
      }
      current = header ? buildSearch(tree, header) : undefined;
    }
    if (current?.query) render(current);
  }

  function start() {
    new MutationObserver((mutations) => {
      if (updateFrame !== undefined) return;
      if (mutations.every(({ target }) => current?.host.contains(target))) return;
      if (current?.tree.isConnected && current.host.isConnected &&
          !mutations.some(({ target }) => current.tree.contains(target) ||
            current.container.contains(target) ||
            (target instanceof Element &&
              (target.contains(current.tree) || target.contains(current.container))))) return;
      updateFrame = requestAnimationFrame(update);
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["role", "aria-label", "aria-selected", "aria-expanded", "aria-hidden", "hidden"]
    });

    update();
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();

(() => {
  "use strict";

  const panelSelector = '[aria-label="Document tabs"]';
  const treeSelector = '[role="tree"]';
  const rowSelector = '[role="treeitem"]';
  const groupSelector = '[role="group"]';
  const scopeSelector = treeSelector + ", " + groupSelector;
  const toggleSelector = '[role="button"][aria-label="Subtabs"][aria-expanded]';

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
      const tab = { row: node, name, index: tabs.length, parent: null };
      tabs.push(tab);
      if (!byScope.has(scope)) byScope.set(scope, []);
      byScope.get(scope).push(tab);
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

  function button(label) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    return element;
  }

  function buildSearch(tree) {
    const host = document.createElement("div");
    host.className = "bgdt-search";

    const field = document.createElement("input");
    field.type = "search";
    field.placeholder = "Search tabs";
    field.setAttribute("aria-label", "Search tabs");
    field.autocomplete = "off";

    const status = document.createElement("div");
    status.setAttribute("role", "status");
    status.hidden = true;

    const results = document.createElement("ul");
    results.setAttribute("aria-label", "Matching document tabs");
    results.hidden = true;

    host.append(field, status, results);
    tree.before(host);

    const view = { tree, host, field, status, results, signature: "", opening: false };
    field.addEventListener("input", () => render(view));
    host.addEventListener("keydown", (event) => {
      event.stopPropagation();
      const buttons = [...results.querySelectorAll("button")];
      const focused = buttons.indexOf(document.activeElement);
      switch (event.key) {
        case "Escape":
          field.value = "";
          render(view);
          field.focus();
          break;
        case "ArrowDown":
          if (!buttons.length) return;
          event.preventDefault();
          buttons[Math.min(focused + 1, buttons.length - 1)].focus();
          break;
        case "ArrowUp":
          if (focused < 0) return;
          event.preventDefault();
          (buttons[focused - 1] ?? field).focus();
          break;
        case "Enter":
          if (event.target !== field || !buttons.length || event.isComposing) return;
          event.preventDefault();
          buttons[0].click();
          break;
      }
    });
    for (const type of ["keyup", "keypress"]) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }
    return view;
  }

  const normalize = (text) => text.normalize("NFC").toLocaleLowerCase();
  const identity = (tab) => tab.path.map(({ index, name }) => [index, name]);

  function render(view) {
    if (view.opening) return;
    const query = normalize(view.field.value.trim());
    const matches = query
      ? readTabs(view.tree).filter((tab) => normalize(tab.name).includes(query))
      : [];
    const signature = JSON.stringify([query, matches.map(identity)]);
    if (signature === view.signature) return;
    view.signature = signature;
    view.results.replaceChildren();
    view.results.hidden = !matches.length;
    view.status.textContent = matches.length ? "" : "No matching tabs";
    view.status.hidden = !query || Boolean(matches.length);

    for (const tab of matches) {
      const item = document.createElement("li");
      const result = button(tab.name);
      if (tab.parent) {
        const path = document.createElement("span");
        path.textContent = tab.path.slice(0, -1).map(({ name }) => name).join(" › ");
        result.prepend(path);
        result.setAttribute("aria-label", tab.path.map(({ name }) => name).join(" › "));
      }
      result.addEventListener("click", () => openTab(view, identity(tab)));
      item.append(result);
      view.results.append(item);
    }
  }

  function findTab(view, path) {
    if (current !== view || !view.tree.isConnected) return null;
    return readTabs(view.tree).find((tab) =>
      tab.path.length === path.length &&
      tab.path.every((part, depth) => part.index === path[depth][0] &&
        part.name === path[depth][1])
    );
  }

  async function waitFor(view, check) {
    const deadline = performance.now() + 1500;
    while (current === view && view.tree.isConnected) {
      const result = check();
      if (result) return result;
      if (performance.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    return null;
  }

  async function openTab(view, path) {
    if (view.opening) return;
    view.opening = true;
    try {
      for (let depth = 0; depth + 1 < path.length; depth++) {
        const tab = findTab(view, path.slice(0, depth + 1));
        if (!tab) return;
        const toggles = [...tab.row.querySelectorAll(toggleSelector)].filter((toggle) =>
          toggle.closest(rowSelector) === tab.row &&
          toggle.getAttribute("aria-hidden") !== "true" &&
          toggle.getClientRects().length
        );
        if (toggles.length !== 1) return;
        const [toggle] = toggles;
        if (toggle.getAttribute("aria-expanded") === "false") toggle.click();
        const childVisible = await waitFor(view, () =>
          findTab(view, path.slice(0, depth + 2))?.row.getClientRects().length
        );
        if (!childVisible) return;
      }

      const target = findTab(view, path)?.row;
      if (!target?.getClientRects().length) return;
      target.click();

      const selected = await waitFor(view, () => {
        const row = findTab(view, path)?.row;
        return row?.getAttribute("aria-selected") === "true" ? row : null;
      });
      if (!selected) return;
      view.field.value = "";
      selected.focus({ preventScroll: true });
      selected.scrollIntoView({ block: "nearest" });
    } finally {
      view.opening = false;
      if (current === view && view.tree.isConnected) {
        render(view);
        if (view.field.value.trim()) {
          view.status.textContent = "Couldn’t open this tab. Try again.";
          view.status.hidden = false;
        }
      }
    }
  }

  function update() {
    updateFrame = undefined;
    const tree = [...document.querySelectorAll(panelSelector + " " + treeSelector)]
      .find((candidate) => candidate.querySelector(rowSelector) && candidate.getClientRects().length);
    if (current?.tree !== tree || (tree && !current.host.isConnected)) {
      current?.host.remove();
      current = tree ? buildSearch(tree) : undefined;
    }
    if (current) render(current);
  }

  new MutationObserver((mutations) => {
    if (updateFrame !== undefined) return;
    if (mutations.every(({ target }) => current?.host.contains(target))) return;
    if (current?.tree.isConnected && current.host.isConnected &&
        !mutations.some(({ target }) => current.tree.contains(target) ||
          (target instanceof Element && target.contains(current.tree)))) return;
    updateFrame = requestAnimationFrame(update);
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["role", "aria-label", "aria-selected", "aria-expanded", "aria-hidden", "hidden"]
  });

  update();
})();

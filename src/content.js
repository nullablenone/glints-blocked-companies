(function () {
  "use strict";

  const Shared = globalThis.GlintsBlockerShared;
  if (!Shared) return;

  const HIDDEN_CLASS = "glints-blocker-hidden";
  const DIMMED_CLASS = "glints-blocker-dimmed";
  const CARD_CLASS = "glints-blocker-card";
  const RELATIVE_CLASS = "glints-blocker-relative";
  const BTN_CLASS = "glints-blocker-btn";
  const BTN_UNBLOCK_CLASS = "glints-blocker-btn--unblock";

  const MSG_SOURCE_MAIN = "glints-blocker-main";
  const MSG_SOURCE_ISOLATED = "glints-blocker-isolated";
  const TARGET_ORIGIN =
    window.location.origin && window.location.origin !== "null" ? window.location.origin : "*";

  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "LINK",
    "META",
    "NOSCRIPT",
    "SVG",
    "PATH",
    "IMG",
    "SOURCE",
    "BR",
    "HR"
  ]);

  const CARD_SELECTORS = [
    "div.compact_job_card",
    '[class*="CompactJobCardWrapper"]',
    '[class*="JobcardContainer"]',
    '[class*="JobCardContainer"]',
    '[class*="OpportunityCard"]'
  ].join(", ");

  let currentSettings = Shared.sanitizeSettings(Shared.DEFAULT_SETTINGS);
  let settingsLoaded = false;
  let toastTimer = null;
  let lastUrl = location.href;
  let apiFilteredCount = 0;
  let lastStats = { hiddenCount: 0, totalCards: 0 };

  const positionedCards = new WeakSet();

  function syncSettingsToMain() {
    window.postMessage(
      {
        source: MSG_SOURCE_ISOLATED,
        type: "SETTINGS_SYNC",
        settings: {
          enabled: currentSettings.enabled,
          matchMode: currentSettings.matchMode,
          hideMode: currentSettings.hideMode,
          blockedCompanies: currentSettings.blockedCompanies
        }
      },
      TARGET_ORIGIN
    );
  }

  function isIgnoredLandmark(el) {
    return Boolean(el && el.closest && el.closest('header, nav, footer, [role="navigation"], [role="banner"]'));
  }

  function normalizePath(href) {
    if (!href) return "";
    try {
      const url = new URL(href, location.origin);
      return url.pathname.replace(/\/+$/, "").toLowerCase();
    } catch (_err) {
      return href.split("?")[0].split("#")[0].replace(/\/+$/, "").toLowerCase();
    }
  }

  function getCardLinkSets(container) {
    const jobs = new Set();
    const companies = new Set();
    const anchors = container.querySelectorAll('a[href*="/opportunities/jobs/"], a[href*="/companies/"]');
    for (const a of anchors) {
      const href = a.getAttribute("href") || "";
      const path = normalizePath(href);
      if (!path) continue;
      if (path.includes("/opportunities/jobs/")) {
        jobs.add(path);
      } else if (path.includes("/companies/")) {
        companies.add(path);
      }
    }
    if (container.tagName === "A") {
      const path = normalizePath(container.getAttribute("href") || "");
      if (path.includes("/opportunities/jobs/")) jobs.add(path);
      if (path.includes("/companies/")) companies.add(path);
    }
    return { jobs, companies };
  }

  function isSingleCardContainer(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    if (isIgnoredLandmark(el)) return false;
    const { jobs, companies } = getCardLinkSets(el);
    return jobs.size <= 1 && companies.size <= 1 && (jobs.size === 1 || companies.size === 1);
  }

  function isCompanyProfilePage() {
    return /\/companies\/[^/]+/i.test(location.pathname);
  }

  function findAncestorCard(companyLink) {
    let best = null;
    let current = companyLink.parentElement;
    const onCompanyPage = isCompanyProfilePage();

    for (let depth = 0; depth < 8 && current; depth++) {
      const tag = current.tagName;
      if (
        tag === "BODY" ||
        tag === "HTML" ||
        tag === "MAIN" ||
        tag === "UL" ||
        tag === "OL" ||
        tag === "SECTION"
      ) {
        break;
      }
      if (isIgnoredLandmark(current)) break;

      const { jobs, companies } = getCardLinkSets(current);
      if (jobs.size > 1 || companies.size > 1) {
        break;
      }

      if (onCompanyPage && jobs.size === 0) {
        current = current.parentElement;
        continue;
      }

      const hasCardSignal =
        jobs.size === 1 ||
        tag === "LI" ||
        tag === "ARTICLE" ||
        /card|item|wrapper/i.test(current.className || "") ||
        Boolean(current.querySelector("h2, h3, h4"));

      if (hasCardSignal && companies.size <= 1) {
        best = current;
      }
      current = current.parentElement;
    }
    return best;
  }

  function dedupeOutermostCards(candidates) {
    if (candidates.size <= 1) return Array.from(candidates);
    const list = Array.from(candidates);
    return list.filter((el) => !list.some((other) => other !== el && other.contains(el)));
  }

  function collectJobCards() {
    const candidates = new Set();

    const explicitCards = document.querySelectorAll(CARD_SELECTORS);
    for (const el of explicitCards) {
      if (isSingleCardContainer(el)) {
        candidates.add(el);
      }
    }

    const companyLinks = document.querySelectorAll('a[href*="/companies/"]');
    for (const link of companyLinks) {
      if (isIgnoredLandmark(link)) continue;
      let alreadyCovered = false;
      for (const c of candidates) {
        if (c.contains(link)) {
          alreadyCovered = true;
          break;
        }
      }
      if (alreadyCovered) continue;

      const ancestor = findAncestorCard(link);
      if (ancestor && isSingleCardContainer(ancestor)) {
        candidates.add(ancestor);
      }
    }

    return dedupeOutermostCards(candidates);
  }

  function collectCardsFromAddedNodes(mutations) {
    const candidates = new Set();

    for (let mIdx = 0; mIdx < mutations.length; mIdx++) {
      const m = mutations[mIdx];
      if (m.type !== "childList" || !m.addedNodes || m.addedNodes.length === 0) continue;

      for (let nIdx = 0; nIdx < m.addedNodes.length; nIdx++) {
        const node = m.addedNodes[nIdx];
        if (isOwnNode(node)) continue;

        if (node.nodeType !== Node.ELEMENT_NODE) {
          if (m.target && m.target.nodeType === Node.ELEMENT_NODE && !isOwnNode(m.target)) {
            const parentCard = m.target.closest(`.${CARD_CLASS}`);
            if (parentCard && isSingleCardContainer(parentCard)) {
              candidates.add(parentCard);
            }
          }
          continue;
        }

        if (SKIP_TAGS.has(node.tagName) || isIgnoredLandmark(node)) continue;

        // If node was inserted into an existing managed card, re-evaluate that card
        const existingParentCard = node.closest(`.${CARD_CLASS}`);
        if (existingParentCard && isSingleCardContainer(existingParentCard)) {
          candidates.add(existingParentCard);
          continue;
        }

        if (node.matches && node.matches(CARD_SELECTORS) && isSingleCardContainer(node)) {
          candidates.add(node);
          continue;
        }

        const explicit = node.querySelectorAll(CARD_SELECTORS);
        for (let i = 0; i < explicit.length; i++) {
          const el = explicit[i];
          if (isSingleCardContainer(el)) {
            candidates.add(el);
          }
        }

        if (node.matches && node.matches('a[href*="/companies/"]')) {
          const ancestor = findAncestorCard(node);
          if (ancestor && isSingleCardContainer(ancestor)) {
            candidates.add(ancestor);
          }
        }

        const companyLinks = node.querySelectorAll('a[href*="/companies/"]');
        for (let i = 0; i < companyLinks.length; i++) {
          const link = companyLinks[i];
          if (isIgnoredLandmark(link)) continue;
          let covered = false;
          for (const c of candidates) {
            if (c.contains(link)) {
              covered = true;
              break;
            }
          }
          if (covered) continue;

          const ancestor = findAncestorCard(link);
          if (ancestor && isSingleCardContainer(ancestor)) {
            candidates.add(ancestor);
          }
        }
      }
    }

    if (candidates.size === 0) return [];
    return dedupeOutermostCards(candidates);
  }

  function extractCleanText(el) {
    if (!el) return "";
    const clone = el.cloneNode(true);
    const injected = clone.querySelectorAll(`.${BTN_CLASS}`);
    for (const node of injected) {
      node.remove();
    }
    return Shared.cleanDisplayName(clone.textContent || "");
  }

  function extractCompanyFromCard(card) {
    const companyAnchors = card.querySelectorAll('a[href*="/companies/"]');
    for (const a of companyAnchors) {
      const href = a.getAttribute("href") || "";
      let name = extractCleanText(a);
      if (!name) {
        const img = a.querySelector("img[alt]");
        if (img) name = Shared.cleanDisplayName(img.getAttribute("alt") || "");
      }
      if (name || href) {
        return { name, href };
      }
    }

    const fallbackSelectors = [
      '[class*="CompanyLink"]',
      '[class*="CompanyName"]',
      '[data-testid*="company"]'
    ];
    for (const sel of fallbackSelectors) {
      const el = card.querySelector(sel);
      if (el) {
        const name = extractCleanText(el);
        if (name) return { name, href: "" };
      }
    }

    return { name: "", href: "" };
  }

  function showToast(message, undoHandler) {
    if (!document.body) return;
    const existing = document.querySelector(".glints-blocker-toast");
    if (existing) existing.remove();
    if (toastTimer) clearTimeout(toastTimer);

    const toast = document.createElement("div");
    toast.className = "glints-blocker-toast";

    const text = document.createElement("span");
    text.className = "glints-blocker-toast-text";
    text.textContent = message;
    toast.appendChild(text);

    if (typeof undoHandler === "function") {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "glints-blocker-toast-undo";
      undoBtn.textContent = "Urungkan";
      undoBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toast.remove();
        undoHandler();
      });
      toast.appendChild(undoBtn);
    }

    document.body.appendChild(toast);
    toastTimer = setTimeout(() => {
      toast.remove();
    }, 4500);
  }

  function blockCompanyByName(companyName) {
    const cleaned = Shared.cleanDisplayName(companyName);
    if (!cleaned) return;

    const previous = currentSettings.blockedCompanies.slice();
    const updated = Shared.dedupeCompanies(previous.concat([cleaned]));
    Shared.saveSettings({ blockedCompanies: updated }).then((next) => {
      currentSettings = next;
      syncSettingsToMain();
      rescanAll();
      showToast(`"${cleaned}" diblokir`, () => {
        Shared.saveSettings({ blockedCompanies: previous }).then((restored) => {
          currentSettings = restored;
          syncSettingsToMain();
          rescanAll();
        });
      });
    });
  }

  function unblockRule(matchedRule) {
    if (!matchedRule) return;
    const normTarget = Shared.normalizeName(matchedRule);
    const updated = currentSettings.blockedCompanies.filter(
      (item) => Shared.normalizeName(item) !== normTarget
    );
    Shared.saveSettings({ blockedCompanies: updated }).then((next) => {
      currentSettings = next;
      syncSettingsToMain();
      rescanAll();
    });
  }

  function stopCardClick(e) {
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === "function") {
      e.stopImmediatePropagation();
    }
  }

  function ensureQuickButton(card, companyName, isBlocked, matchedRule) {
    const existingBtn = card.querySelector(`:scope > .${BTN_CLASS}`);

    if (!currentSettings.enabled || !currentSettings.showQuickBlockButton || !companyName) {
      if (existingBtn) existingBtn.remove();
      return;
    }

    if (isBlocked && currentSettings.hideMode === "hide") {
      if (existingBtn) existingBtn.remove();
      return;
    }

    const btn = existingBtn || document.createElement("button");
    btn.type = "button";
    btn.className = isBlocked ? `${BTN_CLASS} ${BTN_UNBLOCK_CLASS}` : BTN_CLASS;
    btn.textContent = isBlocked ? "Buka Blokir" : "✕ Blokir";
    btn.title = isBlocked
      ? `Buka blokir "${matchedRule || companyName}"`
      : `Blokir perusahaan "${companyName}"`;

    if (!existingBtn) {
      btn.addEventListener("mousedown", stopCardClick);
      btn.addEventListener("pointerdown", stopCardClick);
      btn.addEventListener("click", (e) => {
        stopCardClick(e);
        const mode = btn.dataset.mode;
        const name = btn.dataset.company || "";
        const rule = btn.dataset.rule || "";
        if (mode === "unblock") {
          unblockRule(rule || name);
        } else {
          blockCompanyByName(name);
        }
      });
      card.appendChild(btn);
    }

    btn.dataset.mode = isBlocked ? "unblock" : "block";
    btn.dataset.company = companyName;
    btn.dataset.rule = matchedRule || "";
  }

  function clearAllManagedState() {
    const managedCards = document.querySelectorAll(`.${CARD_CLASS}`);
    for (const card of managedCards) {
      card.classList.remove(HIDDEN_CLASS, DIMMED_CLASS, CARD_CLASS, RELATIVE_CLASS);
    }
    const buttons = document.querySelectorAll(`.${BTN_CLASS}`);
    for (const btn of buttons) {
      btn.remove();
    }
  }

  function processCards(cards) {
    if (!cards || cards.length === 0) return;

    const evaluated = [];
    const needPositionCheck = [];

    // Pass 1: Evaluate blocking & apply hide/dim classes immediately (zero layout reads)
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      card.classList.add(CARD_CLASS);
      const { name, href } = extractCompanyFromCard(card);
      const result = Shared.isCompanyBlocked(
        name,
        href,
        currentSettings.blockedCompanies,
        currentSettings.matchMode
      );

      if (result.blocked) {
        if (currentSettings.hideMode === "dim") {
          card.classList.remove(HIDDEN_CLASS);
          card.classList.add(DIMMED_CLASS);
        } else {
          card.classList.remove(DIMMED_CLASS);
          card.classList.add(HIDDEN_CLASS);
        }
      } else {
        card.classList.remove(HIDDEN_CLASS, DIMMED_CLASS);
      }

      const label = name || Shared.extractCompanySlug(href);
      const needsBtn =
        currentSettings.enabled &&
        currentSettings.showQuickBlockButton &&
        Boolean(label) &&
        !(result.blocked && currentSettings.hideMode === "hide");

      if (needsBtn && !positionedCards.has(card)) {
        needPositionCheck.push(card);
      }

      evaluated.push({ card, label, blocked: result.blocked, matchedRule: result.matchedRule });
    }

    // Pass 2: Batch style reads before writes to avoid layout thrashing
    if (needPositionCheck.length > 0) {
      const toMarkRelative = [];
      for (let i = 0; i < needPositionCheck.length; i++) {
        const card = needPositionCheck[i];
        positionedCards.add(card);
        if (getComputedStyle(card).position === "static") {
          toMarkRelative.push(card);
        }
      }
      for (let i = 0; i < toMarkRelative.length; i++) {
        toMarkRelative[i].classList.add(RELATIVE_CLASS);
      }
    }

    // Pass 3: Update quick action buttons
    for (let i = 0; i < evaluated.length; i++) {
      const item = evaluated[i];
      ensureQuickButton(item.card, item.label, item.blocked, item.matchedRule);
    }
  }

  function rescanAll() {
    if (!currentSettings.enabled) {
      clearAllManagedState();
      lastStats = { hiddenCount: 0, totalCards: collectJobCards().length };
      return lastStats;
    }

    const cards = collectJobCards();
    const cardSet = new Set(cards);

    for (const oldCard of document.querySelectorAll(`.${CARD_CLASS}`)) {
      if (!cardSet.has(oldCard)) {
        oldCard.classList.remove(HIDDEN_CLASS, DIMMED_CLASS, CARD_CLASS, RELATIVE_CLASS);
        const oldBtn = oldCard.querySelector(`:scope > .${BTN_CLASS}`);
        if (oldBtn) oldBtn.remove();
      }
    }

    processCards(cards);

    let domHiddenCount = 0;
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].classList.contains(HIDDEN_CLASS) || cards[i].classList.contains(DIMMED_CLASS)) {
        domHiddenCount++;
      }
    }

    const effectiveApiFiltered =
      currentSettings.enabled && currentSettings.hideMode === "hide" ? apiFilteredCount : 0;

    lastStats = {
      hiddenCount: domHiddenCount + effectiveApiFiltered,
      totalCards: cards.length + effectiveApiFiltered
    };
    return lastStats;
  }

  function isOwnNode(node) {
    return (
      Boolean(node) &&
      node.nodeType === Node.ELEMENT_NODE &&
      (node.classList.contains(BTN_CLASS) || node.classList.contains("glints-blocker-toast"))
    );
  }

  function handleUrlChange() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    apiFilteredCount = 0;
    window.postMessage({ source: MSG_SOURCE_ISOLATED, type: "RESET_API_STATS" }, TARGET_ORIGIN);
    if (settingsLoaded) {
      rescanAll();
    }
  }

  function setupObservers() {
    const observer = new MutationObserver((mutations) => {
      if (!settingsLoaded || !currentSettings.enabled) return;
      const newCards = collectCardsFromAddedNodes(mutations);
      if (newCards.length > 0) {
        processCards(newCards);
      }
    });

    const target = document.documentElement || document;
    if (target) {
      observer.observe(target, { childList: true, subtree: true });
    }

    window.addEventListener("DOMContentLoaded", () => {
      if (settingsLoaded) rescanAll();
    });
    window.addEventListener("popstate", handleUrlChange);
    window.addEventListener("hashchange", handleUrlChange);
    setInterval(handleUrlChange, 500);
  }

  function setupStorageAndMessages() {
    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object" || msg.source !== MSG_SOURCE_MAIN) return;

      if (msg.type === "REQUEST_SETTINGS") {
        if (settingsLoaded) {
          syncSettingsToMain();
        }
      } else if (msg.type === "API_STATS") {
        if (msg.url === location.href) {
          apiFilteredCount = Number(msg.filteredCount) || 0;
        }
      }
    });

    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[Shared.STORAGE_KEY]) {
          currentSettings = Shared.sanitizeSettings(changes[Shared.STORAGE_KEY].newValue);
          settingsLoaded = true;
          syncSettingsToMain();
          rescanAll();
        }
      });
    }

    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || typeof msg !== "object") return false;
        if (msg.type === "GET_STATS" || msg.type === "RESCAN") {
          const stats = rescanAll();
          sendResponse({
            hiddenCount: stats.hiddenCount,
            totalCards: stats.totalCards,
            url: location.href
          });
          return true;
        }
        return false;
      });
    }
  }

  setupObservers();
  setupStorageAndMessages();

  Shared.loadSettings().then((settings) => {
    currentSettings = settings;
    settingsLoaded = true;
    syncSettingsToMain();
    rescanAll();
  });
})();

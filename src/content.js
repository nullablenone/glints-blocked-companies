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

  const CARD_SELECTORS = [
    "div.compact_job_card",
    '[class*="CompactJobCardWrapper"]',
    '[class*="JobcardContainer"]',
    '[class*="JobCardContainer"]',
    '[class*="OpportunityCard"]'
  ].join(", ");

  let currentSettings = Shared.sanitizeSettings(Shared.DEFAULT_SETTINGS);
  let scanTimer = null;
  let toastTimer = null;
  let lastUrl = location.href;
  let lastStats = { hiddenCount: 0, totalCards: 0 };

  function isIgnoredLandmark(el) {
    return Boolean(el.closest('header, nav, footer, [role="navigation"], [role="banner"]'));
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

  function collectJobCards() {
    const candidates = new Set();

    // Strategy 1: Known Glints job card selectors
    const explicitCards = document.querySelectorAll(CARD_SELECTORS);
    for (const el of explicitCards) {
      if (isSingleCardContainer(el)) {
        candidates.add(el);
      }
    }

    // Strategy 2: Structural fallback from company links
    const companyLinks = document.querySelectorAll('a[href*="/companies/"]');
    for (const link of companyLinks) {
      if (isIgnoredLandmark(link)) continue;
      // Skip if already inside an explicit candidate card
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

    // Remove nested duplicates (keep outermost valid single card)
    const list = Array.from(candidates);
    return list.filter((el) => !list.some((other) => other !== el && other.contains(el)));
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
      applyBlocking();
      showToast(`"${cleaned}" diblokir`, () => {
        Shared.saveSettings({ blockedCompanies: previous }).then((restored) => {
          currentSettings = restored;
          applyBlocking();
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
      applyBlocking();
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

    if (getComputedStyle(card).position === "static") {
      card.classList.add(RELATIVE_CLASS);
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

  function applyBlocking() {
    if (!currentSettings.enabled) {
      clearAllManagedState();
      lastStats = { hiddenCount: 0, totalCards: collectJobCards().length };
      return lastStats;
    }

    const cards = collectJobCards();
    const cardSet = new Set(cards);

    // Clean up stale managed cards that are no longer recognized
    for (const oldCard of document.querySelectorAll(`.${CARD_CLASS}`)) {
      if (!cardSet.has(oldCard)) {
        oldCard.classList.remove(HIDDEN_CLASS, DIMMED_CLASS, CARD_CLASS, RELATIVE_CLASS);
        const oldBtn = oldCard.querySelector(`:scope > .${BTN_CLASS}`);
        if (oldBtn) oldBtn.remove();
      }
    }

    let hiddenCount = 0;

    for (const card of cards) {
      card.classList.add(CARD_CLASS);
      const { name, href } = extractCompanyFromCard(card);
      const result = Shared.isCompanyBlocked(
        name,
        href,
        currentSettings.blockedCompanies,
        currentSettings.matchMode
      );

      if (result.blocked) {
        hiddenCount++;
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

      ensureQuickButton(card, name || Shared.extractCompanySlug(href), result.blocked, result.matchedRule);
    }

    lastStats = { hiddenCount, totalCards: cards.length };
    return lastStats;
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (location.href !== lastUrl) {
        lastUrl = location.href;
      }
      applyBlocking();
    }, 90);
  }

  function isOwnNode(node) {
    return (
      node.nodeType === Node.ELEMENT_NODE &&
      (node.classList.contains(BTN_CLASS) || node.classList.contains("glints-blocker-toast"))
    );
  }

  function setupObservers() {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList") {
          const changed = Array.from(m.addedNodes).concat(Array.from(m.removedNodes));
          if (changed.some((n) => !isOwnNode(n))) {
            scheduleScan();
            return;
          }
        }
      }
    });

    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    window.addEventListener("popstate", scheduleScan);
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        scheduleScan();
      }
    }, 700);
  }

  function setupStorageAndMessages() {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[Shared.STORAGE_KEY]) {
          currentSettings = Shared.sanitizeSettings(changes[Shared.STORAGE_KEY].newValue);
          applyBlocking();
        }
      });
    }

    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || typeof msg !== "object") return false;
        if (msg.type === "GET_STATS" || msg.type === "RESCAN") {
          const stats = applyBlocking();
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

  Shared.loadSettings().then((settings) => {
    currentSettings = settings;
    applyBlocking();
    setupObservers();
    setupStorageAndMessages();
  });
})();

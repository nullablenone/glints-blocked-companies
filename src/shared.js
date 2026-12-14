(function (root) {
  "use strict";

  const STORAGE_KEY = "glintsBlockerSettings";

  const DEFAULT_SETTINGS = {
    enabled: true,
    matchMode: "contains", // "contains" | "exact"
    hideMode: "hide", // "hide" | "dim"
    showQuickBlockButton: true,
    blockedCompanies: []
  };

  function cleanDisplayName(name) {
    if (typeof name !== "string") return "";
    return name.replace(/\s+/g, " ").trim();
  }

  function normalizeName(name) {
    return cleanDisplayName(name).toLowerCase();
  }

  function extractCompanySlug(href) {
    if (typeof href !== "string" || !href) return "";
    const match = href.match(/\/companies\/([^/?#]+)/i);
    if (!match || !match[1]) return "";
    try {
      return decodeURIComponent(match[1]).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    } catch (_err) {
      return match[1].replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    }
  }

  function dedupeCompanies(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const result = [];
    for (const item of list) {
      const display = cleanDisplayName(item);
      if (!display) continue;
      const key = display.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(display);
    }
    return result;
  }

  function parseBulkInput(rawText) {
    if (typeof rawText !== "string") return [];
    return dedupeCompanies(rawText.split(/\r?\n/));
  }

  function sanitizeSettings(raw) {
    const merged = Object.assign({}, DEFAULT_SETTINGS, raw && typeof raw === "object" ? raw : {});
    merged.enabled = Boolean(merged.enabled);
    merged.matchMode = merged.matchMode === "exact" ? "exact" : "contains";
    merged.hideMode = merged.hideMode === "dim" ? "dim" : "hide";
    merged.showQuickBlockButton = merged.showQuickBlockButton !== false;
    merged.blockedCompanies = dedupeCompanies(merged.blockedCompanies);
    return merged;
  }

  function isCompanyBlocked(companyName, companyHref, blockedList, matchMode) {
    if (!Array.isArray(blockedList) || blockedList.length === 0) {
      return { blocked: false, matchedRule: null };
    }
    const normName = normalizeName(companyName);
    const normSlug = extractCompanySlug(companyHref);
    if (!normName && !normSlug) {
      return { blocked: false, matchedRule: null };
    }

    const exact = matchMode === "exact";
    for (const rule of blockedList) {
      const normRule = normalizeName(rule);
      if (!normRule) continue;

      if (exact) {
        if (normName && normName === normRule) {
          return { blocked: true, matchedRule: rule };
        }
      } else {
        if ((normName && normName.includes(normRule)) || (normSlug && normSlug.includes(normRule))) {
          return { blocked: true, matchedRule: rule };
        }
      }
    }
    return { blocked: false, matchedRule: null };
  }

  function loadSettings() {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        resolve(sanitizeSettings(DEFAULT_SETTINGS));
        return;
      }
      chrome.storage.local.get([STORAGE_KEY], (data) => {
        resolve(sanitizeSettings(data ? data[STORAGE_KEY] : null));
      });
    });
  }

  function saveSettings(partial) {
    return loadSettings().then((current) => {
      const next = sanitizeSettings(Object.assign({}, current, partial));
      return new Promise((resolve, reject) => {
        if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
          resolve(next);
          return;
        }
        chrome.storage.local.set({ [STORAGE_KEY]: next }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(next);
        });
      });
    });
  }

  const api = {
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    cleanDisplayName,
    normalizeName,
    extractCompanySlug,
    dedupeCompanies,
    parseBulkInput,
    sanitizeSettings,
    isCompanyBlocked,
    loadSettings,
    saveSettings
  };

  root.GlintsBlockerShared = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);

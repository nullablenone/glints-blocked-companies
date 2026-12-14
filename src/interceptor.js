(function () {
  "use strict";

  const MSG_SOURCE_MAIN = "glints-blocker-main";
  const MSG_SOURCE_ISOLATED = "glints-blocker-isolated";
  const TARGET_ORIGIN =
    window.location.origin && window.location.origin !== "null" ? window.location.origin : "*";

  let settings = {
    enabled: true,
    matchMode: "contains",
    hideMode: "hide",
    blockedCompanies: []
  };

  let settingsReady = false;
  let resolveSettingsReady = null;
  const settingsReadyPromise = new Promise((resolve) => {
    resolveSettingsReady = resolve;
  });

  function markSettingsReady() {
    if (settingsReady) return;
    settingsReady = true;
    if (resolveSettingsReady) {
      resolveSettingsReady();
      resolveSettingsReady = null;
    }
  }

  // Fallback so network requests never stall if content script doesn't respond promptly
  setTimeout(markSettingsReady, 250);

  let lastUrl = location.href;
  let apiFilteredCount = 0;

  function cleanDisplayName(name) {
    if (typeof name !== "string") return "";
    return name.replace(/\s+/g, " ").trim();
  }

  function normalizeName(name) {
    return cleanDisplayName(name).toLowerCase();
  }

  function extractSlug(raw) {
    if (typeof raw !== "string" || !raw) return "";
    const pathMatch = raw.match(/\/companies\/([^/?#]+)/i);
    const value = pathMatch && pathMatch[1] ? pathMatch[1] : raw;
    try {
      return decodeURIComponent(value).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    } catch (_err) {
      return value.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    }
  }

  function isCompanyBlocked(companyName, companySlugOrHref) {
    const list = settings.blockedCompanies;
    if (!Array.isArray(list) || list.length === 0) return false;

    const normName = normalizeName(companyName);
    const normSlug = extractSlug(companySlugOrHref);
    if (!normName && !normSlug) return false;

    const exact = settings.matchMode === "exact";
    for (let i = 0; i < list.length; i++) {
      const normRule = normalizeName(list[i]);
      if (!normRule) continue;

      if (exact) {
        if (normName && normName === normRule) return true;
      } else {
        if ((normName && normName.includes(normRule)) || (normSlug && normSlug.includes(normRule))) {
          return true;
        }
      }
    }
    return false;
  }

  function looksLikeJobItem(item) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;

    const companyObj =
      item.company && typeof item.company === "object" && !Array.isArray(item.company)
        ? item.company
        : null;
    const hasCompanyObj =
      companyObj && (typeof companyObj.name === "string" || typeof companyObj.slug === "string");
    const hasCompanyName = typeof item.companyName === "string" && item.companyName.length > 0;

    if (!hasCompanyObj && !hasCompanyName) return false;

    return Boolean(
      typeof item.title === "string" ||
        typeof item.jobTitle === "string" ||
        item.salaryEstimate !== undefined ||
        item.hierarchicalJobCategory !== undefined ||
        item.workArrangementOption !== undefined ||
        item.isActivelyHiring !== undefined ||
        item.minYearsOfExperience !== undefined ||
        item.jobLink !== undefined ||
        (typeof item.id === "string" &&
          (item.type !== undefined ||
            item.status !== undefined ||
            item.city !== undefined ||
            item.country !== undefined))
    );
  }

  function getJobItemFromElement(el) {
    if (looksLikeJobItem(el)) return el;
    if (el && typeof el === "object" && !Array.isArray(el) && looksLikeJobItem(el.node)) {
      return el.node;
    }
    return null;
  }

  function isJobBlocked(job) {
    const company = job.company && typeof job.company === "object" ? job.company : null;
    const name = company && typeof company.name === "string" ? company.name : job.companyName || "";
    const slug =
      company && typeof company.slug === "string"
        ? company.slug
        : company && typeof company.url === "string"
          ? company.url
          : "";
    return isCompanyBlocked(name, slug);
  }

  function filterJsonTree(node, stats) {
    if (!node || typeof node !== "object") return node;

    if (Array.isArray(node)) {
      let hasJobElements = false;
      for (let i = 0; i < node.length; i++) {
        if (getJobItemFromElement(node[i])) {
          hasJobElements = true;
          break;
        }
      }

      if (hasJobElements) {
        const filtered = [];
        let changed = false;
        for (let i = 0; i < node.length; i++) {
          const el = node[i];
          const job = getJobItemFromElement(el);
          if (job && isJobBlocked(job)) {
            stats.removed++;
            changed = true;
            continue;
          }
          filtered.push(filterJsonTree(el, stats));
        }
        return changed ? filtered : node;
      }

      for (let i = 0; i < node.length; i++) {
        node[i] = filterJsonTree(node[i], stats);
      }
      return node;
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      node[key] = filterJsonTree(node[key], stats);
    }
    return node;
  }

  function shouldFilterApiResponses() {
    return (
      Boolean(settings.enabled) &&
      settings.hideMode === "hide" &&
      Array.isArray(settings.blockedCompanies) &&
      settings.blockedCompanies.length > 0
    );
  }

  function isRelevantUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    try {
      const parsed = new URL(rawUrl, location.origin);
      return /(^|\.)glints\.(com|id)$/i.test(parsed.hostname);
    } catch (_err) {
      return false;
    }
  }

  function syncUrlState() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      apiFilteredCount = 0;
    }
  }

  function postApiStats() {
    window.postMessage(
      {
        source: MSG_SOURCE_MAIN,
        type: "API_STATS",
        url: location.href,
        filteredCount: apiFilteredCount
      },
      TARGET_ORIGIN
    );
  }

  function tryFilterJsonText(text) {
    if (typeof text !== "string" || !text) return null;
    const trimmed = text.trim();
    if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return null;

    const parsed = JSON.parse(trimmed);
    const stats = { removed: 0 };
    const next = filterJsonTree(parsed, stats);
    if (stats.removed === 0) return null;

    syncUrlState();
    apiFilteredCount += stats.removed;
    postApiStats();
    return { data: next, text: JSON.stringify(next) };
  }

  // Listen for settings updates from isolated world
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.source !== MSG_SOURCE_ISOLATED) return;

    if (msg.type === "SETTINGS_SYNC" && msg.settings && typeof msg.settings === "object") {
      settings = {
        enabled: Boolean(msg.settings.enabled),
        matchMode: msg.settings.matchMode === "exact" ? "exact" : "contains",
        hideMode: msg.settings.hideMode === "dim" ? "dim" : "hide",
        blockedCompanies: Array.isArray(msg.settings.blockedCompanies)
          ? msg.settings.blockedCompanies
          : []
      };
      markSettingsReady();
    } else if (msg.type === "RESET_API_STATS") {
      lastUrl = location.href;
      apiFilteredCount = 0;
    }
  });

  window.postMessage({ source: MSG_SOURCE_MAIN, type: "REQUEST_SETTINGS" }, TARGET_ORIGIN);

  // 1. Intercept window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (input, init) {
      const reqUrl =
        typeof input === "string"
          ? input
          : input && typeof input.url === "string"
            ? input.url
            : "";

      const relevant = isRelevantUrl(reqUrl);
      if (relevant && !settingsReady) {
        await settingsReadyPromise;
      }

      const response = await origFetch.apply(this, arguments);
      if (!relevant || !shouldFilterApiResponses() || !response || !response.ok) {
        return response;
      }

      const contentType = (response.headers && response.headers.get("content-type")) || "";
      if (!/json/i.test(contentType)) {
        return response;
      }

      try {
        const rawText = await response.clone().text();
        const result = tryFilterJsonText(rawText);
        if (!result) return response;

        const headers = new Headers(response.headers);
        headers.delete("content-length");
        return new Response(result.text, {
          status: response.status,
          statusText: response.statusText,
          headers
        });
      } catch (_err) {
        return response;
      }
    };
  }

  // 2. Intercept XMLHttpRequest
  const XHRProto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (XHRProto) {
    const origOpen = XHRProto.open;
    const origResponseDesc = Object.getOwnPropertyDescriptor(XHRProto, "response");
    const origResponseTextDesc = Object.getOwnPropertyDescriptor(XHRProto, "responseText");

    XHRProto.open = function (_method, url) {
      this.__glintsBlockerUrl = typeof url === "string" ? url : String(url || "");
      this.__glintsBlockerCache = null;
      return origOpen.apply(this, arguments);
    };

    function getFilteredXhr(xhr) {
      if (xhr.__glintsBlockerCache !== null && xhr.__glintsBlockerCache !== undefined) {
        return xhr.__glintsBlockerCache;
      }
      if (
        xhr.readyState !== 4 ||
        xhr.status < 200 ||
        xhr.status >= 300 ||
        !shouldFilterApiResponses() ||
        !isRelevantUrl(xhr.__glintsBlockerUrl)
      ) {
        return null;
      }

      const contentType = xhr.getResponseHeader("content-type") || "";
      if (contentType && !/json/i.test(contentType)) {
        return null;
      }

      try {
        const rType = xhr.responseType;
        if (rType === "json" && origResponseDesc && origResponseDesc.get) {
          const origObj = origResponseDesc.get.call(xhr);
          if (!origObj || typeof origObj !== "object") return null;
          const cloned = JSON.parse(JSON.stringify(origObj));
          const stats = { removed: 0 };
          const filtered = filterJsonTree(cloned, stats);
          if (stats.removed === 0) {
            xhr.__glintsBlockerCache = false;
            return null;
          }
          syncUrlState();
          apiFilteredCount += stats.removed;
          postApiStats();
          xhr.__glintsBlockerCache = { data: filtered, text: JSON.stringify(filtered) };
          return xhr.__glintsBlockerCache;
        }

        if ((rType === "" || rType === "text") && origResponseTextDesc && origResponseTextDesc.get) {
          const rawText = origResponseTextDesc.get.call(xhr);
          const result = tryFilterJsonText(rawText);
          if (!result) {
            xhr.__glintsBlockerCache = false;
            return null;
          }
          xhr.__glintsBlockerCache = result;
          return result;
        }
      } catch (_err) {
        xhr.__glintsBlockerCache = false;
      }
      return null;
    }

    if (origResponseDesc && origResponseDesc.get && origResponseDesc.configurable) {
      Object.defineProperty(XHRProto, "response", {
        configurable: true,
        enumerable: origResponseDesc.enumerable,
        get: function () {
          const filtered = getFilteredXhr(this);
          if (filtered) {
            return this.responseType === "json" ? filtered.data : filtered.text;
          }
          return origResponseDesc.get.call(this);
        }
      });
    }

    if (origResponseTextDesc && origResponseTextDesc.get && origResponseTextDesc.configurable) {
      Object.defineProperty(XHRProto, "responseText", {
        configurable: true,
        enumerable: origResponseTextDesc.enumerable,
        get: function () {
          const filtered = getFilteredXhr(this);
          if (filtered) {
            return filtered.text;
          }
          return origResponseTextDesc.get.call(this);
        }
      });
    }
  }
})();

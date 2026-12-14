(function () {
  "use strict";

  const Shared = globalThis.GlintsBlockerShared;
  if (!Shared) return;

  const els = {
    enabledToggle: document.getElementById("enabledToggle"),
    tabStatus: document.getElementById("tabStatus"),
    addForm: document.getElementById("addForm"),
    companyInput: document.getElementById("companyInput"),
    toggleBulkBtn: document.getElementById("toggleBulkBtn"),
    bulkPanel: document.getElementById("bulkPanel"),
    bulkInput: document.getElementById("bulkInput"),
    addBulkBtn: document.getElementById("addBulkBtn"),
    cancelBulkBtn: document.getElementById("cancelBulkBtn"),
    blockedCount: document.getElementById("blockedCount"),
    searchInput: document.getElementById("searchInput"),
    companyList: document.getElementById("companyList"),
    emptyState: document.getElementById("emptyState"),
    exportBtn: document.getElementById("exportBtn"),
    importBtn: document.getElementById("importBtn"),
    importFile: document.getElementById("importFile"),
    clearAllBtn: document.getElementById("clearAllBtn"),
    matchModeSelect: document.getElementById("matchModeSelect"),
    hideModeSelect: document.getElementById("hideModeSelect"),
    quickBtnCheckbox: document.getElementById("quickBtnCheckbox"),
    feedbackMsg: document.getElementById("feedbackMsg")
  };

  let settings = Shared.sanitizeSettings(Shared.DEFAULT_SETTINGS);
  let clearArmed = false;
  let clearTimer = null;
  let feedbackTimer = null;

  function showFeedback(text) {
    els.feedbackMsg.textContent = text;
    els.feedbackMsg.classList.remove("hidden");
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      els.feedbackMsg.classList.add("hidden");
    }, 2800);
  }

  function render() {
    els.enabledToggle.checked = settings.enabled;
    els.matchModeSelect.value = settings.matchMode;
    els.hideModeSelect.value = settings.hideMode;
    els.quickBtnCheckbox.checked = settings.showQuickBlockButton;
    els.blockedCount.textContent = String(settings.blockedCompanies.length);

    const filter = Shared.normalizeName(els.searchInput.value);
    const items = settings.blockedCompanies.filter((name) => {
      if (!filter) return true;
      return Shared.normalizeName(name).includes(filter);
    });

    els.companyList.innerHTML = "";
    if (settings.blockedCompanies.length === 0) {
      els.emptyState.textContent =
        "Belum ada perusahaan yang diblokir. Tambahkan di atas atau klik tombol ✕ Blokir langsung di kartu lowongan Glints.";
      els.emptyState.classList.remove("hidden");
    } else if (items.length === 0) {
      els.emptyState.textContent = "Tidak ada perusahaan yang cocok dengan pencarian.";
      els.emptyState.classList.remove("hidden");
    } else {
      els.emptyState.classList.add("hidden");
      for (const name of items) {
        const li = document.createElement("li");
        li.className = "company-item";

        const span = document.createElement("span");
        span.className = "company-name";
        span.textContent = name;
        span.title = name;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "remove-btn";
        btn.textContent = "×";
        btn.title = `Hapus "${name}"`;
        btn.addEventListener("click", () => removeCompany(name));

        li.appendChild(span);
        li.appendChild(btn);
        els.companyList.appendChild(li);
      }
    }

    els.clearAllBtn.disabled = settings.blockedCompanies.length === 0;
    els.exportBtn.disabled = settings.blockedCompanies.length === 0;
  }

  function refreshTabStats() {
    if (typeof chrome === "undefined" || !chrome.tabs) return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) {
        els.tabStatus.textContent = "Buka glints.com untuk menyaring lowongan";
        return;
      }
      let isGlints = false;
      if (typeof tab.url === "string" && tab.url) {
        try {
          isGlints = /(^|\.)glints\.(com|id)$/i.test(new URL(tab.url).hostname);
        } catch (_err) {
          isGlints = false;
        }
      }
      if (!isGlints) {
        els.tabStatus.textContent = "Tab aktif bukan halaman Glints";
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: "RESCAN" }, (resp) => {
        if (chrome.runtime.lastError || !resp) {
          els.tabStatus.textContent = "Refresh halaman Glints jika baru diinstal";
          return;
        }
        if (!settings.enabled) {
          els.tabStatus.textContent = "Ekstensi sedang nonaktif";
          return;
        }
        const verb = settings.hideMode === "dim" ? "diredupkan" : "disembunyikan";
        els.tabStatus.textContent = `${resp.hiddenCount} dari ${resp.totalCards} kartu ${verb}`;
      });
    });
  }

  function updateSettings(partial, message) {
    return Shared.saveSettings(partial).then((next) => {
      settings = next;
      render();
      refreshTabStats();
      if (message) showFeedback(message);
    });
  }

  function addSingleCompany(rawName) {
    const cleaned = Shared.cleanDisplayName(rawName);
    if (!cleaned) return;
    const exists = settings.blockedCompanies.some(
      (item) => Shared.normalizeName(item) === Shared.normalizeName(cleaned)
    );
    if (exists) {
      showFeedback(`"${cleaned}" sudah ada di daftar`);
      return;
    }
    const nextList = Shared.dedupeCompanies(settings.blockedCompanies.concat([cleaned]));
    updateSettings({ blockedCompanies: nextList }, `"${cleaned}" ditambahkan`);
    els.companyInput.value = "";
  }

  function removeCompany(name) {
    const norm = Shared.normalizeName(name);
    const nextList = settings.blockedCompanies.filter((item) => Shared.normalizeName(item) !== norm);
    updateSettings({ blockedCompanies: nextList }, `"${name}" dihapus`);
  }

  els.addForm.addEventListener("submit", (e) => {
    e.preventDefault();
    addSingleCompany(els.companyInput.value);
  });

  els.toggleBulkBtn.addEventListener("click", () => {
    els.bulkPanel.classList.toggle("hidden");
    if (!els.bulkPanel.classList.contains("hidden")) {
      els.bulkInput.focus();
    }
  });

  els.cancelBulkBtn.addEventListener("click", () => {
    els.bulkInput.value = "";
    els.bulkPanel.classList.add("hidden");
  });

  els.addBulkBtn.addEventListener("click", () => {
    const parsed = Shared.parseBulkInput(els.bulkInput.value);
    if (parsed.length === 0) {
      showFeedback("Masukkan minimal satu nama perusahaan");
      return;
    }
    const before = settings.blockedCompanies.length;
    const nextList = Shared.dedupeCompanies(settings.blockedCompanies.concat(parsed));
    const addedCount = nextList.length - before;
    els.bulkInput.value = "";
    els.bulkPanel.classList.add("hidden");
    updateSettings({ blockedCompanies: nextList }, `${addedCount} perusahaan baru ditambahkan`);
  });

  els.searchInput.addEventListener("input", render);

  els.enabledToggle.addEventListener("change", () => {
    updateSettings({ enabled: els.enabledToggle.checked });
  });

  els.matchModeSelect.addEventListener("change", () => {
    updateSettings({ matchMode: els.matchModeSelect.value });
  });

  els.hideModeSelect.addEventListener("change", () => {
    updateSettings({ hideMode: els.hideModeSelect.value });
  });

  els.quickBtnCheckbox.addEventListener("change", () => {
    updateSettings({ showQuickBlockButton: els.quickBtnCheckbox.checked });
  });

  els.clearAllBtn.addEventListener("click", () => {
    if (!clearArmed) {
      clearArmed = true;
      els.clearAllBtn.textContent = "Yakin Hapus?";
      clearTimer = setTimeout(() => {
        clearArmed = false;
        els.clearAllBtn.textContent = "Hapus Semua";
      }, 3000);
      return;
    }
    clearArmed = false;
    if (clearTimer) clearTimeout(clearTimer);
    els.clearAllBtn.textContent = "Hapus Semua";
    updateSettings({ blockedCompanies: [] }, "Semua daftar perusahaan dihapus");
  });

  els.exportBtn.addEventListener("click", () => {
    const payload = {
      version: 1,
      blockedCompanies: settings.blockedCompanies
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "glints-blocked-companies.json";
    a.click();
    URL.revokeObjectURL(url);
    showFeedback("Daftar berhasil diexport");
  });

  els.importBtn.addEventListener("click", () => {
    els.importFile.value = "";
    els.importFile.click();
  });

  els.importFile.addEventListener("change", () => {
    const file = els.importFile.files && els.importFile.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || "");
        let imported = [];
        const trimmed = text.trim();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            imported = parsed;
          } else if (parsed && Array.isArray(parsed.blockedCompanies)) {
            imported = parsed.blockedCompanies;
          }
        } else {
          imported = Shared.parseBulkInput(text);
        }
        const before = settings.blockedCompanies.length;
        const nextList = Shared.dedupeCompanies(settings.blockedCompanies.concat(imported));
        const addedCount = nextList.length - before;
        updateSettings({ blockedCompanies: nextList }, `${addedCount} perusahaan diimport`);
      } catch (_err) {
        showFeedback("Format file tidak valid");
      }
    };
    reader.readAsText(file);
  });

  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[Shared.STORAGE_KEY]) {
        settings = Shared.sanitizeSettings(changes[Shared.STORAGE_KEY].newValue);
        render();
        refreshTabStats();
      }
    });
  }

  Shared.loadSettings().then((loaded) => {
    settings = loaded;
    render();
    refreshTabStats();
  });
})();

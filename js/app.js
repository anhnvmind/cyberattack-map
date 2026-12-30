/**
 * Main controller for Bản đồ Tấn công Mạng Toàn cầu (Global Cyberattack Map).
 * Handles static dataset loading, default 30-day time filtering, custom ranges,
 * cross-filtering with the choropleth map, table/card views, slide-over detail drawer,
 * local incident entry (localStorage), and JSON export.
 */
(function () {
  const STORAGE_KEY = "cyberattack_map_custom_incidents_v1";

  const SOURCE_TYPE_META = {
    press: { label: "Báo chí", badgeClass: "badge-src-press" },
    personal: { label: "Bài đăng cá nhân", badgeClass: "badge-src-personal" },
    official: { label: "Thông báo chính thức", badgeClass: "badge-src-official" },
    research: { label: "Báo cáo phân tích", badgeClass: "badge-src-research" }
  };

  const VERIFICATION_META = {
    verified: { label: "Đã xác minh", isUnverified: false },
    corroborated: { label: "Đối chiếu đa nguồn", isUnverified: false },
    unverified: { label: "Chưa kiểm chứng độc lập", isUnverified: true }
  };

  const SEVERITY_META = {
    critical: { label: "Nghiêm trọng", rank: 3, badgeClass: "badge-sev-critical" },
    high: { label: "Cao", rank: 2, badgeClass: "badge-sev-high" },
    medium: { label: "Trung bình", rank: 1, badgeClass: "badge-sev-medium" }
  };

  const state = {
    baseIncidents: [],
    customIncidents: [],
    allIncidents: [],
    metadata: {},
    anchorDate: null, // YYYY-MM-DD used for relative presets (defaults to today or latest dataset date)
    usingDatasetAnchor: false,
    preset: "30d", // Default: 1 tháng gần nhất
    startDate: "",
    endDate: "",
    search: "",
    sourceType: "all",
    attackType: "all",
    selectedCountry: null,
    sortBy: "date-desc",
    viewMode: "table"
  };

  let worldMap = null;

  // ---------- Utility Helpers ----------
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeUrl(url) {
    const trimmed = String(url || "").trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return "#";
  }

  function toIsoDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseIsoDate(iso) {
    if (!iso) return null;
    const [y, m, d] = iso.split("-").map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }

  function addDays(iso, deltaDays) {
    const dt = parseIsoDate(iso);
    if (!dt) return iso;
    dt.setDate(dt.getDate() + deltaDays);
    return toIsoDate(dt);
  }

  function formatDateVi(iso) {
    if (!iso) return "—";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  function getOccurredDate(incident) {
    return incident.occurredAt || incident.disclosedAt || "";
  }

  function getDisclosedDate(incident) {
    return incident.disclosedAt || incident.occurredAt || "";
  }

  function compareIncidentsByDateDesc(a, b) {
    const occDiff = getOccurredDate(b).localeCompare(getOccurredDate(a));
    if (occDiff !== 0) return occDiff;
    const discDiff = getDisclosedDate(b).localeCompare(getDisclosedDate(a));
    if (discDiff !== 0) return discDiff;
    const sevDiff =
      (SEVERITY_META[b.severity]?.rank || 0) - (SEVERITY_META[a.severity]?.rank || 0);
    if (sevDiff !== 0) return sevDiff;
    return String(a.organization || "").localeCompare(String(b.organization || ""), "vi");
  }

  function compareIncidentsByDateAsc(a, b) {
    const occDiff = getOccurredDate(a).localeCompare(getOccurredDate(b));
    if (occDiff !== 0) return occDiff;
    const discDiff = getDisclosedDate(a).localeCompare(getDisclosedDate(b));
    if (discDiff !== 0) return discDiff;
    return String(a.organization || "").localeCompare(String(b.organization || ""), "vi");
  }

  function loadCustomIncidents() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCustomIncidents(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch {
      // Ignore quota errors in restricted browsing modes
    }
  }

  function syncMergedIncidents() {
    state.allIncidents = [...state.customIncidents, ...state.baseIncidents];
    const resetBtn = document.getElementById("btn-reset-local-data");
    if (resetBtn) {
      resetBtn.hidden = state.customIncidents.length === 0;
    }
  }

  // ---------- Date Window Resolution ----------
  function computeAnchorDate() {
    const todayIso = toIsoDate(new Date());
    const tomorrowIso = addDays(todayIso, 1);
    const thirtyDaysAgo = addDays(todayIso, -30);

    let latest = "";
    for (const inc of state.allIncidents) {
      const occ = getOccurredDate(inc);
      const disc = getDisclosedDate(inc);
      if (occ && occ > latest) latest = occ;
      if (disc && disc > latest) latest = disc;
    }

    const hasRecentRelativeToToday = state.allIncidents.some((inc) => {
      const d1 = inc.occurredAt || "";
      const d2 = inc.disclosedAt || "";
      return (
        (d1 >= thirtyDaysAgo && d1 <= tomorrowIso) ||
        (d2 >= thirtyDaysAgo && d2 <= tomorrowIso)
      );
    });

    if (hasRecentRelativeToToday) {
      // Account for timezone differences (e.g. UTC+7 disclosures viewed from UTC-8)
      state.anchorDate = latest > todayIso && latest <= tomorrowIso ? latest : todayIso;
      state.usingDatasetAnchor = false;
      return;
    }

    // Fallback gracefully if someone opens the static site far after last dataset update
    state.anchorDate = latest || todayIso;
    state.usingDatasetAnchor = Boolean(latest && latest !== todayIso);
  }

  function applyPreset(presetKey) {
    state.preset = presetKey;
    const end = state.anchorDate || toIsoDate(new Date());

    if (presetKey === "7d") {
      state.startDate = addDays(end, -7);
      state.endDate = end;
    } else if (presetKey === "30d") {
      state.startDate = addDays(end, -30);
      state.endDate = end;
    } else if (presetKey === "90d") {
      state.startDate = addDays(end, -90);
      state.endDate = end;
    } else if (presetKey === "365d") {
      state.startDate = addDays(end, -365);
      state.endDate = end;
    } else if (presetKey === "all") {
      state.startDate = "";
      state.endDate = "";
    }

    syncControlInputs();
    renderAll();
  }

  function syncControlInputs() {
    document.getElementById("filter-date-start").value = state.startDate;
    document.getElementById("filter-date-end").value = state.endDate;

    document.querySelectorAll(".preset-btn").forEach((btn) => {
      const isActive = btn.dataset.preset === state.preset;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
  }

  // ---------- Filtering & Aggregation ----------
  function matchesDateRange(inc) {
    const start = state.startDate;
    const end = state.endDate;
    if (!start && !end) return true;

    const occurred = inc.occurredAt || "";
    const disclosed = inc.disclosedAt || occurred;

    const inRange = (d) => {
      if (!d) return false;
      if (start && d < start) return false;
      if (end && d > end) return false;
      return true;
    };

    return inRange(occurred) || inRange(disclosed);
  }

  function getBaseFilteredIncidents() {
    const query = state.search.trim().toLowerCase();

    return state.allIncidents.filter((inc) => {
      if (!matchesDateRange(inc)) return false;

      if (state.sourceType !== "all") {
        const hasType = (inc.sources || []).some((s) => s.type === state.sourceType);
        if (!hasType) return false;
      }

      if (state.attackType !== "all" && inc.attackType !== state.attackType) {
        return false;
      }

      if (query) {
        const sourcesText = (inc.sources || [])
          .map((s) => `${s.publisher} ${s.title} ${s.excerpt || ""}`)
          .join(" ");
        const haystack = [
          inc.organization,
          inc.countryName,
          inc.location,
          inc.sector,
          inc.attackType,
          inc.threatActor,
          inc.impact && inc.impact.headline,
          inc.summary,
          sourcesText
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        if (!haystack.includes(query)) return false;
      }

      return true;
    });
  }

  function sortIncidents(list) {
    const sorted = [...list];
    if (state.sortBy === "date-desc") {
      sorted.sort(compareIncidentsByDateDesc);
    } else if (state.sortBy === "date-asc") {
      sorted.sort(compareIncidentsByDateAsc);
    } else if (state.sortBy === "severity-desc") {
      sorted.sort((a, b) => {
        const diff =
          (SEVERITY_META[b.severity]?.rank || 0) - (SEVERITY_META[a.severity]?.rank || 0);
        return diff !== 0 ? diff : compareIncidentsByDateDesc(a, b);
      });
    } else if (state.sortBy === "country-asc") {
      sorted.sort((a, b) => {
        const countryDiff = a.countryName.localeCompare(b.countryName, "vi");
        return countryDiff !== 0 ? countryDiff : compareIncidentsByDateDesc(a, b);
      });
    }
    return sorted;
  }

  function aggregateByCountry(incidents) {
    const map = new Map();
    for (const inc of incidents) {
      const code = String(inc.countryCode || "").padStart(3, "0");
      const info = window.getCountryInfo(code, inc.countryName);
      if (!map.has(code)) {
        map.set(code, {
          code,
          name: info.name,
          count: 0,
          organizations: [],
          latestDate: ""
        });
      }
      const entry = map.get(code);
      entry.count += 1;
      entry.organizations.push(inc.organization);
      const dt = getOccurredDate(inc);
      if (dt > entry.latestDate) {
        entry.latestDate = dt;
      }
    }

    for (const entry of map.values()) {
      entry.latestDateFormatted = formatDateVi(entry.latestDate);
    }
    return map;
  }

  // ---------- Rendering ----------
  function renderAll() {
    const mapScopeIncidents = getBaseFilteredIncidents();
    const countryStats = aggregateByCountry(mapScopeIncidents);

    // Update map with time/search/source/type filtered dataset
    if (worldMap) {
      worldMap.update(countryStats, state.selectedCountry);
    }

    // List incidents further filtered by selected country if active
    const listIncidents = state.selectedCountry
      ? mapScopeIncidents.filter(
          (inc) => String(inc.countryCode).padStart(3, "0") === state.selectedCountry
        )
      : mapScopeIncidents;

    const sortedList = sortIncidents(listIncidents);

    renderHeaderMetrics(mapScopeIncidents, countryStats);
    renderHotspots(countryStats);
    renderFilterChips();
    renderDirectory(sortedList);
  }

  function renderHeaderMetrics(incidents, countryStats) {
    document.getElementById("stat-total-incidents").textContent = String(incidents.length);
    document.getElementById("stat-total-countries").textContent = String(countryStats.size);

    const criticalCount = incidents.filter((i) => i.severity === "critical").length;
    document.getElementById("stat-critical-count").textContent = String(criticalCount);

    const totalSources = incidents.reduce((sum, i) => sum + (i.sources ? i.sources.length : 0), 0);
    document.getElementById("stat-total-sources").textContent = String(totalSources);

    const rangeLabelEl = document.getElementById("active-range-summary");
    const presetLabels = {
      "7d": "7 ngày gần nhất",
      "30d": "1 tháng gần nhất (mặc định)",
      "90d": "3 tháng gần nhất",
      "365d": "1 năm gần nhất",
      all: "Toàn bộ thời gian",
      custom: "Khoảng thời gian tùy chỉnh"
    };

    const windowStr =
      state.startDate && state.endDate
        ? `${formatDateVi(state.startDate)} – ${formatDateVi(state.endDate)}`
        : state.startDate
          ? `Từ ${formatDateVi(state.startDate)}`
          : state.endDate
            ? `Đến ${formatDateVi(state.endDate)}`
            : "Tất cả mốc thời gian";

    const anchorNote = state.usingDatasetAnchor
      ? ` · Neo theo dữ liệu mới nhất (${formatDateVi(state.anchorDate)})`
      : "";

    rangeLabelEl.textContent = `${presetLabels[state.preset] || "Tùy chỉnh"}: ${windowStr}${anchorNote}`;
  }

  function renderHotspots(countryStats) {
    const listEl = document.getElementById("hotspots-list");
    const clearBtn = document.getElementById("btn-clear-country");
    clearBtn.hidden = !state.selectedCountry;

    const ranked = Array.from(countryStats.values())
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "vi"))
      .slice(0, 8);

    if (ranked.length === 0) {
      listEl.innerHTML = `<span class="section-meta">Chưa có quốc gia nào ghi nhận sự cố trong bộ lọc hiện tại.</span>`;
      return;
    }

    listEl.innerHTML = ranked
      .map((item) => {
        const isActive = item.code === state.selectedCountry;
        const dotColor = window.getHeatColor(item.count);
        return `
          <button type="button" class="hotspot-chip ${isActive ? "active" : ""}" data-country-code="${escapeHtml(item.code)}">
            <span class="hotspot-dot" style="background:${dotColor}"></span>
            <span>${escapeHtml(item.name)}</span>
            <span class="hotspot-count">${item.count}</span>
          </button>
        `;
      })
      .join("");

    listEl.querySelectorAll(".hotspot-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        toggleCountryFilter(btn.dataset.countryCode);
      });
    });
  }

  function renderFilterChips() {
    const container = document.getElementById("active-filter-chips");
    const chips = [];

    if (state.selectedCountry) {
      const info = window.getCountryInfo(state.selectedCountry);
      chips.push({
        label: `Quốc gia: ${info.name}`,
        onClear: () => {
          state.selectedCountry = null;
          renderAll();
        }
      });
    }

    if (state.sourceType !== "all") {
      chips.push({
        label: `Nguồn: ${SOURCE_TYPE_META[state.sourceType]?.label || state.sourceType}`,
        onClear: () => {
          state.sourceType = "all";
          document.getElementById("filter-source-type").value = "all";
          renderAll();
        }
      });
    }

    if (state.attackType !== "all") {
      chips.push({
        label: `Loại hình: ${state.attackType}`,
        onClear: () => {
          state.attackType = "all";
          document.getElementById("filter-attack-type").value = "all";
          renderAll();
        }
      });
    }

    if (state.search.trim()) {
      chips.push({
        label: `Từ khóa: "${state.search.trim()}"`,
        onClear: () => {
          state.search = "";
          document.getElementById("filter-search").value = "";
          renderAll();
        }
      });
    }

    container.innerHTML = "";
    chips.forEach((chip) => {
      const el = document.createElement("span");
      el.className = "filter-chip";
      el.innerHTML = `<span>${escapeHtml(chip.label)}</span><button type="button" aria-label="Xóa bộ lọc">×</button>`;
      el.querySelector("button").addEventListener("click", chip.onClear);
      container.appendChild(el);
    });
  }

  function renderSourceBadgesCompact(sources) {
    const list = sources || [];
    if (list.length === 0) {
      return `<span class="verif-tag">Chưa cập nhật nguồn</span>`;
    }

    const first = list[0];
    const typeMeta = SOURCE_TYPE_META[first.type] || SOURCE_TYPE_META.press;
    const verifMeta = VERIFICATION_META[first.verification] || VERIFICATION_META.verified;
    const extraCount = list.length > 1 ? ` +${list.length - 1} nguồn` : "";

    return `
      <div class="source-stack">
        <div class="source-mini-item">
          <div class="source-mini-top">
            <span class="badge ${typeMeta.badgeClass}">${escapeHtml(typeMeta.label)}</span>
            ${extraCount ? `<span class="verif-tag">${escapeHtml(extraCount)}</span>` : ""}
          </div>
          <span class="source-publisher-name">${escapeHtml(first.publisher)}</span>
          <span class="verif-tag ${verifMeta.isUnverified ? "is-unverified" : ""}">${escapeHtml(verifMeta.label)}</span>
        </div>
      </div>
    `;
  }

  function renderDirectory(incidents) {
    const countBadge = document.getElementById("directory-count-badge");
    countBadge.textContent = `${incidents.length} sự cố`;

    const tableWrap = document.getElementById("incidents-table-wrap");
    const tbody = document.getElementById("incidents-table-body");
    const cardsGrid = document.getElementById("incidents-cards-grid");
    const emptyState = document.getElementById("empty-state");

    if (incidents.length === 0) {
      tableWrap.hidden = true;
      cardsGrid.hidden = true;
      emptyState.hidden = false;
      return;
    }

    emptyState.hidden = true;

    if (state.viewMode === "table") {
      tableWrap.hidden = false;
      cardsGrid.hidden = true;

      tbody.innerHTML = incidents
        .map((inc) => {
          const sev = SEVERITY_META[inc.severity] || SEVERITY_META.medium;
          const dateDiff =
            inc.disclosedAt && inc.occurredAt && inc.disclosedAt !== inc.occurredAt;

          return `
            <tr data-incident-id="${escapeHtml(inc.id)}" tabindex="0">
              <td class="col-date">
                <div class="cell-date">${escapeHtml(formatDateVi(inc.occurredAt))}</div>
                ${
                  dateDiff
                    ? `<div class="cell-date-sub">Công bố ${escapeHtml(formatDateVi(inc.disclosedAt))}</div>`
                    : ""
                }
              </td>
              <td class="col-country">
                <div class="country-cell">
                  <span class="country-name-text">${escapeHtml(inc.countryName)}</span>
                  ${inc.location ? `<span class="country-loc-text">${escapeHtml(inc.location)}</span>` : ""}
                </div>
              </td>
              <td class="col-org">
                <div class="org-title">${escapeHtml(inc.organization)}</div>
                <div class="org-sector">${escapeHtml(inc.sector)}</div>
              </td>
              <td class="col-impact">
                <div class="impact-headline">${escapeHtml(inc.impact?.headline || "Đang cập nhật")}</div>
                <div class="impact-meta-row">
                  <span class="badge ${sev.badgeClass}">${escapeHtml(sev.label)}</span>
                  ${
                    inc.threatActor && inc.threatActor !== "Chưa xác định"
                      ? `<span class="verif-tag">Nghi phạm: ${escapeHtml(inc.threatActor)}</span>`
                      : ""
                  }
                </div>
              </td>
              <td class="col-sources">
                ${renderSourceBadgesCompact(inc.sources)}
              </td>
              <td class="col-type">
                <span class="badge badge-type">${escapeHtml(inc.attackType)}</span>
              </td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll("tr").forEach((row) => {
        row.addEventListener("click", () => openIncidentDrawer(row.dataset.incidentId));
        row.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter" || evt.key === " ") {
            evt.preventDefault();
            openIncidentDrawer(row.dataset.incidentId);
          }
        });
      });
    } else {
      tableWrap.hidden = true;
      cardsGrid.hidden = false;

      cardsGrid.innerHTML = incidents
        .map((inc) => {
          const sev = SEVERITY_META[inc.severity] || SEVERITY_META.medium;
          const firstSource = (inc.sources || [])[0];
          const srcMeta = firstSource
            ? SOURCE_TYPE_META[firstSource.type] || SOURCE_TYPE_META.press
            : SOURCE_TYPE_META.press;

          return `
            <article class="incident-card" data-incident-id="${escapeHtml(inc.id)}" tabindex="0">
              <div class="card-top-row">
                <div class="card-date-country">
                  <span class="mono">${escapeHtml(formatDateVi(inc.occurredAt))}</span>
                  <span>·</span>
                  <strong>${escapeHtml(inc.countryName)}</strong>
                </div>
                <span class="badge ${sev.badgeClass}">${escapeHtml(sev.label)}</span>
              </div>

              <div>
                <h3 class="card-org">${escapeHtml(inc.organization)}</h3>
                <div class="org-sector">${escapeHtml(inc.sector)} · ${escapeHtml(inc.attackType)}</div>
              </div>

              <p class="card-impact">${escapeHtml(inc.impact?.headline || inc.summary)}</p>

              <div class="card-footer">
                <div class="source-mini-top">
                  <span class="badge ${srcMeta.badgeClass}">${escapeHtml(srcMeta.label)}</span>
                  <span class="source-publisher-name">${escapeHtml(firstSource ? firstSource.publisher : "Chưa có nguồn")}</span>
                </div>
                <span class="verif-tag">Xem chi tiết →</span>
              </div>
            </article>
          `;
        })
        .join("");

      cardsGrid.querySelectorAll(".incident-card").forEach((card) => {
        card.addEventListener("click", () => openIncidentDrawer(card.dataset.incidentId));
        card.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter" || evt.key === " ") {
            evt.preventDefault();
            openIncidentDrawer(card.dataset.incidentId);
          }
        });
      });
    }
  }

  // ---------- Slide-over Detail Drawer ----------
  function openIncidentDrawer(incidentId) {
    const inc = state.allIncidents.find((item) => item.id === incidentId);
    if (!inc) return;

    const sev = SEVERITY_META[inc.severity] || SEVERITY_META.medium;
    const metaBadges = document.getElementById("drawer-meta-badges");
    metaBadges.innerHTML = `
      <span class="badge ${sev.badgeClass}">${escapeHtml(sev.label)}</span>
      <span class="badge badge-type">${escapeHtml(inc.attackType)}</span>
      ${inc.mitigationStatus ? `<span class="badge badge-type">${escapeHtml(inc.mitigationStatus)}</span>` : ""}
    `;

    const sourcesHtml = (inc.sources || [])
      .map((src) => {
        const typeMeta = SOURCE_TYPE_META[src.type] || SOURCE_TYPE_META.press;
        const verifMeta = VERIFICATION_META[src.verification] || VERIFICATION_META.verified;
        const safeUrl = sanitizeUrl(src.url);

        return `
          <div class="source-detail-card">
            <div class="source-detail-top">
              <div class="source-detail-badges">
                <span class="badge ${typeMeta.badgeClass}">${escapeHtml(typeMeta.label)}</span>
                <span class="verif-tag ${verifMeta.isUnverified ? "is-unverified" : ""}">${escapeHtml(verifMeta.label)}</span>
              </div>
              <span class="source-detail-date">${escapeHtml(formatDateVi(src.publishedAt))}</span>
            </div>
            <div class="source-detail-title">${escapeHtml(src.title)}</div>
            <div class="source-detail-publisher">Nguồn / Tác giả: <strong>${escapeHtml(src.publisher)}</strong></div>
            ${src.excerpt ? `<p class="source-detail-excerpt">${escapeHtml(src.excerpt)}</p>` : ""}
            ${
              safeUrl !== "#"
                ? `<a class="source-external-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Mở nguồn gốc ↗</a>`
                : ""
            }
          </div>
        `;
      })
      .join("");

    const timelineHtml =
      inc.timeline && inc.timeline.length > 0
        ? `
          <section>
            <h3 class="drawer-section-title">Mốc thời gian sự cố</h3>
            <ul class="timeline-list">
              ${inc.timeline
                .map(
                  (t) => `
                  <li class="timeline-item">
                    <span class="timeline-date">${escapeHtml(formatDateVi(t.date))}</span>
                    <span>${escapeHtml(t.event)}</span>
                  </li>
                `
                )
                .join("")}
            </ul>
          </section>
        `
        : "";

    const bodyEl = document.getElementById("drawer-body");
    bodyEl.innerHTML = `
      <div>
        <h2 id="drawer-org-title" class="drawer-title">${escapeHtml(inc.organization)}</h2>
        <div class="drawer-subtitle-row">
          <span><strong>Quốc gia:</strong> ${escapeHtml(inc.countryName)}${inc.location ? ` (${escapeHtml(inc.location)})` : ""}</span>
          <span><strong>Lĩnh vực:</strong> ${escapeHtml(inc.sector)}</span>
          <span><strong>Thời điểm:</strong> <span class="mono">${escapeHtml(formatDateVi(inc.occurredAt))}</span></span>
        </div>
      </div>

      <section>
        <h3 class="drawer-section-title">Diễn biến sự cố</h3>
        <p class="drawer-summary">${escapeHtml(inc.summary || inc.impact?.details || "")}</p>
      </section>

      <section>
        <h3 class="drawer-section-title">Thiệt hại &amp; Tác động</h3>
        <div class="impact-grid">
          <div class="impact-metric-box">
            <div class="impact-metric-label">Dữ liệu bị ảnh hưởng</div>
            <div class="impact-metric-val">${escapeHtml(inc.impact?.recordsExposed || "Chưa công bố")}</div>
          </div>
          <div class="impact-metric-box">
            <div class="impact-metric-label">Thiệt hại tài chính / Tiền chuộc</div>
            <div class="impact-metric-val">${escapeHtml(inc.impact?.financialLoss || "Chưa công bố")}</div>
          </div>
          <div class="impact-metric-box" style="grid-column: 1 / -1;">
            <div class="impact-metric-label">Gián đoạn vận hành</div>
            <div class="impact-metric-val">${escapeHtml(inc.impact?.operationalDisruption || "Chưa ghi nhận")}</div>
          </div>
        </div>
        ${inc.impact?.details ? `<p class="drawer-summary">${escapeHtml(inc.impact.details)}</p>` : ""}
      </section>

      <section>
        <h3 class="drawer-section-title">Nguồn tin &amp; Kiểm chứng (${(inc.sources || []).length})</h3>
        <div class="source-cards-list">${sourcesHtml}</div>
      </section>

      <section>
        <h3 class="drawer-section-title">Thông tin kỹ thuật bổ sung</h3>
        <dl class="tech-dl">
          <dt>Ngày công bố</dt>
          <dd class="mono">${escapeHtml(formatDateVi(inc.disclosedAt || inc.occurredAt))}</dd>
          <dt>Nhóm tấn công</dt>
          <dd>${escapeHtml(inc.threatActor || "Chưa xác định")}</dd>
          <dt>Phương thức xâm nhập</dt>
          <dd>${escapeHtml(inc.attackVector || "Chưa công bố")}</dd>
          ${inc.cve ? `<dt>Mã lỗ hổng (CVE)</dt><dd class="mono">${escapeHtml(inc.cve)}</dd>` : ""}
          ${inc.technicalNotes ? `<dt>Ghi chú phân tích</dt><dd>${escapeHtml(inc.technicalNotes)}</dd>` : ""}
        </dl>
      </section>

      ${timelineHtml}
    `;

    document.getElementById("drawer-backdrop").hidden = false;
    document.getElementById("incident-drawer").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeIncidentDrawer() {
    document.getElementById("drawer-backdrop").hidden = true;
    document.getElementById("incident-drawer").hidden = true;
    if (document.getElementById("add-incident-modal").hidden) {
      document.body.style.overflow = "";
    }
  }

  // ---------- Add Incident Modal ----------
  function populateStaticSelects() {
    // Attack types dropdown
    const attackSelect = document.getElementById("filter-attack-type");
    const uniqueTypes = Array.from(
      new Set(state.allIncidents.map((i) => i.attackType).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "vi"));

    attackSelect.innerHTML =
      `<option value="all">Mọi loại hình</option>` +
      uniqueTypes.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");

    // Country dropdown in Add Modal
    const countrySelect = document.getElementById("form-country-select");
    const countries = Object.entries(window.COUNTRY_CATALOG)
      .map(([code, meta]) => ({ code, name: meta.name }))
      .sort((a, b) => a.name.localeCompare(b.name, "vi"));

    countrySelect.innerHTML = countries
      .map((c) => `<option value="${escapeHtml(c.code)}" ${c.code === "704" ? "selected" : ""}>${escapeHtml(c.name)}</option>`)
      .join("");
  }

  function openAddModal() {
    const form = document.getElementById("add-incident-form");
    form.reset();
    const dateInput = form.querySelector('input[name="occurredAt"]');
    if (dateInput) {
      dateInput.value = state.anchorDate || toIsoDate(new Date());
    }
    document.getElementById("modal-backdrop").hidden = false;
    document.getElementById("add-incident-modal").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeAddModal() {
    document.getElementById("modal-backdrop").hidden = true;
    document.getElementById("add-incident-modal").hidden = true;
    if (document.getElementById("incident-drawer").hidden) {
      document.body.style.overflow = "";
    }
  }

  function handleAddIncidentSubmit(evt) {
    evt.preventDefault();
    const fd = new FormData(evt.target);
    const code = String(fd.get("countryCode") || "704").padStart(3, "0");
    const countryInfo = window.getCountryInfo(code);
    const occurredAt = String(fd.get("occurredAt") || toIsoDate(new Date()));

    const newIncident = {
      id: `inc-custom-${Date.now()}`,
      occurredAt,
      disclosedAt: occurredAt,
      countryCode: code,
      countryIso2: countryInfo.iso2 || "",
      countryName: countryInfo.name,
      location: "",
      organization: String(fd.get("organization") || "").trim(),
      sector: String(fd.get("sector") || "Khác"),
      attackType: String(fd.get("attackType") || "Rò rỉ dữ liệu"),
      severity: String(fd.get("severity") || "high"),
      threatActor: String(fd.get("threatActor") || "").trim() || "Chưa xác định",
      attackVector: "Ghi nhận bởi người dùng trên trình duyệt",
      cve: null,
      mitigationStatus: "Đang theo dõi",
      impact: {
        headline: String(fd.get("impactHeadline") || "").trim(),
        recordsExposed: String(fd.get("recordsExposed") || "").trim() || "Chưa công bố",
        financialLoss: String(fd.get("financialLoss") || "").trim() || "Chưa công bố",
        operationalDisruption: "Xem mô tả chi tiết",
        details: String(fd.get("summary") || "").trim() || String(fd.get("impactHeadline") || "").trim()
      },
      summary: String(fd.get("summary") || "").trim() || String(fd.get("impactHeadline") || "").trim(),
      technicalNotes: "Sự cố được người dùng ghi nhận trực tiếp trên ứng dụng tĩnh (lưu tại localStorage).",
      timeline: [{ date: occurredAt, event: "Ghi nhận sự cố và nguồn tin ban đầu" }],
      sources: [
        {
          type: String(fd.get("sourceType") || "press"),
          title: String(fd.get("sourceTitle") || "").trim(),
          publisher: String(fd.get("sourcePublisher") || "").trim(),
          url: String(fd.get("sourceUrl") || "").trim(),
          publishedAt: occurredAt,
          verification: String(fd.get("sourceVerification") || "unverified"),
          excerpt: String(fd.get("impactHeadline") || "").trim()
        }
      ]
    };

    state.customIncidents.unshift(newIncident);
    saveCustomIncidents(state.customIncidents);
    syncMergedIncidents();
    populateStaticSelects();
    closeAddModal();

    // Ensure the new date is visible if outside current filter
    if (state.startDate && occurredAt < state.startDate) {
      state.startDate = occurredAt;
      state.preset = "custom";
      syncControlInputs();
    }
    if (state.endDate && occurredAt > state.endDate) {
      state.endDate = occurredAt;
      state.preset = "custom";
      syncControlInputs();
    }

    renderAll();
  }

  function handleExportJson() {
    const filtered = getBaseFilteredIncidents().filter((inc) =>
      state.selectedCountry ? String(inc.countryCode).padStart(3, "0") === state.selectedCountry : true
    );
    const payload = {
      exportedAt: new Date().toISOString(),
      filterWindow: {
        preset: state.preset,
        startDate: state.startDate || null,
        endDate: state.endDate || null,
        countryCode: state.selectedCountry
      },
      total: filtered.length,
      incidents: sortIncidents(filtered)
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cyberattacks-${state.startDate || "all"}-to-${state.endDate || "latest"}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function toggleCountryFilter(code) {
    const normalized = String(code).padStart(3, "0");
    state.selectedCountry = state.selectedCountry === normalized ? null : normalized;
    renderAll();
  }

  // ---------- Event Wiring ----------
  function bindEvents() {
    // Time presets
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
    });

    // Custom date inputs
    const startInput = document.getElementById("filter-date-start");
    const endInput = document.getElementById("filter-date-end");

    const onDateInputChange = () => {
      state.startDate = startInput.value;
      state.endDate = endInput.value;
      state.preset = !state.startDate && !state.endDate ? "all" : "custom";
      syncControlInputs();
      renderAll();
    };
    startInput.addEventListener("change", onDateInputChange);
    endInput.addEventListener("change", onDateInputChange);

    // Search & secondary filters
    document.getElementById("filter-search").addEventListener("input", (evt) => {
      state.search = evt.target.value;
      renderAll();
    });

    document.getElementById("filter-source-type").addEventListener("change", (evt) => {
      state.sourceType = evt.target.value;
      renderAll();
    });

    document.getElementById("filter-attack-type").addEventListener("change", (evt) => {
      state.attackType = evt.target.value;
      renderAll();
    });

    document.getElementById("sort-incidents").addEventListener("change", (evt) => {
      state.sortBy = evt.target.value;
      renderAll();
    });

    // View mode toggle
    document.querySelectorAll(".view-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.viewMode = btn.dataset.view;
        document.querySelectorAll(".view-btn").forEach((b) => {
          const active = b.dataset.view === state.viewMode;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        renderAll();
      });
    });

    // Clear country / reset all
    document.getElementById("btn-clear-country").addEventListener("click", () => {
      state.selectedCountry = null;
      renderAll();
    });

    document.getElementById("btn-reset-all-filters").addEventListener("click", () => {
      state.search = "";
      state.sourceType = "all";
      state.attackType = "all";
      state.selectedCountry = null;
      document.getElementById("filter-search").value = "";
      document.getElementById("filter-source-type").value = "all";
      document.getElementById("filter-attack-type").value = "all";
      applyPreset("30d");
    });

    // Map zoom buttons
    document.getElementById("map-zoom-in").addEventListener("click", () => worldMap && worldMap.zoomIn());
    document.getElementById("map-zoom-out").addEventListener("click", () => worldMap && worldMap.zoomOut());
    document.getElementById("map-zoom-reset").addEventListener("click", () => worldMap && worldMap.resetZoom());

    // Drawer controls
    document.getElementById("btn-close-drawer").addEventListener("click", closeIncidentDrawer);
    document.getElementById("drawer-backdrop").addEventListener("click", closeIncidentDrawer);

    // Modal controls
    document.getElementById("btn-open-add-modal").addEventListener("click", openAddModal);
    document.getElementById("btn-close-modal").addEventListener("click", closeAddModal);
    document.getElementById("btn-cancel-modal").addEventListener("click", closeAddModal);
    document.getElementById("modal-backdrop").addEventListener("click", closeAddModal);
    document.getElementById("add-incident-form").addEventListener("submit", handleAddIncidentSubmit);

    // Export & local reset
    document.getElementById("btn-export-json").addEventListener("click", handleExportJson);
    document.getElementById("btn-reset-local-data").addEventListener("click", () => {
      state.customIncidents = [];
      saveCustomIncidents([]);
      syncMergedIncidents();
      populateStaticSelects();
      renderAll();
    });

    // Escape key closes modals/drawer
    window.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        if (!document.getElementById("add-incident-modal").hidden) {
          closeAddModal();
        } else if (!document.getElementById("incident-drawer").hidden) {
          closeIncidentDrawer();
        }
      }
    });
  }

  // ---------- Bootstrap ----------
  async function init() {
    bindEvents();

    worldMap = new window.CyberWorldMap({
      containerEl: document.getElementById("world-map-container"),
      stageEl: document.getElementById("map-stage"),
      tooltipEl: document.getElementById("map-tooltip"),
      onSelectCountry: toggleCountryFilter
    });

    try {
      const [worldRes, incidentsRes] = await Promise.all([
        fetch("vendor/countries-110m.json"),
        fetch("data/incidents.json", { cache: "no-cache" })
      ]);

      if (!worldRes.ok || !incidentsRes.ok) {
        throw new Error("Không thể tải dữ liệu bản đồ hoặc danh sách sự cố.");
      }

      const [worldTopology, incidentsPayload] = await Promise.all([
        worldRes.json(),
        incidentsRes.json()
      ]);

      state.metadata = incidentsPayload.metadata || {};
      state.baseIncidents = Array.isArray(incidentsPayload.incidents) ? incidentsPayload.incidents : [];
      state.customIncidents = loadCustomIncidents();
      syncMergedIncidents();

      const updatedEl = document.getElementById("footer-last-updated");
      if (updatedEl && state.metadata.lastUpdated) {
        updatedEl.textContent = formatDateVi(state.metadata.lastUpdated);
      }

      worldMap.init(worldTopology);
      populateStaticSelects();
      computeAnchorDate();

      // Default to last 1 month ("mặc định là trong vòng một tháng gần nhất")
      applyPreset("30d");
    } catch (err) {
      console.error(err);
      document.getElementById("world-map-container").innerHTML = `
        <div style="display:flex;align-items:center;justify-content:center;height:100%;padding:24px;text-align:center;color:#525866;">
          <div>
            <strong>Không thể tải dữ liệu tĩnh.</strong><br/>
            Vui lòng mở ứng dụng qua máy chủ HTTP tĩnh (ví dụ <code>python3 -m http.server</code> hoặc GitHub Pages).
          </div>
        </div>
      `;
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();

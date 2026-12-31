/**
 * Interactive Choropleth World Map using vendored d3-geo + topojson-client.
 * Renders country polygons plus point markers for small territories (e.g. Singapore),
 * with red heat-scale encoding, zoom/pan, hover tooltips, and click-to-filter.
 */
(function () {
  const HEAT_PALETTE = [
    { min: 0, max: 0, color: "#E4E6EA" },
    { min: 1, max: 1, color: "#FDE0D4" },
    { min: 2, max: 3, color: "#F8AA8E" },
    { min: 4, max: 6, color: "#EC6B4D" },
    { min: 7, max: 12, color: "#CC2F24" },
    { min: 13, max: Infinity, color: "#871212" }
  ];

  function getHeatColor(count) {
    const n = Number(count) || 0;
    for (const band of HEAT_PALETTE) {
      if (n >= band.min && n <= band.max) return band.color;
    }
    return HEAT_PALETTE[HEAT_PALETTE.length - 1].color;
  }

  function escapeText(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Vietnam's archipelagos in the East Sea (Biển Đông), explicitly rendered because
   * Natural Earth 1:110m (countries-110m.json) omits small islands and archipelagos.
   * Both are bound to Vietnam ("704") so fill color, selection, tooltip, and filtering
   * stay synchronized with Vietnam's mainland polygon.
   */
  const VIETNAM_ARCHIPELAGOS = [
    {
      id: "hoang-sa",
      code: "704",
      shortLabel: "QĐ. Hoàng Sa",
      subLabel: "(Việt Nam)",
      ariaLabel: "Việt Nam",
      center: [112.0, 16.45],
      ringRx: 4.1,
      ringRy: 3.2,
      labelOffset: { dx: 2.0, dy: 6.0 },
      islands: [
        [112.34, 16.84], // Phú Lâm
        [111.61, 16.53], // Hoàng Sa
        [111.88, 16.58], // Quang Hòa / Hữu Nhật
        [112.73, 16.66], // Linh Côn
        [111.20, 15.78]  // Tri Tôn
      ]
    },
    {
      id: "truong-sa",
      code: "704",
      shortLabel: "QĐ. Trường Sa",
      subLabel: "(Việt Nam)",
      ariaLabel: "Việt Nam",
      center: [113.5, 9.65],
      ringRx: 5.8,
      ringRy: 7.0,
      labelOffset: { dx: -1.5, dy: 9.8 },
      islands: [
        [114.33, 11.43], // Song Tử Tây
        [114.48, 10.38], // Sơn Ca / Nam Yết
        [114.33, 9.88],  // Sinh Tồn
        [113.70, 8.97],  // Phan Vinh
        [114.66, 8.85],  // Tiên Nữ
        [111.92, 8.64],  // Trường Sa Lớn
        [112.90, 7.89]   // An Bang
      ]
    }
  ];

  class CyberWorldMap {
    constructor({ containerEl, stageEl, tooltipEl, onSelectCountry }) {
      this.containerEl = containerEl;
      this.stageEl = stageEl;
      this.tooltipEl = tooltipEl;
      this.onSelectCountry = onSelectCountry;

      this.width = 960;
      this.height = 490;
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.isPointerDown = false;
      this.didDrag = false;
      this.dragStart = { x: 0, y: 0, tx: 0, ty: 0 };

      this.countryStats = new Map();
      this.selectedCountry = null;
      this.pathElements = new Map();
      this.nodeElements = new Map();
      this.archipelagoEntries = [];
      this.svgEl = null;
      this.viewportEl = null;
      this.projection = null;
    }

    init(worldTopology) {
      const countriesGeo = topojson.feature(worldTopology, worldTopology.objects.countries);
      // Exclude Antarctica (010) to maximize usable land area on the choropleth
      const features = countriesGeo.features.filter((f) => String(f.id).padStart(3, "0") !== "010");

      this.projection = d3
        .geoNaturalEarth1()
        .fitExtent(
          [
            [18, 16],
            [this.width - 18, this.height - 26]
          ],
          { type: "FeatureCollection", features }
        );

      const pathGen = d3.geoPath(this.projection);
      const ns = "http://www.w3.org/2000/svg";

      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("class", "world-map-svg");
      svg.setAttribute("viewBox", `0 0 ${this.width} ${this.height}`);
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      this.svgEl = svg;

      const viewport = document.createElementNS(ns, "g");
      viewport.setAttribute("id", "map-viewport");
      this.viewportEl = viewport;
      svg.appendChild(viewport);

      // Subtle cartographic graticule
      const graticulePath = document.createElementNS(ns, "path");
      graticulePath.setAttribute("class", "map-graticule");
      graticulePath.setAttribute("d", pathGen(d3.geoGraticule10()) || "");
      viewport.appendChild(graticulePath);

      // Country polygons
      const countriesGroup = document.createElementNS(ns, "g");
      countriesGroup.setAttribute("class", "countries-layer");
      viewport.appendChild(countriesGroup);

      for (const feature of features) {
        const code = String(feature.id).padStart(3, "0");
        const d = pathGen(feature);
        if (!d) continue;

        const path = document.createElementNS(ns, "path");
        path.setAttribute("class", "country-path");
        path.setAttribute("d", d);
        path.setAttribute("data-code", code);
        path.setAttribute("fill", getHeatColor(0));

        const catalogInfo = window.getCountryInfo(code, feature.properties && feature.properties.name);
        path.setAttribute("aria-label", catalogInfo.name);

        this._bindCountryEvents(path, code, catalogInfo.name);
        countriesGroup.appendChild(path);
        this.pathElements.set(code, { el: path, fallbackName: catalogInfo.name });
      }

      // Small city-state / territory nodes not included as polygons in 110m TopoJSON
      const nodesGroup = document.createElementNS(ns, "g");
      nodesGroup.setAttribute("class", "country-nodes-layer");
      viewport.appendChild(nodesGroup);
      this.nodesGroup = nodesGroup;

      for (const [code, meta] of Object.entries(window.COUNTRY_CATALOG)) {
        if (!meta.point || this.pathElements.has(code)) continue;
        const projected = this.projection(meta.point);
        if (!projected) continue;

        const circle = document.createElementNS(ns, "circle");
        circle.setAttribute("class", "country-node");
        circle.setAttribute("cx", projected[0].toFixed(2));
        circle.setAttribute("cy", projected[1].toFixed(2));
        circle.setAttribute("r", "4.5");
        circle.setAttribute("data-code", code);
        circle.setAttribute("fill", getHeatColor(0));
        circle.setAttribute("aria-label", meta.name);

        this._bindCountryEvents(circle, code, meta.name);
        nodesGroup.appendChild(circle);
        this.nodeElements.set(code, { el: circle, fallbackName: meta.name });
      }

      // Vietnam's Hoàng Sa and Trường Sa archipelagos (omitted by 1:110m Natural Earth)
      this._renderVietnamArchipelagos(ns, viewport);

      this.containerEl.innerHTML = "";
      this.containerEl.appendChild(svg);

      this._applyArchipelagoZoomSizing();
      this._bindPanZoom();
    }

    _renderVietnamArchipelagos(ns, viewport) {
      const archGroup = document.createElementNS(ns, "g");
      archGroup.setAttribute("class", "vietnam-archipelagos-layer");
      viewport.appendChild(archGroup);
      this.archipelagoEntries = [];

      for (const arch of VIETNAM_ARCHIPELAGOS) {
        const centerPt = this.projection(arch.center);
        if (!centerPt) continue;

        const group = document.createElementNS(ns, "g");
        group.setAttribute("class", "vn-archipelago");
        group.setAttribute("data-code", arch.code);
        group.setAttribute("data-archipelago", arch.id);
        group.setAttribute("role", "button");
        group.setAttribute("aria-label", arch.ariaLabel);

        // Subtle dashed maritime ring + hit area for comfortable hover/click
        const ring = document.createElementNS(ns, "ellipse");
        ring.setAttribute("class", "archipelago-ring");
        ring.setAttribute("cx", centerPt[0].toFixed(2));
        ring.setAttribute("cy", centerPt[1].toFixed(2));
        ring.setAttribute("rx", String(arch.ringRx));
        ring.setAttribute("ry", String(arch.ringRy));
        group.appendChild(ring);

        // Representative island markers filled with Vietnam's heat color
        const islandEls = [];
        for (const coord of arch.islands) {
          const pt = this.projection(coord);
          if (!pt) continue;
          const dot = document.createElementNS(ns, "circle");
          dot.setAttribute("class", "archipelago-island");
          dot.setAttribute("cx", pt[0].toFixed(2));
          dot.setAttribute("cy", pt[1].toFixed(2));
          dot.setAttribute("r", "1.15");
          dot.setAttribute("fill", getHeatColor(0));
          group.appendChild(dot);
          islandEls.push(dot);
        }

        // Crisp haloed Vietnamese label
        const labelX = centerPt[0] + arch.labelOffset.dx;
        const labelY = centerPt[1] + arch.labelOffset.dy;
        const label = document.createElementNS(ns, "text");
        label.setAttribute("class", "archipelago-label");
        label.setAttribute("x", labelX.toFixed(2));
        label.setAttribute("y", labelY.toFixed(2));
        label.setAttribute("text-anchor", "middle");

        const line1 = document.createElementNS(ns, "tspan");
        line1.setAttribute("x", labelX.toFixed(2));
        line1.setAttribute("dy", "0");
        line1.textContent = arch.shortLabel;

        const line2 = document.createElementNS(ns, "tspan");
        line2.setAttribute("class", "archipelago-sublabel");
        line2.setAttribute("x", labelX.toFixed(2));
        line2.setAttribute("dy", "1.15em");
        line2.textContent = arch.subLabel;

        label.appendChild(line1);
        label.appendChild(line2);
        group.appendChild(label);

        this._bindCountryEvents(group, arch.code, "Việt Nam");
        archGroup.appendChild(group);

        this.archipelagoEntries.push({
          id: arch.id,
          code: arch.code,
          groupEl: group,
          ringEl: ring,
          islandEls,
          labelEl: label
        });
      }
    }

    _applyArchipelagoZoomSizing() {
      const s = Math.max(1, this.scale);
      const islandR = (1.15 / Math.pow(s, 0.48)).toFixed(2);
      const islandStroke = (0.42 / Math.pow(s, 0.55)).toFixed(2);
      const ringStroke = (0.7 / Math.pow(s, 0.65)).toFixed(2);
      const dashLen = (1.9 / Math.pow(s, 0.6)).toFixed(2);
      const gapLen = (1.35 / Math.pow(s, 0.6)).toFixed(2);
      const fontSize = (3.7 / Math.pow(s, 0.6)).toFixed(2);
      const labelStroke = (1.1 / Math.pow(s, 0.6)).toFixed(2);

      for (const entry of this.archipelagoEntries) {
        entry.ringEl.style.strokeWidth = `${ringStroke}px`;
        entry.ringEl.style.strokeDasharray = `${dashLen} ${gapLen}`;
        for (const dot of entry.islandEls) {
          dot.setAttribute("r", islandR);
          dot.style.strokeWidth = `${islandStroke}px`;
        }
        entry.labelEl.style.fontSize = `${fontSize}px`;
        entry.labelEl.style.strokeWidth = `${labelStroke}px`;
      }
    }

    _setCountryHover(code, isHovered) {
      const pathEntry = this.pathElements.get(code);
      if (pathEntry) {
        pathEntry.el.classList.toggle("is-hovered", isHovered);
      }
      for (const entry of this.archipelagoEntries) {
        if (entry.code === code) {
          entry.groupEl.classList.toggle("is-hovered", isHovered);
        }
      }
    }

    _bindCountryEvents(el, code, fallbackName) {
      el.addEventListener("mouseenter", (evt) => {
        this._setCountryHover(code, true);
        this._showTooltip(evt, code, fallbackName);
      });
      el.addEventListener("mousemove", (evt) => {
        this._positionTooltip(evt);
      });
      el.addEventListener("mouseleave", () => {
        this._setCountryHover(code, false);
        this.tooltipEl.hidden = true;
      });
      el.addEventListener("click", (evt) => {
        if (this.didDrag) return;
        evt.stopPropagation();
        if (typeof this.onSelectCountry === "function") {
          this.onSelectCountry(code);
        }
      });
    }

    _bindPanZoom() {
      const container = this.containerEl;

      container.addEventListener("pointerdown", (evt) => {
        if (evt.button !== 0) return;
        this.isPointerDown = true;
        this.didDrag = false;
        this.dragStart = {
          x: evt.clientX,
          y: evt.clientY,
          tx: this.tx,
          ty: this.ty
        };
      });

      window.addEventListener("pointermove", (evt) => {
        if (!this.isPointerDown) return;
        const dx = evt.clientX - this.dragStart.x;
        const dy = evt.clientY - this.dragStart.y;
        if (Math.hypot(dx, dy) > 4) {
          this.didDrag = true;
          container.classList.add("is-panning");
          this.tooltipEl.hidden = true;
        }
        if (this.didDrag) {
          const rect = this.svgEl.getBoundingClientRect();
          const ratioX = this.width / Math.max(rect.width, 1);
          const ratioY = this.height / Math.max(rect.height, 1);
          this.tx = this.dragStart.tx + dx * ratioX;
          this.ty = this.dragStart.ty + dy * ratioY;
          this._clampAndApplyTransform();
        }
      });

      window.addEventListener("pointerup", () => {
        if (!this.isPointerDown) return;
        this.isPointerDown = false;
        container.classList.remove("is-panning");
        setTimeout(() => {
          this.didDrag = false;
        }, 20);
      });

      container.addEventListener(
        "wheel",
        (evt) => {
          evt.preventDefault();
          const factor = evt.deltaY < 0 ? 1.2 : 1 / 1.2;
          const rect = this.svgEl.getBoundingClientRect();
          const mouseX = ((evt.clientX - rect.left) / Math.max(rect.width, 1)) * this.width;
          const mouseY = ((evt.clientY - rect.top) / Math.max(rect.height, 1)) * this.height;
          this.zoomAt(factor, mouseX, mouseY);
        },
        { passive: false }
      );
    }

    zoomAt(factor, cx = this.width / 2, cy = this.height / 2) {
      const nextScale = Math.max(1, Math.min(8, this.scale * factor));
      if (nextScale === this.scale) return;
      const ratio = nextScale / this.scale;
      this.tx = cx - ratio * (cx - this.tx);
      this.ty = cy - ratio * (cy - this.ty);
      this.scale = nextScale;
      this._clampAndApplyTransform();
    }

    zoomIn() {
      this.zoomAt(1.35);
    }

    zoomOut() {
      this.zoomAt(1 / 1.35);
    }

    resetZoom() {
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this._clampAndApplyTransform();
    }

    _clampAndApplyTransform() {
      if (this.scale <= 1.001) {
        this.scale = 1;
        this.tx = 0;
        this.ty = 0;
      } else {
        const minTx = this.width - this.width * this.scale - 60;
        const maxTx = 60;
        const minTy = this.height - this.height * this.scale - 40;
        const maxTy = 40;
        this.tx = Math.max(minTx, Math.min(maxTx, this.tx));
        this.ty = Math.max(minTy, Math.min(maxTy, this.ty));
      }

      if (this.viewportEl) {
        this.viewportEl.setAttribute(
          "transform",
          `translate(${this.tx.toFixed(2)}, ${this.ty.toFixed(2)}) scale(${this.scale.toFixed(3)})`
        );
      }

      this._applyArchipelagoZoomSizing();
    }

    update(countryStatsMap, selectedCountryCode) {
      this.countryStats = countryStatsMap;
      this.selectedCountry = selectedCountryCode;

      for (const [code, entry] of this.pathElements.entries()) {
        const stats = countryStatsMap.get(code);
        const count = stats ? stats.count : 0;
        entry.el.setAttribute("fill", getHeatColor(count));
        entry.el.classList.toggle("is-selected", code === selectedCountryCode);
      }

      for (const [code, entry] of this.nodeElements.entries()) {
        const stats = countryStatsMap.get(code);
        const count = stats ? stats.count : 0;
        entry.el.setAttribute("fill", getHeatColor(count));
        entry.el.setAttribute("r", count > 0 ? "5.8" : "3.6");
        entry.el.style.opacity = count > 0 || code === selectedCountryCode ? "1" : "0.45";
        entry.el.classList.toggle("is-selected", code === selectedCountryCode);
      }

      for (const entry of this.archipelagoEntries) {
        const stats = countryStatsMap.get(entry.code);
        const count = stats ? stats.count : 0;
        const fillColor = getHeatColor(count);
        for (const dot of entry.islandEls) {
          dot.setAttribute("fill", fillColor);
        }
        entry.groupEl.classList.toggle("is-selected", entry.code === selectedCountryCode);
      }
    }

    _showTooltip(evt, code, fallbackName) {
      const info = window.getCountryInfo(code, fallbackName);
      const stats = this.countryStats.get(code);
      const count = stats ? stats.count : 0;
      const isSelected = code === this.selectedCountry;

      let metaHtml = "";
      if (stats && count > 0) {
        const orgPreview = stats.organizations.slice(0, 2).map(escapeText).join(", ");
        const extra = stats.organizations.length > 2 ? ` (+${stats.organizations.length - 2})` : "";
        metaHtml = `
          <div class="tooltip-meta">Tổ chức tiêu biểu: ${orgPreview}${extra}</div>
          <div class="tooltip-meta">Gần nhất: ${escapeText(stats.latestDateFormatted)}</div>
        `;
      } else {
        metaHtml = `<div class="tooltip-meta">Không có sự cố nào trong khoảng thời gian đã chọn.</div>`;
      }

      const hint = isSelected
        ? "Nhấn để bỏ lọc quốc gia này"
        : count > 0
          ? "Nhấn để lọc danh sách theo quốc gia này"
          : "Nhấn để xem trạng thái lọc quốc gia này";

      this.tooltipEl.innerHTML = `
        <div class="tooltip-country">
          <span>${escapeText(info.name)}</span>
          <span class="tooltip-count ${count > 0 ? "has-hits" : ""}">${count} sự cố</span>
        </div>
        ${metaHtml}
        <div class="tooltip-hint">${hint}</div>
      `;

      this.tooltipEl.hidden = false;
      this._positionTooltip(evt);
    }

    _positionTooltip(evt) {
      if (this.tooltipEl.hidden) return;
      const stageRect = this.stageEl.getBoundingClientRect();
      const tipRect = this.tooltipEl.getBoundingClientRect();

      let left = evt.clientX - stageRect.left + 14;
      let top = evt.clientY - stageRect.top - tipRect.height - 12;

      if (left + tipRect.width > stageRect.width - 10) {
        left = evt.clientX - stageRect.left - tipRect.width - 14;
      }
      if (left < 10) left = 10;

      if (top < 10) {
        top = evt.clientY - stageRect.top + 16;
      }
      if (top + tipRect.height > stageRect.height - 10) {
        top = stageRect.height - tipRect.height - 10;
      }

      this.tooltipEl.style.left = `${left}px`;
      this.tooltipEl.style.top = `${top}px`;
    }
  }

  window.CyberWorldMap = CyberWorldMap;
  window.getHeatColor = getHeatColor;
})();

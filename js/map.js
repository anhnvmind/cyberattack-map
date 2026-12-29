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

      this.containerEl.innerHTML = "";
      this.containerEl.appendChild(svg);

      this._bindPanZoom();
    }

    _bindCountryEvents(el, code, fallbackName) {
      el.addEventListener("mouseenter", (evt) => {
        this._showTooltip(evt, code, fallbackName);
      });
      el.addEventListener("mousemove", (evt) => {
        this._positionTooltip(evt);
      });
      el.addEventListener("mouseleave", () => {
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
      const nextScale = Math.max(1, Math.min(5.5, this.scale * factor));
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

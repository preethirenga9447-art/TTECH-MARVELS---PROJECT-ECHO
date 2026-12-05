/**
 * Project Echo - Interactive Knowledge Graph Engine
 * ------------------------------------------------------------
 * Renders a crisp, interactive SVG constellation connecting
 * Teams, Projects, Documents, Previous Decisions, Technical
 * Discussions, and Solutions. Supports node dragging, zooming,
 * type filtering, search highlighting, and neighborhood inspection.
 */

(function (global) {
  'use strict';

  const TYPE_CONFIG = {
    project: { label: 'Projects', color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.45)', bg: '#0c2640', icon: '◈' },
    team: { label: 'Teams', color: '#818cf8', glow: 'rgba(129, 140, 248, 0.45)', bg: '#1b1d4a', icon: '◎' },
    document: { label: 'Documents', color: '#34d399', glow: 'rgba(52, 211, 153, 0.4)', bg: '#0c2c2a', icon: '📄' },
    decision: { label: 'Previous Decisions', color: '#c084fc', glow: 'rgba(192, 132, 252, 0.48)', bg: '#2b1548', icon: '◆' },
    discussion: { label: 'Technical Discussions', color: '#fbbf24', glow: 'rgba(251, 191, 36, 0.4)', bg: '#33250c', icon: '◉' },
    solution: { label: 'Solutions', color: '#f472b6', glow: 'rgba(244, 114, 182, 0.45)', bg: '#391433', icon: '✦' }
  };

  class KnowledgeGraph {
    constructor(options) {
      this.svgEl = options.svgEl;
      this.inspectorEl = options.inspectorEl;
      this.onOpenRecord = options.onOpenRecord || function () {};
      this.nodes = [];
      this.edges = [];
      this.activeFilter = 'all';
      this.searchTerm = '';
      this.selectedNodeId = 'n-proj-atlas';
      this.hoveredNodeId = null;
      this.zoom = 1;
      this.pan = { x: 0, y: 0 };
      this.dragState = null;

      this.initData();
      this.bindSvgEvents();
      this.render();
    }

    initData() {
      const raw = global.ECHO_DEMO_DATA.graph;
      this.nodes = raw.nodes.map((n) => ({ ...n }));
      this.edges = raw.edges.map((e, idx) => ({ ...e, id: 'edge-' + idx }));
    }

    resetLayout() {
      this.initData();
      this.zoom = 1;
      this.pan = { x: 0, y: 0 };
      this.activeFilter = 'all';
      this.searchTerm = '';
      this.selectedNodeId = 'n-proj-atlas';
      this.render();
    }

    setFilter(type) {
      this.activeFilter = type || 'all';
      this.render();
    }

    setSearch(term) {
      this.searchTerm = (term || '').trim().toLowerCase();
      this.render();
    }

    adjustZoom(delta) {
      this.zoom = Math.max(0.65, Math.min(1.65, Number((this.zoom + delta).toFixed(2))));
      this.render();
    }

    selectNode(nodeId) {
      this.selectedNodeId = nodeId;
      this.render();
    }

    getSvgPoint(clientX, clientY) {
      const rect = this.svgEl.getBoundingClientRect();
      const vbW = 980 / this.zoom;
      const vbH = 620 / this.zoom;
      const vbX = (980 - vbW) / 2 - this.pan.x;
      const vbY = (620 - vbH) / 2 - this.pan.y;
      return {
        x: vbX + ((clientX - rect.left) / rect.width) * vbW,
        y: vbY + ((clientY - rect.top) / rect.height) * vbH
      };
    }

    bindSvgEvents() {
      this.svgEl.addEventListener('pointerdown', (e) => {
        const nodeGroup = e.target.closest('[data-node-id]');
        if (nodeGroup) {
          const id = nodeGroup.getAttribute('data-node-id');
          const node = this.nodes.find((n) => n.id === id);
          if (!node) return;
          this.selectedNodeId = id;
          const pt = this.getSvgPoint(e.clientX, e.clientY);
          this.dragState = {
            kind: 'node',
            node,
            offsetX: node.x - pt.x,
            offsetY: node.y - pt.y,
            moved: false
          };
          this.svgEl.setPointerCapture(e.pointerId);
          this.renderInspector();
          return;
        }

        // Background pan
        this.dragState = {
          kind: 'pan',
          startX: e.clientX,
          startY: e.clientY,
          origPanX: this.pan.x,
          origPanY: this.pan.y
        };
        this.svgEl.setPointerCapture(e.pointerId);
      });

      this.svgEl.addEventListener('pointermove', (e) => {
        if (!this.dragState) return;
        if (this.dragState.kind === 'node') {
          const pt = this.getSvgPoint(e.clientX, e.clientY);
          this.dragState.node.x = Math.max(60, Math.min(920, pt.x + this.dragState.offsetX));
          this.dragState.node.y = Math.max(50, Math.min(570, pt.y + this.dragState.offsetY));
          this.dragState.moved = true;
          this.renderGraphOnly();
        } else if (this.dragState.kind === 'pan') {
          const rect = this.svgEl.getBoundingClientRect();
          const scaleX = (980 / this.zoom) / rect.width;
          const scaleY = (620 / this.zoom) / rect.height;
          this.pan.x = this.dragState.origPanX + (e.clientX - this.dragState.startX) * scaleX;
          this.pan.y = this.dragState.origPanY + (e.clientY - this.dragState.startY) * scaleY;
          this.updateViewBox();
        }
      });

      const endDrag = () => {
        if (this.dragState) {
          this.dragState = null;
          this.render();
        }
      };

      this.svgEl.addEventListener('pointerup', endDrag);
      this.svgEl.addEventListener('pointercancel', endDrag);
    }

    updateViewBox() {
      const vbW = 980 / this.zoom;
      const vbH = 620 / this.zoom;
      const vbX = (980 - vbW) / 2 - this.pan.x;
      const vbY = (620 - vbH) / 2 - this.pan.y;
      this.svgEl.setAttribute('viewBox', `${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`);
    }

    isNodeVisible(node) {
      const typeOk = this.activeFilter === 'all' || node.type === this.activeFilter;
      if (!typeOk) return false;
      if (!this.searchTerm) return true;
      return (
        node.label.toLowerCase().includes(this.searchTerm) ||
        node.subtitle.toLowerCase().includes(this.searchTerm) ||
        node.type.toLowerCase().includes(this.searchTerm)
      );
    }

    getConnectedNodeIds(focusId) {
      const connected = new Set([focusId]);
      for (const edge of this.edges) {
        if (edge.source === focusId) connected.add(edge.target);
        if (edge.target === focusId) connected.add(edge.source);
      }
      return connected;
    }

    renderGraphOnly() {
      this.updateViewBox();
      const focusId = this.hoveredNodeId || this.selectedNodeId;
      const connected = focusId ? this.getConnectedNodeIds(focusId) : null;
      const nodeMap = new Map(this.nodes.map((n) => [n.id, n]));

      const visibleIds = new Set(this.nodes.filter((n) => this.isNodeVisible(n)).map((n) => n.id));
      // When filtering by type, also keep direct neighbors slightly dimmed so graph stays connected if a node is selected
      const edgesHtml = this.edges
        .map((edge) => {
          const s = nodeMap.get(edge.source);
          const t = nodeMap.get(edge.target);
          if (!s || !t) return '';
          if (!visibleIds.has(s.id) && !visibleIds.has(t.id)) return '';

          const isHighlighted = focusId && (edge.source === focusId || edge.target === focusId);
          const stroke = isHighlighted ? '#a855f7' : 'rgba(125, 145, 210, 0.28)';
          const strokeWidth = isHighlighted ? 2.2 : 1.2;
          const opacity = focusId ? (isHighlighted ? 1 : 0.22) : 0.72;

          const mx = (s.x + t.x) / 2;
          const my = (s.y + t.y) / 2 - 14;
          const pathD = `M ${s.x} ${s.y} Q ${mx} ${my} ${t.x} ${t.y}`;

          const labelEl = isHighlighted
            ? `<text x="${mx}" y="${my - 4}" text-anchor="middle" fill="#e2d4ff" font-size="9" font-family="JetBrains Mono, monospace" class="graph-edge-label">${this.escapeXml(edge.label)}</text>`
            : '';

          return `<g opacity="${opacity}">
            <path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" ${isHighlighted ? 'stroke-dasharray="5 3"' : ''}/>
            ${labelEl}
          </g>`;
        })
        .join('');

      const nodesHtml = this.nodes
        .map((node) => {
          const isVisible = visibleIds.has(node.id);
          if (!isVisible && !(focusId && connected && connected.has(node.id))) return '';

          const cfg = TYPE_CONFIG[node.type] || TYPE_CONFIG.project;
          const isSelected = node.id === this.selectedNodeId;
          const isNeighbor = connected ? connected.has(node.id) : true;
          const opacity = !isVisible ? 0.28 : focusId && !isNeighbor ? 0.32 : 1;
          const radius = node.type === 'project' ? 24 : 18;
          const shortLabel = node.label.length > 26 ? node.label.slice(0, 24) + '…' : node.label;

          return `<g class="graph-node-group" data-node-id="${node.id}" transform="translate(${node.x}, ${node.y})" opacity="${opacity}" style="cursor: grab;">
            ${isSelected ? `<circle r="${radius + 9}" fill="none" stroke="${cfg.color}" stroke-width="1.8" stroke-opacity="0.7" class="graph-pulse-ring"/>` : ''}
            <circle r="${radius}" fill="${cfg.bg}" stroke="${cfg.color}" stroke-width="${isSelected ? 2.6 : 1.6}" filter="url(#echoNodeGlow)"/>
            <text y="4" text-anchor="middle" fill="${cfg.color}" font-size="${node.type === 'project' ? 14 : 11}" font-weight="700">${cfg.icon}</text>
            <g transform="translate(0, ${radius + 16})">
              <rect x="-78" y="-11" width="156" height="20" rx="6" fill="rgba(9, 13, 30, 0.88)" stroke="rgba(148, 163, 215, 0.2)" stroke-width="0.8"/>
              <text y="2.5" text-anchor="middle" fill="#e8eeff" font-size="10" font-weight="600" font-family="Plus Jakarta Sans, Inter, sans-serif">${this.escapeXml(shortLabel)}</text>
            </g>
          </g>`;
        })
        .join('');

      this.svgEl.innerHTML = `
        <defs>
          <filter id="echoNodeGlow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.5" result="blur"/>
            <feMerge>
              <feMergeNode in="blur"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
        </defs>
        <g class="graph-edges">${edgesHtml}</g>
        <g class="graph-nodes">${nodesHtml}</g>
      `;
    }

    renderInspector() {
      if (!this.inspectorEl) return;
      const node = this.nodes.find((n) => n.id === this.selectedNodeId) || this.nodes[0];
      if (!node) return;
      const cfg = TYPE_CONFIG[node.type] || TYPE_CONFIG.project;

      const connections = this.edges
        .filter((e) => e.source === node.id || e.target === node.id)
        .map((e) => {
          const isOutgoing = e.source === node.id;
          const peerId = isOutgoing ? e.target : e.source;
          const peer = this.nodes.find((n) => n.id === peerId);
          return {
            label: e.label,
            direction: isOutgoing ? '→' : '←',
            peer
          };
        })
        .filter((c) => c.peer);

      this.inspectorEl.innerHTML = `
        <div class="inspector-header">
          <span class="type-pill" style="border-color: ${cfg.color}; color: ${cfg.color}; background: ${cfg.bg};">
            ${cfg.icon} ${this.escapeHtml(cfg.label.replace(/s$/, ''))}
          </span>
          <span class="demo-chip">Demo Graph Entity</span>
        </div>
        <h3 class="inspector-title">${this.escapeHtml(node.label)}</h3>
        <p class="inspector-subtitle">${this.escapeHtml(node.subtitle)}</p>
        <p class="inspector-desc">${this.escapeHtml(node.description)}</p>

        <div class="inspector-section-label">Connected Entities (${connections.length})</div>
        <div class="inspector-links">
          ${connections
            .map((c) => {
              const pCfg = TYPE_CONFIG[c.peer.type] || TYPE_CONFIG.project;
              return `
                <button type="button" class="inspector-link-btn" data-jump-node="${c.peer.id}">
                  <span class="rel-badge">${this.escapeHtml(c.direction)} ${this.escapeHtml(c.label)}</span>
                  <span class="peer-name" style="color: ${pCfg.color}">${pCfg.icon} ${this.escapeHtml(c.peer.label)}</span>
                </button>
              `;
            })
            .join('')}
        </div>

        <div class="inspector-actions">
          <button type="button" class="btn-primary-sm" data-open-ref-type="${this.escapeHtml(node.refType)}" data-open-ref-id="${this.escapeHtml(node.refId)}">
            Inspect Source Record →
          </button>
        </div>
      `;

      this.inspectorEl.querySelectorAll('[data-jump-node]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.selectNode(btn.getAttribute('data-jump-node'));
        });
      });

      const openBtn = this.inspectorEl.querySelector('[data-open-ref-id]');
      if (openBtn) {
        openBtn.addEventListener('click', () => {
          this.onOpenRecord(openBtn.getAttribute('data-open-ref-type'), openBtn.getAttribute('data-open-ref-id'));
        });
      }
    }

    render() {
      this.renderGraphOnly();
      this.renderInspector();
    }

    escapeXml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    escapeHtml(str) {
      return this.escapeXml(str);
    }
  }

  global.EchoGraph = {
    KnowledgeGraph,
    TYPE_CONFIG
  };
})(window);

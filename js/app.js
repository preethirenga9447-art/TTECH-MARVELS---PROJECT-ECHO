/**
 * Project Echo - Main Application Controller
 * ------------------------------------------------------------
 * Wires all 8 navigation views, drag-and-drop file ingestion,
 * manual meeting-note/report capture, grounded AI chat,
 * searchable organizational memory, interactive knowledge graph,
 * forgotten knowledge discovery, activity timeline, and settings.
 */

(function (global) {
  'use strict';

  const VIEW_META = {
    dashboard: { title: 'Overview Dashboard', crumb: 'DASHBOARD' },
    upload: { title: 'Knowledge Upload & Ingestion', crumb: 'KNOWLEDGE UPLOAD' },
    assistant: { title: 'Intelligent AI Assistant', crumb: 'AI ASSISTANT' },
    memory: { title: 'Organizational Memory', crumb: 'ORGANIZATIONAL MEMORY' },
    graph: { title: 'Interactive Knowledge Graph', crumb: 'KNOWLEDGE GRAPH' },
    insights: { title: 'Forgotten Knowledge Discovery', crumb: 'FORGOTTEN KNOWLEDGE' },
    activity: { title: 'Activity History & Timeline', crumb: 'ACTIVITY HISTORY' },
    settings: { title: 'Workspace & Integration Settings', crumb: 'SETTINGS' }
  };

  let currentView = 'dashboard';
  let memoryTypeFilter = 'all';
  let memorySearchTerm = '';
  let docSearchTerm = '';
  let docCategoryFilter = 'all';
  let insightCategoryFilter = 'all';
  let activityFilter = 'all';
  let graphInstance = null;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '—';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  // ------------------------------------------------------------
  // NAVIGATION & SIDEBAR
  // ------------------------------------------------------------
  function switchView(viewId, updateHash = true) {
    if (!VIEW_META[viewId]) viewId = 'dashboard';
    currentView = viewId;

    document.querySelectorAll('.view-section').forEach((sec) => {
      const isTarget = sec.id === 'view-' + viewId;
      sec.hidden = !isTarget;
      sec.classList.toggle('active', isTarget);
    });

    document.querySelectorAll('.nav-link[data-view]').forEach((link) => {
      link.classList.toggle('active', link.getAttribute('data-view') === viewId);
    });

    const meta = VIEW_META[viewId];
    document.getElementById('topbarTitle').textContent = meta.title;
    document.getElementById('topbarCrumb').textContent = meta.crumb;

    if (updateHash && location.hash !== '#' + viewId) {
      history.replaceState(null, '', '#' + viewId);
    }

    closeMobileSidebar();

    if (viewId === 'graph' && graphInstance) {
      graphInstance.render();
    }
    if (viewId === 'assistant') {
      scrollChatToBottom();
    }
  }

  function openMobileSidebar() {
    document.getElementById('sidebar').classList.add('open');
    document.getElementById('sidebarBackdrop').classList.add('visible');
  }

  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarBackdrop').classList.remove('visible');
  }

  function bindNavigation() {
    document.querySelectorAll('.nav-link[data-view]').forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        switchView(link.getAttribute('data-view'));
      });
    });

    document.body.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-jump-view]');
      if (trigger) {
        switchView(trigger.getAttribute('data-jump-view'));
      }
    });

    document.getElementById('openSidebarBtn').addEventListener('click', openMobileSidebar);
    document.getElementById('closeSidebarBtn').addEventListener('click', closeMobileSidebar);
    document.getElementById('sidebarBackdrop').addEventListener('click', closeMobileSidebar);

    window.addEventListener('hashchange', () => {
      const target = location.hash.replace('#', '');
      if (VIEW_META[target]) switchView(target, false);
    });
  }

  // ------------------------------------------------------------
  // MODAL INSPECTOR
  // ------------------------------------------------------------
  function openModal({ eyebrow, title, blocks, footerButtons = [] }) {
    document.getElementById('modalEyebrow').textContent = eyebrow || 'DETAILS';
    document.getElementById('modalTitle').textContent = title || 'Details';

    const bodyEl = document.getElementById('modalBody');
    bodyEl.innerHTML = blocks
      .map(
        (b) => `
        <div class="modal-block">
          <h4>${escapeHtml(b.heading)}</h4>
          <div>${b.html || `<p>${escapeHtml(b.text || '')}</p>`}</div>
        </div>
      `
      )
      .join('');

    const footerEl = document.getElementById('modalFooter');
    footerEl.innerHTML = '';
    footerButtons.forEach((btnCfg) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = btnCfg.className || 'btn-secondary-sm';
      btn.textContent = btnCfg.label;
      btn.addEventListener('click', btnCfg.onClick);
      footerEl.appendChild(btn);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-ghost-sm';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', closeModal);
    footerEl.appendChild(closeBtn);

    document.getElementById('detailModal').hidden = false;
  }

  function closeModal() {
    document.getElementById('detailModal').hidden = true;
  }

  function openDocumentModal(docId, fallbackInfo = null) {
    const doc = global.EchoStore.findDocumentById(docId) || (fallbackInfo
      ? {
          id: docId,
          doc_id: docId,
          name: fallbackInfo.title || docId,
          format: 'DOC',
          category: 'Cited Source',
          project: 'Referenced in AI Assistant',
          author: 'Backend Repository',
          date: '—',
          status: 'Cited by /ask',
          isRemote: true,
          summary: `Source citation returned by POST /ask (doc_id: ${docId}).`,
          excerpt: fallbackInfo.snippet || 'No additional excerpt available.'
        }
      : null);
    if (!doc) return;
    const sourceBadge = doc.isRemote ? 'BACKEND REPOSITORY' : doc.isDemo ? 'SAMPLE DEMO DATA' : 'LOCAL UPLOAD';
    openModal({
      eyebrow: `${doc.format} • ${doc.category} • ${sourceBadge}`,
      title: doc.name,
      blocks: [
        {
          heading: 'Metadata & Provenance',
          html: `<p><strong>Doc ID:</strong> ${escapeHtml(doc.doc_id || doc.id)} &nbsp;|&nbsp; <strong>Project:</strong> ${escapeHtml(doc.project)} &nbsp;|&nbsp; <strong>Author:</strong> ${escapeHtml(doc.author || doc.team)} &nbsp;|&nbsp; <strong>Date:</strong> ${escapeHtml(doc.date)} &nbsp;|&nbsp; <strong>Status:</strong> ${escapeHtml(doc.status)}</p>`
        },
        { heading: 'Summary', text: doc.summary },
        { heading: 'Extracted / Indexed Excerpt', text: doc.excerpt }
      ],
      footerButtons: [
        {
          label: 'Ask AI About This Document →',
          className: 'btn-primary-sm',
          onClick: () => {
            closeModal();
            switchView('assistant');
            runAssistantQuery(`Summarize key decisions and context from ${doc.name}`);
          }
        }
      ]
    });
  }

  function openMemoryModal(memId) {
    const rec = global.EchoStore.findMemoryById(memId);
    if (!rec) return;
    const originBadge = rec.isRemote ? 'BACKEND API' : rec.isDemo ? 'SAMPLE DEMO PREVIEW' : 'USER ADDED';
    openModal({
      eyebrow: `${rec.typeLabel} • ${rec.project} • ${originBadge}`,
      title: rec.title,
      blocks: [
        {
          heading: 'Context & Attribution',
          html: `<p><strong>Team:</strong> ${escapeHtml(rec.team)} &nbsp;|&nbsp; <strong>Date:</strong> ${escapeHtml(rec.date)} &nbsp;|&nbsp; <strong>Source:</strong> ${escapeHtml(rec.sourceDocName)}</p>`
        },
        { heading: 'Full Organizational Record', text: rec.details }
      ],
      footerButtons: rec.sourceDocId
        ? [
            {
              label: 'Open Source Document',
              className: 'btn-secondary-sm',
              onClick: () => openDocumentModal(rec.sourceDocId)
            }
          ]
        : []
    });
  }

  function openDiscoveryAlertModal(alert) {
    if (!alert) return;
    const src = alert.source || {};
    const docId = src.doc_id || '';
    const docTitle = src.title || docId || 'Source Document';

    openModal({
      eyebrow: `FORGOTTEN KNOWLEDGE • POST /DISCOVER`,
      title: alert.title || 'Discovered Knowledge',
      blocks: [
        { heading: 'Why This Is Relevant', text: alert.why_relevant || 'No relevance explanation provided.' },
        { heading: 'Solution', text: alert.solution || 'No solution summary provided.' },
        {
          heading: `Source Citation — ${docTitle} (ID: ${docId || '—'})`,
          text: src.snippet || 'No supporting snippet provided.'
        }
      ],
      footerButtons: [
        ...(docId
          ? [
              {
                label: 'Open Source Document',
                className: 'btn-secondary-sm',
                onClick: () => openDocumentModal(docId, { title: docTitle, snippet: src.snippet })
              }
            ]
          : []),
        {
          label: 'Ask AI About This Solution →',
          className: 'btn-primary-sm',
          onClick: () => {
            closeModal();
            switchView('assistant');
            runAssistantQuery(`Explain "${alert.title}" based on ${docTitle} (${docId})`);
          }
        }
      ]
    });
  }

  function formatConflictSourceLabel(src) {
    if (!src) return '';
    const title = src.title || src.doc_id || 'Source Document';
    return src.doc_id ? `${title} (ID: ${src.doc_id})` : title;
  }

  function openConflictModal(conflict) {
    if (!conflict) return;
    const blocks = [
      { heading: 'Old Decision', text: conflict.old || 'Not specified.' },
      ...(conflict.old_source
        ? [
            {
              heading: `Old Source — ${formatConflictSourceLabel(conflict.old_source)}`,
              text: conflict.old_source.snippet || 'No supporting snippet provided.'
            }
          ]
        : []),
      { heading: 'New Decision', text: conflict.new || 'Not specified.' },
      ...(conflict.new_source
        ? [
            {
              heading: `New Source — ${formatConflictSourceLabel(conflict.new_source)}`,
              text: conflict.new_source.snippet || 'No supporting snippet provided.'
            }
          ]
        : []),
      { heading: 'Explanation', text: conflict.explanation || 'No explanation provided.' }
    ];
    openModal({
      eyebrow: 'POLICY / DECISION CONFLICT • GET /CONFLICTS',
      title: conflict.topic || 'Detected Conflict',
      blocks,
      footerButtons: [
        {
          label: 'Ask AI About This Conflict →',
          className: 'btn-primary-sm',
          onClick: () => {
            closeModal();
            switchView('assistant');
            runAssistantQuery(`Explain the conflict on "${conflict.topic}" between "${conflict.old}" and "${conflict.new}"`);
          }
        }
      ]
    });
  }

  function openInsightModal(insight) {
    const primaryDoc = global.EchoStore.findDocumentById(insight.sourceDocId);
    const secondaryDoc = global.EchoStore.findDocumentById(insight.secondaryDocId);

    openModal({
      eyebrow: `${insight.categoryLabel} • ${insight.confidenceLabel}`,
      title: insight.title,
      blocks: [
        { heading: 'Discovery Summary', text: insight.headline + ' ' + insight.description },
        {
          heading: `Primary Source Document (${insight.sourceDocName})`,
          text: primaryDoc ? primaryDoc.excerpt : 'Source document not currently visible (Demo Corpus may be hidden in Settings).'
        },
        {
          heading: `Connected Context (${insight.secondaryDocName})`,
          text: secondaryDoc ? secondaryDoc.excerpt : 'Related document reference.'
        },
        { heading: 'Recommended Next Step', text: insight.recommendedAction }
      ],
      footerButtons: [
        {
          label: 'Explore in Knowledge Graph',
          className: 'btn-secondary-sm',
          onClick: () => {
            closeModal();
            switchView('graph');
          }
        },
        {
          label: 'Ask AI About This Insight →',
          className: 'btn-primary-sm',
          onClick: () => {
            closeModal();
            switchView('assistant');
            runAssistantQuery(`Explain "${insight.title}" and cite both ${insight.sourceDocName} and ${insight.secondaryDocName}`);
          }
        }
      ]
    });
  }

  // ------------------------------------------------------------
  // RENDERERS
  // ------------------------------------------------------------
  function renderTopAndHeroStatus(snapshot) {
    const docsState = snapshot.documentsState || {};
    const connected = global.EchoStore.backend.isConnected();
    const demoOn = snapshot.settings.showDemoCorpus;

    let modeLabel = 'DEMO PREVIEW MODE';
    let sidebarText = 'Sample Demo Preview (Backend Disconnected)';
    let heroState = 'Preview / Local';

    if (!demoOn) {
      modeLabel = 'LOCAL ONLY MODE';
      sidebarText = 'Local Browser Memory Only (Demo Hidden)';
    }
    if (docsState.loading) {
      modeLabel = 'CONNECTING TO BACKEND...';
      sidebarText = 'Syncing with FastAPI Backend';
      heroState = 'Connecting...';
    } else if (docsState.error) {
      modeLabel = 'BACKEND UNAVAILABLE';
      sidebarText = 'Backend API Unreachable';
      heroState = 'Unavailable';
    } else if (connected) {
      modeLabel = 'LIVE BACKEND CONNECTED';
      sidebarText = 'FastAPI Backend + Local Workspace';
      heroState = 'Connected';
    }

    document.getElementById('workspaceStatusText').textContent = modeLabel;
    document.getElementById('sidebarModeText').textContent = sidebarText;
    document.getElementById('heroApiState').textContent = heroState;

    const conflictsState = snapshot.conflictsState || {};
    const heroConflictsEl = document.getElementById('heroConflictsCount');
    if (heroConflictsEl) {
      heroConflictsEl.textContent = conflictsState.loading
        ? '…'
        : conflictsState.error
        ? 'Unavailable'
        : `${(conflictsState.items || []).length} Flagged`;
    }

    const activeCount =
      (snapshot.discoverState?.alerts?.length || 0) + (conflictsState.items?.length || 0);
    const badge = document.getElementById('navInsightBadge');
    badge.textContent = activeCount;
    badge.hidden = activeCount === 0;
  }

  function renderDashboard(snapshot) {
    const m = snapshot.metrics;
    const docsState = snapshot.documentsState || {};
    const timelineState = snapshot.timelineState || {};
    const discoverState = snapshot.discoverState || {};
    const conflictsState = snapshot.conflictsState || {};

    document.getElementById('metricTotalDocs').textContent = docsState.loading && !docsState.loaded ? '…' : m.totalDocuments;
    document.getElementById('metricDocsSub').textContent = docsState.loading
      ? 'Loading documents from backend...'
      : docsState.error
      ? 'Backend error — unable to load documents'
      : `${m.remoteDocumentCount} backend indexed • ${m.localDocumentCount} local`;

    const connected = global.EchoStore.backend.isConnected();
    const recordsLoading = timelineState.loading && !timelineState.loaded && m.totalRecords === 0;
    document.getElementById('metricTotalRecords').textContent = recordsLoading ? '…' : m.totalRecords;
    document.getElementById('metricRecordsSub').textContent = recordsLoading
      ? 'Loading knowledge records from backend...'
      : connected
      ? `${m.remoteRecordCount} from backend • ${m.localRecordCount} local`
      : m.demoRecordCount > 0
      ? `${m.localRecordCount} local • ${m.demoRecordCount} demo preview`
      : timelineState.error
      ? 'Backend unavailable — no live records'
      : `${m.localRecordCount} local • live data unavailable`;

    document.getElementById('metricTotalDecisions').textContent = timelineState.loading && !timelineState.loaded ? '…' : m.totalDecisions;
    document.getElementById('metricDecisionsSub').textContent = timelineState.loading
      ? 'Loading timeline from backend...'
      : timelineState.error
      ? 'Backend error — timeline unavailable'
      : `${m.remoteDecisionCount} from GET /timeline`;

    document.getElementById('metricTotalInsights').textContent =
      conflictsState.loading && !conflictsState.loaded ? '…' : m.totalInsights;
    document.getElementById('metricInsightsSub').textContent = conflictsState.error
      ? 'Backend error — conflicts unavailable'
      : `${m.remoteDiscoverCount} discoveries • ${m.remoteConflictCount} conflicts`;

    // Recent Activities / Decision Timeline Preview (top 5, no mock fallback)
    const actList = document.getElementById('dashboardActivitiesList');
    const timelineItems = Array.isArray(timelineState.items) ? timelineState.items : [];
    if (timelineState.loading && timelineItems.length === 0) {
      actList.innerHTML = `<div class="api-state-box is-loading"><span>Loading recent decisions from FastAPI backend...</span></div>`;
    } else if (timelineState.error && timelineItems.length === 0) {
      actList.innerHTML = `
        <div class="api-state-box is-error">
          <span>${escapeHtml(timelineState.error)}</span>
          <button type="button" class="btn-secondary-sm" data-retry-timeline="true">Retry</button>
        </div>
      `;
    } else if (timelineItems.length === 0) {
      actList.innerHTML = '<p class="muted-text">No backend decision timeline records yet. Upload a document to populate organizational memory.</p>';
    } else {
      actList.innerHTML = timelineItems
        .slice(0, 5)
        .map((item) => {
          const isSuperseded = String(item.status || 'active').toLowerCase() === 'superseded';
          return `
          <div class="activity-item">
            <span class="activity-dot ${isSuperseded ? 'is-insight' : 'is-decision'}"></span>
            <div class="activity-body">
              <div class="activity-title">${escapeHtml(item.decision)}</div>
              <div class="activity-detail">${escapeHtml(item.reason || item.source)}</div>
              <div class="activity-meta">
                <span>${escapeHtml(item.date)}</span>
                <span class="${isSuperseded ? 'status-chip is-pending' : 'status-chip is-indexed'}">${escapeHtml(item.status || 'active')}</span>
              </div>
            </div>
          </div>
        `;
        })
        .join('');
    }

    // Honest Knowledge Processing Status
    const totalDocs = Math.max(1, m.totalDocuments);
    const backendPct = Math.round((m.remoteDocumentCount / totalDocs) * 100);
    const localParsedPct = Math.round((m.localExtracted / totalDocs) * 100);
    const localQueuedPct = Math.round((m.localQueued / totalDocs) * 100);

    document.getElementById('processingStatusPanel').innerHTML = `
      <div class="status-meter-card">
        <div class="status-meter-head">
          <span>FastAPI Backend Documents (GET /documents)</span>
          <span>${docsState.error ? 'Error' : `${m.remoteDocumentCount} docs`}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width: ${backendPct}%"></div></div>
        <div class="status-meter-note">${
          docsState.error
            ? escapeHtml(docsState.error)
            : 'Documents synchronized directly from the FastAPI backend repository.'
        }</div>
      </div>

      <div class="status-meter-card">
        <div class="status-meter-head">
          <span>Local Text Files Parsed in Browser (.txt / .md)</span>
          <span>${m.localExtracted} docs</span>
        </div>
        <div class="progress-track"><div class="progress-fill fill-emerald" style="width: ${localParsedPct}%"></div></div>
        <div class="status-meter-note">Extracted cleanly via browser FileReader and searchable by keyword immediately.</div>
      </div>

      <div class="status-meter-card">
        <div class="status-meter-head">
          <span>Pending Backend Extraction (.pdf / .docx)</span>
          <span>${m.localQueued} docs</span>
        </div>
        <div class="progress-track"><div class="progress-fill fill-amber" style="width: ${localQueuedPct}%"></div></div>
        <div class="status-meter-note">Stored in queue transparently; binary OCR &amp; vector embeddings run once a backend API is connected.</div>
      </div>
    `;

    // Featured Forgotten Knowledge & Conflicts Spotlight (no mock fallback)
    const spotlightEl = document.getElementById('dashboardSpotlightInsight');
    const alerts = Array.isArray(discoverState.alerts) ? discoverState.alerts : [];
    const conflicts = Array.isArray(conflictsState.items) ? conflictsState.items : [];

    if (conflictsState.loading && alerts.length === 0 && conflicts.length === 0) {
      spotlightEl.innerHTML = `<div class="api-state-box is-loading" style="grid-column: 1 / -1;"><span>Checking FastAPI backend for conflicts and discoveries...</span></div>`;
    } else if (conflictsState.error && alerts.length === 0 && conflicts.length === 0) {
      spotlightEl.innerHTML = `
        <div class="api-state-box is-error" style="grid-column: 1 / -1;">
          <span>${escapeHtml(conflictsState.error)}</span>
          <button type="button" class="btn-secondary-sm" data-retry-conflicts="true">Retry</button>
        </div>
      `;
    } else if (alerts.length === 0 && conflicts.length === 0) {
      spotlightEl.innerHTML = `
        <div class="api-state-box" style="grid-column: 1 / -1;">
          <span>No discovery alerts or policy conflicts surfaced yet. Open Forgotten Knowledge to run <code>POST /discover</code>.</span>
          <button type="button" class="btn-secondary-sm" data-jump-view="insights">Open Discovery →</button>
        </div>
      `;
    } else {
      const alertCards = alerts.slice(0, 1).map((a) => `
        <article class="insight-card glass-panel sev-high">
          <div class="insight-top">
            <span class="insight-cat">Discovered Solution</span>
            <span class="local-chip">POST /discover</span>
          </div>
          <h3>${escapeHtml(a.title)}</h3>
          <p class="insight-headline">${escapeHtml(a.why_relevant)}</p>
          <div class="insight-evidence-box">
            <strong>Source:</strong> ${escapeHtml(a.source?.title || a.source?.doc_id || '—')}
          </div>
          <div class="insight-actions">
            <button type="button" class="btn-secondary-sm" data-open-discover-alert="${escapeHtml(a.id)}">View Solution &amp; Source →</button>
          </div>
        </article>
      `);
      const conflictCards = conflicts.slice(0, alerts.length > 0 ? 1 : 2).map((c) => `
        <article class="insight-card glass-panel sev-warning">
          <div class="insight-top">
            <span class="insight-cat">Policy Conflict</span>
            <span class="status-chip is-pending">GET /conflicts</span>
          </div>
          <h3>${escapeHtml(c.topic)}</h3>
          <p class="insight-headline">${escapeHtml(c.explanation)}</p>
          <div class="insight-evidence-box">
            <div><strong>Old:</strong> ${escapeHtml(c.old)}${c.old_source ? ` <em>(${escapeHtml(formatConflictSourceLabel(c.old_source))})</em>` : ''}</div>
            <div><strong>New:</strong> ${escapeHtml(c.new)}${c.new_source ? ` <em>(${escapeHtml(formatConflictSourceLabel(c.new_source))})</em>` : ''}</div>
          </div>
          <div class="insight-actions">
            <button type="button" class="btn-secondary-sm" data-open-conflict="${escapeHtml(c.id)}">Inspect Conflict →</button>
          </div>
        </article>
      `);
      spotlightEl.innerHTML = [...alertCards, ...conflictCards].join('');
    }
  }

  function renderDocumentsTable(snapshot) {
    const wrap = document.getElementById('documentsTableWrap');
    const docsState = snapshot.documentsState || {};

    if (docsState.loading) {
      wrap.innerHTML = `
        <div class="api-state-box is-loading">
          <span>Loading documents from FastAPI backend (<code>GET /documents</code>)...</span>
        </div>
      `;
      return;
    }

    if (docsState.error) {
      wrap.innerHTML = `
        <div class="api-state-box is-error">
          <div>
            <strong>Failed to load documents:</strong> ${escapeHtml(docsState.error)}
          </div>
          <button type="button" class="btn-secondary-sm" data-retry-docs="true">Retry</button>
        </div>
      `;
      return;
    }

    const filtered = snapshot.documents.filter((doc) => {
      const catOk = docCategoryFilter === 'all' || doc.category === docCategoryFilter;
      if (!catOk) return false;
      if (!docSearchTerm) return true;
      const q = docSearchTerm.toLowerCase();
      return (
        doc.name.toLowerCase().includes(q) ||
        doc.project.toLowerCase().includes(q) ||
        (doc.author || '').toLowerCase().includes(q) ||
        (doc.doc_id || '').toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q) ||
        doc.summary.toLowerCase().includes(q)
      );
    });

    if (snapshot.documents.length === 0) {
      wrap.innerHTML = `
        <div class="api-state-box">
          <span>No documents found in the backend repository yet. Upload a document above to get started.</span>
          <button type="button" class="btn-ghost-sm" data-retry-docs="true">↻ Refresh</button>
        </div>
      `;
      return;
    }

    if (filtered.length === 0) {
      wrap.innerHTML = '<p class="muted-text">No documents match the current filter.</p>';
      return;
    }

    wrap.innerHTML = `
      <table class="echo-table">
        <thead>
          <tr>
            <th>Document</th>
            <th>Project &amp; Author</th>
            <th>Processing Status</th>
            <th>Source Type</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((doc) => {
              const statusClass =
                doc.statusType === 'indexed'
                  ? 'is-indexed'
                  : doc.statusType === 'local_parsed'
                  ? 'is-local-parsed'
                  : 'is-pending';
              const sourceChipClass = doc.isDemo ? 'demo-chip' : 'local-chip';
              const sourceChipText = doc.isRemote ? 'Backend API' : doc.isDemo ? 'Demo Corpus' : 'Local Upload';
              return `
                <tr>
                  <td>
                    <div class="doc-name-cell">${escapeHtml(doc.name)}</div>
                    <div class="doc-meta-sub">${escapeHtml(doc.format)}${doc.doc_id ? ` • ID: ${escapeHtml(doc.doc_id)}` : ''} • ${escapeHtml(doc.date)}</div>
                  </td>
                  <td>
                    <div>${escapeHtml(doc.project)}</div>
                    <div class="doc-meta-sub">Author: ${escapeHtml(doc.author || doc.team)}</div>
                  </td>
                  <td><span class="status-chip ${statusClass}">${escapeHtml(doc.status)}</span></td>
                  <td><span class="${sourceChipClass}">${sourceChipText}</span></td>
                  <td>
                    <div class="inline-filters">
                      <button type="button" class="btn-ghost-sm" data-open-doc="${escapeHtml(doc.id)}">Inspect</button>
                      ${
                        !doc.isDemo && !doc.isRemote
                          ? `<button type="button" class="btn-danger-sm" data-delete-doc="${escapeHtml(doc.id)}">Delete</button>`
                          : ''
                      }
                    </div>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }

  function renderMemoryGrid(snapshot) {
    const grid = document.getElementById('memoryGrid');
    const filtered = snapshot.memoryRecords.filter((rec) => {
      const typeOk = memoryTypeFilter === 'all' || rec.type === memoryTypeFilter;
      if (!typeOk) return false;
      if (!memorySearchTerm) return true;
      const q = memorySearchTerm.toLowerCase();
      return (
        rec.title.toLowerCase().includes(q) ||
        rec.project.toLowerCase().includes(q) ||
        rec.team.toLowerCase().includes(q) ||
        rec.summary.toLowerCase().includes(q) ||
        rec.details.toLowerCase().includes(q) ||
        (rec.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });

    if (snapshot.memoryRecords.length === 0) {
      const connected = global.EchoStore.backend.isConnected();
      const emptyMsg = connected
        ? 'No live organizational memory records available yet. Upload a document or run discovery to populate records.'
        : 'No live knowledge records available while backend is disconnected. Connect the backend in Settings or enable the optional Demo Preview.';
      grid.innerHTML = `<div class="glass-panel panel-box"><div class="api-state-box"><span>${emptyMsg}</span></div></div>`;
      return;
    }

    if (filtered.length === 0) {
      grid.innerHTML = '<div class="glass-panel panel-box"><p class="muted-text">No organizational memory records match your search or category filter.</p></div>';
      return;
    }

    grid.innerHTML = filtered
      .map(
        (rec) => {
          const chipClass = rec.isDemo ? 'demo-chip' : 'local-chip';
          const chipLabel = rec.isRemote ? 'Backend API' : rec.isDemo ? 'Demo Preview' : 'User Added';
          return `
        <article class="memory-card glass-panel">
          <div class="memory-card-top">
            <span class="memory-type-badge">${escapeHtml(rec.typeLabel)}</span>
            <span class="${chipClass}">${chipLabel}</span>
          </div>
          <h3>${escapeHtml(rec.title)}</h3>
          <p>${escapeHtml(rec.summary)}</p>
          <div class="memory-meta-row">
            <span>◈ ${escapeHtml(rec.project)}</span>
            <span>◎ ${escapeHtml(rec.team)}</span>
            <span>◷ ${escapeHtml(rec.date)}</span>
          </div>
          ${
            rec.tags && rec.tags.length
              ? `<div class="tag-row">${rec.tags.map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join('')}</div>`
              : ''
          }
          <div class="card-footer-actions">
            <button type="button" class="btn-secondary-sm" data-open-memory="${rec.id}">View Full Context →</button>
            ${
              !rec.isDemo && !rec.isRemote
                ? `<button type="button" class="btn-ghost-sm" data-delete-memory="${rec.id}">Remove</button>`
                : `<span class="doc-meta-sub">${escapeHtml(rec.sourceDocName)}</span>`
            }
          </div>
        </article>
      `;
        }
      )
      .join('');
  }

  function renderInsightsGrid(snapshot) {
    const grid = document.getElementById('insightsGrid');
    const discoverState = snapshot.discoverState || {};
    const submitBtn = document.getElementById('discoverSubmitBtn');
    const issueInput = document.getElementById('discoverIssueText');

    if (submitBtn) {
      submitBtn.disabled = Boolean(discoverState.loading);
      submitBtn.textContent = discoverState.loading ? 'Discovering...' : 'Discover Related Knowledge →';
    }
    if (issueInput) {
      issueInput.disabled = Boolean(discoverState.loading);
    }

    if (discoverState.loading) {
      grid.innerHTML = `
        <div class="glass-panel panel-box" style="grid-column: 1 / -1;">
          <div class="api-state-box is-loading">
            <span>Searching organizational memory for similar historical issues (<code>POST /discover</code>)...</span>
          </div>
        </div>
      `;
      return;
    }

    if (discoverState.error) {
      grid.innerHTML = `
        <div class="glass-panel panel-box" style="grid-column: 1 / -1;">
          <div class="api-state-box is-error">
            <div><strong>Discovery failed:</strong> ${escapeHtml(discoverState.error)}</div>
            ${
              discoverState.lastQuery?.issue_text
                ? `<button type="button" class="btn-secondary-sm" data-retry-discover="true">Retry</button>`
                : ''
            }
          </div>
        </div>
      `;
      return;
    }

    if (!discoverState.loaded) {
      grid.innerHTML = `
        <div class="glass-panel panel-box" style="grid-column: 1 / -1;">
          <div class="api-state-box">
            <span>Enter an issue description and optional project above to discover relevant past solutions from the FastAPI backend (<code>POST /discover</code>).</span>
          </div>
        </div>
      `;
      return;
    }

    let list = Array.isArray(discoverState.alerts) ? discoverState.alerts : [];
    if (insightCategoryFilter !== 'all') {
      list = list.filter((a) => (a.category || 'similar_problem') === insightCategoryFilter);
    }

    if (list.length === 0) {
      const q = discoverState.lastQuery;
      grid.innerHTML = `
        <div class="glass-panel panel-box" style="grid-column: 1 / -1;">
          <div class="api-state-box">
            <span>No forgotten knowledge alerts matched${q?.issue_text ? ` "${escapeHtml(q.issue_text)}"` : ''}${q?.project ? ` in ${escapeHtml(q.project)}` : ''}.</span>
          </div>
        </div>
      `;
      return;
    }

    grid.innerHTML = list
      .map((alert) => {
        const src = alert.source || {};
        const docId = src.doc_id || '';
        const docTitle = src.title || docId || 'Untitled Source';
        const snippet = src.snippet || '';
        return `
        <article class="insight-card glass-panel sev-high">
          <div class="insight-top">
            <span class="insight-cat">Discovered Solution</span>
            <span class="local-chip">ID: ${escapeHtml(docId || '—')}</span>
          </div>
          <h3>${escapeHtml(alert.title)}</h3>
          <p class="insight-headline">${escapeHtml(alert.why_relevant || 'Relevant historical knowledge matched.')}</p>
          <p class="insight-desc"><strong>Solution:</strong> ${escapeHtml(alert.solution || 'No solution details provided.')}</p>
          <div class="insight-evidence-box">
            <div><strong>Source Document:</strong> ${escapeHtml(docTitle)} (<code>${escapeHtml(docId || '—')}</code>)</div>
            <div><strong>Snippet:</strong> ${escapeHtml(snippet || 'No snippet provided.')}</div>
          </div>
          <div class="insight-actions">
            <button type="button" class="btn-primary-sm" data-open-discover-alert="${escapeHtml(alert.id)}">View Solution &amp; Source</button>
            ${
              docId
                ? `<button type="button" class="btn-ghost-sm" data-open-doc="${escapeHtml(docId)}" data-doc-title="${escapeHtml(docTitle)}" data-doc-snippet="${escapeHtml(snippet)}">Open Document</button>`
                : ''
            }
          </div>
        </article>
      `;
      })
      .join('');
  }

  function renderConflictsGrid(snapshot) {
    const grid = document.getElementById('conflictsGrid');
    if (!grid) return;
    const conflictsState = snapshot.conflictsState || {};
    const refreshBtn = document.getElementById('refreshConflictsBtn');

    if (refreshBtn) {
      refreshBtn.disabled = Boolean(conflictsState.loading);
      refreshBtn.textContent = conflictsState.loading ? 'Loading...' : '↻ Refresh Conflicts';
    }

    if (conflictsState.loading) {
      grid.innerHTML = `
        <div style="grid-column: 1 / -1;">
          <div class="api-state-box is-loading">
            <span>Loading policy &amp; decision conflicts from FastAPI backend (<code>GET /conflicts</code>)...</span>
          </div>
        </div>
      `;
      return;
    }

    if (conflictsState.error) {
      grid.innerHTML = `
        <div style="grid-column: 1 / -1;">
          <div class="api-state-box is-error">
            <div><strong>Failed to load conflicts:</strong> ${escapeHtml(conflictsState.error)}</div>
            <button type="button" class="btn-secondary-sm" data-retry-conflicts="true">Retry</button>
          </div>
        </div>
      `;
      return;
    }

    const items = Array.isArray(conflictsState.items) ? conflictsState.items : [];
    if (items.length === 0) {
      grid.innerHTML = `
        <div style="grid-column: 1 / -1;">
          <div class="api-state-box">
            <span>No policy or decision conflicts detected by the backend.</span>
            <button type="button" class="btn-ghost-sm" data-retry-conflicts="true">↻ Refresh</button>
          </div>
        </div>
      `;
      return;
    }

    grid.innerHTML = items
      .map(
        (conflict) => `
        <article class="insight-card glass-panel sev-warning">
          <div class="insight-top">
            <span class="insight-cat">Policy / Decision Conflict</span>
            <span class="status-chip is-pending">Conflict</span>
          </div>
          <h3>${escapeHtml(conflict.topic)}</h3>
          <div class="insight-evidence-box">
            <div><strong>Old Decision:</strong> ${escapeHtml(conflict.old || 'Not specified.')}</div>
            ${
              conflict.old_source
                ? `<div><strong>Old Source:</strong> ${escapeHtml(formatConflictSourceLabel(conflict.old_source))}${
                    conflict.old_source.snippet ? ` — "${escapeHtml(conflict.old_source.snippet)}"` : ''
                  }</div>`
                : ''
            }
            <div><strong>New Decision:</strong> ${escapeHtml(conflict.new || 'Not specified.')}</div>
            ${
              conflict.new_source
                ? `<div><strong>New Source:</strong> ${escapeHtml(formatConflictSourceLabel(conflict.new_source))}${
                    conflict.new_source.snippet ? ` — "${escapeHtml(conflict.new_source.snippet)}"` : ''
                  }</div>`
                : ''
            }
          </div>
          <p class="insight-desc">${escapeHtml(conflict.explanation || 'No explanation provided.')}</p>
          <div class="insight-actions">
            <button type="button" class="btn-primary-sm" data-open-conflict="${escapeHtml(conflict.id)}">Inspect Conflict</button>
          </div>
        </article>
      `
      )
      .join('');
  }

  function renderActivityTimeline(snapshot) {
    const container = document.getElementById('fullActivityTimeline');
    const timelineState = snapshot.timelineState || {};
    const applyBtn = document.getElementById('timelineApplyBtn');
    const refreshBtn = document.getElementById('refreshTimelineBtn');
    const datalist = document.getElementById('timelineProjectOptions');

    if (datalist) {
      const projects = Array.from(
        new Set((snapshot.documents || []).map((d) => String(d.project || '').trim()).filter(Boolean))
      ).sort();
      datalist.innerHTML = projects.map((p) => `<option value="${escapeHtml(p)}"></option>`).join('');
    }

    if (applyBtn) {
      applyBtn.disabled = Boolean(timelineState.loading);
      applyBtn.textContent = timelineState.loading ? 'Loading...' : 'Filter Project';
    }
    if (refreshBtn) {
      refreshBtn.disabled = Boolean(timelineState.loading);
    }

    if (timelineState.loading) {
      container.innerHTML = `
        <div class="api-state-box is-loading">
          <span>Loading decision timeline from FastAPI backend (<code>GET /timeline?project=${escapeHtml(timelineState.project || '')}</code>)...</span>
        </div>
      `;
      return;
    }

    if (timelineState.error) {
      container.innerHTML = `
        <div class="api-state-box is-error">
          <div><strong>Failed to load timeline:</strong> ${escapeHtml(timelineState.error)}</div>
          <button type="button" class="btn-secondary-sm" data-retry-timeline="true">Retry</button>
        </div>
      `;
      return;
    }

    const allItems = Array.isArray(timelineState.items) ? timelineState.items : [];
    const items = allItems.filter((item) => {
      const status = String(item.status || 'active').toLowerCase();
      if (activityFilter === 'active') return status === 'active';
      if (activityFilter === 'superseded') return status === 'superseded';
      return true;
    });

    if (allItems.length === 0) {
      const projLabel = timelineState.project ? ` for "${escapeHtml(timelineState.project)}"` : '';
      container.innerHTML = `
        <div class="api-state-box">
          <span>No decision timeline records found${projLabel}.</span>
          <button type="button" class="btn-ghost-sm" data-retry-timeline="true">↻ Refresh</button>
        </div>
      `;
      return;
    }

    if (items.length === 0) {
      container.innerHTML = `
        <div class="api-state-box">
          <span>No timeline decisions match status "${escapeHtml(activityFilter)}".</span>
        </div>
      `;
      return;
    }

    container.innerHTML = items
      .map((item) => {
        const statusNorm = String(item.status || 'active').toLowerCase();
        const isSuperseded = statusNorm === 'superseded';
        const dotClass = isSuperseded ? 'is-insight' : 'is-decision';
        const statusChipClass = isSuperseded ? 'status-chip is-pending' : 'status-chip is-indexed';
        return `
        <div class="activity-item">
          <span class="activity-dot ${dotClass}"></span>
          <div class="activity-body">
            <div class="activity-title">${escapeHtml(item.decision)}</div>
            <div class="activity-detail">${escapeHtml(item.reason || 'No rationale recorded.')}</div>
            <div class="activity-meta">
              <span>◷ ${escapeHtml(item.date)}</span>
              <span>•</span>
              <span>Source: ${escapeHtml(item.source)}</span>
              <span>•</span>
              <span class="${statusChipClass}">${escapeHtml(item.status || 'active')}</span>
            </div>
          </div>
        </div>
      `;
      })
      .join('');
  }

  function renderChatStream(snapshot) {
    const stream = document.getElementById('chatMessages');
    const history = snapshot.chatHistory || [];
    const askState = snapshot.askState || {};

    const chatInput = document.getElementById('chatInput');
    const chatSubmitBtn = document.querySelector('#chatForm button[type="submit"]');
    if (chatInput) chatInput.disabled = Boolean(askState.loading);
    if (chatSubmitBtn) {
      chatSubmitBtn.disabled = Boolean(askState.loading);
      chatSubmitBtn.innerHTML = askState.loading
        ? '<span>Asking...</span>'
        : '<span>Ask Echo</span><span>→</span>';
    }

    const welcomeHtml = `
      <div class="chat-msg assistant">
        <div class="chat-bubble">
          <div class="assistant-head">
            <span class="assistant-title">✦ Project Echo — Organizational Intelligence Assistant</span>
            <span class="demo-chip">Connected to FastAPI (POST /ask)</span>
          </div>
          <div class="assistant-body">
            <p>${
              history.length === 0 && !askState.loading
                ? 'Conversation is empty. Ask a question below or pick a suggested prompt to search organizational memory with source citations.'
                : 'Ask me about previous organizational decisions, technical solutions, policy updates, or uploaded documents. Every answer cites its exact source documents and snippets.'
            }</p>
          </div>
        </div>
      </div>
    `;

    const msgsHtml = history
      .map((msg) => {
        if (msg.role === 'user') {
          return `
            <div class="chat-msg user">
              <div class="chat-bubble">${escapeHtml(msg.text)}</div>
            </div>
          `;
        }

        if (msg.isError) {
          return `
            <div class="chat-msg assistant">
              <div class="chat-bubble">
                <div class="assistant-head">
                  <span class="assistant-title">Unable to Reach Echo Assistant</span>
                  <span class="status-chip is-pending">Error</span>
                </div>
                <div class="feedback-banner is-error" style="margin-top:0;">
                  ${escapeHtml(msg.errorMessage || 'Backend request failed.')}
                </div>
                ${
                  msg.question
                    ? `<div class="followup-bar"><button type="button" class="followup-btn" data-retry-ask="${escapeHtml(msg.question)}">↻ Retry Question</button></div>`
                    : ''
                }
              </div>
            </div>
          `;
        }

        const res = msg.response || {};
        const sources = Array.isArray(res.sources) ? res.sources : [];
        const sourcesHtml =
          sources.length > 0
            ? `
            <div class="sources-box">
              <div class="sources-heading">Attributed Sources (${sources.length})</div>
              <div class="sources-grid">
                ${sources
                  .map((s) => {
                    const docId = s.doc_id || s.docId || s.id || '';
                    const docTitle = s.title || s.docName || docId || 'Untitled Source';
                    const snippet = s.snippet || s.relevantInfo || '';
                    return `
                    <div class="source-card">
                      <div class="source-card-top">
                        <span class="source-doc-name">${escapeHtml(docTitle)}</span>
                        <span class="local-chip">ID: ${escapeHtml(docId || '—')}</span>
                      </div>
                      ${s.project ? `<div class="source-project">Project: ${escapeHtml(s.project)}</div>` : ''}
                      <div class="source-excerpt">${escapeHtml(snippet || 'No snippet provided.')}</div>
                      ${s.context ? `<div class="source-context">${escapeHtml(s.context)}</div>` : ''}
                      ${
                        docId
                          ? `<button type="button" class="btn-link" style="text-align:left; font-size:11.5px;" data-open-doc="${escapeHtml(docId)}" data-doc-title="${escapeHtml(docTitle)}" data-doc-snippet="${escapeHtml(snippet)}">Open Document Details →</button>`
                          : ''
                      }
                    </div>
                  `;
                  })
                  .join('')}
              </div>
            </div>
          `
            : `
            <div class="sources-box">
              <div class="sources-heading">Attributed Sources (0)</div>
              <p class="muted-text" style="font-size:12px; margin:0;">No source citations were returned for this response.</p>
            </div>
          `;

        const followUpsHtml =
          res.followUps && res.followUps.length > 0
            ? `
            <div class="followup-bar">
              ${res.followUps
                .map((q) => `<button type="button" class="followup-btn" data-followup-q="${escapeHtml(q)}">↳ ${escapeHtml(q)}</button>`)
                .join('')}
            </div>
          `
            : '';

        return `
          <div class="chat-msg assistant">
            <div class="chat-bubble">
              <div class="assistant-head">
                <span class="assistant-title">${escapeHtml(res.answerTitle || 'Echo Assistant Response')}</span>
                <span class="${res.grounded ? 'local-chip' : 'status-chip is-pending'}">${escapeHtml(res.modeLabel || 'Backend Response')}</span>
              </div>
              <div class="assistant-body">
                ${(res.answerParagraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
              </div>
              ${sourcesHtml}
              ${followUpsHtml}
            </div>
          </div>
        `;
      })
      .join('');

    const loadingHtml = askState.loading
      ? `
        <div class="chat-msg assistant">
          <div class="chat-bubble">
            <div class="assistant-head">
              <span class="assistant-title">✦ Searching Organizational Memory...</span>
              <span class="status-chip is-local-parsed">POST /ask</span>
            </div>
            <div class="assistant-body">
              <p class="muted-text">Querying FastAPI backend and retrieving cited sources...</p>
            </div>
          </div>
        </div>
      `
      : '';

    stream.innerHTML = welcomeHtml + msgsHtml + loadingHtml;
    scrollChatToBottom();
  }

  function scrollChatToBottom() {
    const stream = document.getElementById('chatMessages');
    if (stream) stream.scrollTop = stream.scrollHeight;
  }

  function renderSettings(snapshot) {
    const s = snapshot.settings;
    const envUrl = global.EchoAPI?.getConfiguredEnvBaseUrl?.() || '';
    const endpointInput = document.getElementById('settingApiEndpoint');
    document.getElementById('settingShowDemo').checked = Boolean(s.showDemoCorpus);
    document.getElementById('settingStrictCitations').checked = Boolean(s.strictCitationMode);
    document.getElementById('settingContradictions').checked = Boolean(s.autoDetectContradictions);
    endpointInput.value = s.apiEndpoint || '';
    if (envUrl) {
      endpointInput.placeholder = `${envUrl} (from VITE_API_BASE_URL)`;
    }
    document.getElementById('settingLlmProvider').value = s.llmProvider || 'gemini';
    document.getElementById('settingVectorStore').value = s.vectorStore || 'pgvector';
    document.getElementById('settingStorageBucket').value = s.storageBucket || '';
  }

  function renderAll(snapshot) {
    renderTopAndHeroStatus(snapshot);
    renderDashboard(snapshot);
    renderDocumentsTable(snapshot);
    renderMemoryGrid(snapshot);
    renderInsightsGrid(snapshot);
    renderConflictsGrid(snapshot);
    renderActivityTimeline(snapshot);
    renderChatStream(snapshot);
    renderSettings(snapshot);
  }

  // ------------------------------------------------------------
  // FEATURE INTERACTIONS
  // ------------------------------------------------------------
  function todayIsoDate() {
    return new Date().toISOString().slice(0, 10);
  }

  function renderUploadAlerts(alerts) {
    const alertsBox = document.getElementById('uploadAlertsBox');
    if (!alertsBox) return;
    if (!Array.isArray(alerts) || alerts.length === 0) {
      alertsBox.hidden = true;
      alertsBox.innerHTML = '';
      return;
    }

    const itemsHtml = alerts
      .map((alert) => {
        if (typeof alert === 'string') {
          return `<li>${escapeHtml(alert)}</li>`;
        }
        const title = alert?.title || alert?.topic || 'Knowledge Alert';
        const detail = alert?.why_relevant || alert?.explanation || alert?.solution || alert?.message || '';
        return `<li><strong>${escapeHtml(title)}</strong>${detail ? ` — ${escapeHtml(detail)}` : ''}</li>`;
      })
      .join('');

    alertsBox.hidden = false;
    alertsBox.className = 'feedback-banner is-warn';
    alertsBox.innerHTML = `<strong>Upload Alerts (${alerts.length}):</strong><ul style="margin:6px 0 0 18px;">${itemsHtml}</ul>`;
  }

  async function handleFilesSelected(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const projectInput = document.getElementById('uploadProject');
    const authorInput = document.getElementById('uploadAuthor');
    const dateInput = document.getElementById('uploadDate');
    const browseBtn = document.getElementById('browseFilesBtn');
    const feedback = document.getElementById('uploadFeedback');
    const allowedExt = ['pdf', 'docx', 'doc', 'txt', 'md'];

    const project = projectInput.value.trim();
    const author = authorInput.value.trim();
    const date = dateInput.value.trim() || todayIsoDate();

    const supportedFiles = [];
    let ignoredCount = 0;
    files.forEach((file) => {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (allowedExt.includes(ext)) {
        supportedFiles.push(file);
      } else {
        ignoredCount++;
      }
    });

    if (supportedFiles.length === 0) {
      feedback.hidden = false;
      feedback.className = 'feedback-banner is-warn';
      feedback.textContent = 'No supported files selected. Please upload PDF, DOCX, DOC, TXT, or MD files.';
      renderUploadAlerts([]);
      return;
    }

    if (!project || !author) {
      feedback.hidden = false;
      feedback.className = 'feedback-banner is-warn';
      feedback.textContent = 'Please fill in both Related Project and Author before uploading.';
      renderUploadAlerts([]);
      return;
    }

    const originalBtnText = browseBtn.textContent;
    browseBtn.disabled = true;
    browseBtn.textContent = 'Uploading...';
    feedback.hidden = false;
    feedback.className = 'feedback-banner';
    feedback.textContent = `Uploading ${supportedFiles.length} file(s) to FastAPI backend (POST /upload)...`;
    renderUploadAlerts([]);

    const successes = [];
    const errors = [];
    const collectedAlerts = [];

    try {
      for (const file of supportedFiles) {
        try {
          const res = await global.EchoStore.uploadDocumentToBackend({
            file,
            project,
            author,
            date
          });
          successes.push(`${file.name} (doc_id: ${res.doc_id || '—'}, chunks: ${res.chunks})`);
          if (Array.isArray(res.alerts) && res.alerts.length > 0) {
            collectedAlerts.push(...res.alerts);
          }
        } catch (err) {
          errors.push(`${file.name}: ${err?.message || 'Upload failed.'}`);
        }
      }

      if (errors.length === 0) {
        feedback.className = ignoredCount > 0 ? 'feedback-banner is-warn' : 'feedback-banner';
        feedback.textContent =
          `Uploaded ${successes.length} file(s): ${successes.join('; ')}.` +
          (ignoredCount > 0 ? ` (${ignoredCount} unsupported file skipped.)` : '');
      } else if (successes.length === 0) {
        feedback.className = 'feedback-banner is-error';
        feedback.textContent = `Upload failed — ${errors.join(' | ')}`;
      } else {
        feedback.className = 'feedback-banner is-warn';
        feedback.textContent = `Uploaded ${successes.length} file(s) (${successes.join('; ')}). Failed (${errors.length}): ${errors.join(' | ')}`;
      }

      renderUploadAlerts(collectedAlerts);
    } finally {
      browseBtn.disabled = false;
      browseBtn.textContent = originalBtnText;
    }
  }

  function bindUploadAndNotes() {
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');
    const browseBtn = document.getElementById('browseFilesBtn');
    const uploadDateEl = document.getElementById('uploadDate');
    const noteDateEl = document.getElementById('noteDate');

    if (uploadDateEl && !uploadDateEl.value) uploadDateEl.value = todayIsoDate();
    if (noteDateEl && !noteDateEl.value) noteDateEl.value = todayIsoDate();

    browseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });

    dropZone.addEventListener('click', () => fileInput.click());
    dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });

    fileInput.addEventListener('change', () => {
      handleFilesSelected(fileInput.files);
      fileInput.value = '';
    });

    ['dragenter', 'dragover'].forEach((evtName) => {
      dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach((evtName) => {
      dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
      });
    });

    dropZone.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files) {
        handleFilesSelected(e.dataTransfer.files);
      }
    });

    document.getElementById('manualEntryForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const entryType = document.getElementById('noteType').value;
      const project = document.getElementById('noteProject').value.trim();
      const title = document.getElementById('noteTitle').value.trim();
      const author = document.getElementById('noteTeam').value.trim();
      const date = (document.getElementById('noteDate').value || '').trim() || todayIsoDate();
      const content = document.getElementById('noteContent').value.trim();
      const tags = document.getElementById('noteTags').value.trim();
      const submitBtn = document.getElementById('manualSubmitBtn');
      const fb = document.getElementById('manualEntryFeedback');

      if (!title || !content || !project || !author) {
        fb.hidden = false;
        fb.className = 'feedback-banner is-warn';
        fb.textContent = 'Please complete Project, Title, Author / Team, and Content.';
        return;
      }

      const safeFileSlug = title.replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || 'manual_note';
      const documentBody = [
        `Title: ${title}`,
        `Type: ${entryType}`,
        `Project: ${project}`,
        `Author: ${author}`,
        `Date: ${date}`,
        tags ? `Tags: ${tags}` : null,
        '',
        content
      ]
        .filter((line) => line !== null)
        .join('\n');

      const noteFile = new File([documentBody], `${safeFileSlug}.txt`, { type: 'text/plain' });

      const origText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Uploading...';
      fb.hidden = false;
      fb.className = 'feedback-banner';
      fb.textContent = `Uploading "${title}" to FastAPI backend (POST /upload)...`;

      try {
        const res = await global.EchoStore.uploadDocumentToBackend({
          file: noteFile,
          project,
          author,
          date
        });

        e.target.reset();
        if (noteDateEl) noteDateEl.value = todayIsoDate();

        fb.className = 'feedback-banner';
        fb.textContent = `Uploaded "${title}" (doc_id: ${res.doc_id || '—'}, chunks: ${res.chunks}).`;
        renderUploadAlerts(res.alerts || []);
      } catch (err) {
        fb.className = 'feedback-banner is-error';
        fb.textContent = `Upload failed: ${err?.message || 'Unable to upload entry to backend.'}`;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
      }
    });

    document.getElementById('docSearchInput').addEventListener('input', (e) => {
      docSearchTerm = e.target.value;
      renderDocumentsTable(global.EchoStore.getSnapshot());
    });

    document.getElementById('docCategoryFilter').addEventListener('change', (e) => {
      docCategoryFilter = e.target.value;
      renderDocumentsTable(global.EchoStore.getSnapshot());
    });

    const refreshDocsBtn = document.getElementById('refreshDocsBtn');
    if (refreshDocsBtn) {
      refreshDocsBtn.addEventListener('click', () => {
        global.EchoStore.loadDocuments();
      });
    }
  }

  async function runAssistantQuery(text) {
    const clean = (text || '').trim();
    if (!clean) {
      const input = document.getElementById('chatInput');
      if (input) input.focus();
      return;
    }
    await global.EchoStore.askAssistant(clean);
  }

  function bindAssistant() {
    const bar = document.getElementById('suggestedPromptsBar');
    bar.innerHTML = global.ECHO_DEMO_DATA.suggestedPrompts
      .map((q) => `<button type="button" class="prompt-chip" data-suggest-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`)
      .join('');

    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-suggest-q]');
      if (btn) runAssistantQuery(btn.getAttribute('data-suggest-q'));
    });

    document.getElementById('chatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('chatInput');
      const val = input.value.trim();
      if (!val) {
        input.value = '';
        input.focus();
        return;
      }
      input.value = '';
      runAssistantQuery(val);
    });

    document.getElementById('clearChatBtn').addEventListener('click', () => {
      global.EchoStore.clearChatHistory();
    });

    document.getElementById('chatMessages').addEventListener('click', (e) => {
      const followBtn = e.target.closest('[data-followup-q]');
      if (followBtn) {
        runAssistantQuery(followBtn.getAttribute('data-followup-q'));
        return;
      }
      const retryBtn = e.target.closest('[data-retry-ask]');
      if (retryBtn) {
        runAssistantQuery(retryBtn.getAttribute('data-retry-ask'));
      }
    });
  }

  function bindFiltersAndDelegatedActions() {
    // Memory filters
    document.getElementById('memorySearchInput').addEventListener('input', (e) => {
      memorySearchTerm = e.target.value;
      renderMemoryGrid(global.EchoStore.getSnapshot());
    });

    document.getElementById('memoryTypeTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mem-type]');
      if (!btn) return;
      memoryTypeFilter = btn.getAttribute('data-mem-type');
      document.querySelectorAll('#memoryTypeTabs .pill').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      renderMemoryGrid(global.EchoStore.getSnapshot());
    });

    // Discover form (POST /discover)
    const discoverForm = document.getElementById('discoverForm');
    if (discoverForm) {
      discoverForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const issueEl = document.getElementById('discoverIssueText');
        const projectEl = document.getElementById('discoverProject');
        const fb = document.getElementById('discoverFeedback');
        const issueText = (issueEl?.value || '').trim();
        const project = (projectEl?.value || '').trim();

        if (!issueText) {
          if (fb) {
            fb.hidden = false;
            fb.className = 'feedback-banner is-warn';
            fb.textContent = 'Please describe an issue before searching Forgotten Knowledge.';
          }
          if (issueEl) issueEl.focus();
          return;
        }

        if (fb) fb.hidden = true;
        insightCategoryFilter = 'all';
        document.querySelectorAll('#insightFilterPills .pill').forEach((p) => {
          p.classList.toggle('active', p.getAttribute('data-insight-cat') === 'all');
        });
        await global.EchoStore.discoverKnowledge({ issue_text: issueText, project });
      });
    }

    // Insight filters
    document.getElementById('insightFilterPills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-insight-cat]');
      if (!btn) return;
      insightCategoryFilter = btn.getAttribute('data-insight-cat');
      document.querySelectorAll('#insightFilterPills .pill').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      renderInsightsGrid(global.EchoStore.getSnapshot());
    });

    // Activity / Decision Timeline filters
    document.getElementById('activityFilterPills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act-filter]');
      if (!btn) return;
      activityFilter = btn.getAttribute('data-act-filter');
      document.querySelectorAll('#activityFilterPills .pill').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      renderActivityTimeline(global.EchoStore.getSnapshot());
    });

    const timelineForm = document.getElementById('timelineFilterForm');
    const timelineInput = document.getElementById('timelineProjectInput');
    if (timelineForm && timelineInput) {
      timelineForm.addEventListener('submit', (e) => {
        e.preventDefault();
        global.EchoStore.loadTimeline(timelineInput.value.trim());
      });
    }

    const timelineResetBtn = document.getElementById('timelineResetBtn');
    if (timelineResetBtn && timelineInput) {
      timelineResetBtn.addEventListener('click', () => {
        timelineInput.value = '';
        global.EchoStore.loadTimeline('');
      });
    }

    const refreshTimelineBtn = document.getElementById('refreshTimelineBtn');
    if (refreshTimelineBtn) {
      refreshTimelineBtn.addEventListener('click', () => {
        const proj = timelineInput ? timelineInput.value.trim() : '';
        global.EchoStore.loadTimeline(proj);
      });
    }

    const refreshConflictsBtn = document.getElementById('refreshConflictsBtn');
    if (refreshConflictsBtn) {
      refreshConflictsBtn.addEventListener('click', () => {
        global.EchoStore.loadConflicts();
      });
    }

    // Global delegated clicks for open/delete/acknowledge actions
    document.body.addEventListener('click', (e) => {
      const openDocBtn = e.target.closest('[data-open-doc]');
      if (openDocBtn) {
        return openDocumentModal(openDocBtn.getAttribute('data-open-doc'), {
          title: openDocBtn.getAttribute('data-doc-title'),
          snippet: openDocBtn.getAttribute('data-doc-snippet')
        });
      }

      const delDocBtn = e.target.closest('[data-delete-doc]');
      if (delDocBtn) return global.EchoStore.deleteLocalDocument(delDocBtn.getAttribute('data-delete-doc'));

      const openMemBtn = e.target.closest('[data-open-memory]');
      if (openMemBtn) return openMemoryModal(openMemBtn.getAttribute('data-open-memory'));

      const delMemBtn = e.target.closest('[data-delete-memory]');
      if (delMemBtn) return global.EchoStore.deleteLocalMemoryRecord(delMemBtn.getAttribute('data-delete-memory'));

      const openInsBtn = e.target.closest('[data-open-insight]');
      if (openInsBtn) {
        const id = openInsBtn.getAttribute('data-open-insight');
        const ins = global.EchoStore.getInsights().find((i) => i.id === id);
        if (ins) openInsightModal(ins);
        return;
      }

      const ackInsBtn = e.target.closest('[data-ack-insight]');
      if (ackInsBtn) {
        global.EchoStore.toggleInsightAcknowledge(ackInsBtn.getAttribute('data-ack-insight'));
        return;
      }

      const retryDocsBtn = e.target.closest('[data-retry-docs]');
      if (retryDocsBtn) {
        global.EchoStore.loadDocuments();
        return;
      }

      const openDiscoverBtn = e.target.closest('[data-open-discover-alert]');
      if (openDiscoverBtn) {
        const id = openDiscoverBtn.getAttribute('data-open-discover-alert');
        const alerts = global.EchoStore.getSnapshot().discoverState?.alerts || [];
        const alert = alerts.find((a) => a.id === id);
        if (alert) openDiscoveryAlertModal(alert);
        return;
      }

      const retryDiscoverBtn = e.target.closest('[data-retry-discover]');
      if (retryDiscoverBtn) {
        const lastQuery = global.EchoStore.getSnapshot().discoverState?.lastQuery;
        if (lastQuery?.issue_text) {
          global.EchoStore.discoverKnowledge(lastQuery);
        }
        return;
      }

      const retryTimelineBtn = e.target.closest('[data-retry-timeline]');
      if (retryTimelineBtn) {
        const currentProj = global.EchoStore.getSnapshot().timelineState?.project || '';
        global.EchoStore.loadTimeline(currentProj);
        return;
      }

      const openConflictBtn = e.target.closest('[data-open-conflict]');
      if (openConflictBtn) {
        const id = openConflictBtn.getAttribute('data-open-conflict');
        const items = global.EchoStore.getSnapshot().conflictsState?.items || [];
        const conflict = items.find((c) => c.id === id);
        if (conflict) openConflictModal(conflict);
        return;
      }

      const retryConflictsBtn = e.target.closest('[data-retry-conflicts]');
      if (retryConflictsBtn) {
        global.EchoStore.loadConflicts();
      }
    });

    // Modal closing
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('detailModal').addEventListener('click', (e) => {
      if (e.target.id === 'detailModal') closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });
  }

  function initKnowledgeGraph() {
    const svgEl = document.getElementById('knowledgeGraphSvg');
    const inspectorEl = document.getElementById('graphInspector');

    graphInstance = new global.EchoGraph.KnowledgeGraph({
      svgEl,
      inspectorEl,
      onOpenRecord: (refType, refId) => {
        if (refType === 'document') openDocumentModal(refId);
        else openMemoryModal(refId);
      }
    });

    // Render legend
    const legendEl = document.getElementById('graphLegend');
    legendEl.innerHTML = Object.values(global.EchoGraph.TYPE_CONFIG)
      .map(
        (cfg) => `
        <span class="legend-item">
          <span class="legend-dot" style="background: ${cfg.color}; box-shadow: 0 0 8px ${cfg.glow};"></span>
          <span>${escapeHtml(cfg.label)}</span>
        </span>
      `
      )
      .join('');

    document.getElementById('graphFilterPills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-graph-type]');
      if (!btn) return;
      document.querySelectorAll('#graphFilterPills .pill').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      graphInstance.setFilter(btn.getAttribute('data-graph-type'));
    });

    document.getElementById('graphSearchInput').addEventListener('input', (e) => {
      graphInstance.setSearch(e.target.value);
    });

    document.getElementById('graphZoomIn').addEventListener('click', () => graphInstance.adjustZoom(0.15));
    document.getElementById('graphZoomOut').addEventListener('click', () => graphInstance.adjustZoom(-0.15));
    document.getElementById('graphResetBtn').addEventListener('click', () => {
      document.getElementById('graphSearchInput').value = '';
      document.querySelectorAll('#graphFilterPills .pill').forEach((p) => p.classList.remove('active'));
      document.querySelector('#graphFilterPills [data-graph-type="all"]').classList.add('active');
      graphInstance.resetLayout();
    });
  }

  function bindSettings() {
    document.getElementById('settingShowDemo').addEventListener('change', (e) => {
      global.EchoStore.updateSettings({ showDemoCorpus: e.target.checked });
    });

    document.getElementById('settingStrictCitations').addEventListener('change', (e) => {
      global.EchoStore.updateSettings({ strictCitationMode: e.target.checked });
    });

    document.getElementById('settingContradictions').addEventListener('change', (e) => {
      global.EchoStore.updateSettings({ autoDetectContradictions: e.target.checked });
    });

    document.getElementById('resetWorkspaceBtn').addEventListener('click', () => {
      global.EchoStore.resetLocalData();
      const fb = document.getElementById('settingsTestFeedback');
      fb.hidden = false;
      fb.className = 'feedback-banner';
      fb.textContent = 'Local browser workspace reset. Demo Corpus remains intact.';
    });

    document.getElementById('integrationSettingsForm').addEventListener('submit', (e) => {
      e.preventDefault();
      global.EchoStore.updateSettings({
        apiEndpoint: document.getElementById('settingApiEndpoint').value.trim(),
        llmProvider: document.getElementById('settingLlmProvider').value,
        vectorStore: document.getElementById('settingVectorStore').value,
        storageBucket: document.getElementById('settingStorageBucket').value.trim()
      });
      const fb = document.getElementById('settingsTestFeedback');
      fb.hidden = false;
      fb.className = 'feedback-banner';
      fb.textContent = 'Integration settings saved. Reloading data from backend...';
      global.EchoStore.loadDocuments();
      global.EchoStore.loadTimeline(global.EchoStore.getSnapshot().timelineState?.project || '');
      global.EchoStore.loadConflicts();
    });

    document.getElementById('testEndpointBtn').addEventListener('click', async () => {
      const url = document.getElementById('settingApiEndpoint').value.trim();
      const fb = document.getElementById('settingsTestFeedback');
      fb.hidden = false;
      fb.className = 'feedback-banner';
      fb.textContent = 'Checking backend endpoint...';

      const result = await global.EchoStore.backend.testEndpoint(url);
      fb.className = result.ok ? 'feedback-banner' : 'feedback-banner is-warn';
      fb.textContent = result.message;
      global.EchoStore.updateSettings({
        apiEndpoint: url,
        connectionStatus: result.ok ? 'connected' : 'disconnected'
      });
      if (result.ok) {
        global.EchoStore.loadDocuments();
        global.EchoStore.loadTimeline(global.EchoStore.getSnapshot().timelineState?.project || '');
        global.EchoStore.loadConflicts();
      }
    });
  }

  function bindGlobalSearch() {
    const input = document.getElementById('globalSearchInput');

    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        input.focus();
      }
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        switchView('assistant');
        runAssistantQuery(q);
      }
    });
  }

  // ------------------------------------------------------------
  // BOOTSTRAP
  // ------------------------------------------------------------
  document.addEventListener('DOMContentLoaded', () => {
    bindNavigation();
    bindUploadAndNotes();
    bindAssistant();
    bindFiltersAndDelegatedActions();
    initKnowledgeGraph();
    bindSettings();
    bindGlobalSearch();

    global.EchoStore.subscribe(renderAll);
    renderAll(global.EchoStore.getSnapshot());
    global.EchoStore.loadDocuments();
    global.EchoStore.loadTimeline('');
    global.EchoStore.loadConflicts();

    const initialHash = location.hash.replace('#', '');
    if (VIEW_META[initialHash]) {
      switchView(initialHash, false);
    }
  });
})(window);

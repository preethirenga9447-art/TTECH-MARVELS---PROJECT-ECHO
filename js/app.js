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

  function openDocumentModal(docId) {
    const doc = global.EchoStore.findDocumentById(docId);
    if (!doc) return;
    openModal({
      eyebrow: `${doc.format} • ${doc.category} • ${doc.isDemo ? 'SAMPLE DEMO DATA' : 'LOCAL UPLOAD'}`,
      title: doc.name,
      blocks: [
        {
          heading: 'Metadata & Provenance',
          html: `<p><strong>Project:</strong> ${escapeHtml(doc.project)} &nbsp;|&nbsp; <strong>Team:</strong> ${escapeHtml(doc.team)} &nbsp;|&nbsp; <strong>Date:</strong> ${escapeHtml(doc.date)} &nbsp;|&nbsp; <strong>Status:</strong> ${escapeHtml(doc.status)}</p>`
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
    openModal({
      eyebrow: `${rec.typeLabel} • ${rec.project} • ${rec.isDemo ? 'SAMPLE DEMO DATA' : 'USER ADDED'}`,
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
    const connected = global.EchoStore.backend.isConnected();
    const demoOn = snapshot.settings.showDemoCorpus;

    let modeLabel = 'DEMO + LOCAL MODE';
    let sidebarText = 'Demo Corpus + Local Browser Memory';
    if (!demoOn) {
      modeLabel = 'LOCAL ONLY MODE';
      sidebarText = 'Local Browser Memory Only (Demo Hidden)';
    }
    if (connected) {
      modeLabel = 'LIVE BACKEND CONNECTED';
      sidebarText = 'Connected API + Local Workspace';
    }

    document.getElementById('workspaceStatusText').textContent = modeLabel;
    document.getElementById('sidebarModeText').textContent = sidebarText;
    document.getElementById('heroApiState').textContent = connected ? 'Connected' : 'Local / Demo';

    const unackCount = snapshot.insights.filter((i) => !i.acknowledged).length;
    const badge = document.getElementById('navInsightBadge');
    badge.textContent = unackCount;
    badge.hidden = unackCount === 0;
  }

  function renderDashboard(snapshot) {
    const m = snapshot.metrics;
    document.getElementById('metricTotalDocs').textContent = m.totalDocuments;
    document.getElementById('metricDocsSub').textContent = `${m.demoIndexed} demo indexed • ${m.localDocumentCount} local uploaded`;

    document.getElementById('metricTotalRecords').textContent = m.totalRecords;
    document.getElementById('metricRecordsSub').textContent = `${m.localRecordCount} added by you • ${m.totalRecords - m.localRecordCount} demo`;

    document.getElementById('metricTotalDecisions').textContent = m.totalDecisions;
    document.getElementById('metricDecisionsSub').textContent = 'Architecture & policy choices tracked';

    document.getElementById('metricTotalInsights').textContent = m.totalInsights;
    document.getElementById('metricInsightsSub').textContent = snapshot.settings.showDemoCorpus
      ? 'Cross-project links & policy conflict'
      : 'Enable Demo Corpus in Settings to preview';

    // Recent Activities (top 5)
    const actList = document.getElementById('dashboardActivitiesList');
    const recent = snapshot.activities.slice(0, 5);
    if (recent.length === 0) {
      actList.innerHTML = '<p class="muted-text">No activities recorded yet. Upload a document or add a meeting note to begin.</p>';
    } else {
      actList.innerHTML = recent
        .map(
          (act) => `
          <div class="activity-item">
            <span class="activity-dot ${act.type === 'insight' ? 'is-insight' : act.type === 'decision' ? 'is-decision' : ''}"></span>
            <div class="activity-body">
              <div class="activity-title">${escapeHtml(act.title)}</div>
              <div class="activity-detail">${escapeHtml(act.detail)}</div>
              <div class="activity-meta">
                <span>${escapeHtml(act.timestamp)}</span>
                <span class="${act.isDemo ? 'demo-chip' : 'local-chip'}">${act.isDemo ? 'Demo Corpus' : 'Your Session'}</span>
              </div>
            </div>
          </div>
        `
        )
        .join('');
    }

    // Honest Knowledge Processing Status
    const totalDocs = Math.max(1, m.totalDocuments);
    const demoPct = Math.round((m.demoIndexed / totalDocs) * 100);
    const localParsedPct = Math.round((m.localExtracted / totalDocs) * 100);
    const localQueuedPct = Math.round((m.localQueued / totalDocs) * 100);

    document.getElementById('processingStatusPanel').innerHTML = `
      <div class="status-meter-card">
        <div class="status-meter-head">
          <span>Pre-Indexed Demo Corpus</span>
          <span>${m.demoIndexed} docs</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width: ${demoPct}%"></div></div>
        <div class="status-meter-note">Sample organizational corpus ready for instant Assistant &amp; Graph exploration.</div>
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

    // Featured Forgotten Knowledge Spotlight
    const spotlightEl = document.getElementById('dashboardSpotlightInsight');
    const featured = snapshot.insights.slice(0, 2);
    if (featured.length === 0) {
      spotlightEl.innerHTML = '<p class="muted-text">Demo insights are hidden. Re-enable Demo Corpus in Settings to preview cross-project discoveries.</p>';
    } else {
      spotlightEl.innerHTML = featured
        .map(
          (ins) => `
          <article class="insight-card glass-panel ${ins.severity === 'warning' ? 'sev-warning' : 'sev-high'}">
            <div class="insight-top">
              <span class="insight-cat">${escapeHtml(ins.categoryLabel)}</span>
              <span class="demo-chip">Demo Discovery</span>
            </div>
            <h3>${escapeHtml(ins.title)}</h3>
            <p class="insight-headline">${escapeHtml(ins.headline)}</p>
            <div class="insight-evidence-box">
              <strong>Source:</strong> ${escapeHtml(ins.sourceDocName)} (${escapeHtml(ins.relatedProject)})
            </div>
            <div class="insight-actions">
              <button type="button" class="btn-secondary-sm" data-open-insight="${ins.id}">View Solution &amp; Source →</button>
            </div>
          </article>
        `
        )
        .join('');
    }
  }

  function renderDocumentsTable(snapshot) {
    const wrap = document.getElementById('documentsTableWrap');
    const filtered = snapshot.documents.filter((doc) => {
      const catOk = docCategoryFilter === 'all' || doc.category === docCategoryFilter;
      if (!catOk) return false;
      if (!docSearchTerm) return true;
      const q = docSearchTerm.toLowerCase();
      return (
        doc.name.toLowerCase().includes(q) ||
        doc.project.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q) ||
        doc.summary.toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      wrap.innerHTML = '<p class="muted-text">No documents match the current filter.</p>';
      return;
    }

    wrap.innerHTML = `
      <table class="echo-table">
        <thead>
          <tr>
            <th>Document</th>
            <th>Category &amp; Project</th>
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
              return `
                <tr>
                  <td>
                    <div class="doc-name-cell">${escapeHtml(doc.name)}</div>
                    <div class="doc-meta-sub">${escapeHtml(doc.format)} • ${escapeHtml(doc.size)} • ${escapeHtml(doc.date)}</div>
                  </td>
                  <td>
                    <div>${escapeHtml(doc.category)}</div>
                    <div class="doc-meta-sub">${escapeHtml(doc.project)} (${escapeHtml(doc.team)})</div>
                  </td>
                  <td><span class="status-chip ${statusClass}">${escapeHtml(doc.status)}</span></td>
                  <td><span class="${doc.isDemo ? 'demo-chip' : 'local-chip'}">${doc.isDemo ? 'Demo Corpus' : 'Local Upload'}</span></td>
                  <td>
                    <div class="inline-filters">
                      <button type="button" class="btn-ghost-sm" data-open-doc="${doc.id}">Inspect</button>
                      ${
                        !doc.isDemo
                          ? `<button type="button" class="btn-danger-sm" data-delete-doc="${doc.id}">Delete</button>`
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

    if (filtered.length === 0) {
      grid.innerHTML = '<div class="glass-panel panel-box"><p class="muted-text">No organizational memory records match your search or category filter.</p></div>';
      return;
    }

    grid.innerHTML = filtered
      .map(
        (rec) => `
        <article class="memory-card glass-panel">
          <div class="memory-card-top">
            <span class="memory-type-badge">${escapeHtml(rec.typeLabel)}</span>
            <span class="${rec.isDemo ? 'demo-chip' : 'local-chip'}">${rec.isDemo ? 'Demo Corpus' : 'User Added'}</span>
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
              !rec.isDemo
                ? `<button type="button" class="btn-ghost-sm" data-delete-memory="${rec.id}">Remove</button>`
                : `<span class="doc-meta-sub">${escapeHtml(rec.sourceDocName)}</span>`
            }
          </div>
        </article>
      `
      )
      .join('');
  }

  function renderInsightsGrid(snapshot) {
    const grid = document.getElementById('insightsGrid');
    let list = snapshot.insights;
    if (!snapshot.settings.autoDetectContradictions) {
      list = list.filter((i) => i.category !== 'contradiction');
    }
    if (insightCategoryFilter !== 'all') {
      list = list.filter((i) => i.category === insightCategoryFilter);
    }

    if (list.length === 0) {
      grid.innerHTML = '<div class="glass-panel panel-box"><p class="muted-text">No forgotten knowledge discoveries match this filter (or Demo Corpus is disabled in Settings).</p></div>';
      return;
    }

    grid.innerHTML = list
      .map(
        (ins) => `
        <article class="insight-card glass-panel ${ins.severity === 'warning' ? 'sev-warning' : ins.severity === 'high' ? 'sev-high' : ''}">
          <div class="insight-top">
            <span class="insight-cat">${escapeHtml(ins.categoryLabel)}</span>
            <span class="demo-chip">${ins.acknowledged ? '✓ Reviewed' : 'Demo Discovery'}</span>
          </div>
          <h3>${escapeHtml(ins.title)}</h3>
          <p class="insight-headline">${escapeHtml(ins.headline)}</p>
          <p class="insight-desc">${escapeHtml(ins.description)}</p>
          <div class="insight-evidence-box">
            <div><strong>Active Context:</strong> ${escapeHtml(ins.currentProject)}</div>
            <div><strong>Historical Link:</strong> ${escapeHtml(ins.relatedProject)} • ${escapeHtml(ins.sourceDocName)}</div>
          </div>
          <div class="insight-actions">
            <button type="button" class="btn-primary-sm" data-open-insight="${ins.id}">View Solution &amp; Source</button>
            <button type="button" class="btn-ghost-sm" data-ack-insight="${ins.id}">
              ${ins.acknowledged ? 'Undo Review' : 'Mark Reviewed'}
            </button>
          </div>
        </article>
      `
      )
      .join('');
  }

  function renderActivityTimeline(snapshot) {
    const container = document.getElementById('fullActivityTimeline');
    const items = snapshot.activities.filter((act) => {
      if (activityFilter === 'local') return !act.isDemo;
      if (activityFilter === 'demo') return act.isDemo;
      return true;
    });

    if (items.length === 0) {
      container.innerHTML = '<p class="muted-text">No activities recorded for this filter yet.</p>';
      return;
    }

    container.innerHTML = items
      .map(
        (act) => `
        <div class="activity-item">
          <span class="activity-dot ${act.type === 'insight' ? 'is-insight' : act.type === 'decision' ? 'is-decision' : ''}"></span>
          <div class="activity-body">
            <div class="activity-title">${escapeHtml(act.title)}</div>
            <div class="activity-detail">${escapeHtml(act.detail)}</div>
            <div class="activity-meta">
              <span>${escapeHtml(act.timestamp)}</span>
              <span>•</span>
              <span class="${act.isDemo ? 'demo-chip' : 'local-chip'}">${act.isDemo ? 'Demo Corpus' : 'Your Session'}</span>
            </div>
          </div>
        </div>
      `
      )
      .join('');
  }

  function renderChatStream(snapshot) {
    const stream = document.getElementById('chatMessages');
    const history = snapshot.chatHistory;

    const welcomeHtml = `
      <div class="chat-msg assistant">
        <div class="chat-bubble">
          <div class="assistant-head">
            <span class="assistant-title">✦ Project Echo — Organizational Intelligence Assistant</span>
            <span class="demo-chip">Strict Source Attribution Active</span>
          </div>
          <div class="assistant-body">
            <p>Ask me about previous organizational decisions, technical solutions, policy updates, or any text notes you have added. Every answer cites its exact source document, project, and supporting context—and I will clearly state when no verified record exists.</p>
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

        const res = msg.response;
        const sourcesHtml =
          res.sources && res.sources.length > 0
            ? `
            <div class="sources-box">
              <div class="sources-heading">Attributed Sources (${res.sources.length})</div>
              <div class="sources-grid">
                ${res.sources
                  .map(
                    (s) => `
                    <div class="source-card">
                      <div class="source-card-top">
                        <span class="source-doc-name">${escapeHtml(s.docName)}</span>
                        <span class="${s.isDemo ? 'demo-chip' : 'local-chip'}">${s.isDemo ? 'Demo' : 'Local'}</span>
                      </div>
                      <div class="source-project">Project: ${escapeHtml(s.project)}</div>
                      <div class="source-excerpt">${escapeHtml(s.relevantInfo)}</div>
                      <div class="source-context">${escapeHtml(s.context)}</div>
                      ${
                        s.kind === 'document' || s.docId
                          ? `<button type="button" class="btn-link" style="text-align:left; font-size:11.5px;" data-open-doc="${escapeHtml(s.docId || s.id)}">Open Document Details →</button>`
                          : `<button type="button" class="btn-link" style="text-align:left; font-size:11.5px;" data-open-memory="${escapeHtml(s.id)}">Open Memory Record →</button>`
                      }
                    </div>
                  `
                  )
                  .join('')}
              </div>
            </div>
          `
            : '';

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
                <span class="assistant-title">${escapeHtml(res.answerTitle)}</span>
                <span class="${res.grounded ? 'local-chip' : 'status-chip is-pending'}">${escapeHtml(res.modeLabel)}</span>
              </div>
              <div class="assistant-body">
                ${res.answerParagraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
              </div>
              ${sourcesHtml}
              ${followUpsHtml}
            </div>
          </div>
        `;
      })
      .join('');

    stream.innerHTML = welcomeHtml + msgsHtml;
    scrollChatToBottom();
  }

  function scrollChatToBottom() {
    const stream = document.getElementById('chatMessages');
    if (stream) stream.scrollTop = stream.scrollHeight;
  }

  function renderSettings(snapshot) {
    const s = snapshot.settings;
    document.getElementById('settingShowDemo').checked = Boolean(s.showDemoCorpus);
    document.getElementById('settingStrictCitations').checked = Boolean(s.strictCitationMode);
    document.getElementById('settingContradictions').checked = Boolean(s.autoDetectContradictions);
    document.getElementById('settingApiEndpoint').value = s.apiEndpoint || '';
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
    renderActivityTimeline(snapshot);
    renderChatStream(snapshot);
    renderSettings(snapshot);
  }

  // ------------------------------------------------------------
  // FEATURE INTERACTIONS
  // ------------------------------------------------------------
  function handleFilesSelected(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const category = document.getElementById('uploadCategory').value;
    const project = document.getElementById('uploadProject').value.trim() || 'Active Workspace';
    const feedback = document.getElementById('uploadFeedback');
    const allowedExt = ['pdf', 'docx', 'doc', 'txt', 'md'];

    let processedCount = 0;
    let ignoredCount = 0;

    files.forEach((file) => {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!allowedExt.includes(ext)) {
        ignoredCount++;
        return;
      }

      processedCount++;
      const sizeStr = formatBytes(file.size);

      if (ext === 'txt' || ext === 'md') {
        const reader = new FileReader();
        reader.onload = () => {
          const text = String(reader.result || '').trim();
          const excerpt = text ? text.slice(0, 600) + (text.length > 600 ? '…' : '') : '(Empty text file)';
          global.EchoStore.addUploadedDocument({
            name: file.name,
            format: ext.toUpperCase(),
            size: sizeStr,
            category,
            project,
            status: 'Text Extracted (Local)',
            statusType: 'local_parsed',
            summary: `Locally parsed ${ext.toUpperCase()} document (${text.length} chars) searchable via AI Assistant.`,
            excerpt,
            tags: [project.toLowerCase(), category.toLowerCase(), 'local-txt']
          });
        };
        reader.readAsText(file);
      } else {
        // Honest handling for binary PDF / DOCX without backend parser
        global.EchoStore.addUploadedDocument({
          name: file.name,
          format: ext.toUpperCase(),
          size: sizeStr,
          category,
          project,
          status: 'Uploaded (Pending Backend Extraction)',
          statusType: 'pending_backend',
          summary: `Binary ${ext.toUpperCase()} file queued in local repository. Full text OCR and vector embedding require a connected backend service.`,
          excerpt: 'Binary document queued — no fabricated AI summary generated in browser-only mode. Add key notes manually on the right if you want immediate keyword search.',
          tags: [project.toLowerCase(), category.toLowerCase()]
        });
      }
    });

    feedback.hidden = false;
    feedback.className = ignoredCount > 0 ? 'feedback-banner is-warn' : 'feedback-banner';
    feedback.textContent =
      `Added ${processedCount} supported file(s) to repository` +
      (ignoredCount > 0 ? ` (${ignoredCount} unsupported file skipped; use PDF, DOCX, or TXT).` : '.');
  }

  function bindUploadAndNotes() {
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');
    const browseBtn = document.getElementById('browseFilesBtn');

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

    document.getElementById('manualEntryForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const title = document.getElementById('noteTitle').value;
      const content = document.getElementById('noteContent').value;
      if (!title.trim() || !content.trim()) return;

      global.EchoStore.addManualMemoryRecord({
        type: document.getElementById('noteType').value,
        project: document.getElementById('noteProject').value,
        title,
        team: document.getElementById('noteTeam').value,
        content,
        tags: document.getElementById('noteTags').value
      });

      e.target.reset();
      const fb = document.getElementById('uploadFeedback');
      fb.hidden = false;
      fb.className = 'feedback-banner';
      fb.textContent = `Saved "${title.trim()}" to Organizational Memory & AI Assistant search index.`;
    });

    document.getElementById('docSearchInput').addEventListener('input', (e) => {
      docSearchTerm = e.target.value;
      renderDocumentsTable(global.EchoStore.getSnapshot());
    });

    document.getElementById('docCategoryFilter').addEventListener('change', (e) => {
      docCategoryFilter = e.target.value;
      renderDocumentsTable(global.EchoStore.getSnapshot());
    });
  }

  function runAssistantQuery(text) {
    const clean = (text || '').trim();
    if (!clean) return;
    global.EchoStore.appendChatMessage({ role: 'user', text: clean });
    const response = global.EchoAssistant.query(clean);
    global.EchoStore.appendChatMessage({ role: 'assistant', response });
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
      const val = input.value;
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

    // Insight filters
    document.getElementById('insightFilterPills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-insight-cat]');
      if (!btn) return;
      insightCategoryFilter = btn.getAttribute('data-insight-cat');
      document.querySelectorAll('#insightFilterPills .pill').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      renderInsightsGrid(global.EchoStore.getSnapshot());
    });

    // Activity filters
    document.getElementById('activityFilterPills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act-filter]');
      if (!btn) return;
      activityFilter = btn.getAttribute('data-act-filter');
      document.querySelectorAll('#activityFilterPills .pill').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      renderActivityTimeline(global.EchoStore.getSnapshot());
    });

    // Global delegated clicks for open/delete/acknowledge actions
    document.body.addEventListener('click', (e) => {
      const openDocBtn = e.target.closest('[data-open-doc]');
      if (openDocBtn) return openDocumentModal(openDocBtn.getAttribute('data-open-doc'));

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
      fb.textContent = 'Integration settings saved locally. Connect a live backend server when ready.';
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

    const initialHash = location.hash.replace('#', '');
    if (VIEW_META[initialHash]) {
      switchView(initialHash, false);
    }
  });
})(window);

/**
 * Project Echo - State Store & Future Backend Adapter
 * ------------------------------------------------------------
 * Persists user-added files, meeting notes, chat threads, insight
 * acknowledgements, and integration settings in localStorage while
 * keeping the pre-loaded Demo Corpus cleanly separated (`isDemo: true`).
 *
 * Includes `EchoBackendAdapter` with structured integration hooks
 * ready for future AI API, Vector DB, and Cloud Storage backends.
 */

(function (global) {
  'use strict';

  const STORAGE_KEY = 'project_echo_workspace_v2';

  const DEFAULT_SETTINGS = {
    showDemoCorpus: false,
    strictCitationMode: true,
    autoDetectContradictions: true,
    reducedMotion: false,
    apiEndpoint: '',
    llmProvider: 'gemini',
    vectorStore: 'pgvector',
    storageBucket: '',
    connectionStatus: 'disconnected'
  };

  function nowTimestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function todayDate() {
    return new Date().toISOString().slice(0, 10);
  }

  function loadPersistedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (err) {
      console.warn('EchoStore: Failed to parse saved state, using defaults.', err);
      return null;
    }
  }

  const saved = loadPersistedState() || {};

  const state = {
    localDocuments: Array.isArray(saved.localDocuments) ? saved.localDocuments : [],
    localMemoryRecords: Array.isArray(saved.localMemoryRecords) ? saved.localMemoryRecords : [],
    localActivities: Array.isArray(saved.localActivities) ? saved.localActivities : [],
    chatHistory: Array.isArray(saved.chatHistory) ? saved.chatHistory : [],
    acknowledgedInsights: Array.isArray(saved.acknowledgedInsights) ? saved.acknowledgedInsights : [],
    settings: Object.assign({}, DEFAULT_SETTINGS, saved.settings || {})
  };

  const remoteState = {
    documents: {
      loading: false,
      loaded: false,
      error: null,
      items: []
    },
    upload: {
      loading: false,
      error: null,
      lastResult: null
    },
    ask: {
      loading: false,
      error: null
    },
    discover: {
      loading: false,
      loaded: false,
      error: null,
      lastQuery: null,
      alerts: []
    },
    timeline: {
      loading: false,
      loaded: false,
      error: null,
      project: '',
      items: []
    },
    conflicts: {
      loading: false,
      loaded: false,
      error: null,
      items: []
    }
  };

  function inferDocumentFormat(title) {
    const ext = String(title || '').split('.').pop()?.toUpperCase();
    if (ext && ext.length <= 5 && ext !== String(title || '').toUpperCase()) {
      return ext;
    }
    return 'DOC';
  }

  function mapBackendDocument(doc) {
    const docId = String(doc?.doc_id ?? '');
    const title = String(doc?.title || 'Untitled Document');
    const project = String(doc?.project || 'Unassigned');
    const author = String(doc?.author || 'Unknown');
    const date = String(doc?.date || '—');

    return {
      id: docId || title,
      doc_id: docId,
      name: title,
      title,
      format: inferDocumentFormat(title),
      size: 'Backend',
      category: 'Indexed Document',
      project,
      team: author,
      author,
      date,
      status: 'Indexed (Backend)',
      statusType: 'indexed',
      isDemo: false,
      isRemote: true,
      summary: `Project: ${project} • Author: ${author} • Date: ${date}`,
      excerpt: `Document ID: ${docId || '—'}\nTitle: ${title}\nProject: ${project}\nAuthor: ${author}\nDate: ${date}`,
      tags: [project.toLowerCase(), author.toLowerCase()].filter(Boolean)
    };
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('EchoStore: Unable to persist workspace state.', err);
    }
  }

  const listeners = new Set();

  function notify(shouldPersist = true) {
    if (shouldPersist) {
      persist();
    }
    listeners.forEach((cb) => {
      try {
        cb(getSnapshot());
      } catch (e) {
        console.error('EchoStore subscriber error:', e);
      }
    });
  }

  function getDocuments() {
    return [...state.localDocuments, ...remoteState.documents.items];
  }

  async function loadDocuments() {
    if (!global.EchoAPI || typeof global.EchoAPI.getDocuments !== 'function') {
      remoteState.documents.error = 'API service (js/api.js) is not initialized.';
      notify(false);
      return [];
    }

    remoteState.documents.loading = true;
    remoteState.documents.error = null;
    notify(false);

    try {
      const docs = await global.EchoAPI.getDocuments();
      remoteState.documents.items = docs.map(mapBackendDocument);
      remoteState.documents.loaded = true;
      remoteState.documents.error = null;
      return remoteState.documents.items;
    } catch (err) {
      remoteState.documents.items = [];
      remoteState.documents.loaded = false;
      remoteState.documents.error = err?.message || 'Failed to fetch documents from backend.';
      return [];
    } finally {
      remoteState.documents.loading = false;
      notify(false);
    }
  }

  async function uploadDocumentToBackend({ file, project, author, date }) {
    if (!global.EchoAPI || typeof global.EchoAPI.uploadDocument !== 'function') {
      const msg = 'API service (js/api.js) is not initialized.';
      remoteState.upload.error = msg;
      notify(false);
      throw new Error(msg);
    }

    remoteState.upload.loading = true;
    remoteState.upload.error = null;
    notify(false);

    try {
      const result = await global.EchoAPI.uploadDocument({ file, project, author, date });
      remoteState.upload.lastResult = {
        ...result,
        fileName: file.name,
        project,
        author,
        date
      };
      addActivity({
        type: 'document',
        title: `Uploaded ${file.name} to Backend`,
        detail: `Project: ${project} • Author: ${author} • doc_id: ${result.doc_id} • ${result.chunks} chunk(s)`
      });
      notify(true);
      await Promise.allSettled([
        loadDocuments(),
        loadTimeline(remoteState.timeline.project),
        loadConflicts()
      ]);
      return result;
    } catch (err) {
      remoteState.upload.error = err?.message || 'Upload failed.';
      notify(false);
      throw err;
    } finally {
      remoteState.upload.loading = false;
      notify(false);
    }
  }

  async function askAssistant(questionText) {
    const cleanQuestion = String(questionText || '').trim();
    if (!cleanQuestion) return null;
    if (remoteState.ask.loading) return null;

    if (!global.EchoAPI || typeof global.EchoAPI.askQuestion !== 'function') {
      const msg = 'API service (js/api.js) is not initialized.';
      remoteState.ask.error = msg;
      appendChatMessage({ role: 'user', text: cleanQuestion });
      appendChatMessage({ role: 'assistant', isError: true, errorMessage: msg, question: cleanQuestion });
      return null;
    }

    const historyPayload = state.chatHistory
      .filter((msg) => !msg.isError && (msg.role === 'user' || msg.role === 'assistant'))
      .map((msg) => ({
        role: msg.role,
        content:
          msg.role === 'user'
            ? String(msg.text || '')
            : String(msg.response?.answer || msg.response?.answerParagraphs?.join('\n\n') || '')
      }))
      .filter((m) => m.content.trim().length > 0);

    appendChatMessage({ role: 'user', text: cleanQuestion });
    remoteState.ask.loading = true;
    remoteState.ask.error = null;
    notify(false);

    try {
      const res = await global.EchoAPI.askQuestion({
        question: cleanQuestion,
        history: historyPayload
      });

      const answerText = String(res.answer || '').trim();
      const paragraphs = answerText
        ? answerText
            .split(/\n{2,}|\r?\n/)
            .map((p) => p.trim())
            .filter(Boolean)
        : ['No answer text was returned by the backend for this question.'];

      const mappedSources = (res.sources || []).map((s) => ({
        doc_id: s.doc_id,
        title: s.title,
        snippet: s.snippet,
        docId: s.doc_id,
        id: s.doc_id,
        docName: s.title,
        relevantInfo: s.snippet,
        isRemote: true
      }));

      const followUps =
        global.EchoAssistant && typeof global.EchoAssistant.buildFollowUps === 'function'
          ? global.EchoAssistant.buildFollowUps(mappedSources, cleanQuestion)
          : [];

      const response = {
        answer: answerText,
        grounded: mappedSources.length > 0 && answerText.length > 0,
        modeLabel: mappedSources.length > 0 ? 'FastAPI Grounded Answer' : 'Backend Response (No Citations)',
        answerTitle: answerText
          ? mappedSources.length > 0
            ? 'Synthesized Organizational Memory'
            : 'Echo Assistant Response'
          : 'Empty Response Returned',
        answerParagraphs: paragraphs,
        sources: mappedSources,
        followUps
      };

      remoteState.ask.error = null;
      appendChatMessage({ role: 'assistant', response });
      return response;
    } catch (err) {
      const msg = err?.message || 'Failed to get an answer from the FastAPI backend.';
      remoteState.ask.error = msg;
      appendChatMessage({
        role: 'assistant',
        isError: true,
        errorMessage: msg,
        question: cleanQuestion
      });
      return null;
    } finally {
      remoteState.ask.loading = false;
      notify(false);
    }
  }

  async function discoverKnowledge({ issue_text, project = '' }) {
    const cleanIssue = String(issue_text || '').trim();
    const cleanProject = String(project || '').trim();
    if (!cleanIssue) {
      remoteState.discover.error = 'Please enter an issue description before running discovery.';
      notify(false);
      return [];
    }

    if (!global.EchoAPI || typeof global.EchoAPI.discoverKnowledge !== 'function') {
      remoteState.discover.error = 'API service (js/api.js) is not initialized.';
      remoteState.discover.alerts = [];
      remoteState.discover.loaded = false;
      notify(false);
      return [];
    }

    remoteState.discover.loading = true;
    remoteState.discover.error = null;
    remoteState.discover.lastQuery = { issue_text: cleanIssue, project: cleanProject };
    notify(false);

    try {
      const res = await global.EchoAPI.discoverKnowledge({
        issue_text: cleanIssue,
        project: cleanProject
      });
      remoteState.discover.alerts = (res.alerts || []).map((alert, idx) => ({
        id: `discover-alert-${idx}-${alert?.source?.doc_id || 'src'}`,
        ...alert
      }));
      remoteState.discover.loaded = true;
      remoteState.discover.error = null;
      addActivity({
        type: 'insight',
        title: `Forgotten Knowledge Discovery (${remoteState.discover.alerts.length} alert${remoteState.discover.alerts.length === 1 ? '' : 's'})`,
        detail: `${cleanProject || 'All Projects'} • "${cleanIssue.slice(0, 72)}${cleanIssue.length > 72 ? '…' : ''}"`
      });
      notify(true);
      return remoteState.discover.alerts;
    } catch (err) {
      remoteState.discover.alerts = [];
      remoteState.discover.loaded = false;
      remoteState.discover.error = err?.message || 'Failed to discover forgotten knowledge from backend.';
      notify(false);
      return [];
    } finally {
      remoteState.discover.loading = false;
      notify(false);
    }
  }

  async function loadTimeline(project = '') {
    const cleanProject = String(project || '').trim();
    if (!global.EchoAPI || typeof global.EchoAPI.getTimeline !== 'function') {
      remoteState.timeline.error = 'API service (js/api.js) is not initialized.';
      remoteState.timeline.items = [];
      remoteState.timeline.loaded = false;
      notify(false);
      return [];
    }

    remoteState.timeline.loading = true;
    remoteState.timeline.error = null;
    remoteState.timeline.project = cleanProject;
    notify(false);

    try {
      const items = await global.EchoAPI.getTimeline(cleanProject);
      remoteState.timeline.items = items;
      remoteState.timeline.loaded = true;
      remoteState.timeline.error = null;
      return items;
    } catch (err) {
      remoteState.timeline.items = [];
      remoteState.timeline.loaded = false;
      remoteState.timeline.error = err?.message || 'Failed to load decision timeline from backend.';
      return [];
    } finally {
      remoteState.timeline.loading = false;
      notify(false);
    }
  }

  async function loadConflicts() {
    if (!global.EchoAPI || typeof global.EchoAPI.getConflicts !== 'function') {
      remoteState.conflicts.error = 'API service (js/api.js) is not initialized.';
      remoteState.conflicts.items = [];
      remoteState.conflicts.loaded = false;
      notify(false);
      return [];
    }

    remoteState.conflicts.loading = true;
    remoteState.conflicts.error = null;
    notify(false);

    try {
      const items = await global.EchoAPI.getConflicts();
      remoteState.conflicts.items = items.map((c, idx) => ({
        id: `conflict-${idx}`,
        ...c
      }));
      remoteState.conflicts.loaded = true;
      remoteState.conflicts.error = null;
      return remoteState.conflicts.items;
    } catch (err) {
      remoteState.conflicts.items = [];
      remoteState.conflicts.loaded = false;
      remoteState.conflicts.error = err?.message || 'Failed to load conflicts from backend.';
      return [];
    } finally {
      remoteState.conflicts.loading = false;
      notify(false);
    }
  }

  function getLiveBackendMemoryRecords() {
    const docsByTitle = new Map();
    remoteState.documents.items.forEach((doc) => {
      if (doc.title && !docsByTitle.has(doc.title)) {
        docsByTitle.set(doc.title, doc);
      }
    });

    const records = [];

    remoteState.timeline.items.forEach((item, idx) => {
      const matchedDoc = docsByTitle.get(item.source);
      const decisionText = String(item.decision || '').trim();
      const reasonText = String(item.reason || '').trim();
      const statusText = String(item.status || 'active').toLowerCase();
      records.push({
        id: `mem-remote-decision-${idx}-${matchedDoc?.doc_id || 'doc'}`,
        type: 'decision',
        typeLabel: statusText === 'superseded' ? 'Superseded Decision' : 'Extracted Decision',
        title: decisionText || 'Extracted Organizational Decision',
        project: matchedDoc?.project || 'Backend Repository',
        team: matchedDoc?.author || 'Backend Extraction',
        date: String(item.date || matchedDoc?.date || '—'),
        sourceDocId: matchedDoc?.id || null,
        sourceDocName: String(item.source || 'Backend Document'),
        isDemo: false,
        isRemote: true,
        summary: reasonText || `Extracted from ${item.source || 'backend document'} (${statusText}).`,
        details: [
          decisionText ? `Decision: ${decisionText}` : '',
          reasonText ? `Rationale: ${reasonText}` : '',
          `Status: ${statusText}`,
          item.source ? `Source: ${item.source}` : ''
        ]
          .filter(Boolean)
          .join('\n\n'),
        tags: [matchedDoc?.project, statusText]
          .map((t) => String(t || '').trim().toLowerCase())
          .filter(Boolean)
      });
    });

    remoteState.discover.alerts.forEach((alert, idx) => {
      const src = alert.source || {};
      const matchedDoc = remoteState.documents.items.find((d) => d.doc_id === src.doc_id) || docsByTitle.get(src.title);
      records.push({
        id: `mem-remote-discover-${idx}-${src.doc_id || 'src'}`,
        type: 'solution',
        typeLabel: 'Discovered Solution',
        title: String(alert.title || 'Discovered Historical Solution'),
        project: matchedDoc?.project || 'Cross-Project Discovery',
        team: matchedDoc?.author || 'Backend Discovery',
        date: matchedDoc?.date || '—',
        sourceDocId: matchedDoc?.id || src.doc_id || null,
        sourceDocName: String(src.title || src.doc_id || 'Backend Document'),
        isDemo: false,
        isRemote: true,
        summary: String(alert.why_relevant || alert.solution || ''),
        details: [
          alert.why_relevant ? `Relevance: ${alert.why_relevant}` : '',
          alert.solution ? `Solution: ${alert.solution}` : '',
          src.snippet ? `Evidence (${src.title || src.doc_id}): ${src.snippet}` : ''
        ]
          .filter(Boolean)
          .join('\n\n'),
        tags: [matchedDoc?.project, 'discovery']
          .map((t) => String(t || '').trim().toLowerCase())
          .filter(Boolean)
      });
    });

    remoteState.conflicts.items.forEach((conflict, idx) => {
      const srcLabel = [conflict.old_source?.title, conflict.new_source?.title].filter(Boolean).join(' vs ');
      records.push({
        id: `mem-remote-conflict-${idx}`,
        type: 'update',
        typeLabel: 'Policy Conflict',
        title: String(conflict.topic || 'Detected Conflict'),
        project: 'Cross-Document Governance',
        team: 'Conflict Detection',
        date: '—',
        sourceDocId: conflict.new_source?.doc_id || conflict.old_source?.doc_id || null,
        sourceDocName: srcLabel || 'GET /conflicts',
        isDemo: false,
        isRemote: true,
        summary: String(conflict.explanation || `${conflict.old} vs ${conflict.new}`),
        details: [
          conflict.old ? `Old: ${conflict.old}` : '',
          conflict.new ? `New: ${conflict.new}` : '',
          conflict.explanation ? `Explanation: ${conflict.explanation}` : ''
        ]
          .filter(Boolean)
          .join('\n\n'),
        tags: ['conflict']
      });
    });

    return records;
  }

  function isLiveBackendAvailable() {
    return (
      EchoBackendAdapter.isConnected() ||
      remoteState.documents.loaded ||
      remoteState.timeline.loaded ||
      remoteState.conflicts.loaded
    );
  }

  function getMemoryRecords() {
    if (isLiveBackendAvailable()) {
      return [...state.localMemoryRecords, ...getLiveBackendMemoryRecords()];
    }
    const demo = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.memoryRecords : [];
    return [...state.localMemoryRecords, ...demo];
  }

  function getInsights() {
    if (isLiveBackendAvailable()) {
      return [];
    }
    const demo = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.insights : [];
    return demo.map((ins) => ({
      ...ins,
      acknowledged: state.acknowledgedInsights.includes(ins.id)
    }));
  }

  function getActivities() {
    if (isLiveBackendAvailable()) {
      return [...state.localActivities];
    }
    const demo = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.activities : [];
    return [...state.localActivities, ...demo];
  }

  function getMetrics() {
    const docs = getDocuments();
    const liveBackend = isLiveBackendAvailable();
    const liveRecords = liveBackend ? getLiveBackendMemoryRecords() : [];
    const demoRecords = !liveBackend && state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.memoryRecords : [];
    const records = getMemoryRecords();

    const localExtracted = state.localDocuments.filter((d) => d.statusType === 'local_parsed').length;
    const localQueued = state.localDocuments.filter((d) => d.statusType === 'pending_backend').length;
    const remoteDocumentCount = remoteState.documents.items.length;
    const remoteDecisionCount = remoteState.timeline.items.length;
    const remoteInsightCount = remoteState.discover.alerts.length + remoteState.conflicts.items.length;

    return {
      totalDocuments: docs.length,
      totalRecords: records.length,
      totalDecisions: remoteDecisionCount,
      totalInsights: remoteInsightCount,
      localDocumentCount: state.localDocuments.length,
      localRecordCount: state.localMemoryRecords.length,
      remoteDocumentCount,
      remoteRecordCount: liveRecords.length,
      demoRecordCount: demoRecords.length,
      remoteDecisionCount,
      remoteConflictCount: remoteState.conflicts.items.length,
      remoteDiscoverCount: remoteState.discover.alerts.length,
      demoIndexed: 0,
      localExtracted,
      localQueued
    };
  }

  function getSnapshot() {
    return {
      documents: getDocuments(),
      documentsState: { ...remoteState.documents },
      uploadState: { ...remoteState.upload },
      askState: { ...remoteState.ask },
      discoverState: { ...remoteState.discover },
      timelineState: { ...remoteState.timeline },
      conflictsState: { ...remoteState.conflicts },
      memoryRecords: getMemoryRecords(),
      insights: getInsights(),
      activities: getActivities(),
      chatHistory: state.chatHistory,
      settings: { ...state.settings },
      metrics: getMetrics()
    };
  }

  function addActivity(entry) {
    state.localActivities.unshift({
      id: 'act-local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      type: entry.type || 'system',
      title: entry.title,
      detail: entry.detail || '',
      timestamp: nowTimestamp(),
      isDemo: false
    });
    if (state.localActivities.length > 80) {
      state.localActivities = state.localActivities.slice(0, 80);
    }
  }

  function addUploadedDocument(docPayload) {
    const doc = {
      id: 'doc-local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      name: docPayload.name,
      format: docPayload.format,
      size: docPayload.size,
      category: docPayload.category || 'Project Document',
      project: docPayload.project || 'Workspace Local',
      team: docPayload.team || 'Local User',
      author: 'Current Session User',
      date: todayDate(),
      status: docPayload.status,
      statusType: docPayload.statusType, // 'local_parsed' | 'pending_backend'
      isDemo: false,
      summary: docPayload.summary,
      excerpt: docPayload.excerpt,
      tags: docPayload.tags || []
    };

    state.localDocuments.unshift(doc);
    addActivity({
      type: 'document',
      title: `Uploaded ${doc.name} (${doc.format})`,
      detail: `${doc.category} • ${doc.project} • Status: ${doc.status}`
    });
    notify();
    return doc;
  }

  function deleteLocalDocument(docId) {
    const idx = state.localDocuments.findIndex((d) => d.id === docId);
    if (idx === -1) return false;
    const [removed] = state.localDocuments.splice(idx, 1);
    addActivity({
      type: 'system',
      title: `Removed local document ${removed.name}`,
      detail: 'Deleted from browser local storage'
    });
    notify();
    return true;
  }

  function addManualMemoryRecord(payload) {
    const typeLabels = {
      decision: 'Previous Decision',
      discussion: 'Meeting Discussion',
      history: 'Project History',
      solution: 'Technical Solution',
      event: 'Important Event',
      update: 'Project Update'
    };

    const record = {
      id: 'mem-local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      type: payload.type || 'discussion',
      typeLabel: typeLabels[payload.type] || 'Meeting Note',
      title: payload.title.trim(),
      project: (payload.project || 'Active Workspace').trim(),
      team: (payload.team || 'Workspace Team').trim(),
      date: todayDate(),
      sourceDocId: null,
      sourceDocName: 'Manual Entry (Local Workspace)',
      isDemo: false,
      summary: payload.content.trim().slice(0, 180) + (payload.content.trim().length > 180 ? '…' : ''),
      details: payload.content.trim(),
      tags: (payload.tags || '')
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
    };

    state.localMemoryRecords.unshift(record);
    addActivity({
      type: record.type === 'decision' ? 'decision' : 'memory',
      title: `Added ${record.typeLabel}: ${record.title}`,
      detail: `${record.project} • Saved locally and available for keyword search`
    });
    notify();
    return record;
  }

  function deleteLocalMemoryRecord(recordId) {
    const idx = state.localMemoryRecords.findIndex((r) => r.id === recordId);
    if (idx === -1) return false;
    const [removed] = state.localMemoryRecords.splice(idx, 1);
    addActivity({
      type: 'system',
      title: `Removed local record: ${removed.title}`,
      detail: 'Deleted from browser local storage'
    });
    notify();
    return true;
  }

  function appendChatMessage(message) {
    state.chatHistory.push(message);
    if (message.role === 'user') {
      addActivity({
        type: 'assistant',
        title: `Queried AI Assistant: "${message.text.slice(0, 64)}${message.text.length > 64 ? '…' : ''}"`,
        detail: 'Searched grounded organizational memory corpus'
      });
    }
    notify();
  }

  function clearChatHistory() {
    state.chatHistory = [];
    addActivity({
      type: 'system',
      title: 'Cleared AI Assistant conversation thread',
      detail: 'Started a fresh organizational query session'
    });
    notify();
  }

  function toggleInsightAcknowledge(insightId) {
    const idx = state.acknowledgedInsights.indexOf(insightId);
    if (idx === -1) {
      state.acknowledgedInsights.push(insightId);
      addActivity({
        type: 'insight',
        title: `Reviewed Forgotten Knowledge insight (${insightId})`,
        detail: 'Marked as acknowledged in workspace'
      });
    } else {
      state.acknowledgedInsights.splice(idx, 1);
    }
    notify();
  }

  function updateSettings(partial) {
    state.settings = Object.assign({}, state.settings, partial);
    addActivity({
      type: 'system',
      title: 'Updated workspace configuration',
      detail: 'Saved preferences to local browser storage'
    });
    notify();
  }

  function resetLocalData() {
    state.localDocuments = [];
    state.localMemoryRecords = [];
    state.localActivities = [];
    state.chatHistory = [];
    state.acknowledgedInsights = [];
    state.settings = { ...DEFAULT_SETTINGS };
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      // ignore
    }
    notify();
  }

  function findDocumentById(docId) {
    return getDocuments().find((d) => d.id === docId) || null;
  }

  function findMemoryById(memId) {
    return getMemoryRecords().find((m) => m.id === memId) || null;
  }

  /**
   * Future Backend & Cloud Integration Adapter
   * ------------------------------------------------------------
   * Clean contract for swapping in FastAPI/Node + pgvector/Qdrant +
   * S3/R2 + LLM API without changing UI components.
   */
  const EchoBackendAdapter = {
    isConnected() {
      const hasUrl = Boolean(global.EchoAPI?.getApiBaseUrl?.() || state.settings.apiEndpoint);
      return hasUrl && (remoteState.documents.loaded || state.settings.connectionStatus === 'connected') && !remoteState.documents.error;
    },
    getConfig() {
      return {
        apiEndpoint: global.EchoAPI?.getApiBaseUrl?.() || state.settings.apiEndpoint,
        llmProvider: state.settings.llmProvider,
        vectorStore: state.settings.vectorStore,
        storageBucket: state.settings.storageBucket
      };
    },
    async testEndpoint(endpointUrl) {
      if (global.EchoAPI && typeof global.EchoAPI.testConnection === 'function') {
        return global.EchoAPI.testConnection(endpointUrl);
      }
      return { ok: false, message: 'API service is not loaded.' };
    }
  };

  global.EchoStore = {
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getSnapshot,
    getDocuments,
    loadDocuments,
    uploadDocumentToBackend,
    getMemoryRecords,
    getInsights,
    getActivities,
    getMetrics,
    addUploadedDocument,
    deleteLocalDocument,
    addManualMemoryRecord,
    deleteLocalMemoryRecord,
    appendChatMessage,
    askAssistant,
    discoverKnowledge,
    loadTimeline,
    loadConflicts,
    clearChatHistory,
    toggleInsightAcknowledge,
    updateSettings,
    resetLocalData,
    findDocumentById,
    findMemoryById,
    backend: EchoBackendAdapter
  };
})(window);

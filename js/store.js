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
    showDemoCorpus: true,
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

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('EchoStore: Unable to persist workspace state.', err);
    }
  }

  const listeners = new Set();

  function notify() {
    persist();
    listeners.forEach((cb) => {
      try {
        cb(getSnapshot());
      } catch (e) {
        console.error('EchoStore subscriber error:', e);
      }
    });
  }

  function getDocuments() {
    const demo = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.documents : [];
    return [...state.localDocuments, ...demo];
  }

  function getMemoryRecords() {
    const demo = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.memoryRecords : [];
    return [...state.localMemoryRecords, ...demo];
  }

  function getInsights() {
    const demo = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.insights : [];
    return demo.map((ins) => ({
      ...ins,
      acknowledged: state.acknowledgedInsights.includes(ins.id)
    }));
  }

  function getActivities() {
    const demo = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.activities : [];
    return [...state.localActivities, ...demo];
  }

  function getMetrics() {
    const docs = getDocuments();
    const records = getMemoryRecords();
    const insights = getInsights();
    const decisions = records.filter((r) => r.type === 'decision');

    const localExtracted = state.localDocuments.filter((d) => d.statusType === 'local_parsed').length;
    const localQueued = state.localDocuments.filter((d) => d.statusType === 'pending_backend').length;
    const demoIndexed = state.settings.showDemoCorpus ? global.ECHO_DEMO_DATA.documents.length : 0;

    return {
      totalDocuments: docs.length,
      totalRecords: records.length,
      totalDecisions: decisions.length,
      totalInsights: insights.length,
      localDocumentCount: state.localDocuments.length,
      localRecordCount: state.localMemoryRecords.length,
      demoIndexed,
      localExtracted,
      localQueued
    };
  }

  function getSnapshot() {
    return {
      documents: getDocuments(),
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
      return Boolean(state.settings.apiEndpoint && state.settings.connectionStatus === 'connected');
    },
    getConfig() {
      return {
        apiEndpoint: state.settings.apiEndpoint,
        llmProvider: state.settings.llmProvider,
        vectorStore: state.settings.vectorStore,
        storageBucket: state.settings.storageBucket
      };
    },
    async testEndpoint(endpointUrl) {
      if (!endpointUrl || !/^https?:\/\//i.test(endpointUrl)) {
        return { ok: false, message: 'Enter a valid http(s):// API base URL before testing.' };
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const res = await fetch(endpointUrl.replace(/\/$/, '') + '/health', {
          method: 'GET',
          signal: controller.signal
        });
        clearTimeout(timer);
        if (!res.ok) {
          return { ok: false, message: `Endpoint responded with HTTP ${res.status}.` };
        }
        return { ok: true, message: 'Backend health check succeeded.' };
      } catch (err) {
        return {
          ok: false,
          message: 'No live backend reachable at that URL (running in Demo + Local Browser Mode).'
        };
      }
    }
  };

  global.EchoStore = {
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getSnapshot,
    getDocuments,
    getMemoryRecords,
    getInsights,
    getActivities,
    getMetrics,
    addUploadedDocument,
    deleteLocalDocument,
    addManualMemoryRecord,
    deleteLocalMemoryRecord,
    appendChatMessage,
    clearChatHistory,
    toggleInsightAcknowledge,
    updateSettings,
    resetLocalData,
    findDocumentById,
    findMemoryById,
    backend: EchoBackendAdapter
  };
})(window);

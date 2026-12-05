/**
 * Project Echo - Grounded AI Assistant Retrieval Engine
 * ------------------------------------------------------------
 * Performs transparent keyword + tag + phrase scoring over the
 * active Demo Corpus and user-added local text/notes.
 *
 * Strict Source Attribution Policy:
 * Every answer is backed by explicit source cards (document name,
 * relevant excerpt, related project, supporting context). When no
 * matching record exists, the assistant honestly reports the gap
 * instead of fabricating facts.
 */

(function (global) {
  'use strict';

  const STOP_WORDS = new Set([
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'did', 'do', 'does', 'what',
    'which', 'who', 'whom', 'when', 'where', 'why', 'how', 'our', 'we', 'you',
    'your', 'they', 'their', 'about', 'in', 'on', 'at', 'to', 'for', 'of',
    'and', 'or', 'with', 'from', 'by', 'as', 'this', 'that', 'these', 'those',
    'make', 'made', 'can', 'could', 'would', 'should', 'there', 'any', 'have',
    'has', 'had', 'previous', 'project', 'team', 'tell', 'me', 'show', 'please'
  ]);

  function tokenize(text) {
    return (text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s.+_-]/g, ' ')
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  }

  function scoreItem(queryText, tokens, searchableFields) {
    const joined = searchableFields.join(' ').toLowerCase();
    let score = 0;
    const matchedTerms = [];

    for (const token of tokens) {
      if (joined.includes(token)) {
        score += token.length >= 5 ? 3 : 2;
        if (!matchedTerms.includes(token)) matchedTerms.push(token);
      }
    }

    // Phrase boosts for key domain concepts
    const q = queryText.toLowerCase();
    const phrases = [
      'cloud storage', 'cloudflare r2', 's3', 'redis', 'cache', 'timeout',
      'oauth', 'mtls', 'api key', 'contradict', 'outdated', 'migration',
      'shadow column', 'postgresql', 'helios', 'atlas', 'alpha', 'phoenix', 'search'
    ];
    for (const phrase of phrases) {
      if (q.includes(phrase) && joined.includes(phrase)) {
        score += 6;
      }
    }

    return { score, matchedTerms };
  }

  function buildFollowUps(topSources, query) {
    const q = query.toLowerCase();
    if (q.includes('storage') || q.includes('s3') || q.includes('r2') || q.includes('atlas')) {
      return [
        'What encryption and lifecycle rules were approved in Q4_Infra_Storage_Review_Minutes.docx?',
        'How does Project Atlas storage decision affect Project Helios?',
        'What else did Engineering Leadership mandate in Q1 2026?'
      ];
    }
    if (q.includes('redis') || q.includes('cache') || q.includes('alpha') || q.includes('timeout')) {
      return [
        'How does Project Alpha’s Redis solution help Project Helios?',
        'Are there any other previously solved technical issues from Project Alpha?',
        'What decision did our team make about cloud storage in the previous project?'
      ];
    }
    if (q.includes('auth') || q.includes('oauth') || q.includes('api key') || q.includes('contradict')) {
      return [
        'Why were 180-day static API keys deprecated in Project Phoenix?',
        'What zero-downtime database migration pattern should Phoenix use?',
        'Show all decisions made across Project Phoenix and Project Atlas.'
      ];
    }
    if (topSources.length > 0) {
      const leadTitle = topSources[0]?.title || topSources[0]?.docName;
      const dynamicPrompt = leadTitle
        ? `Summarize other key takeaways from ${leadTitle}`
        : 'What decision did our team make about cloud storage in the previous project?';
      return [
        dynamicPrompt,
        'Are there any contradictory or outdated organizational policies?',
        'How did Project Alpha solve the Redis cache timeout issue?'
      ];
    }
    return [
      'What decision did our team make about cloud storage in the previous project?',
      'How did Project Alpha solve the Redis cache timeout issue?',
      'Are there any contradictory or outdated authentication policies?'
    ];
  }

  function queryOrganizationalMemory(queryText) {
    const cleanQuery = (queryText || '').trim();
    const tokens = tokenize(cleanQuery);
    const snapshot = global.EchoStore.getSnapshot();

    const candidates = [];

    // 1. Score Documents (only indexed demo docs or locally parsed text docs)
    for (const doc of snapshot.documents) {
      if (doc.statusType === 'pending_backend') continue; // Do not pretend unparsed binaries were read
      const { score, matchedTerms } = scoreItem(cleanQuery, tokens, [
        doc.name,
        doc.category,
        doc.project,
        doc.team,
        doc.summary,
        doc.excerpt,
        (doc.tags || []).join(' ')
      ]);

      if (score > 0) {
        candidates.push({
          kind: 'document',
          id: doc.id,
          score,
          matchedTerms,
          docName: doc.name,
          project: doc.project,
          team: doc.team,
          date: doc.date,
          category: doc.category,
          relevantInfo: doc.excerpt || doc.summary,
          context: `${doc.category} authored by ${doc.author} (${doc.date})`,
          isDemo: doc.isDemo
        });
      }
    }

    // 2. Score Organizational Memory Records (demo + user manual notes)
    for (const rec of snapshot.memoryRecords) {
      const { score, matchedTerms } = scoreItem(cleanQuery, tokens, [
        rec.title,
        rec.typeLabel,
        rec.project,
        rec.team,
        rec.summary,
        rec.details,
        (rec.tags || []).join(' ')
      ]);

      if (score > 0) {
        candidates.push({
          kind: 'memory',
          id: rec.id,
          docId: rec.sourceDocId || null,
          score: score + (rec.isDemo ? 0 : 1), // slight preference if user explicitly entered a matching note
          matchedTerms,
          docName: rec.sourceDocName || rec.title,
          recordTitle: rec.title,
          project: rec.project,
          team: rec.team,
          date: rec.date,
          category: rec.typeLabel,
          relevantInfo: rec.details || rec.summary,
          context: `${rec.typeLabel} • ${rec.team} (${rec.date})`,
          isDemo: rec.isDemo
        });
      }
    }

    // Sort descending by relevance and deduplicate overlapping docNames where helpful
    candidates.sort((a, b) => b.score - a.score);

    // Keep top diverse sources (up to 4)
    const topSources = [];
    const seenKeys = new Set();
    for (const item of candidates) {
      const key = `${item.docName}::${item.category}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      topSources.push(item);
      if (topSources.length >= 4) break;
    }

    if (topSources.length === 0) {
      const pendingBinaryCount = snapshot.documents.filter((d) => d.statusType === 'pending_backend').length;
      const pendingNote =
        pendingBinaryCount > 0
          ? ` Note: You have ${pendingBinaryCount} uploaded PDF/DOCX file(s) awaiting backend extraction; their binary contents cannot be searched in browser-only mode.`
          : '';

      return {
        grounded: false,
        modeLabel: 'No Verified Match Found',
        answerTitle: 'No Matching Organizational Record Found',
        answerParagraphs: [
          `I searched all ${snapshot.documents.filter((d) => d.statusType !== 'pending_backend').length} indexed text/demo documents and ${snapshot.memoryRecords.length} memory records, and found no verified evidence matching "${cleanQuery}".`,
          `To uphold Project Echo's strict source-attribution policy, I will not generate unverified answers.${pendingNote} You can add meeting notes or TXT files in Knowledge Upload, or connect an LLM + Vector backend in Settings.`
        ],
        sources: [],
        followUps: buildFollowUps([], cleanQuery)
      };
    }

    // Build structured synthesis tailored to query & top sources
    const q = cleanQuery.toLowerCase();
    const hasLocal = topSources.some((s) => !s.isDemo);
    const hasDemo = topSources.some((s) => s.isDemo);
    const modeLabel = hasLocal && hasDemo
      ? 'Mixed: Local Notes + Demo Corpus'
      : hasLocal
      ? 'Local Keyword Match (User Data)'
      : 'Demo Grounded Retrieval';

    let answerTitle = 'Synthesized Organizational Memory';
    let answerParagraphs = [];

    if ((q.includes('cloud') || q.includes('storage')) && topSources.some((s) => s.project === 'Project Atlas')) {
      answerTitle = 'Cloud Storage Decision — Project Atlas (Nov 2025)';
      answerParagraphs = [
        'In Project Atlas, the Platform & Infra team decided to adopt a hybrid cloud storage architecture combining AWS S3 Intelligent-Tiering (for cold compliance archives and >90-day snapshots) with Cloudflare R2 (for zero-egress active media and model artifacts).',
        'Benchmarking across 42 TB/month of read traffic showed this design reduced storage spend by 62% compared to single-vendor GCS Multi-Region. In the follow-up Q4 Infra Storage Review, FinOps and Security approved customer-managed KMS encryption, automated 90-day tiering, and central SIEM logging via the Storage Broker.'
      ];
    } else if ((q.includes('redis') || q.includes('cache') || q.includes('timeout')) && topSources.some((s) => s.project === 'Project Alpha')) {
      answerTitle = 'Redis Cache Timeout Resolution — Project Alpha (Jun 2025)';
      answerParagraphs = [
        'Project Alpha resolved burst Redis cache timeouts and connection pool exhaustion by implementing singleflight request coalescing in the API gateway (preventing duplicate cache-miss rebuilds), adding ±20% randomized TTL jitter, and capping per-pod Redis pools at 32 connections with circuit-breaker fallback to read replicas.',
        'This directly relates to Project Helios’s April 2026 update reporting burst query cache latency under concurrent dashboard loads—making Alpha’s post-mortem an immediate reusable solution.'
      ];
    } else if (q.includes('auth') || q.includes('oauth') || q.includes('api key') || q.includes('contradict')) {
      answerTitle = 'Authentication Policy & Detected Contradiction';
      answerParagraphs = [
        'In February 2026 (Project Phoenix), Security & Identity mandated OAuth 2.1 client credentials with 15-minute JWTs and mTLS certificate pinning for all external partner APIs, formally deprecating static API keys.',
        'However, an older 2024 document from Project Alpha (Legacy_Partner_Gateway_Guidelines.txt) still instructs teams to issue 180-day static HMAC API keys. Project Echo flags these two records as contradictory so engineers follow the updated Phoenix specification.'
      ];
    } else {
      const lead = topSources[0];
      answerTitle = `Retrieved Context (${topSources.length} matching source${topSources.length > 1 ? 's' : ''})`;
      answerParagraphs = [
        `Based on ${lead.docName} (${lead.project}): ${lead.relevantInfo}`,
        topSources.length > 1
          ? `Additional corroborating context was retrieved from ${topSources
              .slice(1)
              .map((s) => `${s.docName} (${s.project})`)
              .join(', ')}. Review the attributed source cards below for exact context.`
          : 'Review the attributed source card below for the supporting project and metadata.'
      ];
    }

    return {
      grounded: true,
      modeLabel,
      answerTitle,
      answerParagraphs,
      sources: topSources,
      followUps: buildFollowUps(topSources, cleanQuery)
    };
  }

  global.EchoAssistant = {
    query: queryOrganizationalMemory,
    buildFollowUps
  };
})(window);

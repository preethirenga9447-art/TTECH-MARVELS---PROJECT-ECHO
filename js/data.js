/**
 * Project Echo - Demo Dataset
 * ------------------------------------------------------------
 * Clearly flagged sample organizational intelligence corpus for
 * demonstration purposes (`isDemo: true`). User-uploaded files and
 * manual notes are stored separately in local state (`isDemo: false`)
 * so demo data and real local entries are never conflated.
 */

(function (global) {
  'use strict';

  const DEMO_DOCUMENTS = [
    {
      id: 'doc-atlas-storage-adr',
      name: 'Atlas_Cloud_Storage_ADR_v2.pdf',
      format: 'PDF',
      size: '1.8 MB',
      category: 'Architecture Decision',
      project: 'Project Atlas',
      team: 'Platform & Infra',
      author: 'Maya Lin (Principal Architect)',
      date: '2025-11-14',
      status: 'Indexed (Demo Corpus)',
      statusType: 'indexed',
      isDemo: true,
      summary:
        'Architecture Decision Record formalizing a hybrid cloud storage strategy using AWS S3 Intelligent-Tiering for archival snapshots and Cloudflare R2 for frequently accessed read assets.',
      excerpt:
        'Decision: Adopt a hybrid cloud storage architecture combining AWS S3 Intelligent-Tiering (cold/compliance archives) with Cloudflare R2 (zero-egress active media and model artifacts). Benchmarks across 42 TB of monthly reads showed a 62% cost reduction compared to single-vendor GCS Multi-Region and eliminated cross-AZ egress spikes.',
      tags: ['cloud storage', 's3', 'cloudflare r2', 'egress', 'cost optimization', 'architecture', 'adr']
    },
    {
      id: 'doc-atlas-storage-minutes',
      name: 'Q4_Infra_Storage_Review_Minutes.docx',
      format: 'DOCX',
      size: '412 KB',
      category: 'Meeting Notes',
      project: 'Project Atlas',
      team: 'Platform & Infra',
      author: 'Devon Patel (Infra Lead)',
      date: '2025-11-22',
      status: 'Indexed (Demo Corpus)',
      statusType: 'indexed',
      isDemo: true,
      summary:
        'Infrastructure committee sign-off confirming KMS encryption keys, 90-day lifecycle tiering, and dual-region replication rules for the Atlas hybrid storage rollout.',
      excerpt:
        'Action Item Approved: FinOps and Security approved the Atlas hybrid cloud storage rollout. All active client blobs route to Cloudflare R2 with customer-managed KMS encryption; audit logs and >90-day snapshots transition automatically to AWS S3 Glacier Instant Retrieval.',
      tags: ['cloud storage', 'meeting notes', 'kms', 'lifecycle', 'finops', 'project atlas']
    },
    {
      id: 'doc-alpha-redis-postmortem',
      name: 'Alpha_Redis_Cache_Postmortem.pdf',
      format: 'PDF',
      size: '980 KB',
      category: 'Incident Report',
      project: 'Project Alpha',
      team: 'Core Backend',
      author: 'Arjun Nair (Staff SRE)',
      date: '2025-06-08',
      status: 'Indexed (Demo Corpus)',
      statusType: 'indexed',
      isDemo: true,
      summary:
        'Root-cause analysis of a 19-minute p99 latency spike in Project Alpha caused by synchronized cache expiration and Redis connection pool exhaustion.',
      excerpt:
        'Resolution: Implemented singleflight request coalescing in the API gateway so only one worker recomputes an expired key, added ±20% randomized TTL jitter, and capped per-pod Redis connection pools at 32 with circuit-breaker fallback to read replicas.',
      tags: ['redis', 'cache', 'timeout', 'postmortem', 'latency', 'singleflight', 'project alpha']
    },
    {
      id: 'doc-phoenix-auth-spec',
      name: 'Phoenix_API_Auth_Migration_Spec.docx',
      format: 'DOCX',
      size: '1.2 MB',
      category: 'Technical Spec',
      project: 'Project Phoenix',
      team: 'Security & Identity',
      author: 'Elena Rostova (Security Architect)',
      date: '2026-02-19',
      status: 'Indexed (Demo Corpus)',
      statusType: 'indexed',
      isDemo: true,
      summary:
        'Mandatory security specification deprecating static partner API keys in favor of short-lived OAuth 2.1 JWT tokens paired with mTLS.',
      excerpt:
        'Policy Update (Supersedes 2024 Partner Guidelines): Effective Q2 2026, all external service integrations must authenticate using OAuth 2.1 client credentials with 15-minute JWT lifetimes and mTLS certificate pinning. Static 180-day HMAC API keys are deprecated.',
      tags: ['auth', 'oauth', 'jwt', 'mtls', 'security', 'api key', 'project phoenix']
    },
    {
      id: 'doc-alpha-legacy-gateway',
      name: 'Legacy_Partner_Gateway_Guidelines.txt',
      format: 'TXT',
      size: '64 KB',
      category: 'Technical Spec',
      project: 'Project Alpha',
      team: 'Security & Identity',
      author: 'Marcus Vance',
      date: '2024-08-12',
      status: 'Indexed (Demo Corpus)',
      statusType: 'indexed',
      isDemo: true,
      summary:
        'Legacy onboarding guide from 2024 instructing partner teams to issue 180-day static HMAC API keys. Flagged as superseded by Project Phoenix.',
      excerpt:
        'Legacy Section 3.2: Partner webhooks and ingestion endpoints require a static X-Echo-API-Key header rotated every 180 days. Note: This guideline conflicts with the February 2026 OAuth 2.1 + mTLS specification.',
      tags: ['api key', 'legacy', 'hmac', 'auth', 'contradiction', 'project alpha']
    },
    {
      id: 'doc-helios-search-update',
      name: 'Helios_Realtime_Search_Update.docx',
      format: 'DOCX',
      size: '740 KB',
      category: 'Project Update',
      project: 'Project Helios',
      team: 'AI & Search',
      author: 'Sofia Chen (ML Systems Lead)',
      date: '2026-04-03',
      status: 'Indexed (Demo Corpus)',
      statusType: 'indexed',
      isDemo: true,
      summary:
        'Milestone report detailing hybrid BM25 + dense vector retrieval performance and chunking pipeline architecture in Project Helios.',
      excerpt:
        'Benchmark Summary: Hybrid reciprocal-rank fusion improved top-5 recall from 71% to 92% across 18,000 internal engineering docs with p95 query latency at 134 ms. Next blocker: burst query caching under concurrent dashboard loads.',
      tags: ['search', 'vector', 'bm25', 'project helios', 'latency', 'cache', 'rag']
    },
    {
      id: 'doc-org-allhands-q1',
      name: 'Engineering_AllHands_Q1_2026.txt',
      format: 'TXT',
      size: '118 KB',
      category: 'Meeting Notes',
      project: 'Cross-Org',
      team: 'Engineering Leadership',
      author: 'VP Engineering Office',
      date: '2026-01-18',
      status: 'Indexed (Demo Corpus)',
      statusType: 'indexed',
      isDemo: true,
      summary:
        'Cross-team quarterly alignment notes covering shared infrastructure reuse, zero-downtime DB migration standards, and knowledge preservation.',
      excerpt:
        'Key Mandate: Teams launching new data-intensive services must review prior Architecture Decision Records from Project Atlas and Project Alpha before provisioning separate storage buckets or cache clusters.',
      tags: ['all-hands', 'governance', 'cloud storage', 'reuse', 'migrations', 'leadership']
    }
  ];

  const DEMO_MEMORY_RECORDS = [
    {
      id: 'mem-dec-storage',
      type: 'decision',
      typeLabel: 'Previous Decision',
      title: 'Hybrid Cloud Storage: AWS S3 Intelligent-Tiering + Cloudflare R2',
      project: 'Project Atlas',
      team: 'Platform & Infra',
      date: '2025-11-14',
      sourceDocId: 'doc-atlas-storage-adr',
      sourceDocName: 'Atlas_Cloud_Storage_ADR_v2.pdf',
      isDemo: true,
      summary:
        'Selected AWS S3 Intelligent-Tiering for cold compliance archives and Cloudflare R2 for zero-egress active assets instead of single-cloud GCS or Azure Blob.',
      details:
        'Evaluating 42 TB/month read traffic showed egress charges accounted for 58% of projected cloud storage bills. Separating warm/active object reads onto Cloudflare R2 reduced projected annual storage spend by 62% while preserving S3 KMS audit compliance for long-term archives.',
      tags: ['cloud storage', 's3', 'r2', 'finops', 'adr']
    },
    {
      id: 'mem-dec-auth',
      type: 'decision',
      typeLabel: 'Previous Decision',
      title: 'Mandate OAuth 2.1 Short-Lived JWTs + mTLS for External APIs',
      project: 'Project Phoenix',
      team: 'Security & Identity',
      date: '2026-02-19',
      sourceDocId: 'doc-phoenix-auth-spec',
      sourceDocName: 'Phoenix_API_Auth_Migration_Spec.docx',
      isDemo: true,
      summary:
        'Replaced 180-day static HMAC API keys with 15-minute OAuth 2.1 tokens and mutual TLS certificate pinning across all partner gateways.',
      details:
        'Driven by SOC2 Type II audit feedback and zero-trust posture goals. Migration window closes Q3 2026; legacy static API key guidelines from Project Alpha (2024) are formally deprecated.',
      tags: ['security', 'oauth', 'mtls', 'policy']
    },
    {
      id: 'mem-sol-redis',
      type: 'solution',
      typeLabel: 'Technical Solution',
      title: 'Eliminating Redis Cache Stampede via Singleflight & TTL Jitter',
      project: 'Project Alpha',
      team: 'Core Backend',
      date: '2025-06-08',
      sourceDocId: 'doc-alpha-redis-postmortem',
      sourceDocName: 'Alpha_Redis_Cache_Postmortem.pdf',
      isDemo: true,
      summary:
        'Solved burst cache timeout cascades by coalescing concurrent cache-miss rebuilds and adding ±20% randomized TTL jitter.',
      details:
        'During a 4x traffic surge, synchronized 300-second TTLs caused 1,800 concurrent DB fallback queries. Wrapping reads in singleflight reduced backend DB CPU from 98% to 21% and restored p99 latency under 45 ms.',
      tags: ['redis', 'caching', 'singleflight', 'reliability']
    },
    {
      id: 'mem-disc-egress',
      type: 'discussion',
      typeLabel: 'Meeting Discussion',
      title: 'Q4 Storage Governance & KMS Encryption Tradeoffs',
      project: 'Project Atlas',
      team: 'Platform & Infra',
      date: '2025-11-22',
      sourceDocId: 'doc-atlas-storage-minutes',
      sourceDocName: 'Q4_Infra_Storage_Review_Minutes.docx',
      isDemo: true,
      summary:
        'FinOps and Security aligned on automated 90-day lifecycle tiering and customer-managed KMS keys across hybrid buckets.',
      details:
        'Key concern raised by Security was consistent audit trails across two storage providers. Resolved by centralizing presigned URL issuance in the Storage Broker microservice and streaming access logs to the SIEM.',
      tags: ['meeting', 'kms', 'security', 'storage']
    },
    {
      id: 'mem-hist-alpha',
      type: 'history',
      typeLabel: 'Project History',
      title: 'Project Alpha Core Platform & Partner Gateway Evolution',
      project: 'Project Alpha',
      team: 'Core Backend',
      date: '2024-08-12',
      sourceDocId: 'doc-alpha-legacy-gateway',
      sourceDocName: 'Legacy_Partner_Gateway_Guidelines.txt',
      isDemo: true,
      summary:
        'Chronicle of Project Alpha’s initial partner API rollout, early HMAC authentication design, and subsequent scaling bottlenecks.',
      details:
        'Project Alpha established the organization’s first multi-tenant ingestion pipeline. While its Redis caching lessons remain foundational, its 2024 static API key model has now been superseded by Project Phoenix.',
      tags: ['history', 'onboarding', 'gateway']
    },
    {
      id: 'mem-sol-backfill',
      type: 'solution',
      typeLabel: 'Technical Solution',
      title: 'Zero-Downtime PostgreSQL Shadow Column Backfill Pattern',
      project: 'Project Atlas',
      team: 'Platform & Infra',
      date: '2025-09-30',
      sourceDocId: 'doc-org-allhands-q1',
      sourceDocName: 'Engineering_AllHands_Q1_2026.txt',
      isDemo: true,
      summary:
        'Reusable dual-write trigger + batched 2,500-row backfill script preventing table locks on 80M-row tables.',
      details:
        'Avoided full-table rewrites by creating nullable shadow columns, deploying dual-write application logic, backfilling in throttled 2,500-row chunks with `lock_timeout = 200ms`, and validating checksums before cutover.',
      tags: ['postgresql', 'migration', 'zero-downtime', 'database']
    },
    {
      id: 'mem-event-audit',
      type: 'event',
      typeLabel: 'Important Event',
      title: 'Q1 2026 Engineering Architecture Alignment & Reuse Mandate',
      project: 'Cross-Org',
      team: 'Engineering Leadership',
      date: '2026-01-18',
      sourceDocId: 'doc-org-allhands-q1',
      sourceDocName: 'Engineering_AllHands_Q1_2026.txt',
      isDemo: true,
      summary:
        'Org-wide directive requiring teams to consult prior ADRs and reuse Project Atlas storage/ingestion infrastructure.',
      details:
        'Leadership highlighted duplicate tooling costs across four teams and mandated central organizational memory reviews prior to new infrastructure RFC sign-offs.',
      tags: ['event', 'governance', 'rfc']
    },
    {
      id: 'mem-upd-helios',
      type: 'update',
      typeLabel: 'Project Update',
      title: 'Project Helios Hybrid BM25 + Vector Retrieval Hits 92% Recall',
      project: 'Project Helios',
      team: 'AI & Search',
      date: '2026-04-03',
      sourceDocId: 'doc-helios-search-update',
      sourceDocName: 'Helios_Realtime_Search_Update.docx',
      isDemo: true,
      summary:
        'Reciprocal-rank fusion improved internal retrieval recall by +21 points; team now addressing burst query cache timeouts.',
      details:
        'Evaluated across 18,000 internal docs at p95 134 ms. Remaining hurdle before general availability is stabilizing Redis query-result caching during simultaneous Monday-morning executive dashboard refreshes.',
      tags: ['helios', 'vector search', 'bm25', 'benchmark']
    }
  ];

  const DEMO_INSIGHTS = [
    {
      id: 'ins-alpha-cache-match',
      category: 'similar_problem',
      categoryLabel: 'Similar Problem Solved',
      severity: 'high',
      title: 'A similar problem was solved in Project Alpha',
      headline:
        'A similar problem was solved in Project Alpha. View the previous solution and its source document.',
      description:
        'Project Helios reported burst query cache timeouts during concurrent dashboard loads (April 2026). Project Alpha solved an almost identical Redis cache stampede and pool exhaustion issue in June 2025 using singleflight request coalescing and ±20% TTL jitter.',
      currentProject: 'Project Helios',
      relatedProject: 'Project Alpha',
      sourceDocId: 'doc-alpha-redis-postmortem',
      sourceDocName: 'Alpha_Redis_Cache_Postmortem.pdf',
      secondaryDocId: 'doc-helios-search-update',
      secondaryDocName: 'Helios_Realtime_Search_Update.docx',
      confidenceLabel: 'High Structural Match (Demo)',
      recommendedAction: 'Apply Alpha’s singleflight wrapper and 32-connection pool cap to Helios Query Cache.',
      isDemo: true
    },
    {
      id: 'ins-auth-contradiction',
      category: 'contradiction',
      categoryLabel: 'Contradictory / Updated Info',
      severity: 'warning',
      title: 'Conflicting API Authentication Policy Detected Across Docs',
      headline:
        'Legacy Project Alpha docs still instruct 180-day static API keys, contradicting Project Phoenix’s 2026 OAuth 2.1 + mTLS mandate.',
      description:
        'New engineers onboarding via Legacy_Partner_Gateway_Guidelines.txt (Aug 2024) risk implementing deprecated static HMAC keys instead of the mandatory 15-minute OAuth 2.1 JWT + mTLS standard approved in Feb 2026.',
      currentProject: 'Project Alpha (Legacy Docs)',
      relatedProject: 'Project Phoenix',
      sourceDocId: 'doc-phoenix-auth-spec',
      sourceDocName: 'Phoenix_API_Auth_Migration_Spec.docx',
      secondaryDocId: 'doc-alpha-legacy-gateway',
      secondaryDocName: 'Legacy_Partner_Gateway_Guidelines.txt',
      confidenceLabel: 'Policy Conflict Detected (Demo)',
      recommendedAction: 'Archive or banner the 2024 guideline and link directly to Phoenix_API_Auth_Migration_Spec.docx.',
      isDemo: true
    },
    {
      id: 'ins-storage-reminder',
      category: 'decision_reminder',
      categoryLabel: 'Historical Decision Reminder',
      severity: 'info',
      title: 'Prior Cloud Storage Decision Applies to Upcoming Helios Bucket Setup',
      headline:
        'Before provisioning new GCS buckets for Project Helios artifacts, review Project Atlas’s hybrid S3 + Cloudflare R2 decision.',
      description:
        'In November 2025, Platform & Infra proved that zero-egress Cloudflare R2 for active reads plus AWS S3 Intelligent-Tiering for cold archives cut storage costs by 62%. Q1 2026 leadership notes mandate reusing this pattern.',
      currentProject: 'Project Helios',
      relatedProject: 'Project Atlas',
      sourceDocId: 'doc-atlas-storage-adr',
      sourceDocName: 'Atlas_Cloud_Storage_ADR_v2.pdf',
      secondaryDocId: 'doc-atlas-storage-minutes',
      secondaryDocName: 'Q4_Infra_Storage_Review_Minutes.docx',
      confidenceLabel: 'ADR Governance Match (Demo)',
      recommendedAction: 'Route Helios embedding snapshots through the Atlas Storage Broker rather than standalone GCS.',
      isDemo: true
    },
    {
      id: 'ins-db-solution',
      category: 'solved_issue',
      categoryLabel: 'Previously Solved Issue',
      severity: 'info',
      title: 'Zero-Downtime Schema Backfill Playbook Already Exists',
      headline:
        'Platform & Infra already solved large-table migration locking during Project Atlas.',
      description:
        'Instead of scheduling a maintenance window for Project Phoenix’s credential table migration, teams can reuse Atlas’s throttled 2,500-row shadow column backfill script with `lock_timeout = 200ms`.',
      currentProject: 'Project Phoenix',
      relatedProject: 'Project Atlas',
      sourceDocId: 'doc-org-allhands-q1',
      sourceDocName: 'Engineering_AllHands_Q1_2026.txt',
      secondaryDocId: 'doc-phoenix-auth-spec',
      secondaryDocName: 'Phoenix_API_Auth_Migration_Spec.docx',
      confidenceLabel: 'Pattern Reuse Opportunity (Demo)',
      recommendedAction: 'Adopt Atlas shadow-column backfill template for Phoenix user_credentials table.',
      isDemo: true
    },
    {
      id: 'ins-cross-team-hidden',
      category: 'hidden_knowledge',
      categoryLabel: 'Hidden Knowledge Discovery',
      severity: 'accent',
      title: 'Cross-Team Synergy: Atlas Ingestion Worker & Helios Chunker',
      headline:
        'Two teams independently built document parsing and chunking pipelines with 80% overlapping logic.',
      description:
        'Project Atlas’s KMS-encrypted document ingestion pipeline and Project Helios’s semantic chunker share identical PDF/DOCX normalization requirements. Consolidating into one shared pipeline eliminates duplicated maintenance.',
      currentProject: 'Project Helios',
      relatedProject: 'Project Atlas',
      sourceDocId: 'doc-helios-search-update',
      sourceDocName: 'Helios_Realtime_Search_Update.docx',
      secondaryDocId: 'doc-atlas-storage-minutes',
      secondaryDocName: 'Q4_Infra_Storage_Review_Minutes.docx',
      confidenceLabel: 'Cross-Project Discovery (Demo)',
      recommendedAction: 'Schedule joint sync between AI & Search and Platform & Infra to unify ingestion workers.',
      isDemo: true
    },
    {
      id: 'ins-related-project',
      category: 'project_recommendation',
      categoryLabel: 'Related Project Recommendation',
      severity: 'accent',
      title: 'Recommended Reference: Project Alpha Reliability Checklist',
      headline:
        'Project Helios launch readiness aligns closely with Project Alpha’s 2025 SRE hardening checklist.',
      description:
        'Teams preparing high-concurrency query services benefited from Alpha’s circuit-breaker fallback to read replicas and per-pod pool limits documented in Alpha_Redis_Cache_Postmortem.pdf.',
      currentProject: 'Project Helios',
      relatedProject: 'Project Alpha',
      sourceDocId: 'doc-alpha-redis-postmortem',
      sourceDocName: 'Alpha_Redis_Cache_Postmortem.pdf',
      secondaryDocId: 'doc-org-allhands-q1',
      secondaryDocName: 'Engineering_AllHands_Q1_2026.txt',
      confidenceLabel: 'Architecture Similarity (Demo)',
      recommendedAction: 'Include Alpha SRE circuit-breaker checks in Helios GA readiness gate.',
      isDemo: true
    }
  ];

  const DEMO_GRAPH = {
    nodes: [
      // Projects (Center-left / hubs)
      {
        id: 'n-proj-atlas',
        label: 'Project Atlas',
        type: 'project',
        x: 360,
        y: 235,
        subtitle: 'Cloud Data & Storage Platform',
        description: 'Core multi-tenant storage and ingestion infrastructure powering organizational datasets.',
        refType: 'project',
        refId: 'mem-dec-storage'
      },
      {
        id: 'n-proj-alpha',
        label: 'Project Alpha',
        type: 'project',
        x: 245,
        y: 445,
        subtitle: 'Foundational API & Caching Tier',
        description: 'Original customer-facing backend and gateway platform launched in 2024–2025.',
        refType: 'project',
        refId: 'mem-hist-alpha'
      },
      {
        id: 'n-proj-phoenix',
        label: 'Project Phoenix',
        type: 'project',
        x: 740,
        y: 430,
        subtitle: 'Zero-Trust Auth Modernization',
        description: 'Security initiative upgrading legacy partner authentication to OAuth 2.1 + mTLS.',
        refType: 'project',
        refId: 'mem-dec-auth'
      },
      {
        id: 'n-proj-helios',
        label: 'Project Helios',
        type: 'project',
        x: 685,
        y: 195,
        subtitle: 'AI Hybrid Search Engine',
        description: 'Next-gen BM25 + dense vector retrieval service for internal knowledge search.',
        refType: 'project',
        refId: 'mem-upd-helios'
      },

      // Teams
      {
        id: 'n-team-infra',
        label: 'Platform & Infra',
        type: 'team',
        x: 155,
        y: 155,
        subtitle: 'Cloud, Storage & FinOps Team',
        description: 'Owns AWS S3, Cloudflare R2, KMS encryption, and database migration tooling.',
        refType: 'document',
        refId: 'doc-atlas-storage-adr'
      },
      {
        id: 'n-team-backend',
        label: 'Core Backend',
        type: 'team',
        x: 105,
        y: 350,
        subtitle: 'API & Distributed Caching',
        description: 'Maintains high-throughput API gateways, Redis clusters, and SRE reliability patterns.',
        refType: 'document',
        refId: 'doc-alpha-redis-postmortem'
      },
      {
        id: 'n-team-sec',
        label: 'Security & Identity',
        type: 'team',
        x: 880,
        y: 335,
        subtitle: 'Zero-Trust & Compliance',
        description: 'Defines OAuth 2.1, mTLS, KMS, and partner gateway authentication standards.',
        refType: 'document',
        refId: 'doc-phoenix-auth-spec'
      },
      {
        id: 'n-team-ai',
        label: 'AI & Search',
        type: 'team',
        x: 845,
        y: 120,
        subtitle: 'Retrieval & ML Systems',
        description: 'Builds hybrid BM25 + semantic vector search and evaluation pipelines.',
        refType: 'document',
        refId: 'doc-helios-search-update'
      },

      // Decisions
      {
        id: 'n-dec-storage',
        label: 'S3 + R2 Hybrid Storage',
        type: 'decision',
        x: 495,
        y: 120,
        subtitle: '62% Egress Cost Reduction',
        description: 'ADR choosing AWS S3 Intelligent-Tiering + Cloudflare R2 over single-cloud storage.',
        refType: 'memory',
        refId: 'mem-dec-storage'
      },
      {
        id: 'n-dec-oauth',
        label: 'OAuth 2.1 + mTLS',
        type: 'decision',
        x: 615,
        y: 525,
        subtitle: 'Supersedes Static API Keys',
        description: 'Mandatory 15-min JWT + mTLS authentication policy across all partner APIs.',
        refType: 'memory',
        refId: 'mem-dec-auth'
      },

      // Documents
      {
        id: 'n-doc-adr',
        label: 'Atlas_Cloud_Storage_ADR_v2.pdf',
        type: 'document',
        x: 345,
        y: 90,
        subtitle: 'Architecture Decision Record',
        description: 'Primary source document detailing cloud storage benchmarks and FinOps sign-off.',
        refType: 'document',
        refId: 'doc-atlas-storage-adr'
      },
      {
        id: 'n-doc-postmortem',
        label: 'Alpha_Redis_Postmortem.pdf',
        type: 'document',
        x: 375,
        y: 545,
        subtitle: 'Incident Post-Mortem',
        description: 'Root-cause analysis of June 2025 Redis stampede and singleflight resolution.',
        refType: 'document',
        refId: 'doc-alpha-redis-postmortem'
      },
      {
        id: 'n-doc-phoenix',
        label: 'Phoenix_Auth_Spec.docx',
        type: 'document',
        x: 870,
        y: 515,
        subtitle: 'Security Specification',
        description: 'Defines OAuth 2.1 + mTLS migration schedule and deprecates 2024 static keys.',
        refType: 'document',
        refId: 'doc-phoenix-auth-spec'
      },

      // Discussions
      {
        id: 'n-disc-q4',
        label: 'Q4 Storage & KMS Review',
        type: 'discussion',
        x: 525,
        y: 300,
        subtitle: 'Infra & FinOps Alignment',
        description: 'Cross-functional discussion approving 90-day lifecycle rules and central SIEM logging.',
        refType: 'memory',
        refId: 'mem-disc-egress'
      },
      {
        id: 'n-disc-helios-burst',
        label: 'Helios Burst Cache Issue',
        type: 'discussion',
        x: 540,
        y: 395,
        subtitle: 'Active Latency Blocker',
        description: 'Ongoing technical discussion regarding Monday-morning concurrent cache timeouts.',
        refType: 'memory',
        refId: 'mem-upd-helios'
      },

      // Solutions
      {
        id: 'n-sol-singleflight',
        label: 'Singleflight + TTL Jitter',
        type: 'solution',
        x: 410,
        y: 415,
        subtitle: 'Solved Redis Stampede',
        description: 'Coalesces concurrent cache misses and cuts DB CPU load from 98% to 21%.',
        refType: 'memory',
        refId: 'mem-sol-redis'
      },
      {
        id: 'n-sol-shadow',
        label: 'Shadow Column Backfill',
        type: 'solution',
        x: 205,
        y: 270,
        subtitle: 'Zero-Downtime DB Migration',
        description: 'Batched 2,500-row PostgreSQL migration pattern avoiding table locks.',
        refType: 'memory',
        refId: 'mem-sol-backfill'
      }
    ],
    edges: [
      { source: 'n-team-infra', target: 'n-proj-atlas', label: 'OWNS' },
      { source: 'n-team-backend', target: 'n-proj-alpha', label: 'OWNS' },
      { source: 'n-team-sec', target: 'n-proj-phoenix', label: 'LEADS' },
      { source: 'n-team-ai', target: 'n-proj-helios', label: 'BUILDS' },

      { source: 'n-proj-atlas', target: 'n-dec-storage', label: 'DECIDED' },
      { source: 'n-dec-storage', target: 'n-doc-adr', label: 'DOCUMENTED_IN' },
      { source: 'n-team-infra', target: 'n-doc-adr', label: 'AUTHORED' },
      { source: 'n-proj-atlas', target: 'n-disc-q4', label: 'DISCUSSED_AT' },
      { source: 'n-disc-q4', target: 'n-dec-storage', label: 'VALIDATED' },

      { source: 'n-proj-helios', target: 'n-dec-storage', label: 'REUSES_PATTERN' },
      { source: 'n-proj-helios', target: 'n-disc-helios-burst', label: 'FACES_ISSUE' },
      { source: 'n-disc-helios-burst', target: 'n-sol-singleflight', label: 'MATCHES_SOLUTION' },

      { source: 'n-proj-alpha', target: 'n-sol-singleflight', label: 'SOLVED_WITH' },
      { source: 'n-sol-singleflight', target: 'n-doc-postmortem', label: 'RECORDED_IN' },
      { source: 'n-team-backend', target: 'n-doc-postmortem', label: 'AUTHORED' },

      { source: 'n-proj-atlas', target: 'n-sol-shadow', label: 'CREATED' },
      { source: 'n-sol-shadow', target: 'n-proj-phoenix', label: 'RECOMMENDED_FOR' },

      { source: 'n-proj-phoenix', target: 'n-dec-oauth', label: 'ENFORCES' },
      { source: 'n-dec-oauth', target: 'n-doc-phoenix', label: 'SPECIFIED_IN' },
      { source: 'n-dec-oauth', target: 'n-proj-alpha', label: 'SUPERSEDES_2024_AUTH' }
    ]
  };

  const DEMO_ACTIVITIES = [
    {
      id: 'act-demo-1',
      type: 'insight',
      title: 'Forgotten Knowledge Match: Project Alpha Redis Solution linked to Project Helios',
      detail: 'Detected structural similarity between Helios burst cache timeout and Alpha_Redis_Cache_Postmortem.pdf',
      timestamp: '2026-04-04 09:42',
      isDemo: true
    },
    {
      id: 'act-demo-2',
      type: 'document',
      title: 'Indexed Helios_Realtime_Search_Update.docx (Demo Corpus)',
      detail: 'Extracted 14 knowledge entities across AI & Search and linked to Project Helios',
      timestamp: '2026-04-03 17:15',
      isDemo: true
    },
    {
      id: 'act-demo-3',
      type: 'insight',
      title: 'Policy Conflict Flagged: 2024 Static API Keys vs 2026 OAuth 2.1 Spec',
      detail: 'Flagged contradiction between Legacy_Partner_Gateway_Guidelines.txt and Phoenix_API_Auth_Migration_Spec.docx',
      timestamp: '2026-02-20 11:30',
      isDemo: true
    },
    {
      id: 'act-demo-4',
      type: 'decision',
      title: 'Decision Preserved: Hybrid Cloud Storage (S3 Intelligent-Tiering + Cloudflare R2)',
      detail: 'Recorded from Atlas_Cloud_Storage_ADR_v2.pdf and Q4_Infra_Storage_Review_Minutes.docx',
      timestamp: '2025-11-22 15:05',
      isDemo: true
    },
    {
      id: 'act-demo-5',
      type: 'solution',
      title: 'Post-Mortem Solution Stored: Singleflight + Jittered TTL',
      detail: 'Captured Core Backend incident remediation from Project Alpha',
      timestamp: '2025-06-08 19:20',
      isDemo: true
    }
  ];

  const SUGGESTED_PROMPTS = [
    'What decision did our team make about cloud storage in the previous project?',
    'How did Project Alpha solve the Redis cache timeout issue?',
    'Are there any contradictory or outdated authentication policies?',
    'What reusable solutions exist for zero-downtime database migrations?'
  ];

  global.ECHO_DEMO_DATA = {
    documents: DEMO_DOCUMENTS,
    memoryRecords: DEMO_MEMORY_RECORDS,
    insights: DEMO_INSIGHTS,
    graph: DEMO_GRAPH,
    activities: DEMO_ACTIVITIES,
    suggestedPrompts: SUGGESTED_PROMPTS
  };
})(window);

/**
 * Real-world AI-Agent workload scenarios (works immediately out-of-the-box with zero DB setup).
 * Every number flows through the real Python solver — zero hardcoded KPIs.
 */

export const REAL_WORLD_SCENARIOS = [
  {
    id: "rag_support_rush",
    label: "RAG Support Rush (429 Trap)",
    shortDesc: "8 customer-support bots with lazy max_output_tokens=4096 causing phantom 429s despite low billing usage.",
    defaultQuota: 14000,
    defaultRpm: 60,
    defaultModel: "gpt-4o",
    recommendedTrimMaxOut: 512,
    jobs: [
      { job_id: "ticket-1041", agent_id: "support-bot-a", arrival_ms: 0, deadline_ms: 25000, requests: [{ request_id: "rag_reply_1", pre_compute_ms: 0, model_latency_ms: 2600, input_tokens: 1100, estimated_input_tokens: 1150, output_tokens: 140, max_output_tokens: 4096, cached_tokens: 650, tool_calls: 1, best_of: 1, model: "gpt-4o" }] },
      { job_id: "ticket-1042", agent_id: "support-bot-b", arrival_ms: 400, deadline_ms: 25000, requests: [{ request_id: "rag_reply_2", pre_compute_ms: 0, model_latency_ms: 3100, input_tokens: 1350, estimated_input_tokens: 1400, output_tokens: 185, max_output_tokens: 4096, cached_tokens: 720, tool_calls: 1, best_of: 1, model: "gpt-4o" }] },
      { job_id: "ticket-1043", agent_id: "support-bot-c", arrival_ms: 900, deadline_ms: 25000, requests: [{ request_id: "rag_reply_3", pre_compute_ms: 0, model_latency_ms: 2400, input_tokens: 980, estimated_input_tokens: 1020, output_tokens: 120, max_output_tokens: 4096, cached_tokens: 550, tool_calls: 1, best_of: 1, model: "gpt-4o" }] },
      { job_id: "ticket-1044", agent_id: "support-bot-d", arrival_ms: 1400, deadline_ms: 25000, requests: [{ request_id: "rag_reply_4", pre_compute_ms: 0, model_latency_ms: 3500, input_tokens: 1420, estimated_input_tokens: 1480, output_tokens: 210, max_output_tokens: 4096, cached_tokens: 800, tool_calls: 2, best_of: 1, model: "gpt-4o" }] },
      { job_id: "ticket-1045", agent_id: "support-bot-e", arrival_ms: 1900, deadline_ms: 25000, requests: [{ request_id: "rag_reply_5", pre_compute_ms: 0, model_latency_ms: 2900, input_tokens: 1050, estimated_input_tokens: 1090, output_tokens: 155, max_output_tokens: 4096, cached_tokens: 600, tool_calls: 1, best_of: 1, model: "gpt-4o" }] },
      { job_id: "ticket-1046", agent_id: "support-bot-f", arrival_ms: 2300, deadline_ms: 25000, requests: [{ request_id: "rag_reply_6", pre_compute_ms: 0, model_latency_ms: 2700, input_tokens: 1280, estimated_input_tokens: 1320, output_tokens: 165, max_output_tokens: 4096, cached_tokens: 700, tool_calls: 1, best_of: 1, model: "gpt-4o" }] },
      { job_id: "ticket-1047", agent_id: "support-bot-g", arrival_ms: 2800, deadline_ms: 25000, requests: [{ request_id: "rag_reply_7", pre_compute_ms: 0, model_latency_ms: 3200, input_tokens: 1180, estimated_input_tokens: 1220, output_tokens: 175, max_output_tokens: 4096, cached_tokens: 640, tool_calls: 1, best_of: 1, model: "gpt-4o" }] },
      { job_id: "ticket-1048", agent_id: "support-bot-h", arrival_ms: 3200, deadline_ms: 25000, requests: [{ request_id: "rag_reply_8", pre_compute_ms: 0, model_latency_ms: 2500, input_tokens: 960, estimated_input_tokens: 1000, output_tokens: 130, max_output_tokens: 4096, cached_tokens: 520, tool_calls: 1, best_of: 1, model: "gpt-4o" }] },
    ],
  },
  {
    id: "coding_pr_swarm",
    label: "PR Coding-Agent Swarm",
    shortDesc: "Multi-step autonomous coding agents (Plan → Patch → Test). Triggers upward grid scan guard automatically.",
    defaultQuota: 28000,
    defaultRpm: 80,
    defaultModel: "gpt-4o",
    recommendedTrimMaxOut: 1536,
    jobs: [
      {
        job_id: "pr-auth-fix",
        agent_id: "coder-01",
        arrival_ms: 0,
        deadline_ms: 45000,
        requests: [
          { request_id: "auth_plan", pre_compute_ms: 800, model_latency_ms: 3200, input_tokens: 2400, estimated_input_tokens: 2500, output_tokens: 420, max_output_tokens: 4096, cached_tokens: 900, tool_calls: 2, best_of: 1, model: "gpt-4o" },
          { request_id: "auth_patch", pre_compute_ms: 1500, model_latency_ms: 4500, input_tokens: 4200, estimated_input_tokens: 4350, output_tokens: 780, max_output_tokens: 4096, cached_tokens: 1800, tool_calls: 3, best_of: 1, model: "gpt-4o" },
          { request_id: "auth_verify", pre_compute_ms: 2200, model_latency_ms: 2100, input_tokens: 3100, estimated_input_tokens: 3200, output_tokens: 240, max_output_tokens: 2048, cached_tokens: 1400, tool_calls: 1, best_of: 1, model: "gpt-4o" },
        ],
      },
      {
        job_id: "pr-billing-api",
        agent_id: "coder-02",
        arrival_ms: 1200,
        deadline_ms: 45000,
        requests: [
          { request_id: "bill_plan", pre_compute_ms: 600, model_latency_ms: 3600, input_tokens: 2900, estimated_input_tokens: 3000, output_tokens: 510, max_output_tokens: 4096, cached_tokens: 1000, tool_calls: 2, best_of: 1, model: "gpt-4o" },
          { request_id: "bill_patch", pre_compute_ms: 1800, model_latency_ms: 4900, input_tokens: 5100, estimated_input_tokens: 5300, output_tokens: 920, max_output_tokens: 4096, cached_tokens: 2100, tool_calls: 4, best_of: 1, model: "gpt-4o" },
        ],
      },
      {
        job_id: "pr-search-idx",
        agent_id: "coder-03",
        arrival_ms: 2000,
        deadline_ms: 45000,
        requests: [
          { request_id: "srch_plan", pre_compute_ms: 900, model_latency_ms: 2800, input_tokens: 1900, estimated_input_tokens: 1980, output_tokens: 360, max_output_tokens: 4096, cached_tokens: 700, tool_calls: 2, best_of: 1, model: "gpt-4o" },
          { request_id: "srch_patch", pre_compute_ms: 1400, model_latency_ms: 3900, input_tokens: 3700, estimated_input_tokens: 3820, output_tokens: 640, max_output_tokens: 4096, cached_tokens: 1500, tool_calls: 3, best_of: 1, model: "gpt-4o" },
        ],
      },
      {
        job_id: "pr-ui-table",
        agent_id: "coder-04",
        arrival_ms: 3000,
        deadline_ms: 45000,
        requests: [
          { request_id: "ui_plan", pre_compute_ms: 500, model_latency_ms: 2400, input_tokens: 1600, estimated_input_tokens: 1680, output_tokens: 290, max_output_tokens: 2048, cached_tokens: 600, tool_calls: 1, best_of: 1, model: "gpt-4o" },
          { request_id: "ui_patch", pre_compute_ms: 1200, model_latency_ms: 3300, input_tokens: 2800, estimated_input_tokens: 2900, output_tokens: 580, max_output_tokens: 2048, cached_tokens: 1100, tool_calls: 2, best_of: 1, model: "gpt-4o" },
        ],
      },
    ],
  },
  {
    id: "runaway_agent_sla",
    label: "Runaway Loop (SLA Break)",
    shortDesc: "One stuck 90s reasoning call breaks a 60s SLA no matter how many agents you spin up (structural INFEASIBLE).",
    defaultQuota: 50000,
    defaultRpm: 100,
    defaultModel: "o3-mini",
    recommendedTrimMaxOut: 1024,
    jobs: [
      { job_id: "stuck-deep-think", agent_id: "reasoner-01", arrival_ms: 0, deadline_ms: 60000, requests: [{ request_id: "think_loop", pre_compute_ms: 0, model_latency_ms: 90000, input_tokens: 4500, estimated_input_tokens: 4650, output_tokens: 3200, max_output_tokens: 8192, cached_tokens: 0, tool_calls: 6, best_of: 1, model: "o3-mini" }] },
      { job_id: "fast-triage-02", agent_id: "triage-02", arrival_ms: 0, deadline_ms: 60000, requests: [{ request_id: "triage_a", pre_compute_ms: 0, model_latency_ms: 20000, input_tokens: 800, estimated_input_tokens: 850, output_tokens: 180, max_output_tokens: 1024, cached_tokens: 0, tool_calls: 1, best_of: 1, model: "o3-mini" }] },
      { job_id: "fast-triage-03", agent_id: "triage-03", arrival_ms: 0, deadline_ms: 60000, requests: [{ request_id: "triage_b", pre_compute_ms: 0, model_latency_ms: 20000, input_tokens: 900, estimated_input_tokens: 950, output_tokens: 190, max_output_tokens: 1024, cached_tokens: 0, tool_calls: 1, best_of: 1, model: "o3-mini" }] },
    ],
  },
];

CREATE TABLE IF NOT EXISTS epics (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  master_feature_branch VARCHAR(255) NOT NULL,
  target_base_branch VARCHAR(255) DEFAULT 'develop',
  status ENUM('active','complete','paused') DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS phases (
  id INT AUTO_INCREMENT PRIMARY KEY,
  epic_id INT NULL,
  depends_on_phase_id INT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  status ENUM('draft','queued','active','paused','complete','failed') DEFAULT 'draft',
  phase_branch VARCHAR(255),
  main_branch VARCHAR(255) DEFAULT 'main',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  started_at TIMESTAMP NULL,
  completed_at TIMESTAMP NULL,
  FOREIGN KEY (epic_id) REFERENCES epics(id) ON DELETE SET NULL,
  FOREIGN KEY (depends_on_phase_id) REFERENCES phases(id) ON DELETE SET NULL
);

ALTER TABLE phases ADD COLUMN epic_id INT NULL;
ALTER TABLE phases ADD COLUMN depends_on_phase_id INT NULL;
ALTER TABLE phases MODIFY COLUMN status ENUM('draft','queued','active','paused','complete','failed') DEFAULT 'draft';

CREATE TABLE IF NOT EXISTS tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  phase_id INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  jules_notes TEXT,
  mode ENUM('ai_assisted','manual') DEFAULT 'ai_assisted',
  status ENUM('queued','running','waiting_answer','pr_open','merged','failed','skipped','unreviewed') DEFAULT 'queued',
  depends_on JSON COMMENT 'Array of task IDs this task waits for',
  sort_order INT DEFAULT 0,
  jules_session_id VARCHAR(255),
  jules_launched_at TIMESTAMP NULL,
  pr_url VARCHAR(500),
  pr_number INT,
  last_activity_id VARCHAR(255) COMMENT 'Last Jules activity we responded to',
  retry_count INT DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE
);

ALTER TABLE tasks ADD COLUMN last_reviewed_sha VARCHAR(64) NULL;
ALTER TABLE tasks ADD COLUMN last_review_verdict TEXT NULL;
ALTER TABLE tasks ADD COLUMN last_review_feedback TEXT NULL;
ALTER TABLE tasks ADD COLUMN jules_launched_at TIMESTAMP NULL;
ALTER TABLE tasks ADD COLUMN pr_revision_count INT DEFAULT 0;
ALTER TABLE tasks ADD COLUMN nudge_sent TINYINT(1) DEFAULT 0;
ALTER TABLE tasks ADD COLUMN escalated TINYINT(1) DEFAULT 0;

CREATE TABLE IF NOT EXISTS qa_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  task_id INT NOT NULL,
  jules_question TEXT NOT NULL,
  answer TEXT NOT NULL,
  answered_by ENUM('gemini','deepseek','telegram','system') NOT NULL,
  confidence_score FLOAT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS telegram_pending (
  id INT AUTO_INCREMENT PRIMARY KEY,
  task_id INT NOT NULL,
  jules_question TEXT NOT NULL,
  telegram_message_id BIGINT NOT NULL,
  reminder_count INT DEFAULT 0,
  last_reminder_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  resolved BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

ALTER TABLE tasks ADD COLUMN last_reviewed_sha VARCHAR(64) COMMENT 'PR head SHA the AI diff review was last computed for';
ALTER TABLE tasks ADD COLUMN last_review_verdict TEXT COMMENT 'Cached JSON aggregate of the AI diff review for last_reviewed_sha';
ALTER TABLE tasks ADD COLUMN pr_revision_count INT DEFAULT 0 COMMENT 'Auto revision requests sent to Jules for the current PR';
ALTER TABLE tasks ADD COLUMN nudge_sent BOOLEAN DEFAULT FALSE COMMENT 'Whether the 20-45min in-progress nudge has already been sent';
ALTER TABLE tasks ADD COLUMN escalated BOOLEAN DEFAULT FALSE COMMENT 'True once the auto-revision cap is reached and a human needs to take over';

CREATE TABLE IF NOT EXISTS repository_runner_configs (
  repository_id VARCHAR(191) PRIMARY KEY,
  enabled_runners JSON NOT NULL,
  default_runner VARCHAR(64) NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  task_ref VARCHAR(255) NOT NULL,
  repository_id VARCHAR(191) NOT NULL,
  attempt INT NOT NULL DEFAULT 1,
  parent_run_id BIGINT NULL,
  runner_id VARCHAR(64) NOT NULL,
  runner_version VARCHAR(128) NULL,
  runner_selection_source ENUM('manual_override','repo_default','routing_policy','fallback') NOT NULL,
  status ENUM('created','queued','running','verifying','review_ready','blocked','needs_input','failed','cancelled','interrupted') NOT NULL DEFAULT 'created',
  task_contract JSON NOT NULL,
  base_commit VARCHAR(64) NOT NULL,
  result_commit VARCHAR(64) NULL,
  patch_digest VARCHAR(128) NULL,
  patch_text MEDIUMTEXT NULL,
  changed_files JSON NULL,
  cost_usd DECIMAL(12,6) NULL,
  usage_json JSON NULL,
  follow_up_context JSON NULL,
  routing_policy_version INT NULL,
  routing_reason TEXT NULL,
  routing_recommendation VARCHAR(64) NULL,
  review_rework_count INT DEFAULT 0,
  terminal_reason VARCHAR(255) NULL,
  failure_category VARCHAR(64) NULL,
  outcome_summary TEXT NULL,
  question TEXT NULL,
  launch_key VARCHAR(255) NULL,
  claimed_by VARCHAR(255) NULL,
  claim_token VARCHAR(64) NULL,
  verification_token VARCHAR(64) NULL,
  heartbeat_at TIMESTAMP NULL,
  lease_expires_at TIMESTAMP NULL,
  cancel_requested_at TIMESTAMP NULL,
  reconciled_by VARCHAR(255) NULL,
  reconciled_at TIMESTAMP NULL,
  reconciliation_note TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  queued_at TIMESTAMP NULL,
  started_at TIMESTAMP NULL,
  verifying_at TIMESTAMP NULL,
  completed_at TIMESTAMP NULL,
  UNIQUE KEY uq_agent_runs_repo_task_attempt (repository_id, task_ref, attempt),
  UNIQUE KEY uq_agent_runs_launch_key (launch_key),
  INDEX idx_agent_runs_repo_status (repository_id, status),
  INDEX idx_agent_runs_status (status)
);

CREATE TABLE IF NOT EXISTS agent_run_events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  seq INT NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  payload JSON NULL,
  dedupe_key VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_agent_run_events_seq (run_id, seq),
  UNIQUE KEY uq_agent_run_events_dedupe (run_id, dedupe_key),
  INDEX idx_agent_run_events_run (run_id, seq),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agent_review_approvals (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  actor VARCHAR(255) NOT NULL,
  candidate_revision VARCHAR(64) NULL,
  candidate_patch_digest VARCHAR(128) NULL,
  approved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  invalidated_at TIMESTAMP NULL,
  invalidation_reason VARCHAR(255) NULL,
  INDEX idx_agent_review_approvals_run (run_id),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS repository_policies (
  repository_id VARCHAR(191) PRIMARY KEY,
  allowed_base_branches JSON NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS planning_epics (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  repository_id VARCHAR(191) NOT NULL,
  title VARCHAR(500) NOT NULL,
  description TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'open',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_planning_epics_repo (repository_id)
);

CREATE TABLE IF NOT EXISTS planning_items (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  epic_id BIGINT NOT NULL,
  repository_id VARCHAR(191) NOT NULL,
  type VARCHAR(32) NOT NULL DEFAULT 'task',
  title VARCHAR(500) NOT NULL,
  description TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'planned',
  issue_mode VARCHAR(32) NOT NULL DEFAULT 'internal',
  issue_reference VARCHAR(255) NULL,
  issue_url VARCHAR(500) NULL,
  issue_snapshot JSON NULL,
  task_reference VARCHAR(255) NULL,
  acceptance_criteria JSON NULL,
  approved_scope JSON NULL,
  check_profile JSON NULL,
  base_commit VARCHAR(64) NULL,
  instructions TEXT NULL,
  current_run_id BIGINT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_planning_items_repo (repository_id),
  INDEX idx_planning_items_epic (epic_id),
  FOREIGN KEY (epic_id) REFERENCES planning_epics(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS planning_dependencies (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  item_id BIGINT NOT NULL,
  depends_on_item_id BIGINT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_planning_dep (item_id, depends_on_item_id),
  FOREIGN KEY (item_id) REFERENCES planning_items(id) ON DELETE CASCADE,
  FOREIGN KEY (depends_on_item_id) REFERENCES planning_items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS repository_routing_policies (
  repository_id VARCHAR(191) PRIMARY KEY,
  mode VARCHAR(32) NOT NULL DEFAULT 'off',
  policy JSON NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE agent_runs ADD COLUMN routing_policy_version INT NULL;
ALTER TABLE agent_runs ADD COLUMN routing_reason TEXT NULL;
ALTER TABLE agent_runs ADD COLUMN routing_recommendation VARCHAR(64) NULL;
ALTER TABLE agent_runs ADD COLUMN claim_token VARCHAR(64) NULL;
ALTER TABLE agent_runs ADD COLUMN verification_token VARCHAR(64) NULL;
ALTER TABLE agent_runs ADD COLUMN review_rework_count INT DEFAULT 0;
ALTER TABLE agent_runs MODIFY COLUMN runner_selection_source ENUM('manual_override','repo_default','routing_policy','fallback') NOT NULL;
ALTER TABLE agent_runs ADD COLUMN failure_category VARCHAR(64) NULL;
ALTER TABLE agent_runs ADD COLUMN usage_json JSON NULL;

CREATE TABLE IF NOT EXISTS agent_publications (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  repository_id VARCHAR(191) NOT NULL,
  head_branch VARCHAR(255) NOT NULL,
  base_branch VARCHAR(255) NOT NULL,
  title VARCHAR(500) NOT NULL,
  body TEXT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  pr_number INT NULL,
  pr_url VARCHAR(500) NULL,
  head_sha VARCHAR(64) NULL,
  candidate_revision VARCHAR(64) NULL,
  candidate_patch_digest VARCHAR(128) NULL,
  approved_by VARCHAR(255) NULL,
  published_by VARCHAR(255) NULL,
  last_error TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_agent_publications_run_head (run_id, head_branch),
  INDEX idx_agent_publications_run (run_id),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agent_check_results (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  check_key VARCHAR(191) NOT NULL,
  required TINYINT(1) DEFAULT 1,
  status ENUM('passed','failed','error','skipped') NOT NULL,
  exit_code INT NULL,
  log_excerpt TEXT NULL,
  duration_ms INT NULL,
  candidate_revision VARCHAR(64) NULL,
  candidate_patch_digest VARCHAR(128) NULL,
  definition_digest VARCHAR(128) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_agent_check_results_run (run_id),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
);
ALTER TABLE agent_check_results ADD COLUMN definition_digest VARCHAR(128) NULL;

CREATE TABLE IF NOT EXISTS agent_repository_memory (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  repository_id VARCHAR(191) NOT NULL,
  kind ENUM('convention','pitfall') NOT NULL DEFAULT 'convention',
  content TEXT NOT NULL,
  content_hash VARCHAR(64) NOT NULL,
  source_run_id BIGINT NULL,
  source_task_ref VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_agent_repository_memory_hash (repository_id, content_hash),
  INDEX idx_agent_repository_memory_repo (repository_id, updated_at)
);

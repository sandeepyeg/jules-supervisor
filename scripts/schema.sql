-- Jules Supervisor Production Database DDL Schema (MySQL / MariaDB / PostgreSQL Compatible)

CREATE TABLE IF NOT EXISTS epics (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  goal TEXT,
  master_feature_branch VARCHAR(255) NOT NULL,
  target_base_branch VARCHAR(255) DEFAULT 'develop',
  status VARCHAR(50) DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS phases (
  id INT AUTO_INCREMENT PRIMARY KEY,
  epic_id INT,
  phase_number INT DEFAULT 1,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  phase_branch VARCHAR(255) NOT NULL,
  status VARCHAR(50) DEFAULT 'draft',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (epic_id) REFERENCES epics(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  phase_id INT NOT NULL,
  task_number INT DEFAULT 1,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  jules_notes TEXT,
  status VARCHAR(50) DEFAULT 'queued',
  jules_session_id VARCHAR(255),
  pr_number INT,
  pr_url VARCHAR(512),
  pr_revision_count INT DEFAULT 0,
  last_review_feedback TEXT,
  depends_on JSON,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS qa_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  task_id INT,
  action VARCHAR(255) NOT NULL,
  details TEXT,
  source VARCHAR(50) DEFAULT 'system',
  activity_id VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telegram_pending (
  id INT AUTO_INCREMENT PRIMARY KEY,
  task_id INT NOT NULL,
  telegram_message_id INT NOT NULL,
  activity_id VARCHAR(255),
  question_text TEXT,
  reminder_count INT DEFAULT 0,
  last_reminder_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  resolved TINYINT(1) DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE INDEX idx_phases_epic_id ON phases(epic_id);
CREATE INDEX idx_tasks_phase_id ON tasks(phase_id);
CREATE INDEX idx_tasks_status ON tasks(status);
CREATE INDEX idx_tasks_session ON tasks(jules_session_id);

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
  parent_run_id BIGINT,
  runner_id VARCHAR(64) NOT NULL,
  runner_version VARCHAR(128),
  runner_selection_source VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'created',
  task_contract JSON NOT NULL,
  base_commit VARCHAR(64) NOT NULL,
  result_commit VARCHAR(64),
  patch_digest VARCHAR(128),
  patch_text TEXT,
  changed_files JSON,
  cost_usd DECIMAL(12,6),
  follow_up_context JSON,
  routing_policy_version INT,
  routing_reason TEXT,
  routing_recommendation VARCHAR(64),
  review_rework_count INT DEFAULT 0,
  terminal_reason VARCHAR(255),
  outcome_summary TEXT,
  question TEXT,
  launch_key VARCHAR(255),
  claimed_by VARCHAR(255),
  heartbeat_at TIMESTAMP NULL,
  lease_expires_at TIMESTAMP NULL,
  cancel_requested_at TIMESTAMP NULL,
  reconciled_by VARCHAR(255),
  reconciled_at TIMESTAMP NULL,
  reconciliation_note TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  queued_at TIMESTAMP NULL,
  started_at TIMESTAMP NULL,
  verifying_at TIMESTAMP NULL,
  completed_at TIMESTAMP NULL,
  UNIQUE (repository_id, task_ref, attempt),
  UNIQUE (launch_key)
);

CREATE INDEX idx_agent_runs_repo_status ON agent_runs(repository_id, status);

CREATE TABLE IF NOT EXISTS agent_run_events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  seq INT NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  payload JSON,
  dedupe_key VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (run_id, seq),
  UNIQUE (run_id, dedupe_key),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agent_review_approvals (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  actor VARCHAR(255) NOT NULL,
  candidate_revision VARCHAR(64),
  candidate_patch_digest VARCHAR(128),
  approved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  invalidated_at TIMESTAMP NULL,
  invalidation_reason VARCHAR(255),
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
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
  issue_reference VARCHAR(255),
  issue_url VARCHAR(500),
  issue_snapshot JSON,
  task_reference VARCHAR(255),
  acceptance_criteria JSON,
  approved_scope JSON,
  check_profile JSON,
  base_commit VARCHAR(64),
  instructions TEXT,
  current_run_id BIGINT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (epic_id) REFERENCES planning_epics(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS planning_dependencies (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  item_id BIGINT NOT NULL,
  depends_on_item_id BIGINT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (item_id, depends_on_item_id),
  FOREIGN KEY (item_id) REFERENCES planning_items(id) ON DELETE CASCADE,
  FOREIGN KEY (depends_on_item_id) REFERENCES planning_items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS repository_routing_policies (
  repository_id VARCHAR(191) PRIMARY KEY,
  mode VARCHAR(32) NOT NULL DEFAULT 'off',
  policy JSON NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS agent_publications (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  repository_id VARCHAR(191) NOT NULL,
  head_branch VARCHAR(255) NOT NULL,
  base_branch VARCHAR(255) NOT NULL,
  title VARCHAR(500) NOT NULL,
  body TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  pr_number INT,
  pr_url VARCHAR(500),
  head_sha VARCHAR(64),
  candidate_revision VARCHAR(64),
  candidate_patch_digest VARCHAR(128),
  approved_by VARCHAR(255),
  published_by VARCHAR(255),
  last_error TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (run_id, head_branch),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agent_check_results (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  check_key VARCHAR(191) NOT NULL,
  required TINYINT(1) DEFAULT 1,
  status VARCHAR(32) NOT NULL,
  exit_code INT,
  log_excerpt TEXT,
  duration_ms INT,
  candidate_revision VARCHAR(64),
  candidate_patch_digest VARCHAR(128),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
);

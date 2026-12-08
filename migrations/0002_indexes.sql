-- AARVI LIVE Migration 0002: Performance & Idempotency Indexes
-- Optimizes D1 rows-read consumption, cursor pagination, and composite lookups.

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_idempotency
  ON messages(conversation_id, sender_id, client_message_id);

CREATE INDEX IF NOT EXISTS idx_messages_conv_seq
  ON messages(conversation_id, seq DESC);

CREATE INDEX IF NOT EXISTS idx_messages_created_at
  ON messages(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conv_members_user_active
  ON conversation_members(user_id, is_archived, hidden_at);

CREATE INDEX IF NOT EXISTS idx_conversations_last_msg
  ON conversations(last_message_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_username_lower
  ON users(LOWER(username));

CREATE INDEX IF NOT EXISTS idx_users_status_online
  ON users(status, is_online);

CREATE INDEX IF NOT EXISTS idx_sessions_user_active
  ON user_sessions(user_id, revoked_at, expires_at);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications(user_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_calls_participants
  ON calls(caller_id, callee_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_group_members_status
  ON group_members(group_id, status);

CREATE INDEX IF NOT EXISTS idx_message_receipts_msg
  ON message_receipts(message_id, status);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON audit_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reports_status
  ON user_reports(status, created_at DESC);

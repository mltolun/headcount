-- Operations are granted to one agent for one event, not to the whole connected tool.
CREATE TABLE IF NOT EXISTS product_event_agent_operations (
  source_id TEXT NOT NULL,
  type TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  operation_name TEXT NOT NULL,
  PRIMARY KEY (source_id, type, agent_id, operation_name),
  FOREIGN KEY (source_id, type, agent_id)
    REFERENCES product_event_agents(source_id, type, agent_id) ON DELETE CASCADE,
  FOREIGN KEY (source_id, operation_name)
    REFERENCES product_operations(source_id, name) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_event_operation ON product_event_agent_operations(source_id, type, agent_id);

-- Preserve today's access for existing acting assignments; new assignments save only what the owner selects.
INSERT OR IGNORE INTO product_event_agent_operations (source_id, type, agent_id, operation_name)
SELECT ea.source_id, ea.type, ea.agent_id, o.name
FROM product_event_agents ea
JOIN product_operations o ON o.source_id = ea.source_id AND o.enabled = 1
WHERE ea.acts = 1;

-- Active team names must stay unique even when two requests check availability at the same time.
CREATE TRIGGER IF NOT EXISTS agents_active_team_name_insert
BEFORE INSERT ON agents
WHEN NEW.added = 1 AND NEW.archived_at IS NULL
  AND EXISTS (
    SELECT 1 FROM agents a
    WHERE a.added = 1 AND a.archived_at IS NULL AND lower(a.name) = lower(NEW.name)
  )
BEGIN
  SELECT RAISE(ABORT, 'agent name taken');
END;

CREATE TRIGGER IF NOT EXISTS agents_active_team_name_update
BEFORE UPDATE OF name, added, archived_at ON agents
WHEN (NEW.name != OLD.name OR NEW.added != OLD.added OR NEW.archived_at IS NOT OLD.archived_at)
  AND NEW.added = 1 AND NEW.archived_at IS NULL
  AND EXISTS (
    SELECT 1 FROM agents a
    WHERE a.id != NEW.id AND a.added = 1 AND a.archived_at IS NULL AND lower(a.name) = lower(NEW.name)
  )
BEGIN
  SELECT RAISE(ABORT, 'agent name taken');
END;

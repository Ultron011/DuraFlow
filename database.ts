import { Database } from "bun:sqlite";

// Initialize a local SQLite file database.
// This file will act as our resilient, disk-persisted state registry.
const db = new Database("duraflow.db");

export interface WorkflowRecord {
  id: string;
  name: string;
  status: "RUNNING" | "COMPLETED" | "FAILED" | "SUSPENDED";
  created_at: string;
  updated_at: string;
}

export interface WorkflowEvent {
  id: number;
  workflow_id: string;
  step_name: string;
  status: "COMPLETED" | "FAILED";
  result: string | null; // Stored as a serialized JSON string
  error: string | null;
  timestamp: string;
}

/**
 * Initializes the database tables if they do not exist.
 * We use WAL (Write-Ahead Logging) mode in SQLite for fast concurrent writes.
 */
export function initDatabase() {
  db.run("PRAGMA journal_mode = WAL;");

  // Create workflows table
  db.run(`
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Create events table (the audit log of completed steps)
  db.run(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workflow_id TEXT NOT NULL,
      step_name TEXT NOT NULL,
      status TEXT NOT NULL,
      result TEXT,
      error TEXT,
      timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(workflow_id) REFERENCES workflows(id),
      UNIQUE(workflow_id, step_name) -- Composite unique constraint
    );
  `);
}

/**
 * Starts a new workflow record in the database.
 */
export function startWorkflow(id: string, name: string) {
  const query = db.prepare(`
    INSERT INTO workflows (id, name, status)
    VALUES ($id, $name, 'RUNNING')
  `);
  query.run({ $id: id, $name: name });
}

/**
 * Logs a completed or failed workflow step (activity) event.
 * If the step was already logged (due to duplicate workers), the UNIQUE constraint will throw,
 * providing system-level safety against duplicate side-effects.
 */
export function logEvent(
  workflowId: string,
  stepName: string,
  status: "COMPLETED" | "FAILED",
  result?: any,
  error?: string
) {
  const query = db.prepare(`
    INSERT INTO events (workflow_id, step_name, status, result, error)
    VALUES ($workflowId, $stepName, $status, $result, $error)   
    ON CONFLICT(workflow_id, step_name) DO UPDATE SET
        status = excluded.status,
        result = excluded.result,
        error = excluded.error,
        timestamp = CURRENT_TIMESTAMP;
  `);

  query.run({
    $workflowId: workflowId,
    $stepName: stepName,
    $status: status,
    $result: result !== undefined ? JSON.stringify(result) : null,
    $error: error || null,
  });
}

/**
 * Updates the overall workflow execution state.
 */
export function updateWorkflowStatus(
  workflowId: string,
  status: WorkflowRecord["status"]
) {
  const query = db.prepare(`
    UPDATE workflows 
    SET status = $status, updated_at = CURRENT_TIMESTAMP
    WHERE id = $workflowId
  `);
  query.run({ $workflowId: workflowId, $status: status });
}

/**
 * Loads the complete event logs of a specific workflow in chronological order.
 * This is what our engine will read to perform its deterministic replay!
 */
export function getWorkflowHistory(workflowId: string): WorkflowEvent[] {
  const query = db.prepare(`
    SELECT * FROM events 
    WHERE workflow_id = $workflowId
    ORDER BY id ASC
  `);
  return query.all({ $workflowId: workflowId }) as WorkflowEvent[];
}

/**
 * Fetches a single workflow state record from the database.
 */
export function getWorkflow(workflowId: string): WorkflowRecord | null {
  const query = db.prepare("SELECT * FROM workflows WHERE id = $workflowId");
  return query.get({ $workflowId: workflowId }) as WorkflowRecord | null;
}

/**
 * Signals a suspended workflow by logging the signal event 
 * and setting its status back to RUNNING.
 */
export function signalWorkflow(workflowId: string, signalName: string, payload: any) {
  logEvent(workflowId, signalName, "COMPLETED", payload);
  updateWorkflowStatus(workflowId, "RUNNING");
}
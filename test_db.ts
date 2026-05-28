import {
    initDatabase,
    startWorkflow,
    logEvent,
    updateWorkflowStatus,
    getWorkflow,
    getWorkflowHistory
} from './database';

initDatabase();
console.log("✅ SQLite Database initialized successfully.");

const testWorkflowId = `wf-${Math.random().toString(36).substr(2, 9)}`;
console.log(`\nStarting mock workflow: [${testWorkflowId}]`);

startWorkflow(testWorkflowId, "test_resilient_workflow");
let wf = getWorkflow(testWorkflowId);
console.log("Database Workflow Status:", wf?.status); // Expected: RUNNING

console.log("\nLogging step completions...");
logEvent(testWorkflowId, "fetch_github_api", "COMPLETED", { repo_count: 42 });
logEvent(testWorkflowId, "llm_generate_summary", "COMPLETED", { summary: "Antigravity is cool" });

const history = getWorkflowHistory(testWorkflowId);
console.log(`\nRetrieved ${history.length} events from persistent log:`);
for (const event of history) {
  console.log(`- Step [${event.step_name}] status: ${event.status}`);
  if (event.result) {
    console.log(`  Data:`, JSON.parse(event.result));
  }
}

updateWorkflowStatus(testWorkflowId, 'COMPLETED');
wf = getWorkflow(testWorkflowId);
console.log("\nFinal Database Workflow Status:", wf?.status); // Expected: COMPLETED
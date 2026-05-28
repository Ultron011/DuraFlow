import { initDatabase, startWorkflow } from "./database";
import { executeWorkflow, WorkflowContext } from "./orchestrator";

initDatabase();

let mockApiCallAttempts = 0;

async function flakyOpenAIService(prompt: string) {
    mockApiCallAttempts++;

    if (mockApiCallAttempts < 4) {
        throw new Error(`Rate Limit Exceeded (HTTP 429). OpenAI is overloaded! (Attempt ${mockApiCallAttempts})`);
    }

    return {
        completion: `Processed prompt: "${prompt}" successfully!`,
        model: "gpt-4o-mini",
        tokens_used: 137    
    }
}

function* resilientAiWorkflow(ctx: WorkflowContext, prompt: string): Generator<any, any, any> {
    const aiResult = yield ctx.executeActivity(
        "flaky_api_call",
        flakyOpenAIService,
        prompt
    );
    return aiResult;
}

async function main() {
    const workflowId = `wf-backoff-${Math.random().toString(36).substr(2, 9)}`;
    startWorkflow(workflowId, "resilient_ai_workflow");

    console.log("=========================================");
    console.log("⏳ STARTING FLAKY API RUN (Needs to succeed on 4th attempt)");
    console.log("=========================================");

    const startTime = Date.now();
    const result = await executeWorkflow(workflowId, resilientAiWorkflow, "Analyze production logs");
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log("=========================================");
    console.log(`🏆 Workflow Complete in ${duration}s!`);
    console.log("API Return Payload:", JSON.stringify(result, null, 2));
}

main().catch(console.error);
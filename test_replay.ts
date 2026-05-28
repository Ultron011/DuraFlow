import { initDatabase, startWorkflow, getWorkflow } from "./database";
import { executeWorkflow, WorkflowContext } from "./orchestrator";

initDatabase();

async function fetchUserData(userId: number) {
    return { id: userId, name: 'Sk', role: 'AI Software Engineer' };
}

async function generateGreeting(name: string) {
    return `Hello, ${name}! Welcome to first-principles systems engineering.`;
}

async function sendNotification(message: string) {
    return { delivered: true, sent_at: new Date().toISOString() };
}

function* userOnboardingWorkflow(ctx: WorkflowContext, userId: number, shouldCrashStep2: boolean): Generator<any, any, any> {
    const user = yield ctx.executeActivity('fetch_user_data', fetchUserData, userId);

    const greetingActivity = async (name: string) => {
        if (shouldCrashStep2) {
            throw new Error("🚨 BOOM! Simulated Server Crash during Step 2.");
        }
        return await generateGreeting(name);
    };

    const greeting = yield ctx.executeActivity("generate_greeting", greetingActivity, user.name);

    const notification = yield ctx.executeActivity("send_notification", sendNotification, greeting);

    return { user, greeting, notification };
}

async function main() {
    const workflowId = `wf-onboard-${Math.random().toString(36).substr(2, 9)}`;
    startWorkflow(workflowId, "user_onboarding_workflow");

    console.log("=========================================");
    console.log("🔥 RUN 1: Simulated Workflow Execution that crashes at Step 2");
    console.log("=========================================");

    try {
        await executeWorkflow(workflowId, userOnboardingWorkflow, 42, true);
    } catch (err: any) {
        console.log(`\n⚠️ Caught Expected Crash: ${err.message}`);
    }

    let wf = getWorkflow(workflowId);
    console.log(`Current SQLite Workflow Status: [${wf?.status}]`);

    console.log("\n=========================================");
    console.log("🔄 RUN 2: Recovery / Resume Run (Fixing the crash)");
    console.log("=========================================");

    const result  = await executeWorkflow(workflowId, userOnboardingWorkflow, 42, false);

    console.log("\n=========================================");
    console.log("🏆 Recovery Successful! Final Output Details:");
    console.log(JSON.stringify(result, null, 2));
}

main().catch(console.error);
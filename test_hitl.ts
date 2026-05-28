import { initDatabase, startWorkflow, getWorkflow, signalWorkflow } from "./database";
import { executeWorkflow, WorkflowContext } from "./orchestrator";

initDatabase();

async function draftBlogArticle(topic: string) {
  console.log(`[Worker] Drafting post on topic: "${topic}"...`);
  return {
    title: `Durable Architectures in Bun`,
    body: `Why first-principles systems design is better than vibe coding. Topic: ${topic}.`,
    word_count: 320,
  };
}

async function publishArticle(draft: any, approvedBy: string) {
  console.log(`[Worker] Publishing article to blog portal...`);
  return {
    published: true,
    url: `https://techblog.com/resilient-bun-architectures`,
    authorized_by: approvedBy,
    timestamp: new Date().toISOString()
  };
}

function* hitlBlogWorkflow(ctx: WorkflowContext, topic: string): Generator<any, any, any> {
    const draft = yield ctx.executeActivity("draft_blog_article", draftBlogArticle, topic);

    console.log(`\n📢 Draft generated. Title: "${draft.title}". Requesting approval...`);
    const approval = yield ctx.waitForSignal("manager_approval"); 
      
    if (!approval.approved) {
        throw new Error(`Draft rejected by manager: ${approval.reviewer}`);
    }

    const publication = yield ctx.executeActivity(
        "publish_article",
        publishArticle,
        draft,
        approval.reviewer
    );

    return { draft, approval, publication };
}

async function main() {
    const workflowId = `wf-hitl-${Math.random().toString(36).substr(2, 9)}`;
    startWorkflow(workflowId, "hitl_blog_workflow");

    console.log("=========================================");
    console.log("🔥 RUN 1: Trigger Workflow & Draft Post");
    console.log("=========================================");
    
    const statusRun1 = await executeWorkflow(workflowId, hitlBlogWorkflow, "Systems Resiliency");
    console.log("\nRun 1 Return State:", JSON.stringify(statusRun1, null, 2)); 

    let wf = getWorkflow(workflowId);
    console.log(`\nSQLite Database Workflow Status: [${wf?.status}]`);

    console.log("\n[Simulator] Simulating a human reviewer looking at the draft on Slack...");
    await new Promise((resolve) => setTimeout(resolve, 1500));

    console.log("\n[Simulator] Manager clicked 'APPROVE' on Slack! Signaling workflow database...");
    signalWorkflow(workflowId, "manager_approval", { approved: true, reviewer: "Sk (Senior Mentor)" });

    wf = getWorkflow(workflowId);
    console.log(`SQLite Database Workflow Status: [${wf?.status}]`);

    console.log("\n=========================================");
    console.log("🔄 RUN 2: Resume / Recovery Run");
    console.log("=========================================");

    const finalResult = await executeWorkflow(workflowId, hitlBlogWorkflow, "Systems Resiliency");
    console.log("\n=========================================");
    console.log("🏆 Workflow Finished! Final Resilient Payload:");
    console.log(JSON.stringify(finalResult, null, 2));
}

main().catch(console.error);
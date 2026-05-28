import {
    getWorkflowHistory,
    logEvent,
    updateWorkflowStatus,
    type WorkflowEvent
} from './database'
    
type ActivityFunc = (...args: any[]) => Promise<any> | any;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class WorkflowSuspendedError extends Error {
    public readonly signalName: string;
    constructor(signalName: string) {
        super(`Workflow suspended waiting for signal: ${signalName}`);
        this.signalName = signalName;
        Object.setPrototypeOf(this, WorkflowSuspendedError.prototype);
    }
}

interface RetryPolicy {
    maxAttempts: number;
    initialIntevalMs: number;
    backoffCoefficient: number;
    maxIntervalMs: number;
}

const DEFAULT_RETRY_POLICY: RetryPolicy = {
    maxAttempts: 4,
    initialIntevalMs: 500,
    backoffCoefficient: 2,
    maxIntervalMs: 5000,
};

export class WorkflowContext {
    public readonly workflowId: string;
    private history: WorkflowEvent[];
    private cursor = 0;

    constructor(workflowId: string) {
        this.workflowId = workflowId;
        this.history = getWorkflowHistory(workflowId);
    }

    public async waitForSignal(signalName: string): Promise<any> {
        const historicalEvent = this.history[this.cursor];

        if (historicalEvent) {
            if (historicalEvent.step_name !== signalName) {
                throw new Error(
                `Non-deterministic execution detected: expected signal [${historicalEvent.step_name}] ` +
                `but code waited for [${signalName}].`
                );            
            }

            console.log(`⏳ [Replay Mode] Signal [${signalName}] received. Resuming workflow.`);
            this.cursor++;
            return JSON.parse(historicalEvent.result || "null");
        }

        console.log(`⏸️ [Active Mode] Signal [${signalName}] not found. Suspending execution.`);
        throw new WorkflowSuspendedError(signalName);    
    }

    public async executeActivity<T extends ActivityFunc>(
        stepName: string,
        activity: T,
        ...args: Parameters<T>
    ): Promise<ReturnType<T>> {
        const historicalEvent = this.history[this.cursor];
        
        if (historicalEvent) {
            if (historicalEvent.step_name !== stepName) {
                throw new Error(
                    `Non-deterministic workflow execution detected! ` +
                    `Expected step [${historicalEvent.step_name}] in history, but code requested [${stepName}].`
                );
            }
            
            if (historicalEvent.status === 'COMPLETED') {
                console.log(`⏳ [Replay Mode] Step [${stepName}] - Returning cached result from DB.`);
                this.cursor++;
                return JSON.parse(historicalEvent.result || "null");
            } else {
                console.log(
                `⚠️ [Replay Mode] Step [${stepName}] previously failed in DB. ` +
                `Bypassing cache and re-executing actively to recover!`
                );            
                this.cursor++;
            }
        } 

        let attempt = 0;
        const policy = DEFAULT_RETRY_POLICY;

        while (true) {
            try {
                attempt++;
                if (attempt > 1) {
                console.log(`🔄 [Active Mode] Step [${stepName}] - Retrying attempt ${attempt}/${policy.maxAttempts}...`);
                } else {
                console.log(`🚀 [Active Mode] Step [${stepName}] - Executing actual task...`);
                }

                const result = await activity(...args);

                logEvent(this.workflowId, stepName, "COMPLETED", result);
                this.cursor++;
                return result;
            } catch (err: any) {
                const errMsg = err.message || String(err);

                if (attempt >= policy.maxAttempts) {
                    console.error(`❌ [Active Mode] Step [${stepName}] exhausted all ${policy.maxAttempts} attempts. Failing step.`);
                    logEvent(this.workflowId, stepName, "FAILED", null, errMsg);
                    this.cursor++;
                    throw err;
                }

                const backoff = policy.initialIntevalMs * Math.pow(policy.backoffCoefficient, attempt - 1);
                const cappedBackoff = Math.min(policy.maxIntervalMs, backoff);

                const jitteredSleepMs = Math.random() * cappedBackoff;
                console.log(
                `⚠️ [Active Mode] Step [${stepName}] failed: ${errMsg}. ` +
                `Retrying in ${Math.round(jitteredSleepMs)}ms (Exponential Backoff with Jitter)...`
                );
                await sleep(jitteredSleepMs);
            }
        }
    }
}

export async function executeWorkflow(
    workflowId: string,
    workflowGen: (ctx: WorkflowContext, ...args: any[]) => Generator<any, any, any>, ...workflowArgs: any[]
) {
    const context = new WorkflowContext(workflowId);
    const iterator = workflowGen(context, ...workflowArgs);

    console.log(`\n▶️ Starting execution of Workflow [${workflowId}]`);

    let nextValue: any = undefined;

    while (true) {
        try {
            const step = iterator.next(nextValue);

            if (step.done) {
                updateWorkflowStatus(workflowId, "COMPLETED");
                console.log(`🏁 Workflow [${workflowId}] completed successfully. Return value:`, step.value);
                return step.value;
            }

            if (step.value instanceof Promise) {
                nextValue = await step.value;
            } else {
                nextValue = step.value;
            }
        } catch(error: any) {
            if (error instanceof WorkflowSuspendedError) {
                updateWorkflowStatus(workflowId, "SUSPENDED");
                console.log(`⏸️ Workflow [${workflowId}] suspended. Waiting for signal [${error.signalName}].`);
                return { status: "SUSPENDED", waitingFor: error.signalName };
            }
            
            updateWorkflowStatus(workflowId, "FAILED");
            console.error(`❌ Workflow [${workflowId}] crashed with error:`, error.message);
            throw error;
        }
    }
}
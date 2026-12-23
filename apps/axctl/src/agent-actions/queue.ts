import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { promises as fs } from "node:fs";
import { join } from "node:path";

export type AgentActionKind = "implement_proposal";
export type AgentActionStatus = "pending" | "claimed" | "done" | "failed";
export type AgentActionSource = "studio" | "cli";

export interface AgentAction {
    readonly id: string;
    readonly kind: AgentActionKind;
    readonly status: AgentActionStatus;
    readonly created_at: string;
    readonly updated_at: string;
    readonly claimed_at?: string;
    readonly completed_at?: string;
    readonly source: AgentActionSource;
    readonly title: string;
    readonly prompt: string;
    readonly proposal_sig?: string;
    readonly note?: string;
}

export interface EnqueueAgentActionInput {
    readonly kind: AgentActionKind;
    readonly source: AgentActionSource;
    readonly proposalSig: string;
    readonly title?: string | null;
    readonly nowMs?: number;
    readonly baseDir?: string;
}

export interface AgentActionQueueResult {
    readonly action: AgentAction;
    readonly deduped: boolean;
}

const STATUSES: readonly AgentActionStatus[] = ["pending", "claimed", "done", "failed"];

export const defaultAgentActionsDir = (): string =>
    process.env.AX_AGENT_ACTIONS_DIR ?? join(homedir(), ".ax", "agent-actions");

const dirFor = (baseDir: string, status: AgentActionStatus): string => join(baseDir, status);
const pathFor = (baseDir: string, status: AgentActionStatus, id: string): string =>
    join(dirFor(baseDir, status), `${id}.json`);

const hash = (value: string): string =>
    createHash("sha256").update(value).digest("hex").slice(0, 12);

const safeId = (kind: AgentActionKind, proposalSig: string, now: string): string =>
    `${kind}-${hash(`${kind}:${proposalSig}:${now}:${randomUUID()}`)}`;

const readActionFile = async (path: string): Promise<AgentAction | null> => {
    try {
        const raw = await fs.readFile(path, "utf8");
        const value = JSON.parse(raw) as Partial<AgentAction>;
        if (
            typeof value.id !== "string" ||
            value.kind !== "implement_proposal" ||
            !STATUSES.includes(value.status as AgentActionStatus) ||
            typeof value.created_at !== "string" ||
            typeof value.updated_at !== "string" ||
            typeof value.source !== "string" ||
            typeof value.title !== "string" ||
            typeof value.prompt !== "string"
        ) {
            return null;
        }
        return value as AgentAction;
    } catch {
        return null;
    }
};

const writeActionFile = async (
    baseDir: string,
    status: AgentActionStatus,
    action: AgentAction,
): Promise<void> => {
    const dir = dirFor(baseDir, status);
    await fs.mkdir(dir, { recursive: true });
    const path = pathFor(baseDir, status, action.id);
    const tmp = `${path}.tmp.${process.pid}`;
    await fs.writeFile(tmp, `${JSON.stringify(action, null, 2)}\n`, "utf8");
    await fs.rename(tmp, path);
};

const removeIfExists = async (path: string): Promise<void> => {
    try {
        await fs.unlink(path);
    } catch (err) {
        if ((err as { readonly code?: unknown }).code !== "ENOENT") throw err;
    }
};

export const renderImplementProposalPrompt = (proposalSig: string, actionId = "<id>"): string =>
    [
        `A Studio user asked you to apply improve proposal ${proposalSig}.`,
        "",
        "Run:",
        `1. ax improve show ${proposalSig}`,
        `2. ax improve accept ${proposalSig}`,
        "3. Read the emitted task/artifact path from the accept result.",
        "4. Implement the task in the appropriate worktree; keep existing repo guardrails.",
        "5. Run the task's verification plus focused tests.",
        "6. Run ax improve lint if a .ax/tasks brief was emitted.",
        `7. Mark this queue item complete with ax agent-actions complete ${actionId}.`,
    ].join("\n");

export const listAgentActions = async (
    opts: {
        readonly status?: AgentActionStatus | "all";
        readonly baseDir?: string;
    } = {},
): Promise<AgentAction[]> => {
    const baseDir = opts.baseDir ?? defaultAgentActionsDir();
    const statuses = opts.status === undefined || opts.status === "all"
        ? STATUSES
        : [opts.status];
    const actions: AgentAction[] = [];
    for (const status of statuses) {
        let names: string[];
        try {
            names = await fs.readdir(dirFor(baseDir, status));
        } catch (err) {
            if ((err as { readonly code?: unknown }).code === "ENOENT") continue;
            throw err;
        }
        for (const name of names) {
            if (!name.endsWith(".json")) continue;
            const action = await readActionFile(join(dirFor(baseDir, status), name));
            if (action) actions.push(action);
        }
    }
    return actions.sort((a, b) => a.created_at.localeCompare(b.created_at));
};

export const enqueueAgentAction = async (
    input: EnqueueAgentActionInput,
): Promise<AgentActionQueueResult> => {
    const baseDir = input.baseDir ?? defaultAgentActionsDir();
    const existing = (await listAgentActions({ status: "all", baseDir }))
        .find((action) =>
            action.kind === input.kind &&
            action.proposal_sig === input.proposalSig &&
            (action.status === "pending" || action.status === "claimed")
        );
    if (existing) return { action: existing, deduped: true };

    const now = new Date(input.nowMs ?? Date.now()).toISOString();
    const id = safeId(input.kind, input.proposalSig, now);
    const title = input.title?.trim() || `Apply proposal ${input.proposalSig}`;
    const action: AgentAction = {
        id,
        kind: input.kind,
        status: "pending",
        created_at: now,
        updated_at: now,
        source: input.source,
        title,
        proposal_sig: input.proposalSig,
        prompt: renderImplementProposalPrompt(input.proposalSig, id),
    };
    await writeActionFile(baseDir, "pending", action);
    return { action, deduped: false };
};

export const nextAgentAction = async (
    opts: {
        readonly claim?: boolean;
        readonly nowMs?: number;
        readonly baseDir?: string;
    } = {},
): Promise<AgentAction | null> => {
    const baseDir = opts.baseDir ?? defaultAgentActionsDir();
    const [action] = await listAgentActions({ status: "pending", baseDir });
    if (!action || !opts.claim) return action ?? null;
    const now = new Date(opts.nowMs ?? Date.now()).toISOString();
    const claimed: AgentAction = {
        ...action,
        status: "claimed",
        claimed_at: action.claimed_at ?? now,
        updated_at: now,
    };
    await writeActionFile(baseDir, "claimed", claimed);
    await removeIfExists(pathFor(baseDir, "pending", action.id));
    return claimed;
};

export const completeAgentAction = async (
    input: {
        readonly id: string;
        readonly status: "done" | "failed";
        readonly note?: string | null;
        readonly nowMs?: number;
        readonly baseDir?: string;
    },
): Promise<AgentAction | null> => {
    const baseDir = input.baseDir ?? defaultAgentActionsDir();
    const candidates = await listAgentActions({ status: "all", baseDir });
    const action = candidates.find((item) => item.id === input.id);
    if (!action) return null;
    const now = new Date(input.nowMs ?? Date.now()).toISOString();
    const completed: AgentAction = {
        ...action,
        status: input.status,
        updated_at: now,
        completed_at: now,
        ...(input.note ? { note: input.note } : {}),
    };
    await writeActionFile(baseDir, input.status, completed);
    for (const status of STATUSES) {
        if (status !== input.status) {
            await removeIfExists(pathFor(baseDir, status, action.id));
        }
    }
    return completed;
};

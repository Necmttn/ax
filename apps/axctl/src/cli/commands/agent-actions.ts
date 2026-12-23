/**
 * `ax agent-actions` - local browser-to-agent action queue.
 *
 * Studio cannot safely drive a live agent process directly. It writes a local
 * queue item; an agent loop drains it with `next --claim`, performs the work,
 * and marks the item done/failed.
 */
import { Effect } from "effect";
import { Argument, Command, Flag } from "effect/unstable/cli";
import { prettyPrint } from "@ax/lib/json";
import {
    completeAgentAction,
    enqueueAgentAction,
    listAgentActions,
    nextAgentAction,
    type AgentAction,
    type AgentActionStatus,
} from "../../agent-actions/queue.ts";
import type { RuntimeManifest } from "./manifest.ts";
import { fail, jsonFlag } from "./shared.ts";

const VALID_LIST_STATUSES = new Set<AgentActionStatus | "all">([
    "pending",
    "claimed",
    "done",
    "failed",
    "all",
]);

const renderAction = (action: AgentAction): string =>
    [
        `${action.id}  ${action.status}  ${action.title}`,
        `kind: ${action.kind}`,
        action.proposal_sig ? `proposal: ${action.proposal_sig}` : null,
        `created: ${action.created_at}`,
        "",
        action.prompt,
    ].filter((line): line is string => line !== null).join("\n");

const listCommand = Command.make(
    "list",
    {
        json: jsonFlag,
        status: Flag.string("status").pipe(Flag.withDefault("pending")),
    },
    ({ json, status }) => {
        if (!VALID_LIST_STATUSES.has(status as AgentActionStatus | "all")) {
            fail(`ax agent-actions list: --status must be pending|claimed|done|failed|all (got "${status}")`);
        }
        return Effect.promise(async () => {
            const actions = await listAgentActions({ status: status as AgentActionStatus | "all" });
            if (json) {
                console.log(prettyPrint({ actions }));
                return;
            }
            if (actions.length === 0) {
                console.log(`no ${status} agent actions`);
                return;
            }
            console.log(actions.map((action) =>
                `${action.id}  ${action.status.padEnd(7)}  ${action.title}`,
            ).join("\n"));
        });
    },
).pipe(Command.withDescription("List queued browser-to-agent action requests"));

const nextCommand = Command.make(
    "next",
    {
        json: jsonFlag,
        claim: Flag.boolean("claim").pipe(Flag.withDefault(false)),
    },
    ({ json, claim }) =>
        Effect.promise(async () => {
            const action = await nextAgentAction({ claim });
            if (json) {
                console.log(prettyPrint({ action }));
                return;
            }
            if (!action) {
                console.log("no pending agent actions");
                return;
            }
            console.log(renderAction(action));
            if (claim) {
                console.log("");
                console.log(`complete: ax agent-actions complete ${action.id}`);
                console.log(`fail:     ax agent-actions complete ${action.id} --status=failed --note=<why>`);
            }
        }),
).pipe(Command.withDescription("Print the next pending action; --claim moves it to claimed"));

const completeCommand = Command.make(
    "complete",
    {
        id: Argument.string("id"),
        json: jsonFlag,
        status: Flag.string("status").pipe(Flag.withDefault("done")),
        note: Flag.string("note").pipe(Flag.withDefault("")),
    },
    ({ id, json, status, note }) => {
        if (status !== "done" && status !== "failed") {
            fail(`ax agent-actions complete: --status must be done|failed (got "${status}")`);
        }
        return Effect.promise(async () => {
            const action = await completeAgentAction({
                id,
                status,
                note: note || null,
            });
            if (!action) {
                fail(`ax agent-actions complete: no action found for id ${id}`);
            }
            console.log(json ? prettyPrint({ action }) : `${id} marked ${status}`);
        });
    },
).pipe(Command.withDescription("Mark a claimed/pending agent action done or failed"));

const enqueueCommand = Command.make(
    "enqueue",
    {
        json: jsonFlag,
        sig: Flag.string("sig"),
        title: Flag.string("title").pipe(Flag.withDefault("")),
    },
    ({ json, sig, title }) =>
        Effect.promise(async () => {
            const result = await enqueueAgentAction({
                kind: "implement_proposal",
                source: "cli",
                proposalSig: sig,
                title: title || null,
            });
            console.log(json ? prettyPrint(result) : `queued ${result.action.id}`);
        }),
).pipe(Command.withDescription("Enqueue an implement-proposal action (mainly a test/manual bridge)"));

export const agentActionsCommand = Command.make("agent-actions").pipe(
    Command.withDescription("Browser-to-agent action queue: list, next --claim, complete"),
    Command.withSubcommands([listCommand, nextCommand, completeCommand, enqueueCommand]),
);

export const agentActionsRuntime: RuntimeManifest = {
    "agent-actions": "none",
};

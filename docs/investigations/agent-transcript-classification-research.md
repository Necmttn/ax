# Agent transcript classification for ax

Date: 2026-08-24

## Research question

Can ax classify agent transcripts and use the labels to improve future runs?

## Conclusion

Yes. Several research lines support parts of this product.

No study proves one complete method for local coding agent history.

The strongest design uses three layers:

1. Deterministic code labels facts that the graph can prove.
2. A calibrated model labels semantic failure modes and task types.
3. Controlled replay tests each proposed change before broad use.

Ax already has most of the required control loop.

The main missing part is a versioned episode taxonomy with review data.

## What the research shows

### Trace classification can find useful failure profiles

MAST studies 1,642 traces from seven multi-agent systems.

The authors first use human review to build 14 failure labels.

Three experts reach a Cohen kappa score of 0.88 on the final taxonomy.

A model judge then reaches 0.77 kappa with few-shot examples.

The labels cover system design, agent coordination, and task verification.

The paper also finds different failure profiles for different systems.

This result supports local classification instead of one global score.

The authors warn that the taxonomy is not complete.

Source: [MAST paper](https://arxiv.org/html/2503.13657v3#S3), especially Sections 3 to 5.

ACT*ONOMY uses Grounded Theory to build a three-level behavior taxonomy.

It has 10 actions, 46 subactions, and 120 leaf categories.

It compares profiles across agents and runs.

This work supports a stable step role axis before failure labels.

Source: [ACT*ONOMY paper](https://arxiv.org/abs/2605.13625).

### Deterministic signals can select useful traces

Signals defines cheap labels for interaction, execution, and environment events.

Its labels include misalignment, stagnation, disengagement, failure, loops, and exhaustion.

The method uses no model calls.

On tau-bench, signal sampling finds informative traces at an 82 percent rate.

Random sampling finds informative traces at a 54 percent rate.

This result supports cheap triage before semantic classification.

Source: [Signals paper](https://arxiv.org/abs/2604.00356).

### Final success hides useful process data

AgentBoard adds a progress rate for intermediate task progress.

It also measures grounding, long interactions, and task skills.

This work supports phase and progress labels in addition to final outcomes.

Source: [AgentBoard paper](https://arxiv.org/abs/2401.13178).

AgentDiagnose measures five agent abilities from trajectories.

These are exploration, decomposition, observation reading, self-checking, and objective quality.

Its automatic metrics have a mean correlation of 0.57 with human labels on 30 traces.

The decomposition metric reaches 0.78 correlation.

This result supports several measures instead of one transcript score.

It also shows that some automatic measures remain weak.

Source: [AgentDiagnose paper](https://aclanthology.org/2025.emnlp-demos.15/).

### Code agent success and failure have different profiles

One study compares three coding agents on SWE-bench.

Failed runs are longer and have more length variance than successful runs.

Failure profiles also differ between agents.

The agents find the correct problem files in 72 to 81 percent of failed runs.

Success depends more on useful code changes than exact file discovery.

This result warns against treating more inspection as progress.

Source: [code agent behavior study](https://arxiv.org/abs/2511.00197).

### Failure location is much harder than failure classification

Who&When studies failure attribution across 127 multi-agent systems.

Its best method finds the responsible agent with 53.5 percent accuracy.

It finds the decisive failure step with only 14.2 percent accuracy.

AgentChaosBench reports a 24.8 percent best top-one fault result from one trace.

Some AgentChaosBench faults need a matched control trace.

These results support abstention and pairwise comparison.

They also warn against confident cause labels from one trace.

Sources: [Who&When paper](https://arxiv.org/abs/2505.00212) and [AgentChaosBench paper](https://arxiv.org/abs/2608.14680).

### Agent judges need tools, evidence, and calibration

Agent-as-a-Judge lets an evaluator agent inspect intermediate work.

Its DevAI test set has 55 tasks and 365 hierarchical requirements.

The authors report results close to their human evaluation baseline.

The study is a proof of concept on code generation.

It does not make a general reliability guarantee.

Source: [Agent-as-a-Judge paper](https://arxiv.org/abs/2410.10934).

Anthropic recommends several grader types for agent tests.

Their guide also separates transcript grading from final state grading.

Phoenix supports rule checks, model judges, human labels, and evaluator traces.

These industry systems support a mixed grader design with judge receipts.

Sources: [Anthropic agent eval guide](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) and [Phoenix evaluation guide](https://arize.com/docs/phoenix/evaluation/llm-evals/evaluator-traces).

### Repeated order does not prove a workflow dependency

TraceCompiler mines noisy agent traces and builds candidate workflows.

It accepts a hard dependency only when a later argument uses a proven earlier output.

Its full test reports 0.928 precision and 0.943 recall for dependency edges.

Simple adjacency has 0.584 precision on the same data.

The paper marks uncertain edges as suspected and does not enforce them.

This result is important for ax workflow mining.

A repeated skill order is useful support evidence.

It is not proof that one step requires another step.

Source: [TraceCompiler method](https://arxiv.org/html/2608.02680v1#S3.SS3) and its [evaluation](https://arxiv.org/html/2608.02680v1#S6.SS5).

### Process mining can find project-specific agent roles

Bala and colleagues combine three process mining methods on software project logs.

They use a fixed software role vocabulary to generate project-specific agent roles.

The work is a proof of concept with functional tests and an exploratory user study.

It supports role discovery from project behavior.

It does not yet prove production value.

Source: [process mining paper](https://arxiv.org/abs/2607.04948).

### Past runs can supply useful guidance and workflows

Reflexion turns task feedback into text for later attempts.

ExpeL extracts natural language knowledge from several training tasks.

Both methods improve later decisions without a model weight update.

Agent Workflow Memory induces reusable routines and selects them for later tasks.

It reports relative success gains on two web agent benchmarks.

Newer ERL results report a 7.8-point success increase on Gaia2.

Its tests also find that selective lesson retrieval matters.

The authors find that short heuristics transfer better than full trace examples.

These results support small, task-matched guidance items.

They do not support loading all past lessons into every run.

Sources: [Reflexion](https://arxiv.org/abs/2303.11366), [ExpeL](https://arxiv.org/abs/2308.10144), [Agent Workflow Memory](https://arxiv.org/abs/2409.07429), and [ERL](https://arxiv.org/abs/2603.24639).

### Contrastive runs can identify and test improvements

SkillGen compares successful and failed runs to generate an auditable skill.

It treats the skill as an intervention.

It tests the same tasks with and without the skill.

This test counts repairs and regressions.

TRACE also compares successful and failed runs to find missing abilities.

It creates focused training tasks and uses automatic rewards.

TRACE reports held-out gains in two tool-use environments.

Ax can use the contrastive method without model training.

Sources: [SkillGen paper](https://arxiv.org/abs/2605.10999) and [TRACE paper](https://arxiv.org/abs/2604.05336).

### Step credit can be separate from agent execution

Agent Lightning maps agent execution to a common transition format.

It adds a credit module that breaks complex trajectories into training transitions.

This design supports a stable ax event format before any later training use.

Ax does not need reinforcement learning to get this format value.

Source: [Agent Lightning paper](https://arxiv.org/abs/2508.03680).

### Industry systems use trace clusters as discovery tools

LangSmith Insights summarizes traces and builds category trees.

It can use generated categories or a fixed category list.

It keeps links from category results to source traces.

This design is useful for discovery.

It does not provide evidence that each generated cause is correct.

Source: [LangSmith Insights documentation](https://docs.langchain.com/langsmith/insights).

Anthropic Bloom generates tests for one defined behavior.

It records a seed, creates scenarios, runs them, and judges the transcripts.

Its judge correlation reaches 0.86 on a small set of 40 human-labeled transcripts.

Bloom shows that a behavior definition and seed must identify each result.

It does not validate mining from production coding transcripts.

Source: [Bloom release and validation](https://www.anthropic.com/research/bloom).

## Current ax position

Ax already implements five useful parts.

### Workflow mining

Ax mines recurring, gapped skill sequences across sessions.

It uses three to six skills and support from at least three sessions.

It removes smaller arcs when a larger arc has equal support.

This method is a good candidate generator.

It can confuse agent habits with task requirements.

See [workflow mining design](../superpowers/specs/2026-06-23-workflow-mining-design.md) and `apps/axctl/src/queries/workflow-sequences.ts`.

### Directive mining

Ax finds proactive user instructions and repeated correction pressure.

It uses recurrence and proposal review instead of direct activation.

This method gives human statements more weight than agent self-reports.

Its n-gram lift can be unstable when one user has few outcomes.

See [directive mining design](../superpowers/specs/2026-06-17-directive-mining-design.md) and `apps/axctl/src/ingest/derive-directive-ngrams.ts`.

### Run evidence

Ax separates model claims from tool, verifier, policy, and derived evidence.

It keeps references and hashes by default.

This contract is a strong base for classification receipts.

It does not yet label episodes or failure causes.

See `packages/lib/src/shared/run-evidence.ts` and `apps/axctl/src/ingest/models/run-evidence-event.sql`.

### Improve loop

Ax ranks proposals with confidence, recency, and frequency.

It stores durable decisions in the judgment sidecar.

It also keeps a frozen baseline and later verdicts.

The current impact estimates are often indicative, not causal.

See `apps/axctl/src/improve/recommend.ts` and `apps/axctl/src/improve/impact.ts`.

### Dojo and spar tests

Ax can compare one changed condition with a historical run.

It measures cost, turns, time, repair lines, episodes, and landed work.

This is a useful test gate for transcript-derived changes.

A historical baseline can still differ because the repository or model changed.

See [dojo design](../superpowers/specs/2026-06-13-ax-dojo-design.md) and `apps/axctl/src/dojo/spar.ts`.

## Proposed taxonomy

Ax should use layered labels.

A single success or failure label loses too much information.

| Layer | Initial labels | Primary evidence |
|---|---|---|
| Outcome | landed, partial, abandoned, failed, unknown | Commits, checks, user response, and session end |
| Step role | orient, plan, inspect, act, verify, repair, handoff, finish | Tool calls, plan records, and time order |
| Behavior | gather context, decompose, explore, repeat, backtrack, recover, stop | Events and semantic review |
| Failure | task mismatch, role mismatch, context loss, wrong assumption, derailment, information loss, action mismatch, early stop, missing check, wrong check | MAST labels adapted to coding agents |
| Signal | misalignment, stagnation, disengagement, satisfaction, execution failure, loop, exhaustion | Cheap rules from Signals |
| Intervention | guidance, skill, hook, automation, routing, tool fix, no action | Existing improve forms plus tool fixes |

Add these shared fields to every label:

- Evidence backing from the run evidence contract.
- Start and end event references.
- Confidence and abstention state.
- Taxonomy and annotator versions.
- Test state for the proposed intervention.

The test state labels are untested, replay win, replay mixed, replay loss, live win, live mixed, and live loss.

Model labels are hypotheses.

Repeated model labels do not become facts.

## Recommended product design

### P0: Add episode classification

Create rebuildable episode records in the DuckDB cache.

Segment a session at task changes, plan changes, compaction, delegation, and verification boundaries.

Start with deterministic labels for observable events.

Examples include repeated commands, edits without checks, failed checks, repair loops, and early session ends.

Use an LLM only for semantic labels that rules cannot prove.

Require the LLM to return event references for each label.

Reject labels that cite no valid event.

Store these fields for each annotation:

- Session and episode identifiers.
- Label and taxonomy version.
- Start and end event references.
- Evidence backing and confidence.
- Annotator type and model version.
- Short reason and reason hash.
- Outcome and proposed change type.

Keep these records in the cache.

Human decisions and verdicts stay in the judgment sidecar.

### P0: Build a small review set before scale use

Select sessions across harnesses, projects, models, task types, and outcomes.

Let two people label the same first sample.

Resolve disagreements and change unclear definitions.

Measure agreement for each label.

Do not use one aggregate accuracy value.

Hold out later sessions for the final test.

This process follows the strongest part of MAST.

### P0: Use cheap signals for triage

Compute signal labels before any model call.

Sample from each signal and outcome group.

Keep a small random sample as a control.

Send only informative or uncertain episodes to the model classifier.

This design limits cost and keeps easy facts deterministic.

### P1: Add matched trajectory comparison

Compare similar tasks with different outcomes.

Match by project, task class, changed files, and starting commit when possible.

Show where their step roles and evidence sequences first differ.

Use successful runs as positive examples.

Use failed runs to find missing checks, wrong branches, and repair loops.

Do not infer a cause from one run when no matched run exists.

### P1: Strengthen workflow mining with dependency evidence

Keep the current gapped skill arc as support evidence.

Add event-level arcs for inspect, edit, check, repair, handoff, and finish.

Classify each edge as proven, conditional, suspected, parallel, or arbitrary.

Use tool inputs and outputs to prove data flow.

Use hashes when raw values must stay private.

Do not enforce an edge from order or frequency alone.

Require a replay test before ax creates an executable workflow.

### P1: Add progress and stall measures

Derive progress from completed plan items and verifier-backed state changes.

Track time and cost between progress events.

Track repeat loops without progress.

Track backtracks after failed checks.

This gives ax a process score that complements landed work.

### P2: Extract and retrieve small lessons

Generate a short lesson from a labeled episode and its outcome.

Link the lesson to its source evidence and task class.

Retrieve only lessons that match the new task.

Set a small context budget.

Reduce rank after a replay loss or live regression.

Never promote repeated model claims to facts.

### P2: Test each change through the existing loop

Map each repeated failure label to one proposed change.

Use the current improve proposal gate.

Freeze the baseline before the change.

Use dojo spar with one changed condition.

Test the change on held-out tasks.

Count repaired failures and new regressions.

Keep mixed and negative results.

These results prevent repeated bad proposals.

## Suggested first experiment

Use 100 completed coding sessions from one project.

Exclude spar sessions and clear test fixtures.

Create 20 matched pairs with similar tasks and different repair cost.

Label five step roles and six failure modes.

Use deterministic evidence before model review.

Ask two human reviewers to label 20 sessions.

Tune the label guide until agreement is acceptable.

Run the model classifier on the remaining sessions.

Measure these outputs:

- Label precision and recall by class.
- Agreement by harness and model.
- Valid event reference rate.
- Abstention rate.
- Proposal acceptance rate.
- Held-out replay win rate.
- New regression rate.
- Change in repair lines and verification gaps.

The experiment succeeds only when accepted proposals improve held-out replay results.

High classifier accuracy alone is not sufficient.

## Evidence limits

- MAST and Who&When study multi-agent systems. Ax also contains single-agent sessions.
- AgentBoard uses benchmark subgoals. Real coding tasks often lack a complete goal state.
- AgentDiagnose tests 30 human-labeled web traces. Its coding value is not established.
- Agent-as-a-Judge uses 55 development tasks. Its wider reliability is not established.
- The code agent study uses SWE-bench. Local work has different tasks and success labels.
- Reflexion, ExpeL, and Workflow Memory use controlled tasks. They do not prove production gains.
- ERL is a workshop paper. Its selective retrieval result needs independent replication.
- SkillGen and TRACE report held-out gains. Both still use model analysis in their pipelines.
- Agent Lightning targets model training. Ax first needs reliable labels, not training code.
- TraceCompiler uses limited corpora and reports important reproducibility gaps.
- AgentChaosBench uses injected faults. Real failures can have several causes.
- Signals tests one benchmark. Its signal set can miss important coding cases.
- Bloom validates 40 labeled transcripts across other behavior types.
- LangSmith and Phoenix documentation describes products, not independent research.
- Model judges can reproduce taxonomy words without finding the correct cause.
- Transcript data shows correlation. It does not prove that a change causes improvement.
- Missing telemetry can look like missing work.
- Repository changes and model changes can make replay comparisons invalid.
- Private transcript text needs local processing, hashes, and strict export controls.

## Decision

Ax should build a transcript classification layer.

It should not start with model training or automatic workflow execution.

The first value is a reviewable behavior profile with evidence references.

The second value is matched run comparison.

The final gate is measured change through held-out replay and live verdicts.

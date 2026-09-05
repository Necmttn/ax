/** Read-only evidence contract. Counts describe observations, never causal effects. */
export interface SkillAuditRow {
    readonly id: string;
    readonly name: string;
    readonly bytes: number | null;
    readonly ingestedAt: string | null;
    readonly invocations: number;
    readonly loads: number;
    readonly observedSessions: number;
}

export interface SkillAuditReport {
    readonly schemaVersion: 1;
    readonly generatedAt: string;
    readonly windowStart: string;
    readonly windowDays: number;
    readonly budgetBytes: number;
    readonly catalogSkills: number;
    readonly missingBytes: number;
    readonly observedSkills: number;
    readonly candidateSkills: number;
    readonly rows: readonly SkillAuditRow[];
}

export interface SkillCorrectionReceipt {
    readonly schemaVersion: 1;
    readonly generatedAt: string;
    readonly before: { readonly bytes: number; readonly sha256: string };
    readonly after: { readonly bytes: number; readonly sha256: string };
    readonly outcome: "not-measured";
}

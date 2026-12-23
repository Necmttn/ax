/**
 * JevClient - the single seam through which the memory-selection POC reaches
 * TypeSafe's hosted System One endpoint (`POST /v1/systemone`). The live layer
 * sits on Effect's `HttpClient`, so the core stays runtime-agnostic; the test
 * layer scripts answers and failures with no network.
 *
 * Hosted evaluation is EXPLICIT and OPTIONAL: nothing constructs the live
 * layer unless a caller asked for the `jev` method. The API key is read from
 * the process environment as a `Redacted` and appears in no error, log or
 * record.
 *
 * API contract: https://docs.typesafe.ai/api (read 2026-09-18).
 */
import { Config, Context, Duration, Effect, Layer, Redacted, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/unstable/http";

export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
/** Pinned: the `jev-latest` alias moves on release, and a moved model would
 *  silently invalidate thresholds set on the development split. */
export const JEV_MODEL = "jev-1.13.0";
/** $ per 1M input tokens; output tokens are free (docs.typesafe.ai/models, 2026-09-18). */
export const JEV_USD_PER_MTOK_INPUT = 0.042;

export const JEV_TIMEOUT_MS = 8_000;
export const JEV_MAX_RETRIES = 2;

export type JevQuestion =
    | { readonly type: "noul"; readonly instructions: string; readonly criteria: { readonly true: string; readonly false: string } }
    | { readonly type: "score"; readonly instructions: string; readonly criteria: readonly string[] };

export interface JevRequest {
    readonly state: unknown;
    readonly model: string;
    readonly questions: Readonly<Record<string, JevQuestion>>;
}

const NoulAnswer = Schema.Struct({ type: Schema.Literal("noul"), noul: Schema.Number });
const ScoreAnswer = Schema.Struct({
    type: Schema.Literal("score"),
    score: Schema.Number,
    confidence: Schema.Number,
});
const ChoiceAnswer = Schema.Struct({ type: Schema.Literal("choice"), choice: Schema.String });

export const JevResponseSchema = Schema.Struct({
    model: Schema.String,
    answers: Schema.Record(Schema.String, Schema.Union([NoulAnswer, ScoreAnswer, ChoiceAnswer])),
    usage: Schema.Struct({ input_tokens: Schema.Number, output_tokens: Schema.Number }),
});
export type JevResponse = typeof JevResponseSchema.Type;

export const JEV_ERROR_KINDS = ["missing_key", "auth", "invalid_request", "rate_limited", "overloaded", "http", "timeout", "transport", "decode"] as const;

export class JevApiError extends Schema.TaggedErrorClass<JevApiError>("JevApiError")("JevApiError", {
    kind: Schema.Literals(JEV_ERROR_KINDS),
    status: Schema.NullOr(Schema.Number),
    message: Schema.String,
}) {}

export interface JevClientService {
    readonly evaluate: (request: JevRequest) => Effect.Effect<JevResponse, JevApiError>;
}

export class JevClient extends Context.Service<JevClient, JevClientService>()(
    "axctl/memory-select/JevClient",
) {}

const kindForStatus = (status: number): JevApiError["kind"] =>
    status === 401 || status === 403 ? "auth"
        : status === 422 || status === 400 ? "invalid_request"
        : status === 429 ? "rate_limited"
        : status === 529 ? "overloaded"
        : "http";

const isRetryable = (error: JevApiError): boolean =>
    error.kind === "rate_limited" || error.kind === "overloaded";

const decodeResponse = Schema.decodeUnknownEffect(JevResponseSchema);

export const JevClientLive: Layer.Layer<JevClient, never, HttpClient.HttpClient> = Layer.effect(JevClient)(
    Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;

        const once = (request: JevRequest, key: Redacted.Redacted<string>) =>
            Effect.gen(function* () {
                const response = yield* http.execute(
                    HttpClientRequest.post(JEV_ENDPOINT).pipe(
                        HttpClientRequest.bearerToken(Redacted.value(key)),
                        HttpClientRequest.acceptJson,
                        HttpClientRequest.bodyJsonUnsafe(request),
                    ),
                ).pipe(
                    // The transport error can echo request headers; keep only its tag.
                    Effect.mapError((error) => new JevApiError({
                        kind: "transport",
                        status: null,
                        message: `request failed: ${error.reason._tag}`,
                    })),
                );
                if (response.status < 200 || response.status >= 300) {
                    return yield* new JevApiError({
                        kind: kindForStatus(response.status),
                        status: response.status,
                        message: `TypeSafe API answered HTTP ${response.status}`,
                    });
                }
                const body = yield* response.json.pipe(
                    Effect.mapError(() => new JevApiError({ kind: "decode", status: response.status, message: "response body is not JSON" })),
                );
                return yield* decodeResponse(body).pipe(
                    Effect.mapError(() => new JevApiError({ kind: "decode", status: response.status, message: "response does not match the documented shape" })),
                );
            });

        const evaluate = Effect.fn("JevClient.evaluate")((request: JevRequest) =>
            Effect.gen(function* () {
                const key = yield* Config.redacted("TYPESAFE_API_KEY").pipe(
                    Effect.mapError(() => new JevApiError({ kind: "missing_key", status: null, message: "TYPESAFE_API_KEY is not set in the process environment" })),
                );
                return yield* once(request, key).pipe(
                    Effect.timeoutOrElse({
                        duration: Duration.millis(JEV_TIMEOUT_MS),
                        orElse: () => Effect.fail(new JevApiError({ kind: "timeout", status: null, message: `no answer within ${JEV_TIMEOUT_MS} ms` })),
                    }),
                    Effect.retry({
                        while: isRetryable,
                        schedule: Schedule.both(Schedule.exponential("250 millis"), Schedule.recurs(JEV_MAX_RETRIES)),
                    }),
                );
            }));

        return { evaluate };
    }),
);

export type JevScript = (request: JevRequest, callIndex: number) => Effect.Effect<JevResponse, JevApiError>;

/** Scripted layer for tests and offline runs: records every request so a test
 *  can assert exactly what would have left the machine. */
export const makeJevClientTest = (script: JevScript): { readonly layer: Layer.Layer<JevClient>; readonly requests: JevRequest[] } => {
    const requests: JevRequest[] = [];
    const layer = Layer.succeed(JevClient)({
        evaluate: (request) => {
            requests.push(request);
            return script(request, requests.length - 1);
        },
    });
    return { layer, requests };
};

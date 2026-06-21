import { DEFAULT_DASHBOARD_PORT } from "@ax/lib/dashboard-port";
import { serveStudioUrl } from "../cli/banner.ts";
import {
    isPidAlive,
    probeServePort,
    readServePidfile,
    type ServePidfile,
    type ServeProbe,
} from "../dashboard/serve-instance.ts";

type ServePidfilePort = Pick<ServePidfile, "pid" | "port">;

export interface ResolveStudioBaseUrlDeps {
    readonly readPidfile?: () => Promise<ServePidfilePort | null>;
    readonly isPidAlive?: (pid: number) => boolean;
    readonly probePort?: (port: number) => Promise<ServeProbe>;
    readonly defaultPort?: number;
}

export async function resolveStudioBaseUrl(
    deps: ResolveStudioBaseUrlDeps = {},
): Promise<string> {
    const defaultPort = deps.defaultPort ?? DEFAULT_DASHBOARD_PORT;
    const pidfile = await (deps.readPidfile ?? readServePidfile)();
    const alive = deps.isPidAlive ?? isPidAlive;
    const probe = deps.probePort ?? probeServePort;
    if (pidfile && alive(pidfile.pid)) {
        const state = await probe(pidfile.port);
        if (state.kind === "ax") return serveStudioUrl(pidfile.port);
    }
    return serveStudioUrl(defaultPort);
}

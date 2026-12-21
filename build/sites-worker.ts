import { withWorkerLifetime } from "../lib/worker-lifetime";
import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";

export default {
  fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    // Require a configured owner even for a newly created private Site.
    // Identity headers are trusted only behind the Sites gateway.
    const owner = (env as unknown as {FORUM_OWNER_EMAIL_SHA256?:string}).FORUM_OWNER_EMAIL_SHA256;
    if (!owner || !/^[0-9a-f]{64}$/.test(owner)) {
      return new Response('OWNER_NOT_CONFIGURED: set FORUM_OWNER_EMAIL_SHA256 in the private Site environment.', {status:503,headers:{'Cache-Control':'no-store'}});
    }
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    return withWorkerLifetime(ctx, () =>
      runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx))
    );
  },
};

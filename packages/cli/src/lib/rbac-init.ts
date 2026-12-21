import { validateApp } from './app-package.js';
import { CLI_ACCOUNT, GATEWAY_ACCOUNT, MCP_ACCOUNT } from './credentials.js';
import { applyStackRbac, type RbacApplyResult } from './rbac-kernel.js';
import type { PermissionReview } from './add-package.js';
import {
  ADMIN_ROLE,
  GATEWAY_ROLE,
  bindSubject,
  highRiskGrants,
  planAppGrant,
  planChangedMessage,
  samePlan,
  showRules,
  writeAppGrant,
  type BindResult,
  type GrantAction,
  type GrantPlan,
} from './rbac.js';
import { acquireEditLock } from './run-lock.js';
import { resolvePackageDir } from './runtime.js';
import { loadStackSpec } from './spec.js';

/**
 * `mdk rbac init`: makes a stack's policy usable without editing it by hand,
 * through ordinary roles and bindings written into mdk.yaml (nothing is
 * special to the evaluator):
 *   - binds the CLI's account (mdk-cli) to `admin`, writing ADMIN_ROLE if missing
 *   - binds the Gateway's and MCP server's accounts (mdk-gateway, mdk-mcp) to
 *     `gateway` (policy: read)
 *   - writes each app's grant from its mdk-app.yaml, as `mdk add app` would;
 *     a role the operator changed is left alone and reported. Each role about
 *     to be written is shown first, and high-risk access (see `highRiskGrants`)
 *     is written only when accepted: `acceptPermissions` or an interactive
 *     confirm. Refused, init throws `PermissionsNotAccepted` and writes nothing.
 *     A role edited in mdk.yaml while that review was open makes init throw
 *     and write nothing, rather than overwrite the edit with the reviewed plan.
 * then hands the result to a running Kernel. A Kernel whose policy in force
 * does not let the CLI apply one picks mdk.yaml up when it next starts.
 */

export interface AppInitOutcome {
  app: string;
  action: GrantAction | 'error';
  message?: string;
}

export interface InitResult {
  cli: BindResult;
  gateway: BindResult;
  mcp: BindResult;
  apps: AppInitOutcome[];
  applied: RbacApplyResult;
}

export interface InitOptions {
  /** Grant each app exactly what it requests, high-risk access included. */
  acceptPermissions?: boolean;
  /** Called for each app role about to be written, before anything is written. */
  showPermissions?: (review: PermissionReview) => void;
  /** Asked for each app requesting high-risk access without `acceptPermissions`; absent or false refuses. */
  confirmPermissions?: (review: PermissionReview) => boolean | Promise<boolean>;
}

/** `mdk rbac init` refused because apps request high-risk access nobody accepted; mdk.yaml is unchanged. */
export class PermissionsNotAccepted extends Error {
  constructor(
    message: string,
    readonly reviews: PermissionReview[],
  ) {
    super(message);
    this.name = 'PermissionsNotAccepted';
  }
}

function notAcceptedMessage(refused: PermissionReview[], declined: boolean): string {
  const names = refused.map((r) => r.appName).join(', ');
  return [
    declined
      ? `Not granted: high-risk Kernel access requested by ${names} was declined; mdk.yaml was not changed.`
      : `${names} request${refused.length === 1 ? 's' : ''} high-risk Kernel access; mdk.yaml was not changed.`,
    ...refused.flatMap((r) => [
      `    app ${r.appName} (${r.reference}) requests, as role "${r.role}":`,
      showRules(r.rules),
      `    high-risk: ${r.highRisk.join('; ')}`,
    ]),
    'Review what each app needs this for, then re-run `mdk rbac init --accept-permissions` to grant exactly what they request.',
  ].join('\n');
}

interface Planned {
  app: string;
  /** What the app requests, to plan its grant again after the review. */
  permissions?: unknown[];
  plan?: GrantPlan;
  outcome?: AppInitOutcome;
}

export async function initPolicy(projectDir: string, opts: InitOptions = {}): Promise<InitResult> {
  const spec = loadStackSpec(projectDir);

  // Every app's grant is planned, shown and accepted before anything is written,
  // so a refused high-risk request leaves mdk.yaml as it was.
  const planned: Planned[] = [];
  for (const app of spec.spec.apps) {
    try {
      const { manifest, errors } = validateApp(resolvePackageDir(projectDir, app.package));
      if (errors.length) {
        planned.push({ app: app.name, outcome: { app: app.name, action: 'error', message: `${app.package} is not a valid app: ${errors[0]}` } });
        continue;
      }
      const permissions = manifest.permissions ?? [];
      const plan = planAppGrant(projectDir, app.name, permissions);
      planned.push({
        app: app.name,
        permissions,
        plan,
        outcome: {
          app: app.name,
          action: plan.action,
          ...(plan.action === 'conflict' ? { message: `role ${plan.roleName} differs from the request; resolve it with \`mdk add app ${app.package} --accept-permissions | --keep-permissions\`` } : {}),
        },
      });
    } catch (error) {
      planned.push({ app: app.name, outcome: { app: app.name, action: 'error', message: error instanceof Error ? error.message : String(error) } });
    }
  }

  const reviews: PermissionReview[] = [];
  for (const { plan } of planned) {
    // Only `add` writes a role here: init never replaces one (that is `mdk add app --accept-permissions`).
    if (plan?.action !== 'add' || !plan.requested) continue;
    const appEntry = spec.spec.apps.find((a) => a.name === plan.appName);
    const review: PermissionReview = {
      appName: plan.appName,
      reference: appEntry?.package ?? plan.appName,
      role: plan.roleName,
      serviceAccount: plan.serviceAccount,
      rules: plan.requested.rules,
      highRisk: highRiskGrants(plan.requested.rules),
    };
    opts.showPermissions?.(review);
    reviews.push(review);
  }
  const refused: PermissionReview[] = [];
  if (!opts.acceptPermissions) {
    for (const review of reviews.filter((r) => r.highRisk.length)) {
      const confirmed = opts.confirmPermissions ? (await opts.confirmPermissions(review)) === true : false;
      if (!confirmed) refused.push(review);
    }
  }
  if (refused.length) throw new PermissionsNotAccepted(notAcceptedMessage(refused, !!opts.confirmPermissions), refused);

  // The prompts above wait on the operator; mdk.yaml may have been edited meanwhile
  // (a narrower role written in another terminal). Plan every grant again and write
  // nothing unless each still matches what was planned and shown. The edit lock is
  // held from that re-plan through the last write (not across the prompts): each
  // write reads and writes back the whole document, so a concurrent `mdk remove app`
  // or `mdk add app` could otherwise be lost.
  const edit = acquireEditLock(projectDir);
  let written: Pick<InitResult, 'cli' | 'gateway' | 'mcp' | 'apps'>;
  try {
    written = writeGrants(projectDir, planned);
  } finally {
    edit.release();
  }
  return { ...written, applied: await applyStackRbac(projectDir) };
}

function writeGrants(projectDir: string, planned: Planned[]): Pick<InitResult, 'cli' | 'gateway' | 'mcp' | 'apps'> {
  const changed: string[] = [];
  const replanErrors = new Set<string>();
  for (const { app, permissions, plan } of planned) {
    if (!plan) continue;
    let now: GrantPlan | undefined;
    try {
      now = planAppGrant(projectDir, app, permissions ?? []);
    } catch (error) {
      replanErrors.add(error instanceof Error ? error.message : String(error));
    }
    if (!now || !samePlan(plan, now)) changed.push(plan.roleName);
  }
  if (changed.length) throw new Error(planChangedMessage(changed, 'mdk rbac init', [...replanErrors]));

  const cli = bindSubject(projectDir, ADMIN_ROLE.name, { kind: 'ServiceAccount', name: CLI_ACCOUNT });
  const gateway = bindSubject(projectDir, GATEWAY_ROLE.name, { kind: 'ServiceAccount', name: GATEWAY_ACCOUNT });
  const mcp = bindSubject(projectDir, GATEWAY_ROLE.name, { kind: 'ServiceAccount', name: MCP_ACCOUNT });

  const apps: AppInitOutcome[] = [];
  for (const { app, plan, outcome } of planned) {
    if (plan && plan.action !== 'conflict') {
      try {
        writeAppGrant(projectDir, plan);
      } catch (error) {
        apps.push({ app, action: 'error', message: error instanceof Error ? error.message : String(error) });
        continue;
      }
    }
    apps.push(outcome!);
  }

  return { cli, gateway, mcp, apps };
}

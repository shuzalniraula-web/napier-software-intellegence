/** Pure policy evaluation shared by the act guard and the workspace UI. */

export type WorkspacePolicy = {
  maxRiskScore: number;
  requireReviewForHighBlast: boolean;
  protectedPaths: string[];
  ownerOverrides: Record<string, string>;
  updatedAt: string | null;
  updatedBy: string | null;
};

export const DEFAULT_POLICY: WorkspacePolicy = {
  maxRiskScore: 60,
  requireReviewForHighBlast: true,
  protectedPaths: [],
  ownerOverrides: {},
  updatedAt: null,
  updatedBy: null,
};

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
}

export function isProtected(policy: WorkspacePolicy, path: string) {
  const value = normalize(path);
  return policy.protectedPaths.some((seed) => {
    const base = normalize(seed);
    return Boolean(base && (value === base || value.startsWith(`${base}/`)));
  });
}

export function ownerFor(policy: WorkspacePolicy, path: string) {
  const value = normalize(path);
  for (const [seed, owner] of Object.entries(policy.ownerOverrides)) {
    if (isProtected({ ...policy, protectedPaths: [seed] }, value)) return owner;
  }
  return null;
}

export type PolicyVerdict = {
  allowed: boolean;
  blocked: boolean;
  reasons: string[];
  requiresReview: boolean;
  owner: string | null;
};

export function evaluatePolicy(
  policy: WorkspacePolicy,
  args: { path: string; score: number; verdict: string; highBlast?: boolean },
): PolicyVerdict {
  const reasons: string[] = [];
  const owner = ownerFor(policy, args.path);
  if (isProtected(policy, args.path))
    reasons.push(`Protected path: ${args.path} requires an explicit owner review.`);
  if (args.score < policy.maxRiskScore)
    reasons.push(
      `Guard score ${args.score} is below the company risk budget of ${policy.maxRiskScore}.`,
    );
  const requiresReview =
    Boolean(args.highBlast) && policy.requireReviewForHighBlast && args.verdict !== "safe";
  return {
    allowed: reasons.length === 0,
    blocked: reasons.length > 0,
    reasons,
    requiresReview,
    owner,
  };
}

#!/usr/bin/env bash
# Applies the repository's settings: merge options, security features, the
# actions workflows may use, the release environment, and the rulesets that
# protect main, branch names and tags. Safe to rerun: it overwrites what it
# manages and leaves the rest alone.
#
#   scripts/github-settings.sh [owner/repo]
#
# Needs gh logged in as a repo admin.
set -euo pipefail

repo="${1:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
actions_app=15368 # GitHub Actions

# What people see first, and the topic Orca's plugin catalog searches for.
gh api -X PATCH "repos/$repo" --silent \
  -f description="Orca plugin that exports workspace and agent lifecycle as OpenTelemetry logs, metrics and traces." \
  -f homepage="https://github.com/stablyai/orca"
gh api -X PUT "repos/$repo/topics" --input - --silent <<<'{"names": [
  "orca-plugin", "orca", "opentelemetry", "otlp", "observability",
  "grafana", "prometheus", "ai-agents", "claude-code", "coding-agents"
]}'

# Squash only; the squash commit is the pull request title (checked to be a
# Conventional Commit by the pr workflow, and the source of the release
# notes) with the pull request body as its body.
gh api -X PATCH "repos/$repo" --silent \
  -F allow_squash_merge=true \
  -F allow_merge_commit=false \
  -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true \
  -F allow_update_branch=true \
  -f squash_merge_commit_title=PR_TITLE \
  -f squash_merge_commit_message=PR_BODY \
  -F has_wiki=false \
  -F has_projects=false \
  -F has_discussions=false

# Security reports arrive privately (SECURITY.md), and Dependabot raises
# alerts and opens fixes for vulnerable dependencies.
gh api -X PUT "repos/$repo/private-vulnerability-reporting" --silent
gh api -X PUT "repos/$repo/vulnerability-alerts" --silent
gh api -X PUT "repos/$repo/automated-security-fixes" --silent
gh api -X PATCH "repos/$repo" --input - --silent <<<'{"security_and_analysis": {
  "secret_scanning_non_provider_patterns": {"status": "enabled"},
  "secret_scanning_validity_checks": {"status": "enabled"}
}}' || echo "warning: could not enable generic secret patterns and validity checks" >&2

# Workflows from anyone without write access wait for a maintainer's approval.
gh api -X PUT "repos/$repo/actions/permissions/fork-pr-contributor-approval" \
  -f approval_policy=all_external_contributors --silent

# Workflows may only use actions pinned to a full commit SHA, from GitHub or
# from this list. Adding an action to a workflow means adding it here.
gh api -X PUT "repos/$repo/actions/permissions" --silent \
  -F enabled=true -f allowed_actions=selected -F sha_pinning_required=true
gh api -X PUT "repos/$repo/actions/permissions/selected-actions" --input - --silent <<<'{
  "github_owned_allowed": true,
  "verified_allowed": false,
  "patterns_allowed": [
    "amannn/action-semantic-pull-request@*",
    "googleapis/release-please-action@*",
    "ossf/scorecard-action@*"
  ]
}'

# The release environment holds the key of the GitHub App release-please acts
# as (CONTRIBUTING.md, Releases). Only workflow runs on main can use it, so a
# pull request never sees it.
gh api -X PUT "repos/$repo/environments/release" --input - --silent <<<'{
  "deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}
}'
if ! gh api "repos/$repo/environments/release/deployment-branch-policies" \
  --jq '.branch_policies[].name' | grep -qxF main; then
  gh api -X POST "repos/$repo/environments/release/deployment-branch-policies" \
    -f name=main -f type=branch --silent
fi

# The project site is built and deployed by .github/workflows/pages.yml, and
# only runs on main may deploy it.
if gh api "repos/$repo/pages" --silent 2>/dev/null; then
  gh api -X PUT "repos/$repo/pages" -f build_type=workflow --silent
else
  gh api -X POST "repos/$repo/pages" -f build_type=workflow --silent
fi
gh api -X PUT "repos/$repo/environments/github-pages" --input - --silent <<<'{
  "deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}
}'
if ! gh api "repos/$repo/environments/github-pages/deployment-branch-policies" \
  --jq '.branch_policies[].name' | grep -qxF main; then
  gh api -X POST "repos/$repo/environments/github-pages/deployment-branch-policies" \
    -f name=main -f type=branch --silent
fi

# Creates the ruleset named $1, or replaces it, with the JSON on stdin.
apply_ruleset() {
  local id
  id=$(gh api "repos/$repo/rulesets" --jq ".[] | select(.name == \"$1\") | .id")
  if [ -n "$id" ]; then
    gh api -X PUT "repos/$repo/rulesets/$id" --input - --silent
  else
    gh api -X POST "repos/$repo/rulesets" --input - --silent
  fi
}

# Trunk-based: main only changes through a squash-merged pull request whose
# required checks pass on a branch up to date with main, with every review
# thread resolved. Its history stays linear.
apply_ruleset main <<JSON
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": {"ref_name": {"include": ["~DEFAULT_BRANCH"], "exclude": []}},
  "bypass_actors": [],
  "rules": [
    {"type": "deletion"},
    {"type": "non_fast_forward"},
    {"type": "required_linear_history"},
    {"type": "pull_request", "parameters": {
      "required_approving_review_count": 0,
      "dismiss_stale_reviews_on_push": false,
      "require_code_owner_review": false,
      "require_last_push_approval": false,
      "required_review_thread_resolution": true,
      "allowed_merge_methods": ["squash"]
    }},
    {"type": "required_status_checks", "parameters": {
      "strict_required_status_checks_policy": true,
      "required_status_checks": [
        {"context": "check", "integration_id": $actions_app},
        {"context": "pr-title", "integration_id": $actions_app},
        {"context": "pr-template", "integration_id": $actions_app},
        {"context": "pr-base", "integration_id": $actions_app},
        {"context": "pr-issue", "integration_id": $actions_app}
      ]
    }}
  ]
}
JSON

# Short-lived branches follow a few name patterns: the Orca worktree prefix
# (the owner's login), a Conventional Commit type, Dependabot's,
# release-please's, or GitHub's Revert button's (revert-123-...). A branch
# named like a release tag (v1.2.3) cannot exist. People outside the repo push
# to their forks, so this only binds the maintainer, the agents and the bots.
apply_ruleset branch-names <<JSON
{
  "name": "branch-names",
  "target": "branch",
  "enforcement": "active",
  "conditions": {"ref_name": {
    "include": ["~ALL"],
    "exclude": [
      "~DEFAULT_BRANCH",
      "refs/heads/${repo%%/*}/**",
      "refs/heads/feat/**", "refs/heads/fix/**", "refs/heads/docs/**", "refs/heads/chore/**",
      "refs/heads/perf/**", "refs/heads/build/**", "refs/heads/style/**", "refs/heads/revert/**",
      "refs/heads/ci/**", "refs/heads/refactor/**", "refs/heads/test/**",
      "refs/heads/dependabot/**", "refs/heads/release-please--**", "refs/heads/revert-**"
    ]
  }},
  "rules": [{"type": "creation"}]
}
JSON

# A tag never moves or disappears once pushed, and a release cannot change
# once published, so a version always means the same code. release-please
# creates the tags.
apply_ruleset tags <<'JSON'
{
  "name": "tags",
  "target": "tag",
  "enforcement": "active",
  "conditions": {"ref_name": {"include": ["~ALL"], "exclude": []}},
  "bypass_actors": [],
  "rules": [{"type": "update"}, {"type": "deletion"}]
}
JSON
gh api -X PUT "repos/$repo/immutable-releases" --silent

echo "Applied the repository settings and rulesets to $repo."

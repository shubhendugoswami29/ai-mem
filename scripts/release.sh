#!/bin/sh
# Bump ai-mem version, run tests, commit, create an annotated v* tag, and push to GitHub
# to trigger .github/workflows/release.yml (cross-platform binaries + checksums + GitHub Release).
#
# Usage:
#   ./scripts/release.sh patch
#   ./scripts/release.sh minor
#   ./scripts/release.sh major
#   ./scripts/release.sh 0.3.0
#   ./scripts/release.sh v0.3.0 --dry-run

set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

BUMP_ARG=""
DRY_RUN=0
SKIP_TESTS=0
ALLOW_BRANCH=0
YES=0

for arg in "$@"; do
  case "$arg" in
    --dry-run)
      DRY_RUN=1
      ;;
    --skip-tests)
      SKIP_TESTS=1
      ;;
    --allow-branch)
      ALLOW_BRANCH=1
      ;;
    -y|--yes)
      YES=1
      ;;
    -h|--help)
      cat <<EOF
ai-mem release script

Usage:
  ./scripts/release.sh <patch|minor|major|X.Y.Z|vX.Y.Z> [options]

Options:
  --dry-run       Show what would happen without modifying files, tagging, or pushing
  --skip-tests    Skip running bun test before releasing
  --allow-branch  Allow releasing from a branch other than main
  -y, --yes       Skip interactive confirmation prompt
EOF
      exit 0
      ;;
    -*)
      printf "\033[1;31merror:\033[0m Unknown option: %s\n" "$arg" >&2
      exit 1
      ;;
    *)
      if [ -z "$BUMP_ARG" ]; then
        BUMP_ARG="$arg"
      else
        printf "\033[1;31merror:\033[0m Unexpected argument: %s\n" "$arg" >&2
        exit 1
      fi
      ;;
  esac
done

info() { printf "\033[1;34m==>\033[0m %s\n" "$*"; }
ok()   { printf "\033[1;32m  ✓\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m  !\033[0m %s\n" "$*"; }
fail() { printf "\033[1;31merror:\033[0m %s\n" "$*" >&2; exit 1; }

[ -n "$BUMP_ARG" ] || fail "Missing version argument. Usage: ./scripts/release.sh <patch|minor|major|X.Y.Z>"

if ! command -v bun >/dev/null 2>&1; then
  if [ -x "$HOME/.bun/bin/bun" ]; then
    export PATH="$HOME/.bun/bin:$PATH"
  elif [ -x "/opt/homebrew/bin/bun" ]; then
    export PATH="/opt/homebrew/bin:$PATH"
  else
    fail "bun is required"
  fi
fi

cd "$REPO_ROOT"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" != "main" ] && [ "$ALLOW_BRANCH" != "1" ]; then
  fail "You are on branch '$BRANCH'. Switch to 'main' (or pass --allow-branch) before releasing."
fi

if [ -n "$(git status --porcelain)" ]; then
  fail "Working tree has uncommitted changes. Commit or stash them first."
fi

CURRENT_VERSION="$(bun -e 'import pkg from "./package.json"; console.log(pkg.version);')"
NEXT_VERSION="$(bun -e '
const cur = process.argv[1];
const bump = process.argv[2].replace(/^v/i, "");
const m = cur.match(/^(\d+)\.(\d+)\.(\d+)/);
if (!m) { console.error("Invalid current version: " + cur); process.exit(1); }
let [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
if (bump === "patch") pat += 1;
else if (bump === "minor") { min += 1; pat = 0; }
else if (bump === "major") { maj += 1; min = 0; pat = 0; }
else if (/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(bump)) {
  console.log(bump);
  process.exit(0);
} else {
  console.error("Invalid version or bump keyword: " + bump);
  process.exit(1);
}
console.log(`${maj}.${min}.${pat}`);
' "$CURRENT_VERSION" "$BUMP_ARG")"

TAG="v$NEXT_VERSION"

if git rev-parse "$TAG" >/dev/null 2>&1; then
  fail "Tag $TAG already exists locally."
fi

info "Preparing release: v$CURRENT_VERSION -> $TAG (branch: $BRANCH)"

if [ "$DRY_RUN" = "1" ]; then
  ok "[dry-run] Would run bun test & bun run build"
  ok "[dry-run] Would bump package.json version to $NEXT_VERSION"
  ok "[dry-run] Would commit 'chore: release $TAG' and create annotated tag $TAG"
  ok "[dry-run] Would push origin $BRANCH and tag $TAG"
  exit 0
fi

if [ "$YES" != "1" ]; then
  printf "Proceed with releasing %s from branch %s? [y/N] " "$TAG" "$BRANCH"
  read -r CONFIRM
  case "$CONFIRM" in
    y|Y|yes|YES) ;;
    *) fail "Release cancelled." ;;
  esac
fi

if [ "$SKIP_TESTS" != "1" ]; then
  info "Running test suite..."
  bun test
  ok "All tests passed"
fi

info "Verifying standalone build..."
bun run build >/dev/null
ok "Build succeeded"

info "Updating package.json version -> $NEXT_VERSION..."
bun -e '
import { readFileSync, writeFileSync } from "node:fs";
const path = "./package.json";
const next = process.argv[1];
const raw = readFileSync(path, "utf8");
const updated = raw.replace(/"version":\s*"[^"]+"/, `"version": "${next}"`);
writeFileSync(path, updated, "utf8");
' "$NEXT_VERSION"
ok "Updated package.json"

info "Committing & tagging $TAG..."
git add package.json
git commit -m "chore: release $TAG"
git tag -a "$TAG" -m "Release $TAG"
ok "Created commit and annotated tag $TAG"

info "Pushing $BRANCH and $TAG to origin..."
git push origin "$BRANCH" "$TAG"
ok "Pushed $BRANCH and $TAG"

REPO_URL="$(git remote get-url origin | sed 's/\.git$//' | sed 's|^ssh://git@github.com/|https://github.com/|' | sed 's|^git@github.com:|https://github.com/|')"
echo ""
ok "Release $TAG triggered!"
printf "  Actions: %s/actions\n" "$REPO_URL"
printf "  Release: %s/releases/tag/%s\n" "$REPO_URL" "$TAG"

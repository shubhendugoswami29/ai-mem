#!/bin/sh
# Build ai-mem from the current local checkout, install ~/.local/bin/ai-mem,
# wire harness plugins/extensions, restart ai-memd, and run ai-mem doctor.
#
# Usage:
#   ./scripts/install-local.sh
#   ./scripts/install-local.sh --agy --pi
#   ./scripts/install-local.sh --skip-tests --no-restart

set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"
INSTALL_DIR="${AI_MEM_INSTALL_DIR:-$HOME/.local/bin}"
BIN_PATH="$INSTALL_DIR/ai-mem"

HARNESS_FLAGS=""
SKIP_TESTS=0
NO_RESTART=0

for arg in "$@"; do
  case "$arg" in
    --all|--claude|--codex|--agy|--pi)
      HARNESS_FLAGS="$HARNESS_FLAGS $arg"
      ;;
    --skip-tests)
      SKIP_TESTS=1
      ;;
    --no-restart)
      NO_RESTART=1
      ;;
    -h|--help)
      cat <<EOF
ai-mem local installer (builds from current checkout)

Usage:
  ./scripts/install-local.sh [options]

Options:
  --all          Wire all harnesses: Antigravity, Claude Code, Codex CLI, Pi (default)
  --agy          Wire Antigravity CLI plugin only
  --claude       Wire Claude Code plugin + global hooks/MCP only
  --codex        Wire OpenAI Codex CLI plugin + global hooks/MCP only
  --pi           Wire Pi coding agent native extension + skill/rules only
  --skip-tests   Skip running bun test before building
  --no-restart   Skip restarting ai-memd after installing
EOF
      exit 0
      ;;
    *)
      printf "\033[1;31merror:\033[0m Unknown option: %s\n" "$arg" >&2
      exit 1
      ;;
  esac
done

if [ -z "$HARNESS_FLAGS" ]; then
  HARNESS_FLAGS="--all"
fi

info() { printf "\033[1;34m==>\033[0m %s\n" "$*"; }
ok()   { printf "\033[1;32m  ✓\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m  !\033[0m %s\n" "$*"; }
fail() { printf "\033[1;31merror:\033[0m %s\n" "$*" >&2; exit 1; }

# Ensure bun is reachable even in minimal shells
if ! command -v bun >/dev/null 2>&1; then
  if [ -x "$HOME/.bun/bin/bun" ]; then
    export PATH="$HOME/.bun/bin:$PATH"
  elif [ -x "/opt/homebrew/bin/bun" ]; then
    export PATH="/opt/homebrew/bin:$PATH"
  else
    fail "bun is required (install from https://bun.sh)"
  fi
fi

cd "$REPO_ROOT"

if [ ! -d "$REPO_ROOT/node_modules" ]; then
  info "Installing workspace dependencies..."
  bun install
fi

if [ "$SKIP_TESTS" != "1" ]; then
  info "Running test suite..."
  bun test
  ok "All tests passed"
fi

info "Building standalone binary (dist/ai-mem)..."
bun run build
[ -f "$REPO_ROOT/dist/ai-mem" ] || fail "Build did not produce dist/ai-mem"
ok "Built dist/ai-mem"

info "Installing binary -> $BIN_PATH..."
mkdir -p "$INSTALL_DIR"
# Remove old binary before copying to avoid Apple Silicon AMFI vnode signature cache kills
rm -f "$BIN_PATH"
cp "$REPO_ROOT/dist/ai-mem" "$BIN_PATH"
chmod 755 "$BIN_PATH"

if [ "$(uname -s)" = "Darwin" ] && command -v codesign >/dev/null 2>&1; then
  codesign --force -s - "$BIN_PATH" >/dev/null 2>&1 || warn "codesign skipped"
fi
ok "Installed $BIN_PATH ($("$BIN_PATH" --version 2>/dev/null | head -n 1 || echo "ready"))"

info "Wiring harness integrations (${HARNESS_FLAGS# })..."
# shellcheck disable=SC2086
"$BIN_PATH" install $HARNESS_FLAGS --binary "$BIN_PATH"

if [ "$NO_RESTART" != "1" ]; then
  info "Restarting ai-memd daemon..."
  # Stop any existing daemon (whether started via launchd or `ai-mem daemon start`)
  "$BIN_PATH" daemon stop >/dev/null 2>&1 || true
  pkill -f "ai-mem daemon run" >/dev/null 2>&1 || true
  sleep 1
  PLIST="$HOME/Library/LaunchAgents/com.ai-mem.daemon.plist"
  if [ "$(uname -s)" = "Darwin" ] && [ -f "$PLIST" ]; then
    launchctl kickstart -k "gui/$(id -u)/com.ai-mem.daemon" >/dev/null 2>&1 || "$BIN_PATH" daemon start
    ok "Restarted ai-memd (launchd)"
  else
    "$BIN_PATH" daemon start
  fi
fi

echo ""
"$BIN_PATH" doctor || true

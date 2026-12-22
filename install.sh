#!/bin/sh
# ai-mem one-line installer (Claude Code, OpenAI Codex CLI, Antigravity CLI, Pi)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/shubhendugoswami29/ai-mem/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/shubhendugoswami29/ai-mem/main/install.sh | sh -s -- --codex --agy --pi
#
# Environment overrides:
#   AI_MEM_REPO        GitHub repo slug (default: shubhendugoswami29/ai-mem)
#   AI_MEM_VERSION     Release tag or "latest" (default: latest)
#   AI_MEM_INSTALL_DIR Target binary directory (default: $HOME/.local/bin)
#   AI_MEM_NO_SERVICE  Set to 1 to skip launchd/daemon startup
#   AI_MEM_NO_IMPORT   Set to 1 to skip auto-importing claude-mem and Claude Code memory

set -eu

REPO="${AI_MEM_REPO:-shubhendugoswami29/ai-mem}"
VERSION="${AI_MEM_VERSION:-latest}"
INSTALL_DIR="${AI_MEM_INSTALL_DIR:-$HOME/.local/bin}"
BIN_PATH="$INSTALL_DIR/ai-mem"
NO_SERVICE="${AI_MEM_NO_SERVICE:-0}"
NO_IMPORT="${AI_MEM_NO_IMPORT:-0}"
HARNESS_FLAGS=""

for arg in "$@"; do
  case "$arg" in
    --all|--claude|--codex|--agy|--pi)
      HARNESS_FLAGS="$HARNESS_FLAGS $arg"
      ;;
    --no-service)
      NO_SERVICE=1
      ;;
    --no-import)
      NO_IMPORT=1
      ;;
    -h|--help)
      cat <<EOF
ai-mem installer

Usage:
  curl -fsSL https://raw.githubusercontent.com/$REPO/main/install.sh | sh
  curl -fsSL https://raw.githubusercontent.com/$REPO/main/install.sh | sh -s -- [options]

Options:
  --all          Install plugins for Antigravity, Claude Code, Codex CLI, and Pi (default)
  --agy          Install Antigravity CLI plugin only
  --claude       Install Claude Code plugin + global hooks/MCP only
  --codex        Install OpenAI Codex CLI plugin + global hooks/MCP only
  --pi           Install Pi coding agent native extension + skill/rules only
  --no-service   Skip macOS launchd / background daemon startup
  --no-import    Never auto-import existing claude-mem or Claude Code memory
EOF
      exit 0
      ;;
  esac
done

if [ -z "$HARNESS_FLAGS" ]; then
  HARNESS_FLAGS="--all"
fi

info()  { printf "\033[1;34m==>\033[0m %s\n" "$*"; }
ok()    { printf "\033[1;32m  ✓\033[0m %s\n" "$*"; }
warn()  { printf "\033[1;33m  !\033[0m %s\n" "$*"; }
fail()  { printf "\033[1;31merror:\033[0m %s\n" "$*" >&2; exit 1; }

detect_platform() {
  OS_RAW="$(uname -s)"
  ARCH_RAW="$(uname -m)"

  case "$OS_RAW" in
    Darwin) OS="darwin" ;;
    Linux)  OS="linux" ;;
    *)      fail "Unsupported OS: $OS_RAW (supported: macOS, Linux)" ;;
  esac

  case "$ARCH_RAW" in
    arm64|aarch64) ARCH="arm64" ;;
    x86_64|amd64)  ARCH="x64" ;;
    *)             fail "Unsupported architecture: $ARCH_RAW (supported: arm64, x64)" ;;
  esac

  TARGET="${OS}-${ARCH}"
}

download_release_binary() {
  ASSET="ai-mem-${TARGET}"
  if [ "$VERSION" = "latest" ]; then
    BASE_URL="https://github.com/${REPO}/releases/latest/download"
  else
    BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"
  fi

  TMP_DIR="$(mktemp -d)"
  TMP_BIN="$TMP_DIR/$ASSET"
  TMP_SUM="$TMP_DIR/checksums.txt"

  info "Checking prebuilt binary (${ASSET}) from github.com/${REPO}..."
  if curl -fsSL "${BASE_URL}/${ASSET}" -o "$TMP_BIN" 2>/dev/null; then
    # Verify checksum if checksums.txt is published alongside the release
    if curl -fsSL "${BASE_URL}/checksums.txt" -o "$TMP_SUM" 2>/dev/null; then
      EXPECTED="$(grep "  ${ASSET}\$" "$TMP_SUM" | awk '{print $1}' || true)"
      if [ -n "$EXPECTED" ]; then
        if command -v shasum >/dev/null 2>&1; then
          ACTUAL="$(shasum -a 256 "$TMP_BIN" | awk '{print $1}')"
        elif command -v sha256sum >/dev/null 2>&1; then
          ACTUAL="$(sha256sum "$TMP_BIN" | awk '{print $1}')"
        else
          ACTUAL=""
        fi
        if [ -n "$ACTUAL" ] && [ "$ACTUAL" != "$EXPECTED" ]; then
          rm -rf "$TMP_DIR"
          fail "Checksum mismatch for ${ASSET} (expected ${EXPECTED}, got ${ACTUAL})"
        fi
        ok "SHA-256 checksum verified"
      fi
    fi

    install_binary_file "$TMP_BIN"
    rm -rf "$TMP_DIR"
    return 0
  fi

  rm -rf "$TMP_DIR"
  return 1
}

build_from_source() {
  info "No prebuilt release found yet — building from source..."

  if ! command -v git >/dev/null 2>&1; then
    fail "git is required to build from source"
  fi

  if ! command -v bun >/dev/null 2>&1; then
    info "Installing Bun runtime..."
    curl -fsSL https://bun.sh/install | bash
    export BUN_INSTALL="$HOME/.bun"
    export PATH="$BUN_INSTALL/bin:$PATH"
  fi

  command -v bun >/dev/null 2>&1 || fail "bun not found on PATH after installation"

  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT

  git clone --depth 1 "https://github.com/${REPO}.git" "$TMP_DIR/ai-mem"
  (
    cd "$TMP_DIR/ai-mem"
    bun install
    bun run build
  )

  install_binary_file "$TMP_DIR/ai-mem/dist/ai-mem"
}

install_binary_file() {
  SRC_FILE="$1"
  mkdir -p "$INSTALL_DIR"
  # Remove old binary before copying to avoid Apple Silicon AMFI vnode signature cache kills
  rm -f "$BIN_PATH"
  cp "$SRC_FILE" "$BIN_PATH"
  chmod 755 "$BIN_PATH"

  if [ "$OS" = "darwin" ] && command -v codesign >/dev/null 2>&1; then
    codesign --force -s - "$BIN_PATH" >/dev/null 2>&1 || true
  fi

  ok "Installed binary -> $BIN_PATH"
}

main() {
  detect_platform
  info "Installing ai-mem for ${TARGET}..."

  if ! download_release_binary; then
    build_from_source
  fi

  # Saved to config.json so the daemon honors it on every start
  if [ "$NO_IMPORT" = "1" ]; then
    HARNESS_FLAGS="$HARNESS_FLAGS --no-import"
  fi

  info "Wiring harness plugins (${HARNESS_FLAGS# })..."
  # shellcheck disable=SC2086
  "$BIN_PATH" install $HARNESS_FLAGS --binary "$BIN_PATH"

  if [ "$NO_IMPORT" != "1" ] && [ -f "$HOME/.claude-mem/claude-mem.db" ]; then
    info "Detected existing ~/.claude-mem/claude-mem.db — migrating history..."
    "$BIN_PATH" import-claude-mem || warn "claude-mem import skipped"
  fi

  if [ "$NO_SERVICE" != "1" ]; then
    # Stop any running daemon from a previous installation so the new binary takes over
    "$BIN_PATH" daemon stop >/dev/null 2>&1 || true
    pkill -f "ai-mem daemon run" >/dev/null 2>&1 || true
    sleep 1
    if [ "$OS" = "darwin" ]; then
      info "Installing macOS launchd auto-start daemon..."
      "$BIN_PATH" service install --binary "$BIN_PATH" || warn "launchd install skipped"
      if ! "$BIN_PATH" daemon status 2>/dev/null | grep -q '"running": true'; then
        "$BIN_PATH" daemon start || warn "daemon start skipped"
      fi
    else
      info "Starting ai-mem background daemon..."
      "$BIN_PATH" daemon start || warn "daemon start skipped"
    fi
  fi

  echo ""
  "$BIN_PATH" doctor || true

  case ":$PATH:" in
    *":$INSTALL_DIR:"*) ;;
    *)
      echo ""
      warn "$INSTALL_DIR is not in your PATH. Add this to your shell profile (~/.zshrc or ~/.bashrc):"
      printf "    export PATH=\"%s:\$PATH\"\n" "$INSTALL_DIR"
      ;;
  esac

  echo ""
  ok "ai-mem is ready! Live viewer: http://127.0.0.1:37888"
}

main "$@"

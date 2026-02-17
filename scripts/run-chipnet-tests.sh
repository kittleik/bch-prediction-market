#!/usr/bin/env bash
#
# run-chipnet-tests.sh — Run all 8 simulator scenarios on chipnet and produce a detailed report.
#
# Usage:
#   npm run test:chipnet
#   bash scripts/run-chipnet-tests.sh
#   bash scripts/run-chipnet-tests.sh crossBookBasic priceImprovement   # run specific scenarios
#
# Prerequisites:
#   - Coordinator running on port 3002 (npm run coordinator)
#   - Orderbook running on port 3003 (npm run orderbook)
#   - jq installed (brew install jq)
#
set -euo pipefail

COORDINATOR_URL="${COORDINATOR_URL:-http://localhost:3002}"
POLL_INTERVAL=5  # seconds between status polls
REPORT_DIR="test-reports/chipnet"

ALL_SCENARIOS=(
  crossBookBasic
  priceImprovement
  orderCancellation
  secondaryTrading
  fullLifecycle
  marketOrders
  stressTest
  multiOutcome
)

# Allow running specific scenarios via CLI args
if [ $# -gt 0 ]; then
  SCENARIOS=("$@")
else
  SCENARIOS=("${ALL_SCENARIOS[@]}")
fi

# --- Colors ---
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m' # No Color

# --- Helpers ---
log()  { echo -e "${CYAN}[runner]${NC} $*"; }
pass() { echo -e "${GREEN}  PASS${NC} $*"; }
fail() { echo -e "${RED}  FAIL${NC} $*"; }
warn() { echo -e "${YELLOW}  WARN${NC} $*"; }

timestamp() { date -u +"%Y-%m-%dT%H-%M-%S"; }
timestamp_human() { date -u +"%Y-%m-%d %H:%M:%S UTC"; }

# --- Pre-flight ---
log "Checking coordinator at ${COORDINATOR_URL}..."
if ! curl -sf "${COORDINATOR_URL}/simulator/scenarios" > /dev/null 2>&1; then
  echo -e "${RED}ERROR: Coordinator not reachable at ${COORDINATOR_URL}${NC}"
  echo "Start it with: npm run coordinator"
  exit 1
fi
log "Coordinator is running."

# Ensure report directory exists
mkdir -p "${REPORT_DIR}"

# --- Report setup ---
REPORT_TIMESTAMP=$(timestamp)
REPORT_FILE="${REPORT_DIR}/${REPORT_TIMESTAMP}.md"
SUITE_START=$(date +%s)

# Accumulate per-scenario data
declare -a SCENARIO_IDS=()
declare -a SCENARIO_NAMES=()
declare -a SCENARIO_STATUSES=()
declare -a SCENARIO_PASSED=()
declare -a SCENARIO_FAILED=()
declare -a SCENARIO_TOTAL=()
declare -a SCENARIO_DURATIONS=()
declare -a SCENARIO_RUN_IDS=()
declare -a SCENARIO_ERRORS=()

TOTAL_PASSED=0
TOTAL_FAILED=0
TOTAL_ASSERTIONS=0
SUITE_FAILURES=0

# Store full JSON results for each scenario (for detailed report)
RESULTS_DIR=$(mktemp -d)
trap "rm -rf ${RESULTS_DIR}" EXIT

# --- Run each scenario ---
echo ""
echo -e "${BOLD}═══════════════════════════════════════════════════════${NC}"
echo -e "${BOLD}  BCH Prediction Market — Chipnet Test Suite${NC}"
echo -e "${BOLD}  $(timestamp_human)${NC}"
echo -e "${BOLD}═══════════════════════════════════════════════════════${NC}"
echo ""

for i in "${!SCENARIOS[@]}"; do
  SCENARIO="${SCENARIOS[$i]}"
  NUM=$((i + 1))
  TOTAL=${#SCENARIOS[@]}

  echo -e "${BOLD}[${NUM}/${TOTAL}] ${SCENARIO}${NC}"

  # Start the scenario
  START_RESP=$(curl -sf -X POST "${COORDINATOR_URL}/simulator/start" \
    -H "Content-Type: application/json" \
    -d "{\"scenarioId\":\"${SCENARIO}\"}" 2>&1) || {
    fail "Failed to start: ${START_RESP}"
    SCENARIO_IDS+=("$SCENARIO")
    SCENARIO_NAMES+=("$SCENARIO")
    SCENARIO_STATUSES+=("error")
    SCENARIO_PASSED+=(0)
    SCENARIO_FAILED+=(0)
    SCENARIO_TOTAL+=(0)
    SCENARIO_DURATIONS+=(0)
    SCENARIO_RUN_IDS+=("")
    SCENARIO_ERRORS+=("Failed to start: ${START_RESP}")
    SUITE_FAILURES=$((SUITE_FAILURES + 1))
    echo ""
    continue
  }

  RUN_ID=$(echo "$START_RESP" | jq -r '.runId // empty')
  if [ -z "$RUN_ID" ]; then
    fail "No runId returned: ${START_RESP}"
    SCENARIO_IDS+=("$SCENARIO")
    SCENARIO_NAMES+=("$SCENARIO")
    SCENARIO_STATUSES+=("error")
    SCENARIO_PASSED+=(0)
    SCENARIO_FAILED+=(0)
    SCENARIO_TOTAL+=(0)
    SCENARIO_DURATIONS+=(0)
    SCENARIO_RUN_IDS+=("")
    SCENARIO_ERRORS+=("No runId: ${START_RESP}")
    SUITE_FAILURES=$((SUITE_FAILURES + 1))
    echo ""
    continue
  fi

  log "Started run ${DIM}${RUN_ID}${NC}"

  # Poll until done
  SCENARIO_START=$(date +%s)
  LAST_STEP=""
  while true; do
    sleep $POLL_INTERVAL
    STATUS_RESP=$(curl -sf "${COORDINATOR_URL}/simulator/status" 2>/dev/null) || {
      warn "Status poll failed, retrying..."
      continue
    }

    ENGINE_STATUS=$(echo "$STATUS_RESP" | jq -r '.status')
    RUN_STATUS=$(echo "$STATUS_RESP" | jq -r '.currentRun.status // "unknown"')
    CURRENT_STEP=$(echo "$STATUS_RESP" | jq -r '.currentRun.steps[-1].name // "starting"')
    STEP_COUNT=$(echo "$STATUS_RESP" | jq -r '.currentRun.steps | length')
    ASSERTION_COUNT=$(echo "$STATUS_RESP" | jq -r '.currentRun.assertions | length')

    # Print step progress if changed
    if [ "$CURRENT_STEP" != "$LAST_STEP" ]; then
      echo -e "  ${DIM}Step ${STEP_COUNT}: ${CURRENT_STEP}${NC}"
      LAST_STEP="$CURRENT_STEP"
    fi

    # Check if done
    if [ "$ENGINE_STATUS" != "running" ] || [ "$RUN_STATUS" = "completed" ] || [ "$RUN_STATUS" = "failed" ] || [ "$RUN_STATUS" = "stopped" ]; then
      break
    fi
  done

  SCENARIO_END=$(date +%s)
  DURATION=$((SCENARIO_END - SCENARIO_START))

  # Get full results
  RESULTS=$(curl -sf "${COORDINATOR_URL}/simulator/results/${RUN_ID}" 2>/dev/null) || RESULTS="$STATUS_RESP"

  # Save full results JSON for report generation
  echo "$RESULTS" > "${RESULTS_DIR}/${SCENARIO}.json"

  # Extract counts
  PASSED=$(echo "$RESULTS" | jq '[.assertions // [] | .[] | select(.status=="passed")] | length')
  FAILED_COUNT=$(echo "$RESULTS" | jq '[.assertions // [] | .[] | select(.status=="failed")] | length')
  TOTAL_COUNT=$(echo "$RESULTS" | jq '.assertions // [] | length')
  FINAL_STATUS=$(echo "$RESULTS" | jq -r '.status // "unknown"')
  SCENARIO_NAME=$(echo "$RESULTS" | jq -r '.scenarioName // .scenarioId // "unknown"')
  ERROR_MSG=$(echo "$RESULTS" | jq -r '.error // empty')

  # Accumulate
  SCENARIO_IDS+=("$SCENARIO")
  SCENARIO_NAMES+=("$SCENARIO_NAME")
  SCENARIO_STATUSES+=("$FINAL_STATUS")
  SCENARIO_PASSED+=("$PASSED")
  SCENARIO_FAILED+=("$FAILED_COUNT")
  SCENARIO_TOTAL+=("$TOTAL_COUNT")
  SCENARIO_DURATIONS+=("$DURATION")
  SCENARIO_RUN_IDS+=("$RUN_ID")
  SCENARIO_ERRORS+=("${ERROR_MSG:-}")

  TOTAL_PASSED=$((TOTAL_PASSED + PASSED))
  TOTAL_FAILED=$((TOTAL_FAILED + FAILED_COUNT))
  TOTAL_ASSERTIONS=$((TOTAL_ASSERTIONS + TOTAL_COUNT))

  if [ "$FINAL_STATUS" = "completed" ] && [ "$FAILED_COUNT" -eq 0 ]; then
    pass "${SCENARIO_NAME} — ${PASSED}/${TOTAL_COUNT} assertions (${DURATION}s)"
  else
    fail "${SCENARIO_NAME} — ${PASSED}/${TOTAL_COUNT} passed, ${FAILED_COUNT} failed (${DURATION}s)"
    if [ -n "${ERROR_MSG:-}" ]; then
      echo -e "  ${RED}Error: ${ERROR_MSG}${NC}"
    fi
    SUITE_FAILURES=$((SUITE_FAILURES + 1))
  fi

  echo ""
done

SUITE_END=$(date +%s)
SUITE_DURATION=$((SUITE_END - SUITE_START))

# --- Terminal Summary ---
echo -e "${BOLD}═══════════════════════════════════════════════════════${NC}"
echo -e "${BOLD}  Summary${NC}"
echo -e "${BOLD}═══════════════════════════════════════════════════════${NC}"
echo ""
printf "  %-30s %6s %6s %8s %10s\n" "Scenario" "Pass" "Fail" "Status" "Duration"
printf "  %-30s %6s %6s %8s %10s\n" "------------------------------" "------" "------" "--------" "----------"
for i in "${!SCENARIO_IDS[@]}"; do
  STATUS_ICON="PASS"
  if [ "${SCENARIO_STATUSES[$i]}" != "completed" ] || [ "${SCENARIO_FAILED[$i]}" -gt 0 ]; then
    STATUS_ICON="FAIL"
  fi
  printf "  %-30s %6s %6s %8s %8ss\n" \
    "${SCENARIO_IDS[$i]}" \
    "${SCENARIO_PASSED[$i]}" \
    "${SCENARIO_FAILED[$i]}" \
    "$STATUS_ICON" \
    "${SCENARIO_DURATIONS[$i]}"
done
echo ""
echo -e "  ${BOLD}Total: ${TOTAL_PASSED}/${TOTAL_ASSERTIONS} assertions passed in ${SUITE_DURATION}s${NC}"

if [ $SUITE_FAILURES -eq 0 ]; then
  echo -e "  ${GREEN}${BOLD}ALL SCENARIOS PASSED${NC}"
else
  echo -e "  ${RED}${BOLD}${SUITE_FAILURES} SCENARIO(S) FAILED${NC}"
fi
echo ""

# --- Generate Markdown Report ---
{
  echo "# Chipnet Test Report"
  echo ""
  echo "**Date:** $(timestamp_human)"
  echo "**Duration:** ${SUITE_DURATION}s"
  echo "**Result:** ${TOTAL_PASSED}/${TOTAL_ASSERTIONS} assertions passed"
  if [ $SUITE_FAILURES -eq 0 ]; then
    echo "**Status:** ALL PASSED"
  else
    echo "**Status:** ${SUITE_FAILURES} SCENARIO(S) FAILED"
  fi
  echo ""
  echo "---"
  echo ""

  # Summary table
  echo "## Summary"
  echo ""
  echo "| # | Scenario | Assertions | Status | Duration |"
  echo "|---|----------|------------|--------|----------|"
  for i in "${!SCENARIO_IDS[@]}"; do
    NUM=$((i + 1))
    if [ "${SCENARIO_STATUSES[$i]}" = "completed" ] && [ "${SCENARIO_FAILED[$i]}" -eq 0 ]; then
      STATUS_STR="PASS"
    else
      STATUS_STR="FAIL"
    fi
    echo "| ${NUM} | ${SCENARIO_NAMES[$i]} | ${SCENARIO_PASSED[$i]}/${SCENARIO_TOTAL[$i]} | ${STATUS_STR} | ${SCENARIO_DURATIONS[$i]}s |"
  done
  echo ""
  echo "---"
  echo ""

  # Per-scenario details
  for i in "${!SCENARIO_IDS[@]}"; do
    SCENARIO="${SCENARIO_IDS[$i]}"
    NUM=$((i + 1))
    RESULT_FILE="${RESULTS_DIR}/${SCENARIO}.json"

    echo "## ${NUM}. ${SCENARIO_NAMES[$i]} (\`${SCENARIO}\`)"
    echo ""

    if [ ! -f "$RESULT_FILE" ]; then
      echo "No results data available."
      echo ""
      continue
    fi

    # Run info
    echo "**Run ID:** \`${SCENARIO_RUN_IDS[$i]}\`"
    STARTED_AT=$(jq -r '.startedAt // "N/A"' "$RESULT_FILE")
    COMPLETED_AT=$(jq -r '.completedAt // "N/A"' "$RESULT_FILE")
    MARKET_ID=$(jq -r '.marketId // "N/A"' "$RESULT_FILE")
    echo "**Started:** ${STARTED_AT}"
    echo "**Completed:** ${COMPLETED_AT}"
    echo "**Market ID:** \`${MARKET_ID}\`"
    echo "**Duration:** ${SCENARIO_DURATIONS[$i]}s"
    echo ""

    # Error (if any)
    if [ -n "${SCENARIO_ERRORS[$i]:-}" ]; then
      echo "### Error"
      echo ""
      echo "\`\`\`"
      echo "${SCENARIO_ERRORS[$i]}"
      echo "\`\`\`"
      echo ""
    fi

    # Steps
    STEP_COUNT=$(jq '.steps // [] | length' "$RESULT_FILE")
    if [ "$STEP_COUNT" -gt 0 ]; then
      echo "### Steps"
      echo ""
      echo "| # | Step | Status | Duration |"
      echo "|---|------|--------|----------|"
      jq -r '.steps // [] | to_entries[] |
        "\(.key + 1) | \(.value.name) | \(.value.status) | \(
          if .value.startedAt and .value.completedAt then
            ((.value.completedAt | split(".")[0] | strptime("%Y-%m-%dT%H:%M:%S") | mktime) -
             (.value.startedAt | split(".")[0] | strptime("%Y-%m-%dT%H:%M:%S") | mktime) | tostring) + "s"
          else "—" end
        )"' "$RESULT_FILE" 2>/dev/null | while IFS='|' read -r num step status duration; do
        echo "| ${num} | ${step} | ${status} | ${duration} |"
      done
      echo ""
    fi

    # Assertions
    ASSERTION_COUNT=$(jq '.assertions // [] | length' "$RESULT_FILE")
    if [ "$ASSERTION_COUNT" -gt 0 ]; then
      echo "### Assertions"
      echo ""
      echo "| # | Assertion | Status | Detail |"
      echo "|---|-----------|--------|--------|"
      jq -r '.assertions // [] | to_entries[] |
        "\(.key + 1) | \(.value.name) | \(.value.status) | \(.value.message // "—")"' "$RESULT_FILE" | while IFS='|' read -r num name status msg; do
        echo "| ${num} | ${name} | ${status} | ${msg} |"
      done
      echo ""
    fi

    # Agent state
    AGENT_COUNT=$(jq '.agents // [] | length' "$RESULT_FILE")
    if [ "$AGENT_COUNT" -gt 0 ]; then
      echo "### Agent Final State"
      echo ""
      echo "| Agent | MUSD Balance | BCH (sats) | YES Tokens | NO Tokens | Orders |"
      echo "|-------|-------------|------------|------------|-----------|--------|"
      jq -r '.agents // [] | .[] |
        "\(.name) | \(.musdBalance // "0") | \(.bchBalance // "0") | \(.tokenHoldings.yesCategory // "0") | \(.tokenHoldings.noCategory // "0") | \(.orderCount // 0)"' "$RESULT_FILE" | while IFS='|' read -r name musd bch yes no orders; do
        echo "| ${name} | ${musd} | ${bch} | ${yes} | ${no} | ${orders} |"
      done
      echo ""
    fi

    # Key transaction IDs (from logs with txid field)
    TXID_COUNT=$(jq '[.logs // [] | .[] | select(.txid != null and .txid != "")] | length' "$RESULT_FILE")
    if [ "$TXID_COUNT" -gt 0 ]; then
      echo "### Key Transactions"
      echo ""
      echo "| Timestamp | Agent | Message | TXID |"
      echo "|-----------|-------|---------|------|"
      jq -r '[.logs // [] | .[] | select(.txid != null and .txid != "")] | .[] |
        "\(.timestamp) | \(.agent // "system") | \(.message) | \(.txid)"' "$RESULT_FILE" | while IFS='|' read -r ts agent msg txid; do
        echo "| ${ts} | ${agent} | ${msg} | \`${txid}\` |"
      done
      echo ""
    fi

    echo "---"
    echo ""
  done

  # Footer
  echo "## Environment"
  echo ""
  echo "- **Coordinator:** ${COORDINATOR_URL}"
  echo "- **Network:** BCH Chipnet"
  echo "- **Script:** \`scripts/run-chipnet-tests.sh\`"
  echo "- **Report generated:** $(timestamp_human)"

} > "$REPORT_FILE"

log "Report written to ${BOLD}${REPORT_FILE}${NC}"
echo ""

# Exit with failure code if any scenario failed
if [ $SUITE_FAILURES -gt 0 ]; then
  exit 1
fi
exit 0

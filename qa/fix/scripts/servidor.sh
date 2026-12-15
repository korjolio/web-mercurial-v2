#!/bin/zsh
# Levanta el CRM falso (3998) y server.js en modo simulación (3999). Log del servidor: /tmp/qa-fix/server.log
SCRIPTS="$(cd "$(dirname $0)" && pwd)"
# Sin argumento: este checkout. Con argumento: otro directorio (p. ej. un worktree de main para el «antes»).
cd "${1:-$SCRIPTS/../../..}"
pkill -f 'qa/fix/scripts/crm-falso.js' 2>/dev/null; lsof -ti :3999 | xargs kill 2>/dev/null; sleep 0.5
node "$SCRIPTS/crm-falso.js" > /tmp/qa-fix/crm.log 2>&1 &
PORT=3999 MAIL_DRY_RUN=1 MOTOR_LEADS_DRY_RUN=1 CRM_URL=http://localhost:3998 CRM_API_KEY=qa node server.js > /tmp/qa-fix/server.log 2>&1 &
sleep 1.5; curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3999/robots.txt

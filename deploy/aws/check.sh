#!/usr/bin/env bash
# Every minute: does the site answer by its public address? The SiteDown alarm reads this.
set -euo pipefail
up=0
if curl -fsS -m 10 -o /dev/null "https://$DOMAIN/healthz"; then up=1; fi
aws cloudwatch put-metric-data --namespace "$STACK" --metric-name Up --value "$up"

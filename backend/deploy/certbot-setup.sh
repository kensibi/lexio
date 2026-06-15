#!/usr/bin/env bash
set -euo pipefail

apt-get install -y certbot python3-certbot-nginx

certbot --nginx \
  -d api.lexio.studio \
  --non-interactive \
  --agree-tos \
  --email sibimenon@icloud.com

systemctl enable certbot.timer

echo "OCI NOTE: Ensure TCP port 443 is open in your VCN Security List ingress rules"

#!/usr/bin/env bash
# Register this instance in AWS Cloud Map so the API gateway's VPC link can
# reach it privately (see scripts/configure_private_origin.py). Runs after each
# deploy and configuration change. Environments without CLOUD_MAP_SERVICE_ID
# (for example the old load-balanced one) skip it.
set -euo pipefail

service_id="$(/opt/elasticbeanstalk/bin/get-config environment -k CLOUD_MAP_SERVICE_ID 2>/dev/null || true)"
if [ -z "$service_id" ]; then
    exit 0
fi

token="$(curl -sS -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 300')"
metadata() { curl -sS -H "X-aws-ec2-metadata-token: $token" "http://169.254.169.254/latest/meta-data/$1"; }
instance_id="$(metadata instance-id)"
private_ip="$(metadata local-ipv4)"
region="$(metadata placement/region)"

# Single-instance environment: entries for replaced instances are stale.
for other in $(aws servicediscovery list-instances --region "$region" --service-id "$service_id" --query 'Instances[].Id' --output text); do
    if [ "$other" != "$instance_id" ] && [ "$other" != "None" ]; then
        aws servicediscovery deregister-instance --region "$region" --service-id "$service_id" --instance-id "$other" >/dev/null
    fi
done

aws servicediscovery register-instance --region "$region" --service-id "$service_id" \
    --instance-id "$instance_id" \
    --attributes "AWS_INSTANCE_IPV4=$private_ip,AWS_INSTANCE_PORT=80" >/dev/null
echo "Registered $instance_id ($private_ip:80) in Cloud Map service $service_id"

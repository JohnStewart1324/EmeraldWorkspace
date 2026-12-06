"""Set up the private path from the API gateway to the API server (us-east-2).

The browser-facing HTTP API gateway reaches the single Elastic Beanstalk
instance through a VPC link and AWS Cloud Map instead of a public load
balancer. Nothing here is reachable from the internet: the instance accepts
port 80 only from the VPC link's security group.

Creates or updates, in the project's selected Region only:
  * security group ``midas-api-vpclink`` (no inbound rules; used by the VPC link)
  * security group ``midas-api-instance`` (port 80 from the VPC link only)
  * a PostgreSQL rule on ``midas-rds-production`` allowing ``midas-api-instance``
  * Cloud Map HTTP namespace ``midas`` with service ``midas-api``
  * inline policy ``MidasCloudMapRegister`` on ``aws-elasticbeanstalk-ec2-role``
    (the instance registers itself; see .platform/hooks/postdeploy)
  * HTTP API VPC link ``midas-api-private`` in the default VPC's subnets

The resulting IDs (none of them secret) are written to infra/private-origin.json,
which scripts/deploy-api-gateway.ps1 reads.

Usage (needs exported AWS credentials):
  python scripts/configure_private_origin.py            # show the plan only
  python scripts/configure_private_origin.py --apply    # make the changes
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import boto3

REGION = "us-east-2"
EXPECTED_ACCOUNT = "213851291197"
RDS_SECURITY_GROUP = "midas-rds-production"
LINK_GROUP = "midas-api-vpclink"
INSTANCE_GROUP = "midas-api-instance"
NAMESPACE = "midas"
SERVICE = "midas-api"
INSTANCE_ROLE = "aws-elasticbeanstalk-ec2-role"
ROLE_POLICY = "MidasCloudMapRegister"
VPC_LINK = "midas-api-private"
OUTPUT = Path(__file__).resolve().parents[1] / "infra" / "private-origin.json"
TAGS = [{"Key": "Application", "Value": "Midas"}, {"Key": "Purpose", "Value": "private-api-origin"}]

session = boto3.session.Session(region_name=REGION)
ec2 = session.client("ec2")
sd = session.client("servicediscovery")
iam = session.client("iam")
apigw = session.client("apigatewayv2")


def step(message: str) -> None:
    print(f"- {message}")


def default_vpc() -> tuple[str, list[str]]:
    vpc = ec2.describe_vpcs(Filters=[{"Name": "is-default", "Values": ["true"]}])["Vpcs"][0]["VpcId"]
    subnets = ec2.describe_subnets(Filters=[{"Name": "vpc-id", "Values": [vpc]}, {"Name": "default-for-az", "Values": ["true"]}])["Subnets"]
    return vpc, sorted(s["SubnetId"] for s in subnets)


def find_group(vpc: str, name: str) -> str | None:
    groups = ec2.describe_security_groups(Filters=[{"Name": "vpc-id", "Values": [vpc]}, {"Name": "group-name", "Values": [name]}])["SecurityGroups"]
    return groups[0]["GroupId"] if groups else None


def ensure_group(apply: bool, vpc: str, name: str, description: str) -> str:
    group = find_group(vpc, name)
    if group:
        step(f"security group {name} exists ({group})")
        return group
    step(f"create security group {name}")
    if not apply:
        return f"<{name}>"
    group = ec2.create_security_group(GroupName=name, Description=description, VpcId=vpc,
                                      TagSpecifications=[{"ResourceType": "security-group", "Tags": TAGS}])["GroupId"]
    return group


def has_rule(group: str, port: int, source: str) -> bool:
    perms = ec2.describe_security_groups(GroupIds=[group])["SecurityGroups"][0]["IpPermissions"]
    return any(p.get("FromPort") == port and any(pair["GroupId"] == source for pair in p.get("UserIdGroupPairs", [])) for p in perms)


def ensure_rule(apply: bool, group: str, port: int, source: str, description: str) -> None:
    if apply and has_rule(group, port, source):
        step(f"rule {group} tcp/{port} from {source} exists")
        return
    step(f"allow {group} tcp/{port} from {source} ({description})")
    if apply:
        ec2.authorize_security_group_ingress(GroupId=group, IpPermissions=[{
            "IpProtocol": "tcp", "FromPort": port, "ToPort": port,
            "UserIdGroupPairs": [{"GroupId": source, "Description": description}],
        }])


def wait_operation(operation: str) -> dict:
    for _ in range(60):
        result = sd.get_operation(OperationId=operation)["Operation"]
        if result["Status"] in ("SUCCESS", "FAIL"):
            if result["Status"] == "FAIL":
                raise SystemExit(f"Cloud Map operation failed: {result.get('ErrorMessage')}")
            return result
        time.sleep(3)
    raise SystemExit("Cloud Map operation timed out.")


def ensure_namespace(apply: bool) -> str:
    for page in sd.get_paginator("list_namespaces").paginate():
        for ns in page["Namespaces"]:
            if ns["Name"] == NAMESPACE and ns["Type"] == "HTTP":
                step(f"Cloud Map namespace {NAMESPACE} exists ({ns['Id']})")
                return ns["Id"]
    step(f"create Cloud Map HTTP namespace {NAMESPACE}")
    if not apply:
        return "<namespace>"
    operation = sd.create_http_namespace(Name=NAMESPACE, Description="Emerald private API origin", Tags=TAGS)["OperationId"]
    return wait_operation(operation)["Targets"]["NAMESPACE"]


def ensure_service(apply: bool, namespace: str) -> tuple[str, str]:
    if apply or not namespace.startswith("<"):
        for page in sd.get_paginator("list_services").paginate(Filters=[{"Name": "NAMESPACE_ID", "Values": [namespace]}]):
            for service in page["Services"]:
                if service["Name"] == SERVICE:
                    step(f"Cloud Map service {SERVICE} exists ({service['Id']})")
                    return service["Id"], service["Arn"]
    step(f"create Cloud Map service {SERVICE}")
    if not apply:
        return "<service>", "<service-arn>"
    service = sd.create_service(Name=SERVICE, NamespaceId=namespace, Type="HTTP",
                                Description="Emerald API instance (registers itself on deploy)", Tags=TAGS)["Service"]
    return service["Id"], service["Arn"]


def ensure_role_policy(apply: bool, account: str, service_id: str) -> None:
    service_arn = f"arn:aws:servicediscovery:{REGION}:{account}:service/{service_id}"
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {"Effect": "Allow", "Action": ["servicediscovery:RegisterInstance", "servicediscovery:DeregisterInstance",
                                           "servicediscovery:ListInstances"], "Resource": service_arn},
            {"Effect": "Allow", "Action": ["servicediscovery:GetOperation"], "Resource": "*"},
        ],
    }
    step(f"put inline policy {ROLE_POLICY} on {INSTANCE_ROLE} (register/deregister in {SERVICE} only)")
    if apply:
        iam.put_role_policy(RoleName=INSTANCE_ROLE, PolicyName=ROLE_POLICY, PolicyDocument=json.dumps(policy))


def ensure_vpc_link(apply: bool, subnets: list[str], group: str) -> str:
    for link in apigw.get_vpc_links().get("Items", []):
        if link["Name"] == VPC_LINK:
            step(f"VPC link {VPC_LINK} exists ({link['VpcLinkId']}, {link['VpcLinkStatus']})")
            return link["VpcLinkId"]
    step(f"create HTTP API VPC link {VPC_LINK} in {', '.join(subnets)}")
    if not apply:
        return "<vpc-link>"
    link = apigw.create_vpc_link(Name=VPC_LINK, SubnetIds=subnets, SecurityGroupIds=[group],
                                 Tags={t["Key"]: t["Value"] for t in TAGS})
    for _ in range(60):
        status = apigw.get_vpc_link(VpcLinkId=link["VpcLinkId"])["VpcLinkStatus"]
        if status == "AVAILABLE":
            break
        if status == "FAILED":
            raise SystemExit("VPC link creation failed.")
        time.sleep(5)
    return link["VpcLinkId"]


def main() -> None:
    apply = "--apply" in sys.argv
    account = session.client("sts").get_caller_identity()["Account"]
    if account != EXPECTED_ACCOUNT:
        raise SystemExit("Wrong AWS project. Nothing was changed.")
    print("Applying:" if apply else "Plan (rerun with --apply to make these changes):")
    vpc, subnets = default_vpc()
    rds_group = find_group(vpc, RDS_SECURITY_GROUP)
    if not rds_group:
        raise SystemExit(f"Security group {RDS_SECURITY_GROUP} not found. Nothing else was changed.")
    link_group = ensure_group(apply, vpc, LINK_GROUP, "Emerald API gateway VPC link (no inbound)")
    instance_group = ensure_group(apply, vpc, INSTANCE_GROUP, "Emerald API instance: HTTP from the API gateway VPC link only")
    ensure_rule(apply, instance_group, 80, link_group, "API gateway VPC link")
    ensure_rule(apply, rds_group, 5432, instance_group, "Emerald API instance")
    namespace = ensure_namespace(apply)
    service_id, service_arn = ensure_service(apply, namespace)
    ensure_role_policy(apply, account, service_id)
    vpc_link = ensure_vpc_link(apply, subnets, link_group)
    if apply:
        OUTPUT.write_text(json.dumps({
            "vpcId": vpc, "subnets": subnets, "vpcLinkSecurityGroup": link_group,
            "instanceSecurityGroup": instance_group, "cloudMapNamespaceId": namespace,
            "cloudMapServiceId": service_id, "cloudMapServiceArn": service_arn, "vpcLinkId": vpc_link,
        }, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()

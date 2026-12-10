#!/usr/bin/env python3
"""Bake a clean Nebius custom base image for grad training-autoscaler burst VMs.

Boots a temporary CPU VM (cpu-d3/16vcpu-64gb) from ubuntu24.04-cuda13.0, installs
Tailscale, Docker, and NVIDIA Container Toolkit, pre-pulls the pinned grad-trainer
GPU image, pre-warms public Hugging Face base checkpoints into /var/cache/grad-models
(using the exact huggingface_hub inside grad-trainer), cleans cloud-init/machine-id
state, powers off cleanly, creates a Nebius image from the boot disk, and deletes
the temporary builder VM.

Zero secrets, zero Tailscale state, and zero customer data ever touch the image.
"""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

NEBIUS_API = "https://api.nebius.cloud"
NEBIUS_TOKEN_URL = "https://auth.eu.nebius.com/oauth2/token/exchange"
USER_AGENT = "gradiated-training-image-baker/1.0"

PROJECTS = {
    "us-central1": "project-u00cxzs2kc003f79bc8q92",
    "eu-west1": "project-e01tccwdpa00pdx8xc3h4v",
    "eu-north1": "project-e00fawgppr00tk23765708",
}

DEFAULT_TRAINER_IMAGE = (
    "docker.io/gradiated/grad-trainer:0.2.0-alpha.26-gpu"
    "@sha256:a232efdb02d4b3aa33d7dfcd8d84b6c453ebd4296df34d753d850e41c2a345a1"
)

# Explicit, versioned list of public HF base checkpoints pre-warmed into
# /var/cache/grad-models (HF_HOME). Ranked by prod run frequency x download time
# (~58 GB total). Any other model or newer revision is pulled transparently from
# Hugging Face on demand.
DEFAULT_MODELS = [
    "Qwen/Qwen3-0.6B",
    "Qwen/Qwen3.5-2B",
    "Qwen/Qwen3-4B",
    "Qwen/Qwen3-8B",
    "Qwen/Qwen3-14B",
]


def load_nebius_sa(aws_profile: str) -> dict:
    raw = subprocess.check_output(
        [
            "aws",
            "--profile",
            aws_profile,
            "--region",
            "us-east-1",
            "secretsmanager",
            "get-secret-value",
            "--secret-id",
            "gradiated/dev/env",
            "--query",
            "SecretString",
            "--output",
            "text",
        ],
        text=True,
    )
    b64 = json.loads(raw)["NEBIUS_SERVICE_ACCOUNT_CREDENTIALS_B64"]
    return json.loads(base64.b64decode(b64))


def mint_iam_token(sa: dict) -> str:
    sc = sa["subject-credentials"]
    now = int(time.time())

    def b64u(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

    hdr = b64u(json.dumps({"alg": "RS256", "kid": sc["kid"], "typ": "JWT"}).encode())
    pay = b64u(
        json.dumps({"iss": sc["iss"], "sub": sc["sub"], "iat": now, "exp": now + 300}).encode()
    )
    with tempfile.NamedTemporaryFile("w") as f:
        f.write(sc["private-key"])
        f.flush()
        sig = subprocess.check_output(
            ["openssl", "dgst", "-sha256", "-sign", f.name],
            input=f"{hdr}.{pay}".encode(),
        )
    jwt_tok = f"{hdr}.{pay}.{b64u(sig)}"
    req = urllib.request.Request(
        NEBIUS_TOKEN_URL,
        data=(
            "grant_type=urn:ietf:params:oauth:grant-type:token-exchange"
            "&requested_token_type=urn:ietf:params:oauth:token-type:access_token"
            f"&subject_token={jwt_tok}"
            "&subject_token_type=urn:ietf:params:oauth:token-type:jwt"
        ).encode(),
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": USER_AGENT,
        },
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode())["access_token"]


class NebiusApi:
    def __init__(self, sa: dict):
        self.sa = sa
        self.token = ""
        self.expires_at = 0.0

    def _tok(self) -> str:
        if time.time() >= self.expires_at - 60:
            self.token = mint_iam_token(self.sa)
            self.expires_at = time.time() + 3000
        return self.token

    def req(self, method: str, path: str, body: dict | None = None, extra_headers: dict | None = None) -> dict:
        headers = {
            "Authorization": f"Bearer {self._tok()}",
            "User-Agent": USER_AGENT,
        }
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode()
        if extra_headers:
            headers.update(extra_headers)
        req = urllib.request.Request(f"{NEBIUS_API}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read().decode()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            err = e.read().decode()
            raise RuntimeError(f"Nebius {method} {path} failed ({e.code}): {err}") from e

    def wait_image_ready(self, img_id: str, timeout_s: int = 1800) -> dict:
        deadline = time.time() + timeout_s
        while time.time() < deadline:
            img = self.req("GET", f"/compute/v1/images/{img_id}")
            state = (img.get("status") or {}).get("state", "UNKNOWN")
            if state == "READY":
                return img
            if state in ("ERROR", "DELETING", "DELETED"):
                raise RuntimeError(f"Nebius image {img_id} entered state {state}: {img}")
            time.sleep(10)
        raise TimeoutError(f"Nebius image {img_id} timed out after {timeout_s}s")


def render_baker_cloud_init(trainer_image: str, models: list[str]) -> str:
    models_json = json.dumps(models)
    script = f"""#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
exec > /var/log/grad-image-bake.log 2>&1

echo "=== [1/5] Install tailscale, docker.io, nvidia-container-toolkit ==="
if ! command -v tailscale >/dev/null 2>&1; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
systemctl enable tailscaled
systemctl stop tailscaled || true

if ! command -v docker >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq docker.io
fi
if ! command -v nvidia-ctk >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq gnupg curl
  curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | gpg --batch --yes --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
  curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | \\
    sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' > /etc/apt/sources.list.d/nvidia-container-toolkit.list
  apt-get update -qq
  apt-get install -y -qq nvidia-container-toolkit
fi
nvidia-ctk runtime configure --runtime=docker
systemctl enable --now docker
systemctl restart docker

echo "=== [2/5] Pull pinned grad-trainer GPU image ==="
docker pull '{trainer_image}'

echo "=== [3/5] Pre-warm public HF base checkpoints into /var/cache/grad-models ==="
install -d -m 0755 /var/cache/grad-models
docker run --rm --entrypoint python3 \\
  -e HF_HOME=/var/cache/grad-models \\
  -e HF_HUB_ENABLE_HF_TRANSFER=1 \\
  -v /var/cache/grad-models:/var/cache/grad-models:rw \\
  '{trainer_image}' -c '
import json, sys
from huggingface_hub import snapshot_download
models = json.loads(sys.argv[1])
for repo in models:
    print("Downloading", repo, flush=True)
    path = snapshot_download(repo_id=repo)
    print("Cached", repo, "->", path, flush=True)
' '{models_json}'
chown -R 10001:10001 /var/cache/grad-models

echo "=== [4/5] Clean ephemeral/cloud-init state ==="
rm -rf /var/tmp/grad-scratch /run/gradiated /var/lib/tailscale/* /etc/ssh/ssh_host_*
rm -f /usr/local/sbin/bake-grad-image.sh
truncate -s 0 /etc/machine-id
cloud-init clean --logs --seed
sync

echo "=== [5/5] Power off cleanly for image snapshot ==="
poweroff
"""
    indented = "\n".join(f"      {line}" if line else "" for line in script.splitlines())
    return (
        "#cloud-config\n"
        "write_files:\n"
        "  - path: /usr/local/sbin/bake-grad-image.sh\n"
        "    permissions: '0700'\n"
        "    content: |\n"
        f"{indented}\n"
        "runcmd:\n"
        "  - /usr/local/sbin/bake-grad-image.sh\n"
    )


def bake_region(api: NebiusApi, region: str, image_name: str, trainer_image: str, models: list[str], disk_gib: int, platform: str, preset: str, resume_vm_id: str | None = None) -> str:
    parent_id = PROJECTS[region]
    if resume_vm_id:
        vm_id = resume_vm_id
        print(f"[{region}] Resuming existing builder VM {vm_id}...", flush=True)
    else:
        subnets = api.req("GET", f"/vpc/v1/subnets?parent_id={parent_id}").get("items", [])
        if not subnets:
            raise RuntimeError(f"No subnet found in {region}")
        subnet_id = subnets[0]["metadata"]["id"]

        builder_name = f"grad-image-baker-{region}-{uuid.uuid4().hex[:6]}"
        print(f"[{region}] Creating builder VM {builder_name} ({platform}/{preset}, {disk_gib} GiB)...", flush=True)
        op = api.req(
            "POST",
            "/compute/v1/instances",
            {
                "metadata": {
                    "parent_id": parent_id,
                    "name": builder_name,
                    "labels": {
                        "purpose": "grad-image-baker",
                        "managed-by": "bake-nebius-image",
                    },
                },
                "spec": {
                    "resources": {"platform": platform, "preset": preset},
                    "network_interfaces": [
                        {
                            "name": "eth0",
                            "subnet_id": subnet_id,
                            "ip_address": {},
                            "public_ip_address": {},
                        }
                    ],
                    "boot_disk": {
                        "attach_mode": "READ_WRITE",
                        "managed_disk": {
                            "name": f"{builder_name}-boot",
                            "spec": {
                                "size_bytes": str(disk_gib * 1024 * 1024 * 1024),
                                "type": "NETWORK_SSD",
                                "source_image_family": {"image_family": "ubuntu24.04-cuda13.0"},
                            },
                        },
                    },
                    "cloud_init_user_data": render_baker_cloud_init(trainer_image, models),
                },
            },
            extra_headers={"X-Idempotency-Key": str(uuid.uuid4())},
        )
        vm_id = op.get("resourceId") or op.get("resource_id") or op.get("metadata", {}).get("id")
    print(f"[{region}] Builder VM {vm_id} launched; waiting for cloud-init bake + clean poweroff...", flush=True)

    disk_id = None
    try:
        deadline = time.time() + 1800
        seen_running = False
        while time.time() < deadline:
            inst = api.req("GET", f"/compute/v1/instances/{vm_id}")
            state = (inst.get("status") or {}).get("state", "UNKNOWN")
            if not disk_id:
                atts = (inst.get("status") or {}).get("diskAttachments") or []
                if atts:
                    disk_id = atts[0].get("id")
            if state == "RUNNING":
                seen_running = True
            elif seen_running and state == "STOPPED":
                print(f"[{region}] Builder VM stopped cleanly! Boot disk: {disk_id}", flush=True)
                break
            time.sleep(15)
        else:
            raise TimeoutError(f"[{region}] Builder VM {vm_id} did not power off within 30m")

        if not disk_id:
            raise RuntimeError(f"[{region}] Could not find boot disk ID on {vm_id}")

        print(f"[{region}] Creating Nebius image {image_name} from disk {disk_id}...", flush=True)
        img_op = api.req(
            "POST",
            "/compute/v1/images",
            {
                "metadata": {
                    "parent_id": parent_id,
                    "name": image_name,
                    "labels": {
                        "purpose": "grad-training-burst",
                        "managed-by": "bake-nebius-image",
                    },
                },
                "spec": {
                    "description": f"Pre-warmed grad training H200 image ({len(models)} HF base models + grad-trainer)",
                    "image_family": "grad-training-h200",
                    "source_disk_id": disk_id,
                    "cpu_architecture": "AMD64",
                },
            },
            extra_headers={"X-Idempotency-Key": str(uuid.uuid4())},
        )
        img_id = img_op.get("resourceId") or img_op.get("resource_id") or img_op.get("metadata", {}).get("id")
        if img_id:
            api.wait_image_ready(img_id, timeout_s=1800)
        print(f"[{region}] Image READY: {img_id} ({image_name})", flush=True)
        return img_id
    finally:
        print(f"[{region}] Deleting temporary builder VM {vm_id}...", flush=True)
        api.req("DELETE", f"/compute/v1/instances/{vm_id}")
        print(f"[{region}] Builder VM {vm_id} deletion requested.", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Bake custom Nebius H200 training burst image")
    parser.add_argument("--regions", default="us-central1", help="Comma-separated Nebius regions")
    parser.add_argument("--name", default=f"grad-training-h200-{time.strftime('%Y%m%d-%H%M')}", help="Image name")
    parser.add_argument("--trainer-image", default=DEFAULT_TRAINER_IMAGE)
    parser.add_argument("--disk-gib", type=int, default=160)
    parser.add_argument("--platform", default="gpu-h200-sxm")
    parser.add_argument("--preset", default="1gpu-16vcpu-200gb")
    parser.add_argument("--resume-vm-id", default=None)
    parser.add_argument("--aws-profile", default="gradiated-developer")
    args = parser.parse_args()

    sa = load_nebius_sa(args.aws_profile)
    api = NebiusApi(sa)
    results = {}
    for region in [r.strip() for r in args.regions.split(",") if r.strip()]:
        results[region] = bake_region(api, region, args.name, args.trainer_image, DEFAULT_MODELS, args.disk_gib, args.platform, args.preset, resume_vm_id=args.resume_vm_id)
    print("\nNEBIUS_IMAGE_IDS_JSON=" + json.dumps(results), flush=True)


if __name__ == "__main__":
    main()

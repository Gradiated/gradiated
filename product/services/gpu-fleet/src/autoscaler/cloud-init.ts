import { INSTALL_DOCKER_NVIDIA } from "@gradiated/training-autoscaler/cloud-init";

import { nebiusBootstrapId } from "../hosts.js";

export type CloudInitInput = {
  instanceId: string;
  image: string;
  bootstrapKey: string;
  registryPassword: string;
};

const IMAGE =
  /^([a-z0-9.-]+)\/[a-z0-9._/-]+(:[\w.-]{1,128}|@sha256:[0-9a-f]{64})$/;

// Starts the pinned GPU host container on a Nebius VM as the AWS host launcher
// does (infrastructure's bootstrap/gpu-account/host-launcher.sh.tftpl): no SSH,
// no published port; it joins the tailnet as gpu-bootstrap-<id> with a
// single-use key. The container cannot reach the metadata service, which keeps
// serving this file. The registry password can only pull host images and
// expires within 12 hours.
export const renderCloudInit = (input: CloudInitInput): string => {
  const registry = IMAGE.exec(input.image)?.[1];
  if (!registry) throw new Error(`Invalid GPU host image ${input.image}`);

  const script = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "export DEBIAN_FRONTEND=noninteractive",
    "trap 'rm -f /run/gradiated/bootstrap.env /run/gradiated/registry-password' EXIT",
    "systemctl disable --now ssh.service ssh.socket 2>/dev/null || true",
    ...INSTALL_DOCKER_NVIDIA,
    `docker login --username AWS --password-stdin ${registry} < /run/gradiated/registry-password >/dev/null 2>&1`,
    "for attempt in 1 2 3; do",
    `  docker pull ${input.image} >/dev/null && break`,
    '  if [ "$attempt" = 3 ]; then exit 1; fi',
    "  sleep 10",
    "done",
    `docker logout ${registry} >/dev/null 2>&1 || true`,
    "shm_kib=$(awk '/MemTotal/ {print int($2 / 2)}' /proc/meminfo)",
    "docker run -d --name gradiated-host --restart unless-stopped \\",
    "  --gpus all --privileged --cgroupns private \\",
    '  --shm-size "${shm_kib}k" --ulimit memlock=-1 --ulimit nofile=1048576 \\',
    "  --log-opt max-size=100m --log-opt max-file=5 \\",
    `  --env-file /run/gradiated/bootstrap.env ${input.image} >/dev/null`,
  ];
  const file = (path: string, permissions: string, content: string) => ({
    path,
    permissions,
    content,
  });

  // JSON is YAML, so nothing needs quoting by hand.
  return `#cloud-config\n${JSON.stringify(
    {
      ssh_pwauth: false,
      // Runs on every boot, before Docker.
      bootcmd: [
        "iptables -t mangle -I FORWARD -d 169.254.169.254 -j DROP".split(" "),
      ],
      write_files: [
        file(
          "/run/gradiated/bootstrap.env",
          "0600",
          `GRADIATED_TAILSCALE_BOOTSTRAP_KEY=${input.bootstrapKey}\n` +
            `GRADIATED_PROVIDER_INSTANCE_ID=${nebiusBootstrapId(input.instanceId)}\n`,
        ),
        file(
          "/run/gradiated/registry-password",
          "0600",
          input.registryPassword,
        ),
        file(
          "/usr/local/sbin/gradiated-host-launch",
          "0700",
          script.join("\n") + "\n",
        ),
      ],
      runcmd: [["/usr/local/sbin/gradiated-host-launch"]],
    },
    null,
    1,
  )}\n`;
};

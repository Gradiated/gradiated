import { EC2Client } from "@aws-sdk/client-ec2";
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { describe, expect, it, vi } from "vitest";

import {
  awsAccountOf,
  bootstrapSecretName,
  createAwsGpuClient,
  isManaged,
  replacementSettled,
} from "../src/aws.js";
import { prepareReplacement } from "../src/ec2-reimage.js";

const access = {
  region: "us-east-1",
  roleArn: "arn:aws:iam::111122223333:role/gradiated-gpu-fleet-operator",
  bootstrapInstanceProfile: "gradiated-gpu-prod-host-bootstrap",
  secretKmsKeyId: "alias/gradiated-gpu-prod",
  sessionName: "gradiated-test",
};
const ID = "i-0123456789abcdef0";

type Sent = { name: string; input: Record<string, unknown> };

const setup = (
  answer: (sent: Sent, signal?: AbortSignal) => unknown = () => ({}),
  clock?: { sleep: (ms: number) => Promise<void>; now: () => number },
): { sent: Sent[]; client: ReturnType<typeof createAwsGpuClient> } => {
  const sent: Sent[] = [];
  const ec2 = new EC2Client({ region: "us-east-1" });
  const secrets = new SecretsManagerClient({ region: "us-east-1" });
  for (const client of [ec2, secrets])
    vi.spyOn(client, "send").mockImplementation((async (
      command: {
        constructor: { name: string };
        input: Record<string, unknown>;
      },
      options?: { abortSignal?: AbortSignal },
    ) => {
      const call = { name: command.constructor.name, input: command.input };
      sent.push(call);
      return answer(call, options?.abortSignal);
    }) as never);
  return {
    sent,
    client: createAwsGpuClient({ access, ec2, secrets, ...clock }),
  };
};

const failure = (name: string) => {
  const error = new Error(name);
  error.name = name;
  return error;
};

// A clock that advances only when the client sleeps.
const fakeClock = () => {
  const clock = {
    time: 0,
    waits: [] as number[],
    now: () => clock.time,
    sleep: async (ms: number) => {
      clock.waits.push(ms);
      clock.time += ms;
    },
  };
  return clock;
};

const BOOTSTRAP_PROFILE_ARN =
  "arn:aws:iam::111122223333:instance-profile/gradiated-gpu-prod-host-bootstrap";

const described = {
  Reservations: [
    {
      OwnerId: "111122223333",
      Instances: [
        {
          InstanceId: ID,
          State: { Name: "running" },
          Placement: { AvailabilityZone: "us-east-1b" },
          InstanceType: "g6.xlarge",
          ImageId: "ami-0abc",
          LaunchTime: new Date("2026-11-20T10:00:00Z"),
          Tags: [
            { Key: "gradiated:managed", Value: "gpu-fleet" },
            { Key: "aws:ec2launchtemplate:id", Value: "lt-0abc" },
            { Key: "aws:ec2launchtemplate:version", Value: "3" },
          ],
          IamInstanceProfile: {
            Arn: "arn:aws:iam::111122223333:instance-profile/gradiated-gpu-prod-host-bootstrap",
          },
        },
      ],
    },
  ],
};

describe("EC2 GPU hosts", () => {
  it("describes an instance with its zone, type, launch template and tags", async () => {
    const { client } = setup(() => described);
    const instance = await client.instance(ID);
    expect(instance).toEqual({
      id: ID,
      accountId: "111122223333",
      state: "running",
      availabilityZone: "us-east-1b",
      instanceType: "g6.xlarge",
      imageId: "ami-0abc",
      launchTemplate: { id: "lt-0abc", version: "3" },
      launchedAt: "2026-11-20T10:00:00.000Z",
      tags: {
        "gradiated:managed": "gpu-fleet",
        "aws:ec2launchtemplate:id": "lt-0abc",
        "aws:ec2launchtemplate:version": "3",
      },
      instanceProfileArn:
        "arn:aws:iam::111122223333:instance-profile/gradiated-gpu-prod-host-bootstrap",
    });
    expect(isManaged(instance)).toBe(true);
    expect(client.accountId).toBe("111122223333");
  });

  it("refuses IDs that are not EC2 instance IDs before calling AWS", async () => {
    const { sent, client } = setup(() => described);
    for (const id of ["pod1", "i-XYZ", "i-0123abc", "i-0123456789abcdef0/x"])
      await expect(client.instance(id)).rejects.toThrow();
    expect(() => bootstrapSecretName("../other")).toThrow();
    expect(sent).toEqual([]);
  });

  it("knows the GPUs of the fleet's instance families without asking EC2", async () => {
    const { sent, client } = setup();
    for (const [type, gpus] of [
      ["g6.xlarge", { count: 1, name: "L4" }],
      ["g6.16xlarge", { count: 1, name: "L4" }],
      ["g6.12xlarge", { count: 4, name: "L4" }],
      ["g6.48xlarge", { count: 8, name: "L4" }],
      ["g6e.2xlarge", { count: 1, name: "L40S" }],
    ] as const)
      await expect(client.gpus(type)).resolves.toEqual(gpus);
    expect(sent).toEqual([]);
  });

  it("reads one kind of GPU from any other instance type", async () => {
    const { client } = setup(() => ({
      InstanceTypes: [
        {
          GpuInfo: {
            Gpus: [{ Name: "H100", Manufacturer: "NVIDIA", Count: 8 }],
          },
        },
      ],
    }));
    await expect(client.gpus("p5.48xlarge")).resolves.toEqual({
      count: 8,
      name: "H100",
    });
    const none = setup(() => ({ InstanceTypes: [{}] }));
    await expect(none.client.gpus("m7i.large")).rejects.toThrow(
      "no single kind of GPU",
    );
  });

  it("tells whether an instance type has instance storage, asking EC2 once per type", async () => {
    const { sent, client } = setup(({ input }) => ({
      InstanceTypes: [
        (input.InstanceTypes as string[])[0] === "g6.xlarge"
          ? {
              InstanceStorageSupported: true,
              InstanceStorageInfo: { TotalSizeInGB: 250 },
            }
          : { InstanceStorageSupported: false },
      ],
    }));
    await expect(client.instanceStorage("g6.xlarge")).resolves.toBe(true);
    await expect(client.instanceStorage("g6.xlarge")).resolves.toBe(true);
    await expect(client.instanceStorage("m7i.large")).resolves.toBe(false);
    expect(sent.map((call) => call.input.InstanceTypes)).toEqual([
      ["g6.xlarge"],
      ["m7i.large"],
    ]);
    const missing = setup(() => ({ InstanceTypes: [] }));
    await expect(missing.client.instanceStorage("x1.large")).rejects.toThrow(
      "was not found",
    );
  });

  it("restores the root volume from the given AMI and deletes the old one", async () => {
    const { sent, client } = setup(({ name }) =>
      name === "CreateReplaceRootVolumeTaskCommand"
        ? {
            ReplaceRootVolumeTask: {
              ReplaceRootVolumeTaskId: "replacevol-1",
              TaskState: "pending",
            },
          }
        : {
            ReplaceRootVolumeTasks: [
              {
                ReplaceRootVolumeTaskId: "replacevol-1",
                TaskState: "succeeded",
              },
            ],
          },
    );
    await expect(
      client.replaceRootVolume(ID, "key-1", "ami-0123456789abcdef0"),
    ).resolves.toEqual({
      id: "replacevol-1",
      state: "pending",
    });
    await expect(
      client.replaceRootVolumeTask(ID, "replacevol-1"),
    ).resolves.toEqual({ id: "replacevol-1", state: "succeeded" });
    // Named explicitly: without an image EC2 restores the original launch AMI.
    expect(sent[0]).toEqual({
      name: "CreateReplaceRootVolumeTaskCommand",
      input: {
        InstanceId: ID,
        ImageId: "ami-0123456789abcdef0",
        DeleteReplacedRootVolume: true,
        ClientToken: "key-1",
      },
    });
    await expect(
      client.replaceRootVolume(ID, "key-2", "resolve:ssm:/ami"),
    ).rejects.toThrow();
  });

  it("lists every replace-root-volume task of an instance across pages, oldest first", async () => {
    const { sent, client } = setup(({ input }) =>
      input.NextToken
        ? {
            ReplaceRootVolumeTasks: [
              {
                ReplaceRootVolumeTaskId: "replacevol-1",
                TaskState: "succeeded",
                StartTime: "2026-11-19T10:00:00.000Z",
              },
            ],
          }
        : {
            ReplaceRootVolumeTasks: [
              {
                ReplaceRootVolumeTaskId: "replacevol-2",
                TaskState: "in-progress",
                StartTime: "2026-11-20T10:00:00.000Z",
              },
            ],
            NextToken: "page-2",
          },
    );
    const tasks = await client.replaceRootVolumeTasks(ID);
    expect(tasks).toEqual([
      {
        id: "replacevol-1",
        state: "succeeded",
        started: new Date("2026-11-19T10:00:00.000Z"),
      },
      {
        id: "replacevol-2",
        state: "in-progress",
        started: new Date("2026-11-20T10:00:00.000Z"),
      },
    ]);
    expect(tasks.map(replacementSettled)).toEqual([true, false]);
    expect(sent).toEqual([
      {
        name: "DescribeReplaceRootVolumeTasksCommand",
        input: {
          Filters: [{ Name: "instance-id", Values: [ID] }],
          MaxResults: 50,
          NextToken: undefined,
        },
      },
      {
        name: "DescribeReplaceRootVolumeTasksCommand",
        input: {
          Filters: [{ Name: "instance-id", Values: [ID] }],
          MaxResults: 50,
          NextToken: "page-2",
        },
      },
    ]);
    await expect(client.replaceRootVolumeTasks("i-nope")).rejects.toThrow();
  });

  it("reads the AMI from the launch template's default version", async () => {
    const { sent, client } = setup(() => ({
      LaunchTemplateVersions: [
        {
          VersionNumber: 4,
          DefaultVersion: true,
          LaunchTemplateData: { ImageId: "ami-0fedcba9876543210" },
        },
      ],
    }));
    await expect(client.launchTemplateImage()).resolves.toBe(
      "ami-0fedcba9876543210",
    );
    expect(sent).toEqual([
      {
        name: "DescribeLaunchTemplateVersionsCommand",
        input: {
          LaunchTemplateName: "gradiated-gpu-prod-host",
          Versions: ["$Default"],
        },
      },
    ]);

    const ec2 = new EC2Client({ region: "us-east-1" });
    const send = vi.spyOn(ec2, "send").mockResolvedValue({
      LaunchTemplateVersions: [
        { LaunchTemplateData: { ImageId: "ami-0fedcba9876543210" } },
      ],
    } as never);
    await createAwsGpuClient({
      access: { ...access, launchTemplateName: "other-host" },
      ec2,
      secrets: new SecretsManagerClient({ region: "us-east-1" }),
    }).launchTemplateImage();
    expect(
      (send.mock.calls[0]![0] as unknown as { input: Record<string, unknown> })
        .input,
    ).toMatchObject({ LaunchTemplateName: "other-host" });
    const other = setup(() => ({ LaunchTemplateVersions: [] }));
    await expect(other.client.launchTemplateImage()).rejects.toThrow(
      "has no default version",
    );
    const noImage = setup(() => ({
      LaunchTemplateVersions: [{ LaunchTemplateData: {} }],
    }));
    await expect(noImage.client.launchTemplateImage()).rejects.toThrow(
      "names no AMI",
    );
  });

  it("tells whether the bootstrap instance profile is associated", async () => {
    const associated = setup(() => ({
      IamInstanceProfileAssociations: [
        {
          AssociationId: "iip-assoc-1",
          IamInstanceProfile: {
            Arn: "arn:aws:iam::111122223333:instance-profile/gradiated-gpu-prod-host-bootstrap",
          },
        },
      ],
    }));
    await expect(
      associated.client.bootstrapProfileAssociated(ID),
    ).resolves.toBe(true);
    const detaching = setup(() => ({
      IamInstanceProfileAssociations: [
        {
          AssociationId: "iip-assoc-1",
          IamInstanceProfile: { Arn: BOOTSTRAP_PROFILE_ARN },
          State: "disassociating",
        },
      ],
    }));
    await expect(detaching.client.bootstrapProfileAssociated(ID)).resolves.toBe(
      false,
    );
    await expect(
      detaching.client.bootstrapProfileAssociated(ID, {
        includeDetaching: true,
      }),
    ).resolves.toBe(true);
    const other = setup(() => ({
      IamInstanceProfileAssociations: [
        {
          AssociationId: "iip-assoc-1",
          IamInstanceProfile: {
            Arn: "arn:aws:iam::111122223333:instance-profile/something-else",
          },
        },
      ],
    }));
    await expect(other.client.bootstrapProfileAssociated(ID)).resolves.toBe(
      false,
    );
    const none = setup(() => ({ IamInstanceProfileAssociations: [] }));
    await expect(none.client.bootstrapProfileAssociated(ID)).resolves.toBe(
      false,
    );
  });

  it("writes the bootstrap secret encrypted, tagged with the instance ARN, and overwrites an existing one", async () => {
    let exists = false;
    const { sent, client } = setup(({ name }) => {
      if (name === "CreateSecretCommand" && exists) {
        const error = new Error("exists");
        error.name = "ResourceExistsException";
        throw error;
      }
      exists = true;
      return {};
    });
    const value = {
      image:
        "873716897517.dkr.ecr.us-east-1.amazonaws.com/gradiated/prod/inference:gpu-base-inputs-abc",
      tailscaleAuthKey: "tskey-auth-bootstrap",
    };
    await client.writeBootstrapSecret(ID, value);
    await client.writeBootstrapSecret(ID, value);
    const secret = JSON.stringify({
      image: value.image,
      tailscale_auth_key: value.tailscaleAuthKey,
    });
    expect(sent).toEqual([
      {
        name: "CreateSecretCommand",
        input: {
          Name: `gradiated/gpu-bootstrap/${ID}`,
          SecretString: secret,
          KmsKeyId: "alias/gradiated-gpu-prod",
          Tags: [
            {
              Key: "gradiated:instance-arn",
              Value: `arn:aws:ec2:us-east-1:111122223333:instance/${ID}`,
            },
            { Key: "Project", Value: "gradiated" },
            { Key: "Environment", Value: "prod" },
          ],
        },
      },
      expect.objectContaining({ name: "CreateSecretCommand" }),
      {
        name: "DescribeSecretCommand",
        input: { SecretId: `gradiated/gpu-bootstrap/${ID}` },
      },
      {
        name: "PutSecretValueCommand",
        input: {
          SecretId: `gradiated/gpu-bootstrap/${ID}`,
          SecretString: secret,
        },
      },
    ]);
    await expect(
      client.writeBootstrapSecret(ID, { ...value, tailscaleAuthKey: "nope" }),
    ).rejects.toThrow();
  });

  it("waits for a forced deletion in progress to finish, then creates the secret, never restoring it", async () => {
    const clock = fakeClock();
    const { sent, client } = setup(({ name }) => {
      const deleting = clock.time < 4_000;
      if (name === "CreateSecretCommand" && deleting)
        throw failure("ResourceExistsException");
      if (name === "DescribeSecretCommand")
        return deleting
          ? { DeletedDate: new Date("2026-11-20T10:00:00Z") }
          : {};
      // Secrets Manager rejects a value for a secret pending deletion.
      if (name === "PutSecretValueCommand")
        throw failure("InvalidRequestException");
      return {};
    }, clock);
    const value = {
      image: "registry.example/gpu-base:abc",
      tailscaleAuthKey: "tskey-auth-bootstrap",
    };
    await client.writeBootstrapSecret(ID, value);
    expect(sent.map(({ name }) => name)).toEqual([
      "CreateSecretCommand",
      "DescribeSecretCommand",
      "CreateSecretCommand",
      "DescribeSecretCommand",
      "CreateSecretCommand",
      "DescribeSecretCommand",
      "CreateSecretCommand",
    ]);
    expect(clock.waits).toEqual([1_000, 2_000, 5_000]);

    // Bounded: a deletion that never finishes fails the write within about
    // two minutes, without overwriting or restoring the pending secret.
    const stuck = fakeClock();
    const forever = setup(({ name }) => {
      if (name === "CreateSecretCommand")
        throw failure("ResourceExistsException");
      if (name === "DescribeSecretCommand")
        return { DeletedDate: new Date("2026-11-20T10:00:00Z") };
      return {};
    }, stuck);
    await expect(
      forever.client.writeBootstrapSecret(ID, value),
    ).rejects.toThrow("still being deleted");
    expect(stuck.time).toBeLessThanOrEqual(2 * 60_000);
    expect(stuck.time).toBeGreaterThan(60_000);
    expect(
      forever.sent.filter(
        ({ name }) =>
          name !== "CreateSecretCommand" && name !== "DescribeSecretCommand",
      ),
    ).toEqual([]);

    // Deleted between the create and the describe: created again at once.
    let gone = false;
    const raced = setup(({ name }) => {
      if (name === "CreateSecretCommand" && !gone)
        throw failure("ResourceExistsException");
      if (name === "DescribeSecretCommand") {
        gone = true;
        throw failure("ResourceNotFoundException");
      }
      return {};
    }, fakeClock());
    await raced.client.writeBootstrapSecret(ID, value);
    expect(raced.sent.map(({ name }) => name)).toEqual([
      "CreateSecretCommand",
      "DescribeSecretCommand",
      "CreateSecretCommand",
    ]);
  });

  it("treats a bootstrap secret being deleted or gone as unreadable", async () => {
    const answers = [
      () => ({ Name: "x" }),
      () => ({ Name: "x", DeletedDate: new Date() }),
      () => {
        throw failure("ResourceNotFoundException");
      },
    ];
    const { sent, client } = setup(() => answers.shift()!());
    await expect(client.bootstrapSecretReadable(ID)).resolves.toBe(true);
    await expect(client.bootstrapSecretReadable(ID)).resolves.toBe(false);
    await expect(client.bootstrapSecretReadable(ID)).resolves.toBe(false);
    expect(sent[0]).toEqual({
      name: "DescribeSecretCommand",
      input: { SecretId: `gradiated/gpu-bootstrap/${ID}` },
    });
  });

  it("force-deletes the bootstrap secret and treats a missing one as deleted", async () => {
    let calls = 0;
    const { sent, client } = setup(() => {
      if (calls++) {
        const error = new Error("gone");
        error.name = "ResourceNotFoundException";
        throw error;
      }
      return {};
    });
    await expect(client.deleteBootstrapSecret(ID)).resolves.toBe(true);
    await expect(client.deleteBootstrapSecret(ID)).resolves.toBe(false);
    expect(sent[0]).toEqual({
      name: "DeleteSecretCommand",
      input: {
        SecretId: `gradiated/gpu-bootstrap/${ID}`,
        ForceDeleteWithoutRecovery: true,
      },
    });
  });

  it("leaves the old profile in place when cancelled during lookup", async () => {
    const stop = new AbortController();
    const { sent, client } = setup(() => {
      stop.abort();
      return {
        IamInstanceProfileAssociations: [
          {
            State: "associated",
            AssociationId: "test",
            IamInstanceProfile: { Arn: BOOTSTRAP_PROFILE_ARN },
          },
        ],
      };
    });
    await expect(
      client.disassociateBootstrapProfile(ID, stop.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(sent.map((call) => call.name)).toEqual([
      "DescribeIamInstanceProfileAssociationsCommand",
    ]);
  });

  it("does not grant bootstrap access when cancelled during profile lookup", async () => {
    const stop = new AbortController();
    const unverified = vi.fn();
    const { sent, client } = setup((_, signal) => {
      expect(signal).toBe(stop.signal);
      stop.abort();
      return { IamInstanceProfileAssociations: [] };
    });

    await expect(
      client.associateBootstrapProfile(ID, stop.signal, unverified),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(unverified).not.toHaveBeenCalled();
    expect(sent.map((call) => call.name)).toEqual([
      "DescribeIamInstanceProfileAssociationsCommand",
    ]);
  });

  it.each(["lookup", "attach", "missing ID"])(
    "reports uncertainty only for a submitted attach (%s)",
    async (stage) => {
      const unverified = vi.fn();
      const { client } = setup(({ name }) => {
        if (
          stage === "lookup" ||
          (stage === "attach" && name === "AssociateIamInstanceProfileCommand")
        )
          throw new Error("transport failure");
        return {};
      });
      await expect(
        client.associateBootstrapProfile(ID, undefined, unverified),
      ).rejects.toThrow(
        stage === "missing ID"
          ? "Missing EC2 profile association ID"
          : "transport failure",
      );
      expect(unverified).toHaveBeenCalledTimes(stage === "lookup" ? 0 : 1);
    },
  );

  it("associates the bootstrap profile only when the instance has none, and removes only that one", async () => {
    let associated: {
      AssociationId: string;
      IamInstanceProfile: { Arn: string };
    }[] = [];
    const { sent, client } = setup(({ name }) => {
      if (name === "DescribeIamInstanceProfileAssociationsCommand")
        return { IamInstanceProfileAssociations: associated };
      if (name === "AssociateIamInstanceProfileCommand") {
        associated = [
          {
            AssociationId: "iip-assoc-1",
            IamInstanceProfile: { Arn: BOOTSTRAP_PROFILE_ARN },
          },
        ];
        return { IamInstanceProfileAssociation: associated[0] };
      }
      if (name === "DisassociateIamInstanceProfileCommand") associated = [];
      return {};
    });
    await expect(client.associateBootstrapProfile(ID)).resolves.toBe(
      "iip-assoc-1",
    );
    await expect(client.associateBootstrapProfile(ID)).resolves.toBeUndefined();
    await expect(client.disassociateBootstrapProfile(ID)).resolves.toEqual({
      removed: 1,
      kept: [],
    });
    expect(sent.filter(({ name }) => !name.startsWith("Describe"))).toEqual([
      {
        name: "AssociateIamInstanceProfileCommand",
        input: {
          InstanceId: ID,
          IamInstanceProfile: { Name: "gradiated-gpu-prod-host-bootstrap" },
        },
      },
      {
        name: "DisassociateIamInstanceProfileCommand",
        input: { AssociationId: "iip-assoc-1" },
      },
    ]);
  });

  const profile = {
    InstanceId: ID,
    AssociationId: "new",
    IamInstanceProfile: { Arn: BOOTSTRAP_PROFILE_ARN },
    State: "associated",
  };
  const detached = { ...profile, State: "disassociated" };
  const replacement = { ...profile, AssociationId: "replacement" };
  const other = {
    ...replacement,
    IamInstanceProfile: {
      Arn: "arn:aws:iam::111122223333:instance-profile/other",
    },
  };

  it("waits through stale empty views and verifies its own detach by ID", async () => {
    const clock = fakeClock();
    const host = structuredClone(described);
    Reflect.deleteProperty(
      host.Reservations[0]!.Instances[0]!,
      "IamInstanceProfile",
    );
    const byTime = new Map([
      [16_000, { ...profile, State: "associating" }],
      [18_000, profile],
      [22_000, detached],
    ]);
    const { client, sent } = setup(({ name, input }) => {
      if (name === "DescribeInstancesCommand") return host;
      if (name === "DisassociateIamInstanceProfileCommand") return {};
      if (!input.AssociationIds) return { IamInstanceProfileAssociations: [] };

      expect(input).toEqual({ AssociationIds: ["new"] });
      if (clock.time === 12_000) throw failure("InvalidAssociationID.NotFound");
      const item = byTime.get(clock.time);
      return { IamInstanceProfileAssociations: item ? [item] : [] };
    }, clock);

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).resolves.toEqual({ removed: 1, kept: [] });
    expect(clock.time).toBe(22_000);
    expect(sent.filter(({ name }) => name.startsWith("Disassociate"))).toEqual([
      {
        name: "DisassociateIamInstanceProfileCommand",
        input: { AssociationId: "new" },
      },
    ]);
  });

  it.each(
    [
      [],
      [{ ...profile, State: undefined }],
      [{ ...profile, InstanceId: undefined }],
      [{ ...profile, AssociationId: undefined }],
      [{ ...profile, IamInstanceProfile: {} }],
    ].map((records) => ({ records })),
  )(
    "uses the complete active record when the ID lookup is inconclusive ($records)",
    async ({ records }) => {
      const clock = fakeClock();
      const { client, sent } = setup(({ name, input }) => {
        if (name === "DisassociateIamInstanceProfileCommand")
          return { IamInstanceProfileAssociation: detached };

        return {
          IamInstanceProfileAssociations: input.AssociationIds
            ? records
            : clock.time
              ? []
              : [profile],
        };
      }, clock);

      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).resolves.toEqual({ removed: 1, kept: [] });
      expect(
        sent.filter(({ name }) => name.startsWith("Disassociate")),
      ).toEqual([
        {
          name: "DisassociateIamInstanceProfileCommand",
          input: { AssociationId: "new" },
        },
      ]);
    },
  );

  it("never combines two incomplete records to authorize a detach", async () => {
    const clock = fakeClock();
    const { client, sent } = setup(
      ({ input }) => ({
        IamInstanceProfileAssociations: [
          input.AssociationIds
            ? { ...profile, State: undefined }
            : { ...profile, InstanceId: undefined },
        ],
      }),
      clock,
    );

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).rejects.toThrow(/unverified.*new/);
    expect(clock.time).toBe(60_000);
    expect(sent.every((call) => call.name.startsWith("Describe"))).toBe(true);
  });

  it("does not mistake a partial ID response for disappearance after detach", async () => {
    const clock = fakeClock();
    const { client, sent } = setup(({ name, input }) => {
      if (name === "DisassociateIamInstanceProfileCommand") return {};
      if (!input.AssociationIds) return { IamInstanceProfileAssociations: [] };
      return {
        IamInstanceProfileAssociations: [
          clock.time ? { ...profile, State: undefined } : profile,
        ],
      };
    }, clock);

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).rejects.toThrow(/unverified.*new/);
    expect(clock.time).toBe(60_000);
    expect(
      sent.filter(({ name }) => name.startsWith("Disassociate")),
    ).toHaveLength(1);
    expect(sent.some(({ name }) => name === "DescribeInstancesCommand")).toBe(
      false,
    );
  });

  it.each([
    { missing: "empty", result: { ...profile, State: "disassociating" } },
    { missing: "not found", result: { ...profile, State: "disassociating" } },
    { missing: "empty", result: undefined },
    { missing: "not found", result: { AssociationId: "new" } },
    { missing: "not found", result: { State: "disassociated" } },
  ])(
    "corroborates a disappearing detach with $missing reads after $result",
    async ({ missing, result }) => {
      const clock = fakeClock();
      const clean = structuredClone(described);
      Reflect.deleteProperty(
        clean.Reservations[0]!.Instances[0]!,
        "IamInstanceProfile",
      );
      const { client } = setup(({ name, input }) => {
        if (name === "DisassociateIamInstanceProfileCommand")
          return { IamInstanceProfileAssociation: result };
        if (name === "DescribeInstancesCommand")
          return clock.time === 6_000 ? described : clean;
        if (clock.time && input.AssociationIds && missing === "not found")
          throw failure("InvalidAssociationID.NotFound");

        return { IamInstanceProfileAssociations: clock.time ? [] : [profile] };
      }, clock);

      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).resolves.toEqual({ removed: 1, kept: [] });
      expect(clock.time).toBe(12_000);
    },
  );

  it.each(["id", "active", "stale id", "after request"])(
    "verifies a disappearing detach observed via %s without resubmitting",
    async (source) => {
      const clock = fakeClock();
      const clean = structuredClone(described);
      Reflect.deleteProperty(
        clean.Reservations[0]!.Instances[0]!,
        "IamInstanceProfile",
      );
      const { client, sent } = setup(({ name, input }) => {
        if (name === "DescribeInstancesCommand") return clean;
        if (name === "DisassociateIamInstanceProfileCommand") return {};
        if (source === "after request" && !clock.time)
          return { IamInstanceProfileAssociations: [profile] };

        if (clock.time > (source === "after request" ? 2000 : 0)) {
          if (input.AssociationIds)
            throw failure("InvalidAssociationID.NotFound");
          return { IamInstanceProfileAssociations: [] };
        }

        if (source === "stale id" && input.AssociationIds)
          return { IamInstanceProfileAssociations: [profile] };

        const visible =
          source === "active" || source === "stale id"
            ? !input.AssociationIds
            : input.AssociationIds;
        return {
          IamInstanceProfileAssociations: visible
            ? [{ ...profile, State: "disassociating" }]
            : [],
        };
      }, clock);

      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).resolves.toEqual({ removed: 1, kept: [] });
      expect(
        sent.filter(({ name }) => name.startsWith("Disassociate")),
      ).toHaveLength(source === "after request" ? 1 : 0);
      expect(
        sent.filter(({ name }) => name === "DescribeInstancesCommand"),
      ).toHaveLength(3);
    },
  );

  it.each([undefined, {}, { Arn: "" }])(
    "distinguishes omitted and unidentified profiles before root replacement with empty associations (%j)",
    async (profile) => {
      const observed = structuredClone(described);
      const host = observed.Reservations[0]!.Instances[0]!;
      if (profile) Reflect.set(host, "IamInstanceProfile", profile);
      else Reflect.deleteProperty(host, "IamInstanceProfile");

      const { client, sent } = setup(({ name }) => {
        if (name === "DescribeInstancesCommand") return observed;
        if (name === "DescribeSecretCommand")
          throw failure("ResourceNotFoundException");
        return { IamInstanceProfileAssociations: [] };
      });

      const result = prepareReplacement(client, await client.instance(ID));
      if (!profile) {
        await expect(result).resolves.toBe(false);
        return;
      }

      await expect(result).rejects.toThrow("unidentified instance profile");
      expect(sent.map(({ name }) => name)).toEqual([
        "DescribeInstancesCommand",
      ]);
    },
  );

  it("keeps a partial profile visible to cleanup without breaking instance discovery", async () => {
    const clock = fakeClock();
    const partial = structuredClone(described);
    Reflect.deleteProperty(
      partial.Reservations[0]!.Instances[0]!.IamInstanceProfile,
      "Arn",
    );
    const { client } = setup(({ name }) => {
      if (name === "DescribeInstancesCommand") return partial;
      return {
        IamInstanceProfileAssociations: clock.time
          ? []
          : [{ ...profile, State: "disassociating" }],
      };
    }, clock);

    expect((await client.instance(ID)).id).toBe(ID);
    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).rejects.toThrow(/unverified.*new/);
  });

  it("rejects profile-free observations from another AWS account", async () => {
    const clock = fakeClock();
    const host = structuredClone(described);
    host.Reservations[0]!.OwnerId = "222233334444";
    Reflect.deleteProperty(
      host.Reservations[0]!.Instances[0]!,
      "IamInstanceProfile",
    );
    const { client } = setup(({ name }) => {
      if (name === "DisassociateIamInstanceProfileCommand")
        return {
          IamInstanceProfileAssociation: {
            ...profile,
            State: "disassociating",
          },
        };
      if (name === "DescribeInstancesCommand") return host;

      return { IamInstanceProfileAssociations: clock.time ? [] : [profile] };
    }, clock);

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).rejects.toThrow(/unverified.*new/);
  });

  it("keeps a confirmed detach response until the active view catches up", async () => {
    const clock = fakeClock();
    const { client } = setup(({ name, input }) => {
      if (name === "DisassociateIamInstanceProfileCommand")
        return { IamInstanceProfileAssociation: detached };

      if (input.AssociationIds && clock.time > 0)
        throw failure("InvalidAssociationID.NotFound");

      return {
        IamInstanceProfileAssociations:
          clock.time < 4_000 ? [profile] : [other],
      };
    }, clock);

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).resolves.toEqual({ removed: 1, kept: [other.IamInstanceProfile.Arn] });
    expect(clock.time).toBe(4_000);
  });

  it.each([
    { State: "associated" },
    { State: "associating" },
    {
      IamInstanceProfile: {
        Arn: BOOTSTRAP_PROFILE_ARN.replace("111122223333", "222233334444"),
      },
    },
    { ...detached, AssociationId: "other" },
    { ...detached, InstanceId: "i-00000000000000000" },
    { ...detached, IamInstanceProfile: other.IamInstanceProfile },
  ])(
    "rejects conflicting responses even on a profile-free instance (%j)",
    async (item) => {
      const clock = fakeClock();
      const clean = structuredClone(described);
      Reflect.deleteProperty(
        clean.Reservations[0]!.Instances[0]!,
        "IamInstanceProfile",
      );
      const { client } = setup(({ name }) => {
        if (name === "DescribeInstancesCommand") return clean;
        if (name === "DisassociateIamInstanceProfileCommand")
          return { IamInstanceProfileAssociation: item };

        return { IamInstanceProfileAssociations: clock.time ? [] : [profile] };
      }, clock);

      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).rejects.toThrow(/unverified.*new/);
    },
  );

  it("allows a full detach window after a slow attachment", async () => {
    const clock = fakeClock();
    const { client, sent } = setup(({ name, input }) => {
      if (name === "DisassociateIamInstanceProfileCommand") return {};
      if (clock.time >= 80_000)
        return {
          IamInstanceProfileAssociations: input.AssociationIds
            ? [detached]
            : [],
        };

      const state =
        clock.time < 40_000
          ? "associating"
          : clock.time === 40_000
            ? "associated"
            : "disassociating";
      return {
        IamInstanceProfileAssociations: [{ ...profile, State: state }],
      };
    }, clock);

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).resolves.toEqual({ removed: 1, kept: [] });
    expect(clock.time).toBe(80_000);
    expect(
      sent.filter(({ name }) => name.startsWith("Disassociate")),
    ).toHaveLength(1);
  });

  it.each([false, true])(
    "reports a replacement without detaching it (already detached: %s)",
    async (alreadyDetached) => {
      let gone = alreadyDetached;
      const { client, sent } = setup(({ name, input }) => {
        if (name === "DisassociateIamInstanceProfileCommand") {
          gone = true;
          return {};
        }
        return {
          IamInstanceProfileAssociations: [
            gone ? (input.AssociationIds ? detached : replacement) : profile,
          ],
        };
      }, fakeClock());

      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).rejects.toThrow("unexpected bootstrap association");
      expect(
        sent
          .filter(({ name }) => name.startsWith("Disassociate"))
          .map(({ input }) => input),
      ).toEqual(alreadyDetached ? [] : [{ AssociationId: "new" }]);
    },
  );

  it("confirms an already removed association by ID and keeps another profile", async () => {
    const { client, sent } = setup(
      ({ input }) => ({
        IamInstanceProfileAssociations: input.AssociationIds
          ? [detached]
          : [other],
      }),
      fakeClock(),
    );

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).resolves.toEqual({ removed: 0, kept: [other.IamInstanceProfile.Arn] });
    expect(sent.every((call) => call.name.startsWith("Describe"))).toBe(true);
  });

  it.each([false, true])(
    "reports unverified cleanup on persistent empty reads (detach sent: %s)",
    async (detach) => {
      const clock = fakeClock();
      let visible = detach;
      const { client, sent } = setup(({ name }) => {
        if (name === "DescribeInstancesCommand") return described;
        if (name === "DisassociateIamInstanceProfileCommand") visible = false;
        return { IamInstanceProfileAssociations: visible ? [profile] : [] };
      }, clock);

      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).rejects.toThrow(/unverified.*new/);
      expect(clock.time).toBe(60_000);
      expect(
        sent.filter(({ name }) => name.startsWith("Disassociate")),
      ).toHaveLength(detach ? 1 : 0);
    },
  );

  it.each([
    { ...profile, InstanceId: "i-00000000000000000" },
    { ...other, AssociationId: "new" },
    { ...detached, AssociationId: "unrelated" },
    { InstanceId: "i-00000000000000000" },
    { IamInstanceProfile: other.IamInstanceProfile },
    { AssociationId: "unrelated" },
  ])(
    "rejects mismatched ID lookup results without detaching anything (%j)",
    async (item) => {
      const { client, sent } = setup(
        ({ input }) => ({
          IamInstanceProfileAssociations: input.AssociationIds
            ? [item]
            : [profile],
        }),
        fakeClock(),
      );

      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).rejects.toThrow(/unverified.*new/);
      expect(sent.every((call) => call.name.startsWith("Describe"))).toBe(true);
    },
  );

  it.each([
    { ...profile, InstanceId: "i-00000000000000000" },
    { ...other, AssociationId: "new" },
  ])(
    "rejects a conflicting active identity for the same ID (%j)",
    async (item) => {
      const { client, sent } = setup(
        ({ input }) => ({
          IamInstanceProfileAssociations: input.AssociationIds
            ? [profile]
            : [item],
        }),
        fakeClock(),
      );
      await expect(
        client.disassociateBootstrapProfile(ID, undefined, "new"),
      ).rejects.toThrow(/unverified.*new/);
      expect(sent.every((call) => call.name.startsWith("Describe"))).toBe(true);
    },
  );

  it("fails closed if a replacement is visible before the expected association", async () => {
    const { client, sent } = setup(
      ({ input }) => ({
        IamInstanceProfileAssociations: input.AssociationIds
          ? []
          : [replacement],
      }),
      fakeClock(),
    );

    await expect(
      client.disassociateBootstrapProfile(ID, undefined, "new"),
    ).rejects.toThrow("unexpected bootstrap association");
    expect(sent.every((call) => call.name.startsWith("Describe"))).toBe(true);
  });

  it("waits for a bootstrap profile already disassociating to disappear", async () => {
    const clock = fakeClock();
    const other = "arn:aws:iam::111122223333:instance-profile/other";
    const { sent, client } = setup(({ name, input }) => {
      expect(name).toBe("DescribeIamInstanceProfileAssociationsCommand");
      expect(input.Filters).toContainEqual({
        Name: "state",
        Values: ["associating", "associated", "disassociating"],
      });
      return {
        IamInstanceProfileAssociations:
          clock.waits.length < 2
            ? [
                {
                  AssociationId: "iip-assoc-1",
                  IamInstanceProfile: { Arn: BOOTSTRAP_PROFILE_ARN },
                  State: "disassociating",
                },
              ]
            : [
                {
                  AssociationId: "iip-assoc-2",
                  IamInstanceProfile: { Arn: other },
                  State: "associated",
                },
              ],
      };
    }, clock);

    await expect(client.disassociateBootstrapProfile(ID)).resolves.toEqual({
      removed: 1,
      kept: [other],
    });
    expect(sent).toHaveLength(3);
  });

  it("fails cleanup if the bootstrap profile does not finish detaching", async () => {
    let state = "associated";
    const clock = fakeClock();
    const { client } = setup(({ name }) => {
      if (name === "DisassociateIamInstanceProfileCommand") {
        state = "disassociating";
        return {};
      }

      return {
        IamInstanceProfileAssociations: [
          {
            AssociationId: "iip-assoc-1",
            IamInstanceProfile: { Arn: BOOTSTRAP_PROFILE_ARN },
            State: state,
          },
        ],
      };
    }, clock);

    await expect(client.disassociateBootstrapProfile(ID)).rejects.toThrow(
      "still has its bootstrap instance profile",
    );
    expect(clock.waits.length).toBeGreaterThan(0);
  });

  it("reports a detach timeout if the internal deadline aborts an EC2 call", async () => {
    const timer = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timer.signal);
    try {
      const { client } = setup(({ name }, signal) => {
        if (name === "DisassociateIamInstanceProfileCommand") {
          timer.abort();
          signal?.throwIfAborted();
        }

        return { IamInstanceProfileAssociations: [profile] };
      });

      await expect(client.disassociateBootstrapProfile(ID)).rejects.toThrow(
        "still has its bootstrap instance profile",
      );
    } finally {
      timeout.mockRestore();
    }
  });

  it.each(["aws-us-gov", "aws-cn"])(
    "rejects operator roles in the unsupported %s partition",
    (partition) => {
      expect(() =>
        awsAccountOf(access.roleArn.replace("arn:aws:", `arn:${partition}:`)),
      ).toThrow();
    },
  );

  it.each([
    BOOTSTRAP_PROFILE_ARN.replace("111122223333", "222233334444"),
    BOOTSTRAP_PROFILE_ARN.replace("arn:aws:", "arn:aws-us-gov:"),
    BOOTSTRAP_PROFILE_ARN.replace("arn:aws:", "arn:aws-cn:"),
  ])("leaves a same-named foreign profile untouched (%s)", async (arn) => {
    const { client, sent } = setup(() => ({
      IamInstanceProfileAssociations: [
        { ...profile, IamInstanceProfile: { Arn: arn } },
      ],
    }));

    await expect(client.bootstrapProfileAssociated(ID)).resolves.toBe(false);
    await expect(client.disassociateBootstrapProfile(ID)).resolves.toEqual({
      removed: 0,
      kept: [arn],
    });
    expect(sent.map((call) => call.name)).toEqual([
      "DescribeIamInstanceProfileAssociationsCommand",
      "DescribeIamInstanceProfileAssociationsCommand",
    ]);
  });

  it("never disassociates a profile other than the bootstrap profile", async () => {
    const other = "arn:aws:iam::111122223333:instance-profile/other";
    const { sent, client } = setup(({ name }) =>
      name === "DescribeIamInstanceProfileAssociationsCommand"
        ? {
            IamInstanceProfileAssociations: [
              {
                AssociationId: "iip-assoc-2",
                IamInstanceProfile: { Arn: other },
              },
            ],
          }
        : {},
    );
    await expect(client.disassociateBootstrapProfile(ID)).resolves.toEqual({
      removed: 0,
      kept: [other],
    });
    expect(
      sent.filter(
        ({ name }) => name === "DisassociateIamInstanceProfileCommand",
      ),
    ).toEqual([]);
  });

  it("accepts the bootstrap profile already associated and refuses any other profile", async () => {
    const withProfile = (Arn: string) =>
      setup(({ name }) =>
        name === "DescribeIamInstanceProfileAssociationsCommand"
          ? {
              IamInstanceProfileAssociations: [
                { AssociationId: "iip-assoc-1", IamInstanceProfile: { Arn } },
              ],
            }
          : {},
      );
    const bootstrap = withProfile(BOOTSTRAP_PROFILE_ARN);
    await expect(
      bootstrap.client.associateBootstrapProfile(ID),
    ).resolves.toBeUndefined();
    const other = withProfile(
      "arn:aws:iam::111122223333:instance-profile/something-else",
    );
    await expect(other.client.associateBootstrapProfile(ID)).rejects.toThrow(
      "instance-profile/something-else, not gradiated-gpu-prod-host-bootstrap",
    );
    for (const { sent } of [bootstrap, other])
      expect(sent.map(({ name }) => name)).toEqual([
        "DescribeIamInstanceProfileAssociationsCommand",
      ]);
  });
});

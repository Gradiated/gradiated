import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";

const { send, sign } = vi.hoisted(() => ({ send: vi.fn(), sign: vi.fn() }));
vi.mock("@aws-sdk/client-s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-s3")>()),
  S3Client: class {
    send = send;
  },
}));
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: sign }));
import { ObjectStorage } from "../src/storage/object-storage.js";
import { createAdapterDownloads } from "../src/training/downloads.js";

const version = "0198ae50-94d8-7d4d-a8be-9f9b44b8c774";
const sha = "a".repeat(64);
const checksum = Buffer.from(sha, "hex").toString("base64");
const uri = `s3://artifacts/cartridges/${version}/${sha}/cartridge.safetensors`;
beforeEach(() => {
  vi.resetAllMocks();
  send.mockResolvedValue({
    ContentLength: 123,
    VersionId: "published-revision",
    ChecksumSHA256: checksum,
    ChecksumType: "FULL_OBJECT",
  });
  sign.mockResolvedValue("https://storage.example/archive?signature=test");
});
it("signs a bounded attachment link for the verified archive", async () => {
  const result = await createAdapterDownloads(
    new ObjectStorage("artifacts"),
  ).sign(uri, version, 123, sha);
  expect(send.mock.calls[0]![0].input).toEqual({
    ChecksumMode: "ENABLED",
    Bucket: "artifacts",
    Key: `cartridges/${version}/${sha}/cartridge.safetensors`,
  });
  expect(sign.mock.calls[0]![1].input).toMatchObject({
    VersionId: "published-revision",
    ResponseContentDisposition: 'attachment; filename="cartridge.safetensors"',
    ResponseContentType: "application/octet-stream",
  });
  expect(sign.mock.calls[0]![2]).toEqual({ expiresIn: 300 });
  expect(Date.parse(result.expires_at) - Date.now()).toBeLessThanOrEqual(
    300_000,
  );
  expect(result.url).toContain("https://storage.example/");
});
it.each([
  uri.replace("artifacts", "foreign"),
  uri.replace(version, "another-version"),
  `s3://artifacts/cartridges/${version}/../private.safetensors`,
  `s3://artifacts/runs/${version}/output/1/adapter.tar.gz`,
  `https://example.com/adapter.tar.gz`,
])(
  "rejects an archive outside the configured version: %s",
  async (candidate) => {
    await expect(
      createAdapterDownloads(new ObjectStorage("artifacts")).sign(
        candidate,
        version,
        123,
        sha,
      ),
    ).rejects.toThrow("unavailable");
    expect(send).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  },
);
it("signs a grad artifact bundle at the key grad resolved, inside its workspace only", async () => {
  const workspace = "0198ae50-94d8-7d4d-a8be-9f9b44b8c775";
  const downloads = createAdapterDownloads(
    new ObjectStorage("artifacts"),
    new ObjectStorage("grad-training"),
  );

  for (const key of [
    `artifacts/${workspace}/${sha}`,
    `ws/${workspace}/jobs/job_1/1/${sha}`,
  ]) {
    await downloads.sign(
      `s3://grad-training/${key}`,
      version,
      123,
      sha,
      workspace,
    );
    expect(send.mock.lastCall![0].input).toMatchObject({
      Bucket: "grad-training",
      Key: key,
    });
  }

  const bundle = `s3://grad-training/artifacts/${workspace}/${sha}`;
  for (const [candidate, scope] of [
    [bundle, version],
    [`s3://grad-training/artifacts/${version}/${sha}`, workspace],
    [
      `s3://grad-training/artifacts/${workspace}/../${version}/${sha}`,
      workspace,
    ],
    [`s3://grad-training/datasets/${workspace}/${sha}`, workspace],
    [bundle.replace("grad-training", "artifacts"), workspace],
  ] as const)
    await expect(
      downloads.sign(candidate, version, 123, sha, scope),
    ).rejects.toThrow("unavailable");
  expect(send).toHaveBeenCalledTimes(2);
});
it.each([
  `s3://artifacts/cartridges/another-run/${sha}/cartridge.safetensors`,
  `s3://artifacts/cartridges/${version}/${sha}/other.safetensors`,
])(
  "rejects a cartridge outside the configured version: %s",
  async (candidate) => {
    await expect(
      createAdapterDownloads(new ObjectStorage("artifacts")).sign(
        candidate,
        version,
        123,
        sha,
      ),
    ).rejects.toThrow("unavailable");
    expect(sign).not.toHaveBeenCalled();
  },
);
it("does not sign missing or truncated objects", async () => {
  send.mockRejectedValueOnce(new Error("NoSuchKey"));
  await expect(
    createAdapterDownloads(new ObjectStorage("artifacts")).sign(
      uri,
      version,
      123,
      sha,
    ),
  ).rejects.toThrow("could not be downloaded");
  send.mockResolvedValueOnce({ ContentLength: 12 });
  await expect(
    createAdapterDownloads(new ObjectStorage("artifacts")).sign(
      uri,
      version,
      123,
      sha,
    ),
  ).rejects.toThrow("could not be downloaded");
  expect(sign).not.toHaveBeenCalled();
});

it("rejects equal-sized replacement bytes and unversioned storage", async () => {
  send.mockResolvedValueOnce({
    ContentLength: 123,
    VersionId: "replacement",
    ChecksumSHA256: "different",
    ChecksumType: "FULL_OBJECT",
  });
  await expect(
    createAdapterDownloads(new ObjectStorage("artifacts")).sign(
      uri,
      version,
      123,
      sha,
    ),
  ).rejects.toThrow("could not be downloaded");
  send.mockResolvedValueOnce({ ContentLength: 123 });
  await expect(
    createAdapterDownloads(new ObjectStorage("artifacts")).sign(
      uri,
      version,
      123,
      sha,
    ),
  ).rejects.toThrow("could not be downloaded");
  expect(sign).not.toHaveBeenCalled();
});

it("hashes archives without an S3 SHA256 and signs the verified version", async () => {
  const bytes = Buffer.from("published bytes");
  const digest = createHash("sha256").update(bytes).digest("hex");
  send.mockResolvedValueOnce({
    ContentLength: bytes.length,
    VersionId: "original",
  });
  send.mockResolvedValueOnce({
    Body: {
      transformToWebStream: () =>
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
    },
  });
  await createAdapterDownloads(new ObjectStorage("artifacts")).sign(
    uri,
    version,
    bytes.length,
    digest,
  );
  expect(send.mock.calls[1]![0].input.VersionId).toBe("original");
  expect(sign.mock.calls[0]![1].input.VersionId).toBe("original");
});

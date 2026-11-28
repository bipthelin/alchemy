import * as GCP from "@alchemy.run/gcp";
import { expect } from "@alchemy.run/test";
import * as Test from "@alchemy.run/test/Alchemy";
import * as storage from "@distilled.cloud/gcp/storage_v1";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import { MinimumLogLevel } from "effect/References";

const { test } = Test.make({ providers: GCP.providers() });

const logLevel = Effect.provideService(MinimumLogLevel, process.env.DEBUG ? "Debug" : "Info");

// Twelve grants on one bucket's policy. A deploy starts them together, so
// every one reads the same etag and all but one write on a stale one.
const ROLES = [
  "roles/storage.admin",
  "roles/storage.bucketViewer",
  "roles/storage.folderAdmin",
  "roles/storage.legacyBucketOwner",
  "roles/storage.legacyBucketReader",
  "roles/storage.legacyBucketWriter",
  "roles/storage.legacyObjectOwner",
  "roles/storage.legacyObjectReader",
  "roles/storage.objectAdmin",
  "roles/storage.objectCreator",
  "roles/storage.objectUser",
  "roles/storage.objectViewer",
] as const;

test.provider(
  "many grants on one policy in a single deploy all land",
  (stack) =>
    Effect.gen(function* () {
      yield* stack.destroy();

      const deployed = yield* stack.deploy(
        Effect.gen(function* () {
          const bucket = yield* GCP.Storage.Bucket("Shared", {});
          const account = yield* GCP.IAM.ServiceAccount("Reader", {});
          yield* Effect.forEach(
            ROLES,
            (role, index) =>
              GCP.IAM.Member(`Grant${index}`, {
                kind: "storage.bucket",
                name: bucket.bucketName,
                role,
                member: Output.interpolate`serviceAccount:${account.email}`,
              }),
            { concurrency: "unbounded" },
          );
          return { bucket: bucket.bucketName, email: account.email };
        }),
      );

      const policy = yield* storage.getIamPolicyBuckets({ bucket: deployed.bucket });
      const member = `serviceAccount:${deployed.email}`;
      const granted = (policy.bindings ?? [])
        .filter((binding) => (binding.members ?? []).includes(member))
        .map((binding) => binding.role)
        .toSorted();
      expect(granted).toEqual([...ROLES]);

      yield* stack.destroy();
    }).pipe(logLevel),
  { tags: ["provider:gcp", "provider:gcp:iam", "live"], timeout: 300_000 },
);

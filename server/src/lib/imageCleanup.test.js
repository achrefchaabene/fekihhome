import assert from "node:assert/strict";
import test from "node:test";
import { createImageCleanup } from "./imageCleanup.js";

function fixture(destroy) {
  let time = new Date("2026-01-01T00:00:00Z");
  const records = new Map();
  const references = new Set();
  const jobs = {
    async bulkWrite(operations) {
      for (const { updateOne } of operations) {
        const id = updateOne.filter.cloudinaryId;
        if (!records.has(id)) records.set(id, { _id: id, ...updateOne.update.$setOnInsert });
      }
    },
    async findOneAndUpdate(filter, update) {
      const record = [...records.values()].find((item) =>
        item.nextAttemptAt <= filter.nextAttemptAt.$lte && item.leaseUntil <= filter.leaseUntil.$lte
      );
      if (!record) return null;
      Object.assign(record, update.$set);
      return { ...record };
    },
    async updateOne(filter, update) {
      const record = records.get(filter._id);
      if (record?.leaseUntil.getTime() === filter.leaseUntil.getTime()) Object.assign(record, update.$set);
    },
    async deleteOne(filter) {
      const record = records.get(filter._id);
      if (record?.leaseUntil.getTime() === filter.leaseUntil.getTime()) records.delete(filter._id);
    }
  };
  const dependencies = {
    jobs,
    products: { exists: async (filter) => references.has(filter.$or[0].cloudinaryId) },
    destroy,
    now: () => time,
    log: () => {}
  };
  return {
    worker: createImageCleanup(dependencies), dependencies, records, references,
    advance: (ms) => { time = new Date(time.getTime() + ms); }
  };
}

test("failed Cloudinary deletion remains queued and succeeds after a worker restart", async () => {
  let calls = 0;
  const f = fixture(async () => {
    if (++calls === 1) throw new Error("Cloudinary unavailable");
    return { result: "ok" };
  });
  await f.worker.enqueue([{ cloudinaryId: "photo" }, { cloudinaryId: "photo" }]);
  assert.equal(f.records.size, 1);
  await f.worker.processPending();
  assert.equal(f.records.get("photo").attempts, 1);
  await f.worker.processPending();
  assert.equal(calls, 1, "do not retry before the scheduled time");
  f.advance(30_000);
  await createImageCleanup(f.dependencies).processPending();
  assert.equal(calls, 2);
  assert.equal(f.records.size, 0);
});

test("cleanup does not destroy a photo while a product still references it", async () => {
  let calls = 0;
  const f = fixture(async () => { calls += 1; return { result: "ok" }; });
  f.references.add("photo");
  await f.worker.enqueue([{ cloudinaryId: "photo" }]);
  await f.worker.processPending();
  assert.equal(calls, 0);
  assert.equal(f.records.size, 1);
  f.references.delete("photo");
  f.advance(300_000);
  await f.worker.processPending();
  assert.equal(calls, 1);
  assert.equal(f.records.size, 0);
});

test("already removed photos complete; unexpected Cloudinary responses are retried", async () => {
  const f = fixture(async (id) => ({ result: id === "gone" ? "not found" : "error" }));
  await f.worker.enqueue([{ cloudinaryId: "gone" }, { cloudinaryId: "failed" }]);
  await f.worker.processPending();
  assert.equal(f.records.has("gone"), false);
  assert.equal(f.records.get("failed").attempts, 1);
});

test("a job claimed by another worker is recovered after its lease expires", async () => {
  let calls = 0;
  const f = fixture(async () => { calls += 1; return { result: "ok" }; });
  await f.worker.enqueue([{ cloudinaryId: "photo" }]);
  f.records.get("photo").leaseUntil = new Date("2026-01-01T00:02:00Z");
  await f.worker.processPending();
  assert.equal(calls, 0);
  f.advance(120_000);
  await f.worker.processPending();
  assert.equal(calls, 1);
});

test("retries back off and keep retrying at most once per hour", async () => {
  const f = fixture(async () => { throw new Error("Offline"); });
  await f.worker.enqueue([{ cloudinaryId: "photo" }]);
  let elapsed = 0;
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    await f.worker.processPending();
    const job = f.records.get("photo");
    const expected = Math.min(3_600_000, 30_000 * 2 ** Math.min(attempt - 1, 7));
    assert.equal(job.attempts, attempt);
    assert.equal(job.nextAttemptAt.getTime() - Date.parse("2026-01-01T00:00:00Z") - elapsed, expected);
    f.advance(expected);
    elapsed += expected;
  }
});

import cloudinary from "./cloudinary.js";
import Product from "../models/Product.js";
import ImageCleanupJob from "../models/ImageCleanupJob.js";

const POLL_MS = 30_000;
const LEASE_MS = 120_000;

// Dependencies are injectable so retries can be tested without deleting real assets.
export function createImageCleanup({
  jobs = ImageCleanupJob,
  products = Product,
  destroy = (id) => cloudinary.uploader.destroy(id, { resource_type: "image", invalidate: true, timeout: 15_000 }),
  now = () => new Date(),
  log = console.error
} = {}) {
  let running = false;
  let timer;

  async function enqueue(images) {
    const ids = [...new Set(images.map((image) => image.cloudinaryId).filter(Boolean))];
    if (!ids.length) return;
    await jobs.bulkWrite(ids.map((cloudinaryId) => ({
      updateOne: {
        filter: { cloudinaryId },
        update: { $setOnInsert: { cloudinaryId, attempts: 0, nextAttemptAt: now(), leaseUntil: new Date(0) } },
        upsert: true
      }
    })));
  }

  async function processPending() {
    if (running) return;
    running = true;
    try {
      // Bound each batch so cleanup does not monopolize the API process.
      for (let index = 0; index < 20; index += 1) {
        const job = await jobs.findOneAndUpdate({
          nextAttemptAt: { $lte: now() },
          leaseUntil: { $lte: now() }
        }, { $set: { leaseUntil: new Date(now().getTime() + LEASE_MS) } }, {
          new: true, sort: { nextAttemptAt: 1 }
        });
        if (!job) break;
        const claim = { _id: job._id, leaseUntil: job.leaseUntil };
        try {
          // Jobs are persisted BEFORE deleting/updating the product. If that write
          // fails (or the server restarts), never remove images still in use.
          const inUse = await products.exists({ $or: [
            { cloudinaryId: job.cloudinaryId },
            { "images.cloudinaryId": job.cloudinaryId }
          ] });
          if (inUse) {
            await jobs.updateOne(claim, { $set: {
              leaseUntil: new Date(0), nextAttemptAt: new Date(now().getTime() + 300_000)
            } });
            continue;
          }
          const result = await destroy(job.cloudinaryId);
          if (!["ok", "not found"].includes(result?.result)) {
            throw new Error(`Cloudinary deletion result: ${result?.result || "missing"}`);
          }
          await jobs.deleteOne(claim);
        } catch (error) {
          const attempts = job.attempts + 1;
          const delay = Math.min(3_600_000, 30_000 * 2 ** Math.min(attempts - 1, 7));
          await jobs.updateOne(claim, {
            $set: {
              attempts, lastError: String(error.message || error).slice(0, 500),
              nextAttemptAt: new Date(now().getTime() + delay), leaseUntil: new Date(0)
            }
          });
          log("Cloudinary cleanup failed; retry scheduled", job.cloudinaryId);
        }
      }
    } catch (error) {
      // A claimed job stays durable and becomes available when its lease expires.
      log("Image cleanup worker failed", error);
    } finally {
      running = false;
    }
  }

  async function start() {
    if (timer) return;
    await jobs.init();
    void processPending();
    timer = setInterval(() => void processPending(), POLL_MS);
    timer.unref();
  }

  function stop() {
    clearInterval(timer);
    timer = undefined;
  }

  return { enqueue, processPending, start, stop };
}

export const imageCleanup = createImageCleanup();

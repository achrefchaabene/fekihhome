import mongoose from "mongoose";

const imageCleanupJobSchema = new mongoose.Schema({
  cloudinaryId: { type: String, required: true, unique: true },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseUntil: { type: Date, default: () => new Date(0) },
  lastError: { type: String, default: "" }
}, { timestamps: true });

imageCleanupJobSchema.index({ nextAttemptAt: 1, leaseUntil: 1 });

export default mongoose.model("ImageCleanupJob", imageCleanupJobSchema);

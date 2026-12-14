import { Router } from "express";
import {
  createProduct,
  deleteProduct,
  listProducts,
  updateProduct
} from "../controllers/productController.js";
import { protect, requireAdmin } from "../middleware/auth.js";
import { upload } from "../middleware/upload.js";

const router = Router();

router.get("/", listProducts);
router.post("/", protect, requireAdmin, upload.array("image", 10), createProduct);
router.put("/:id", protect, requireAdmin, upload.array("image", 10), updateProduct);
router.delete("/:id", protect, requireAdmin, deleteProduct);

export default router;

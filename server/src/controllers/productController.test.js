import assert from "node:assert/strict";
import test from "node:test";
import Product from "../models/Product.js";
import { imageCleanup } from "../lib/imageCleanup.js";
import { deleteProduct } from "./productController.js";

test("product deletion persists cleanup for gallery and cover before removing the product", async (t) => {
  const events = [];
  t.mock.method(Product, "findById", async () => ({
    cloudinaryId: "cover",
    images: [{ cloudinaryId: "first" }, { cloudinaryId: "second" }],
    deleteOne: async () => { events.push("delete"); }
  }));
  t.mock.method(imageCleanup, "enqueue", async (images) => {
    events.push("enqueue");
    assert.deepEqual(images.map((image) => image.cloudinaryId), ["first", "second", "cover"]);
  });
  t.mock.method(imageCleanup, "processPending", async () => { events.push("process"); });
  await deleteProduct({ params: { id: "product" } }, {
    json: (body) => { assert.equal(body.message, "Produit supprime."); events.push("response"); }
  }, (error) => { throw error; });
  assert.deepEqual(events, ["enqueue", "delete", "process", "response"]);
});

test("product is retained if the cleanup job cannot be persisted", async (t) => {
  let deleted = false;
  const failure = new Error("MongoDB write unavailable");
  t.mock.method(Product, "findById", async () => ({
    cloudinaryId: "legacy-photo",
    deleteOne: async () => { deleted = true; }
  }));
  t.mock.method(imageCleanup, "enqueue", async () => { throw failure; });
  let receivedError;
  await deleteProduct({ params: { id: "product" } }, {
    json: () => assert.fail("must not report success")
  }, (error) => { receivedError = error; });
  assert.equal(receivedError, failure);
  assert.equal(deleted, false);
});

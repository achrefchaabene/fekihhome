import { Readable } from "node:stream";
import cloudinary from "../lib/cloudinary.js";
import Product from "../models/Product.js";
import { imageCleanup } from "../lib/imageCleanup.js";

function uploadToCloudinary(file) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "fekihhome/products",
        resource_type: "image",
        transformation: [
          {
            width: 1800,
            height: 1800,
            crop: "limit",
            quality: "auto:best",
            fetch_format: "auto"
          }
        ]
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    Readable.from(file.buffer).pipe(stream);
  });
}

function parseColors(body) {
  if (body.colors) {
    try {
      const parsed = JSON.parse(body.colors);
      if (Array.isArray(parsed)) {
        return parsed.filter((color) => color?.name).map((color) => ({
          name: String(color.name),
          hex: String(color.hex || "#1f6f5b"),
          ...(color.imageIndex != null ? { imageIndex: Number(color.imageIndex) } : {})
        }));
      }
    } catch {
      return [];
    }
  }

  const names = String(body.colorNames || "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const hexes = String(body.colorHexes || "")
    .split(",")
    .map((hex) => hex.trim())
    .filter(Boolean);

  return names.map((name, index) => ({
    name,
    hex: hexes[index] || "#1f6f5b"
  }));
}

async function uploadImages(files) {
  const images = [];
  try {
    for (const file of files) {
      const uploaded = await uploadToCloudinary(file);
      images.push({ imageUrl: uploaded.secure_url, cloudinaryId: uploaded.public_id });
    }
    return images;
  } catch (error) {
    await removeImages(images);
    throw error;
  }
}

async function removeImages(images) {
  await imageCleanup.enqueue(images);
  void imageCleanup.processPending();
}

function storedImages(product) {
  return [...(product.images || []), { imageUrl: product.imageUrl, cloudinaryId: product.cloudinaryId }];
}

export async function listProducts(_request, response, next) {
  try {
    const products = await Product.find().sort({ createdAt: -1 });
    response.json(products);
  } catch (error) {
    next(error);
  }
}

export async function createProduct(request, response, next) {
  let images = [];
  try {
    if (!request.files?.length) {
      return response.status(400).json({ message: "Image produit requise." });
    }

    images = await uploadImages(request.files);
    const product = await Product.create({
      name: request.body.name,
      description: request.body.description,
      category: request.body.category,
      purchasePrice: Number(request.body.purchasePrice || 0),
      sellingPrice: Number(request.body.sellingPrice || request.body.price),
      promotion: {
        enabled: request.body.promotionEnabled === "on" || request.body.promotionEnabled === "true",
        price: Number(request.body.promotionPrice || 0)
      },
      colors: parseColors(request.body),
      stock: Number(request.body.stock),
      featured: request.body.featured === "on" || request.body.featured === "true",
      imageUrl: images[0].imageUrl,
      cloudinaryId: images[0].cloudinaryId,
      images
    });

    response.status(201).json(product);
  } catch (error) {
    await removeImages(images);
    next(error);
  }
}

export async function updateProduct(request, response, next) {
  let newImages = [];
  try {
    const product = await Product.findById(request.params.id);

    if (!product) {
      return response.status(404).json({ message: "Produit introuvable." });
    }

    product.name = request.body.name ?? product.name;
    product.description = request.body.description ?? product.description;
    product.category = request.body.category ?? product.category;
    product.purchasePrice =
      request.body.purchasePrice !== undefined ? Number(request.body.purchasePrice) : product.purchasePrice;
    product.sellingPrice =
      request.body.sellingPrice !== undefined ? Number(request.body.sellingPrice) : product.sellingPrice;
    product.promotion = {
      enabled:
        request.body.promotionEnabled !== undefined
          ? request.body.promotionEnabled === "on" ||
            request.body.promotionEnabled === "true" ||
            request.body.promotionEnabled === true
          : product.promotion?.enabled || false,
      price:
        request.body.promotionPrice !== undefined
          ? Number(request.body.promotionPrice || 0)
          : product.promotion?.price || 0
    };
    if (request.body.colors !== undefined || request.body.colorNames !== undefined || request.body.colorHexes !== undefined) {
      product.colors = parseColors(request.body);
    }
    product.stock = request.body.stock !== undefined ? Number(request.body.stock) : product.stock;
    product.featured =
      request.body.featured !== undefined
        ? request.body.featured === "on" || request.body.featured === "true" || request.body.featured === true
        : product.featured;

    const previousImages = storedImages(product);
    if (request.files?.length) {
      newImages = await uploadImages(request.files);
      product.images = newImages;
      product.imageUrl = newImages[0].imageUrl;
      product.cloudinaryId = newImages[0].cloudinaryId;
    }

    if (newImages.length) await imageCleanup.enqueue(previousImages);
    await product.save();
    newImages = [];
    void imageCleanup.processPending();
    response.json(product);
  } catch (error) {
    await removeImages(newImages);
    next(error);
  }
}

export async function deleteProduct(request, response, next) {
  try {
    const product = await Product.findById(request.params.id);

    if (!product) {
      return response.status(404).json({ message: "Produit introuvable." });
    }

    const images = storedImages(product);
    // Keep a durable cleanup record before removing the only image references.
    await imageCleanup.enqueue(images);
    await product.deleteOne();
    void imageCleanup.processPending();
    response.json({ message: "Produit supprime." });
  } catch (error) {
    next(error);
  }
}

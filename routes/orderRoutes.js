const express = require("express");
const router = express.Router();
const Order = require("../models/Order");
const mongoose = require("mongoose");
const auth = require("../middleware/auth");
const Product = require("../models/Product");

/* ========================= */
/* CREATE ORDER */
/* ========================= */
// router.post("/", async (req, res) => {
//   const { tableNo } = req.body;

//   // 🔍 Check active order for table
//   const activeOrder = await Order.findOne({
//     tableNo,
//     status: { $in: ["pending", "making"] },
//   });

//   if (activeOrder) {
//     return res.status(400).json({
//       msg: "Active order already exists for this table",
//     });
//   }

//   const order = await Order.create({
//     ...req.body,
//     status: "pending",
//   });

//   const io = req.app.get("io");
//   io.emit("refreshOrders");

//   res.json(order);
// });

async function incrementOrderCount(items) {
  for (const item of items) {
    await Product.findByIdAndUpdate(item._id, {
      $inc: { orderCount: item.qty },
    });
  }
}

router.post("/", async (req, res) => {
  const order = await Order.create({
    ...req.body,
    status: "pending",
    addOns: [],
    total: req.body.total || 0,
  });

  // update product orderCount
  await incrementOrderCount(req.body.items);
  req.app.get("io").emit("productsUpdated");


  req.app.get("io").emit("refreshOrders");
  res.json(order);
});

/* ========================= */
/* KITCHEN ORDERS (🔥 MOVE UP) */
/* ========================= */
router.get("/kitchen", async (req, res) => {
  const orders = await Order.find({
    status: { $in: ["pending", "making", "ready"] },
  }).sort({ createdAt: -1 });

  res.json(orders);
});

/* ========================= */
/* ADD-ON ITEMS */
/* ========================= */

router.put("/:id/addon", async (req, res) => {
  const order = await Order.findById(req.params.id);

  if (!order) {
    return res.status(404).json({ msg: "Order not found" });
  }

  if (order.status === "ready" || order.status === "served") {
    return res.status(400).json({
      msg: "Order is already ready. Add-on not allowed.",
    });
  }

  // ➕ push addon
  order.addOns.push({
    items: req.body.items,
    addedAt: new Date(),
  });

  await incrementOrderCount(req.body.items);
  req.app.get("io").emit("productsUpdated");


  // 🔁 RE-CALCULATE TOTAL (🔥 IMPORTANT)
  const itemsTotal = order.items.reduce((sum, i) => sum + i.price * i.qty, 0);

  const addOnsTotal = order.addOns.reduce((sum, addon) => {
    return sum + addon.items.reduce((aSum, a) => aSum + a.price * a.qty, 0);
  }, 0);

  order.total = itemsTotal + addOnsTotal;

  await order.save();

  const io = req.app.get("io");
  io.emit("refreshOrders");

  res.json(order);
});

router.put("/addon/by-table", async (req, res) => {
  const { tableNo, items } = req.body;

  // 🔍 find ACTIVE order only
  const order = await Order.findOne({
    tableNo,
    // status: { $nin: ["ready", "served"] },
    status: { $in: ["pending", "making"] },
  });

  // ❌ no active order → frontend must create new
  if (!order) {
    return res.status(409).json({
      msg: "No active order for this table",
    });
  }

  // ➕ add addon
  order.addOns.push({
    items,
    addedAt: new Date(),
  });

  await incrementOrderCount(req.body.items);
req.app.get("io").emit("productsUpdated");

  const itemsTotal = order.items.reduce((s, i) => s + i.price * i.qty, 0);

  const addOnsTotal = order.addOns.reduce(
    (s, a) => s + a.items.reduce((x, y) => x + y.price * y.qty, 0),
    0
  );

  order.total = itemsTotal + addOnsTotal;

  await order.save();

  req.app.get("io").emit("refreshOrders");
  res.json(order);
});

/* ========================= */
/* UPDATE STATUS */
/* ========================= */
// router.put("/:id/status", async (req, res) => {
//   const order = await Order.findByIdAndUpdate(
//     req.params.id,
//     { status: req.body.status },
//     { new: true }
//   );

//   const io = req.app.get("io");
//   io.emit("refreshOrders");

//   res.json(order);
// });

router.put("/:id/status", auth(["chef"]), async (req, res) => {
  const { status } = req.body;

  const order = await Order.findById(req.params.id);
  if (!order) {
    return res.status(404).json({ msg: "Order not found" });
  }

  // 🔒 Assign chef only once
  if (status === "making") {
    if (order.assignedChef?.userId) {
      return res.status(409).json({
        msg: `Already assigned to ${order.assignedChef.name}`,
      });
    }

    order.assignedChef = {
      userId: req.user._id,
      name: req.user.name,
    };
  }

  order.status = status;
  await order.save();

  req.app.get("io").emit("refreshOrders");
  res.json(order);
});

/* ========================= */
/* PRIORITY */
/* ========================= */
router.put("/:id/priority", async (req, res) => {
  const order = await Order.findByIdAndUpdate(
    req.params.id,
    { isPriority: req.body.isPriority },
    { new: true }
  );

  const io = req.app.get("io");
  io.emit("refreshOrders");

  res.json(order);
});

/* ========================= */
/* GET ALL ORDERS (LAST) */
/* ========================= */
// router.get("/", async (req, res) => {
//   const orders = await Order.find({
//     status: { $ne: "served" },
//   }).sort({ createdAt: -1 });

//   res.json(orders);
// });

router.get("/", async (req, res) => {
  const orders = await Order.find({
    $or: [
      { status: { $ne: "served" } }, // pending, making, ready
      { status: "served", paid: false }, // served but unpaid
    ],
  }).sort({ createdAt: -1 });

  res.json(orders);
});

/* ========================= */
/* UPDATE ORDER (SERVE / PAID) */
/* ========================= */
// router.put("/:id", async (req, res) => {
//   const updated = await Order.findByIdAndUpdate(req.params.id, req.body, {
//     new: true,
//   });

//   const io = req.app.get("io");
//   io.emit("refreshOrders");

//   res.json(updated);
// });

// router.put("/:id", async (req, res) => {
//   const updated = await Order.findByIdAndUpdate(
//     req.params.id,
//     { $set: req.body }, // ✅ SAFE UPDATE
//     { new: true }
//   );

//   const io = req.app.get("io");
//   io.emit("refreshOrders");

//   res.json(updated);
// });

router.put("/:id", async (req, res) => {
  const allowedUpdates = {};
  const allowedFields = ["status", "paid", "isPriority"];

  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      allowedUpdates[field] = req.body[field];
    }
  });

  const updated = await Order.findByIdAndUpdate(
    req.params.id,
    { $set: allowedUpdates },
    { new: true }
  );

  req.app.get("io").emit("refreshOrders");
  res.json(updated);
});

/* ========================= */
/* ORDER HISTORY (ADMIN) */
/* ========================= */
// router.get("/history", async (req, res) => {
//   const orders = await Order.find({
//     status: "served",
//     paid: true,
//   }).sort({ createdAt: -1 });

//   res.json(orders);
// });

// routes/orderRoutes.js
router.get("/history", async (req, res) => {
  const orders = await Order.find({
    status: "served",
    paid: true,
  }).sort({ updatedAt: -1 });

  res.json(orders);
});

/* ========================= */
/* GET ORDER BY ID */
/* ========================= */
router.get("/:id", async (req, res) => {
  const order = await Order.findById(req.params.id);

  if (!order) {
    return res.status(404).json(null);
  }

  res.json(order);
});

/* ========================= */
/* ADD-ON BY WAITER */
/* ========================= */
router.put("/by-waiter", async (req, res) => {
  const { tableNo, items } = req.body;

  if (!tableNo || !items || items.length === 0) {
    return res.status(400).json({ msg: "Invalid payload" });
  }

  const order = await Order.findOne({
    tableNo,
    status: { $in: ["pending", "making"] },
  });

  // ❌ If NO active order → tell frontend to CREATE new
  if (!order) {
    return res.status(409).json({
      msg: "No active order (create new)",
    });
  }

  // ❌ Do not allow add-on to ready/served
  if (order.status === "ready" || order.status === "served") {
    return res.status(400).json({
      msg: "Order already locked",
    });
  }

  // ➕ Add-on
  order.addOns.push({
    items,
    addedAt: new Date(),
  });

  await incrementOrderCount(req.body.items);
  req.app.get("io").emit("productsUpdated");


  // 🔁 Recalculate total
  const itemsTotal = order.items.reduce((s, i) => s + i.price * i.qty, 0);

  const addOnsTotal = order.addOns.reduce(
    (s, a) => s + a.items.reduce((x, y) => x + y.price * y.qty, 0),
    0
  );

  order.total = itemsTotal + addOnsTotal;

  await order.save();

  req.app.get("io").emit("refreshOrders");
  res.json(order);
});

module.exports = router;

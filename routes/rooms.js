const express = require("express");
const { nanoid } = require("nanoid");
const bcrypt = require("bcryptjs");
const Room = require("../models/Room");
const Message = require("../models/Message");
const { protect } = require("../middleware/auth");
const { decrypt } = require("../config/encryption");

const router = express.Router();

// POST /api/rooms — create a new room
router.post("/", protect, async (req, res) => {
  try {
    const { name, isPrivate, passcode } = req.body;
    const roomId = nanoid(8);

    const room = await Room.create({
      roomId,
      name: name || "Untitled Room",
      host: req.user.id.toString().startsWith("guest_") ? undefined : req.user.id,
      isPrivate: !!isPrivate,
      passcode: isPrivate && passcode ? await bcrypt.hash(passcode, 10) : undefined,
    });

    res.status(201).json({ success: true, room: { roomId: room.roomId, name: room.name, isPrivate: room.isPrivate } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Could not create room" });
  }
});

// GET /api/rooms/:roomId — fetch room info (for join screen)
router.get("/:roomId", protect, async (req, res) => {
  try {
    const room = await Room.findOne({ roomId: req.params.roomId });
    if (!room) return res.status(404).json({ success: false, message: "Room not found" });

    res.json({
      success: true,
      room: {
        roomId: room.roomId,
        name: room.name,
        isPrivate: room.isPrivate,
        activeParticipants: room.activeParticipants,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// GET /api/rooms/:roomId/messages — chat history (decrypted server-side, sent over HTTPS)
router.get("/:roomId/messages", protect, async (req, res) => {
  try {
    const messages = await Message.find({ roomId: req.params.roomId })
      .sort({ createdAt: 1 })
      .limit(200);

    const decoded = messages.map((m) => ({
      id: m._id,
      senderName: m.senderName,
      text: m.type === "text" ? decrypt(m.ciphertext) : null,
      type: m.type,
      fileMeta: m.fileMeta,
      createdAt: m.createdAt,
    }));

    res.json({ success: true, messages: decoded });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
});

module.exports = router;

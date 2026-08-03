const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    roomId: { type: String, required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    senderName: { type: String, required: true },
    // AES-256-GCM encrypted text (see config/encryption.js)
    ciphertext: { type: String, required: true },
    type: {
      type: String,
      enum: ["text", "file", "system"],
      default: "text",
    },
    fileMeta: {
      originalName: String,
      url: String,
      size: Number,
      mimeType: String,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Message", messageSchema);

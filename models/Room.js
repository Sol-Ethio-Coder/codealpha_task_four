const mongoose = require("mongoose");

const roomSchema = new mongoose.Schema(
  {
    roomId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    name: {
      type: String,
      default: "Untitled Room",
      trim: true,
    },
    host: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    isPrivate: {
      type: Boolean,
      default: false,
    },
    // hashed room passcode, only set when isPrivate is true
    passcode: {
      type: String,
      select: false,
    },
    activeParticipants: {
      type: Number,
      default: 0,
    },
    whiteboardSnapshot: {
      type: String, // encrypted JSON of the last whiteboard state
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Room", roomSchema);

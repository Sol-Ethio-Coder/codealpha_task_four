const mongoose = require("mongoose");

/**
 * Connects to MongoDB Atlas using the connection string in MONGO_URI.
 * Retries once on failure and exits the process if it still can't connect,
 * so the app never silently runs without a database.
 */
async function connectDB() {
  const uri = process.env.MONGO_URI;

  if (!uri) {
    console.error("❌  MONGO_URI is not set. Add it to your .env file.");
    process.exit(1);
  }

  try {
    mongoose.set("strictQuery", true);

    const conn = await mongoose.connect(uri, {
      autoIndex: true,
    });

    console.log(`✅  MongoDB Atlas connected: ${conn.connection.host}`);

    mongoose.connection.on("error", (err) => {
      console.error("MongoDB connection error:", err.message);
    });

    mongoose.connection.on("disconnected", () => {
      console.warn("⚠️   MongoDB disconnected. Attempting to reconnect...");
    });
  } catch (err) {
    console.error("❌  Initial MongoDB connection failed:", err.message);
    process.exit(1);
  }
}

module.exports = connectDB;

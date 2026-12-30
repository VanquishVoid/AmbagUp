import { verifyRoomAccess } from "./middleware/auth";
import { verifySessionToken } from "./utils/authCrypto";
import { userRepository } from "./repositories/userRepository";
import "dotenv/config";
import cors from "cors";
import dashboard, { createGroup } from "./routes/dashboard";
import google from "./routes/google";
import dotenv from "dotenv";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import authRouter from "./routes/auth";
import aiRouter from "./routes/ai";
import expensesRouter from "./routes/expenses";
import paymentsRouter from "./routes/payments";
import roomsRouter from "./routes/rooms";
import { createMessagesRouter } from "./routes/messages";
import { isSupabaseConfigured } from "./lib/supabase";
import { attachAuthenticatedSocketHandlers } from "./lib/socketAuth";
import { isEmailProviderConfigured } from "./services/emailService";

dotenv.config();

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 4000;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

app.use(cors({ origin: FRONTEND_URL }));
app.use(
  express.json({
    limit: "2mb",
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString("utf8");
    },
  })
);
app.use("/api/auth", google, authRouter);
app.use("/api/ai", aiRouter);
app.use("/api/expenses", expensesRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/rooms", roomsRouter);
app.get("/api/dashboard", dashboard);
app.post("/api/groups", createGroup);

const io = new Server(server, {
  addTrailingSlash: false,
  maxHttpBufferSize: 8192,
  cors: {
    origin: FRONTEND_URL,
    methods: ["GET", "POST"],
  },
});

app.use("/api/messages", createMessagesRouter(io));

// Sample Trip Biomes (in-memory starter data before DB integration)
const sampleTrips = [
  {
    id: "beach",
    name: "La Union Barkada Beach",
    biome: "beach",
    targetAmount: 8000,
    currentAmount: 6400,
    members: 6,
  },
  {
    id: "camp",
    name: "Tagaytay Pine Camp",
    biome: "camp",
    targetAmount: 5000,
    currentAmount: 4250,
    members: 5,
  },
  {
    id: "foodtrip",
    name: "Samgyup & Night Market",
    biome: "foodtrip",
    targetAmount: 3600,
    currentAmount: 2700,
    members: 4,
  },
  {
    id: "class",
    name: "CS 4A Thesis & Grad Fund",
    biome: "class",
    targetAmount: 12000,
    currentAmount: 9800,
    members: 28,
  },
];

// Health check
app.get("/api/health", (_req, res) => {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  res.json({
    status: "ok",
    service: "ambagup-backend",
    ...(process.env.LOCAL_FIXTURE === "1" && process.env.SUPABASE_URL === "http://127.0.0.1:55486" ? {localFixture:true} : {}),
    supabaseConfigured: isSupabaseConfigured,
    emailConfigured: isEmailProviderConfigured(),
    geminiConfigured: Boolean(geminiKey && geminiKey !== "your_api_key_here"),
    timestamp: new Date().toISOString(),
  });
});

// List sample trip rooms
app.get("/api/trips", (_req, res) => {
  res.json({ trips: sampleTrips });
});

// Broadcast invalidations and real-time Group Chat sockets (authenticated + room-membership verified)
app.set("io", io);
attachAuthenticatedSocketHandlers(io);

server.listen(PORT, process.env.BIND_HOST, () => {
  console.log(`AmbagUp backend listening on http://localhost:${PORT}`);
  console.log(
    isSupabaseConfigured
      ? "Supabase client configured (database connectivity not yet verified)"
      : "Supabase not configured — using in-memory fallback"
  );
});

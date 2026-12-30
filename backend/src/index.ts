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
import { isSupabaseConfigured } from "./lib/supabase";
import { isEmailProviderConfigured } from "./services/emailService";

dotenv.config();

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 4000;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

app.use(cors({ origin: FRONTEND_URL }));
app.use(express.json());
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

// Broadcast invalidations only. Every read and mutation goes through the authenticated API.
app.set("io",io);
io.use(async (socket,next) => {
  try {
    const {token,roomId} = socket.handshake.auth;
    const session = typeof token === "string" && token.length <= 4096 && verifySessionToken(token);
    if (!session || typeof roomId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(roomId)) throw Error();
    const user = await userRepository.findById(session.sub);
    if (!user || !(await verifyRoomAccess(user.id,roomId)).allowed) throw Error();
    socket.data.room = "room:" + roomId;
    next();
  } catch { next(new Error("Access denied")); }
});
io.on("connection",socket => {
  socket.join(socket.data.room);
  const expiry = setTimeout(() => socket.disconnect(true), 15 * 60_000);
  socket.once("disconnect",()=>clearTimeout(expiry));
});

server.listen(PORT, process.env.BIND_HOST, () => {
  console.log(`AmbagUp backend listening on http://localhost:${PORT}`);
  console.log(
    isSupabaseConfigured
      ? "Supabase client configured (database connectivity not yet verified)"
      : "Supabase not configured — using in-memory fallback"
  );
});

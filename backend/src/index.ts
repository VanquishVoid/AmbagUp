import "dotenv/config";
import cors from "cors";
import dashboard, { createGroup } from "./routes/dashboard";
import google from "./routes/google";
import dotenv from "dotenv";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import authRouter from "./routes/auth";
import { isSupabaseConfigured } from "./lib/supabase";

dotenv.config();

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 4000;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

app.use(cors({ origin: FRONTEND_URL }));
app.use(express.json());
app.use("/api/auth", google, authRouter);
app.get("/api/dashboard", dashboard);
app.post("/api/groups", createGroup);

const io = new Server(server, {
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
  res.json({
    status: "ok",
    service: "ambagup-backend",
    supabaseConfigured: isSupabaseConfigured,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    timestamp: new Date().toISOString(),
  });
});

// List sample trip rooms
app.get("/api/trips", (_req, res) => {
  res.json({ trips: sampleTrips });
});

// Phase 2 Gemini Free Model hook: Receipt Scanner placeholder
app.post("/api/ai/scan-receipt", (_req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.json({
      mode: "mock",
      message: "Gemini API key not configured yet — returning sample parsed receipt.",
      parsed: {
        merchant: "Seoul Grill Samgyup",
        items: [
          { name: "Unli Pork & Beef x4", price: 2396 },
          { name: "Soju & Iced Tea Pitcher", price: 604 },
        ],
        total: 3000,
        suggestedPerPerson: 750,
      },
    });
    return;
  }

  // TODO: Plug in @google/genai (gemini-2.5-flash) here
  res.status(501).json({ error: "Gemini integration pending implementation." });
});

// Real-time Messenger-style Group Chat & Live Money Pot sockets
io.on("connection", (socket) => {
  socket.on("join_room", (roomId: string) => {
    socket.join(roomId);
  });

  socket.on(
    "send_message",
    (payload: { roomId: string; sender: string; text: string; type?: string }) => {
      io.to(payload.roomId).emit("receive_message", {
        ...payload,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
      });
    }
  );

  socket.on(
    "contribute_pot",
    (payload: { roomId: string; sender: string; amount: number }) => {
      const trip = sampleTrips.find((t) => t.id === payload.roomId);
      if (trip) {
        trip.currentAmount = Math.min(
          trip.targetAmount,
          trip.currentAmount + payload.amount
        );
        io.to(payload.roomId).emit("pot_updated", {
          roomId: payload.roomId,
          currentAmount: trip.currentAmount,
          targetAmount: trip.targetAmount,
          lastContributor: payload.sender,
          lastAmount: payload.amount,
        });
      }
    }
  );
});

server.listen(PORT, process.env.BIND_HOST, () => {
  console.log(`AmbagUp backend listening on http://localhost:${PORT}`);
  console.log(
    isSupabaseConfigured
      ? "Supabase client configured (database connectivity not yet verified)"
      : "Supabase not configured — using in-memory fallback"
  );
});

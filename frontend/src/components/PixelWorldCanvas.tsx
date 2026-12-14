"use client";

import React, { useEffect, useRef } from "react";
import { BiomeId, TRIP_BIOMES } from "@/data/trips";

interface PixelWorldCanvasProps {
  activeBiome: BiomeId;
  autoRotate: boolean;
  coinBurstTrigger: number;
}

interface Star {
  x: number;
  y: number;
  size: number;
  phase: number;
  speed: number;
  color: string;
}

interface CoinParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

interface ExhaustPuff {
  angle: number;
  dist: number;
  life: number;
}

export default function PixelWorldCanvas({
  activeBiome,
  autoRotate,
  coinBurstTrigger,
}: PixelWorldCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeBiomeRef = useRef<BiomeId>(activeBiome);
  const autoRotateRef = useRef<boolean>(autoRotate);
  const coinsRef = useRef<CoinParticle[]>([]);

  useEffect(() => {
    activeBiomeRef.current = activeBiome;
  }, [activeBiome]);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  // Spawn golden pixel coins when user drops money into the pot
  useEffect(() => {
    if (coinBurstTrigger === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cx = canvas.width / 2;
    const cy = canvas.height * 0.62;
    for (let i = 0; i < 16; i++) {
      const spread = (Math.random() - 0.5) * 3.4;
      coinsRef.current.push({
        x: cx + (Math.random() - 0.5) * 30,
        y: cy,
        vx: spread,
        vy: -1.7 - Math.random() * 2.2,
        life: 1,
      });
    }
  }, [coinBurstTrigger]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const PIXEL_SCALE = 3;
    let width = 480;
    let height = 270;
    let stars: Star[] = [];

    const initStars = () => {
      const palette = ["#ffffff", "#bae6fd", "#fde68a", "#fbcfe8", "#94a3b8"];
      stars = Array.from({ length: 120 }, () => ({
        x: Math.floor(Math.random() * width),
        y: Math.floor(Math.random() * height * 0.85),
        size: Math.random() > 0.86 ? 2 : 1,
        phase: Math.random() * Math.PI * 2,
        speed: 0.8 + Math.random() * 2.2,
        color: palette[Math.floor(Math.random() * palette.length)],
      }));
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(320, Math.floor(rect.width / PIXEL_SCALE));
      height = Math.max(200, Math.floor(rect.height / PIXEL_SCALE));
      canvas.width = width;
      canvas.height = height;
      ctx.imageSmoothingEnabled = false;
      initStars();
    };

    resize();
    window.addEventListener("resize", resize);

    let worldAngle = 0;
    let busAngle = -0.32;
    let planeAngle = -1.05;
    let shootingStar = { active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0 };
    const exhausts: ExhaustPuff[] = [];
    const planeTrail: { x: number; y: number; life: number }[] = [];

    let animId = 0;
    let lastTime = performance.now();

    const px = (x: number, y: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    };

    // --- 8 DISTINCT 16-BIT PIXEL ART BIOMES (spaced every 45° around planet) ---

    // 1. 0° — MOUNTAIN CAMP (Tagaytay Pine Woods)
    const drawCampBiome = (r: number, t: number) => {
      for (let i = -30; i <= 30; i += 2) {
        const h =
          Math.max(0, 12 - Math.abs(i + 10) * 0.55) +
          Math.max(0, 9 - Math.abs(i - 14) * 0.5);
        px(i, -r - h, 2, h + 3, "#0f1c2e");
      }
      const drawPine = (x: number, scale: number) => {
        px(x - 1, -r - 4 * scale, 2, 5 * scale, "#4a2e1b");
        px(x - 5 * scale, -r - 7 * scale, 10 * scale, 4 * scale, "#14532d");
        px(x - 4 * scale, -r - 11 * scale, 8 * scale, 4 * scale, "#166534");
        px(x - 2 * scale, -r - 14 * scale, 4 * scale, 3 * scale, "#15803d");
      };
      drawPine(-24, 1.05);
      drawPine(-15, 1.25);
      drawPine(22, 1.15);

      // Glowing A-Frame Tent
      px(-5, -r - 11, 14, 11, "#9a3412");
      px(-3, -r - 13, 10, 2, "#c2410c");
      px(-1, -r - 15, 6, 2, "#ea580c");
      px(0, -r - 8, 5, 8, "#fbbf24");
      px(1, -r - 10, 3, 2, "#fef08a");

      // Crackling Campfire
      const flicker = Math.floor(t * 9) % 3;
      px(-12, -r - 2, 6, 2, "#57534e");
      px(-11, -r - 5 - (flicker === 1 ? 1 : 0), 4, 4, "#f97316");
      px(-10, -r - 6 - (flicker === 2 ? 1 : 0), 2, 3, "#fef08a");
      const sparkY = ((t * 14) % 10) + 6;
      px(-10 + Math.sin(t * 6) * 2, -r - sparkY, 1, 1, "#fde047");

      // Trail Signpost
      px(13, -r - 10, 2, 10, "#78350f");
      px(10, -r - 9, 8, 2, "#b45309");
      px(11, -r - 6, 7, 2, "#92400e");
    };

    // 2. 45° — BEACH OUTING (La Union Surf & Cove)
    const drawBeachBiome = (r: number, t: number) => {
      px(-30, -r - 2, 60, 4, "#d97706");
      px(-26, -r - 3, 52, 2, "#f59e0b");
      const waveShift = Math.floor(Math.sin(t * 3) * 2);
      px(10 + waveShift, -r - 2, 20, 2, "#0ea5e9");
      px(14 - waveShift, -r - 3, 10, 1, "#bae6fd");

      const sway = Math.round(Math.sin(t * 2.2) * 1.4);
      const drawPalm = (x: number, dir: number) => {
        for (let i = 0; i < 14; i += 2) {
          px(x + dir * (i * 0.22), -r - i - 2, 2, 2, "#78350f");
        }
        const topX = x + dir * 3 + sway;
        const topY = -r - 16;
        px(topX - 6, topY + 1, 6, 2, "#16a34a");
        px(topX + 1, topY + 1, 6, 2, "#22c55e");
        px(topX - 4, topY - 2, 4, 2, "#4ade80");
        px(topX + 1, topY - 2, 4, 2, "#22c55e");
        px(topX - 1, topY + 2, 2, 2, "#92400e");
      };
      drawPalm(-20, -1);
      drawPalm(19, 1);

      // Tiki Hut
      px(-7, -r - 9, 14, 9, "#78350f");
      px(-10, -r - 12, 20, 3, "#d97706");
      px(-7, -r - 15, 14, 3, "#f59e0b");
      px(-3, -r - 7, 6, 5, "#fde047");

      // Beach Umbrella
      px(10, -r - 9, 1, 9, "#e2e8f0");
      px(5, -r - 11, 11, 2, "#f43f5e");
      px(7, -r - 12, 7, 1, "#ffffff");
    };

    // 3. 90° — NIGHT FOODTRIP (Samgyup & Night Market)
    const drawFoodtripBiome = (r: number, t: number) => {
      const drawBuilding = (x: number, bw: number, bh: number) => {
        px(x, -r - bh, bw, bh + 2, "#1e1b4b");
        for (let wy = -r - bh + 2; wy < -r - 3; wy += 4) {
          for (let wx = x + 2; wx < x + bw - 2; wx += 3) {
            if ((wx * 7 + wy * 13) % 5 !== 0) {
              px(wx, wy, 2, 2, (wx + wy) % 2 === 0 ? "#fde047" : "#38bdf8");
            }
          }
        }
      };
      drawBuilding(-29, 10, 18);
      drawBuilding(17, 11, 20);

      // Food Stall
      px(-11, -r - 11, 22, 11, "#312e81");
      for (let i = -12; i < 12; i += 4) {
        px(i, -r - 14, 2, 3, "#f43f5e");
        px(i + 2, -r - 14, 2, 3, "#fef08a");
      }
      px(-8, -r - 8, 16, 5, "#fb923c");
      px(-6, -r - 7, 12, 3, "#fef08a");

      const swing = Math.round(Math.sin(t * 3) * 1);
      px(-15 + swing, -r - 12, 3, 4, "#fb7185");
      px(13 - swing, -r - 12, 3, 4, "#fbbf24");
    };

    // 4. 135° — CLASS FUND (Campus & Clocktower)
    const drawClassBiome = (r: number, t: number) => {
      px(-15, -r - 13, 30, 13, "#4c1d95");
      px(-17, -r - 15, 34, 2, "#7c3aed");
      px(-5, -r - 23, 10, 10, "#5b21b6");
      px(-7, -r - 25, 14, 2, "#a78bfa");
      px(-2, -r - 21, 4, 4, "#fef08a");
      for (let wx = -12; wx <= 8; wx += 7) {
        px(wx, -r - 10, 4, 4, "#fde047");
      }
      px(-2, -r - 5, 4, 5, "#f59e0b");

      const wave = Math.floor(t * 4) % 2;
      px(-24, -r - 12, 1, 12, "#cbd5e1");
      px(-23, -r - 11 + wave, 6, 3, "#38bdf8");
      px(21, -r - 12, 1, 12, "#cbd5e1");
      px(22, -r - 11 - wave, 6, 3, "#4ade80");
    };

    // 5. 180° — THEME PARK / FAIR (Spinning Pixel Ferris Wheel + Carnival Tent)
    const drawFairBiome = (r: number, t: number) => {
      // Ferris wheel support legs
      px(-10, -r - 16, 2, 16, "#94a3b8");
      px(0, -r - 16, 2, 16, "#94a3b8");
      const hubX = -4;
      const hubY = -r - 17;
      const wheelR = 11;

      // Pixel rim & glowing spinning cabins
      const cabinColors = ["#f472b6", "#38bdf8", "#facc15", "#4ade80", "#fb923c", "#c084fc"];
      for (let i = 0; i < 6; i++) {
        const a = t * 0.75 + (i * Math.PI * 2) / 6;
        const cx = hubX + Math.cos(a) * wheelR;
        const cy = hubY + Math.sin(a) * wheelR;
        // Spoke midpoint
        px(hubX + Math.cos(a) * (wheelR * 0.5), hubY + Math.sin(a) * (wheelR * 0.5), 1, 1, "#cbd5e1");
        // Glowing neon cabin
        px(cx - 2, cy - 2, 4, 4, cabinColors[i]);
        px(cx - 1, cy - 1, 2, 2, "#ffffff");
      }
      // Center hub
      px(hubX - 2, hubY - 2, 4, 4, "#fde047");

      // Striped Carnival Tent (right)
      px(10, -r - 10, 14, 10, "#e11d48");
      px(12, -r - 10, 3, 10, "#ffffff");
      px(18, -r - 10, 3, 10, "#ffffff");
      px(12, -r - 13, 10, 3, "#f43f5e");
      px(15, -r - 16, 4, 3, "#fde047");
      px(16, -r - 19, 1, 3, "#f8fafc"); // tent flag pole
      px(17, -r - 19, 4, 2, "#38bdf8");

      // Floating Pixel Balloons (left)
      const bob = Math.round(Math.sin(t * 2.8) * 1.5);
      px(-22, -r - 13 + bob, 1, 8, "#94a3b8");
      px(-24, -r - 17 + bob, 5, 5, "#f472b6");
      px(-18, -r - 11 - bob, 1, 7, "#94a3b8");
      px(-20, -r - 15 - bob, 4, 4, "#38bdf8");
    };

    // 6. 225° — KARAOKE & GIG NIGHT (Glowing Stage + Equalizer + Sweeping Spotlights)
    const drawKaraokeBiome = (r: number, t: number) => {
      // Sweeping spotlight beams into night sky
      const sweep = Math.sin(t * 1.8) * 12;
      ctx.save();
      ctx.fillStyle = "rgba(34, 211, 238, 0.14)";
      ctx.beginPath();
      ctx.moveTo(-12, -r - 12);
      ctx.lineTo(-22 + sweep, -r - 36);
      ctx.lineTo(-8 + sweep, -r - 36);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "rgba(244, 114, 182, 0.14)";
      ctx.beginPath();
      ctx.moveTo(12, -r - 12);
      ctx.lineTo(8 - sweep, -r - 36);
      ctx.lineTo(22 - sweep, -r - 36);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // KTV / Gig Stage Building
      px(-15, -r - 13, 30, 13, "#1e1b4b");
      px(-17, -r - 15, 34, 2, "#22d3ee");

      // Animated Bouncing Equalizer Bars
      const eqColors = ["#22d3ee", "#a78bfa", "#f472b6", "#facc15", "#4ade80", "#38bdf8"];
      for (let i = 0; i < 6; i++) {
        const barH = 3 + Math.round(Math.abs(Math.sin(t * 5.5 + i * 1.1)) * 7);
        px(-12 + i * 4, -r - 2 - barH, 3, barH, eqColors[i]);
      }

      // Speakers flanking the stage
      px(-22, -r - 10, 6, 10, "#0f172a");
      px(-20, -r - 8, 2, 2, "#38bdf8");
      px(-20, -r - 4, 2, 2, "#38bdf8");
      px(16, -r - 10, 6, 10, "#0f172a");
      px(18, -r - 8, 2, 2, "#f472b6");
      px(18, -r - 4, 2, 2, "#f472b6");

      // Floating pixel music note
      const noteY = ((t * 10) % 12) + 17;
      px(Math.sin(t * 3) * 4, -r - noteY, 2, 4, "#fde047");
      px(Math.sin(t * 3) * 4 + 2, -r - noteY, 2, 1, "#fde047");
    };

    // 7. 270° — MOUNTAIN HIKE (Mt. Pulag Summit & Sea of Clouds)
    const drawHikeBiome = (r: number, t: number) => {
      // Dramatic Layered Summit Peak
      for (let i = -26; i <= 26; i += 2) {
        const mainPeak = Math.max(0, 22 - Math.abs(i) * 0.9);
        const sidePeak = Math.max(0, 14 - Math.abs(i + 15) * 0.85);
        const h = Math.max(mainPeak, sidePeak);
        if (h > 0) {
          px(i, -r - h, 2, h + 2, i > 0 ? "#065f46" : "#047857");
        }
      }
      // Summit ridge highlight
      px(-3, -r - 22, 6, 2, "#34d399");

      // Fluttering Red Summit Flag
      const flap = Math.floor(t * 5) % 2;
      px(0, -r - 29, 1, 7, "#f8fafc");
      px(1, -r - 29 + flap, 6, 3, "#f43f5e");

      // Drifting Sea of Clouds across lower slopes
      const drift1 = Math.sin(t * 0.9) * 5;
      const drift2 = Math.cos(t * 0.7) * 4;
      px(-24 + drift1, -r - 7, 14, 3, "rgba(226, 232, 240, 0.85)");
      px(-20 + drift1, -r - 9, 8, 2, "rgba(248, 250, 252, 0.9)");
      px(8 + drift2, -r - 6, 16, 3, "rgba(226, 232, 240, 0.8)");
      px(12 + drift2, -r - 8, 9, 2, "rgba(248, 250, 252, 0.85)");
    };

    // 8. 315° — ISLAND HOPPING CRUISE (El Nido Limestone Cliffs & Bangka Boat)
    const drawCruiseBiome = (r: number, t: number) => {
      // Shimmering Turquoise Lagoon Water
      px(-28, -r - 3, 56, 4, "#0284c7");
      const shimmer = Math.floor(Math.sin(t * 4) * 2);
      px(-16 + shimmer, -r - 2, 10, 1, "#7dd3fc");
      px(6 - shimmer, -r - 2, 12, 1, "#bae6fd");

      // Dramatic Limestone Karst Cliffs (left & right)
      px(-26, -r - 17, 10, 15, "#334155");
      px(-24, -r - 20, 6, 4, "#475569");
      px(-25, -r - 21, 8, 2, "#15803d"); // lush cliff top
      px(15, -r - 15, 11, 13, "#334155");
      px(17, -r - 19, 7, 4, "#475569");
      px(16, -r - 20, 9, 2, "#16a34a");

      // Gently Bobbing Wooden Bangka / Cruise Boat
      const bob = Math.round(Math.sin(t * 2.6) * 1.1);
      px(-9, -r - 6 + bob, 18, 3, "#92400e"); // hull
      px(-7, -r - 4 + bob, 14, 1, "#78350f");
      px(-12, -r - 4 + bob, 24, 1, "#cbd5e1"); // outrigger bamboo
      px(-5, -r - 10 + bob, 10, 4, "#e0f2fe"); // cabin roof
      px(-4, -r - 9 + bob, 8, 2, "#fde047"); // warm deck lantern
      px(0, -r - 14 + bob, 1, 4, "#f8fafc"); // mast
      px(1, -r - 14 + bob, 4, 2, "#38bdf8"); // flag
    };

    // --- ANIMATED PIXEL BARKADA BUS ---
    const drawPixelBus = (r: number, t: number) => {
      const bounce = Math.round(Math.sin(t * 16) * 0.6);
      const y = -r - 9 + bounce;

      // Headlight beam cone
      ctx.save();
      ctx.fillStyle = "rgba(254, 240, 138, 0.22)";
      ctx.beginPath();
      ctx.moveTo(10, y + 5);
      ctx.lineTo(28, y + 1);
      ctx.lineTo(28, y + 9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Roof luggage rack & bags
      px(-7, y - 2, 12, 1, "#cbd5e1");
      px(-6, y - 4, 4, 2, "#f97316");
      px(-1, y - 4, 4, 2, "#facc15");

      // Bus body
      px(-10, y, 20, 8, "#0ea5e9");
      px(-10, y, 20, 3, "#e0f2fe");
      px(-10, y + 5, 20, 1, "#f59e0b");

      // Windows
      px(-8, y + 2, 4, 3, "#fef08a");
      px(-2, y + 2, 4, 3, "#fef08a");
      px(4, y + 2, 5, 3, "#bae6fd");

      // Lights & Wheels
      px(9, y + 5, 2, 2, "#fef08a");
      px(-11, y + 5, 1, 2, "#f43f5e");
      px(-7, y + 7, 4, 3, "#0f172a");
      px(-6, y + 8, 2, 1, "#94a3b8");
      px(4, y + 7, 4, 3, "#0f172a");
      px(5, y + 8, 2, 1, "#94a3b8");
    };

    // --- ANIMATED PIXEL AIRPLANE ---
    const drawPixelPlane = (orbitR: number, t: number) => {
      const y = -orbitR;
      const blink = Math.floor(t * 4) % 2 === 0;

      px(-9, y - 2, 16, 4, "#f8fafc");
      px(7, y - 1, 3, 2, "#e2e8f0");
      px(-7, y, 13, 1, "#38bdf8");
      px(4, y - 1, 3, 1, "#0284c7");
      px(-10, y - 6, 4, 4, "#f43f5e");
      px(-2, y - 5, 5, 3, "#cbd5e1");
      px(-1, y + 2, 5, 3, "#94a3b8");
      if (blink) {
        px(0, y - 6, 2, 1, "#4ade80");
        px(1, y + 5, 2, 1, "#fb7185");
      }
    };

    const biomeDrawers = [
      { deg: 0, draw: drawCampBiome },
      { deg: 45, draw: drawBeachBiome },
      { deg: 90, draw: drawFoodtripBiome },
      { deg: 135, draw: drawClassBiome },
      { deg: 180, draw: drawFairBiome },
      { deg: 225, draw: drawKaraokeBiome },
      { deg: 270, draw: drawHikeBiome },
      { deg: 315, draw: drawCruiseBiome },
    ];

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const t = now / 1000;

      // 1. Deep starry night sky
      const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
      skyGrad.addColorStop(0, "#04060d");
      skyGrad.addColorStop(0.55, "#080e1f");
      skyGrad.addColorStop(1, "#0f1a33");
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, width, height);

      // 2. Twinkling starfield
      for (const s of stars) {
        const alpha = 0.35 + 0.65 * Math.abs(Math.sin(t * s.speed + s.phase));
        ctx.globalAlpha = alpha;
        px(s.x, s.y, s.size, s.size, s.color);
      }
      ctx.globalAlpha = 1;

      // Occasional shooting star
      if (!shootingStar.active && Math.random() < 0.004) {
        shootingStar = {
          active: true,
          x: Math.random() * width * 0.7,
          y: Math.random() * height * 0.32,
          vx: 110 + Math.random() * 60,
          vy: 35 + Math.random() * 25,
          life: 1,
        };
      }
      if (shootingStar.active) {
        shootingStar.x += shootingStar.vx * dt;
        shootingStar.y += shootingStar.vy * dt;
        shootingStar.life -= dt * 1.4;
        if (shootingStar.life <= 0) {
          shootingStar.active = false;
        } else {
          ctx.globalAlpha = shootingStar.life;
          px(shootingStar.x, shootingStar.y, 3, 1, "#ffffff");
          px(shootingStar.x - 4, shootingStar.y - 1, 3, 1, "#7dd3fc");
          px(shootingStar.x - 8, shootingStar.y - 2, 2, 1, "#38bdf8");
          ctx.globalAlpha = 1;
        }
      }

      // 3. Planet geometry (generous circumference for 8 distinct biomes)
      const cx = width / 2;
      const radius = Math.max(width * 0.52, 205);
      const cy = height + radius * 0.69;

      const biomeObj =
        TRIP_BIOMES.find((b) => b.id === activeBiomeRef.current) ||
        TRIP_BIOMES[0];

      if (autoRotateRef.current) {
        worldAngle -= dt * 0.12;
      } else {
        const targetRad = (-biomeObj.angleDeg * Math.PI) / 180;
        let diff = targetRad - worldAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        worldAngle += diff * Math.min(1, dt * 4.5);
      }

      busAngle += dt * 0.2;
      planeAngle += dt * 0.31;

      if (Math.random() < 0.35) {
        exhausts.push({
          angle: busAngle - 0.042,
          dist: radius + 6,
          life: 1,
        });
      }

      const planeOrbitR = radius + 48;
      if (Math.random() < 0.65) {
        const pxPos = cx + Math.sin(planeAngle - 0.038) * planeOrbitR;
        const pyPos = cy - Math.cos(planeAngle - 0.038) * planeOrbitR;
        planeTrail.push({ x: pxPos, y: pyPos, life: 1 });
      }

      for (let i = planeTrail.length - 1; i >= 0; i--) {
        const p = planeTrail[i];
        p.life -= dt * 0.85;
        if (p.life <= 0) {
          planeTrail.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.life * 0.6;
        px(p.x, p.y, 2, 2, "#e0f2fe");
      }
      ctx.globalAlpha = 1;

      // 4. Atmospheric Horizon Glow
      const glowGrad = ctx.createRadialGradient(
        cx,
        cy,
        radius - 8,
        cx,
        cy,
        radius + 38
      );
      glowGrad.addColorStop(0, biomeObj.glowColor);
      glowGrad.addColorStop(0.45, "rgba(56, 189, 248, 0.14)");
      glowGrad.addColorStop(1, "rgba(5, 7, 14, 0)");
      ctx.fillStyle = glowGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 38, 0, Math.PI * 2);
      ctx.fill();

      // 5. Rotating Planet & All 8 Trip Biomes
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(worldAngle);

      for (const b of biomeDrawers) {
        ctx.save();
        ctx.rotate((b.deg * Math.PI) / 180);
        b.draw(radius, t);
        ctx.restore();
      }

      // Planet Body Sphere
      const planetGrad = ctx.createRadialGradient(
        0,
        -radius * 0.4,
        10,
        0,
        0,
        radius
      );
      planetGrad.addColorStop(0, "#172544");
      planetGrad.addColorStop(0.75, "#0d162c");
      planetGrad.addColorStop(1, "#060b17");
      ctx.fillStyle = planetGrad;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();

      // Crisp Atmosphere Rim
      ctx.strokeStyle = "rgba(125, 211, 252, 0.55)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Curved Road Dashes
      ctx.strokeStyle = "rgba(255, 190, 92, 0.25)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, radius - 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.restore();

      // 6. Bus Exhaust Puffs
      for (let i = exhausts.length - 1; i >= 0; i--) {
        const e = exhausts[i];
        e.life -= dt * 1.6;
        e.dist += dt * 7;
        if (e.life <= 0) {
          exhausts.splice(i, 1);
          continue;
        }
        const ex = cx + Math.sin(e.angle) * e.dist;
        const ey = cy - Math.cos(e.angle) * e.dist;
        ctx.globalAlpha = e.life * 0.65;
        px(ex, ey, 2, 2, "#cbd5e1");
      }
      ctx.globalAlpha = 1;

      // 7. Animated Pixel Bus
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(busAngle);
      drawPixelBus(radius, t);
      ctx.restore();

      // 8. Animated Pixel Airplane
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(planeAngle);
      drawPixelPlane(planeOrbitR, t);
      ctx.restore();

      // 9. Coin Burst Particles
      for (let i = coinsRef.current.length - 1; i >= 0; i--) {
        const c = coinsRef.current[i];
        c.x += c.vx;
        c.y += c.vy;
        c.vy += 0.08;
        c.life -= dt * 1.1;
        if (c.life <= 0) {
          coinsRef.current.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = c.life;
        px(c.x, c.y, 4, 4, "#facc15");
        px(c.x + 1, c.y + 1, 2, 2, "#fef08a");
      }
      ctx.globalAlpha = 1;

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 w-full h-full pixelated pointer-events-none z-0"
      aria-hidden="true"
    />
  );
}

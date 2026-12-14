import { PixelIconName } from "@/components/PixelIcon";

export type BiomeId =
  | "camp"
  | "beach"
  | "foodtrip"
  | "class"
  | "fair"
  | "karaoke"
  | "hike"
  | "cruise";

export interface ChatMessage {
  id: string;
  sender: string;
  avatarColor: string;
  text: string;
  badge?: string;
  isBot?: boolean;
}

export interface TripBiome {
  id: BiomeId;
  label: string;
  shortLabel: string;
  icon: PixelIconName;
  angleDeg: number; // Position around the 360° rotating planet (every 45°)
  tagline: string;
  tripName: string;
  accentColor: string;
  glowColor: string;
  targetAmount: number;
  initialAmount: number;
  membersCount: number;
  messages: ChatMessage[];
}

export const TRIP_BIOMES: TripBiome[] = [
  {
    id: "camp",
    label: "Mountain Camp",
    shortLabel: "CAMP",
    icon: "moon-stars",
    angleDeg: 0,
    tagline: "Road trips, pine woods & bonfire nights",
    tripName: "Tagaytay Pine Camp",
    accentColor: "#ff9e44",
    glowColor: "rgba(255, 158, 68, 0.36)",
    targetAmount: 5000,
    initialAmount: 4200,
    membersCount: 5,
    messages: [
      {
        id: "c1",
        sender: "Mika",
        avatarColor: "#38bdf8",
        text: "Booked the campsite & van! ₱1,000 ambag each guys.",
      },
      {
        id: "c2",
        sender: "Ken",
        avatarColor: "#fbbf24",
        text: "Sent ₱1,000 via GCash! Uploaded resibo.",
        badge: "PAID",
      },
      {
        id: "c3",
        sender: "Singil Bot",
        avatarColor: "#f472b6",
        text: "@Juan ₱800 left to hit 100% Camp Fund!",
        isBot: true,
      },
    ],
  },
  {
    id: "beach",
    label: "Beach Outing",
    shortLabel: "BEACH",
    icon: "sun-alt",
    angleDeg: 45,
    tagline: "Surf trips, tiki huts & sunset shores",
    tripName: "La Union Barkada Beach",
    accentColor: "#38bdf8",
    glowColor: "rgba(56, 189, 248, 0.36)",
    targetAmount: 8000,
    initialAmount: 6400,
    membersCount: 6,
    messages: [
      {
        id: "b1",
        sender: "Ana",
        avatarColor: "#4ade80",
        text: "Beachfront transient confirmed! Drop your ambag in the pot.",
      },
      {
        id: "b2",
        sender: "Marco",
        avatarColor: "#a78bfa",
        text: "Paid ₱1,350 + surfboard rental!",
        badge: "VERIFIED",
      },
      {
        id: "b3",
        sender: "Poll Bot",
        avatarColor: "#38bdf8",
        text: "Poll: Sunset BBQ or Flotsam tonight? (4 voted BBQ)",
        isBot: true,
      },
    ],
  },
  {
    id: "foodtrip",
    label: "Night Foodtrip",
    shortLabel: "FOODTRIP",
    icon: "coffee-alt",
    angleDeg: 90,
    tagline: "Samgyup nights, ramen & night markets",
    tripName: "Samgyup & Night Market",
    accentColor: "#fb7185",
    glowColor: "rgba(251, 113, 133, 0.36)",
    targetAmount: 3600,
    initialAmount: 2700,
    membersCount: 4,
    messages: [
      {
        id: "f1",
        sender: "Jules",
        avatarColor: "#fb7185",
        text: "I covered the ₱3,600 bill! Tap your dishes on the card.",
      },
      {
        id: "f2",
        sender: "AmbagAI",
        avatarColor: "#facc15",
        text: "Receipt preview: 4x Unli Pork + 2x Soju -> ₱900/head (Gemini Soon)",
        isBot: true,
      },
    ],
  },
  {
    id: "class",
    label: "Class Fund",
    shortLabel: "CLASS",
    icon: "book-open",
    angleDeg: 135,
    tagline: "Thesis printing, class shirts & org events",
    tripName: "CS 4A Thesis & Grad Fund",
    accentColor: "#a78bfa",
    glowColor: "rgba(167, 139, 250, 0.36)",
    targetAmount: 12000,
    initialAmount: 9800,
    membersCount: 28,
    messages: [
      {
        id: "cl1",
        sender: "Bea (Treasurer)",
        avatarColor: "#a78bfa",
        text: "24/28 classmates paid! Liquidation PDF ready anytime.",
      },
      {
        id: "cl2",
        sender: "Carlo",
        avatarColor: "#4ade80",
        text: "Paid ₱450 via Maya! Thanks pres!",
        badge: "PAID",
      },
    ],
  },
  {
    id: "fair",
    label: "Theme Park",
    shortLabel: "FAIR",
    icon: "trophy",
    angleDeg: 180,
    tagline: "Ferris wheel nights, rides & barkada passes",
    tripName: "Enchanted Barkada Night",
    accentColor: "#f472b6",
    glowColor: "rgba(244, 114, 182, 0.36)",
    targetAmount: 6000,
    initialAmount: 4800,
    membersCount: 5,
    messages: [
      {
        id: "fa1",
        sender: "Trixie",
        avatarColor: "#f472b6",
        text: "Group day-pass promo is ₱1,200 each! Let's lock it before Friday.",
      },
      {
        id: "fa2",
        sender: "Nico",
        avatarColor: "#fde047",
        text: "Sent ₱1,200 for ride-all-you-can + corn dogs!",
        badge: "PAID",
      },
    ],
  },
  {
    id: "karaoke",
    label: "Karaoke & Gig",
    shortLabel: "KARAOKE",
    icon: "music",
    angleDeg: 225,
    tagline: "KTV rooms, live gigs & birthday nights",
    tripName: "Barkada Videoke Night",
    accentColor: "#22d3ee",
    glowColor: "rgba(34, 211, 238, 0.36)",
    targetAmount: 4000,
    initialAmount: 3200,
    membersCount: 8,
    messages: [
      {
        id: "k1",
        sender: "Paolo",
        avatarColor: "#22d3ee",
        text: "3-hour VIP KTV room + pulutan platter reserved!",
      },
      {
        id: "k2",
        sender: "Sam",
        avatarColor: "#fb923c",
        text: "Paid ₱500! Queueing Eraserheads first.",
        badge: "VERIFIED",
      },
    ],
  },
  {
    id: "hike",
    label: "Mountain Hike",
    shortLabel: "HIKE",
    icon: "flag",
    angleDeg: 270,
    tagline: "Summit trails, sea of clouds & van pools",
    tripName: "Mt. Pulag Sea of Clouds",
    accentColor: "#34d399",
    glowColor: "rgba(52, 211, 153, 0.36)",
    targetAmount: 9000,
    initialAmount: 7200,
    membersCount: 6,
    messages: [
      {
        id: "h1",
        sender: "Renz",
        avatarColor: "#34d399",
        text: "Guide fees, homestay & 4x4 monster jeepney pooled here!",
      },
      {
        id: "h2",
        sender: "Gelo",
        avatarColor: "#38bdf8",
        text: "Dropped ₱1,500! Don't forget thermal jackets guys.",
        badge: "PAID",
      },
    ],
  },
  {
    id: "cruise",
    label: "Island Hop",
    shortLabel: "ISLAND",
    icon: "ship",
    angleDeg: 315,
    tagline: "Lagoons, bangka charters & reef tours",
    tripName: "El Nido Island Hopping",
    accentColor: "#60a5fa",
    glowColor: "rgba(96, 165, 250, 0.38)",
    targetAmount: 15000,
    initialAmount: 11800,
    membersCount: 6,
    messages: [
      {
        id: "cr1",
        sender: "Kaye",
        avatarColor: "#60a5fa",
        text: "Private Tour A + C boat charter + buffet lunch split!",
      },
      {
        id: "cr2",
        sender: "Liam",
        avatarColor: "#facc15",
        text: "Transferred ₱2,500 via bank! Ready for Big Lagoon.",
        badge: "VERIFIED",
      },
    ],
  },
];

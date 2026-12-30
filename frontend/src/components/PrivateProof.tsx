import { useEffect, useState } from "react";

// Re-encode, removing file metadata and bounding the stored review copy.
export async function prepareProof(file: File) {
  const source = await createImageBitmap(file);
  try {
    for (const limit of [1600, 1280, 1024, 800]) {
      const scale = Math.min(1, limit / Math.max(source.width, source.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      for (const q of [0.85, 0.68, 0.52]) {
        const jpeg = canvas.toDataURL("image/jpeg", q);
        if (jpeg.length <= 90000 && jpeg.startsWith("data:image/jpeg;base64,")) return jpeg;
      }
    }
    throw Error();
  } finally {
    source.close();
  }
}

export function PrivateProof({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [image, show] = useState("");
  const [error, fail] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const close = () => {
      show("");
      setOpen(false);
    };
    const timer = setTimeout(close, 60000);
    document.addEventListener("visibilitychange", close);
    async function load() {
      try {
        const response = await fetch("/api/payments/" + encodeURIComponent(id) + "/proof", {
          cache: "no-store",
          headers: { Authorization: "Bearer " + localStorage.getItem("ambagup_token") },
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw Error();
        const { image } = await response.json();
        if (typeof image !== "string" || !image.startsWith("data:image/jpeg;base64,")) throw Error();
        if (active) show(image);
      } catch {
        if (active) {
          fail(true);
          close();
        }
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", close);
    };
  }, [open, id]);
  return (
    <div>
      <button
        type="button"
        className="gai-btn-secondary"
        aria-expanded={open}
        onClick={() => {
          show("");
          fail(false);
          setOpen(!open);
        }}
      >
        {open ? "Hide proof" : "View private proof"}
      </button>
      {open &&
        (image ? (
          <img
            alt="Private repayment proof"
            style={{ display: "block", width: "100%", maxWidth: 560, height: "auto" }}
            src={image}
          />
        ) : (
          <span role="status">Loading proof…</span>
        ))}
      {error && <p role="alert">Proof unavailable. Check your access and the review status.</p>}
    </div>
  );
}
